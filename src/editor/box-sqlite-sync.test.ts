import { describe, it, expect } from 'vitest'
import type { Editor } from '@tiptap/core'
import { createSqliteAdapter } from '../db/sqlite-adapter'
import { DocumentRepository } from '../db/repositories/document-repo'
import { BlockRepository } from '../db/repositories/block-repo'
import { TagRepository } from '../db/repositories/tag-repo'
import { SnapshotRepository } from '../db/repositories/snapshot-repo'
import { DocumentSyncService, extractBoxDocSyncPayload } from '../db/document-sync'
import { loadBoxDocFromSqlite, saveBoxDocToSqlite } from './box-sqlite-sync'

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

  it('syncs soft-delete, undo-resurrection, and major-change snapshot atomically via DocumentSyncService', async () => {
    const { db, doc, blockRepo, tagRepo, snapRepo } = await setup()
    const documentSync = new DocumentSyncService(db, blockRepo, tagRepo, undefined, snapRepo)
    tagRepo.createTag({ id: 't1', name: '重点' })

    await saveBoxDocToSqlite(
      doc.id,
      mockEditor([
        { type: 'dateDivider', attrs: { blockId: 'dd1', level: 'day', date: '2026-12-22', collapsed: false } },
        makeBox('b1', '重要笔记一', ['t1']),
        makeBox('b2', '重要笔记二'),
        makeBox('b3', ''),
      ]),
      blockRepo,
      tagRepo,
      undefined,
      snapRepo,
      documentSync
    )
    expect(blockRepo.getBlocksByDocument(doc.id)).toHaveLength(4)

    // Remove 2 substantive blocks, 1 blank box, and 1 dateDivider in one atomic RPC payload
    await saveBoxDocToSqlite(
      doc.id,
      mockEditor([makeBox('b_keep', '保留')]),
      blockRepo,
      tagRepo,
      undefined,
      snapRepo,
      documentSync
    )

    expect(blockRepo.getBlock('b1')).toBeNull()
    expect(blockRepo.getBlock('b1', true)?.deleted_at).not.toBeNull()
    expect(tagRepo.getBlockTags('b1')).toEqual(['t1'])
    expect(blockRepo.getBlock('b3', true)).toBeNull()
    expect(blockRepo.getBlock('dd1', true)).toBeNull()

    const major = snapRepo.listSnapshots(doc.id).find((s) => s.trigger === 'major_change')
    expect(major).toBeDefined()
    expect(snapRepo.getSnapshot(major!.id)!.payload.blocks.map((b) => b.id).sort()).toEqual([
      'b1',
      'b2',
      'b3',
      'dd1',
    ])

    // Undo-resurrection of b1 restores in place with tags intact
    await saveBoxDocToSqlite(
      doc.id,
      mockEditor([makeBox('b1', '撤销恢复', ['t1']), makeBox('b_keep', '保留')]),
      blockRepo,
      tagRepo,
      undefined,
      snapRepo,
      documentSync
    )
    expect(blockRepo.getBlock('b1')?.content_text).toBe('撤销恢复')
    expect(blockRepo.getBlock('b1')?.deleted_at ?? null).toBeNull()
    expect(tagRepo.getBlockTags('b1')).toEqual(['t1'])
  })

  it('rolls back the entire document save transaction on mid-save failure', () => {
    return setup().then(({ db, doc, blockRepo, tagRepo }) => {
      const origCreate = blockRepo.createBlock.bind(blockRepo)
      let calls = 0
      blockRepo.createBlock = ((params: any) => {
        calls++
        if (calls === 2) {
          throw new Error('simulated mid-save write error')
        }
        return origCreate(params)
      }) as typeof blockRepo.createBlock

      const documentSync = new DocumentSyncService(db, blockRepo, tagRepo)
      const payload = extractBoxDocSyncPayload(doc.id, {
        type: 'doc',
        content: [makeBox('b_first', '第一个块'), makeBox('b_second', '第二个块')],
      })

      expect(() => documentSync.syncDocumentBoxes(payload)).toThrow('simulated mid-save write error')
      // Entire transaction must have rolled back: zero partial blocks persisted!
      expect(blockRepo.getBlocksByDocument(doc.id)).toHaveLength(0)
    })
  })

  it('persists and reloads boxBlock height and lastHeight via SQLite and document-sync', async () => {
    const { db, doc, blockRepo, tagRepo } = await setup()
    const snapRepo = new SnapshotRepository(db)
    const documentSync = new DocumentSyncService(db, blockRepo, tagRepo, undefined, snapRepo)

    const editorJson = {
      type: 'doc',
      content: [
        {
          type: 'boxBlock',
          attrs: {
            blockId: 'b_win',
            width: 50,
            collapsed: false,
            height: 240,
            lastHeight: 310,
            tags: [],
            tagInstances: [],
          },
          content: [{ type: 'paragraph', content: [{ type: 'text', text: '窗口化内容' }] }],
        },
      ],
    }

    const payload = extractBoxDocSyncPayload(doc.id, editorJson)
    const persistedAttrs = JSON.parse(payload.entries[0].content_json).attrs
    expect(persistedAttrs.height).toBe(240)
    expect(persistedAttrs.lastHeight).toBe(310)

    await saveBoxDocToSqlite(
      doc.id,
      { getJSON: () => editorJson } as any,
      blockRepo,
      tagRepo,
      undefined,
      snapRepo,
      documentSync
    )

    const reloaded = await loadBoxDocFromSqlite(doc.id, blockRepo, tagRepo)
    const reloadedBox = reloaded.content[0]
    expect(reloadedBox.attrs.height).toBe(240)
    expect(reloadedBox.attrs.lastHeight).toBe(310)
    expect(reloadedBox.attrs.width).toBe(50)
  })
})
