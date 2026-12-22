import type { Editor } from '@tiptap/core'
import { Fragment, type Node as ProseMirrorNode } from '@tiptap/pm/model'
import { TextSelection } from '@tiptap/pm/state'
import type { DocumentSortMode } from '../../types/domain'
import { getEffectiveBoxTimestamp } from '../../utils/box-timestamp'

export function snapshotTopLevelBoxOrder(doc: ProseMirrorNode): string[] {
  const ids: string[] = []
  for (let i = 0; i < doc.childCount; i++) {
    const child = doc.child(i)
    if (child.type.name === 'boxBlock') {
      const id = typeof child.attrs.blockId === 'string' ? child.attrs.blockId : ''
      if (id) ids.push(id)
    }
  }
  return ids
}

export function computeSortedTopLevelBoxes(
  boxes: ProseMirrorNode[],
  mode: DocumentSortMode,
  manualOrder?: string[]
): ProseMirrorNode[] {
  if (mode === 'date_asc') {
    return boxes
      .map((node, index) => ({ node, index, ts: getEffectiveBoxTimestamp(node.attrs) ?? 0 }))
      .sort((a, b) => (a.ts !== b.ts ? a.ts - b.ts : a.index - b.index))
      .map((item) => item.node)
  }
  if (mode === 'date_desc') {
    return boxes
      .map((node, index) => ({ node, index, ts: getEffectiveBoxTimestamp(node.attrs) ?? 0 }))
      .sort((a, b) => (a.ts !== b.ts ? b.ts - a.ts : a.index - b.index))
      .map((item) => item.node)
  }
  if (!manualOrder || manualOrder.length === 0) {
    return [...boxes]
  }
  const rankMap = new Map<string, number>()
  manualOrder.forEach((id, idx) => rankMap.set(id, idx))
  return boxes
    .map((node, index) => {
      const id = typeof node.attrs.blockId === 'string' ? node.attrs.blockId : ''
      const rank = rankMap.has(id) ? rankMap.get(id)! : Number.MAX_SAFE_INTEGER
      return { node, index, rank }
    })
    .sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : a.index - b.index))
    .map((item) => item.node)
}

export function sortTopLevelBoxesInEditor(
  editor: Editor,
  mode: DocumentSortMode,
  manualOrder?: string[],
  _options?: { generateDividers?: boolean }
): boolean {
  if (editor.isDestroyed) return false
  const { state } = editor
  const boxes: ProseMirrorNode[] = []
  let hasDividers = false

  for (let i = 0; i < state.doc.childCount; i++) {
    const child = state.doc.child(i)
    if (child.type.name === 'boxBlock') {
      boxes.push(child)
    } else if (child.type.name === 'dateDivider') {
      hasDividers = true
    }
  }

  if (boxes.length === 0) return false
  const sorted = computeSortedTopLevelBoxes(boxes, mode, manualOrder)

  const orderChanged =
    boxes.length !== sorted.length || boxes.some((b, i) => b !== sorted[i])
  const stripDividersInDesc = mode === 'date_desc' && hasDividers

  if (orderChanged || stripDividersInDesc) {
    const tr = state.tr
    tr.replaceWith(0, state.doc.content.size, Fragment.from(sorted))
    tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(1, tr.doc.content.size)), 1))
    tr.setMeta('skipAutoDateDivider', true)
    tr.setMeta('blockExplicitlyRemoved', true)
    tr.setMeta('isDateSortReorder', true)
    editor.view.dispatch(tr)
  }

  if (mode === 'date_asc' || mode === 'manual') {
    if (orderChanged || !hasDividers) {
      editor.commands.generateMissingDateDividers()
    }
    editor.commands.reconcileDateDividers()
  }

  return orderChanged || stripDividersInDesc
}
