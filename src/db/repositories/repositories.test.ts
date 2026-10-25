import { describe, it, expect, beforeEach } from 'vitest'
import { createSqliteAdapter, type DatabaseAdapter } from '../sqlite-adapter'
import { DocumentRepository } from './document-repo'
import { BlockRepository } from './block-repo'
import { TagRepository } from './tag-repo'
import { QueryRepository } from './query-repo'

describe('SQLite Repositories Integration', () => {
  let db: DatabaseAdapter
  let docRepo: DocumentRepository
  let blockRepo: BlockRepository
  let tagRepo: TagRepository
  let queryRepo: QueryRepository

  beforeEach(async () => {
    db = await createSqliteAdapter({ inMemory: true })
    docRepo = new DocumentRepository(db)
    blockRepo = new BlockRepository(db)
    tagRepo = new TagRepository(db)
    queryRepo = new QueryRepository(db)
  })

  it('performs CRUD on Documents', () => {
    const doc = docRepo.createDocument({ id: 'doc_1', title: 'DMC3 笔记' })
    expect(doc.title).toBe('DMC3 笔记')

    const retrieved = docRepo.getDocument('doc_1')
    expect(retrieved?.id).toBe('doc_1')

    const list = docRepo.listDocuments()
    expect(list.length).toBe(1)

    docRepo.deleteDocument('doc_1')
    expect(docRepo.getDocument('doc_1')).toBeNull()
  })

  it('performs CRUD and ordering on Blocks', () => {
    docRepo.createDocument({ id: 'doc_1', title: 'DMC3 笔记' })

    blockRepo.createBlock({
      id: 'b1',
      document_id: 'doc_1',
      parent_block_id: null,
      type: 'paragraph',
      content_json: '{"text":"First"}',
      content_text: 'First line',
      sort_order: 'a0',
    })

    blockRepo.createBlock({
      id: 'b2',
      document_id: 'doc_1',
      parent_block_id: null,
      type: 'paragraph',
      content_json: '{"text":"Second"}',
      content_text: 'Second line',
      sort_order: 'a1',
    })

    const blocks = blockRepo.getBlocksByDocument('doc_1')
    expect(blocks.map(b => b.id)).toEqual(['b1', 'b2'])

    // Update block
    blockRepo.updateBlock('b1', { content_text: 'First line edited' })
    expect(blockRepo.getBlock('b1')?.content_text).toBe('First line edited')
  })

  it('manages Tags, Properties and BlockTagValues with numerical range query', () => {
    docRepo.createDocument({ id: 'doc_1', title: 'DMC3 笔记' })
    blockRepo.createBlock({
      id: 'b_vergil',
      document_id: 'doc_1',
      parent_block_id: null,
      type: 'paragraph',
      content_json: '{"text":"Vergil"}',
      content_text: '维吉尔 28岁',
      sort_order: 'a0',
    })

    // Create Tag
    const tag = tagRepo.createTag({ id: 'tag_person', name: '人物', icon: '👤' })
    expect(tag.id).toBe('tag_person')

    // Add Property: age (number/range)
    const prop = tagRepo.addTagProperty({
      id: 'prop_age',
      tag_id: 'tag_person',
      name: '年龄',
      type: 'range',
    })
    expect(prop.name).toBe('年龄')

    // Attach Tag to Block
    tagRepo.setBlockTags('b_vergil', ['tag_person'])
    expect(tagRepo.getBlockTags('b_vergil')).toEqual(['tag_person'])

    // Set Property Value: age 28
    tagRepo.setBlockTagValue({
      block_id: 'b_vergil',
      tag_id: 'tag_person',
      property_id: 'prop_age',
      val_json: JSON.stringify({ type: 'exact', value: 28 }),
      val_num_min: 28,
      val_num_max: 28,
    })

    // Query: search people between age 25 and 45
    const matched = queryRepo.queryBlocksByTagAndProperty({
      tag_id: 'tag_person',
      property_id: 'prop_age',
      num_min: 25,
      num_max: 45,
    })
    expect(matched.length).toBe(1)
    expect(matched[0].id).toBe('b_vergil')

    // Query: search people age > 50 (should be empty)
    const emptyMatch = queryRepo.queryBlocksByTagAndProperty({
      tag_id: 'tag_person',
      property_id: 'prop_age',
      num_min: 50,
      num_max: 60,
    })
    expect(emptyMatch.length).toBe(0)
  })

  it('manages Tag Relations', () => {
    tagRepo.createTag({ id: 'tag_vergil', name: '维吉尔' })
    tagRepo.createTag({ id: 'tag_dante', name: '但丁' })

    tagRepo.createTagRelation({
      id: 'rel_1',
      source_tag_id: 'tag_vergil',
      relation_name: '弟弟',
      target_tag_id: 'tag_dante',
      inverse_name: '哥哥',
      is_bidirectional: false,
    })

    const relsFromVergil = tagRepo.getTagRelations('tag_vergil')
    expect(relsFromVergil.length).toBe(1)
    expect(relsFromVergil[0].relation_name).toBe('弟弟')
    expect(relsFromVergil[0].target_tag_id).toBe('tag_dante')

    // Query reverse relations for Dante
    const relsForDante = tagRepo.getTagRelations('tag_dante')
    expect(relsForDante.length).toBe(1)
    expect(relsForDante[0].relation_name).toBe('哥哥')
  })

  it('triggers onPersist on mutation and can restore state from exported binary', async () => {
    let persistedBytes: Uint8Array | null = null
    const adapter = await createSqliteAdapter({
      inMemory: true,
      onPersist: (data) => {
        persistedBytes = data
      },
    })

    const customTagRepo = new TagRepository(adapter)
    customTagRepo.createTag({
      id: 'tag_persistent',
      name: '持久化标签',
      icon: '💾',
      color: '#10b981',
    })

    // Force flush
    if ('persistNow' in adapter) {
      (adapter as any).persistNow()
    }

    expect(persistedBytes).not.toBeNull()
    expect(persistedBytes!.length).toBeGreaterThan(0)

    // Re-hydrate a completely new database from the persisted bytes
    const restoredAdapter = await createSqliteAdapter({
      initialData: persistedBytes!,
    })
    const restoredTagRepo = new TagRepository(restoredAdapter)
    const restoredTag = restoredTagRepo.getTag('tag_persistent')

    expect(restoredTag).not.toBeNull()
    expect(restoredTag?.name).toBe('持久化标签')
  })
})
