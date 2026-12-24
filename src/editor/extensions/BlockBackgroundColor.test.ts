import { describe, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { TextStyleKit } from '@tiptap/extension-text-style'
import StarterKit from '@tiptap/starter-kit'
import { createSqliteAdapter } from '../../db/sqlite-adapter'
import { DocumentSyncService } from '../../db/document-sync'
import { BlockRepository } from '../../db/repositories/block-repo'
import { DocumentRepository } from '../../db/repositories/document-repo'
import { TagRepository } from '../../db/repositories/tag-repo'
import { loadBoxDocFromSqlite, saveBoxDocToSqlite } from '../box-sqlite-sync'
import { BlockBackgroundColor } from './BlockBackgroundColor'
import { BoxBlock, BoxDocument } from './BoxBlock'
import {
  batchApplyInlineMark,
  batchSetNodesBackgroundColor,
  MultiSelect,
} from './MultiSelect'

function createTestEditor(content: Record<string, any>) {
  return new Editor({
    extensions: [
      BoxDocument,
      BoxBlock,
      MultiSelect(),
      StarterKit.configure({ document: false }),
      TextStyleKit,
      BlockBackgroundColor,
      TaskList,
      TaskItem.configure({ nested: true }),
    ],
    content,
  })
}

describe('BlockBackgroundColor & BoxBlock backgroundColor', () => {
  it('sets and clears backgroundColor on boxBlock and supported inner blocks', () => {
    const editor = createTestEditor({
      type: 'doc',
      content: [
        {
          type: 'boxBlock',
          attrs: { blockId: 'b1', width: 100, collapsed: false },
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: '段落' }] },
            { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '标题' }] },
            {
              type: 'blockquote',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: '引用' }] }],
            },
            {
              type: 'taskList',
              content: [
                {
                  type: 'taskItem',
                  attrs: { checked: false },
                  content: [{ type: 'paragraph', content: [{ type: 'text', text: '任务' }] }],
                },
              ],
            },
          ],
        },
      ],
    })

    const positions: Record<string, number> = {}
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'boxBlock') positions.box = pos
      if (node.type.name === 'paragraph' && positions.para === undefined) positions.para = pos
      if (node.type.name === 'heading') positions.heading = pos
      if (node.type.name === 'blockquote') positions.blockquote = pos
      if (node.type.name === 'taskItem') positions.taskItem = pos
      return true
    })

    expect(editor.commands.setNodeBackgroundColorAtPos(positions.box, 'rgba(59, 130, 246, 0.22)')).toBe(true)
    expect(editor.commands.setNodeBackgroundColorAtPos(positions.para, 'rgba(239, 68, 68, 0.22)')).toBe(true)
    expect(editor.commands.setNodeBackgroundColorAtPos(positions.heading, 'rgba(34, 197, 94, 0.22)')).toBe(true)
    expect(editor.commands.setNodeBackgroundColorAtPos(positions.blockquote, 'rgba(168, 85, 247, 0.22)')).toBe(true)
    expect(editor.commands.setNodeBackgroundColorAtPos(positions.taskItem, 'rgba(234, 179, 8, 0.24)')).toBe(true)

    expect(editor.state.doc.nodeAt(positions.box)?.attrs.backgroundColor).toBe('rgba(59, 130, 246, 0.22)')
    expect(editor.state.doc.nodeAt(positions.para)?.attrs.backgroundColor).toBe('rgba(239, 68, 68, 0.22)')
    expect(editor.state.doc.nodeAt(positions.heading)?.attrs.backgroundColor).toBe('rgba(34, 197, 94, 0.22)')
    expect(editor.state.doc.nodeAt(positions.blockquote)?.attrs.backgroundColor).toBe('rgba(168, 85, 247, 0.22)')
    expect(editor.state.doc.nodeAt(positions.taskItem)?.attrs.backgroundColor).toBe('rgba(234, 179, 8, 0.24)')

    // Clear box backgroundColor
    expect(editor.commands.setNodeBackgroundColorAtPos(positions.box, null)).toBe(true)
    expect(editor.state.doc.nodeAt(positions.box)?.attrs.backgroundColor).toBeNull()

    editor.destroy()
  })

  it('does not copy backgroundColor when splitting at end of a paragraph or inserting a sibling box', () => {
    const editor = createTestEditor({
      type: 'doc',
      content: [
        {
          type: 'boxBlock',
          attrs: { blockId: 'b1', width: 100, collapsed: false, backgroundColor: 'rgba(59, 130, 246, 0.22)' },
          content: [
            {
              type: 'paragraph',
              attrs: { backgroundColor: 'rgba(239, 68, 68, 0.22)' },
              content: [{ type: 'text', text: 'HelloWorld' }],
            },
          ],
        },
      ],
    })

    // Split paragraph at end (exercises TipTap keepOnSplit: false)
    editor.chain().focus().setTextSelection(12).splitBlock().run()
    const box = editor.state.doc.firstChild!
    expect(box.childCount).toBe(2)
    expect(box.child(0).attrs.backgroundColor).toBe('rgba(239, 68, 68, 0.22)')
    expect(box.child(1).attrs.backgroundColor).toBeNull()

    // Insert sibling box from first box
    editor.chain().focus().setTextSelection(7).insertSiblingBox().run()
    expect(editor.state.doc.childCount).toBe(2)
    expect(editor.state.doc.child(0).attrs.backgroundColor).toBe('rgba(59, 130, 246, 0.22)')
    expect(editor.state.doc.child(1).attrs.backgroundColor).toBeNull()

    editor.destroy()
  })

  it('persists boxBlock and inner block backgroundColor across SQLite save/load (both sync paths)', async () => {
    const db = await createSqliteAdapter({ inMemory: true })
    const docRepo = new DocumentRepository(db)
    const blockRepo = new BlockRepository(db)
    const tagRepo = new TagRepository(db)
    const docSync = new DocumentSyncService(db, blockRepo, tagRepo)
    const doc = docRepo.createDocument({ id: 'doc_color', title: '配色测试' })

    const editor = createTestEditor({
      type: 'doc',
      content: [
        {
          type: 'boxBlock',
          attrs: {
            blockId: 'b_color',
            width: 100,
            collapsed: false,
            backgroundColor: 'rgba(59, 130, 246, 0.22)',
          },
          content: [
            {
              type: 'paragraph',
              attrs: { backgroundColor: 'rgba(234, 179, 8, 0.24)' },
              content: [{ type: 'text', text: '带背景色段落' }],
            },
          ],
        },
      ],
    })

    // Path 1: direct repo fallback
    await saveBoxDocToSqlite(doc.id, editor, blockRepo, tagRepo)
    const loaded1 = await loadBoxDocFromSqlite(doc.id, blockRepo, tagRepo)
    expect(loaded1.content[0].attrs.backgroundColor).toBe('rgba(59, 130, 246, 0.22)')
    expect(loaded1.content[0].content[0].attrs.backgroundColor).toBe('rgba(234, 179, 8, 0.24)')

    // Path 2: atomic DocumentSyncService
    await saveBoxDocToSqlite(doc.id, editor, blockRepo, tagRepo, undefined, undefined, docSync)
    const loaded2 = await loadBoxDocFromSqlite(doc.id, blockRepo, tagRepo)
    expect(loaded2.content[0].attrs.backgroundColor).toBe('rgba(59, 130, 246, 0.22)')
    expect(loaded2.content[0].content[0].attrs.backgroundColor).toBe('rgba(234, 179, 8, 0.24)')

    editor.destroy()
  })

  it('supports MultiSelect batch text color, highlight, and block/box backgroundColor', () => {
    const editor = createTestEditor({
      type: 'doc',
      content: [
        {
          type: 'boxBlock',
          attrs: { blockId: 'b1', width: 100, collapsed: false },
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: '第一段' }] },
            { type: 'paragraph', content: [{ type: 'text', text: '第二段' }] },
          ],
        },
        {
          type: 'boxBlock',
          attrs: { blockId: 'b2', width: 100, collapsed: false },
          content: [{ type: 'paragraph', content: [{ type: 'text', text: '第二盒' }] }],
        },
      ],
    })

    const boxPositions: number[] = []
    const paraPositions: number[] = []
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'boxBlock') boxPositions.push(pos)
      if (node.type.name === 'paragraph') paraPositions.push(pos)
      return true
    })

    // Batch text color + highlight on two paragraphs inside first box
    expect(
      batchApplyInlineMark(editor, paraPositions.slice(0, 2), [], {
        type: 'color',
        value: '#ef4444',
      })
    ).toBe(true)
    expect(
      batchApplyInlineMark(editor, paraPositions.slice(0, 2), [], {
        type: 'backgroundColor',
        value: 'rgba(234, 179, 8, 0.24)',
      })
    ).toBe(true)

    const p0TextMarks = editor.state.doc.nodeAt(paraPositions[0] + 1)?.marks ?? []
    const tsMark = p0TextMarks.find((m) => m.type.name === 'textStyle')
    expect(tsMark?.attrs.color).toBe('#ef4444')
    expect(tsMark?.attrs.backgroundColor).toBe('rgba(234, 179, 8, 0.24)')

    // Batch inner block background color
    expect(
      batchSetNodesBackgroundColor(editor, paraPositions.slice(0, 2), 'rgba(59, 130, 246, 0.22)', 'innerBlock')
    ).toBe(true)
    expect(editor.state.doc.nodeAt(paraPositions[0])?.attrs.backgroundColor).toBe('rgba(59, 130, 246, 0.22)')
    expect(editor.state.doc.nodeAt(paraPositions[1])?.attrs.backgroundColor).toBe('rgba(59, 130, 246, 0.22)')

    // Batch box background color
    expect(
      batchSetNodesBackgroundColor(editor, boxPositions, 'rgba(34, 197, 94, 0.22)', 'boxBlock')
    ).toBe(true)
    expect(editor.state.doc.nodeAt(boxPositions[0])?.attrs.backgroundColor).toBe('rgba(34, 197, 94, 0.22)')
    expect(editor.state.doc.nodeAt(boxPositions[1])?.attrs.backgroundColor).toBe('rgba(34, 197, 94, 0.22)')

    editor.destroy()
  })
})
