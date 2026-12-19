import type { Editor } from '@tiptap/core'
import { GapCursor } from '@tiptap/pm/gapcursor'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { TextSelection } from '@tiptap/pm/state'
import { closeHistory, redoDepth, undoDepth } from '@tiptap/pm/history'
import type { BlockTagValue } from '../types/domain'
import {
  collectBoxTagValues,
  insertPastedNode,
  prepareBoxJsonForPaste,
  removeNodeAtPos,
  type CopiedTagValue,
} from './box-clipboard'

export const CROSS_EDITOR_DRAG_MIME = 'application/x-tagged-note-drag'

export interface CrossEditorDragPayload {
  version: 1
  sourceEditorId: string
  sourceDocumentId: string
  kind: 'boxBlock' | 'block'
  sourcePos: number
  sourceBlockId?: string
  nodeJSON: Record<string, any>
  tagValuesByBlockId?: Record<string, CopiedTagValue[]>
}

export interface RegisteredEditorEntry {
  editor: Editor
  documentId: string
  getBlockValuesMap: () => Record<string, BlockTagValue[]>
}

const CROSS_EDITOR_TRANSFER_MAX = 50

export interface CrossEditorTransferRecord {
  id: string
  sourceEditorId: string
  targetEditorId: string
  sourceUndoDepth: number
  targetUndoDepth: number
  sourceRedoDepth?: number
  targetRedoDepth?: number
  status: 'applied' | 'undone'
}

const editorRegistry = new Map<string, RegisteredEditorEntry>()
const transferHistory: CrossEditorTransferRecord[] = []
let activeCrossEditorDrag: CrossEditorDragPayload | null = null

export function clearCrossEditorTransfersForTest(): void {
  transferHistory.length = 0
}

export function tryLinkedUndo(editorId: string): boolean {
  for (let i = transferHistory.length - 1; i >= 0; i--) {
    const rec = transferHistory[i]
    if (rec.status !== 'applied') continue
    if (rec.sourceEditorId !== editorId && rec.targetEditorId !== editorId) continue

    const sourceEntry = editorRegistry.get(rec.sourceEditorId)
    const targetEntry = editorRegistry.get(rec.targetEditorId)
    if (
      !sourceEntry ||
      !targetEntry ||
      sourceEntry.editor.isDestroyed ||
      targetEntry.editor.isDestroyed
    ) {
      return false
    }

    if (
      undoDepth(sourceEntry.editor.state) !== rec.sourceUndoDepth ||
      undoDepth(targetEntry.editor.state) !== rec.targetUndoDepth
    ) {
      return false
    }

    const undoneTarget = targetEntry.editor.commands.undo()
    const undoneSource = sourceEntry.editor.commands.undo()
    if (undoneTarget && undoneSource) {
      rec.status = 'undone'
      rec.sourceRedoDepth = redoDepth(sourceEntry.editor.state)
      rec.targetRedoDepth = redoDepth(targetEntry.editor.state)
      return true
    }
    return false
  }
  return false
}

export function tryLinkedRedo(editorId: string): boolean {
  for (let i = transferHistory.length - 1; i >= 0; i--) {
    const rec = transferHistory[i]
    if (rec.status !== 'undone') continue
    if (rec.sourceEditorId !== editorId && rec.targetEditorId !== editorId) continue

    const sourceEntry = editorRegistry.get(rec.sourceEditorId)
    const targetEntry = editorRegistry.get(rec.targetEditorId)
    if (
      !sourceEntry ||
      !targetEntry ||
      sourceEntry.editor.isDestroyed ||
      targetEntry.editor.isDestroyed
    ) {
      return false
    }

    if (
      redoDepth(sourceEntry.editor.state) !== rec.sourceRedoDepth ||
      redoDepth(targetEntry.editor.state) !== rec.targetRedoDepth
    ) {
      return false
    }

    const redoneSource = sourceEntry.editor.commands.redo()
    const redoneTarget = targetEntry.editor.commands.redo()
    if (redoneSource && redoneTarget) {
      rec.status = 'applied'
      rec.sourceUndoDepth = undoDepth(sourceEntry.editor.state)
      rec.targetUndoDepth = undoDepth(targetEntry.editor.state)
      return true
    }
    return false
  }
  return false
}

export function registerEditor(editorId: string, entry: RegisteredEditorEntry): void {
  editorRegistry.set(editorId, entry)
}

export function unregisterEditor(editorId: string): void {
  editorRegistry.delete(editorId)
}

export function getRegisteredEditor(editorId: string): RegisteredEditorEntry | undefined {
  return editorRegistry.get(editorId)
}

export function setActiveCrossEditorDrag(payload: CrossEditorDragPayload | null): void {
  activeCrossEditorDrag = payload
}

export function getActiveCrossEditorDrag(): CrossEditorDragPayload | null {
  return activeCrossEditorDrag
}

export function clearActiveCrossEditorDrag(): void {
  activeCrossEditorDrag = null
}

export function buildCrossEditorDragPayload(params: {
  sourceEditorId: string
  sourceDocumentId: string
  sourcePos: number
  node: ProseMirrorNode
  blockValuesMap?: Record<string, BlockTagValue[]>
}): CrossEditorDragPayload {
  const kind: 'boxBlock' | 'block' = params.node.type.name === 'boxBlock' ? 'boxBlock' : 'block'
  const payload: CrossEditorDragPayload = {
    version: 1,
    sourceEditorId: params.sourceEditorId,
    sourceDocumentId: params.sourceDocumentId,
    kind,
    sourcePos: params.sourcePos,
    nodeJSON: params.node.toJSON() as Record<string, any>,
  }

  if (kind === 'boxBlock') {
    const blockId = typeof params.node.attrs.blockId === 'string' ? params.node.attrs.blockId : ''
    if (blockId) payload.sourceBlockId = blockId
    if (params.blockValuesMap) {
      const tagValues = collectBoxTagValues(params.node, params.blockValuesMap)
      if (Object.keys(tagValues).length > 0) {
        payload.tagValuesByBlockId = tagValues
      }
    }
  }

  return payload
}

export function parseCrossEditorDragPayload(raw: string): CrossEditorDragPayload | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      parsed.version !== 1 ||
      typeof parsed.sourceEditorId !== 'string' ||
      typeof parsed.sourceDocumentId !== 'string' ||
      (parsed.kind !== 'boxBlock' && parsed.kind !== 'block') ||
      typeof parsed.sourcePos !== 'number' ||
      !parsed.nodeJSON ||
      typeof parsed.nodeJSON !== 'object' ||
      typeof parsed.nodeJSON.type !== 'string'
    ) {
      return null
    }
    return parsed as CrossEditorDragPayload
  } catch {
    return null
  }
}

export interface TransferCrossEditorDropOptions {
  sourceEditor: Editor | null
  targetEditor: Editor
  targetEditorId?: string
  payload: CrossEditorDragPayload
  isCopy: boolean
  boxPlacement?: { targetPos: number; placement: 'before' | 'after' } | null
  dropPos?: number | null
  now?: number
}

export interface TransferCrossEditorDropResult {
  inserted: boolean
  removedSource: boolean
  newTagValues: BlockTagValue[]
}

/**
 * Transfers a dragged `boxBlock` or inner `block` from one editor instance to another.
 * - Default (`isCopy: false`): moves node (preserves timestamps on boxBlock, removes source via `removeNodeAtPos`).
 * - Copy (`isCopy: true`): clones node with fresh blockId and timestamps, leaving source untouched.
 */
export function transferCrossEditorDrop(
  options: TransferCrossEditorDropOptions
): TransferCrossEditorDropResult {
  const { sourceEditor, targetEditor, payload, isCopy, boxPlacement, dropPos, now = Date.now() } =
    options

  let nodeJSON = payload.nodeJSON
  let newTagValues: BlockTagValue[] = []

  if (payload.kind === 'boxBlock') {
    const prepared = prepareBoxJsonForPaste(payload.nodeJSON, payload.tagValuesByBlockId, now, {
      preserveBlockIds: false,
      preserveTimestamps: !isCopy,
    })
    nodeJSON = prepared.nodeJSON
    newTagValues = prepared.newTagValues
  }

  let nodeToInsert: ProseMirrorNode
  try {
    nodeToInsert = targetEditor.state.schema.nodeFromJSON(nodeJSON)
  } catch {
    return { inserted: false, removedSource: false, newTagValues: [] }
  }

  let inserted = false
  if (payload.kind === 'boxBlock' && boxPlacement) {
    const { state } = targetEditor
    const targetNode = state.doc.nodeAt(boxPlacement.targetPos)
    if (targetNode && targetNode.type.name === 'boxBlock') {
      targetEditor.view.dispatch(closeHistory(state.tr))
      const liveState = targetEditor.state
      const insertPos =
        boxPlacement.placement === 'before'
          ? boxPlacement.targetPos
          : boxPlacement.targetPos + targetNode.nodeSize
      const tr = closeHistory(liveState.tr)
      tr.insert(insertPos, nodeToInsert)
      tr.setSelection(
        TextSelection.near(tr.doc.resolve(Math.min(insertPos + 2, tr.doc.content.size)), 1)
      )
      targetEditor.view.dispatch(tr.scrollIntoView())
      inserted = true
    }
  }

  if (!inserted && typeof dropPos === 'number' && dropPos >= 0) {
    const { state } = targetEditor
    const clampedPos = Math.min(dropPos, state.doc.content.size)
    const $pos = state.doc.resolve(clampedPos)
    if (payload.kind === 'boxBlock') {
      targetEditor.view.dispatch(closeHistory(state.tr))
      const tr = closeHistory(targetEditor.state.tr)
      let boxDepth: number | null = null
      for (let d = $pos.depth; d >= 1; d--) {
        if ($pos.node(d).type.name === 'boxBlock') {
          boxDepth = d
          break
        }
      }
      const insertPos = boxDepth !== null ? $pos.after(boxDepth) : targetEditor.state.doc.content.size
      tr.insert(insertPos, nodeToInsert)
      tr.setSelection(
        TextSelection.near(tr.doc.resolve(Math.min(insertPos + 2, tr.doc.content.size)), 1)
      )
      targetEditor.view.dispatch(tr.scrollIntoView())
      inserted = true
    } else {
      const selTr = state.tr
      try {
        selTr.setSelection(TextSelection.near($pos, 1))
      } catch {
        try {
          selTr.setSelection(new GapCursor($pos))
        } catch {
          // Leave selection as-is
        }
      }
      targetEditor.view.dispatch(selTr)
      inserted = insertPastedNode(targetEditor.view, nodeToInsert, { isolateHistory: true })
    }
  }

  if (!inserted) {
    inserted = insertPastedNode(targetEditor.view, nodeToInsert, { isolateHistory: true })
  }

  if (!inserted) {
    return { inserted: false, removedSource: false, newTagValues: [] }
  }

  let removedSource = false
  if (!isCopy && sourceEditor && !sourceEditor.isDestroyed) {
    let resolvedPos = payload.sourcePos
    const liveNode =
      resolvedPos >= 0 && resolvedPos < sourceEditor.state.doc.content.size
        ? sourceEditor.state.doc.nodeAt(resolvedPos)
        : null
    if (
      payload.sourceBlockId &&
      (!liveNode ||
        liveNode.type.name !== 'boxBlock' ||
        liveNode.attrs.blockId !== payload.sourceBlockId)
    ) {
      resolvedPos = -1
      sourceEditor.state.doc.descendants((candidate, candidatePos) => {
        if (
          candidate.type.name === 'boxBlock' &&
          candidate.attrs.blockId === payload.sourceBlockId
        ) {
          resolvedPos = candidatePos
          return false
        }
        return true
      })
    }
    if (resolvedPos >= 0) {
      removedSource = removeNodeAtPos(sourceEditor, resolvedPos, payload.kind)
    }
  }

  if (!isCopy && inserted && removedSource && sourceEditor && options.targetEditorId) {
    transferHistory.push({
      id: `xfer_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      sourceEditorId: payload.sourceEditorId,
      targetEditorId: options.targetEditorId,
      sourceUndoDepth: undoDepth(sourceEditor.state),
      targetUndoDepth: undoDepth(targetEditor.state),
      status: 'applied',
    })
    if (transferHistory.length > CROSS_EDITOR_TRANSFER_MAX) {
      transferHistory.splice(0, transferHistory.length - CROSS_EDITOR_TRANSFER_MAX)
    }
  }

  return { inserted, removedSource, newTagValues }
}
