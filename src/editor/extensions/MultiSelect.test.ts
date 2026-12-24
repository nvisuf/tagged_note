import { describe, it, expect, beforeEach } from 'vitest'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { TextStyleKit } from '@tiptap/extension-text-style'
import { NodeSelection } from '@tiptap/pm/state'
import { undoDepth } from '@tiptap/pm/history'
import { BoxBlock, BoxDocument } from './BoxBlock'
import { BlockMetadata } from './block-metadata'
import {
  applyMultiSelectClick,
  batchApplyInlineMark,
  batchConvertInnerBlocks,
  batchRemoveSelectedNodes,
  batchSetBoxesCollapsed,
  batchWrapSelectedInBox,
  clearMultiSelect,
  computeLassoSelection,
  getMultiSelectState,
  getMultiSelectSummary,
  isMarkActiveInMultiSelection,
  isPosCoveredByMultiSelect,
  MultiSelect,
  normalizeMultiSelectState,
  setMultiSelectState,
  stripExcludedSubBoxesFromJson,
} from './MultiSelect'
import {
  buildMultiNodeClipboardData,
  collectBoxTagValues,
  insertPastedNodes,
  parseClipboardPayloadFromHtml,
  prepareBoxJsonForPaste,
} from '../box-clipboard'
import {
  buildMultiCrossEditorDragPayload,
  clearActiveCrossEditorDrag,
  clearCrossEditorTransfersForTest,
  registerEditor,
  transferCrossEditorDrop,
  transferIntraEditorMultiDrop,
  tryLinkedRedo,
  tryLinkedUndo,
  unregisterEditor,
} from '../editor-registry'
import type { BlockTagValue } from '../../types/domain'

function createTestEditor(content: string) {
  return new Editor({
    extensions: [
      BoxDocument,
      BoxBlock,
      MultiSelect(),
      StarterKit.configure({ document: false }),
      TextStyleKit,
      TaskList,
      TaskItem.configure({ nested: true }),
      BlockMetadata.configure({ types: ['boxBlock'] }),
    ],
    content,
  })
}

function findBoxPosById(editor: Editor, blockId: string): number {
  let found = -1
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === 'boxBlock' && node.attrs.blockId === blockId) {
      found = pos
      return false
    }
    return true
  })
  return found
}

function collectBoxIds(editor: Editor): string[] {
  const ids: string[] = []
  editor.state.doc.descendants((node) => {
    if (node.type.name === 'boxBlock' && typeof node.attrs.blockId === 'string') {
      ids.push(node.attrs.blockId)
    }
    return true
  })
  return ids
}

describe('MultiSelect extension & batch operations', () => {
  beforeEach(() => {
    clearActiveCrossEditorDrag()
    clearCrossEditorTransfersForTest()
    unregisterEditor('ed_src')
    unregisterEditor('ed_dst')
  })

  it('supports Ctrl+Click toggle, Shift+Click sibling range, and Ctrl+Alt+Click sub-box exclusion', () => {
    const ed = createTestEditor(`
      <div data-type="box-block" data-block-id="b1"><p>Box 1</p></div>
      <div data-type="box-block" data-block-id="b2">
        <p>Box 2 parent</p>
        <div data-type="box-block" data-block-id="b2_child"><p>Child box</p></div>
      </div>
      <div data-type="box-block" data-block-id="b3"><p>Box 3</p></div>
    `)
    try {
      const p1 = findBoxPosById(ed, 'b1')
      const p2 = findBoxPosById(ed, 'b2')
      const pChild = findBoxPosById(ed, 'b2_child')
      const p3 = findBoxPosById(ed, 'b3')

      // Select b1, then Shift+Click b3 -> selects b1, b2, b3
      applyMultiSelectClick(ed, p1, { ctrl: false, shift: false, alt: false })
      applyMultiSelectClick(ed, p3, { ctrl: false, shift: true, alt: false })
      expect(getMultiSelectState(ed.state).selectedPositions).toEqual([p1, p2, p3])

      // Ctrl+Alt+Click child box inside selected b2 -> marks b2_child excluded
      applyMultiSelectClick(ed, pChild, { ctrl: true, shift: false, alt: true })
      const ms = getMultiSelectState(ed.state)
      expect(ms.selectedPositions).toEqual([p1, p2, p3])
      expect(ms.excludedPositions).toEqual([pChild])
      expect(getMultiSelectSummary(ed.state.doc, ms)).toMatchObject({
        count: 3,
        boxCount: 3,
        excludedCount: 1,
        hasBoxes: true,
        allInnerBlocks: false,
      })

      // Ctrl+Alt+Click again re-includes child
      applyMultiSelectClick(ed, pChild, { ctrl: true, shift: false, alt: true })
      expect(getMultiSelectState(ed.state).excludedPositions).toEqual([])

      // Ctrl+Click b2 removes b2 from selection
      applyMultiSelectClick(ed, p2, { ctrl: true, shift: false, alt: false })
      expect(getMultiSelectState(ed.state).selectedPositions).toEqual([p1, p3])

      // Normalization drops child if parent is selected, and prunes orphaned exclusions
      const normalized = normalizeMultiSelectState(ed.state.doc, {
        selectedPositions: [p2, pChild],
        excludedPositions: [p1], // not inside p2 -> pruned
        anchorPos: p2,
      })
      expect(normalized.selectedPositions).toEqual([p2])
      expect(normalized.excludedPositions).toEqual([])

      clearMultiSelect(ed)
      expect(getMultiSelectState(ed.state).selectedPositions).toEqual([])
    } finally {
      ed.destroy()
    }
  })

  it('strips excluded sub-boxes from JSON and inserts empty paragraph if parent becomes empty', () => {
    const ed = createTestEditor(`
      <div data-type="box-block" data-block-id="parent">
        <div data-type="box-block" data-block-id="child_exc"><p>Excluded</p></div>
      </div>
      <div data-type="box-block" data-block-id="parent2">
        <p>Keep me</p>
        <div data-type="box-block" data-block-id="child_exc2"><p>Excluded 2</p></div>
        <div data-type="box-block" data-block-id="child_keep"><p>Keep child</p></div>
      </div>
    `)
    try {
      const stripped1 = stripExcludedSubBoxesFromJson(
        ed.state.doc.child(0).toJSON(),
        new Set(['child_exc'])
      )
      expect(stripped1.content).toEqual([{ type: 'paragraph' }])

      const stripped2 = stripExcludedSubBoxesFromJson(
        ed.state.doc.child(1).toJSON(),
        new Set(['child_exc2'])
      )
      expect(stripped2.content).toHaveLength(2)
      expect(stripped2.content[0].type).toBe('paragraph')
      expect(stripped2.content[1].attrs.blockId).toBe('child_keep')
    } finally {
      ed.destroy()
    }
  })

  it('batch-removes selected boxes in 1 undo step, lifts excluded sub-boxes in-place, and prevents tag leakage', () => {
    const ed = createTestEditor(`
      <div data-type="box-block" data-block-id="b_stay"><p>Stay</p></div>
      <div data-type="box-block" data-block-id="b_parent">
        <p>Parent text</p>
        <div data-type="box-block" data-block-id="b_sub_keep"><p>Survive me</p></div>
      </div>
      <div data-type="box-block" data-block-id="b_del"><p>Delete me</p></div>
    `)
    try {
      // Attach a tag to b_parent
      const parentPos = findBoxPosById(ed, 'b_parent')
      const parentNode = ed.state.doc.nodeAt(parentPos)!
      ed.view.dispatch(
        ed.state.tr.setNodeMarkup(parentPos, undefined, {
          ...parentNode.attrs,
          tags: ['tag_secret'],
          tagInstances: [{ instanceId: '', tagId: 'tag_secret' }],
        })
      )

      const stayPosBefore = findBoxPosById(ed, 'b_stay')
      const pParent = findBoxPosById(ed, 'b_parent')
      const pSubKeep = findBoxPosById(ed, 'b_sub_keep')
      const pDel = findBoxPosById(ed, 'b_del')

      const beforeUndoDepth = undoDepth(ed.state)
      const ok = batchRemoveSelectedNodes(ed, [pParent, pDel], [pSubKeep])
      expect(ok).toBe(true)
      expect(undoDepth(ed.state)).toBe(beforeUndoDepth + 1)

      // b_sub_keep is lifted to top level; b_parent & b_del are removed
      expect(collectBoxIds(ed)).toEqual(['b_stay', 'b_sub_keep'])

      // Tag from b_parent did NOT leak onto b_stay
      const stayNode = ed.state.doc.nodeAt(stayPosBefore)!
      expect(stayNode.attrs.tags).toEqual([])

      // ONE undo restores everything
      expect(ed.commands.undo()).toBe(true)
      expect(collectBoxIds(ed)).toEqual(['b_stay', 'b_parent', 'b_sub_keep', 'b_del'])
    } finally {
      ed.destroy()
    }
  })

  it('batch-removes all top-level boxes safely leaving one valid empty box', () => {
    const ed = createTestEditor(`
      <div data-type="box-block" data-block-id="only1"><p>A</p></div>
      <div data-type="box-block" data-block-id="only2"><p>B</p></div>
    `)
    try {
      const p1 = findBoxPosById(ed, 'only1')
      const p2 = findBoxPosById(ed, 'only2')
      expect(batchRemoveSelectedNodes(ed, [p1, p2], [])).toBe(true)
      expect(ed.state.doc.childCount).toBe(1)
      expect(ed.state.doc.child(0).type.name).toBe('boxBlock')
      expect(ed.state.doc.child(0).textContent).toBe('')
    } finally {
      ed.destroy()
    }
  })

  it('applies inline marks, fontFamily and fontSize across selected boxes while skipping excluded sub-boxes', () => {
    const ed = createTestEditor(`
      <div data-type="box-block" data-block-id="b1">
        <p>Alpha</p>
        <div data-type="box-block" data-block-id="b1_exc"><p>Excluded</p></div>
      </div>
      <div data-type="box-block" data-block-id="b2"><p>Beta</p></div>
    `)
    try {
      const p1 = findBoxPosById(ed, 'b1')
      const pExc = findBoxPosById(ed, 'b1_exc')
      const p2 = findBoxPosById(ed, 'b2')

      setMultiSelectState(ed, {
        selectedPositions: [p1, p2],
        excludedPositions: [pExc],
        anchorPos: p1,
      })

      expect(isMarkActiveInMultiSelection(ed.state, [p1, p2], [pExc], 'bold')).toBe(false)
      expect(batchApplyInlineMark(ed, [p1, p2], [pExc], { type: 'toggleMark', mark: 'bold' })).toBe(true)
      expect(isMarkActiveInMultiSelection(ed.state, [p1, p2], [pExc], 'bold')).toBe(true)

      // Apply font family & size
      expect(
        batchApplyInlineMark(ed, [p1, p2], [pExc], { type: 'fontSize', value: '20px' })
      ).toBe(true)
      expect(
        batchApplyInlineMark(ed, [p1, p2], [pExc], {
          type: 'fontFamily',
          value: 'monospace',
        })
      ).toBe(true)

      // Verify Alpha and Beta have bold + fontSize + fontFamily, Excluded has NONE
      const textMarksByContent: Record<string, string[]> = {}
      ed.state.doc.descendants((node) => {
        if (node.isText && node.text) {
          textMarksByContent[node.text] = node.marks.map((m) =>
            m.type.name === 'textStyle' ? `textStyle:${m.attrs.fontFamily}:${m.attrs.fontSize}` : m.type.name
          )
        }
      })
      expect(textMarksByContent['Alpha']).toContain('bold')
      expect(textMarksByContent['Alpha']).toContain('textStyle:monospace:20px')
      expect(textMarksByContent['Beta']).toContain('bold')
      expect(textMarksByContent['Excluded']).toEqual([])

      // Toggling bold again removes it
      expect(batchApplyInlineMark(ed, [p1, p2], [pExc], { type: 'toggleMark', mark: 'bold' })).toBe(true)
      expect(isMarkActiveInMultiSelection(ed.state, [p1, p2], [pExc], 'bold')).toBe(false)
    } finally {
      ed.destroy()
    }
  })

  it('batch-converts regular inner blocks in 1 undo step and rejects selections containing boxBlocks', () => {
    const ed = createTestEditor(`
      <div data-type="box-block" data-block-id="b1">
        <p>Line 1</p>
        <p>Line 2</p>
        <div data-type="box-block" data-block-id="nested"><p>Nested</p></div>
      </div>
    `)
    try {
      const boxPos = findBoxPosById(ed, 'b1')
      const boxNode = ed.state.doc.nodeAt(boxPos)!
      const pLine1 = boxPos + 1
      const pLine2 = pLine1 + boxNode.child(0).nodeSize
      const pNested = findBoxPosById(ed, 'nested')

      // Refuses when a boxBlock is selected
      expect(batchConvertInnerBlocks(ed, [pLine1, pNested], 'h1')).toBe(false)
      expect(batchConvertInnerBlocks(ed, [boxPos], 'h1')).toBe(false)

      // Converts both paragraphs -> H1
      const depthBefore = undoDepth(ed.state)
      expect(batchConvertInnerBlocks(ed, [pLine1, pLine2], 'h1')).toBe(true)
      expect(undoDepth(ed.state)).toBe(depthBefore + 1)

      let curBox = ed.state.doc.child(0)
      expect(curBox.child(0).type.name).toBe('heading')
      expect(curBox.child(0).attrs.level).toBe(1)
      expect(curBox.child(1).type.name).toBe('heading')

      // Convert H1s -> taskList using remapped selection
      const selAfterH1 = getMultiSelectState(ed.state).selectedPositions
      expect(batchConvertInnerBlocks(ed, selAfterH1, 'taskList')).toBe(true)
      curBox = ed.state.doc.child(0)
      expect(curBox.child(0).type.name).toBe('taskList')
      expect(curBox.child(1).type.name).toBe('taskList')

      // Convert back to paragraph
      const selAfterTask = getMultiSelectState(ed.state).selectedPositions
      expect(batchConvertInnerBlocks(ed, selAfterTask, 'paragraph')).toBe(true)
      curBox = ed.state.doc.child(0)
      expect(curBox.child(0).type.name).toBe('paragraph')
      expect(curBox.child(1).type.name).toBe('paragraph')
    } finally {
      ed.destroy()
    }
  })

  it('batch-wraps selected sibling items into ONE new parent box and lifts excluded sub-boxes', () => {
    const ed = createTestEditor(`
      <div data-type="box-block" data-block-id="b1">
        <p>First</p>
        <div data-type="box-block" data-block-id="b1_exc"><p>Stay outside</p></div>
      </div>
      <div data-type="box-block" data-block-id="b2"><p>Second</p></div>
    `)
    try {
      const p1 = findBoxPosById(ed, 'b1')
      const pExc = findBoxPosById(ed, 'b1_exc')
      const p2 = findBoxPosById(ed, 'b2')

      expect(batchWrapSelectedInBox(ed, [p1, p2], [pExc])).toBe(true)

      // Top level should have: [newParentBox(containing b1_stripped & b2), b1_exc]
      expect(ed.state.doc.childCount).toBe(2)
      const wrapperBox = ed.state.doc.child(0)
      const liftedBox = ed.state.doc.child(1)
      expect(wrapperBox.type.name).toBe('boxBlock')
      expect(wrapperBox.childCount).toBe(2)
      expect(wrapperBox.child(0).attrs.blockId).toBe('b1')
      expect(wrapperBox.child(1).attrs.blockId).toBe('b2')
      expect(liftedBox.attrs.blockId).toBe('b1_exc')

      // ONE undo restores original structure
      expect(ed.commands.undo()).toBe(true)
      expect(collectBoxIds(ed)).toEqual(['b1', 'b1_exc', 'b2'])
    } finally {
      ed.destroy()
    }
  })

  it('batch-collapses and expands multiple selected boxes', () => {
    const ed = createTestEditor(`
      <div data-type="box-block" data-block-id="b1"><p>One</p></div>
      <div data-type="box-block" data-block-id="b2"><p>Two</p></div>
    `)
    try {
      const p1 = findBoxPosById(ed, 'b1')
      const p2 = findBoxPosById(ed, 'b2')
      expect(batchSetBoxesCollapsed(ed, [p1, p2], true)).toBe(true)
      expect(ed.state.doc.child(0).attrs.collapsed).toBe(true)
      expect(ed.state.doc.child(1).attrs.collapsed).toBe(true)

      expect(batchSetBoxesCollapsed(ed, [p1, p2], false)).toBe(true)
      expect(ed.state.doc.child(0).attrs.collapsed).toBe(false)
      expect(ed.state.doc.child(1).attrs.collapsed).toBe(false)
    } finally {
      ed.destroy()
    }
  })

  it('round-trips multi-node clipboard payloads with excluded sub-boxes stripped', () => {
    const ed = createTestEditor(`
      <div data-type="box-block" data-block-id="b1">
        <p>P1</p>
        <div data-type="box-block" data-block-id="b1_exc"><p>Exc</p></div>
      </div>
      <div data-type="box-block" data-block-id="b2"><p>P2</p></div>
    `)
    try {
      const valuesMap: Record<string, BlockTagValue[]> = {
        b1: [{ block_id: 'b1', tag_id: 't1', property_id: 'p1', val_json: '"v1"' }],
        b1_exc: [{ block_id: 'b1_exc', tag_id: 't2', property_id: 'p2', val_json: '"v2"' }],
      }
      const n1Json = stripExcludedSubBoxesFromJson(
        ed.state.doc.child(0).toJSON(),
        new Set(['b1_exc'])
      )
      const n2Json = ed.state.doc.child(1).toJSON()
      const tagVals = collectBoxTagValues(ed.state.schema.nodeFromJSON(n1Json), valuesMap)

      const { html } = buildMultiNodeClipboardData(
        ed,
        [
          { nodeJSON: n1Json, kind: 'boxBlock' },
          { nodeJSON: n2Json, kind: 'boxBlock' },
        ],
        tagVals,
        { mode: 'copy' }
      )
      const parsed = parseClipboardPayloadFromHtml(html)
      expect(parsed?.nodesJSON).toHaveLength(2)
      expect(parsed?.tagValuesByBlockId?.b1).toHaveLength(1)
      expect(parsed?.tagValuesByBlockId?.b1_exc).toBeUndefined()

      // Paste both into target editor in 1 undo step
      const dst = createTestEditor('<div data-type="box-block" data-block-id="d1"><p>Dst</p></div>')
      try {
        const nodesToPaste = parsed!.nodesJSON!.map((raw) => {
          const { nodeJSON } = prepareBoxJsonForPaste(raw, parsed!.tagValuesByBlockId)
          return dst.state.schema.nodeFromJSON(nodeJSON)
        })
        expect(insertPastedNodes(dst.view, nodesToPaste, { isolateHistory: true })).toBe(true)
        // Initial cursor is inside d1's paragraph, so pasted boxes land inside d1 after 'Dst'
        expect(dst.state.doc.child(0).childCount).toBe(3)
        expect(dst.state.doc.textContent).toContain('P1')
        expect(dst.state.doc.textContent).toContain('P2')
        expect(dst.state.doc.textContent).not.toContain('Exc')
      } finally {
        dst.destroy()
      }
    } finally {
      ed.destroy()
    }
  })

  it('transfers multi-selected boxes across editors lifting excluded sub-box, and supports single Ctrl+Z linked undo', () => {
    const src = createTestEditor(`
      <div data-type="box-block" data-block-id="s1">
        <p>S1</p>
        <div data-type="box-block" data-block-id="s1_exc"><p>StaySrc</p></div>
      </div>
      <div data-type="box-block" data-block-id="s2"><p>S2</p></div>
    `)
    const dst = createTestEditor(`
      <div data-type="box-block" data-block-id="d1"><p>D1</p></div>
    `)
    try {
      registerEditor('ed_src', { editor: src, documentId: 'doc_src', getBlockValuesMap: () => ({}) })
      registerEditor('ed_dst', { editor: dst, documentId: 'doc_dst', getBlockValuesMap: () => ({}) })

      const p1 = findBoxPosById(src, 's1')
      const pExc = findBoxPosById(src, 's1_exc')
      const p2 = findBoxPosById(src, 's2')
      const payload = buildMultiCrossEditorDragPayload({
        sourceEditorId: 'ed_src',
        sourceDocumentId: 'doc_src',
        editor: src,
        selectedPositions: [p1, p2],
        excludedPositions: [pExc],
      })
      expect(payload?.multiItems).toHaveLength(2)
      expect(payload?.excludedBlockIds).toEqual(['s1_exc'])

      const result = transferCrossEditorDrop({
        sourceEditor: src,
        targetEditor: dst,
        targetEditorId: 'ed_dst',
        payload: payload!,
        isCopy: false,
        boxPlacement: { targetPos: 0, placement: 'after' },
      })
      expect(result.inserted).toBe(true)
      expect(result.removedSource).toBe(true)

      // Source kept only lifted excluded sub-box
      expect(collectBoxIds(src)).toEqual(['s1_exc'])
      // Target received S1 (without s1_exc) and S2
      expect(dst.state.doc.childCount).toBe(3)
      expect(dst.state.doc.textContent).toContain('S1')
      expect(dst.state.doc.textContent).toContain('S2')
      expect(dst.state.doc.textContent).not.toContain('StaySrc')

      // ONE Ctrl+Z from either editor restores BOTH
      expect(tryLinkedUndo('ed_dst')).toBe(true)
      expect(collectBoxIds(src)).toEqual(['s1', 's1_exc', 's2'])
      expect(collectBoxIds(dst)).toEqual(['d1'])

      // ONE Ctrl+Y reapplies BOTH
      expect(tryLinkedRedo('ed_src')).toBe(true)
      expect(collectBoxIds(src)).toEqual(['s1_exc'])
      expect(dst.state.doc.childCount).toBe(3)
    } finally {
      src.destroy()
      dst.destroy()
    }
  })

  it('reorders multi-selected boxes within the same editor lifting excluded sub-box', () => {
    const ed = createTestEditor(`
      <div data-type="box-block" data-block-id="b1">
        <p>One</p>
        <div data-type="box-block" data-block-id="b1_exc"><p>Keep</p></div>
      </div>
      <div data-type="box-block" data-block-id="b2"><p>Two</p></div>
      <div data-type="box-block" data-block-id="b3"><p>Three</p></div>
    `)
    try {
      const p1 = findBoxPosById(ed, 'b1')
      const pExc = findBoxPosById(ed, 'b1_exc')
      const p2 = findBoxPosById(ed, 'b2')
      const p3 = findBoxPosById(ed, 'b3')
      const payload = buildMultiCrossEditorDragPayload({
        sourceEditorId: 'ed_self',
        sourceDocumentId: 'doc_self',
        editor: ed,
        selectedPositions: [p1, p2],
        excludedPositions: [pExc],
      })
      const res = transferIntraEditorMultiDrop({
        editor: ed,
        payload: payload!,
        isCopy: false,
        boxPlacement: { targetPos: p3, placement: 'after' },
      })
      expect(res.moved).toBe(true)
      expect(collectBoxIds(ed)).toEqual(['b1_exc', 'b3', 'b1', 'b2'])
    } finally {
      ed.destroy()
    }
  })

  it('preserves multi-select state when NodeSelection targets an already-selected node (drag handle press)', () => {
    const ed = createTestEditor(`
      <div data-type="box-block" data-block-id="b1"><p>One</p></div>
      <div data-type="box-block" data-block-id="b2"><p>Two</p></div>
    `)
    try {
      const p1 = findBoxPosById(ed, 'b1')
      const p2 = findBoxPosById(ed, 'b2')
      setMultiSelectState(ed, {
        selectedPositions: [p1, p2],
        excludedPositions: [],
        anchorPos: p1,
      })

      // Simulate ProseMirror dispatching NodeSelection on handle mousedown/dragstart
      ed.view.dispatch(ed.state.tr.setSelection(NodeSelection.create(ed.state.doc, p1)))
      expect(getMultiSelectState(ed.state).selectedPositions).toEqual([p1, p2])

      // Clicking inside text (TextSelection) still clears multi-select
      ed.commands.setTextSelection(p1 + 2)
      expect(getMultiSelectState(ed.state).selectedPositions).toEqual([])
    } finally {
      ed.destroy()
    }
  })

  it('reorders multi-selected inner blocks snapping mid-paragraph dropPos to block boundary', () => {
    const ed = createTestEditor(`
      <div data-type="box-block" data-block-id="b1">
        <p>First</p>
        <p>Second</p>
        <p>Third paragraph text</p>
      </div>
    `)
    try {
      const boxPos = findBoxPosById(ed, 'b1')
      const boxNode = ed.state.doc.nodeAt(boxPos)!
      const p1 = boxPos + 1
      const p2 = p1 + boxNode.child(0).nodeSize
      const p3 = p2 + boxNode.child(1).nodeSize
      const midThird = p3 + 12 // strictly past halfway inside Third paragraph

      const payload = buildMultiCrossEditorDragPayload({
        sourceEditorId: 'ed_self',
        sourceDocumentId: 'doc_self',
        editor: ed,
        selectedPositions: [p1, p2],
        excludedPositions: [],
      })
      const res = transferIntraEditorMultiDrop({
        editor: ed,
        payload: payload!,
        isCopy: false,
        dropPos: midThird,
      })
      expect(res.moved).toBe(true)
      const texts: string[] = []
      ed.state.doc.child(0).forEach((child) => texts.push(child.textContent))
      expect(texts).toEqual(['Third paragraph text', 'First', 'Second'])
    } finally {
      ed.destroy()
    }
  })

  it('reorders multi-selected boxes cleanly when boxPlacement is null and dropPos is mid-paragraph', () => {
    const ed = createTestEditor(`
      <div data-type="box-block" data-block-id="b1"><p>Box 1</p></div>
      <div data-type="box-block" data-block-id="b2"><p>Box 2</p></div>
      <div data-type="box-block" data-block-id="b3"><p>Box 3 long content</p></div>
    `)
    try {
      const p1 = findBoxPosById(ed, 'b1')
      const p2 = findBoxPosById(ed, 'b2')
      const p3 = findBoxPosById(ed, 'b3')
      const midBox3 = p3 + 6

      const payload = buildMultiCrossEditorDragPayload({
        sourceEditorId: 'ed_self',
        sourceDocumentId: 'doc_self',
        editor: ed,
        selectedPositions: [p1, p2],
        excludedPositions: [],
      })
      const res = transferIntraEditorMultiDrop({
        editor: ed,
        payload: payload!,
        isCopy: false,
        boxPlacement: null,
        dropPos: midBox3,
      })
      expect(res.moved).toBe(true)
      expect(collectBoxIds(ed)).toEqual(['b3', 'b1', 'b2'])
    } finally {
      ed.destroy()
    }
  })

  it('recognizes inner child positions as covered by a multi-selected ancestor box or list', () => {
    const ed = createTestEditor(`
      <div data-type="box-block" data-block-id="b1">
        <p>Inside 1</p>
        <ul><li><p>List item</p></li></ul>
      </div>
      <div data-type="box-block" data-block-id="b2"><p>Inside 2</p></div>
    `)
    try {
      const p1 = findBoxPosById(ed, 'b1')
      const p2 = findBoxPosById(ed, 'b2')
      const innerParaPos = p1 + 1
      let listItemPos = -1
      ed.state.doc.descendants((node, pos) => {
        if (node.type.name === 'listItem') {
          listItemPos = pos
          return false
        }
        return true
      })

      setMultiSelectState(ed, {
        selectedPositions: [p1, p2],
        excludedPositions: [],
        anchorPos: p1,
      })
      const ms = getMultiSelectState(ed.state)
      expect(isPosCoveredByMultiSelect(ed.state.doc, ms, innerParaPos)).toBe(true)
      expect(isPosCoveredByMultiSelect(ed.state.doc, ms, listItemPos)).toBe(true)

      // Dragging from a covered child position still keeps multi-select state
      ed.view.dispatch(ed.state.tr.setSelection(NodeSelection.create(ed.state.doc, listItemPos)))
      expect(getMultiSelectState(ed.state).selectedPositions).toEqual([p1, p2])
    } finally {
      ed.destroy()
    }
  })

  it('recognizes selected list container covering listItem and parent listItem covering nested listItem', () => {
    const ed = createTestEditor(`
      <div data-type="box-block" data-block-id="b1">
        <ul>
          <li><p>Parent item</p><ul><li><p>Child item</p></li></ul></li>
          <li><p>Second item</p></li>
        </ul>
      </div>
    `)
    try {
      const listPos = findBoxPosById(ed, 'b1') + 1
      const listItems: number[] = []
      ed.state.doc.descendants((node, pos) => {
        if (node.type.name === 'listItem') listItems.push(pos)
        return true
      })
      expect(listItems).toHaveLength(3)
      const [parentItemPos, childItemPos, secondItemPos] = listItems

      setMultiSelectState(ed, {
        selectedPositions: [listPos],
        excludedPositions: [],
        anchorPos: listPos,
      })
      const msList = getMultiSelectState(ed.state)
      expect(isPosCoveredByMultiSelect(ed.state.doc, msList, parentItemPos)).toBe(true)
      expect(isPosCoveredByMultiSelect(ed.state.doc, msList, childItemPos)).toBe(true)
      expect(isPosCoveredByMultiSelect(ed.state.doc, msList, secondItemPos)).toBe(true)

      // Normalization drops child item when parent listItem is also selected
      const norm = normalizeMultiSelectState(ed.state.doc, {
        selectedPositions: [parentItemPos, childItemPos, secondItemPos],
        excludedPositions: [],
        anchorPos: parentItemPos,
      })
      expect(norm.selectedPositions).toEqual([parentItemPos, secondItemPos])

      // Covered nested item stays covered when parent listItem is selected
      setMultiSelectState(ed, norm)
      const msParent = getMultiSelectState(ed.state)
      expect(isPosCoveredByMultiSelect(ed.state.doc, msParent, childItemPos)).toBe(true)
    } finally {
      ed.destroy()
    }
  })

  it('lassoes individual listItems (including nested items without hitting parent li) and supports Shift+Click across paragraph and listItem', () => {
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
    const ed = new Editor({
      extensions: [
        BoxDocument,
        PlainBoxBlock,
        MultiSelect(),
        StarterKit.configure({ document: false }),
        TextStyleKit,
        TaskList,
        TaskItem.configure({ nested: true }),
        BlockMetadata.configure({ types: ['boxBlock'] }),
      ],
      content: `
      <div data-type="box-block" data-block-id="b1">
        <p>Intro</p>
        <ul>
          <li><p>Item A</p><ul><li><p>Sub A1</p></li></ul></li>
          <li><p>Item B</p></li>
        </ul>
      </div>
    `,
    })
    try {
      const boxPos = findBoxPosById(ed, 'b1')
      const introPos = boxPos + 1
      const listItems: number[] = []
      ed.state.doc.descendants((node, pos) => {
        if (node.type.name === 'listItem') listItems.push(pos)
        return true
      })
      const [itemAPos, subA1Pos, itemBPos] = listItems

      const rectMap = new Map<Element, { left: number; top: number; right: number; bottom: number; width: number; height: number }>()
      const mkRect = (left: number, top: number, right: number, bottom: number) => ({
        left,
        top,
        right,
        bottom,
        width: right - left,
        height: bottom - top,
      })

      const introDom = ed.view.nodeDOM(introPos) as HTMLElement
      const itemADom = ed.view.nodeDOM(itemAPos) as HTMLElement
      const subA1Dom = ed.view.nodeDOM(subA1Pos) as HTMLElement
      const itemBDom = ed.view.nodeDOM(itemBPos) as HTMLElement

      // Outer box & sibling check
      const boxDom = ed.view.nodeDOM(boxPos) as HTMLElement
      rectMap.set(boxDom, mkRect(0, 0, 400, 200))
      rectMap.set(introDom, mkRect(10, 10, 300, 30))
      // itemADom full li spans subA1 too, while its own <p> is only 40..60
      rectMap.set(itemADom, mkRect(10, 40, 300, 90))
      const itemAPara = itemADom.querySelector(':scope > p') as HTMLElement
      rectMap.set(itemAPara, mkRect(10, 40, 300, 60))
      rectMap.set(subA1Dom, mkRect(30, 65, 300, 85))
      rectMap.set(itemBDom, mkRect(10, 95, 300, 115))

      const origGetRect = HTMLElement.prototype.getBoundingClientRect
      const origElemFromPoint = (document as any).elementFromPoint
      HTMLElement.prototype.getBoundingClientRect = function () {
        const hit = rectMap.get(this)
        if (hit) return hit as DOMRect
        return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect
      }
      ;(document as any).elementFromPoint = () => introDom

      try {
        // Lasso only Sub A1 + Item B: must NOT hit parent Item A because we union only Item A's direct non-list child (<p> at 40..60)
        const lassoSub = computeLassoSelection(
          ed.view,
          { left: 5, top: 63, right: 310, bottom: 118 },
          { x: 10, y: 65 },
          'replace',
          { selectedPositions: [], excludedPositions: [], anchorPos: null },
          false
        )
        expect(lassoSub.selectedPositions).toEqual([subA1Pos, itemBPos])

        // Lasso Intro + Item A (top 8..55)
        const lassoMixed = computeLassoSelection(
          ed.view,
          { left: 5, top: 8, right: 310, bottom: 55 },
          { x: 10, y: 15 },
          'replace',
          { selectedPositions: [], excludedPositions: [], anchorPos: null },
          false
        )
        expect(lassoMixed.selectedPositions).toEqual([introPos, itemAPos])
      } finally {
        HTMLElement.prototype.getBoundingClientRect = origGetRect
        ;(document as any).elementFromPoint = origElemFromPoint
      }

      // Shift+Click from Intro paragraph to Item B selects Intro, Item A (normalizing away nested Sub A1), and Item B
      applyMultiSelectClick(ed, introPos, { ctrl: false, shift: false, alt: false })
      applyMultiSelectClick(ed, itemBPos, { ctrl: false, shift: true, alt: false })
      expect(getMultiSelectState(ed.state).selectedPositions).toEqual([introPos, itemAPos, itemBPos])
    } finally {
      ed.destroy()
    }
  })

  it('keeps inner-box lasso scope using explicit startElement even when elementFromPoint returns null', () => {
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
    const ed = new Editor({
      extensions: [
        BoxDocument,
        PlainBoxBlock,
        MultiSelect(),
        StarterKit.configure({ document: false }),
        TextStyleKit,
        BlockMetadata.configure({ types: ['boxBlock'] }),
      ],
      content: `
        <div data-type="box-block" data-block-id="b1">
          <p>First</p>
          <p>Second</p>
        </div>
        <div data-type="box-block" data-block-id="b2">
          <p>Other</p>
        </div>
      `,
    })
    try {
      const b1Pos = findBoxPosById(ed, 'b1')
      const b2Pos = findBoxPosById(ed, 'b2')
      const p1Pos = b1Pos + 1
      const p2Pos = p1Pos + ed.state.doc.nodeAt(p1Pos)!.nodeSize

      const b1Dom = ed.view.nodeDOM(b1Pos) as HTMLElement
      const b2Dom = ed.view.nodeDOM(b2Pos) as HTMLElement
      const p1Dom = ed.view.nodeDOM(p1Pos) as HTMLElement
      const p2Dom = ed.view.nodeDOM(p2Pos) as HTMLElement

      const mkRect = (left: number, top: number, right: number, bottom: number) => ({
        left,
        top,
        right,
        bottom,
        width: right - left,
        height: bottom - top,
      })
      const rectMap = new Map<Element, ReturnType<typeof mkRect>>([
        [b1Dom, mkRect(0, -100, 400, 120)],
        [p1Dom, mkRect(10, -80, 300, -40)],
        [p2Dom, mkRect(10, 40, 300, 80)],
        [b2Dom, mkRect(0, 200, 400, 300)],
      ])

      const origGetRect = HTMLElement.prototype.getBoundingClientRect
      const origElemFromPoint = (document as any).elementFromPoint
      HTMLElement.prototype.getBoundingClientRect = function () {
        const hit = rectMap.get(this)
        if (hit) return hit as DOMRect
        return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect
      }
      // Simulate start point scrolled off-screen so elementFromPoint returns null
      ;(document as any).elementFromPoint = () => null

      try {
        const res = computeLassoSelection(
          ed.view,
          { left: 5, top: -90, right: 310, bottom: 90 },
          { x: 10, y: -70 },
          'replace',
          { selectedPositions: [], excludedPositions: [], anchorPos: null },
          false,
          p1Dom
        )
        expect(res.selectedPositions).toEqual([p1Pos, p2Pos])
      } finally {
        HTMLElement.prototype.getBoundingClientRect = origGetRect
        ;(document as any).elementFromPoint = origElemFromPoint
      }
    } finally {
      ed.destroy()
    }
  })

  it('batch-removes partial, all, and nested listItems cleanly with single-step undo', () => {
    const ed = createTestEditor(`
      <div data-type="box-block" data-block-id="b1">
        <ul>
          <li><p>One</p></li>
          <li><p>Two</p></li>
          <li><p>Three</p></li>
        </ul>
      </div>
    `)
    try {
      const getItems = () => {
        const res: number[] = []
        ed.state.doc.descendants((node, pos) => {
          if (node.type.name === 'listItem') res.push(pos)
          return true
        })
        return res
      }

      // Partial remove: delete One and Three -> Two remains in bulletList
      const [p1, , p3] = getItems()
      const depthBefore = undoDepth(ed.state)
      expect(batchRemoveSelectedNodes(ed, [p1, p3], [])).toBe(true)
      expect(undoDepth(ed.state)).toBe(depthBefore + 1)
      expect(ed.state.doc.child(0).child(0).type.name).toBe('bulletList')
      expect(ed.state.doc.child(0).child(0).childCount).toBe(1)
      expect(ed.state.doc.child(0).child(0).textContent).toBe('Two')

      // Undo restores all 3
      expect(ed.commands.undo()).toBe(true)
      expect(getItems()).toHaveLength(3)

      // Remove ALL items -> prunes empty bulletList and leaves an empty paragraph in box
      expect(batchRemoveSelectedNodes(ed, getItems(), [])).toBe(true)
      expect(ed.state.doc.child(0).childCount).toBe(1)
      expect(ed.state.doc.child(0).child(0).type.name).toBe('paragraph')
      expect(ed.state.doc.child(0).child(0).textContent).toBe('')

      expect(ed.commands.undo()).toBe(true)
      expect(getItems()).toHaveLength(3)
    } finally {
      ed.destroy()
    }
  })

  it('batch-wraps partial listItems, all listItems, and mixed paragraph+listItem into one new box', () => {
    const ed1 = createTestEditor(`
      <div data-type="box-block" data-block-id="b1">
        <ol>
          <li><p>First</p></li>
          <li><p>Second</p></li>
          <li><p>Third</p></li>
        </ol>
      </div>
    `)
    try {
      const items: number[] = []
      ed1.state.doc.descendants((n, p) => {
        if (n.type.name === 'listItem') items.push(p)
        return true
      })
      expect(batchWrapSelectedInBox(ed1, [items[0], items[1]], [])).toBe(true)
      const outer = ed1.state.doc.child(0)
      expect(outer.childCount).toBe(2)
      expect(outer.child(0).type.name).toBe('orderedList')
      expect(outer.child(0).textContent).toBe('Third')
      expect(outer.child(1).type.name).toBe('boxBlock')
      expect(outer.child(1).child(0).type.name).toBe('orderedList')
      expect(outer.child(1).child(0).childCount).toBe(2)
      expect(outer.child(1).textContent).toBe('FirstSecond')
    } finally {
      ed1.destroy()
    }

    const ed2 = createTestEditor(`
      <div data-type="box-block" data-block-id="b1">
        <p>Intro</p>
        <ul>
          <li><p>A</p></li>
          <li><p>B</p></li>
        </ul>
      </div>
    `)
    try {
      const introPos = findBoxPosById(ed2, 'b1') + 1
      const items: number[] = []
      ed2.state.doc.descendants((n, p) => {
        if (n.type.name === 'listItem') items.push(p)
        return true
      })
      expect(batchWrapSelectedInBox(ed2, [introPos, items[0]], [])).toBe(true)
      const outer = ed2.state.doc.child(0)
      expect(outer.child(0).type.name).toBe('boxBlock')
      expect(outer.child(0).child(0).type.name).toBe('paragraph')
      expect(outer.child(0).child(0).textContent).toBe('Intro')
      expect(outer.child(0).child(1).type.name).toBe('bulletList')
      expect(outer.child(0).child(1).textContent).toBe('A')
      expect(outer.child(1).type.name).toBe('bulletList')
      expect(outer.child(1).textContent).toBe('B')
    } finally {
      ed2.destroy()
    }
  })

  it('batch-converts selected listItems (partial list split & full list conversion) to paragraph, h2, orderedList, and taskList', () => {
    const ed = createTestEditor(`
      <div data-type="box-block" data-block-id="b1">
        <ul>
          <li><p>One</p></li>
          <li><p>Two</p></li>
          <li><p>Three</p></li>
        </ul>
      </div>
    `)
    try {
      const getItems = () => {
        const res: number[] = []
        ed.state.doc.descendants((n, p) => {
          if (n.type.name === 'listItem' || n.type.name === 'taskItem') res.push(p)
          return true
        })
        return res
      }

      // Partial: convert middle item "Two" -> h2 splits the list into ul(One) + h2(Two) + ul(Three)
      const [, p2] = getItems()
      expect(batchConvertInnerBlocks(ed, [p2], 'h2')).toBe(true)
      let box = ed.state.doc.child(0)
      expect(box.childCount).toBe(3)
      expect(box.child(0).type.name).toBe('bulletList')
      expect(box.child(1).type.name).toBe('heading')
      expect(box.child(1).attrs.level).toBe(2)
      expect(box.child(1).textContent).toBe('Two')
      expect(box.child(2).type.name).toBe('bulletList')

      // Undo & convert all 3 items -> orderedList -> taskList -> paragraph
      expect(ed.commands.undo()).toBe(true)
      expect(batchConvertInnerBlocks(ed, getItems(), 'orderedList')).toBe(true)
      box = ed.state.doc.child(0)
      expect(box.childCount).toBe(1)
      expect(box.child(0).type.name).toBe('orderedList')

      const selAfterOrdered = getMultiSelectState(ed.state).selectedPositions
      expect(selAfterOrdered).toHaveLength(3)
      expect(batchConvertInnerBlocks(ed, selAfterOrdered, 'taskList')).toBe(true)
      box = ed.state.doc.child(0)
      expect(box.childCount).toBe(1)
      expect(box.child(0).type.name).toBe('taskList')

      const selAfterTask = getMultiSelectState(ed.state).selectedPositions
      expect(selAfterTask).toHaveLength(3)
      expect(batchConvertInnerBlocks(ed, selAfterTask, 'paragraph')).toBe(true)
      box = ed.state.doc.child(0)
      expect(box.childCount).toBe(3)
      expect(box.child(0).type.name).toBe('paragraph')
      expect(box.child(1).type.name).toBe('paragraph')
      expect(box.child(2).type.name).toBe('paragraph')
    } finally {
      ed.destroy()
    }
  })

  it('drags multi-selected listItems within same list, across list types, out of list, and across documents', () => {
    // 1. Reorder [Item 1, Item 2] after Item 3 in same bulletList
    const edSame = createTestEditor(`
      <div data-type="box-block" data-block-id="b1">
        <ul>
          <li><p>Item 1</p></li>
          <li><p>Item 2</p></li>
          <li><p>Item 3</p></li>
        </ul>
      </div>
    `)
    try {
      const getItems = (ed: Editor) => {
        const res: number[] = []
        ed.state.doc.descendants((n, p) => {
          if (n.type.name === 'listItem' || n.type.name === 'taskItem') res.push(p)
          return true
        })
        return res
      }
      const [i1, i2, i3] = getItems(edSame)
      const i3Node = edSame.state.doc.nodeAt(i3)!
      const payload = buildMultiCrossEditorDragPayload({
        sourceEditorId: 'ed_src',
        sourceDocumentId: 'doc_1',
        editor: edSame,
        selectedPositions: [i1, i2],
        excludedPositions: [],
      })
      const res = transferIntraEditorMultiDrop({
        editor: edSame,
        payload: payload!,
        isCopy: false,
        dropPos: i3 + i3Node.nodeSize - 2, // end of Item 3
      })
      expect(res.moved).toBe(true)
      const list = edSame.state.doc.child(0).child(0)
      expect(list.type.name).toBe('bulletList')
      const texts: string[] = []
      list.forEach((c) => texts.push(c.textContent))
      expect(texts).toEqual(['Item 3', 'Item 1', 'Item 2'])
    } finally {
      edSame.destroy()
    }

    // 2. Non-contiguous [Item 1, Item 3] before Item 2
    const edNonContig = createTestEditor(`
      <div data-type="box-block" data-block-id="b1">
        <ul>
          <li><p>Item 1</p></li>
          <li><p>Item 2</p></li>
          <li><p>Item 3</p></li>
        </ul>
      </div>
    `)
    try {
      const items: number[] = []
      edNonContig.state.doc.descendants((n, p) => {
        if (n.type.name === 'listItem') items.push(p)
        return true
      })
      const payload = buildMultiCrossEditorDragPayload({
        sourceEditorId: 'ed_src',
        sourceDocumentId: 'doc_1',
        editor: edNonContig,
        selectedPositions: [items[0], items[2]],
        excludedPositions: [],
      })
      const res = transferIntraEditorMultiDrop({
        editor: edNonContig,
        payload: payload!,
        isCopy: false,
        dropPos: items[1] + 2, // start of Item 2
      })
      expect(res.moved).toBe(true)
      const texts: string[] = []
      edNonContig.state.doc.child(0).child(0).forEach((c) => texts.push(c.textContent))
      expect(texts).toEqual(['Item 1', 'Item 3', 'Item 2'])
    } finally {
      edNonContig.destroy()
    }

    // 3. Drag [Item 1, Item 2] out of orderedList into another box (preserves orderedList)
    const edOut = createTestEditor(`
      <div data-type="box-block" data-block-id="b1">
        <ol>
          <li><p>One</p></li>
          <li><p>Two</p></li>
          <li><p>Three</p></li>
        </ol>
      </div>
      <div data-type="box-block" data-block-id="b2">
        <p>Target</p>
      </div>
    `)
    try {
      const items: number[] = []
      edOut.state.doc.descendants((n, p) => {
        if (n.type.name === 'listItem') items.push(p)
        return true
      })
      const b2Pos = findBoxPosById(edOut, 'b2')
      const b2End = b2Pos + edOut.state.doc.nodeAt(b2Pos)!.nodeSize - 1
      const payload = buildMultiCrossEditorDragPayload({
        sourceEditorId: 'ed_src',
        sourceDocumentId: 'doc_1',
        editor: edOut,
        selectedPositions: [items[0], items[1]],
        excludedPositions: [],
      })
      const res = transferIntraEditorMultiDrop({
        editor: edOut,
        payload: payload!,
        isCopy: false,
        dropPos: b2End - 1,
      })
      expect(res.moved).toBe(true)
      expect(edOut.state.doc.child(0).child(0).type.name).toBe('orderedList')
      expect(edOut.state.doc.child(0).child(0).textContent).toBe('Three')
      expect(edOut.state.doc.child(1).child(1).type.name).toBe('orderedList')
      expect(edOut.state.doc.child(1).child(1).textContent).toBe('OneTwo')
    } finally {
      edOut.destroy()
    }

    // 4. Drag ALL items out of bulletList into another box (prunes empty bulletList)
    const edAll = createTestEditor(`
      <div data-type="box-block" data-block-id="b1">
        <ul>
          <li><p>A</p></li>
          <li><p>B</p></li>
        </ul>
      </div>
      <div data-type="box-block" data-block-id="b2">
        <p>Target</p>
      </div>
    `)
    try {
      const items: number[] = []
      edAll.state.doc.descendants((n, p) => {
        if (n.type.name === 'listItem') items.push(p)
        return true
      })
      const b2Pos = findBoxPosById(edAll, 'b2')
      const payload = buildMultiCrossEditorDragPayload({
        sourceEditorId: 'ed_src',
        sourceDocumentId: 'doc_1',
        editor: edAll,
        selectedPositions: items,
        excludedPositions: [],
      })
      const res = transferIntraEditorMultiDrop({
        editor: edAll,
        payload: payload!,
        isCopy: false,
        dropPos: b2Pos + 2,
      })
      expect(res.moved).toBe(true)
      expect(edAll.state.doc.child(0).child(0).type.name).toBe('paragraph')
      expect(edAll.state.doc.child(0).child(0).textContent).toBe('')
      expect(edAll.state.doc.child(1).child(0).type.name).toBe('bulletList')
      expect(edAll.state.doc.child(1).child(0).textContent).toBe('AB')
    } finally {
      edAll.destroy()
    }

    // 5. Drag listItems from bulletList into taskList (coerces to taskItems)
    const edCrossList = createTestEditor(`
      <div data-type="box-block" data-block-id="b1">
        <ul><li><p>Bullet A</p></li><li><p>Bullet B</p></li></ul>
        <ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>Task 1</p></li></ul>
      </div>
    `)
    try {
      const bulletItems: number[] = []
      let taskItemPos = -1
      edCrossList.state.doc.descendants((n, p) => {
        if (n.type.name === 'listItem') bulletItems.push(p)
        if (n.type.name === 'taskItem') taskItemPos = p
        return true
      })
      const payload = buildMultiCrossEditorDragPayload({
        sourceEditorId: 'ed_src',
        sourceDocumentId: 'doc_1',
        editor: edCrossList,
        selectedPositions: bulletItems,
        excludedPositions: [],
      })
      const res = transferIntraEditorMultiDrop({
        editor: edCrossList,
        payload: payload!,
        isCopy: false,
        dropPos: taskItemPos + 2,
      })
      expect(res.moved).toBe(true)
      expect(edCrossList.state.doc.child(0).childCount).toBe(1)
      const taskList = edCrossList.state.doc.child(0).child(0)
      expect(taskList.type.name).toBe('taskList')
      expect(taskList.childCount).toBe(3)
      const texts: string[] = []
      taskList.forEach((c) => texts.push(c.textContent))
      expect(texts).toEqual(['Bullet A', 'Bullet B', 'Task 1'])
    } finally {
      edCrossList.destroy()
    }

    // 6. Drag mixed [Paragraph, listItem] into another box
    const edMixed = createTestEditor(`
      <div data-type="box-block" data-block-id="b1">
        <p>Lead</p>
        <ul><li><p>First</p></li><li><p>Second</p></li></ul>
      </div>
      <div data-type="box-block" data-block-id="b2"><p>Dest</p></div>
    `)
    try {
      const leadPos = findBoxPosById(edMixed, 'b1') + 1
      let firstLiPos = -1
      edMixed.state.doc.descendants((n, p) => {
        if (n.type.name === 'listItem' && firstLiPos === -1) firstLiPos = p
        return true
      })
      const b2Pos = findBoxPosById(edMixed, 'b2')
      const b2End = b2Pos + edMixed.state.doc.nodeAt(b2Pos)!.nodeSize - 2
      const payload = buildMultiCrossEditorDragPayload({
        sourceEditorId: 'ed_src',
        sourceDocumentId: 'doc_1',
        editor: edMixed,
        selectedPositions: [leadPos, firstLiPos],
        excludedPositions: [],
      })
      const res = transferIntraEditorMultiDrop({
        editor: edMixed,
        payload: payload!,
        isCopy: false,
        dropPos: b2End,
      })
      expect(res.moved).toBe(true)
      expect(edMixed.state.doc.child(0).child(0).type.name).toBe('bulletList')
      expect(edMixed.state.doc.child(0).child(0).textContent).toBe('Second')
      expect(edMixed.state.doc.child(1).child(1).type.name).toBe('paragraph')
      expect(edMixed.state.doc.child(1).child(1).textContent).toBe('Lead')
      expect(edMixed.state.doc.child(1).child(2).type.name).toBe('bulletList')
      expect(edMixed.state.doc.child(1).child(2).textContent).toBe('First')
    } finally {
      edMixed.destroy()
    }

    // 7. Cross-document move into list AND outside list + linked undo
    const src = createTestEditor(`
      <div data-type="box-block" data-block-id="b_s">
        <ol><li><p>Src 1</p></li><li><p>Src 2</p></li></ol>
      </div>
    `)
    const dst = createTestEditor(`
      <div data-type="box-block" data-block-id="b_d">
        <p>Plain</p>
        <ul><li><p>Dst 1</p></li></ul>
      </div>
    `)
    try {
      registerEditor('ed_src', { editor: src, documentId: 'doc_s', getBlockValuesMap: () => ({}) })
      registerEditor('ed_dst', { editor: dst, documentId: 'doc_d', getBlockValuesMap: () => ({}) })
      const srcItems: number[] = []
      src.state.doc.descendants((n, p) => {
        if (n.type.name === 'listItem') srcItems.push(p)
        return true
      })
      let dstLiPos = -1
      dst.state.doc.descendants((n, p) => {
        if (n.type.name === 'listItem') dstLiPos = p
        return true
      })
      const payload = buildMultiCrossEditorDragPayload({
        sourceEditorId: 'ed_src',
        sourceDocumentId: 'doc_s',
        editor: src,
        selectedPositions: srcItems,
        excludedPositions: [],
      })
      const res = transferCrossEditorDrop({
        sourceEditor: src,
        targetEditor: dst,
        targetEditorId: 'ed_dst',
        payload: payload!,
        isCopy: false,
        dropPos: dstLiPos + 2,
      })
      expect(res.inserted).toBe(true)
      expect(res.removedSource).toBe(true)
      expect(src.state.doc.child(0).child(0).type.name).toBe('paragraph')
      expect(dst.state.doc.child(0).child(1).type.name).toBe('bulletList')
      expect(dst.state.doc.child(0).child(1).childCount).toBe(3)

      // Linked undo restores both
      expect(tryLinkedUndo('ed_dst')).toBe(true)
      expect(src.state.doc.child(0).child(0).type.name).toBe('orderedList')
      expect(dst.state.doc.child(0).child(1).childCount).toBe(1)

      // Copy outside list preserves orderedList
      const resCopy = transferCrossEditorDrop({
        sourceEditor: src,
        targetEditor: dst,
        targetEditorId: 'ed_dst',
        payload: payload!,
        isCopy: true,
        dropPos: 2, // Plain paragraph
      })
      expect(resCopy.inserted).toBe(true)
      expect(resCopy.removedSource).toBe(false)
      expect(dst.state.doc.child(0).child(0).type.name).toBe('orderedList')
      expect(dst.state.doc.child(0).child(0).textContent).toBe('Src 1Src 2')
    } finally {
      src.destroy()
      dst.destroy()
    }
  })

  it('pastes multi-selected listItems inside a list or wrapped outside a list via clipboard helpers', () => {
    const src = createTestEditor(`
      <div data-type="box-block" data-block-id="b1">
        <ol><li><p>Alpha</p></li><li><p>Beta</p></li></ol>
      </div>
    `)
    const dst = createTestEditor(`
      <div data-type="box-block" data-block-id="b2">
        <p>Start</p>
        <ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>Todo</p></li></ul>
      </div>
    `)
    try {
      const items: Array<{ nodeJSON: Record<string, any>; kind: 'block'; sourceListType: 'orderedList' }> = []
      src.state.doc.descendants((n) => {
        if (n.type.name === 'listItem') {
          items.push({ nodeJSON: n.toJSON(), kind: 'block', sourceListType: 'orderedList' })
        }
        return true
      })
      const { html } = buildMultiNodeClipboardData(src, items)
      const parsed = parseClipboardPayloadFromHtml(html)!
      expect(parsed.sourceListTypes).toEqual(['orderedList', 'orderedList'])

      const nodes = parsed.nodesJSON!.map((raw) => dst.state.schema.nodeFromJSON(raw))

      // Paste outside list -> wraps in orderedList
      dst.commands.setTextSelection(2)
      expect(insertPastedNodes(dst.view, nodes, { sourceListTypes: parsed.sourceListTypes })).toBe(true)
      expect(dst.state.doc.child(0).child(1).type.name).toBe('orderedList')
      expect(dst.state.doc.child(0).child(1).textContent).toBe('AlphaBeta')

      // Paste inside taskList -> merges as taskItems
      let taskTextPos = -1
      dst.state.doc.descendants((n, p) => {
        if (n.type.name === 'taskItem') taskTextPos = p + 2
        return true
      })
      dst.commands.setTextSelection(taskTextPos)
      expect(insertPastedNodes(dst.view, nodes, { sourceListTypes: parsed.sourceListTypes })).toBe(true)
      const taskList = dst.state.doc.child(0).child(2)
      expect(taskList.type.name).toBe('taskList')
      expect(taskList.childCount).toBe(3)
    } finally {
      src.destroy()
      dst.destroy()
    }
  })
})
