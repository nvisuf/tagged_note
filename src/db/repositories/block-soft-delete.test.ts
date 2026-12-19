import { describe, it, expect } from 'vitest'
import { createSqliteAdapter } from '../sqlite-adapter'
import { DocumentRepository } from './document-repo'
import { BlockRepository } from './block-repo'
import { TagRepository } from './tag-repo'
import { QueryRepository } from './query-repo'
import { TagSchemaCache } from '../../services/tag-schema-cache'

describe('Block soft-delete, trash grouping, and fallback restore', () => {
  async function setup() {
    const db = await createSqliteAdapter({ inMemory: true })
    const docRepo = new DocumentRepository(db)
    const blockRepo = new BlockRepository(db)
    const tagRepo = new TagRepository(db)
    const cache = new TagSchemaCache(db)
    const queryRepo = new QueryRepository(db, cache)
    return { db, docRepo, blockRepo, tagRepo, queryRepo }
  }

  it('soft-deletes a subtree while preserving tags and filtering all query views', async () => {
    const { docRepo, blockRepo, tagRepo, queryRepo } = await setup()
    const doc = docRepo.createDocument({ id: 'd1', title: '主文档' })
    const tag = tagRepo.createTag({ id: 't1', name: '重要' })
    const prop = tagRepo.addTagProperty({ id: 'p1', tag_id: tag.id, name: '备注', type: 'text' })

    blockRepo.createBlock({
      id: 'b_root',
      document_id: doc.id,
      type: 'boxBlock',
      content_json: '{"type":"boxBlock","content":[{"type":"paragraph"}]}',
      content_text: '父盒子关键字',
      sort_order: 'a00000',
    })
    blockRepo.createBlock({
      id: 'b_child',
      document_id: doc.id,
      parent_block_id: 'b_root',
      type: 'boxBlock',
      content_json: '{"type":"boxBlock","content":[{"type":"paragraph"}]}',
      content_text: '子盒子关键字',
      sort_order: 'a00001',
    })

    tagRepo.setBlockTags('b_root', ['t1'])
    tagRepo.setBlockTagValue({
      block_id: 'b_root',
      tag_id: 't1',
      property_id: prop.id,
      val_json: JSON.stringify('保留属性'),
    })

    const trashedIds = blockRepo.trashBlockSubtree('b_root', 5000)
    expect(trashedIds).toEqual(['b_root', 'b_child'])

    // Excluded from normal reads and searches
    expect(blockRepo.getBlocksByDocument(doc.id)).toEqual([])
    expect(blockRepo.getBlock('b_root')).toBeNull()
    expect(queryRepo.searchFTS('关键字')).toEqual([])
    expect(queryRepo.queryBlocksByTag('t1')).toEqual([])
    expect(queryRepo.queryBlocksByTagAndProperty({ property_id: prop.id })).toEqual([])

    // Tags still preserved
    expect(tagRepo.getBlockTags('b_root')).toEqual(['t1'])
    expect(tagRepo.getBlockTagValues('b_root', 't1')).toHaveLength(1)

    // Grouped cleanly as 1 root entry with descendantCount = 1
    const groups = blockRepo.listTrashedBlockGroups()
    expect(groups).toHaveLength(1)
    expect(groups[0].rootBlock.id).toBe('b_root')
    expect(groups[0].descendantCount).toBe(1)
    expect(groups[0].tagIds).toEqual(['t1'])
    expect(groups[0].documentTitle).toBe('主文档')

    // Restore brings both back with tags intact
    const res = blockRepo.restoreBlockSubtree('b_root')
    expect(res).toEqual({
      status: 'restored',
      restoredIds: ['b_root', 'b_child'],
      documentId: 'd1',
      documentTitle: '主文档',
      fallbackToEnd: false,
    })
    expect(blockRepo.getBlocksByDocument(doc.id).map((b) => b.id)).toEqual(['b_root', 'b_child'])
    expect(queryRepo.searchFTS('父盒子关键字')).toHaveLength(1)
    expect(tagRepo.getBlockTagValues('b_root', 't1')).toHaveLength(1)
  })

  it('falls back to end of document when original parent block is missing/trashed', async () => {
    const { docRepo, blockRepo } = await setup()
    const doc = docRepo.createDocument({ id: 'd1', title: '测试' })
    blockRepo.createBlock({
      id: 'b_parent',
      document_id: doc.id,
      type: 'boxBlock',
      content_json: '{}',
      content_text: 'parent',
      sort_order: 'a00000',
    })
    blockRepo.createBlock({
      id: 'b_child',
      document_id: doc.id,
      parent_block_id: 'b_parent',
      type: 'boxBlock',
      content_json: '{}',
      content_text: 'child',
      sort_order: 'a00001',
    })
    blockRepo.trashBlock('b_child', 1000)
    blockRepo.deleteBlock('b_parent')
    blockRepo.createBlock({
      id: 'b_other',
      document_id: doc.id,
      type: 'boxBlock',
      content_json: '{}',
      content_text: 'other',
      sort_order: 'a00005',
    })

    const res = blockRepo.restoreBlockSubtree('b_child')
    expect(res.status).toBe('restored')
    if (res.status === 'restored') {
      expect(res.fallbackToEnd).toBe(true)
      const restored = blockRepo.getBlock('b_child')
      expect(restored?.parent_block_id).toBeNull()
      expect(restored?.sort_order).toBe('a00006')
    }
  })

  it('handles trashed parent document and cross-document restore', async () => {
    const { docRepo, blockRepo } = await setup()
    const doc1 = docRepo.createDocument({ id: 'd1', title: '旧文档' })
    const doc2 = docRepo.createDocument({ id: 'd2', title: '新文档' })
    blockRepo.createBlock({
      id: 'b1',
      document_id: doc1.id,
      type: 'boxBlock',
      content_json: '{}',
      content_text: '孤儿块',
      sort_order: 'a00000',
    })
    blockRepo.trashBlock('b1', 1000)
    docRepo.trashDocument(doc1.id)

    const promptRes = blockRepo.restoreBlockSubtree('b1')
    expect(promptRes).toEqual({
      status: 'parent_doc_trashed',
      documentId: 'd1',
      documentTitle: '旧文档',
    })

    // Cross-document restore into doc2
    const crossRes = blockRepo.restoreBlockSubtree('b1', { targetDocumentId: doc2.id })
    expect(crossRes.status).toBe('restored')
    expect(blockRepo.getBlock('b1')?.document_id).toBe('d2')
  })

  it('permanently deletes trashed subtree and cascades tag cleanup', async () => {
    const { db, docRepo, blockRepo, tagRepo } = await setup()
    const doc = docRepo.createDocument({ id: 'd1', title: 'Doc' })
    tagRepo.createTag({ id: 't1', name: 'Tag' })
    blockRepo.createBlock({
      id: 'b1',
      document_id: doc.id,
      type: 'boxBlock',
      content_json: '{}',
      content_text: 'delete me',
      sort_order: 'a00000',
    })
    tagRepo.setBlockTags('b1', ['t1'])
    blockRepo.trashBlock('b1', 1000)

    blockRepo.deleteBlockSubtreePermanently('b1')
    expect(blockRepo.getBlock('b1', true)).toBeNull()
    expect(db.query('SELECT * FROM entity_tags WHERE entity_id = ?', ['b1'])).toEqual([])
  })
})
