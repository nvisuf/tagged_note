import { describe, it, expect } from 'vitest'
import { createSqliteAdapter } from '../sqlite-adapter'
import { DocumentRepository } from './document-repo'
import { BlockRepository } from './block-repo'
import { TagRepository } from './tag-repo'
import { SnapshotRepository } from './snapshot-repo'

describe('SnapshotRepository', () => {
  async function setup(nowFn?: () => number) {
    const db = await createSqliteAdapter({ inMemory: true })
    const docRepo = new DocumentRepository(db)
    const blockRepo = new BlockRepository(db)
    const tagRepo = new TagRepository(db)
    const snapRepo = new SnapshotRepository(db, nowFn)
    return { db, docRepo, blockRepo, tagRepo, snapRepo }
  }

  it('captures, deduplicates unchanged auto snapshots, and restores document with FK safety', async () => {
    let clock = 1_000_000
    const { docRepo, blockRepo, tagRepo, snapRepo } = await setup(() => clock)

    const doc = docRepo.createDocument({ id: 'd1', title: '原始标题' })
    const tagKeep = tagRepo.createTag({ id: 't_keep', name: '保留标签' })
    const tagDrop = tagRepo.createTag({ id: 't_drop', name: '将被删标签' })
    const prop = tagRepo.addTagProperty({ id: 'p1', tag_id: tagKeep.id, name: '说明', type: 'text' })

    blockRepo.createBlock({
      id: 'b1',
      document_id: doc.id,
      type: 'boxBlock',
      content_json: JSON.stringify({ type: 'boxBlock', content: [{ type: 'paragraph', content: [{ type: 'text', text: '旧内容' }] }] }),
      content_text: '旧内容',
      sort_order: 'a00000',
    })
    tagRepo.setBlockTags('b1', [tagKeep.id, tagDrop.id])
    tagRepo.setBlockTagValue({ block_id: 'b1', tag_id: tagKeep.id, property_id: prop.id, val_json: JSON.stringify('属性值1') })

    const s1 = snapRepo.captureSnapshot(doc.id, { trigger: 'auto' })
    expect(s1).not.toBeNull()
    expect(s1?.summary).toBe('初始版本')

    // Unchanged auto snapshot deduplicates
    clock += 10 * 60 * 1000
    expect(snapRepo.captureAutoSnapshotIfDue(doc.id)).toBeNull()

    // Modify document, soft-delete b1, permanently delete tagDrop
    docRepo.updateDocument(doc.id, { title: '改后标题' })
    blockRepo.trashBlock('b1')
    blockRepo.createBlock({
      id: 'b2',
      document_id: doc.id,
      type: 'boxBlock',
      content_json: JSON.stringify({ type: 'boxBlock', content: [{ type: 'paragraph', content: [{ type: 'text', text: '新内容' }] }] }),
      content_text: '新内容',
      sort_order: 'a00001',
    })
    tagRepo.deleteTag(tagDrop.id)

    // Restore s1 -> creates before_restore backup, handles trashed b1 ID collision & deleted tagDrop safely
    clock += 1000
    const res = snapRepo.restoreDocumentFromSnapshot(s1!.id)
    expect(res.restoredBlockCount).toBe(1)
    expect(res.backupSnapshotId).not.toBeNull()

    expect(docRepo.getDocument(doc.id)?.title).toBe('原始标题')
    const blocksAfter = blockRepo.getBlocksByDocument(doc.id)
    expect(blocksAfter.map((b) => b.id)).toEqual(['b1'])
    expect(blocksAfter[0].content_text).toBe('旧内容')
    expect(tagRepo.getBlockTags('b1')).toEqual(['t_keep'])
    expect(tagRepo.getBlockTagValues('b1', 't_keep')).toHaveLength(1)

    // Backup snapshot captured the pre-restore state ('改后标题' / 'b2')
    const backup = snapRepo.getSnapshot(res.backupSnapshotId!)
    expect(backup?.trigger).toBe('before_restore')
    expect(backup?.payload.title).toBe('改后标题')
    expect(backup?.payload.blocks.map((b) => b.id)).toEqual(['b2'])
  })

  it('clones a single nested box subtree from snapshot with fresh IDs and tags', async () => {
    const { docRepo, blockRepo, tagRepo, snapRepo } = await setup()
    const doc = docRepo.createDocument({ id: 'd1', title: 'Doc' })
    tagRepo.createTag({ id: 't1', name: 'Tag1' })

    blockRepo.createBlock({
      id: 'b_p',
      document_id: doc.id,
      type: 'boxBlock',
      content_json: JSON.stringify({ type: 'boxBlock', content: [{ type: 'boxRef', blockId: 'b_c' }] }),
      content_text: '父块',
      sort_order: 'a00000',
    })
    blockRepo.createBlock({
      id: 'b_c',
      document_id: doc.id,
      parent_block_id: 'b_p',
      type: 'boxBlock',
      content_json: JSON.stringify({ type: 'boxBlock', content: [{ type: 'paragraph' }] }),
      content_text: '子块',
      sort_order: 'a00001',
    })
    tagRepo.setBlockTags('b_p', ['t1'])

    const snap = snapRepo.captureSnapshot(doc.id, { trigger: 'manual', label: '存档' })!
    const ins = snapRepo.insertSingleBlockFromSnapshot(snap.id, 'b_p', doc.id)
    expect(ins.insertedCount).toBe(2)
    expect(ins.insertedRootId).not.toBe('b_p')

    const allBlocks = blockRepo.getBlocksByDocument(doc.id)
    expect(allBlocks).toHaveLength(4)
    const clonedParent = blockRepo.getBlock(ins.insertedRootId)!
    const parsedJson = JSON.parse(clonedParent.content_json)
    expect(parsedJson.content[0].type).toBe('boxRef')
    expect(parsedJson.content[0].blockId).not.toBe('b_c')
    expect(tagRepo.getBlockTags(ins.insertedRootId)).toEqual(['t1'])
  })

  it('prunes old auto snapshots while preserving manual snapshots', async () => {
    let clock = Date.UTC(2026, 11, 19, 12, 0, 0)
    const { docRepo, blockRepo, snapRepo } = await setup(() => clock)
    const doc = docRepo.createDocument({ id: 'd1', title: 'Doc' })
    blockRepo.createBlock({
      id: 'b1',
      document_id: doc.id,
      type: 'boxBlock',
      content_json: '{}',
      content_text: 'v0',
      sort_order: 'a00000',
    })

    // Save 1 manual snapshot 60 days ago
    clock = Date.UTC(2026, 9, 20, 12, 0, 0)
    const manual = snapRepo.captureSnapshot(doc.id, { trigger: 'manual', label: '重要里程碑' })!

    // Save 5 auto snapshots on day -3 -> only 3 kept
    for (let h = 0; h < 5; h++) {
      clock = Date.UTC(2026, 11, 16, 8 + h, 0, 0)
      blockRepo.updateBlock('b1', { content_text: `d3_${h}`, content_json: `{"v":"d3_${h}"}` })
      snapRepo.captureSnapshot(doc.id, { trigger: 'auto' })
    }

    // Run prune from "now"
    clock = Date.UTC(2026, 11, 19, 12, 0, 0)
    const pruned = snapRepo.pruneSnapshots(doc.id)
    expect(pruned).toBe(2)

    const list = snapRepo.listSnapshots(doc.id)
    expect(list.some((s) => s.id === manual.id)).toBe(true)
    expect(list.filter((s) => s.trigger === 'auto')).toHaveLength(3)
  })
})
