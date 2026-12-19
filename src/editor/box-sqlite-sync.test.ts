import { describe, it, expect } from 'vitest'
import type { Editor } from '@tiptap/core'
import { createSqliteAdapter } from '../db/sqlite-adapter'
import { DocumentRepository } from '../db/repositories/document-repo'
import { BlockRepository } from '../db/repositories/block-repo'
import { TagRepository } from '../db/repositories/tag-repo'
import { SnapshotRepository } from '../db/repositories/snapshot-repo'
import { saveBoxDocToSqlite } from './box-sqlite-sync'

function mockEditor(content: any[]): Editor {
  return {
    getJSON: () => ({ type: 'doc', content }),
  } as unknown as Editor
}

function makeBox(blockId: string, text: string, tags: string[] = []) {
  return {
    type: 'boxBlock',
    attrs: {
      blockId,
      createdAt: 1000,
      updatedAt: 1000,
      tags,
      tagInstances: tags.map((tagId) => ({ instanceId: '', tagId })),
      width: 100,
      collapsed: false,
    },
    content: [{ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] }],
  }
}

describe('saveBoxDocToSqlite soft-delete, undo-resurrection, and major-change snapshots', () => {
  async function setup() {
    const db = await createSqliteAdapter({ inMemory: true })
    const docRepo = new DocumentRepository(db)
    const blockRepo = new BlockRepository(db)
    const tagRepo = new TagRepository(db)
    const snapRepo = new SnapshotRepository(db)
    const doc = docRepo.createDocument({ id: 'd1', title: '测试文档' })
    return { db, docRepo, blockRepo, tagRepo, snapRepo, doc }
  }

  it('soft-deletes substantive boxes (preserving tags) and hard-deletes blank boxes and dateDividers', async () => {
    const { doc, blockRepo, tagRepo } = await setup()
    tagRepo.createTag({ id: 't1', name: '重点' })

    const initialEditor = mockEditor([
      { type: 'dateDivider', attrs: { blockId: 'dd1', level: 'day', date: '2026-12-19', collapsed: false } },
      makeBox('b_sub', '有内容的盒子', ['t1']),
      makeBox('b_blank', ''),
    ])
    await saveBoxDocToSqlite(doc.id, initialEditor, blockRepo, tagRepo)
    expect(blockRepo.getBlocksByDocument(doc.id)).toHaveLength(3)

    // Remove all 3 blocks (keep one unrelated box)
    const nextEditor = mockEditor([makeBox('b_keep', '保留')])
    await saveBoxDocToSqlite(doc.id, nextEditor, blockRepo, tagRepo)

    // Substantive box soft-deleted with tags intact
    expect(blockRepo.getBlock('b_sub')).toBeNull()
    const trashedSub = blockRepo.getBlock('b_sub', true)
    expect(trashedSub?.deleted_at).not.toBeNull()
    expect(tagRepo.getBlockTags('b_sub')).toEqual(['t1'])

    // Blank box and dateDivider hard-deleted
    expect(blockRepo.getBlock('b_blank', true)).toBeNull()
    expect(blockRepo.getBlock('dd1', true)).toBeNull()
  })

  it('captures a major_change pre-snapshot BEFORE deleting >= 2 substantive boxes', async () => {
    const { doc, blockRepo, tagRepo, snapRepo } = await setup()

    await saveBoxDocToSqlite(
      doc.id,
      mockEditor([
        makeBox('b1', '重要笔记一'),
        makeBox('b2', '重要笔记二'),
        makeBox('b3', '保留笔记三'),
      ]),
      blockRepo,
      tagRepo,
      undefined,
      snapRepo
    )

    // Delete 2 substantive boxes at once
    await saveBoxDocToSqlite(
      doc.id,
      mockEditor([makeBox('b3', '保留笔记三')]),
      blockRepo,
      tagRepo,
      undefined,
      snapRepo
    )

    const snaps = snapRepo.listSnapshots(doc.id)
    const major = snaps.find((s) => s.trigger === 'major_change')
    expect(major).toBeDefined()

    const fullMajor = snapRepo.getSnapshot(major!.id)!
    // Must contain ALL 3 boxes BEFORE the deletion happened!
    expect(fullMajor.payload.blocks.map((b) => b.id).sort()).toEqual(['b1', 'b2', 'b3'])
  })

  it('restores a recently soft-deleted blockId in place on undo without PK collision', async () => {
    const { doc, blockRepo, tagRepo } = await setup()
    tagRepo.createTag({ id: 't1', name: '标签' })

    await saveBoxDocToSqlite(
      doc.id,
      mockEditor([makeBox('b1', '原始文字', ['t1']), makeBox('b2', '其他')]),
      blockRepo,
      tagRepo
    )

    // Delete b1 (soft-deleted)
    await saveBoxDocToSqlite(doc.id, mockEditor([makeBox('b2', '其他')]), blockRepo, tagRepo)
    expect(blockRepo.getBlock('b1')).toBeNull()
    expect(blockRepo.getBlock('b1', true)?.deleted_at).not.toBeNull()

    // Simulate Ctrl+Z bringing b1 back
    await saveBoxDocToSqlite(
      doc.id,
      mockEditor([makeBox('b1', '原始文字恢复', ['t1']), makeBox('b2', '其他')]),
      blockRepo,
      tagRepo
    )
    const restored = blockRepo.getBlock('b1')
    expect(restored).not.toBeNull()
    expect(restored?.deleted_at ?? null).toBeNull()
    expect(restored?.content_text).toBe('原始文字恢复')
    expect(tagRepo.getBlockTags('b1')).toEqual(['t1'])
  })
})
