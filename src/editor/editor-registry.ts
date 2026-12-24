import type { Editor } from '@tiptap/core'
import { Fragment, Slice, type Node as ProseMirrorNode, type Schema } from '@tiptap/pm/model'
import { TextSelection, type Transaction } from '@tiptap/pm/state'
import { dropPoint, Step } from '@tiptap/pm/transform'
import { closeHistory, redoDepth, undoDepth } from '@tiptap/pm/history'
import type { BlockTagValue } from '../types/domain'
import {
  coerceListItemForContainer,
  defaultListContainerForItem,
  deleteNodeAndPruneEmptyLists,
  findDropListContext,
  findOutermostListDepthInBox,
  getParentListTypeName,
  isListContainerType,
  isListItemType,
  wrapListItemsForBlockContainer,
  type ListContainerTypeName,
} from './list-helpers'
import {
  collectBoxTagValues,
  insertPastedNodes,
  prepareBoxJsonForPaste,
  removeNodeAtPos,
  type CopiedTagValue,
} from './box-clipboard'
import {
  batchRemoveSelectedNodes,
  collectBoxTagValuesExcluding,
  collectExcludedBlockIds,
  collectLiftedExcludedSubBoxes,
  multiSelectPluginKey,
  normalizeMultiSelectState,
  stripExcludedSubBoxesFromJson,
} from './extensions/MultiSelect'
import {
  applySyncedBoxPatchToEditor,
  collectSyncGroupIdsFromJson,
  generateSyncGroupId,
  hasAncestorSyncGroup,
  type SyncedBoxBroadcastPatch,
} from './sync-box'
import {
  applyColumnSideDrop,
  normalizeColumnLayoutsInTransaction,
  type ColumnDropTarget,
} from './extensions/column-layout-ops'

export const CROSS_EDITOR_DRAG_MIME = 'application/x-tagged-note-drag'

export interface CrossEditorDragMultiItem {
  kind: 'boxBlock' | 'block'
  sourcePos: number
  sourceBlockId?: string
  sourceListType?: ListContainerTypeName
  nodeJSON: Record<string, any>
}

export interface CrossEditorDragPayload {
  version: 1
  sourceEditorId: string
  sourceDocumentId: string
  kind: 'boxBlock' | 'block'
  sourcePos: number
  sourceBlockId?: string
  sourceListType?: ListContainerTypeName
  nodeJSON: Record<string, any>
  multiItems?: CrossEditorDragMultiItem[]
  excludedBlockIds?: string[]
  tagValuesByBlockId?: Record<string, CopiedTagValue[]>
}

export interface RegisteredEditorEntry {
  editor: Editor
  documentId: string
  getBlockValuesMap: () => Record<string, BlockTagValue[]>
  onPeerTagValues?: (records: BlockTagValue[]) => void
  onPeerTagValueDeleted?: (info: {
    blockId: string
    tagId: string
    propertyId?: string
    instanceId?: string
  }) => void
  onSyncRefsInvalidated?: () => void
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

/**
 * Broadcasts ProseMirror Steps from a local transaction to all OTHER live editors
 * showing the exact same `documentId` (same-document dual-open peer sync).
 */
export function broadcastDocumentTransaction(
  sourceEditorId: string,
  documentId: string,
  tr: Transaction
): void {
  if (!tr.docChanged) return
  if (
    tr.getMeta('fromPeerSync') ||
    tr.getMeta('fromSyncGroup') ||
    tr.getMeta('isInitialDocLoad')
  ) {
    return
  }
  const stepsJson = tr.steps.map((s) => s.toJSON())
  if (stepsJson.length === 0) return

  for (const [id, entry] of editorRegistry.entries()) {
    if (id === sourceEditorId || entry.documentId !== documentId) continue
    const peer = entry.editor
    if (peer.isDestroyed) continue
    try {
      const peerTr = peer.state.tr
      for (const rawStep of stepsJson) {
        const step = Step.fromJSON(peer.state.schema, rawStep)
        peerTr.step(step)
      }
      peerTr.setMeta('fromPeerSync', true)
      peerTr.setMeta('addToHistory', false)
      peerTr.setMeta('skipAutoDateDivider', true)
      peerTr.setMeta('keepMultiSelect', true)
      peer.view.dispatch(peerTr)
    } catch {
      // Fallback: full doc replace if step positions diverged
      try {
        const fallbackDoc = peer.state.schema.nodeFromJSON(tr.doc.toJSON())
        const fallbackTr = peer.state.tr.replaceWith(
          0,
          peer.state.doc.content.size,
          fallbackDoc.content
        )
        fallbackTr.setMeta('fromPeerSync', true)
        fallbackTr.setMeta('addToHistory', false)
        fallbackTr.setMeta('skipAutoDateDivider', true)
        fallbackTr.setMeta('keepMultiSelect', true)
        peer.view.dispatch(fallbackTr)
      } catch {
        // Ignore transient unready peer states
      }
    }
  }
}

export function broadcastPeerTagValues(
  sourceEditorId: string,
  documentId: string,
  records: BlockTagValue[]
): void {
  if (records.length === 0) return
  for (const [id, entry] of editorRegistry.entries()) {
    if (id === sourceEditorId || entry.documentId !== documentId) continue
    if (!entry.editor.isDestroyed) {
      entry.onPeerTagValues?.(records)
    }
  }
}

export function broadcastPeerTagValueDeleted(
  sourceEditorId: string,
  documentId: string,
  info: { blockId: string; tagId: string; propertyId?: string; instanceId?: string }
): void {
  for (const [id, entry] of editorRegistry.entries()) {
    if (id === sourceEditorId || entry.documentId !== documentId) continue
    if (!entry.editor.isDestroyed) {
      entry.onPeerTagValueDeleted?.(info)
    }
  }
}

/**
 * Broadcasts live content & own-tag updates for a Synced Box (`syncGroupId`)
 * across ALL open editors (including another synced instance in the same editor).
 */
export function broadcastSyncedBoxUpdate(patch: SyncedBoxBroadcastPatch): void {
  if (!patch.syncGroupId) return
  for (const entry of editorRegistry.values()) {
    if (entry.editor.isDestroyed) continue
    applySyncedBoxPatchToEditor(entry.editor, patch)
  }
}

export function broadcastSyncGroupTagValues(
  syncGroupId: string,
  sourceBlockId: string,
  records: BlockTagValue[]
): void {
  if (!syncGroupId || records.length === 0) return
  for (const entry of editorRegistry.values()) {
    if (entry.editor.isDestroyed || !entry.onPeerTagValues) continue
    const siblingBlockIds: string[] = []
    entry.editor.state.doc.descendants((node) => {
      if (node.type.name === 'boxBlock') {
        const sgId = typeof node.attrs.syncGroupId === 'string' ? node.attrs.syncGroupId : ''
        const bId = typeof node.attrs.blockId === 'string' ? node.attrs.blockId : ''
        if (sgId === syncGroupId && bId && bId !== sourceBlockId) {
          siblingBlockIds.push(bId)
        }
      }
      return true
    })
    if (siblingBlockIds.length === 0) continue
    const remapped: BlockTagValue[] = []
    for (const sibId of siblingBlockIds) {
      for (const r of records) {
        remapped.push({ ...r, block_id: sibId })
      }
    }
    entry.onPeerTagValues(remapped)
  }
}

export function broadcastSyncRefsInvalidated(): void {
  for (const entry of editorRegistry.values()) {
    if (!entry.editor.isDestroyed) {
      entry.onSyncRefsInvalidated?.()
    }
  }
}

export function setActiveCrossEditorDrag(payload: CrossEditorDragPayload | null): void {
  activeCrossEditorDrag = payload
}

export function getActiveCrossEditorDrag(): CrossEditorDragPayload | null {
  return activeCrossEditorDrag
}

export function setMultiDragGhostImage(
  dataTransfer: DataTransfer,
  count: number,
  excludedCount = 0
): void {
  if (typeof document === 'undefined' || typeof dataTransfer.setDragImage !== 'function') return
  const badge = document.createElement('div')
  badge.textContent =
    excludedCount > 0 ? `拖动 ${count} 项（排除 ${excludedCount} 子盒）` : `拖动 ${count} 项`
  Object.assign(badge.style, {
    position: 'fixed',
    top: '-1000px',
    left: '-1000px',
    padding: '6px 12px',
    borderRadius: '8px',
    background: 'hsl(221 83% 53%)',
    color: '#ffffff',
    fontSize: '12px',
    fontWeight: '600',
    boxShadow: '0 6px 20px rgba(0, 0, 0, 0.25)',
    pointerEvents: 'none',
    zIndex: '99999',
    whiteSpace: 'nowrap',
  })
  document.body.appendChild(badge)
  try {
    dataTransfer.setDragImage(badge, 12, 12)
  } catch {
    // Ignore headless environments
  }
  const remove = () => {
    badge.remove()
  }
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    window.requestAnimationFrame(remove)
  } else {
    setTimeout(remove, 0)
  }
}

export function clearActiveCrossEditorDrag(): void {
  activeCrossEditorDrag = null
}

function clearEditorDragArtifacts(ed: Editor): void {
  if (ed.isDestroyed || !ed.view) return
  ;(ed.view as unknown as { dragging?: unknown }).dragging = null
  const dom = ed.view.dom
  if (dom) {
    dom.querySelectorAll('[data-drop-position]').forEach((el) => {
      el.removeAttribute('data-drop-position')
    })
    if (typeof Event === 'function') {
      try {
        dom.dispatchEvent(new Event('dragleave'))
      } catch {
        // Ignore headless DOM dispatch failures
      }
    }
    const offsetParent = dom.offsetParent as HTMLElement | null
    if (offsetParent) {
      offsetParent
        .querySelectorAll('.prosemirror-dropcursor-block, .prosemirror-dropcursor-inline')
        .forEach((el) => el.remove())
    }
  }
}

/**
 * Aggressively clears leftover ProseMirror dropcursor lines, dragging state,
 * `[data-drop-position]` bars, and drag-handle previews across all open editors
 * after a cross-editor or same-document cross-pane drop.
 */
export function cleanupAfterCrossEditorDrop(
  sourceEditor?: Editor | null,
  targetEditor?: Editor | null
): void {
  const editors = new Set<Editor>()
  for (const entry of editorRegistry.values()) {
    if (!entry.editor.isDestroyed) editors.add(entry.editor)
  }
  if (sourceEditor && !sourceEditor.isDestroyed) editors.add(sourceEditor)
  if (targetEditor && !targetEditor.isDestroyed) editors.add(targetEditor)

  for (const ed of editors) {
    clearEditorDragArtifacts(ed)
  }

  if (sourceEditor && !sourceEditor.isDestroyed) {
    try {
      sourceEditor.view.dispatch(
        sourceEditor.state.tr.setMeta('hideDragHandle', true).setMeta('addToHistory', false)
      )
    } catch {
      // Ignore transient states
    }
  }

  if (typeof document !== 'undefined' && typeof Event === 'function') {
    try {
      document.dispatchEvent(new Event('dragend', { bubbles: true }))
    } catch {
      // Ignore headless DOM dispatch failures
    }
  }

  if (typeof setTimeout === 'function') {
    setTimeout(() => {
      for (const ed of editors) {
        if (!ed.isDestroyed) {
          clearEditorDragArtifacts(ed)
        }
      }
    }, 30)
  }
}

/**
 * Uses ProseMirror `dropPoint` to find the exact block boundary where dragged
 * inner block nodes should be inserted (matching the rendered dropcursor).
 */
export function resolveBlockDropPos(
  doc: ProseMirrorNode,
  dropPos: number,
  nodesToInsert: ProseMirrorNode[]
): number {
  const clampedPos = Math.min(Math.max(0, dropPos), doc.content.size)
  if (nodesToInsert.length > 0) {
    try {
      const slice = new Slice(Fragment.from(nodesToInsert), 0, 0)
      const dp = dropPoint(doc, clampedPos, slice)
      if (typeof dp === 'number' && dp >= 0 && dp <= doc.content.size) {
        return dp
      }
    } catch {
      // Fall through to manual snapping
    }
  }
  const $pos = doc.resolve(clampedPos)
  let containerDepth: number | null = null
  for (let d = $pos.depth; d >= 1; d--) {
    const name = $pos.node(d).type.name
    if (name === 'column' || name === 'boxBlock') {
      containerDepth = d
      break
    }
  }
  if (containerDepth !== null && $pos.depth >= containerDepth + 1) {
    const blockNode = $pos.node(containerDepth + 1)
    const offsetInBlock = Math.max(0, clampedPos - $pos.start(containerDepth + 1))
    return offsetInBlock <= blockNode.content.size / 2
      ? $pos.before(containerDepth + 1)
      : $pos.after(containerDepth + 1)
  }
  return clampedPos
}

function resolveBlockDropPosForItems(
  doc: ProseMirrorNode,
  dropPos: number,
  items: Array<{ node: ProseMirrorNode; sourceListType?: ListContainerTypeName | null }>,
  schema: Schema
): number {
  const clampedPos = Math.min(Math.max(0, dropPos), doc.content.size)
  const allListItems = items.length > 0 && items.every((i) => isListItemType(i.node.type.name))
  const hasListItems = items.some((i) => isListItemType(i.node.type.name))

  if (!hasListItems) {
    return resolveBlockDropPos(
      doc,
      clampedPos,
      items.map((i) => i.node)
    )
  }

  if (allListItems) {
    const ctx = findDropListContext(doc, clampedPos)
    if (ctx !== null) {
      if (ctx.directInList) {
        return clampedPos
      }
      const coerced = items.map((i) =>
        coerceListItemForContainer(i.node, ctx.listContainerType, schema)
      )
      try {
        const slice = new Slice(Fragment.from(coerced), 0, 0)
        const dp = dropPoint(doc, clampedPos, slice)
        if (
          typeof dp === 'number' &&
          dp >= 0 &&
          dp <= doc.content.size &&
          isListContainerType(doc.resolve(dp).parent.type.name)
        ) {
          return dp
        }
      } catch {
        // Fall through to midpoint snap
      }
      const $pos = doc.resolve(clampedPos)
      const firstChild = ctx.itemNode.firstChild
      const mid = $pos.start(ctx.itemDepth) + (firstChild ? firstChild.nodeSize / 2 : 0)
      return clampedPos <= mid ? $pos.before(ctx.itemDepth) : $pos.after(ctx.itemDepth)
    }

    const wrapped = wrapListItemsForBlockContainer(items, schema)
    return resolveBlockDropPos(doc, clampedPos, wrapped)
  }

  // Mixed list items and regular blocks
  const wrapped = wrapListItemsForBlockContainer(items, schema)
  const outerListDepth = findOutermostListDepthInBox(doc, clampedPos)
  if (outerListDepth !== null) {
    const $pos = doc.resolve(clampedPos)
    const listNode = $pos.node(outerListDepth)
    const mid = $pos.start(outerListDepth) + listNode.content.size / 2
    return clampedPos <= mid ? $pos.before(outerListDepth) : $pos.after(outerListDepth)
  }
  return resolveBlockDropPos(doc, clampedPos, wrapped)
}

function insertBlockItemsAtPos(
  tr: Transaction,
  mappedInsertPos: number,
  preparedItems: Array<{ node: ProseMirrorNode; sourceListType?: ListContainerTypeName | null }>,
  schema: Schema
): number {
  const allListItems =
    preparedItems.length > 0 && preparedItems.every((i) => isListItemType(i.node.type.name))
  const hasListItems = preparedItems.some((i) => isListItemType(i.node.type.name))

  const clampedPos = Math.min(Math.max(0, mappedInsertPos), tr.doc.content.size)
  let $mapped = tr.doc.resolve(clampedPos)

  if (allListItems && isListContainerType($mapped.parent.type.name)) {
    const coerced = preparedItems.map((i) =>
      coerceListItemForContainer(i.node, $mapped.parent.type.name as ListContainerTypeName, schema)
    )
    tr.insert($mapped.pos, Fragment.from(coerced))
    return $mapped.pos
  }

  const blockNodes = hasListItems
    ? wrapListItemsForBlockContainer(preparedItems, schema)
    : preparedItems.map((i) => i.node)

  if (isListContainerType($mapped.parent.type.name)) {
    const outerListDepth = findOutermostListDepthInBox(tr.doc, $mapped.pos)
    if (outerListDepth !== null) {
      const safePos = Math.min($mapped.after(outerListDepth), tr.doc.content.size)
      $mapped = tr.doc.resolve(safePos)
    }
  }

  const boxType = schema.nodes.boxBlock
  if ($mapped.depth === 0 && boxType) {
    const wrapped = blockNodes.map((n) =>
      n.type.name !== 'boxBlock' ? boxType.create({ width: 100, collapsed: false }, n) : n
    )
    tr.insert($mapped.pos, Fragment.from(wrapped))
    return $mapped.pos
  }

  if (
    $mapped.parent.type.name === 'boxBlock' &&
    $mapped.parent.childCount === 1 &&
    $mapped.parent.firstChild?.type.name === 'paragraph' &&
    $mapped.parent.firstChild.content.size === 0
  ) {
    const start = $mapped.start()
    tr.replaceWith(start, $mapped.end(), Fragment.from(blockNodes))
    return start
  }

  tr.insert($mapped.pos, Fragment.from(blockNodes))
  return $mapped.pos
}

export function buildCrossEditorDragPayload(params: {
  sourceEditorId: string
  sourceDocumentId: string
  sourcePos: number
  node: ProseMirrorNode
  sourceListType?: ListContainerTypeName
  blockValuesMap?: Record<string, BlockTagValue[]>
}): CrossEditorDragPayload {
  const kind: 'boxBlock' | 'block' = params.node.type.name === 'boxBlock' ? 'boxBlock' : 'block'
  const payload: CrossEditorDragPayload = {
    version: 1,
    sourceEditorId: params.sourceEditorId,
    sourceDocumentId: params.sourceDocumentId,
    kind,
    sourcePos: params.sourcePos,
    ...(params.sourceListType ? { sourceListType: params.sourceListType } : {}),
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

export function buildMultiCrossEditorDragPayload(params: {
  sourceEditorId: string
  sourceDocumentId: string
  editor: Editor
  selectedPositions: number[]
  excludedPositions: number[]
  blockValuesMap?: Record<string, BlockTagValue[]>
}): CrossEditorDragPayload | null {
  const { doc } = params.editor.state
  const normalized = normalizeMultiSelectState(doc, {
    selectedPositions: params.selectedPositions,
    excludedPositions: params.excludedPositions,
    anchorPos: null,
  })
  if (normalized.selectedPositions.length === 0) return null

  const excludedBlockIds = collectExcludedBlockIds(doc, normalized.excludedPositions)
  const multiItems: CrossEditorDragMultiItem[] = []
  const mergedTagValues: Record<string, CopiedTagValue[]> = {}

  for (const pos of normalized.selectedPositions) {
    const node = doc.nodeAt(pos)
    if (!node) continue
    const kind: 'boxBlock' | 'block' = node.type.name === 'boxBlock' ? 'boxBlock' : 'block'
    const rawJson = node.toJSON() as Record<string, any>
    const nodeJSON =
      kind === 'boxBlock' && excludedBlockIds.size > 0
        ? stripExcludedSubBoxesFromJson(rawJson, excludedBlockIds)
        : rawJson
    const blockId =
      kind === 'boxBlock' && typeof node.attrs.blockId === 'string' ? node.attrs.blockId : undefined
    const sourceListType =
      kind === 'block' && isListItemType(node.type.name)
        ? (getParentListTypeName(doc, pos) ?? defaultListContainerForItem(node.type.name))
        : undefined

    multiItems.push({
      kind,
      sourcePos: pos,
      ...(blockId ? { sourceBlockId: blockId } : {}),
      ...(sourceListType ? { sourceListType } : {}),
      nodeJSON,
    })

    if (kind === 'boxBlock' && params.blockValuesMap) {
      Object.assign(
        mergedTagValues,
        collectBoxTagValuesExcluding(node, params.blockValuesMap, excludedBlockIds)
      )
    }
  }

  if (multiItems.length === 0) return null
  const hasBox = multiItems.some((item) => item.kind === 'boxBlock')
  const first = multiItems[0]

  const payload: CrossEditorDragPayload = {
    version: 1,
    sourceEditorId: params.sourceEditorId,
    sourceDocumentId: params.sourceDocumentId,
    kind: hasBox ? 'boxBlock' : 'block',
    sourcePos: first.sourcePos,
    ...(first.sourceBlockId ? { sourceBlockId: first.sourceBlockId } : {}),
    ...(first.sourceListType ? { sourceListType: first.sourceListType } : {}),
    nodeJSON: first.nodeJSON,
    multiItems,
    ...(excludedBlockIds.size > 0 ? { excludedBlockIds: Array.from(excludedBlockIds) } : {}),
  }

  if (Object.keys(mergedTagValues).length > 0) {
    payload.tagValuesByBlockId = mergedTagValues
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
    if (parsed.sourceListType !== undefined && !isListContainerType(parsed.sourceListType)) {
      delete parsed.sourceListType
    }
    if (parsed.multiItems !== undefined && !Array.isArray(parsed.multiItems)) {
      delete parsed.multiItems
    } else if (Array.isArray(parsed.multiItems)) {
      for (const item of parsed.multiItems) {
        if (item && typeof item === 'object' && item.sourceListType !== undefined && !isListContainerType(item.sourceListType)) {
          delete item.sourceListType
        }
      }
    }
    if (parsed.excludedBlockIds !== undefined && !Array.isArray(parsed.excludedBlockIds)) {
      delete parsed.excludedBlockIds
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
  mode?: 'move' | 'copy' | 'sync'
  boxPlacement?: { targetPos: number; placement: 'before' | 'after' } | null
  columnDropTarget?: ColumnDropTarget | null
  dropPos?: number | null
  now?: number
}

export interface TransferCrossEditorDropResult {
  inserted: boolean
  removedSource: boolean
  newTagValues: BlockTagValue[]
  blockedByCycle?: boolean
}

function findLiveBoxPosById(doc: ProseMirrorNode, blockId: string): number {
  let found = -1
  doc.descendants((candidate, candidatePos) => {
    if (candidate.type.name === 'boxBlock' && candidate.attrs.blockId === blockId) {
      found = candidatePos
      return false
    }
    return true
  })
  return found
}

function resolveBoxPositionsByIds(doc: ProseMirrorNode, blockIds: string[]): number[] {
  if (blockIds.length === 0) return []
  const targetIds = new Set(blockIds)
  const positions: number[] = []
  doc.descendants((node, pos) => {
    if (node.type.name === 'boxBlock') {
      const id = typeof node.attrs.blockId === 'string' ? node.attrs.blockId : ''
      if (id && targetIds.has(id)) {
        positions.push(pos)
      }
    }
    return true
  })
  return positions
}

/**
 * Transfers dragged single or multi-selected `boxBlock` / inner `block` items
 * from one editor instance to another. Supports `move`, `copy`, and `sync` modes,
 * excluded sub-boxes (lifted in source), and paired single-`Ctrl+Z` linked undo.
 */
export function transferCrossEditorDrop(
  options: TransferCrossEditorDropOptions
): TransferCrossEditorDropResult {
  const {
    sourceEditor,
    targetEditor,
    payload,
    boxPlacement,
    columnDropTarget,
    dropPos,
    now = Date.now(),
  } = options
  const effectiveMode: 'move' | 'copy' | 'sync' =
    options.mode ?? (options.isCopy ? 'copy' : 'move')
  const isCopy = effectiveMode !== 'move'

  const items: CrossEditorDragMultiItem[] =
    payload.multiItems && payload.multiItems.length > 0
      ? payload.multiItems
      : [
          {
            kind: payload.kind,
            sourcePos: payload.sourcePos,
            sourceBlockId: payload.sourceBlockId,
            ...(payload.sourceListType ? { sourceListType: payload.sourceListType } : {}),
            nodeJSON: payload.nodeJSON,
          },
        ]

  const nodesToInsert: ProseMirrorNode[] = []
  const preparedItems: Array<{ node: ProseMirrorNode; sourceListType?: ListContainerTypeName | null }> = []
  const newTagValues: BlockTagValue[] = []

  // Resolve syncGroupIds for 'sync' mode BEFORE cycle-checking or mutating sourceEditor
  const pendingSourceSyncStamps: Array<{ pos: number; syncGroupId: string }> = []
  const syncGroupIdByItemIndex = new Map<number, string>()
  const incomingSyncIds = new Set<string>()

  if (effectiveMode === 'sync') {
    for (let i = 0; i < items.length; i++) {
      const item = items[i]
      if (item.kind !== 'boxBlock') continue
      let sgId =
        typeof item.nodeJSON.attrs?.syncGroupId === 'string' && item.nodeJSON.attrs.syncGroupId
          ? item.nodeJSON.attrs.syncGroupId
          : ''
      let livePos = -1
      if (sourceEditor && !sourceEditor.isDestroyed) {
        const candidatePos = item.sourcePos
        const liveAtPos =
          candidatePos >= 0 && candidatePos < sourceEditor.state.doc.content.size
            ? sourceEditor.state.doc.nodeAt(candidatePos)
            : null
        if (
          item.sourceBlockId &&
          (!liveAtPos ||
            liveAtPos.type.name !== 'boxBlock' ||
            liveAtPos.attrs.blockId !== item.sourceBlockId)
        ) {
          livePos = findLiveBoxPosById(sourceEditor.state.doc, item.sourceBlockId)
        } else if (liveAtPos && liveAtPos.type.name === 'boxBlock') {
          livePos = candidatePos
        }
        if (livePos >= 0) {
          const liveNode = sourceEditor.state.doc.nodeAt(livePos)
          const liveSg =
            typeof liveNode?.attrs?.syncGroupId === 'string' ? liveNode.attrs.syncGroupId : ''
          if (liveSg) sgId = liveSg
        }
      }
      if (!sgId) {
        sgId = generateSyncGroupId()
        if (livePos >= 0) {
          pendingSourceSyncStamps.push({ pos: livePos, syncGroupId: sgId })
        }
      }
      syncGroupIdByItemIndex.set(i, sgId)
      incomingSyncIds.add(sgId)
      for (const nestedSgId of collectSyncGroupIdsFromJson(item.nodeJSON)) {
        incomingSyncIds.add(nestedSgId)
      }
    }
  } else {
    for (const item of items) {
      if (item.kind === 'boxBlock') {
        for (const sgId of collectSyncGroupIdsFromJson(item.nodeJSON)) {
          incomingSyncIds.add(sgId)
        }
      }
    }
  }

  // Anti-self-nesting check for synced boxes
  if (incomingSyncIds.size > 0) {
    const checkPos =
      boxPlacement?.targetPos ??
      (typeof dropPos === 'number' && dropPos >= 0
        ? dropPos
        : targetEditor.state.selection.from)
    if (hasAncestorSyncGroup(targetEditor.state.doc, checkPos, incomingSyncIds)) {
      return { inserted: false, removedSource: false, newTagValues: [], blockedByCycle: true }
    }
  }

  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    let itemJson = item.nodeJSON
    if (item.kind === 'boxBlock') {
      if (effectiveMode === 'sync') {
        const sgId = syncGroupIdByItemIndex.get(i)
        const withSyncId: Record<string, any> = {
          ...item.nodeJSON,
          attrs: {
            ...(item.nodeJSON.attrs && typeof item.nodeJSON.attrs === 'object'
              ? item.nodeJSON.attrs
              : {}),
            syncGroupId: sgId ?? item.nodeJSON.attrs?.syncGroupId ?? null,
          },
        }
        const prepared = prepareBoxJsonForPaste(withSyncId, payload.tagValuesByBlockId, now, {
          preserveBlockIds: false,
          preserveTimestamps: false,
          preserveSyncGroupId: true,
        })
        itemJson = prepared.nodeJSON
        newTagValues.push(...prepared.newTagValues)
      } else {
        const prepared = prepareBoxJsonForPaste(item.nodeJSON, payload.tagValuesByBlockId, now, {
          preserveBlockIds: false,
          preserveTimestamps: !isCopy,
          preserveSyncGroupId: !isCopy,
        })
        itemJson = prepared.nodeJSON
        newTagValues.push(...prepared.newTagValues)
      }
    }
    try {
      const pmNode = targetEditor.state.schema.nodeFromJSON(itemJson)
      nodesToInsert.push(pmNode)
      let sourceListType: ListContainerTypeName | null | undefined = item.sourceListType
      if (!sourceListType && isListItemType(pmNode.type.name)) {
        if (sourceEditor && !sourceEditor.isDestroyed) {
          sourceListType = getParentListTypeName(sourceEditor.state.doc, item.sourcePos)
        }
        sourceListType = sourceListType ?? defaultListContainerForItem(pmNode.type.name)
      }
      preparedItems.push({ node: pmNode, sourceListType })
    } catch {
      return { inserted: false, removedSource: false, newTagValues: [] }
    }
  }

  if (nodesToInsert.length === 0) {
    return { inserted: false, removedSource: false, newTagValues: [] }
  }

  let inserted = false
  if (payload.kind === 'block' && columnDropTarget) {
    inserted = applyColumnSideDrop({
      editor: targetEditor,
      preparedItems,
      target: columnDropTarget,
      sourcePositions: [],
      isCopy: true,
    })
  }

  if (!inserted && payload.kind === 'boxBlock' && boxPlacement) {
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
      tr.insert(insertPos, Fragment.from(nodesToInsert))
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
      const insertPos =
        boxDepth !== null ? $pos.after(boxDepth) : targetEditor.state.doc.content.size
      tr.insert(insertPos, Fragment.from(nodesToInsert))
      tr.setSelection(
        TextSelection.near(tr.doc.resolve(Math.min(insertPos + 2, tr.doc.content.size)), 1)
      )
      targetEditor.view.dispatch(tr.scrollIntoView())
      inserted = true
    } else {
      const resolvedPos = resolveBlockDropPosForItems(
        state.doc,
        clampedPos,
        preparedItems,
        state.schema
      )
      targetEditor.view.dispatch(closeHistory(state.tr))
      const liveState = targetEditor.state
      const tr = closeHistory(liveState.tr)
      const insertedAt = insertBlockItemsAtPos(tr, resolvedPos, preparedItems, liveState.schema)
      tr.setSelection(
        TextSelection.near(tr.doc.resolve(Math.min(insertedAt + 1, tr.doc.content.size)), 1)
      )
      targetEditor.view.dispatch(tr.scrollIntoView())
      inserted = true
    }
  }

  if (!inserted) {
    inserted = insertPastedNodes(targetEditor.view, nodesToInsert, {
      isolateHistory: true,
      sourceListTypes: preparedItems.map((i) => i.sourceListType ?? null),
    })
  }

  if (!inserted) {
    return { inserted: false, removedSource: false, newTagValues: [] }
  }

  // Stamp any newly created syncGroupIds onto source boxes in one transaction
  if (
    effectiveMode === 'sync' &&
    pendingSourceSyncStamps.length > 0 &&
    sourceEditor &&
    !sourceEditor.isDestroyed
  ) {
    const srcTr = sourceEditor.state.tr
    let stamped = false
    for (const stamp of pendingSourceSyncStamps) {
      const liveNode = sourceEditor.state.doc.nodeAt(stamp.pos)
      if (liveNode && liveNode.type.name === 'boxBlock' && !liveNode.attrs.syncGroupId) {
        srcTr.setNodeMarkup(stamp.pos, undefined, {
          ...liveNode.attrs,
          syncGroupId: stamp.syncGroupId,
          updatedAt: now,
        })
        stamped = true
      }
    }
    if (stamped) {
      srcTr.setMeta('skipAutoDateDivider', true)
      sourceEditor.view.dispatch(srcTr)
    }
  }

  let removedSource = false
  if (effectiveMode === 'move' && sourceEditor && !sourceEditor.isDestroyed) {
    if (payload.multiItems && payload.multiItems.length > 0) {
      const resolvedSelectedPositions: number[] = []
      for (const item of payload.multiItems) {
        let resolvedPos = item.sourcePos
        const liveNode =
          resolvedPos >= 0 && resolvedPos < sourceEditor.state.doc.content.size
            ? sourceEditor.state.doc.nodeAt(resolvedPos)
            : null
        if (
          item.sourceBlockId &&
          (!liveNode ||
            liveNode.type.name !== 'boxBlock' ||
            liveNode.attrs.blockId !== item.sourceBlockId)
        ) {
          resolvedPos = -1
          sourceEditor.state.doc.descendants((candidate, candidatePos) => {
            if (
              candidate.type.name === 'boxBlock' &&
              candidate.attrs.blockId === item.sourceBlockId
            ) {
              resolvedPos = candidatePos
              return false
            }
            return true
          })
        }
        if (resolvedPos >= 0) {
          resolvedSelectedPositions.push(resolvedPos)
        }
      }
      const resolvedExcludedPositions = payload.excludedBlockIds
        ? resolveBoxPositionsByIds(sourceEditor.state.doc, payload.excludedBlockIds)
        : []
      if (resolvedSelectedPositions.length > 0) {
        removedSource = batchRemoveSelectedNodes(
          sourceEditor,
          resolvedSelectedPositions,
          resolvedExcludedPositions
        )
      }
    } else {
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
  }

  if (effectiveMode === 'move' && inserted && removedSource && sourceEditor && options.targetEditorId) {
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

/**
 * Handles dragging single OR multi-selected `boxBlock` / inner `block` items within
 * the SAME document (either inside one editor OR across dual-open panes).
 * Executes as a single atomic transaction on `editor` so peer-sync keeps both panes
 * identical and preserves `blockId`, timestamps, and `syncGroupId` on move.
 */
export function transferSameDocumentDrop(options: {
  editor: Editor
  sourceEditor?: Editor | null
  payload: CrossEditorDragPayload
  isCopy: boolean
  boxPlacement?: { targetPos: number; placement: 'before' | 'after' } | null
  columnDropTarget?: ColumnDropTarget | null
  dropPos?: number | null
  now?: number
}): { moved: boolean; newTagValues: BlockTagValue[] } {
  const {
    editor,
    sourceEditor,
    payload,
    isCopy,
    boxPlacement,
    columnDropTarget,
    dropPos,
    now = Date.now(),
  } = options
  const items: CrossEditorDragMultiItem[] =
    payload.multiItems && payload.multiItems.length > 0
      ? payload.multiItems
      : [
          {
            kind: payload.kind,
            sourcePos: payload.sourcePos,
            sourceBlockId: payload.sourceBlockId,
            ...(payload.sourceListType ? { sourceListType: payload.sourceListType } : {}),
            nodeJSON: payload.nodeJSON,
          },
        ]

  const { state } = editor
  const rawSelected: number[] = []
  const resolvedPosByItemIndex: number[] = []
  for (const item of items) {
    let resolvedPos = item.sourcePos
    const liveNode =
      resolvedPos >= 0 && resolvedPos < state.doc.content.size
        ? state.doc.nodeAt(resolvedPos)
        : null
    if (
      item.kind === 'boxBlock' &&
      item.sourceBlockId &&
      (!liveNode ||
        liveNode.type.name !== 'boxBlock' ||
        liveNode.attrs.blockId !== item.sourceBlockId)
    ) {
      resolvedPos = findLiveBoxPosById(state.doc, item.sourceBlockId)
    }
    resolvedPosByItemIndex.push(resolvedPos)
    if (resolvedPos >= 0 && resolvedPos < state.doc.content.size && state.doc.nodeAt(resolvedPos)) {
      rawSelected.push(resolvedPos)
    }
  }
  const rawExcluded = payload.excludedBlockIds
    ? resolveBoxPositionsByIds(state.doc, payload.excludedBlockIds)
    : []
  const normalized = normalizeMultiSelectState(state.doc, {
    selectedPositions: rawSelected,
    excludedPositions: rawExcluded,
    anchorPos: null,
  })
  if (normalized.selectedPositions.length === 0) return { moved: false, newTagValues: [] }

  // Respect per-document date sort lock for top-level boxBlock moves
  if (
    !isCopy &&
    payload.kind === 'boxBlock' &&
    Boolean(editor.view.dom?.closest?.('[data-date-sorted="true"]')) &&
    normalized.selectedPositions.some((pos) => state.doc.resolve(pos).depth === 0)
  ) {
    return { moved: false, newTagValues: [] }
  }

  // Prepare nodes BEFORE resolving dropPoint so ProseMirror knows the slice shape
  const nodesToInsert: ProseMirrorNode[] = []
  const preparedItems: Array<{ node: ProseMirrorNode; sourceListType?: ListContainerTypeName | null }> = []
  const newTagValues: BlockTagValue[] = []

  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    let itemJson = item.nodeJSON
    if (item.kind === 'boxBlock' && isCopy) {
      const prepared = prepareBoxJsonForPaste(item.nodeJSON, payload.tagValuesByBlockId, now, {
        preserveBlockIds: false,
        preserveTimestamps: false,
        preserveSyncGroupId: false,
      })
      itemJson = prepared.nodeJSON
      newTagValues.push(...prepared.newTagValues)
    }
    try {
      const pmNode = state.schema.nodeFromJSON(itemJson)
      nodesToInsert.push(pmNode)
      let sourceListType: ListContainerTypeName | null | undefined = item.sourceListType
      if (!sourceListType && isListItemType(pmNode.type.name)) {
        const resPos = resolvedPosByItemIndex[i]
        if (resPos >= 0 && resPos < state.doc.content.size) {
          sourceListType = getParentListTypeName(state.doc, resPos)
        }
        sourceListType = sourceListType ?? defaultListContainerForItem(pmNode.type.name)
      }
      preparedItems.push({ node: pmNode, sourceListType })
    } catch {
      return { moved: false, newTagValues: [] }
    }
  }

  if (nodesToInsert.length === 0) return { moved: false, newTagValues: [] }

  if (payload.kind === 'block' && columnDropTarget) {
    const applied = applyColumnSideDrop({
      editor,
      preparedItems,
      target: columnDropTarget,
      sourcePositions: normalized.selectedPositions,
      isCopy,
    })
    if (applied && sourceEditor && sourceEditor !== editor && !sourceEditor.isDestroyed) {
      try {
        sourceEditor.view.dispatch(
          sourceEditor.state.tr.setMeta(multiSelectPluginKey, { type: 'clear' })
        )
      } catch {
        // Ignore transient states
      }
    }
    return { moved: applied, newTagValues: [] }
  }

  // Determine raw insert position in original doc
  let rawInsertPos: number | null = null
  if (payload.kind === 'boxBlock' && boxPlacement) {
    const targetNode = state.doc.nodeAt(boxPlacement.targetPos)
    if (targetNode && targetNode.type.name === 'boxBlock') {
      rawInsertPos =
        boxPlacement.placement === 'before'
          ? boxPlacement.targetPos
          : boxPlacement.targetPos + targetNode.nodeSize
    }
  } else if (typeof dropPos === 'number' && dropPos >= 0) {
    const clampedPos = Math.min(dropPos, state.doc.content.size)
    const $pos = state.doc.resolve(clampedPos)
    let boxDepth: number | null = null
    for (let d = $pos.depth; d >= 1; d--) {
      if ($pos.node(d).type.name === 'boxBlock') {
        boxDepth = d
        break
      }
    }
    if (payload.kind === 'boxBlock') {
      if (boxDepth !== null) {
        const targetBoxPos = $pos.before(boxDepth)
        if (!isCopy) {
          const landsInSelectedBox = normalized.selectedPositions.some((selPos) => {
            const selNode = state.doc.nodeAt(selPos)
            return selNode && targetBoxPos >= selPos && targetBoxPos < selPos + selNode.nodeSize
          })
          if (landsInSelectedBox) {
            return { moved: false, newTagValues: [] }
          }
        }
        rawInsertPos = $pos.after(boxDepth)
      } else {
        rawInsertPos = state.doc.content.size
      }
    } else if (payload.kind === 'block') {
      rawInsertPos = resolveBlockDropPosForItems(state.doc, clampedPos, preparedItems, state.schema)
    } else {
      rawInsertPos = clampedPos
    }
  }
  if (rawInsertPos === null) return { moved: false, newTagValues: [] }

  // Reject dropping inside any currently selected node or creating a synced-box cycle
  if (!isCopy) {
    for (const selPos of normalized.selectedPositions) {
      const selNode = state.doc.nodeAt(selPos)
      if (!selNode) continue
      if (rawInsertPos > selPos && rawInsertPos < selPos + selNode.nodeSize) {
        return { moved: false, newTagValues: [] }
      }
      if (
        boxPlacement &&
        boxPlacement.targetPos >= selPos &&
        boxPlacement.targetPos < selPos + selNode.nodeSize
      ) {
        return { moved: false, newTagValues: [] }
      }
    }
  }
  const movingSyncIds = new Set<string>()
  for (const item of items) {
    if (item.kind === 'boxBlock') {
      for (const sgId of collectSyncGroupIdsFromJson(item.nodeJSON)) movingSyncIds.add(sgId)
    }
  }
  if (movingSyncIds.size > 0 && hasAncestorSyncGroup(state.doc, rawInsertPos, movingSyncIds)) {
    return { moved: false, newTagValues: [] }
  }

  const excludedSet = new Set(normalized.excludedPositions)

  // Ensure valid container at insertPos for doc root
  const $insert = state.doc.resolve(rawInsertPos)
  const boxType = state.schema.nodes.boxBlock
  const finalInsertNodes =
    $insert.depth === 0 && boxType
      ? nodesToInsert.map((n) =>
          n.type.name !== 'boxBlock' ? boxType.create({ width: 100, collapsed: false }, n) : n
        )
      : nodesToInsert

  editor.view.dispatch(closeHistory(state.tr))
  const liveState = editor.state
  const tr = closeHistory(liveState.tr)
  const paragraphType = liveState.schema.nodes.paragraph

  if (!isCopy) {
    tr.setMeta('blockExplicitlyRemoved', true)
    // Remove selected source ranges in descending order, lifting excluded sub-boxes in-place
    for (let i = normalized.selectedPositions.length - 1; i >= 0; i--) {
      const selPos = normalized.selectedPositions[i]
      const selNode = liveState.doc.nodeAt(selPos)
      if (!selNode) continue
      const lifted = collectLiftedExcludedSubBoxes(
        liveState.doc,
        selPos,
        selNode,
        Array.from(excludedSet)
      )
      const mappedStart = tr.mapping.map(selPos, 1)
      const mappedEnd = tr.mapping.map(selPos + selNode.nodeSize, -1)
      if (lifted.length > 0) {
        tr.replaceWith(mappedStart, mappedEnd, lifted)
      } else {
        deleteNodeAndPruneEmptyLists(tr, mappedStart, mappedEnd, paragraphType)
      }
    }
  }

  let mappedInsertPos = Math.min(tr.mapping.map(rawInsertPos, 1), tr.doc.content.size)
  if (payload.kind === 'boxBlock') {
    const $mapped = tr.doc.resolve(mappedInsertPos)
    if ($mapped.depth > 0 && $mapped.parent.type.name !== 'boxBlock') {
      let safePos = tr.doc.content.size
      for (let d = $mapped.depth; d >= 1; d--) {
        if ($mapped.node(d).type.name === 'boxBlock') {
          safePos = $mapped.after(d)
          break
        }
      }
      mappedInsertPos = Math.min(safePos, tr.doc.content.size)
    }
    tr.insert(mappedInsertPos, Fragment.from(finalInsertNodes))
  } else if (payload.kind === 'block') {
    mappedInsertPos = insertBlockItemsAtPos(tr, mappedInsertPos, preparedItems, liveState.schema)
  } else {
    tr.insert(mappedInsertPos, Fragment.from(finalInsertNodes))
  }

  normalizeColumnLayoutsInTransaction(tr)
  tr.setMeta(multiSelectPluginKey, { type: 'clear' })
  tr.setSelection(
    TextSelection.near(tr.doc.resolve(Math.min(mappedInsertPos + 1, tr.doc.content.size)), 1)
  )
  editor.view.dispatch(tr.scrollIntoView())

  if (sourceEditor && sourceEditor !== editor && !sourceEditor.isDestroyed) {
    try {
      sourceEditor.view.dispatch(
        sourceEditor.state.tr.setMeta(multiSelectPluginKey, { type: 'clear' })
      )
    } catch {
      // Ignore transient states
    }
  }

  return { moved: true, newTagValues }
}

/**
 * Handles dragging a multi-selection (or box with excluded sub-boxes) within the SAME editor.
 * Delegates to `transferSameDocumentDrop`.
 */
export function transferIntraEditorMultiDrop(options: {
  editor: Editor
  payload: CrossEditorDragPayload
  isCopy: boolean
  boxPlacement?: { targetPos: number; placement: 'before' | 'after' } | null
  dropPos?: number | null
  now?: number
}): { moved: boolean; newTagValues: BlockTagValue[] } {
  return transferSameDocumentDrop(options)
}
