import { describe, it, expect, beforeEach } from 'vitest'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { BoxBlock } from './extensions/BoxBlock'
import { BoxTimelineDocument, DateDivider } from './extensions/DateDivider'
import { BlockMetadata } from './extensions/block-metadata'
import {
  broadcastDocumentTransaction,
  broadcastSyncedBoxUpdate,
  broadcastSyncRefsInvalidated,
  registerEditor,
  unregisterEditor,
} from './editor-registry'
import {
  extractSyncableBodyContentJSON,
  hasAncestorSyncGroup,
} from './sync-box'
import { snapshotTopLevelBoxOrder, sortTopLevelBoxesInEditor } from './extensions/box-sort'
import { prepareBoxJsonForPaste } from './box-clipboard'
import { createSqliteAdapter } from '../db/sqlite-adapter'
import { DocumentRepository } from '../db/repositories/document-repo'
import { BlockRepository } from '../db/repositories/block-repo'
import { TagRepository } from '../db/repositories/tag-repo'
import { QueryRepository } from '../db/repositories/query-repo'
import { DocumentSyncService, extractBoxDocSyncPayload } from '../db/document-sync'

function createEditor(content: string) {
  return new Editor({
    extensions: [
      BoxTimelineDocument,
      BoxBlock,
      DateDivider,
      StarterKit.configure({ document: false }),
      BlockMetadata.configure({ types: ['boxBlock'] }),
    ],
    content,
  })
}

describe('Stage 4: Dual-Open Step Sync, Synced Box, and Date Sort Toggle', () => {
  beforeEach(() => {
    unregisterEditor('peer_1')
    unregisterEditor('peer_2')
    unregisterEditor('sync_a')
    unregisterEditor('sync_b')
  })

  it('broadcasts ProseMirror Steps live between dual-open editors for the same document without echoing', () => {
    const ed1 = createEditor('<div data-type="box-block" data-block-id="b1"><p>Hello</p></div>')
    const ed2 = createEditor('<div data-type="box-block" data-block-id="b1"><p>Hello</p></div>')
    try {
      registerEditor('peer_1', { editor: ed1, documentId: 'doc_same', getBlockValuesMap: () => ({}) })
      registerEditor('peer_2', { editor: ed2, documentId: 'doc_same', getBlockValuesMap: () => ({}) })

      const tr = ed1.state.tr.insertText(' World', 7)
      ed1.view.dispatch(tr)
      broadcastDocumentTransaction('peer_1', 'doc_same', tr)

      expect(ed1.state.doc.textContent).toBe('Hello World')
      expect(ed2.state.doc.textContent).toBe('Hello World')

      // Echo from a peer-sync transaction MUST be ignored
      const peerTr = ed2.state.tr.insertText('!', 13).setMeta('fromPeerSync', true)
      ed2.view.dispatch(peerTr)
      broadcastDocumentTransaction('peer_2', 'doc_same', peerTr)
      expect(ed1.state.doc.textContent).toBe('Hello World')
    } finally {
      ed1.destroy()
      ed2.destroy()
    }
  })

  it('live-syncs synced box body & own tags while keeping width, collapsed, and blockId independent', () => {
    const edA = createEditor(
      '<div data-type="box-block" data-block-id="ba" data-sync-group-id="sg_1" data-width="100"><p>Original</p></div>'
    )
    const edB = createEditor(
      '<div data-type="box-block" data-block-id="bb" data-sync-group-id="sg_1" data-width="50" data-collapsed="true"><p>Original</p></div>'
    )
    try {
      registerEditor('sync_a', { editor: edA, documentId: 'doc_a', getBlockValuesMap: () => ({}) })
      registerEditor('sync_b', { editor: edB, documentId: 'doc_b', getBlockValuesMap: () => ({}) })

      edA.view.dispatch(edA.state.tr.insertText(' Updated', 10))
      const boxA = edA.state.doc.child(0)
      broadcastSyncedBoxUpdate({
        syncGroupId: 'sg_1',
        sourceBlockId: 'ba',
        bodyContentJSON: extractSyncableBodyContentJSON(boxA),
        tags: ['tag_shared'],
        tagInstances: [{ instanceId: '', tagId: 'tag_shared' }],
        updatedAt: Date.now(),
      })

      const boxB = edB.state.doc.child(0)
      expect(boxB.textContent).toBe('Original Updated')
      expect(boxB.attrs.blockId).toBe('bb')
      expect(boxB.attrs.width).toBe(50)
      expect(boxB.attrs.collapsed).toBe(true)
      expect(boxB.attrs.tags).toEqual(['tag_shared'])

      // Unlinking Box B stops further sync updates
      edB.view.dispatch(
        edB.state.tr.setNodeMarkup(0, undefined, { ...boxB.attrs, syncGroupId: null })
      )
      edA.view.dispatch(edA.state.tr.insertText(' Again', 18))
      broadcastSyncedBoxUpdate({
        syncGroupId: 'sg_1',
        sourceBlockId: 'ba',
        bodyContentJSON: extractSyncableBodyContentJSON(edA.state.doc.child(0)),
        tags: ['tag_shared'],
        tagInstances: [{ instanceId: '', tagId: 'tag_shared' }],
        updatedAt: Date.now(),
      })
      expect(edB.state.doc.child(0).textContent).toBe('Original Updated')
    } finally {
      edA.destroy()
      edB.destroy()
    }
  })

  it('blocks self-nesting cycles for synced boxes and clears syncGroupId on normal copy', () => {
    const ed = createEditor(`
      <div data-type="box-block" data-block-id="outer" data-sync-group-id="sg_cycle">
        <p>Outer</p>
        <div data-type="box-block" data-block-id="inner"><p>Inner</p></div>
      </div>
    `)
    try {
      const innerTextPos = ed.state.doc.child(0).child(0).nodeSize + 2
      expect(hasAncestorSyncGroup(ed.state.doc, innerTextPos, new Set(['sg_cycle']))).toBe(true)
      expect(hasAncestorSyncGroup(ed.state.doc, innerTextPos, new Set(['sg_other']))).toBe(false)

      const outerJson = ed.state.doc.child(0).toJSON()
      const normalCopy = prepareBoxJsonForPaste(outerJson, undefined, Date.now(), {
        preserveSyncGroupId: false,
      })
      expect(normalCopy.nodeJSON.attrs.syncGroupId).toBeNull()

      const syncedCopy = prepareBoxJsonForPaste(outerJson, undefined, Date.now(), {
        preserveSyncGroupId: true,
      })
      expect(syncedCopy.nodeJSON.attrs.syncGroupId).toBe('sg_cycle')
      expect(syncedCopy.nodeJSON.attrs.blockId).not.toBe('outer')
    } finally {
      ed.destroy()
    }
  })

  it('persists synced boxes in SQLite, propagates content & own tags to siblings, and deduplicates global search to 1 row with all doc refs', async () => {
    const adapter = await createSqliteAdapter({ inMemory: true })
    const docRepo = new DocumentRepository(adapter)
    const blockRepo = new BlockRepository(adapter)
    const tagRepo = new TagRepository(adapter)
    const queryRepo = new QueryRepository(adapter)
    const syncService = new DocumentSyncService(adapter, blockRepo, tagRepo)

    docRepo.createDocument({ id: 'doc_1', title: '文档甲' })
    docRepo.createDocument({ id: 'doc_2', title: '文档乙' })
    const tagShared = tagRepo.createTag({ id: 't_shared', name: '共享标签' })
    const tagDoc2 = tagRepo.createTag({ id: 't_doc2', name: '文档乙专有' })
    const prop = tagRepo.createProperty({ id: 'p_note', name: '备注', type: 'text' })
    tagRepo.attachPropertyToTag(tagShared.id, prop.id)

    // Attach document-level tag ONLY to doc_2 (Option A: dynamic inheritance, does NOT pollute synced source)
    tagRepo.setEntityTagInstances('document', 'doc_2', [{ instance_id: '', tag_id: tagDoc2.id }])

    // Create synced siblings in doc_1 (width 100, collapsed false) and doc_2 (width 50, collapsed true)
    blockRepo.createBlock({
      id: 'b_doc1',
      document_id: 'doc_1',
      sync_group_id: 'sg_db',
      type: 'paragraph',
      content_json: JSON.stringify({
        type: 'boxBlock',
        attrs: { width: 100, collapsed: false },
        content: [{ type: 'paragraph', content: [{ type: 'text', text: '旧内容' }] }],
      }),
      content_text: '旧内容',
      sort_order: 'a0',
    })
    blockRepo.createBlock({
      id: 'b_doc2',
      document_id: 'doc_2',
      sync_group_id: 'sg_db',
      type: 'paragraph',
      content_json: JSON.stringify({
        type: 'boxBlock',
        attrs: { width: 50, collapsed: true },
        content: [{ type: 'paragraph', content: [{ type: 'text', text: '旧内容' }] }],
      }),
      content_text: '旧内容',
      sort_order: 'a0',
    })

    // Sync doc_1 with updated text + own tag
    const payload = extractBoxDocSyncPayload('doc_1', {
      type: 'doc',
      content: [
        {
          type: 'boxBlock',
          attrs: {
            blockId: 'b_doc1',
            syncGroupId: 'sg_db',
            width: 100,
            collapsed: false,
            tags: [tagShared.id],
            tagInstances: [{ instanceId: '', tagId: tagShared.id }],
          },
          content: [{ type: 'paragraph', content: [{ type: 'text', text: '同步新内容' }] }],
        },
      ],
    })
    syncService.syncDocumentBoxes(payload)

    const sib = blockRepo.getBlock('b_doc2')!
    expect(sib.content_text).toBe('同步新内容')
    const sibJson = JSON.parse(sib.content_json)
    expect(sibJson.attrs.width).toBe(50)
    expect(sibJson.attrs.collapsed).toBe(true)

    // Own tag synced to doc_2 sibling; doc_2's document tag did NOT leak onto doc_1 sibling
    const b1Tags = tagRepo.getEntityTags('block', 'b_doc1')
    const b2Tags = tagRepo.getEntityTags('block', 'b_doc2')
    expect(b1Tags).toEqual([tagShared.id])
    expect(b2Tags).toEqual([tagShared.id])

    // Property value propagation across sync group
    tagRepo.setBlockTagValue({
      block_id: 'b_doc1',
      tag_id: tagShared.id,
      instance_id: '',
      property_id: prop.id,
      val_json: JSON.stringify('同步属性值'),
    })
    blockRepo.propagateSyncGroupTagValue('sg_db', 'b_doc1', {
      tag_id: tagShared.id,
      instance_id: '',
      property_id: prop.id,
      val_json: JSON.stringify('同步属性值'),
    })
    const sibVals = tagRepo.getBlockTagValues('b_doc2')
    expect(sibVals).toHaveLength(1)
    expect(JSON.parse(sibVals[0].val_json)).toBe('同步属性值')

    // Global search deduplicates synced box to 1 row showing BOTH referencing documents
    const results = queryRepo.queryEntities({
      tagId: tagShared.id,
      entityTypes: ['block'],
      includeInherited: false,
    })
    expect(results).toHaveLength(1)
    expect(results[0].syncGroupId).toBe('sg_db')
    expect(results[0].syncReferences?.map((r) => r.documentTitle).sort()).toEqual(['文档乙', '文档甲'])
  })

  it('snapshots manualOrder when switching to date sort, sorts asc/desc, and restores manual order', () => {
    const ed = createEditor(`
      <div data-type="box-block" data-block-id="b_mid" data-created-at="2000"><p>Mid</p></div>
      <div data-type="box-block" data-block-id="b_new" data-created-at="3000"><p>New</p></div>
      <div data-type="box-block" data-block-id="b_old" data-created-at="1000"><p>Old</p></div>
    `)
    try {
      const manualOrder = snapshotTopLevelBoxOrder(ed.state.doc)
      expect(manualOrder).toEqual(['b_mid', 'b_new', 'b_old'])

      sortTopLevelBoxesInEditor(ed, 'date_asc', manualOrder)
      expect(snapshotTopLevelBoxOrder(ed.state.doc)).toEqual(['b_old', 'b_mid', 'b_new'])

      sortTopLevelBoxesInEditor(ed, 'date_desc', manualOrder)
      expect(snapshotTopLevelBoxOrder(ed.state.doc)).toEqual(['b_new', 'b_mid', 'b_old'])

      sortTopLevelBoxesInEditor(ed, 'manual', manualOrder)
      expect(snapshotTopLevelBoxOrder(ed.state.doc)).toEqual(['b_mid', 'b_new', 'b_old'])
    } finally {
      ed.destroy()
    }
  })

  it('restores date dividers when switching manual -> date_asc -> manual and manual -> date_desc -> manual', () => {
    const t1 = new Date('2026-01-01T10:00:00Z').getTime()
    const t2 = new Date('2026-02-02T10:00:00Z').getTime()
    const ed = createEditor(`
      <div data-type="box-block" data-block-id="b_late" data-created-at="${t2}"><p>Late</p></div>
      <div data-type="box-block" data-block-id="b_early" data-created-at="${t1}"><p>Early</p></div>
    `)
    const countDividers = () => {
      let c = 0
      ed.state.doc.forEach((n) => {
        if (n.type.name === 'dateDivider') c += 1
      })
      return c
    }

    try {
      ed.commands.generateMissingDateDividers()
      expect(countDividers()).toBeGreaterThan(0)
      const manualOrder = snapshotTopLevelBoxOrder(ed.state.doc)

      sortTopLevelBoxesInEditor(ed, 'date_asc', manualOrder)
      expect(countDividers()).toBeGreaterThan(0)

      sortTopLevelBoxesInEditor(ed, 'manual', manualOrder)
      expect(countDividers()).toBeGreaterThan(0)

      sortTopLevelBoxesInEditor(ed, 'date_desc', manualOrder)
      expect(countDividers()).toBe(0)

      sortTopLevelBoxesInEditor(ed, 'manual', manualOrder)
      expect(countDividers()).toBeGreaterThan(0)
    } finally {
      ed.destroy()
    }
  })

  it('broadcasts sync ref invalidation to all registered editors', () => {
    const edA = createEditor('<div data-type="box-block" data-block-id="ba"><p>A</p></div>')
    const edB = createEditor('<div data-type="box-block" data-block-id="bb"><p>B</p></div>')
    let hitsA = 0
    let hitsB = 0
    try {
      registerEditor('sync_a', {
        editor: edA,
        documentId: 'doc_a',
        getBlockValuesMap: () => ({}),
        onSyncRefsInvalidated: () => {
          hitsA += 1
        },
      })
      registerEditor('sync_b', {
        editor: edB,
        documentId: 'doc_b',
        getBlockValuesMap: () => ({}),
        onSyncRefsInvalidated: () => {
          hitsB += 1
        },
      })
      broadcastSyncRefsInvalidated()
      expect(hitsA).toBe(1)
      expect(hitsB).toBe(1)
    } finally {
      edA.destroy()
      edB.destroy()
    }
  })

  it('clears syncGroupId on the new sibling box when calling insertSiblingBox inside a synced box', () => {
    const ed = createEditor(
      '<div data-type="box-block" data-block-id="b_sync" data-sync-group-id="sg_1"><p>Hello</p></div>'
    )
    try {
      ed.commands.setTextSelection(7)
      const ok = ed.commands.insertSiblingBox()
      expect(ok).toBe(true)
      expect(ed.state.doc.childCount).toBe(2)
      expect(ed.state.doc.child(0).attrs.syncGroupId).toBe('sg_1')
      expect(ed.state.doc.child(1).attrs.syncGroupId).toBeNull()
    } finally {
      ed.destroy()
    }
  })
})
