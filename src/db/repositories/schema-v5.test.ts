import { describe, it, expect } from 'vitest'
import { createSqliteAdapter } from '../sqlite-adapter'
import { DocumentRepository } from './document-repo'
import { BlockRepository } from './block-repo'
import { TagRepository } from './tag-repo'
import { QueryRepository } from './query-repo'
import { SnapshotRepository } from './snapshot-repo'
import { DocumentSyncService } from '../document-sync'
import { TagSchemaCache } from '../../services/tag-schema-cache'

describe('Schema v5 Repositories, Cache, Sync & Preset Descendant Query', () => {
  it('supports documents.kind defaults and filtering', async () => {
    const db = await createSqliteAdapter({ inMemory: true })
    const docRepo = new DocumentRepository(db)

    const dNote = docRepo.createDocument({ id: 'd_note', title: '普通文档' })
    const dInbox = docRepo.createDocument({ id: 'd_inbox', title: '2026-12 便利贴', kind: 'inbox' })
    const dCanvas = docRepo.createDocument({ id: 'd_canvas', title: '白板', kind: 'canvas' })

    expect(dNote.kind).toBe('note')
    expect(dInbox.kind).toBe('inbox')
    expect(dCanvas.kind).toBe('canvas')

    expect(docRepo.listDocuments().map((d) => d.id).sort()).toEqual(['d_canvas', 'd_inbox', 'd_note'])
    expect(docRepo.listDocuments('note').map((d) => d.id)).toEqual(['d_note'])
    expect(docRepo.listDocuments('inbox').map((d) => d.id)).toEqual(['d_inbox'])
    expect(docRepo.listDocumentsByFolder(null, 'canvas').map((d) => d.id)).toEqual(['d_canvas'])
  })

  it('keeps blocks.effective_at and effective_at_has_time synced across BlockRepository and DocumentSyncService', async () => {
    const db = await createSqliteAdapter({ inMemory: true })
    const docRepo = new DocumentRepository(db)
    const blockRepo = new BlockRepository(db)
    const tagRepo = new TagRepository(db)
    const sync = new DocumentSyncService(db, blockRepo, tagRepo)

    docRepo.createDocument({ id: 'd1', title: 'Sync Doc' })

    const b1 = blockRepo.createBlock({
      id: 'b1',
      document_id: 'd1',
      type: 'boxBlock',
      content_json: JSON.stringify({
        type: 'boxBlock',
        attrs: { customCreatedAt: 1700000000000, customCreatedAtHasTime: false },
        content: [],
      }),
      content_text: 'custom',
      sort_order: 'a0',
      created_at: 1000,
    })
    expect(b1.effective_at).toBe(1700000000000)
    expect(b1.effective_at_has_time).toBe(0)

    // Update customCreatedAt -> effective_at updates
    const b1Updated = blockRepo.updateBlock('b1', {
      content_json: JSON.stringify({
        type: 'boxBlock',
        attrs: { customCreatedAt: 1700005555000, customCreatedAtHasTime: true },
        content: [],
      }),
    })
    expect(b1Updated?.effective_at).toBe(1700005555000)
    expect(b1Updated?.effective_at_has_time).toBe(1)

    // Clear customCreatedAt -> falls back to original created_at (1000)
    const b1Reset = blockRepo.updateBlock('b1', {
      content_json: JSON.stringify({
        type: 'boxBlock',
        attrs: {},
        content: [],
      }),
    })
    expect(b1Reset?.effective_at).toBe(1000)
    expect(b1Reset?.effective_at_has_time).toBe(1)

    // DocumentSyncService create + update customCreatedAt
    sync.syncDocumentBoxes({
      documentId: 'd1',
      incomingTextLen: 5,
      entries: [
        {
          kind: 'boxBlock',
          blockId: 'b_sync',
          parentBlockId: null,
          type: 'boxBlock',
          content_json: JSON.stringify({
            type: 'boxBlock',
            attrs: { customCreatedAt: 22222, customCreatedAtHasTime: false },
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'hello' }] }],
          }),
          content_text: 'hello',
          sort_order: 'a1',
          created_at: 3333,
          updated_at: 3333,
          bindings: [],
        },
      ],
    })
    expect(blockRepo.getBlock('b_sync')?.effective_at).toBe(22222)
    expect(blockRepo.getBlock('b_sync')?.effective_at_has_time).toBe(0)
  })

  it('backfills effective_at when restoring a legacy snapshot payload without effective_at', async () => {
    const db = await createSqliteAdapter({ inMemory: true })
    const docRepo = new DocumentRepository(db)
    const blockRepo = new BlockRepository(db)
    const snapshotRepo = new SnapshotRepository(db)

    docRepo.createDocument({ id: 'd1', title: 'Snap Doc' })

    const legacyPayload = {
      version: 1,
      documentId: 'd1',
      title: 'Snap Doc Legacy',
      blocks: [
        {
          id: 'b_legacy_custom',
          document_id: 'd1',
          parent_block_id: null,
          type: 'boxBlock',
          content_json: JSON.stringify({
            type: 'boxBlock',
            attrs: { customCreatedAt: 44444, customCreatedAtHasTime: false },
            content: [],
          }),
          content_text: 'legacy custom',
          sort_order: 'a0',
          created_at: 1000,
          updated_at: 1000,
        },
        {
          id: 'b_legacy_plain',
          document_id: 'd1',
          parent_block_id: null,
          type: 'boxBlock',
          content_json: JSON.stringify({ type: 'boxBlock', attrs: {}, content: [] }),
          content_text: 'legacy plain',
          sort_order: 'a1',
          created_at: 2000,
          updated_at: 2000,
        },
      ],
      entityTags: [],
      entityTagValues: [],
      blockAssets: [],
    }
    db.execute(
      `INSERT INTO document_snapshots (id, document_id, created_at, trigger, label, summary, stats_json, snapshot_json, content_hash)
       VALUES ('snap_legacy', 'd1', 9999, 'manual', 'Legacy', 'summary', '{}', ?, 'hash1')`,
      [JSON.stringify(legacyPayload)]
    )

    snapshotRepo.restoreDocumentFromSnapshot('snap_legacy')
    expect(blockRepo.getBlock('b_legacy_custom')?.effective_at).toBe(44444)
    expect(blockRepo.getBlock('b_legacy_custom')?.effective_at_has_time).toBe(0)
    expect(blockRepo.getBlock('b_legacy_plain')?.effective_at).toBe(2000)
    expect(blockRepo.getBlock('b_legacy_plain')?.effective_at_has_time).toBe(1)

    const inserted = snapshotRepo.insertSingleBlockFromSnapshot('snap_legacy', 'b_legacy_custom', 'd1')
    expect(blockRepo.getBlock(inserted.insertedRootId)?.effective_at).toBe(44444)
    expect(blockRepo.getBlock(inserted.insertedRootId)?.effective_at_has_time).toBe(0)
  })

  it('respects tag_properties.inheritable and preserves visibility in TagSchemaCache', async () => {
    const db = await createSqliteAdapter({ inMemory: true })
    const tagRepo = new TagRepository(db)
    const cache = new TagSchemaCache(db)
    tagRepo.setOnSchemaChange(() => cache.reload())

    tagRepo.createTag({ id: 't_parent', name: '系列' })
    tagRepo.createTag({ id: 't_child', name: '但丁' })
    tagRepo.addParentTag('t_child', 't_parent')

    const propInherit = tagRepo.createProperty({ id: 'p_inh', name: '阵营', type: 'text' })
    const propLocal = tagRepo.createProperty({ id: 'p_loc', name: '仅父级', type: 'text' })

    tagRepo.attachPropertyToTag('t_parent', propInherit.id, 0, {
      inheritable: 1,
      visibility: 'popover_only',
    })
    tagRepo.attachPropertyToTag('t_parent', propLocal.id, 1, {
      inheritable: 0,
      visibility: 'hidden',
    })

    const parentProps = cache.getEffectiveProperties('t_parent')
    expect(parentProps.map((p) => p.id)).toEqual(['p_inh', 'p_loc'])
    expect(parentProps[0].visibility).toBe('popover_only')
    expect(parentProps[1].visibility).toBe('hidden')

    const childProps = cache.getEffectiveProperties('t_child')
    expect(childProps.map((p) => p.id)).toEqual(['p_inh'])
    expect(childProps[0].inheritedFromTagId).toBe('t_parent')

    // Flip p_inh to non-inheritable -> disappears from child
    tagRepo.updateTagPropertyBinding('t_parent', propInherit.id, { inheritable: 0 })
    expect(cache.getEffectiveProperties('t_child')).toEqual([])
  })

  it('round-trips tag_presets.aliases, encodes date/date_range/checkbox bounds, and isolates usage stats timestamps', async () => {
    const db = await createSqliteAdapter({ inMemory: true })
    const docRepo = new DocumentRepository(db)
    const blockRepo = new BlockRepository(db)
    const tagRepo = new TagRepository(db)

    const tag = tagRepo.createTag({ id: 't_dmc', name: 'DMC', description: 'Devil May Cry' })
    const pDate = tagRepo.createProperty({ id: 'p_date', name: '发售日', type: 'date' })
    const pRange = tagRepo.createProperty({ id: 'p_range', name: '活动期', type: 'date_range' })
    const pCheck = tagRepo.createProperty({ id: 'p_done', name: '通关', type: 'checkbox' })
    tagRepo.attachPropertyToTag(tag.id, pDate.id)
    tagRepo.attachPropertyToTag(tag.id, pRange.id)
    tagRepo.attachPropertyToTag(tag.id, pCheck.id)

    const preset = tagRepo.createTagPreset({
      id: 'preset_dmc1',
      tag_id: tag.id,
      name: 'dmc1',
      aliases: ['鬼泣1', 'DMC 1'],
      description: '初代',
      preset_values: {},
    })
    expect(preset.aliases).toEqual(['鬼泣1', 'DMC 1'])
    expect(tagRepo.getPreset('preset_dmc1')?.aliases).toEqual(['鬼泣1', 'DMC 1'])
    const updatedPreset = tagRepo.updateTagPreset('preset_dmc1', { aliases: ['初代鬼泣'] })
    expect(updatedPreset?.aliases).toEqual(['初代鬼泣'])

    docRepo.createDocument({ id: 'd1', title: 'Games' })
    blockRepo.createBlock({ id: 'b_live', document_id: 'd1', content_json: '{}', content_text: 'live', sort_order: 'a0' })
    blockRepo.createBlock({ id: 'b_trashed', document_id: 'd1', content_json: '{}', content_text: 'trashed', sort_order: 'a1' })

    const liveTaggedAt = tag.created_at + 5000
    tagRepo.setEntityTagInstances('block', 'b_live', [{ tag_id: tag.id, instance_id: '', created_at: liveTaggedAt }])
    tagRepo.setEntityTagInstances('block', 'b_trashed', [{ tag_id: tag.id, instance_id: '', created_at: liveTaggedAt + 9999 }])
    blockRepo.trashBlock('b_trashed')

    // Soft-deleted target tag should also be excluded from usage stats
    const trashedTarget = tagRepo.createTag({ id: 't_dead', name: '已删目标' })
    tagRepo.setEntityTagInstances('tag', trashedTarget.id, [{ tag_id: tag.id, instance_id: '', created_at: liveTaggedAt + 55555 }])
    tagRepo.trashTag(trashedTarget.id)

    const stats = tagRepo.listTagUsageStats().find((s) => s.id === tag.id)
    expect(stats?.tag_created_at).toBe(tag.created_at)
    expect(stats?.usage_count).toBe(1)
    expect(stats?.last_tagged_at).toBe(liveTaggedAt)

    // Date / date_range / checkbox bound encoding + unified interval overlap query
    const d10 = Date.UTC(2026, 11, 10)
    const d15 = Date.UTC(2026, 11, 15)
    const d20 = Date.UTC(2026, 11, 20)
    const d25 = Date.UTC(2026, 11, 25)
    tagRepo.setEntityTagValue({
      entity_type: 'block',
      entity_id: 'b_live',
      tag_id: tag.id,
      property_id: pDate.id,
      val_json: JSON.stringify({ start: d15, hasTime: false }),
    })
    tagRepo.setEntityTagValue({
      entity_type: 'block',
      entity_id: 'b_live',
      tag_id: tag.id,
      property_id: pRange.id,
      val_json: JSON.stringify({ start: d10, end: d25, hasTime: false }),
    })
    tagRepo.setEntityTagValue({
      entity_type: 'block',
      entity_id: 'b_live',
      tag_id: tag.id,
      property_id: pCheck.id,
      val_json: 'false',
    })

    const overlap = db.query<{ property_id: string }>(
      `SELECT property_id FROM entity_tag_values
       WHERE property_id IN (?, ?) AND val_num_min <= ? AND val_num_max >= ?
       ORDER BY property_id ASC`,
      [pDate.id, pRange.id, d20, d10]
    )
    expect(overlap.map((r) => r.property_id)).toEqual([pDate.id, pRange.id])

    const checkRow = db.queryOne<{ val_num_min: number; val_num_max: number }>(
      `SELECT val_num_min, val_num_max FROM entity_tag_values WHERE property_id = ?`,
      [pCheck.id]
    )
    expect(checkRow).toEqual({ val_num_min: 0, val_num_max: 0 })
  })

  it('queryBlocksByPreset matches descendant tag instances like 1D when searching parent preset dmc1 without matching 3D or 10', async () => {
    const db = await createSqliteAdapter({ inMemory: true })
    const docRepo = new DocumentRepository(db)
    const blockRepo = new BlockRepository(db)
    const tagRepo = new TagRepository(db)
    const cache = new TagSchemaCache(db)
    tagRepo.setOnSchemaChange(() => cache.reload())
    const queryRepo = new QueryRepository(db, cache)

    const dmc = tagRepo.createTag({ id: 'tag_dmc', name: 'dmc' })
    const dante = tagRepo.createTag({ id: 'tag_dante', name: '但丁' })
    tagRepo.addParentTag(dante.id, dmc.id)

    const propFranchise = tagRepo.createProperty({ id: 'prop_franchise', name: 'dmc franchise', type: 'select' })
    tagRepo.attachPropertyToTag(dmc.id, propFranchise.id)

    const dmc1 = tagRepo.createTagPreset({
      id: 'preset_dmc1',
      tag_id: dmc.id,
      name: 'dmc1',
      preset_values: { [propFranchise.id]: '1' },
    })
    const preset1D = tagRepo.createTagPreset({
      id: 'preset_1d',
      tag_id: dante.id,
      name: '1D',
      preset_values: { [propFranchise.id]: '1' },
    })
    const preset3D = tagRepo.createTagPreset({
      id: 'preset_3d',
      tag_id: dante.id,
      name: '3D',
      preset_values: { [propFranchise.id]: '3' },
    })

    docRepo.createDocument({ id: 'd1', title: 'DMC Notes' })
    blockRepo.createBlock({ id: 'b_dmc1', document_id: 'd1', content_json: '{}', content_text: 'dmc1', sort_order: 'a0' })
    blockRepo.createBlock({ id: 'b_1d_etv', document_id: 'd1', content_json: '{}', content_text: '1D etv', sort_order: 'a1' })
    blockRepo.createBlock({ id: 'b_1d_tpv', document_id: 'd1', content_json: '{}', content_text: '1D tpv', sort_order: 'a2' })
    blockRepo.createBlock({ id: 'b_3d', document_id: 'd1', content_json: '{}', content_text: '3D', sort_order: 'a3' })
    blockRepo.createBlock({ id: 'b_10', document_id: 'd1', content_json: '{}', content_text: 'dmc10', sort_order: 'a4' })

    // Block with dmc1 preset
    tagRepo.setEntityTagInstances('block', 'b_dmc1', [{ tag_id: dmc.id, instance_id: '', preset_id: dmc1.id }])
    tagRepo.setEntityTagValue({
      entity_type: 'block',
      entity_id: 'b_dmc1',
      tag_id: dmc.id,
      property_id: propFranchise.id,
      val_json: JSON.stringify('1'),
    })

    // Block with 1D preset + explicit entity_tag_values
    tagRepo.setEntityTagInstances('block', 'b_1d_etv', [{ tag_id: dante.id, instance_id: '', preset_id: preset1D.id }])
    tagRepo.setEntityTagValue({
      entity_type: 'block',
      entity_id: 'b_1d_etv',
      tag_id: dante.id,
      property_id: propFranchise.id,
      val_json: JSON.stringify('1'),
    })

    // Block with 1D preset relying on tag_preset_values fallback only
    tagRepo.setEntityTagInstances('block', 'b_1d_tpv', [{ tag_id: dante.id, instance_id: '', preset_id: preset1D.id }])

    // Block with 3D preset (must NOT match)
    tagRepo.setEntityTagInstances('block', 'b_3d', [{ tag_id: dante.id, instance_id: '', preset_id: preset3D.id }])
    tagRepo.setEntityTagValue({
      entity_type: 'block',
      entity_id: 'b_3d',
      tag_id: dante.id,
      property_id: propFranchise.id,
      val_json: JSON.stringify('3'),
    })

    // Block with franchise = '10' (must NOT match '1')
    tagRepo.setEntityTagInstances('block', 'b_10', [{ tag_id: dante.id, instance_id: '' }])
    tagRepo.setEntityTagValue({
      entity_type: 'block',
      entity_id: 'b_10',
      tag_id: dante.id,
      property_id: propFranchise.id,
      val_json: JSON.stringify('10'),
    })

    const matchedIds = queryRepo.queryBlocksByPreset(dmc1).map((b) => b.id).sort()
    expect(matchedIds).toEqual(['b_1d_etv', 'b_1d_tpv', 'b_dmc1'])

    const directOnlyIds = queryRepo
      .queryBlocksByPreset(dmc1, undefined, { includeDescendants: false })
      .map((b) => b.id)
    expect(directOnlyIds).toEqual(['b_dmc1'])
  })
})
