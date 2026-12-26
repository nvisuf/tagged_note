import { describe, it, expect, beforeEach } from 'vitest'
import { createSqliteAdapter, DEFAULT_STORAGE_ROOT_ID, type DatabaseAdapter } from '../sqlite-adapter'
import { DocumentRepository } from './document-repo'
import { BlockRepository } from './block-repo'
import { TagRepository } from './tag-repo'
import { FolderRepository } from './folder-repo'
import { AssetRepository } from './asset-repo'
import { QueryRepository } from './query-repo'
import { TagSchemaCache } from '../../services/tag-schema-cache'
import { backfillBlockAssetsInDatabase } from '../backfill-assets'

describe('v1 Repositories (Folder, Asset, Polymorphic Tag, Backfill)', () => {
  let db: DatabaseAdapter
  let docRepo: DocumentRepository
  let blockRepo: BlockRepository
  let tagRepo: TagRepository
  let folderRepo: FolderRepository
  let assetRepo: AssetRepository

  beforeEach(async () => {
    db = await createSqliteAdapter({ inMemory: true })
    docRepo = new DocumentRepository(db)
    blockRepo = new BlockRepository(db)
    tagRepo = new TagRepository(db)
    folderRepo = new FolderRepository(db)
    assetRepo = new AssetRepository(db)
  })

  it('manages Folder CRUD, tree, ancestor chains with cycle detection, move validation, and trash', () => {
    const fRoot = folderRepo.createFolder({ id: 'f_root', name: '世界观', sort_order: 'a0' })
    const fChars = folderRepo.createFolder({ id: 'f_chars', parent_id: fRoot.id, name: '角色', sort_order: 'a0' })
    const fBoss = folderRepo.createFolder({ id: 'f_boss', parent_id: fChars.id, name: 'Boss', sort_order: 'a0' })

    expect(folderRepo.getAncestorFolderIds(fBoss.id)).toEqual(['f_root', 'f_chars'])
    expect(folderRepo.getAncestorFolderIds(fBoss.id, { includeSelf: true })).toEqual(['f_root', 'f_chars', 'f_boss'])
    expect(folderRepo.getDescendantFolderIds(fRoot.id)).toEqual(['f_chars', 'f_boss'])

    const tree = folderRepo.getFolderTree()
    expect(tree).toHaveLength(1)
    expect(tree[0].folder.id).toBe('f_root')
    expect(tree[0].children[0].children[0].folder.id).toBe('f_boss')

    // Reject moving folder into itself or its descendant
    expect(() => folderRepo.moveFolder('f_root', 'f_root')).toThrow()
    expect(() => folderRepo.moveFolder('f_root', 'f_boss')).toThrow()

    // Valid move: f_boss -> root
    folderRepo.moveFolder('f_boss', null, 'a1')
    expect(folderRepo.getAncestorFolderIds('f_boss')).toEqual([])
    expect(folderRepo.getFolderTree().map((n) => n.folder.id)).toEqual(['f_root', 'f_boss'])

    // Cycle safety if DB row is manually corrupted
    db.execute('UPDATE folders SET parent_id = ? WHERE id = ?', ['f_chars', 'f_root'])
    expect(folderRepo.getAncestorFolderIds('f_chars')).toEqual(['f_root'])

    // Trash & restore
    folderRepo.trashFolder('f_boss')
    expect(folderRepo.getFolder('f_boss')).toBeNull()
    expect(folderRepo.listTrashedFolders().map((f) => f.id)).toEqual(['f_boss'])
    folderRepo.restoreFolder('f_boss')
    expect(folderRepo.getFolder('f_boss')?.name).toBe('Boss')
  })

  it('manages Asset CRUD, idempotent upsertAssetByPath, filtering, and syncBlockAssets', () => {
    const f1 = folderRepo.createFolder({ id: 'f1', name: '概念图' })
    const doc = docRepo.createDocument({ id: 'd1', title: '美术集', folder_id: f1.id })
    const b1 = blockRepo.createBlock({
      id: 'b1',
      document_id: doc.id,
      type: 'paragraph',
      content_json: '{}',
      content_text: '图',
      sort_order: 'a0',
    })

    const first = assetRepo.upsertAssetByPath({
      folder_id: f1.id,
      relative_path: 'assets/art1.png',
      original_name: 'art1.png',
      ext: 'png',
      mime_type: 'image/png',
      asset_kind: 'image',
      preview_status: 'ready',
    })
    expect(first.created).toBe(true)

    const second = assetRepo.upsertAssetByPath({
      relative_path: 'assets/art1.png',
      original_name: 'art1.png',
      ext: 'png',
      mime_type: 'image/png',
      asset_kind: 'image',
    })
    expect(second.created).toBe(false)
    expect(second.asset.id).toBe(first.asset.id)

    const a2 = assetRepo.createAsset({
      relative_path: 'assets/theme.mp3',
      original_name: 'theme.mp3',
      ext: 'mp3',
      mime_type: 'audio/mpeg',
      asset_kind: 'audio',
    })

    expect(assetRepo.listAssets({ folderId: f1.id }).map((a) => a.id)).toEqual([first.asset.id])
    expect(assetRepo.listAssets({ assetKind: 'audio' }).map((a) => a.id)).toEqual([a2.id])

    assetRepo.syncBlockAssets(b1.id, [
      { assetId: first.asset.id, role: 'embed' },
      { assetId: a2.id, role: 'attachment' },
    ])
    expect(assetRepo.getBlockAssets(b1.id).map((a) => `${a.id}:${a.role}`)).toEqual([
      `${first.asset.id}:embed`,
      `${a2.id}:attachment`,
    ])

    // Replacing removes old link
    assetRepo.syncBlockAssets(b1.id, [{ assetId: first.asset.id, role: 'inline' }])
    expect(assetRepo.getBlockAssets(b1.id).map((a) => `${a.id}:${a.role}`)).toEqual([
      `${first.asset.id}:inline`,
    ])
  })

  it('supports polymorphic entity tags, batch loading, inherited-schema values, and top-down override clearing', () => {
    const parentTag = tagRepo.createTag({ id: 't_char', name: '人物' })
    const childTag = tagRepo.createTag({ id: 't_boss', name: 'Boss' })
    tagRepo.addParentTag(childTag.id, parentTag.id)

    const propPower = tagRepo.createProperty({ id: 'p_power', name: '战力', type: 'number' })
    tagRepo.attachPropertyToTag(parentTag.id, propPower.id)

    const fRoot = folderRepo.createFolder({ id: 'f_root', name: 'Root' })
    const fChild = folderRepo.createFolder({ id: 'f_child', parent_id: fRoot.id, name: 'Child' })
    const doc = docRepo.createDocument({ id: 'doc_1', title: 'Doc 1', folder_id: fChild.id })
    const b1 = blockRepo.createBlock({
      id: 'b_1',
      document_id: doc.id,
      type: 'paragraph',
      content_json: '{}',
      content_text: 'Boss 1',
      sort_order: 'a0',
    })
    const b2 = blockRepo.createBlock({
      id: 'b_2',
      document_id: doc.id,
      type: 'paragraph',
      content_json: '{}',
      content_text: 'Boss 2',
      sort_order: 'a1',
    })
    const asset = assetRepo.createAsset({
      id: 'a_1',
      folder_id: fChild.id,
      relative_path: 'assets/boss.png',
      original_name: 'boss.png',
      ext: 'png',
      mime_type: 'image/png',
      asset_kind: 'image',
    })

    // Tag all entity levels with childTag (which inherits propPower from parentTag!)
    tagRepo.setEntityTags('folder', fRoot.id, [childTag.id])
    tagRepo.setEntityTags('folder', fChild.id, [childTag.id])
    tagRepo.setEntityTags('document', doc.id, [childTag.id])
    tagRepo.setEntityTagInstances('block', b1.id, [
      { instance_id: '', tag_id: childTag.id },
      { instance_id: 'inst_extra', tag_id: childTag.id },
    ])
    tagRepo.setEntityTags('block', b2.id, [childTag.id])
    tagRepo.setEntityTags('asset', asset.id, [childTag.id])

    // Primary-instance overrides across folder/doc/blocks/asset + a secondary instance on b1
    for (const [type, id, val] of [
      ['folder', fRoot.id, 100],
      ['folder', fChild.id, 200],
      ['document', doc.id, 300],
      ['block', b1.id, 400],
      ['block', b2.id, 500],
      ['asset', asset.id, 600],
    ] as const) {
      tagRepo.setEntityTagValue({
        entity_type: type,
        entity_id: id,
        tag_id: childTag.id,
        instance_id: '',
        property_id: propPower.id,
        val_json: JSON.stringify(val),
        val_num_min: val,
        val_num_max: val,
      })
    }
    tagRepo.setEntityTagValue({
      entity_type: 'block',
      entity_id: b1.id,
      tag_id: childTag.id,
      instance_id: 'inst_extra',
      property_id: propPower.id,
      val_json: JSON.stringify(999),
      val_num_min: 999,
      val_num_max: 999,
    })

    // Inherited-schema property values must be returned by getEntityTagValues & getBatchEntityTagsAndValues
    expect(tagRepo.getEntityTagValues('block', b1.id, childTag.id, '')).toHaveLength(1)
    const batch = tagRepo.getBatchEntityTagsAndValues([
      { entityType: 'folder', entityId: fRoot.id },
      { entityType: 'document', entityId: doc.id },
      { entityType: 'block', entityId: b1.id },
    ])
    expect(batch.tagsByKey[`folder:${fRoot.id}`]).toHaveLength(1)
    expect(batch.tagsByKey[`block:${b1.id}`]).toHaveLength(2)
    expect(batch.valuesByKey[`document:${doc.id}`]).toHaveLength(1)

    // Document-level override count & clear: affects b1('') and b2(''), preserves b1('inst_extra') & doc itself
    expect(tagRepo.countDescendantPropertyOverrides('document', doc.id, childTag.id, propPower.id)).toBe(2)
    expect(tagRepo.clearDescendantPropertyOverrides('document', doc.id, childTag.id, propPower.id)).toBe(2)
    expect(tagRepo.getEntityTagValues('block', b1.id, childTag.id, '')).toEqual([])
    expect(tagRepo.getEntityTagValues('block', b1.id, childTag.id, 'inst_extra')).toHaveLength(1)
    expect(tagRepo.getEntityTagValues('document', doc.id, childTag.id, '')).toHaveLength(1)

    // Folder-level override count & clear from fRoot: affects fChild, doc, asset (3), preserves fRoot
    expect(tagRepo.countDescendantPropertyOverrides('folder', fRoot.id, childTag.id, propPower.id)).toBe(3)
    expect(tagRepo.clearDescendantPropertyOverrides('folder', fRoot.id, childTag.id, propPower.id)).toBe(3)
    expect(tagRepo.getEntityTagValues('folder', fRoot.id, childTag.id, '')).toHaveLength(1)
    expect(tagRepo.getEntityTagValues('folder', fChild.id, childTag.id, '')).toEqual([])
    expect(tagRepo.getEntityTagValues('document', doc.id, childTag.id, '')).toEqual([])
    expect(tagRepo.getEntityTagValues('asset', asset.id, childTag.id, '')).toEqual([])
  })

  it('idempotently backfills existing /api/assets/... and /assets/... image references from blocks', () => {
    const doc = docRepo.createDocument({ id: 'doc_img', title: '图片回填测试' })
    const hash = 'a'.repeat(64)
    blockRepo.createBlock({
      id: 'b_img_1',
      document_id: doc.id,
      type: 'boxBlock',
      content_json: JSON.stringify({
        type: 'boxBlock',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'inlineImage', attrs: { src: '/assets/inline_icon.png' } }],
          },
          {
            type: 'image',
            attrs: { src: `/api/assets/${hash}.jpg` },
          },
        ],
      }),
      content_text: '',
      sort_order: 'a0',
    })

    const first = backfillBlockAssetsInDatabase(db, assetRepo)
    expect(first).toEqual({ scannedBlocks: 1, createdAssets: 2, linkedBlockAssets: 2 })

    const hashAsset = assetRepo.getAssetByRootPath(DEFAULT_STORAGE_ROOT_ID, `assets/${hash}.jpg`)
    expect(hashAsset?.sha256).toBe(hash)
    expect(hashAsset?.ext).toBe('jpg')
    expect(hashAsset?.mime_type).toBe('image/jpeg')

    const links = assetRepo.getBlockAssets('b_img_1')
    expect(links.map((l) => `${l.relative_path}:${l.role}`)).toEqual([
      'assets/inline_icon.png:inline',
      `assets/${hash}.jpg:embed`,
    ])

    // Re-running backfill must be completely idempotent
    const second = backfillBlockAssetsInDatabase(db, assetRepo)
    expect(second).toEqual({ scannedBlocks: 1, createdAssets: 0, linkedBlockAssets: 0 })
  })

  it('queries multi-entity types with spatial inheritance and nearest-override shadowing via QueryRepository.queryEntities', () => {
    const schemaCache = new TagSchemaCache(db)
    tagRepo.setOnSchemaChange(() => schemaCache.reload())
    const queryRepo = new QueryRepository(db, schemaCache)

    const tEntity = tagRepo.createTag({ id: 't_entity', name: '实体' })
    const tBoss = tagRepo.createTag({ id: 't_boss', name: 'Boss' })
    tagRepo.addParentTag(tBoss.id, tEntity.id)

    const pPower = tagRepo.createProperty({ id: 'p_power', name: '战力', type: 'number' })
    tagRepo.attachPropertyToTag(tEntity.id, pPower.id)

    const fRoot = folderRepo.createFolder({ id: 'f_root', name: 'DMC' })
    const fSub = folderRepo.createFolder({ id: 'f_sub', parent_id: fRoot.id, name: '角色' })
    const doc = docRepo.createDocument({ id: 'doc_1', title: '维吉尔', folder_id: fSub.id })
    const bInherit = blockRepo.createBlock({
      id: 'b_inherit',
      document_id: doc.id,
      type: 'boxBlock',
      content_json: '{}',
      content_text: '继承战力块',
      sort_order: 'a0',
    })
    const bOverride = blockRepo.createBlock({
      id: 'b_override',
      document_id: doc.id,
      type: 'boxBlock',
      content_json: '{}',
      content_text: '覆写战力块',
      sort_order: 'a1',
    })
    const asset = assetRepo.createAsset({
      id: 'a_art',
      folder_id: fSub.id,
      relative_path: 'assets/vergil.png',
      original_name: 'vergil.png',
      ext: 'png',
      mime_type: 'image/png',
      asset_kind: 'image',
    })

    // Tag fRoot with tBoss (power = 100)
    tagRepo.setEntityTags('folder', fRoot.id, [tBoss.id])
    tagRepo.setEntityTagValue({
      entity_type: 'folder',
      entity_id: fRoot.id,
      tag_id: tBoss.id,
      instance_id: '',
      property_id: pPower.id,
      val_json: JSON.stringify(100),
      val_num_min: 100,
      val_num_max: 100,
    })

    // bOverride explicitly sets primary tBoss power = 20 (below query threshold!)
    tagRepo.setEntityTags('block', bOverride.id, [tBoss.id])
    tagRepo.setEntityTagValue({
      entity_type: 'block',
      entity_id: bOverride.id,
      tag_id: tBoss.id,
      instance_id: '',
      property_id: pPower.id,
      val_json: JSON.stringify(20),
      val_num_min: 20,
      val_num_max: 20,
    })

    // Direct-only query on all entityTypes for tEntity (expanded to tBoss via TagSchemaCache)
    const directRes = queryRepo.queryEntities({
      tagId: tEntity.id,
      entityTypes: ['folder', 'document', 'block', 'asset'],
      includeInherited: false,
    })
    expect(directRes.map((r) => `${r.entityType}:${r.entityId}:${r.matchType}`).sort()).toEqual([
      `block:${bOverride.id}:direct`,
      `folder:${fRoot.id}:direct`,
    ])

    // Inherited tag-only query hits folder, subfolder, document, both blocks, and asset
    const inheritedTagRes = queryRepo.queryEntities({
      tagId: tEntity.id,
      entityTypes: ['folder', 'document', 'block', 'asset'],
      includeInherited: true,
    })
    expect(inheritedTagRes.map((r) => `${r.entityType}:${r.entityId}:${r.matchType}`).sort()).toEqual([
      `asset:${asset.id}:inherited`,
      `block:${bInherit.id}:inherited`,
      `block:${bOverride.id}:direct`,
      `document:${doc.id}:inherited`,
      `folder:${fRoot.id}:direct`,
      `folder:${fSub.id}:inherited`,
    ])

    // Inherited property query (power >= 80): bOverride shadowed to 20 MUST NOT match!
    const propRes = queryRepo.queryEntities({
      tagId: tEntity.id,
      propertyId: pPower.id,
      numMin: 80,
      entityTypes: ['folder', 'document', 'block', 'asset'],
      includeInherited: true,
    })
    const propKeys = propRes.map((r) => `${r.entityType}:${r.entityId}:${r.matchType}`).sort()
    expect(propKeys).toEqual([
      `asset:${asset.id}:inherited`,
      `block:${bInherit.id}:inherited`,
      `document:${doc.id}:inherited`,
      `folder:${fRoot.id}:direct`,
      `folder:${fSub.id}:inherited`,
    ])
    expect(propRes.some((r) => r.entityId === bOverride.id)).toBe(false)
  })

  it('matches assets and folder-inherited assets when searching by tag alias', () => {
    const f = folderRepo.createFolder({ id: 'f_alias', name: '文件夹' })
    const aDirect = assetRepo.createAsset({
      id: 'a_direct',
      relative_path: 'a_direct.png',
      original_name: 'shot1.png',
      ext: 'png',
      mime_type: 'image/png',
      asset_kind: 'image',
    })
    const aInherited = assetRepo.createAsset({
      id: 'a_inherited',
      folder_id: f.id,
      relative_path: 'a_inherited.png',
      original_name: 'shot2.png',
      ext: 'png',
      mime_type: 'image/png',
      asset_kind: 'image',
    })
    const t = tagRepo.createTag({ id: 'tag_vergil', name: '维吉尔', aliases: ['V哥', 'BlueCoat'] })
    tagRepo.setEntityTags('asset', aDirect.id, [t.id])
    tagRepo.setEntityTags('folder', f.id, [t.id])

    const matched = assetRepo.listAssets({ search: 'bluecoat' }).map((a) => a.id).sort()
    expect(matched).toEqual([aDirect.id, aInherited.id].sort())
  })
})
