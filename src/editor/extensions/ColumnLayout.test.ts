import { describe, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import { Image } from '@tiptap/extension-image'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { undo } from '@tiptap/pm/history'
import { TextSelection } from '@tiptap/pm/state'
import StarterKit from '@tiptap/starter-kit'
import { createSqliteAdapter } from '../../db/sqlite-adapter'
import { DocumentSyncService } from '../../db/document-sync'
import { BlockRepository } from '../../db/repositories/block-repo'
import { DocumentRepository } from '../../db/repositories/document-repo'
import { TagRepository } from '../../db/repositories/tag-repo'
import { loadBoxDocFromSqlite, saveBoxDocToSqlite } from '../box-sqlite-sync'
import { buildCrossEditorDragPayload, transferSameDocumentDrop } from '../editor-registry'
import { BoxBlock, BoxDocument, getBoxSummaryText } from './BoxBlock'
import { Column, ColumnLayout } from './ColumnLayout'
import {
  applyColumnSideDrop,
  computeResizedAdjacentWidths,
  computeWidthsAfterColumnInsert,
  equalizeWidths,
  MAX_COLUMNS,
  normalizeColumnLayoutsInTransaction,
  normalizeColumnWidths,
} from './column-layout-ops'
import {
  resolveColumnDropTarget,
  resolveExternalColumnDropTarget,
} from './column-drop-plugin'
import { MultiSelect, batchWrapSelectedInBox } from './MultiSelect'

function createTestEditor(content: Record<string, any>) {
  return new Editor({
    extensions: [
      BoxDocument,
      BoxBlock,
      ColumnLayout,
      Column,
      MultiSelect(),
      StarterKit.configure({ document: false }),
      Image.configure({ inline: false, allowBase64: true }),
      TaskList,
      TaskItem.configure({ nested: true }),
    ],
    content,
  })
}

function findBlockPositions(editor: Editor, predicate: (typeName: string, text: string) => boolean): number[] {
  const result: number[] = []
  editor.state.doc.descendants((node, pos) => {
    if (predicate(node.type.name, node.textContent)) {
      result.push(pos)
    }
    return true
  })
  return result
}

describe('column-layout math helpers', () => {
  it('equalizes widths to sum to exact 100', () => {
    expect(equalizeWidths(2)).toEqual([50, 50])
    expect(equalizeWidths(3)).toEqual([33.33, 33.33, 33.34])
    expect(equalizeWidths(4)).toEqual([25, 25, 25, 25])
    expect(equalizeWidths(6).reduce((a, b) => a + b, 0)).toBeCloseTo(100, 2)
  })

  it('normalizes invalid or out-of-range widths and keeps minimum', () => {
    const res = normalizeColumnWidths([null, 0, undefined], 3)
    expect(res).toHaveLength(3)
    expect(res.reduce((a, b) => a + b, 0)).toBeCloseTo(100, 2)

    const clamped = normalizeColumnWidths([5, 95], 2)
    expect(clamped[0]).toBeGreaterThanOrEqual(12)
    expect(clamped[0] + clamped[1]).toBeCloseTo(100, 2)
  })

  it('computes widths after inserting a new column', () => {
    const next = computeWidthsAfterColumnInsert([50, 50], 1)
    expect(next).toHaveLength(3)
    expect(next.reduce((a, b) => a + b, 0)).toBeCloseTo(100, 2)
  })

  it('resizes adjacent widths with snapping and Alt disable', () => {
    const snapped = computeResizedAdjacentWidths(40, 60, 10.6, 2, false)
    expect(snapped).toEqual({ left: 50, right: 50 })

    const unsnapped = computeResizedAdjacentWidths(40, 60, 10.6, 2, true)
    expect(unsnapped).toEqual({ left: 50.6, right: 49.4 })

    const clamped = computeResizedAdjacentWidths(20, 80, -30, 2, true)
    expect(clamped.left).toBe(12)
    expect(clamped.right).toBe(88)
  })
})

describe('ColumnLayout editor interactions', () => {
  it('wraps paragraph, heading, blockquote, codeBlock, image, and list side-by-side (left and right)', () => {
    const editor = createTestEditor({
      type: 'doc',
      content: [
        {
          type: 'boxBlock',
          attrs: { blockId: 'b1', width: 100, collapsed: false },
          content: [
            { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '标题' }] },
            { type: 'paragraph', content: [{ type: 'text', text: '正文' }] },
            { type: 'blockquote', content: [{ type: 'paragraph', content: [{ type: 'text', text: '引用' }] }] },
            { type: 'codeBlock', content: [{ type: 'text', text: 'const x = 1' }] },
            { type: 'image', attrs: { src: 'data:image/png;base64,AA==' } },
          ],
        },
      ],
    })

    // Drag paragraph to right of heading -> [heading | paragraph]
    const headingPos = findBlockPositions(editor, (t) => t === 'heading')[0]
    const paraPos = findBlockPositions(editor, (t, txt) => t === 'paragraph' && txt === '正文')[0]
    const paraNode = editor.state.doc.nodeAt(paraPos)!

    const ok1 = applyColumnSideDrop({
      editor,
      preparedItems: [{ node: paraNode }],
      target: { kind: 'wrap-block', targetPos: headingPos, side: 'right' },
      sourcePositions: [paraPos],
      isCopy: false,
    })
    expect(ok1).toBe(true)

    const box1 = editor.state.doc.firstChild!
    expect(box1.firstChild?.type.name).toBe('columnLayout')
    const layout1 = box1.firstChild!
    expect(layout1.childCount).toBe(2)
    expect(layout1.child(0).attrs.width).toBe(50)
    expect(layout1.child(0).firstChild?.type.name).toBe('heading')
    expect(layout1.child(1).attrs.width).toBe(50)
    expect(layout1.child(1).firstChild?.type.name).toBe('paragraph')
    expect(getBoxSummaryText(box1)).toBe('标题')

    // Drag codeBlock to left of blockquote -> [codeBlock | blockquote]
    const bqPos = findBlockPositions(editor, (t) => t === 'blockquote')[0]
    const codePos = findBlockPositions(editor, (t) => t === 'codeBlock')[0]
    const codeNode = editor.state.doc.nodeAt(codePos)!

    const ok2 = applyColumnSideDrop({
      editor,
      preparedItems: [{ node: codeNode }],
      target: { kind: 'wrap-block', targetPos: bqPos, side: 'left' },
      sourcePositions: [codePos],
      isCopy: false,
    })
    expect(ok2).toBe(true)

    const layout2 = editor.state.doc.firstChild!.child(1)
    expect(layout2.type.name).toBe('columnLayout')
    expect(layout2.child(0).firstChild?.type.name).toBe('codeBlock')
    expect(layout2.child(1).firstChild?.type.name).toBe('blockquote')

    // Drag image to right of second layout -> 3 columns
    const imgPos = findBlockPositions(editor, (t) => t === 'image')[0]
    const imgNode = editor.state.doc.nodeAt(imgPos)!
    const layout2Pos = findBlockPositions(editor, (t) => t === 'columnLayout')[1]

    const ok3 = applyColumnSideDrop({
      editor,
      preparedItems: [{ node: imgNode }],
      target: { kind: 'add-column', layoutPos: layout2Pos, insertColIndex: 2 },
      sourcePositions: [imgPos],
      isCopy: false,
    })
    expect(ok3).toBe(true)

    const expanded = editor.state.doc.firstChild!.child(1)
    expect(expanded.childCount).toBe(3)
    expect(expanded.child(2).firstChild?.type.name).toBe('image')

    editor.destroy()
  })

  it('supports adding up to MAX_COLUMNS and rejects exceeding it', () => {
    const contentBlocks = Array.from({ length: MAX_COLUMNS + 1 }, (_, i) => ({
      type: 'paragraph',
      content: [{ type: 'text', text: `C${i + 1}` }],
    }))
    const editor = createTestEditor({
      type: 'doc',
      content: [{ type: 'boxBlock', attrs: { blockId: 'b1', width: 100 }, content: contentBlocks }],
    })

    // First wrap C2 right of C1
    let c1Pos = findBlockPositions(editor, (t, txt) => t === 'paragraph' && txt === 'C1')[0]
    let c2Pos = findBlockPositions(editor, (t, txt) => t === 'paragraph' && txt === 'C2')[0]
    expect(
      applyColumnSideDrop({
        editor,
        preparedItems: [{ node: editor.state.doc.nodeAt(c2Pos)! }],
        target: { kind: 'wrap-block', targetPos: c1Pos, side: 'right' },
        sourcePositions: [c2Pos],
        isCopy: false,
      })
    ).toBe(true)

    for (let i = 3; i <= MAX_COLUMNS; i++) {
      const layoutPos = findBlockPositions(editor, (t) => t === 'columnLayout')[0]
      const layout = editor.state.doc.nodeAt(layoutPos)!
      const srcPos = findBlockPositions(editor, (t, txt) => t === 'paragraph' && txt === `C${i}`)[0]
      expect(
        applyColumnSideDrop({
          editor,
          preparedItems: [{ node: editor.state.doc.nodeAt(srcPos)! }],
          target: { kind: 'add-column', layoutPos, insertColIndex: layout.childCount },
          sourcePositions: [srcPos],
          isCopy: false,
        })
      ).toBe(true)
    }

    const layoutPos = findBlockPositions(editor, (t) => t === 'columnLayout')[0]
    const fullLayout = editor.state.doc.nodeAt(layoutPos)!
    expect(fullLayout.childCount).toBe(MAX_COLUMNS)

    let sum = 0
    for (let i = 0; i < fullLayout.childCount; i++) sum += fullLayout.child(i).attrs.width
    expect(sum).toBeCloseTo(100, 2)

    // Attempt 7th column -> rejected
    const c7Pos = findBlockPositions(editor, (t, txt) => t === 'paragraph' && txt === `C${MAX_COLUMNS + 1}`)[0]
    expect(
      applyColumnSideDrop({
        editor,
        preparedItems: [{ node: editor.state.doc.nodeAt(c7Pos)! }],
        target: { kind: 'add-column', layoutPos, insertColIndex: MAX_COLUMNS },
        sourcePositions: [c7Pos],
        isCopy: false,
      })
    ).toBe(false)

    editor.destroy()
  })

  it('handles list edge cases cleanly', () => {
    // 1. Single taskItem dragged right of a paragraph keeps taskList wrapper
    const editor = createTestEditor({
      type: 'doc',
      content: [
        {
          type: 'boxBlock',
          attrs: { blockId: 'b1', width: 100 },
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: '目标段' }] },
            {
              type: 'taskList',
              content: [
                { type: 'taskItem', attrs: { checked: true }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '任务1' }] }] },
                { type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '任务2' }] }] },
              ],
            },
          ],
        },
      ],
    })

    const targetPos = findBlockPositions(editor, (t, txt) => t === 'paragraph' && txt === '目标段')[0]
    const taskItemPos = findBlockPositions(editor, (t, txt) => t === 'taskItem' && txt === '任务1')[0]
    const ok1 = applyColumnSideDrop({
      editor,
      preparedItems: [{ node: editor.state.doc.nodeAt(taskItemPos)!, sourceListType: 'taskList' }],
      target: { kind: 'wrap-block', targetPos, side: 'right' },
      sourcePositions: [taskItemPos],
      isCopy: false,
    })
    expect(ok1).toBe(true)

    const layout1 = editor.state.doc.firstChild!.firstChild!
    expect(layout1.type.name).toBe('columnLayout')
    expect(layout1.child(1).firstChild?.type.name).toBe('taskList')
    expect(layout1.child(1).firstChild?.textContent).toBe('任务1')
    expect(editor.state.doc.firstChild!.child(1).type.name).toBe('taskList')
    expect(editor.state.doc.firstChild!.child(1).childCount).toBe(1)
    editor.destroy()

    // 2. Paragraph dragged right of a multi-item bulletList keeps whole list together
    const editor2 = createTestEditor({
      type: 'doc',
      content: [
        {
          type: 'boxBlock',
          attrs: { blockId: 'b2', width: 100 },
          content: [
            {
              type: 'bulletList',
              content: [
                { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A' }] }] },
                { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'B' }] }] },
                { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'C' }] }] },
              ],
            },
            { type: 'paragraph', content: [{ type: 'text', text: '右段' }] },
          ],
        },
      ],
    })

    const listPos = findBlockPositions(editor2, (t) => t === 'bulletList')[0]
    const rightParaPos = findBlockPositions(editor2, (t, txt) => t === 'paragraph' && txt === '右段')[0]
    expect(
      applyColumnSideDrop({
        editor: editor2,
        preparedItems: [{ node: editor2.state.doc.nodeAt(rightParaPos)! }],
        target: { kind: 'wrap-block', targetPos: listPos, side: 'right' },
        sourcePositions: [rightParaPos],
        isCopy: false,
      })
    ).toBe(true)

    const colLayout2 = editor2.state.doc.firstChild!.firstChild!
    expect(colLayout2.child(0).firstChild?.type.name).toBe('bulletList')
    expect(colLayout2.child(0).firstChild?.childCount).toBe(3)
    expect(colLayout2.child(1).textContent).toBe('右段')
    editor2.destroy()

    // 3. Dragging 1 listItem out of a 3-item list to the right of that SAME list leaves 2 on left, 1 on right
    const editor3 = createTestEditor({
      type: 'doc',
      content: [
        {
          type: 'boxBlock',
          attrs: { blockId: 'b3', width: 100 },
          content: [
            {
              type: 'orderedList',
              content: [
                { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: '一' }] }] },
                { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: '二' }] }] },
                { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: '三' }] }] },
              ],
            },
          ],
        },
      ],
    })

    const olPos = findBlockPositions(editor3, (t) => t === 'orderedList')[0]
    const item2Pos = findBlockPositions(editor3, (t, txt) => t === 'listItem' && txt === '二')[0]
    expect(
      applyColumnSideDrop({
        editor: editor3,
        preparedItems: [{ node: editor3.state.doc.nodeAt(item2Pos)!, sourceListType: 'orderedList' }],
        target: { kind: 'wrap-block', targetPos: olPos, side: 'right' },
        sourcePositions: [item2Pos],
        isCopy: false,
      })
    ).toBe(true)

    const colLayout3 = editor3.state.doc.firstChild!.firstChild!
    expect(colLayout3.type.name).toBe('columnLayout')
    expect(colLayout3.child(0).firstChild?.type.name).toBe('orderedList')
    expect(colLayout3.child(0).firstChild?.childCount).toBe(2)
    expect(colLayout3.child(1).firstChild?.type.name).toBe('orderedList')
    expect(colLayout3.child(1).firstChild?.childCount).toBe(1)
    expect(colLayout3.child(1).textContent).toBe('二')
    editor3.destroy()
  })

  it('stacks multi-selected blocks into the new column and reverts with single undo', () => {
    const editor = createTestEditor({
      type: 'doc',
      content: [
        {
          type: 'boxBlock',
          attrs: { blockId: 'b1', width: 100 },
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: '左' }] },
            { type: 'paragraph', content: [{ type: 'text', text: '右1' }] },
            { type: 'paragraph', content: [{ type: 'text', text: '右2' }] },
          ],
        },
      ],
    })

    const leftPos = findBlockPositions(editor, (t, txt) => t === 'paragraph' && txt === '左')[0]
    const r1Pos = findBlockPositions(editor, (t, txt) => t === 'paragraph' && txt === '右1')[0]
    const r2Pos = findBlockPositions(editor, (t, txt) => t === 'paragraph' && txt === '右2')[0]

    expect(
      applyColumnSideDrop({
        editor,
        preparedItems: [
          { node: editor.state.doc.nodeAt(r1Pos)! },
          { node: editor.state.doc.nodeAt(r2Pos)! },
        ],
        target: { kind: 'wrap-block', targetPos: leftPos, side: 'right' },
        sourcePositions: [r1Pos, r2Pos],
        isCopy: false,
      })
    ).toBe(true)

    const layout = editor.state.doc.firstChild!.firstChild!
    expect(layout.type.name).toBe('columnLayout')
    expect(layout.child(0).childCount).toBe(1)
    expect(layout.child(1).childCount).toBe(2)
    expect(layout.child(1).child(0).textContent).toBe('右1')
    expect(layout.child(1).child(1).textContent).toBe('右2')

    // Single undo restores flat 3 paragraphs
    expect(undo(editor.state, editor.view.dispatch)).toBe(true)
    const restoredBox = editor.state.doc.firstChild!
    expect(restoredBox.childCount).toBe(3)
    expect(restoredBox.child(0).type.name).toBe('paragraph')
    expect(restoredBox.child(0).textContent).toBe('左')

    editor.destroy()
  })

  it('supports resize, equalize, dissolve, and auto-cleanup on empty column / backspace', () => {
    const editor = createTestEditor({
      type: 'doc',
      content: [
        {
          type: 'boxBlock',
          attrs: { blockId: 'b1', width: 100 },
          content: [
            {
              type: 'columnLayout',
              content: [
                { type: 'column', attrs: { width: 33.33 }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A' }] }] },
                { type: 'column', attrs: { width: 33.33 }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'B' }] }] },
                { type: 'column', attrs: { width: 33.34 }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'C' }] }] },
              ],
            },
          ],
        },
      ],
    })

    const layoutPos = findBlockPositions(editor, (t) => t === 'columnLayout')[0]
    expect(editor.commands.setAdjacentColumnWidths(layoutPos, 0, 20, 46.66)).toBe(true)
    expect(editor.state.doc.nodeAt(layoutPos)?.child(0).attrs.width).toBe(20)
    expect(editor.state.doc.nodeAt(layoutPos)?.child(1).attrs.width).toBe(46.66)

    expect(editor.commands.equalizeColumnsAtPos(layoutPos)).toBe(true)
    expect(editor.state.doc.nodeAt(layoutPos)?.child(0).attrs.width).toBe(33.33)
    expect(editor.state.doc.nodeAt(layoutPos)?.child(2).attrs.width).toBe(33.34)

    // Delete column B -> remaining 2 columns rescale to sum 100
    const bPos = findBlockPositions(editor, (t, txt) => t === 'paragraph' && txt === 'B')[0]
    const bNode = editor.state.doc.nodeAt(bPos)!
    const payload = buildCrossEditorDragPayload({
      sourceEditorId: 'ed1',
      sourceDocumentId: 'doc1',
      sourcePos: bPos,
      node: bNode,
    })
    const res = transferSameDocumentDrop({
      editor,
      payload,
      isCopy: false,
      dropPos: editor.state.doc.firstChild!.nodeSize - 1,
    })
    expect(res.moved).toBe(true)
    const twoCol = editor.state.doc.firstChild!.firstChild!
    expect(twoCol.type.name).toBe('columnLayout')
    expect(twoCol.childCount).toBe(2)
    expect(twoCol.child(0).attrs.width + twoCol.child(1).attrs.width).toBeCloseTo(100, 2)

    // Dissolve manually
    expect(editor.commands.dissolveColumnsAtPos(findBlockPositions(editor, (t) => t === 'columnLayout')[0])).toBe(true)
    expect(editor.state.doc.firstChild!.firstChild?.type.name).toBe('paragraph')
    expect(editor.state.doc.firstChild!.childCount).toBe(3)

    editor.destroy()

    // Backspace in empty single-paragraph column removes column and dissolves 2-col layout
    const editor2 = createTestEditor({
      type: 'doc',
      content: [
        {
          type: 'boxBlock',
          attrs: { blockId: 'b2', width: 100 },
          content: [
            {
              type: 'columnLayout',
              content: [
                { type: 'column', attrs: { width: 50 }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Keep' }] }] },
                { type: 'column', attrs: { width: 50 }, content: [{ type: 'paragraph' }] },
              ],
            },
          ],
        },
      ],
    })
    const emptyParaPos = findBlockPositions(editor2, (t, txt) => t === 'paragraph' && txt === '')[0]
    editor2.view.dispatch(
      editor2.state.tr.setSelection(TextSelection.create(editor2.state.doc, emptyParaPos + 1))
    )
    expect(editor2.commands.keyboardShortcut('Backspace')).toBe(true)
    expect(editor2.state.doc.firstChild!.firstChild?.type.name).toBe('paragraph')
    expect(editor2.state.doc.firstChild!.firstChild?.textContent).toBe('Keep')
    editor2.destroy()
  })

  it('flattens nested columnLayouts, keeps clearNodes inside column, and hoists batchWrapSelectedInBox', () => {
    const editor = createTestEditor({
      type: 'doc',
      content: [
        {
          type: 'boxBlock',
          attrs: { blockId: 'b1', width: 100 },
          content: [
            {
              type: 'columnLayout',
              content: [
                {
                  type: 'column',
                  attrs: { width: 50 },
                  content: [{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'H2' }] }],
                },
                {
                  type: 'column',
                  attrs: { width: 50 },
                  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'P2' }] }],
                },
              ],
            },
          ],
        },
      ],
    })

    // clearNodes on H2 inside column converts to paragraph without lifting out of column
    const h2Pos = findBlockPositions(editor, (t) => t === 'heading')[0]
    editor.chain().setTextSelection(h2Pos + 1).clearNodes().run()
    expect(editor.state.doc.firstChild!.firstChild?.type.name).toBe('columnLayout')
    expect(editor.state.doc.firstChild!.firstChild?.child(0).firstChild?.type.name).toBe('paragraph')

    // Insert a nested columnLayout into column 0 -> normalizer flattens it automatically
    const col0InnerPos = findBlockPositions(editor, (t, txt) => t === 'paragraph' && txt === 'H2')[0]
    const schema = editor.state.schema
    const nestedLayout = schema.nodes.columnLayout.create(null, [
      schema.nodes.column.create({ width: 50 }, schema.nodes.paragraph.create(null, schema.text('N1'))),
      schema.nodes.column.create({ width: 50 }, schema.nodes.paragraph.create(null, schema.text('N2'))),
    ])
    const tr = editor.state.tr.insert(col0InnerPos, nestedLayout)
    normalizeColumnLayoutsInTransaction(tr)
    editor.view.dispatch(tr)

    const outerLayout = editor.state.doc.firstChild!.firstChild!
    expect(outerLayout.type.name).toBe('columnLayout')
    let nestedCount = 0
    outerLayout.descendants((n) => {
      if (n.type.name === 'columnLayout') nestedCount++
      return true
    })
    expect(nestedCount).toBe(0)
    expect(outerLayout.child(0).textContent).toContain('N1')
    expect(outerLayout.child(0).textContent).toContain('N2')

    // batchWrapSelectedInBox on a block inside column hoists new boxBlock out of columnLayout
    const p2Pos = findBlockPositions(editor, (t, txt) => t === 'paragraph' && txt === 'P2')[0]
    expect(batchWrapSelectedInBox(editor, [p2Pos], [])).toBe(true)
    const box = editor.state.doc.firstChild!
    let boxInsideCol = false
    box.descendants((n, pos) => {
      if (n.type.name === 'boxBlock' && pos > 0) {
        const $p = box.resolve(pos)
        for (let d = $p.depth; d >= 1; d--) {
          if ($p.node(d).type.name === 'column') boxInsideCol = true
        }
      }
      return true
    })
    expect(boxInsideCol).toBe(false)
    expect(box.lastChild?.type.name).toBe('boxBlock')

    editor.destroy()
  })

  it('persists columnLayout and widths across SQLite save/load (both sync paths)', async () => {
    const db = await createSqliteAdapter({ inMemory: true })
    const docRepo = new DocumentRepository(db)
    const blockRepo = new BlockRepository(db)
    const tagRepo = new TagRepository(db)
    const docSync = new DocumentSyncService(db, blockRepo, tagRepo)
    const doc = docRepo.createDocument({ id: 'doc_cols', title: '分栏测试' })

    const editor = createTestEditor({
      type: 'doc',
      content: [
        {
          type: 'boxBlock',
          attrs: { blockId: 'b_cols', width: 100, collapsed: false },
          content: [
            {
              type: 'columnLayout',
              content: [
                { type: 'column', attrs: { width: 35 }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '左栏文字' }] }] },
                { type: 'column', attrs: { width: 65 }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '右栏文字' }] }] },
              ],
            },
          ],
        },
      ],
    })

    // Path 1: direct repo fallback
    await saveBoxDocToSqlite(doc.id, editor, blockRepo, tagRepo)
    const loaded1 = await loadBoxDocFromSqlite(doc.id, blockRepo, tagRepo)
    expect(loaded1.content[0].content[0].type).toBe('columnLayout')
    expect(loaded1.content[0].content[0].content[0].attrs.width).toBe(35)
    expect(loaded1.content[0].content[0].content[1].attrs.width).toBe(65)

    // Path 2: atomic DocumentSyncService
    await saveBoxDocToSqlite(doc.id, editor, blockRepo, tagRepo, undefined, undefined, docSync)
    const loaded2 = await loadBoxDocFromSqlite(doc.id, blockRepo, tagRepo)
    expect(loaded2.content[0].content[0].type).toBe('columnLayout')
    expect(loaded2.content[0].content[0].content[0].attrs.width).toBe(35)
    expect(loaded2.content[0].content[0].content[1].attrs.width).toBe(65)

    const savedBlocks = blockRepo.getBlocksByDocument(doc.id)
    expect(savedBlocks[0].content_text).toContain('左栏文字')
    expect(savedBlocks[0].content_text).toContain('右栏文字')

    editor.destroy()
  })
})

describe('resolveColumnDropTarget DOM hit-testing', () => {
  const PlainBoxBlock = BoxBlock.extend({
    addNodeView() {
      return () => {
        const dom = document.createElement('div')
        dom.setAttribute('data-type', 'box-block')
        dom.className = 'box-block-shell'
        const contentDOM = document.createElement('div')
        contentDOM.className = 'box-block-content'
        dom.appendChild(contentDOM)
        return { dom, contentDOM }
      }
    },
  })

  function createDomTestEditor(content: Record<string, any>) {
    return new Editor({
      extensions: [
        BoxDocument,
        PlainBoxBlock,
        ColumnLayout,
        Column,
        MultiSelect(),
        StarterKit.configure({ document: false }),
        Image.configure({ inline: false, allowBase64: true }),
        TaskList,
        TaskItem.configure({ nested: true }),
      ],
      content,
    })
  }

  function makeRect(left: number, top: number, width: number, height: number): DOMRect {
    return {
      left,
      top,
      width,
      height,
      right: left + width,
      bottom: top + height,
      x: left,
      y: top,
      toJSON: () => ({}),
    } as DOMRect
  }

  function makeDragEvent(target: EventTarget, clientX: number, clientY: number): DragEvent {
    return {
      target,
      clientX,
      clientY,
      ctrlKey: false,
      altKey: false,
    } as unknown as DragEvent
  }

  it('detects left/right edges for paragraph, image, bulletList, center null, box padding, and self-drop', () => {
    const editor = createDomTestEditor({
      type: 'doc',
      content: [
        {
          type: 'boxBlock',
          attrs: { blockId: 'b_hit', width: 100, collapsed: false },
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: '目标段' }] },
            { type: 'paragraph', content: [{ type: 'text', text: '拖动段' }] },
            { type: 'image', attrs: { src: 'data:image/png;base64,AA==' } },
            {
              type: 'bulletList',
              content: [
                { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: '项1' }] }] },
              ],
            },
          ],
        },
      ],
    })

    const boxPos = 0
    const p1Pos = findBlockPositions(editor, (t, txt) => t === 'paragraph' && txt === '目标段')[0]
    const p2Pos = findBlockPositions(editor, (t, txt) => t === 'paragraph' && txt === '拖动段')[0]
    const imgPos = findBlockPositions(editor, (t) => t === 'image')[0]
    const listPos = findBlockPositions(editor, (t) => t === 'bulletList')[0]
    const listItemPos = findBlockPositions(editor, (t) => t === 'listItem')[0]

    const view = editor.view
    const boxDom = view.nodeDOM(boxPos) as HTMLElement
    const shellEl = (boxDom.querySelector('.box-block-shell') as HTMLElement | null) ?? boxDom
    const p1Dom = view.nodeDOM(p1Pos) as HTMLElement
    const p2Dom = view.nodeDOM(p2Pos) as HTMLElement
    const imgDom = view.nodeDOM(imgPos) as HTMLElement
    const listDom = view.nodeDOM(listPos) as HTMLElement
    const listItemDom = view.nodeDOM(listItemPos) as HTMLElement

    // Mock bounding rects (jsdom returns 0x0 otherwise)
    p1Dom.getBoundingClientRect = () => makeRect(100, 100, 600, 30)
    p2Dom.getBoundingClientRect = () => makeRect(100, 140, 600, 30)
    imgDom.getBoundingClientRect = () => makeRect(100, 180, 600, 200)
    listDom.getBoundingClientRect = () => makeRect(100, 390, 600, 40)
    const imgWrapper = imgDom.querySelector('[data-resize-wrapper]') as HTMLElement | null
    if (imgWrapper) {
      imgWrapper.getBoundingClientRect = () => makeRect(100, 180, 220, 200)
    }

    const payload = buildCrossEditorDragPayload({
      sourceEditorId: 'ed_hit',
      sourceDocumentId: 'doc_hit',
      sourcePos: p2Pos,
      node: editor.state.doc.nodeAt(p2Pos)!,
    })

    // Right edge of p1
    const rightHit = resolveColumnDropTarget(view, makeDragEvent(p1Dom, 650, 115), payload, true)
    expect(rightHit?.target).toEqual({ kind: 'wrap-block', targetPos: p1Pos, side: 'right' })
    expect(rightHit?.indicatorRect.height).toBe(30)

    // Left edge of p1
    const leftHit = resolveColumnDropTarget(view, makeDragEvent(p1Dom, 120, 115), payload, true)
    expect(leftHit?.target).toEqual({ kind: 'wrap-block', targetPos: p1Pos, side: 'left' })

    // Center of p1 -> null (normal vertical dropcursor)
    expect(resolveColumnDropTarget(view, makeDragEvent(p1Dom, 350, 115), payload, true)).toBeNull()

    // Box padding / shell right next to p1 still resolves p1 right edge
    const shellHit = resolveColumnDropTarget(view, makeDragEvent(shellEl, 690, 115), payload, true)
    expect(shellHit?.target).toEqual({ kind: 'wrap-block', targetPos: p1Pos, side: 'right' })

    // Atom image node right edge (even past narrow wrapper if present)
    const imgHit = resolveColumnDropTarget(view, makeDragEvent(imgDom, 660, 250), payload, true)
    expect(imgHit?.target).toEqual({ kind: 'wrap-block', targetPos: imgPos, side: 'right' })

    // Hovering listItem resolves enclosing bulletList
    const listHit = resolveColumnDropTarget(view, makeDragEvent(listItemDom, 660, 410), payload, true)
    expect(listHit?.target).toEqual({ kind: 'wrap-block', targetPos: listPos, side: 'right' })

    // Self-drop onto dragged block p2 -> null
    expect(resolveColumnDropTarget(view, makeDragEvent(p2Dom, 660, 155), payload, true)).toBeNull()

    editor.destroy()
  })

  it('detects existing columnLayout gaps and left/right edges', () => {
    const editor = createDomTestEditor({
      type: 'doc',
      content: [
        {
          type: 'boxBlock',
          attrs: { blockId: 'b_cols_hit', width: 100, collapsed: false },
          content: [
            {
              type: 'columnLayout',
              content: [
                { type: 'column', attrs: { width: 50 }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'L' }] }] },
                { type: 'column', attrs: { width: 50 }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'R' }] }] },
              ],
            },
            { type: 'paragraph', content: [{ type: 'text', text: 'New' }] },
          ],
        },
      ],
    })

    const layoutPos = findBlockPositions(editor, (t) => t === 'columnLayout')[0]
    const newParaPos = findBlockPositions(editor, (t, txt) => t === 'paragraph' && txt === 'New')[0]
    const view = editor.view
    const layoutDom = view.nodeDOM(layoutPos) as HTMLElement
    const colEls = Array.from(layoutDom.children).filter((el): el is HTMLElement =>
      el.classList.contains('column-item')
    )
    layoutDom.getBoundingClientRect = () => makeRect(100, 100, 620, 60)
    colEls[0].getBoundingClientRect = () => makeRect(100, 100, 300, 60)
    colEls[1].getBoundingClientRect = () => makeRect(420, 100, 300, 60)

    const payload = buildCrossEditorDragPayload({
      sourceEditorId: 'ed_c',
      sourceDocumentId: 'doc_c',
      sourcePos: newParaPos,
      node: editor.state.doc.nodeAt(newParaPos)!,
    })

    // Gap between col 0 and col 1
    const gapHit = resolveColumnDropTarget(view, makeDragEvent(layoutDom, 410, 130), payload, true)
    expect(gapHit?.target).toEqual({ kind: 'add-column', layoutPos, insertColIndex: 1 })

    // Left edge of col 0
    const leftHit = resolveColumnDropTarget(view, makeDragEvent(colEls[0], 110, 130), payload, true)
    expect(leftHit?.target).toEqual({ kind: 'add-column', layoutPos, insertColIndex: 0 })

    // Right edge of col 1
    const rightHit = resolveColumnDropTarget(view, makeDragEvent(colEls[1], 710, 130), payload, true)
    expect(rightHit?.target).toEqual({ kind: 'add-column', layoutPos, insertColIndex: 2 })

    // Center of col 0 -> null
    expect(resolveColumnDropTarget(view, makeDragEvent(colEls[0], 250, 130), payload, true)).toBeNull()

    editor.destroy()
  })

  it('ignores foreign drag MIME types (asset tree, tab, Files) even when stale block payload is passed', () => {
    const editor = createDomTestEditor({
      type: 'doc',
      content: [
        {
          type: 'boxBlock',
          attrs: { blockId: 'b_foreign', width: 100, collapsed: false },
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: '目标段' }] },
            { type: 'paragraph', content: [{ type: 'text', text: '拖动段' }] },
          ],
        },
      ],
    })

    const p1Pos = findBlockPositions(editor, (t, txt) => t === 'paragraph' && txt === '目标段')[0]
    const p2Pos = findBlockPositions(editor, (t, txt) => t === 'paragraph' && txt === '拖动段')[0]
    const view = editor.view
    const p1Dom = view.nodeDOM(p1Pos) as HTMLElement
    p1Dom.getBoundingClientRect = () => makeRect(100, 100, 600, 30)

    const stalePayload = buildCrossEditorDragPayload({
      sourceEditorId: 'ed_foreign',
      sourceDocumentId: 'doc_foreign',
      sourcePos: p2Pos,
      node: editor.state.doc.nodeAt(p2Pos)!,
    })

    for (const mime of [
      'application/x-tagged-note-tree',
      'application/x-tagged-note-tab',
      'Files',
    ]) {
      const event = {
        target: p1Dom,
        clientX: 650,
        clientY: 115,
        ctrlKey: false,
        altKey: false,
        dataTransfer: { types: [mime] },
      } as unknown as DragEvent
      expect(resolveColumnDropTarget(view, event, stalePayload, true)).toBeNull()
    }

    editor.destroy()
  })

  it('places two block images side-by-side, handles narrow image right edge, and resolves external image drags', () => {
    const editor = createDomTestEditor({
      type: 'doc',
      content: [
        {
          type: 'boxBlock',
          attrs: { blockId: 'b_imgs', width: 100, collapsed: false },
          content: [
            { type: 'image', attrs: { src: 'data:image/png;base64,AA==', alt: 'img1' } },
            { type: 'image', attrs: { src: 'data:image/png;base64,BB==', alt: 'img2' } },
          ],
        },
      ],
    })

    const imgPositions = findBlockPositions(editor, (t) => t === 'image')
    const [img1Pos, img2Pos] = imgPositions
    const view = editor.view
    const img1Dom = view.nodeDOM(img1Pos) as HTMLElement
    const img2Dom = view.nodeDOM(img2Pos) as HTMLElement
    img1Dom.getBoundingClientRect = () => makeRect(100, 100, 600, 180)
    img2Dom.getBoundingClientRect = () => makeRect(100, 290, 600, 180)

    // Mock narrow image wrapper (120px wide inside 600px container)
    const wrapper = document.createElement('div')
    wrapper.setAttribute('data-resize-wrapper', '')
    wrapper.getBoundingClientRect = () => makeRect(100, 100, 120, 180)
    img1Dom.appendChild(wrapper)

    const imgPayload = buildCrossEditorDragPayload({
      sourceEditorId: 'ed_imgs',
      sourceDocumentId: 'doc_imgs',
      sourcePos: img2Pos,
      node: editor.state.doc.nodeAt(img2Pos)!,
    })

    // Hovering right edge of narrow image (x=200 inside 100..220) resolves 'right', NOT 'left'
    const narrowRight = resolveColumnDropTarget(view, makeDragEvent(img1Dom, 200, 150), imgPayload, true)
    expect(narrowRight?.target).toEqual({ kind: 'wrap-block', targetPos: img1Pos, side: 'right' })
    expect(narrowRight?.indicatorRect.left).toBe(226)

    // Hovering left edge of narrow image (x=115) resolves 'left'
    const narrowLeft = resolveColumnDropTarget(view, makeDragEvent(img1Dom, 115, 150), imgPayload, true)
    expect(narrowLeft?.target).toEqual({ kind: 'wrap-block', targetPos: img1Pos, side: 'left' })

    // External asset/file drag resolves right-side wrap-block on image; tab drag is ignored
    const assetEvent = {
      target: img1Dom,
      clientX: 205,
      clientY: 150,
      ctrlKey: false,
      altKey: false,
      dataTransfer: { types: ['application/x-tagged-note-tree'] },
    } as unknown as DragEvent
    expect(resolveExternalColumnDropTarget(view, assetEvent)?.target).toEqual({
      kind: 'wrap-block',
      targetPos: img1Pos,
      side: 'right',
    })

    const fileEvent = {
      target: img1Dom,
      clientX: 205,
      clientY: 150,
      ctrlKey: false,
      altKey: false,
      dataTransfer: { types: ['Files'] },
    } as unknown as DragEvent
    expect(resolveExternalColumnDropTarget(view, fileEvent)?.target).toEqual({
      kind: 'wrap-block',
      targetPos: img1Pos,
      side: 'right',
    })

    const tabEvent = {
      target: img1Dom,
      clientX: 205,
      clientY: 150,
      ctrlKey: false,
      altKey: false,
      dataTransfer: { types: ['application/x-tagged-note-tab'] },
    } as unknown as DragEvent
    expect(resolveExternalColumnDropTarget(view, tabEvent)).toBeNull()

    // Apply side drop of img2 to right of img1 -> columnLayout with two image columns
    expect(
      applyColumnSideDrop({
        editor,
        preparedItems: [{ node: editor.state.doc.nodeAt(img2Pos)! }],
        target: { kind: 'wrap-block', targetPos: img1Pos, side: 'right' },
        sourcePositions: [img2Pos],
        isCopy: false,
      })
    ).toBe(true)

    const layout = editor.state.doc.firstChild!.firstChild!
    expect(layout.type.name).toBe('columnLayout')
    expect(layout.childCount).toBe(2)
    expect(layout.child(0).firstChild?.type.name).toBe('image')
    expect(layout.child(0).firstChild?.attrs.alt).toBe('img1')
    expect(layout.child(1).firstChild?.type.name).toBe('image')
    expect(layout.child(1).firstChild?.attrs.alt).toBe('img2')

    editor.destroy()
  })
})
