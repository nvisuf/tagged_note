import type { Editor } from '@tiptap/core'
import { GapCursor } from '@tiptap/pm/gapcursor'
import { DOMSerializer, Fragment, type Node as ProseMirrorNode, type ResolvedPos } from '@tiptap/pm/model'
import { TextSelection } from '@tiptap/pm/state'
import { closeHistory } from '@tiptap/pm/history'
import type { EditorView } from '@tiptap/pm/view'
import type { BlockTagValue } from '../types/domain'
import { generateBlockId } from './block-operations'
import { findEnclosingColumnLayout } from './extensions/column-layout-ops'
import {
  batchRemoveSelectedNodes,
  collectBoxTagValuesExcluding,
  collectExcludedBlockIds,
  normalizeMultiSelectState,
  stripExcludedSubBoxesFromJson,
} from './extensions/MultiSelect'
import {
  coerceListItemForContainer,
  defaultListContainerForItem,
  deleteNodeAndPruneEmptyLists,
  findDropListContext,
  getParentListTypeName,
  isListContainerType,
  isListItemType,
  wrapListItemsForBlockContainer,
  type ListContainerTypeName,
} from './list-helpers'

export const CLIPBOARD_ATTR = 'data-tagged-note-clipboard'

export interface CopiedTagValue {
  tag_id: string
  instance_id?: string
  property_id: string
  val_json: string
  val_num_min?: number
  val_num_max?: number
}

export type ClipboardMode = 'copy' | 'cut'

export interface TaggedNoteClipboardPayload {
  version: 1
  kind: 'boxBlock' | 'block'
  mode?: ClipboardMode
  syncMode?: 'synced'
  cutToken?: string
  sourceDocumentId?: string
  sourceListType?: ListContainerTypeName
  sourceListTypes?: Array<ListContainerTypeName | null>
  nodeJSON: Record<string, any>
  nodesJSON?: Record<string, any>[]
  tagValuesByBlockId?: Record<string, CopiedTagValue[]>
}

export interface BuildNodeClipboardOptions {
  mode?: ClipboardMode
  syncMode?: 'synced'
  cutToken?: string
  sourceDocumentId?: string
  sourceListType?: ListContainerTypeName
}

export interface PrepareBoxPasteOptions {
  preserveBlockIds?: boolean
  preserveTimestamps?: boolean
  preserveSyncGroupId?: boolean
}

const consumedCutTokens = new Set<string>()

export function generateCutToken(): string {
  return `cut_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 9)}`
}

export function isCutTokenConsumed(token?: string): boolean {
  return Boolean(token && consumedCutTokens.has(token))
}

export function markCutTokenConsumed(token?: string): void {
  if (token) {
    consumedCutTokens.add(token)
  }
}

export function resetConsumedCutTokensForTest(): void {
  consumedCutTokens.clear()
}

export function collectDocBlockIds(doc: ProseMirrorNode): Set<string> {
  const ids = new Set<string>()
  doc.descendants((node) => {
    if (node.type.name === 'boxBlock') {
      const blockId = typeof node.attrs.blockId === 'string' ? node.attrs.blockId : ''
      if (blockId) ids.add(blockId)
    }
  })
  return ids
}

export function collectJsonBlockIds(nodeJSON: Record<string, any>): string[] {
  const ids: string[] = []
  const visit = (raw: Record<string, any>) => {
    if (raw.type === 'boxBlock') {
      const blockId = typeof raw.attrs?.blockId === 'string' ? raw.attrs.blockId : ''
      if (blockId) ids.push(blockId)
    }
    if (Array.isArray(raw.content)) {
      for (const child of raw.content) {
        if (child && typeof child === 'object') {
          visit(child)
        }
      }
    }
  }
  visit(nodeJSON)
  return ids
}

export function collectBoxTagValues(
  node: ProseMirrorNode,
  blockValuesMap: Record<string, BlockTagValue[]>
): Record<string, CopiedTagValue[]> {
  const result: Record<string, CopiedTagValue[]> = {}

  const visit = (target: ProseMirrorNode) => {
    if (target.type.name === 'boxBlock') {
      const blockId = typeof target.attrs.blockId === 'string' ? target.attrs.blockId : ''
      if (blockId && Array.isArray(blockValuesMap[blockId]) && blockValuesMap[blockId].length > 0) {
        result[blockId] = blockValuesMap[blockId].map(
          ({ tag_id, instance_id, property_id, val_json, val_num_min, val_num_max }) => ({
            tag_id,
            ...(instance_id !== undefined ? { instance_id } : {}),
            property_id,
            val_json,
            ...(val_num_min !== undefined ? { val_num_min } : {}),
            ...(val_num_max !== undefined ? { val_num_max } : {}),
          })
        )
      }
    }
    target.forEach((child) => {
      if (child.isBlock) {
        visit(child)
      }
    })
  }

  visit(node)
  return result
}

function serializeNodeToInnerHtml(editor: Editor, node: ProseMirrorNode): string {
  const serializer = DOMSerializer.fromSchema(editor.schema)
  const container = document.createElement('div')
  container.appendChild(serializer.serializeFragment(Fragment.from(node)))
  return container.innerHTML
}

export function buildNodeClipboardData(
  editor: Editor,
  node: ProseMirrorNode,
  kind: 'boxBlock' | 'block',
  blockValuesMap?: Record<string, BlockTagValue[]>,
  options?: BuildNodeClipboardOptions
): { html: string; text: string; payload: TaggedNoteClipboardPayload } {
  const payload: TaggedNoteClipboardPayload = {
    version: 1,
    kind,
    nodeJSON: node.toJSON() as Record<string, any>,
  }

  if (options?.mode === 'cut') {
    payload.mode = 'cut'
    payload.cutToken = options.cutToken || generateCutToken()
    if (options.sourceDocumentId) {
      payload.sourceDocumentId = options.sourceDocumentId
    }
  }
  if (options?.syncMode === 'synced') {
    payload.syncMode = 'synced'
  }
  if (options?.sourceListType) {
    payload.sourceListType = options.sourceListType
  }

  if (kind === 'boxBlock' && blockValuesMap) {
    const tagValuesByBlockId = collectBoxTagValues(node, blockValuesMap)
    if (Object.keys(tagValuesByBlockId).length > 0) {
      payload.tagValuesByBlockId = tagValuesByBlockId
    }
  }

  const encodedPayload = encodeURIComponent(JSON.stringify(payload))
  const innerHtml = serializeNodeToInnerHtml(editor, node)
  const html = `<div ${CLIPBOARD_ATTR}="${encodedPayload}">${innerHtml}</div>`
  const text = node.textBetween(0, node.content.size, '\n', '\n')

  return { html, text, payload }
}

export async function writeClipboardData({
  html,
  text,
}: {
  html: string
  text: string
}): Promise<boolean> {
  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.write === 'function' &&
    typeof ClipboardItem !== 'undefined'
  ) {
    try {
      const item = new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([text], { type: 'text/plain' }),
      })
      await navigator.clipboard.write([item])
      return true
    } catch {
      // Fall through to execCommand('copy') fallback
    }
  }

  if (typeof document !== 'undefined' && typeof document.execCommand === 'function') {
    let copied = false
    const onCopy = (e: ClipboardEvent) => {
      if (!e.clipboardData) return
      e.preventDefault()
      e.clipboardData.setData('text/html', html)
      e.clipboardData.setData('text/plain', text)
      copied = true
    }
    document.addEventListener('copy', onCopy, true)
    try {
      const execResult = document.execCommand('copy')
      if (copied || execResult) {
        return true
      }
    } catch {
      // Fall through to writeText fallback
    } finally {
      document.removeEventListener('copy', onCopy, true)
    }
  }

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      return false
    }
  }

  return false
}

export async function copyNodeToClipboard(
  editor: Editor,
  node: ProseMirrorNode,
  kind: 'boxBlock' | 'block',
  blockValuesMap?: Record<string, BlockTagValue[]>,
  options?: BuildNodeClipboardOptions
): Promise<boolean> {
  const { html, text } = buildNodeClipboardData(editor, node, kind, blockValuesMap, options)
  return writeClipboardData({ html, text })
}

export function buildMultiNodeClipboardData(
  editor: Editor,
  items: Array<{
    nodeJSON: Record<string, any>
    kind: 'boxBlock' | 'block'
    sourceListType?: ListContainerTypeName | null
  }>,
  tagValuesByBlockId?: Record<string, CopiedTagValue[]>,
  options?: BuildNodeClipboardOptions
): { html: string; text: string; payload: TaggedNoteClipboardPayload } {
  const hasBox = items.some((i) => i.kind === 'boxBlock')
  const nodesJSON = items.map((i) => i.nodeJSON)
  const payload: TaggedNoteClipboardPayload = {
    version: 1,
    kind: hasBox ? 'boxBlock' : 'block',
    nodeJSON: nodesJSON[0],
    nodesJSON,
  }
  if (items.some((i) => Boolean(i.sourceListType))) {
    payload.sourceListTypes = items.map((i) => i.sourceListType ?? null)
    if (items[0]?.sourceListType) {
      payload.sourceListType = items[0].sourceListType
    }
  }

  if (options?.mode === 'cut') {
    payload.mode = 'cut'
    payload.cutToken = options.cutToken || generateCutToken()
    if (options.sourceDocumentId) {
      payload.sourceDocumentId = options.sourceDocumentId
    }
  }
  if (options?.syncMode === 'synced') {
    payload.syncMode = 'synced'
  }
  if (options?.sourceListType) {
    payload.sourceListType = options.sourceListType
  }

  if (tagValuesByBlockId && Object.keys(tagValuesByBlockId).length > 0) {
    payload.tagValuesByBlockId = tagValuesByBlockId
  }

  const serializer = DOMSerializer.fromSchema(editor.schema)
  const container = document.createElement('div')
  const texts: string[] = []

  for (const itemJson of nodesJSON) {
    try {
      const pmNode = editor.state.schema.nodeFromJSON(itemJson)
      container.appendChild(serializer.serializeFragment(Fragment.from(pmNode)))
      texts.push(pmNode.textBetween(0, pmNode.content.size, '\n', '\n'))
    } catch {
      // Skip unserializable node
    }
  }

  const encodedPayload = encodeURIComponent(JSON.stringify(payload))
  const html = `<div ${CLIPBOARD_ATTR}="${encodedPayload}">${container.innerHTML}</div>`
  const text = texts.join('\n\n')
  return { html, text, payload }
}

export async function copyMultiNodesToClipboard(
  editor: Editor,
  selectedPositions: number[],
  excludedPositions: number[],
  blockValuesMap?: Record<string, BlockTagValue[]>,
  options?: BuildNodeClipboardOptions
): Promise<boolean> {
  const { doc } = editor.state
  const normalized = normalizeMultiSelectState(doc, {
    selectedPositions,
    excludedPositions,
    anchorPos: null,
  })
  if (normalized.selectedPositions.length === 0) return false

  const excludedBlockIds = collectExcludedBlockIds(doc, normalized.excludedPositions)
  const items: Array<{
    nodeJSON: Record<string, any>
    kind: 'boxBlock' | 'block'
    sourceListType?: ListContainerTypeName | null
  }> = []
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
    const sourceListType =
      kind === 'block' && isListItemType(node.type.name)
        ? (getParentListTypeName(doc, pos) ?? defaultListContainerForItem(node.type.name))
        : undefined
    items.push({ nodeJSON, kind, ...(sourceListType ? { sourceListType } : {}) })

    if (kind === 'boxBlock' && blockValuesMap) {
      const vals = collectBoxTagValuesExcluding(node, blockValuesMap, excludedBlockIds)
      Object.assign(mergedTagValues, vals)
    }
  }

  if (items.length === 0) return false
  const { html, text } = buildMultiNodeClipboardData(editor, items, mergedTagValues, options)
  return writeClipboardData({ html, text })
}

export async function cutMultiNodesToClipboard(
  editor: Editor,
  selectedPositions: number[],
  excludedPositions: number[],
  blockValuesMap?: Record<string, BlockTagValue[]>,
  options?: { sourceDocumentId?: string }
): Promise<boolean> {
  const copied = await copyMultiNodesToClipboard(
    editor,
    selectedPositions,
    excludedPositions,
    blockValuesMap,
    {
      mode: 'cut',
      sourceDocumentId: options?.sourceDocumentId,
    }
  )
  if (!copied || editor.isDestroyed) return false
  return batchRemoveSelectedNodes(editor, selectedPositions, excludedPositions)
}

export function removeNodeAtPos(
  editor: Editor,
  pos: number,
  kind: 'boxBlock' | 'block'
): boolean {
  const { state } = editor
  if (typeof pos !== 'number' || pos < 0 || pos >= state.doc.content.size) return false
  const node = state.doc.nodeAt(pos)
  if (!node) return false

  const effectiveKind: 'boxBlock' | 'block' = node.type.name === 'boxBlock' ? 'boxBlock' : kind
  editor.view.dispatch(closeHistory(state.tr))
  const tr = closeHistory(editor.state.tr)
  tr.setMeta('blockExplicitlyRemoved', true)
  const paragraphType = editor.state.schema.nodes.paragraph

  if (effectiveKind === 'boxBlock') {
    const $pos = editor.state.doc.resolve(pos)
    if ($pos.depth === 0) {
      let topLevelBoxCount = 0
      for (let i = 0; i < editor.state.doc.childCount; i++) {
        if (editor.state.doc.child(i).type.name === 'boxBlock') {
          topLevelBoxCount += 1
        }
      }
      if (topLevelBoxCount <= 1) {
        const boxType = editor.state.schema.nodes.boxBlock
        if (!boxType || !paragraphType) return false
        const emptyBox = boxType.create(
          { width: 100, collapsed: false },
          paragraphType.create()
        )
        tr.replaceWith(pos, pos + node.nodeSize, emptyBox)
        tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(pos + 2, tr.doc.content.size))))
      } else {
        tr.delete(pos, pos + node.nodeSize)
        tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(pos, tr.doc.content.size))))
      }
    } else if ($pos.parent.childCount === 1 && paragraphType) {
      tr.replaceWith(pos, pos + node.nodeSize, paragraphType.create())
      tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(pos + 1, tr.doc.content.size))))
    } else {
      tr.delete(pos, pos + node.nodeSize)
      tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(pos, tr.doc.content.size))))
    }
  } else {
    const focusPos = deleteNodeAndPruneEmptyLists(tr, pos, pos + node.nodeSize, paragraphType)
    tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(focusPos, tr.doc.content.size))))
  }

  editor.view.dispatch(tr.scrollIntoView())
  return true
}

export async function cutNodeAtPosToClipboard(
  editor: Editor,
  pos: number,
  kind: 'boxBlock' | 'block',
  blockValuesMap?: Record<string, BlockTagValue[]>,
  options?: { sourceDocumentId?: string }
): Promise<boolean> {
  if (typeof pos !== 'number' || pos < 0 || pos >= editor.state.doc.content.size) return false
  const node = editor.state.doc.nodeAt(pos)
  if (!node) return false

  const targetBlockId =
    node.type.name === 'boxBlock' && typeof node.attrs.blockId === 'string'
      ? node.attrs.blockId
      : undefined

  const sourceListType =
    kind === 'block' && isListItemType(node.type.name)
      ? (getParentListTypeName(editor.state.doc, pos) ?? defaultListContainerForItem(node.type.name))
      : undefined

  const copied = await copyNodeToClipboard(editor, node, kind, blockValuesMap, {
    mode: 'cut',
    sourceDocumentId: options?.sourceDocumentId,
    ...(sourceListType ? { sourceListType } : {}),
  })
  if (!copied || editor.isDestroyed) return false

  let resolvedPos = pos
  const liveNodeAtPos =
    pos >= 0 && pos < editor.state.doc.content.size ? editor.state.doc.nodeAt(pos) : null
  if (
    targetBlockId &&
    (!liveNodeAtPos ||
      liveNodeAtPos.type.name !== 'boxBlock' ||
      liveNodeAtPos.attrs.blockId !== targetBlockId)
  ) {
    resolvedPos = -1
    editor.state.doc.descendants((candidate, candidatePos) => {
      if (candidate.type.name === 'boxBlock' && candidate.attrs.blockId === targetBlockId) {
        resolvedPos = candidatePos
        return false
      }
      return true
    })
    if (resolvedPos < 0) return false
  } else if (!liveNodeAtPos) {
    return false
  }

  return removeNodeAtPos(editor, resolvedPos, kind)
}

export function parseClipboardPayloadFromHtml(html: string): TaggedNoteClipboardPayload | null {
  if (!html || !html.includes(CLIPBOARD_ATTR)) return null

  let rawEncoded: string | null = null
  if (typeof DOMParser !== 'undefined') {
    try {
      const doc = new DOMParser().parseFromString(html, 'text/html')
      rawEncoded = doc.querySelector(`[${CLIPBOARD_ATTR}]`)?.getAttribute(CLIPBOARD_ATTR) ?? null
    } catch {
      rawEncoded = null
    }
  }

  if (!rawEncoded) {
    const match = html.match(new RegExp(`${CLIPBOARD_ATTR}=["']([^"']+)["']`))
    rawEncoded = match?.[1] ?? null
  }

  if (!rawEncoded) return null

  try {
    const parsed = JSON.parse(decodeURIComponent(rawEncoded))
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      parsed.version !== 1 ||
      (parsed.kind !== 'boxBlock' && parsed.kind !== 'block') ||
      !parsed.nodeJSON ||
      typeof parsed.nodeJSON !== 'object' ||
      typeof parsed.nodeJSON.type !== 'string'
    ) {
      return null
    }
    const result: TaggedNoteClipboardPayload = {
      version: 1,
      kind: parsed.kind,
      nodeJSON: parsed.nodeJSON,
    }
    if (Array.isArray(parsed.nodesJSON)) {
      const validNodes = parsed.nodesJSON.filter(
        (item: any) => item && typeof item === 'object' && typeof item.type === 'string'
      )
      if (validNodes.length > 0) {
        result.nodesJSON = validNodes
      }
    }
    if (parsed.mode === 'copy' || parsed.mode === 'cut') {
      result.mode = parsed.mode
    }
    if (parsed.syncMode === 'synced') {
      result.syncMode = 'synced'
    }
    if (typeof parsed.cutToken === 'string' && parsed.cutToken) {
      result.cutToken = parsed.cutToken
    }
    if (typeof parsed.sourceDocumentId === 'string' && parsed.sourceDocumentId) {
      result.sourceDocumentId = parsed.sourceDocumentId
    }
    if (typeof parsed.sourceListType === 'string' && isListContainerType(parsed.sourceListType)) {
      result.sourceListType = parsed.sourceListType
    }
    if (Array.isArray(parsed.sourceListTypes)) {
      result.sourceListTypes = parsed.sourceListTypes.map((t: any) =>
        typeof t === 'string' && isListContainerType(t) ? t : null
      )
    }
    if (parsed.tagValuesByBlockId && typeof parsed.tagValuesByBlockId === 'object') {
      result.tagValuesByBlockId = parsed.tagValuesByBlockId
    }
    return result
  } catch {
    return null
  }
}

export function prepareBoxJsonForPaste(
  nodeJSON: Record<string, any>,
  tagValuesByBlockId?: Record<string, CopiedTagValue[]>,
  now = Date.now(),
  options?: PrepareBoxPasteOptions
): { nodeJSON: Record<string, any>; newTagValues: BlockTagValue[] } {
  const newTagValues: BlockTagValue[] = []
  const preserveBlockIds = Boolean(options?.preserveBlockIds)
  const preserveTimestamps = Boolean(options?.preserveTimestamps)
  const preserveSyncGroupId = Boolean(options?.preserveSyncGroupId)

  const cloneNode = (raw: Record<string, any>): Record<string, any> => {
    const cloned: Record<string, any> = { ...raw }
    if (raw.attrs && typeof raw.attrs === 'object') {
      cloned.attrs = { ...raw.attrs }
    }

    if (raw.type === 'boxBlock') {
      const oldBlockId = typeof raw.attrs?.blockId === 'string' ? raw.attrs.blockId : ''
      const newBlockId = preserveBlockIds && oldBlockId ? oldBlockId : generateBlockId()
      const existingTags = Array.isArray(raw.attrs?.tags) ? [...raw.attrs.tags] : []
      const existingTagInstances = Array.isArray(raw.attrs?.tagInstances)
        ? raw.attrs.tagInstances.map((inst: any) => ({ ...inst }))
        : []

      const timestampAttrs = preserveTimestamps
        ? {
            createdAt:
              typeof raw.attrs?.createdAt === 'number' && Number.isFinite(raw.attrs.createdAt)
                ? raw.attrs.createdAt
                : now,
            updatedAt: now,
            customCreatedAt:
              typeof raw.attrs?.customCreatedAt === 'number' &&
              Number.isFinite(raw.attrs.customCreatedAt)
                ? raw.attrs.customCreatedAt
                : null,
            customCreatedAtHasTime: raw.attrs?.customCreatedAtHasTime !== false,
            timestampSource:
              raw.attrs?.timestampSource === 'manual' || raw.attrs?.timestampSource === 'imported'
                ? raw.attrs.timestampSource
                : 'auto',
          }
        : {
            createdAt: now,
            updatedAt: now,
            customCreatedAt: null,
            customCreatedAtHasTime: true,
            timestampSource: 'auto',
          }

      cloned.attrs = {
        ...cloned.attrs,
        blockId: newBlockId,
        syncGroupId: preserveSyncGroupId ? (raw.attrs?.syncGroupId ?? null) : null,
        ...timestampAttrs,
        tags: existingTags,
        tagInstances: existingTagInstances,
      }

      if (oldBlockId && tagValuesByBlockId && Array.isArray(tagValuesByBlockId[oldBlockId])) {
        for (const val of tagValuesByBlockId[oldBlockId]) {
          newTagValues.push({
            block_id: newBlockId,
            tag_id: val.tag_id,
            ...(val.instance_id !== undefined ? { instance_id: val.instance_id } : {}),
            property_id: val.property_id,
            val_json: val.val_json,
            ...(val.val_num_min !== undefined ? { val_num_min: val.val_num_min } : {}),
            ...(val.val_num_max !== undefined ? { val_num_max: val.val_num_max } : {}),
          })
        }
      }
    }

    if (Array.isArray(raw.content)) {
      cloned.content = raw.content.map((child: any) =>
        child && typeof child === 'object' ? cloneNode(child) : child
      )
    }

    return cloned
  }

  return {
    nodeJSON: cloneNode(nodeJSON),
    newTagValues,
  }
}

function findClosestBoxBlockDepth($pos: ResolvedPos): number | null {
  for (let d = $pos.depth; d >= 1; d--) {
    if ($pos.node(d).type.name === 'boxBlock') {
      return d
    }
  }
  return null
}

export function insertPastedNode(
  view: EditorView,
  pastedNode: ProseMirrorNode,
  options?: { isolateHistory?: boolean }
): boolean {
  return insertPastedNodes(view, [pastedNode], options)
}

export function insertPastedNodes(
  view: EditorView,
  pastedNodes: ProseMirrorNode[],
  options?: { isolateHistory?: boolean; sourceListTypes?: Array<ListContainerTypeName | null> }
): boolean {
  if (pastedNodes.length === 0) return false
  if (options?.isolateHistory) {
    view.dispatch(closeHistory(view.state.tr))
  }
  const { state } = view
  const tr = options?.isolateHistory ? closeHistory(state.tr) : state.tr

  if (!tr.selection.empty) {
    tr.deleteSelection()
  }

  const { selection } = tr
  const { $from } = selection
  const allListItems = pastedNodes.every((n) => isListItemType(n.type.name))
  const hasListItems = pastedNodes.some((n) => isListItemType(n.type.name))

  if (allListItems) {
    const dropListCtx = findDropListContext(tr.doc, $from.pos)
    if (dropListCtx !== null) {
      const coerced = pastedNodes.map((n) =>
        coerceListItemForContainer(n, dropListCtx.listContainerType, state.schema)
      )
      const listInsertPos = dropListCtx.directInList
        ? $from.pos
        : $from.after(dropListCtx.itemDepth)
      tr.insert(listInsertPos, Fragment.from(coerced))
      tr.setSelection(
        TextSelection.near(tr.doc.resolve(Math.min(listInsertPos + 1, tr.doc.content.size)), 1)
      )
      view.dispatch(tr.scrollIntoView())
      return true
    }
  }

  const effectivePastedNodes = hasListItems
    ? wrapListItemsForBlockContainer(
        pastedNodes.map((node, idx) => ({
          node,
          sourceListType: options?.sourceListTypes?.[idx] ?? null,
        })),
        state.schema
      )
    : pastedNodes

  const boxType = state.schema.nodes.boxBlock
  let insertPos: number
  let replaceEmptyParaEnd: number | null = null
  let insertAtDocRoot = false

  const colInfo = findEnclosingColumnLayout($from)
  const hasBoxOrColumns = effectivePastedNodes.some(
    (n) => n.type.name === 'boxBlock' || n.type.name === 'columnLayout'
  )

  if (selection instanceof GapCursor) {
    if ($from.depth === 0) insertAtDocRoot = true
    insertPos = $from.pos
  } else if (colInfo && !hasBoxOrColumns) {
    if (
      $from.depth === colInfo.columnDepth + 1 &&
      $from.parent.type.name === 'paragraph' &&
      $from.parent.content.size === 0
    ) {
      insertPos = $from.before($from.depth)
      replaceEmptyParaEnd = $from.after($from.depth)
    } else {
      insertPos =
        $from.depth >= colInfo.columnDepth + 1
          ? $from.after(colInfo.columnDepth + 1)
          : $from.end(colInfo.columnDepth)
    }
  } else if (colInfo && hasBoxOrColumns) {
    insertPos = colInfo.layoutPos + colInfo.layoutNode.nodeSize
  } else if (
    $from.depth >= 2 &&
    $from.node($from.depth - 1).type.name === 'boxBlock' &&
    $from.parent.type.name === 'paragraph' &&
    $from.parent.content.size === 0
  ) {
    insertPos = $from.before($from.depth)
    replaceEmptyParaEnd = $from.after($from.depth)
  } else {
    const boxDepth = findClosestBoxBlockDepth($from)
    if (boxDepth !== null) {
      insertPos = $from.depth >= boxDepth + 1 ? $from.after(boxDepth + 1) : $from.end(boxDepth)
    } else {
      insertAtDocRoot = true
      insertPos = tr.doc.content.size
    }
  }

  const normalizedNodes: ProseMirrorNode[] = []
  for (const node of effectivePastedNodes) {
    if (insertAtDocRoot && node.type.name !== 'boxBlock') {
      if (!boxType) return false
      normalizedNodes.push(boxType.create({ width: 100, collapsed: false }, node))
    } else {
      normalizedNodes.push(node)
    }
  }

  if (replaceEmptyParaEnd !== null) {
    tr.replaceWith(insertPos, replaceEmptyParaEnd, normalizedNodes)
  } else {
    tr.insert(insertPos, Fragment.from(normalizedNodes))
  }

  const firstNode = normalizedNodes[0]
  if (firstNode.type.name === 'image') {
    try {
      tr.setSelection(new GapCursor(tr.doc.resolve(insertPos)))
    } catch {
      tr.setSelection(
        TextSelection.near(tr.doc.resolve(Math.min(insertPos + 1, tr.doc.content.size)), 1)
      )
    }
  } else if (firstNode.isAtom) {
    const afterPos = Math.min(insertPos + firstNode.nodeSize, tr.doc.content.size)
    try {
      tr.setSelection(new GapCursor(tr.doc.resolve(afterPos)))
    } catch {
      tr.setSelection(TextSelection.near(tr.doc.resolve(afterPos), 1))
    }
  } else {
    tr.setSelection(
      TextSelection.near(tr.doc.resolve(Math.min(insertPos + 1, tr.doc.content.size)), 1)
    )
  }

  view.dispatch(tr.scrollIntoView())
  return true
}
