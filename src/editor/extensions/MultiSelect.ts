import { Extension, type Editor } from '@tiptap/core'
import { Fragment, type Node as ProseMirrorNode, type Schema } from '@tiptap/pm/model'
import { closeHistory } from '@tiptap/pm/history'
import { NodeSelection, Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import type { BlockTagValue } from '../../types/domain'
import type { CopiedTagValue } from '../box-clipboard'
import {
  coerceListItemForContainer,
  deleteNodeAndPruneEmptyLists,
  findOutermostListDepthInBox,
  getParentListTypeName,
  isListContainerType,
  isListItemType,
  wrapListItemsForBlockContainer,
  type ListContainerTypeName,
} from '../list-helpers'
import { supportsBlockBackgroundColor } from './BlockBackgroundColor'
import { findEnclosingColumnLayout } from './column-layout-ops'

export interface MultiSelectState {
  selectedPositions: number[]
  excludedPositions: number[]
  anchorPos: number | null
}

export const EMPTY_MULTI_SELECT_STATE: MultiSelectState = {
  selectedPositions: [],
  excludedPositions: [],
  anchorPos: null,
}

export type MultiSelectMetaAction =
  | {
      type: 'set'
      selectedPositions: number[]
      excludedPositions?: number[]
      anchorPos?: number | null
    }
  | { type: 'clear' }

export interface MultiSelectSummary {
  count: number
  boxCount: number
  innerBlockCount: number
  excludedCount: number
  allInnerBlocks: boolean
  hasBoxes: boolean
  selectedBoxIds: string[]
}

export type InlineMarkAction =
  | { type: 'toggleMark'; mark: 'bold' | 'italic' | 'strike' | 'underline' | 'code' }
  | { type: 'fontFamily'; value: string | null }
  | { type: 'fontSize'; value: string | null }
  | { type: 'color'; value: string | null }
  | { type: 'backgroundColor'; value: string | null }

export type BatchConvertTarget =
  | 'paragraph'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'h4'
  | 'bulletList'
  | 'orderedList'
  | 'taskList'
  | 'blockquote'
  | 'codeBlock'

export interface DomRectLike {
  left: number
  top: number
  right: number
  bottom: number
}

export const multiSelectPluginKey = new PluginKey<MultiSelectState>('multiSelect')

export function getMultiSelectState(state: EditorState): MultiSelectState {
  return multiSelectPluginKey.getState(state) ?? EMPTY_MULTI_SELECT_STATE
}

function isSelectableNode(node: ProseMirrorNode | null | undefined): node is ProseMirrorNode {
  return Boolean(
    node &&
      node.type.name !== 'dateDivider' &&
      node.type.name !== 'columnLayout' &&
      node.type.name !== 'column'
  )
}

function isPosStrictlyInsideNode(
  candidatePos: number,
  containerPos: number,
  containerNode: ProseMirrorNode
): boolean {
  return candidatePos > containerPos && candidatePos < containerPos + containerNode.nodeSize
}

export function normalizeMultiSelectState(
  doc: ProseMirrorNode,
  raw: MultiSelectState
): MultiSelectState {
  const docSize = doc.content.size
  const uniqueSelected = Array.from(new Set(raw.selectedPositions))
    .filter((pos) => Number.isInteger(pos) && pos >= 0 && pos < docSize)
    .filter((pos) => isSelectableNode(doc.nodeAt(pos)))
    .sort((a, b) => a - b)

  // Drop any position strictly inside another selected ancestor node
  const selectedPositions: number[] = []
  for (const pos of uniqueSelected) {
    const insideSelectedAncestor = selectedPositions.some((ancPos) => {
      const ancNode = doc.nodeAt(ancPos)
      return Boolean(ancNode && isPosStrictlyInsideNode(pos, ancPos, ancNode))
    })
    if (!insideSelectedAncestor) {
      selectedPositions.push(pos)
    }
  }

  if (selectedPositions.length === 0) {
    return EMPTY_MULTI_SELECT_STATE
  }

  // Keep only valid nested boxBlock positions strictly inside a selected boxBlock
  const uniqueExcluded = Array.from(new Set(raw.excludedPositions))
    .filter((pos) => Number.isInteger(pos) && pos >= 0 && pos < docSize)
    .filter((pos) => doc.nodeAt(pos)?.type.name === 'boxBlock')
    .filter((pos) =>
      selectedPositions.some((ancPos) => {
        const ancNode = doc.nodeAt(ancPos)
        return ancNode?.type.name === 'boxBlock' && isPosStrictlyInsideNode(pos, ancPos, ancNode)
      })
    )
    .sort((a, b) => a - b)

  // Keep only outermost excluded boxBlocks
  const excludedPositions: number[] = []
  for (const pos of uniqueExcluded) {
    const insideExcludedBox = excludedPositions.some((ancPos) => {
      const ancNode = doc.nodeAt(ancPos)
      return ancNode?.type.name === 'boxBlock' && isPosStrictlyInsideNode(pos, ancPos, ancNode)
    })
    if (!insideExcludedBox) {
      excludedPositions.push(pos)
    }
  }

  const anchorPos =
    raw.anchorPos !== null &&
    Number.isInteger(raw.anchorPos) &&
    raw.anchorPos >= 0 &&
    raw.anchorPos < docSize &&
    isSelectableNode(doc.nodeAt(raw.anchorPos))
      ? raw.anchorPos
      : null

  return {
    selectedPositions,
    excludedPositions,
    anchorPos,
  }
}

export function getMultiSelectSummary(
  doc: ProseMirrorNode,
  state: MultiSelectState
): MultiSelectSummary {
  const normalized = normalizeMultiSelectState(doc, state)
  let boxCount = 0
  let innerBlockCount = 0
  const selectedBoxIds: string[] = []

  for (const pos of normalized.selectedPositions) {
    const node = doc.nodeAt(pos)
    if (!node) continue
    if (node.type.name === 'boxBlock') {
      boxCount += 1
      const blockId = typeof node.attrs.blockId === 'string' ? node.attrs.blockId : ''
      if (blockId) selectedBoxIds.push(blockId)
    } else if (node.type.name !== 'dateDivider') {
      innerBlockCount += 1
    }
  }

  const count = boxCount + innerBlockCount
  return {
    count,
    boxCount,
    innerBlockCount,
    excludedCount: normalized.excludedPositions.length,
    allInnerBlocks: count > 0 && boxCount === 0,
    hasBoxes: boxCount > 0,
    selectedBoxIds,
  }
}

export function getSelectedBoxPositions(
  doc: ProseMirrorNode,
  state: MultiSelectState
): number[] {
  const normalized = normalizeMultiSelectState(doc, state)
  return normalized.selectedPositions.filter((pos) => doc.nodeAt(pos)?.type.name === 'boxBlock')
}

export function findSelectedAncestorBoxPos(
  doc: ProseMirrorNode,
  selectedPositions: number[],
  pos: number
): number | null {
  for (const ancPos of selectedPositions) {
    const ancNode = doc.nodeAt(ancPos)
    if (ancNode?.type.name === 'boxBlock' && isPosStrictlyInsideNode(pos, ancPos, ancNode)) {
      return ancPos
    }
  }
  return null
}

export function isPosCoveredByMultiSelect(
  doc: ProseMirrorNode,
  state: MultiSelectState,
  pos: number
): boolean {
  const normalized = normalizeMultiSelectState(doc, state)
  if (normalized.excludedPositions.includes(pos)) return false
  for (const excPos of normalized.excludedPositions) {
    const excNode = doc.nodeAt(excPos)
    if (excNode && isPosStrictlyInsideNode(pos, excPos, excNode)) return false
  }
  if (normalized.selectedPositions.includes(pos)) return true
  return normalized.selectedPositions.some((ancPos) => {
    const ancNode = doc.nodeAt(ancPos)
    return Boolean(ancNode && isPosStrictlyInsideNode(pos, ancPos, ancNode))
  })
}

function getSiblingSelectablePositions(doc: ProseMirrorNode, pos: number): number[] | null {
  if (pos < 0 || pos >= doc.content.size) return null
  const $pos = doc.resolve(pos)
  const parent = $pos.parent
  const parentStart = $pos.depth === 0 ? 0 : $pos.start($pos.depth)
  const result: number[] = []
  let offset = parentStart
  for (let i = 0; i < parent.childCount; i++) {
    const child = parent.child(i)
    if (isSelectableNode(child)) {
      result.push(offset)
    }
    offset += child.nodeSize
  }
  return result
}

export function applyMultiSelectClick(
  editor: Editor,
  pos: number,
  mods: { ctrl: boolean; shift: boolean; alt: boolean }
): boolean {
  const { state } = editor
  const { doc } = state
  if (!Number.isInteger(pos) || pos < 0 || pos >= doc.content.size) return false
  const node = doc.nodeAt(pos)
  if (!isSelectableNode(node)) return false

  const prev = normalizeMultiSelectState(doc, getMultiSelectState(state))
  let next: MultiSelectState

  if (mods.ctrl && mods.alt) {
    const ancestorPos = findSelectedAncestorBoxPos(doc, prev.selectedPositions, pos)
    if (node.type.name === 'boxBlock' && ancestorPos !== null) {
      const nextExcluded = prev.excludedPositions.includes(pos)
        ? prev.excludedPositions.filter((p) => p !== pos)
        : [...prev.excludedPositions, pos]
      next = {
        selectedPositions: prev.selectedPositions,
        excludedPositions: nextExcluded,
        anchorPos: prev.anchorPos,
      }
    } else if (prev.selectedPositions.includes(pos)) {
      next = {
        selectedPositions: prev.selectedPositions.filter((p) => p !== pos),
        excludedPositions: prev.excludedPositions,
        anchorPos: pos,
      }
    } else {
      next = {
        selectedPositions: [...prev.selectedPositions, pos],
        excludedPositions: prev.excludedPositions,
        anchorPos: pos,
      }
    }
  } else if (mods.shift && prev.anchorPos !== null) {
    const anchorSiblings = getSiblingSelectablePositions(doc, prev.anchorPos)
    const targetSiblings = getSiblingSelectablePositions(doc, pos)
    const anchorParentDepth = doc.resolve(prev.anchorPos).depth
    const targetParentDepth = doc.resolve(pos).depth
    const anchorParentPos = anchorParentDepth === 0 ? -1 : doc.resolve(prev.anchorPos).before(anchorParentDepth)
    const targetParentPos = targetParentDepth === 0 ? -1 : doc.resolve(pos).before(targetParentDepth)

    if (anchorSiblings && targetSiblings && anchorParentPos === targetParentPos) {
      const idxA = anchorSiblings.indexOf(prev.anchorPos)
      const idxB = anchorSiblings.indexOf(pos)
      if (idxA >= 0 && idxB >= 0) {
        const start = Math.min(idxA, idxB)
        const end = Math.max(idxA, idxB)
        next = {
          selectedPositions: anchorSiblings.slice(start, end + 1),
          excludedPositions: [],
          anchorPos: prev.anchorPos,
        }
      } else {
        next = { selectedPositions: [pos], excludedPositions: [], anchorPos: pos }
      }
    } else {
      const anchorBoxPos = getParentBoxPos(doc, prev.anchorPos)
      const targetBoxPos = getParentBoxPos(doc, pos)
      if (anchorBoxPos !== null && anchorBoxPos === targetBoxPos) {
        const candidates = getSelectableCandidatesInContainer(doc, anchorBoxPos).map((c) => c.pos)
        const idxA = candidates.indexOf(prev.anchorPos)
        const idxB = candidates.indexOf(pos)
        if (idxA >= 0 && idxB >= 0) {
          const start = Math.min(idxA, idxB)
          const end = Math.max(idxA, idxB)
          next = {
            selectedPositions: candidates.slice(start, end + 1),
            excludedPositions: [],
            anchorPos: prev.anchorPos,
          }
        } else {
          next = { selectedPositions: [pos], excludedPositions: [], anchorPos: pos }
        }
      } else {
        next = { selectedPositions: [pos], excludedPositions: [], anchorPos: pos }
      }
    }
  } else if (mods.ctrl) {
    const ancestorPos = findSelectedAncestorBoxPos(doc, prev.selectedPositions, pos)
    if (ancestorPos !== null) {
      if (node.type.name === 'boxBlock') {
        const nextExcluded = prev.excludedPositions.includes(pos)
          ? prev.excludedPositions.filter((p) => p !== pos)
          : [...prev.excludedPositions, pos]
        next = {
          selectedPositions: prev.selectedPositions,
          excludedPositions: nextExcluded,
          anchorPos: prev.anchorPos,
        }
      } else {
        return false
      }
    } else if (prev.selectedPositions.includes(pos)) {
      next = {
        selectedPositions: prev.selectedPositions.filter((p) => p !== pos),
        excludedPositions: prev.excludedPositions,
        anchorPos: pos,
      }
    } else {
      next = {
        selectedPositions: [...prev.selectedPositions, pos],
        excludedPositions: prev.excludedPositions,
        anchorPos: pos,
      }
    }
  } else {
    next = { selectedPositions: [pos], excludedPositions: [], anchorPos: pos }
  }

  const normalized = normalizeMultiSelectState(doc, next)
  const tr = state.tr
  tr.setMeta(multiSelectPluginKey, {
    type: 'set',
    selectedPositions: normalized.selectedPositions,
    excludedPositions: normalized.excludedPositions,
    anchorPos: normalized.anchorPos,
  } satisfies MultiSelectMetaAction)
  tr.setMeta('keepMultiSelect', true)
  tr.setMeta('addToHistory', false)
  editor.view.dispatch(tr)
  return true
}

export function setMultiSelectState(editor: Editor, next: MultiSelectState): void {
  const normalized = normalizeMultiSelectState(editor.state.doc, next)
  const tr = editor.state.tr
  tr.setMeta(multiSelectPluginKey, {
    type: 'set',
    selectedPositions: normalized.selectedPositions,
    excludedPositions: normalized.excludedPositions,
    anchorPos: normalized.anchorPos,
  } satisfies MultiSelectMetaAction)
  tr.setMeta('keepMultiSelect', true)
  tr.setMeta('addToHistory', false)
  editor.view.dispatch(tr)
}

export function clearMultiSelect(editor: Editor): void {
  const prev = getMultiSelectState(editor.state)
  if (prev.selectedPositions.length === 0 && prev.excludedPositions.length === 0) return
  const tr = editor.state.tr
  tr.setMeta(multiSelectPluginKey, { type: 'clear' } satisfies MultiSelectMetaAction)
  tr.setMeta('addToHistory', false)
  editor.view.dispatch(tr)
}

export function rectsIntersect(a: DomRectLike, b: DomRectLike): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
}

function nodeHasNestedListChild(node: ProseMirrorNode): boolean {
  for (let i = 0; i < node.childCount; i++) {
    if (isListContainerType(node.child(i).type.name)) {
      return true
    }
  }
  return false
}

function unionNonZeroRects(elements: Element[]): DomRectLike | null {
  let left = Infinity
  let top = Infinity
  let right = -Infinity
  let bottom = -Infinity
  let found = false

  for (const el of elements) {
    if (!(el instanceof HTMLElement)) continue
    const r = el.getBoundingClientRect()
    if (r.width === 0 && r.height === 0) continue
    found = true
    if (r.left < left) left = r.left
    if (r.top < top) top = r.top
    if (r.right > right) right = r.right
    if (r.bottom > bottom) bottom = r.bottom
  }

  return found ? { left, top, right, bottom } : null
}

function getNodeHitRect(view: EditorView, pos: number, node: ProseMirrorNode): DomRectLike | null {
  const dom = view.nodeDOM(pos)
  if (!(dom instanceof HTMLElement)) return null
  if (node.type.name === 'boxBlock') {
    const card =
      dom.querySelector(':scope > .box-block-shell > .box-card') ??
      dom.querySelector('.box-card')
    if (card instanceof HTMLElement) {
      const r = card.getBoundingClientRect()
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
    }
  }
  if (isListItemType(node.type.name) && nodeHasNestedListChild(node)) {
    const ownEls: Element[] = []
    for (const child of Array.from(dom.children)) {
      if (child.tagName === 'UL' || child.tagName === 'OL') continue
      if (node.type.name === 'taskItem' && child.tagName === 'DIV') {
        for (const grand of Array.from(child.children)) {
          if (grand.tagName === 'UL' || grand.tagName === 'OL') continue
          ownEls.push(grand)
        }
      } else {
        ownEls.push(child)
      }
    }
    const unionRect = unionNonZeroRects(ownEls)
    if (unionRect) return unionRect
  }
  const r = dom.getBoundingClientRect()
  if (r.width === 0 && r.height === 0) return null
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
}

function collectListItemCandidates(
  listNode: ProseMirrorNode,
  listPos: number,
  out: Array<{ pos: number; node: ProseMirrorNode }>
): void {
  let itemOffset = listPos + 1
  for (let i = 0; i < listNode.childCount; i++) {
    const item = listNode.child(i)
    if (isListItemType(item.type.name)) {
      out.push({ pos: itemOffset, node: item })
      let childOffset = itemOffset + 1
      for (let j = 0; j < item.childCount; j++) {
        const sub = item.child(j)
        if (isListContainerType(sub.type.name)) {
          collectListItemCandidates(sub, childOffset, out)
        }
        childOffset += sub.nodeSize
      }
    }
    itemOffset += item.nodeSize
  }
}

function getSelectableCandidatesInContainer(
  doc: ProseMirrorNode,
  containerPos: number | null
): Array<{ pos: number; node: ProseMirrorNode }> {
  if (containerPos === null) {
    return getDirectChildrenPositions(doc, null)
  }
  const list: Array<{ pos: number; node: ProseMirrorNode }> = []
  const parentNode = doc.nodeAt(containerPos)
  if (!parentNode) return list
  let offset = containerPos + 1
  for (let i = 0; i < parentNode.childCount; i++) {
    const child = parentNode.child(i)
    if (isListContainerType(child.type.name)) {
      collectListItemCandidates(child, offset, list)
    } else if (child.type.name === 'columnLayout') {
      let colOffset = offset + 1
      for (let c = 0; c < child.childCount; c++) {
        const col = child.child(c)
        if (col.type.name === 'column') {
          let innerOffset = colOffset + 1
          for (let k = 0; k < col.childCount; k++) {
            const inner = col.child(k)
            if (isListContainerType(inner.type.name)) {
              collectListItemCandidates(inner, innerOffset, list)
            } else if (isSelectableNode(inner)) {
              list.push({ pos: innerOffset, node: inner })
            }
            innerOffset += inner.nodeSize
          }
        }
        colOffset += col.nodeSize
      }
    } else if (isSelectableNode(child)) {
      list.push({ pos: offset, node: child })
    }
    offset += child.nodeSize
  }
  return list
}

function getDirectChildrenPositions(
  doc: ProseMirrorNode,
  containerPos: number | null
): Array<{ pos: number; node: ProseMirrorNode }> {
  const list: Array<{ pos: number; node: ProseMirrorNode }> = []
  const parentNode = containerPos === null ? doc : doc.nodeAt(containerPos)
  if (!parentNode) return list
  let offset = containerPos === null ? 0 : containerPos + 1
  for (let i = 0; i < parentNode.childCount; i++) {
    const child = parentNode.child(i)
    if (isSelectableNode(child)) {
      list.push({ pos: offset, node: child })
    }
    offset += child.nodeSize
  }
  return list
}

function resolveBoxPosFromDomElement(view: EditorView, el: HTMLElement | null): number | null {
  if (!el) return null
  let shellEl = el.closest('.box-block-shell') as HTMLElement | null
  if (!shellEl) {
    const renderer = el.closest('.node-boxBlock') as HTMLElement | null
    shellEl = (renderer?.querySelector(':scope > .box-block-shell') as HTMLElement | null) ?? null
  }
  if (!shellEl || !view.dom.contains(shellEl)) return null

  try {
    const domPos = view.posAtDOM(shellEl, 0)
    const $pos = view.state.doc.resolve(domPos)
    const expectedRenderer = shellEl.parentElement?.classList.contains('react-renderer')
      ? shellEl.parentElement
      : shellEl

    for (let d = $pos.depth; d >= 1; d--) {
      if ($pos.node(d).type.name === 'boxBlock') {
        const candidatePos = $pos.before(d)
        const candidateDom = view.nodeDOM(candidatePos)
        if (candidateDom === expectedRenderer || candidateDom === shellEl) {
          return candidatePos
        }
      }
    }
    for (let d = $pos.depth; d >= 1; d--) {
      if ($pos.node(d).type.name === 'boxBlock') return $pos.before(d)
    }
  } catch {
    return null
  }
  return null
}

function getParentBoxPos(doc: ProseMirrorNode, boxPos: number): number | null {
  if (boxPos < 0 || boxPos >= doc.content.size) return null
  const $pos = doc.resolve(boxPos)
  for (let d = $pos.depth; d >= 1; d--) {
    if ($pos.node(d).type.name === 'boxBlock') {
      return $pos.before(d)
    }
  }
  return null
}

export function computeLassoSelection(
  view: EditorView,
  rect: DomRectLike,
  startPoint: { x: number; y: number },
  mode: 'replace' | 'toggle',
  currentState: MultiSelectState,
  excludeMode: boolean,
  startElement?: HTMLElement | null
): MultiSelectState {
  const { doc } = view.state
  const normalizedPrev = normalizeMultiSelectState(doc, currentState)
  const startEl =
    startElement !== undefined
      ? startElement
      : typeof document !== 'undefined' && typeof document.elementFromPoint === 'function'
        ? (document.elementFromPoint(startPoint.x, startPoint.y) as HTMLElement | null)
        : null

  // Exclude-subbox path: Ctrl+Alt+Drag inside a selected parent box toggles intersecting child boxBlocks
  if (excludeMode && normalizedPrev.selectedPositions.length > 0) {
    const startBoxPos = resolveBoxPosFromDomElement(view, startEl)
    const owningSelectedBoxPos =
      startBoxPos !== null
        ? normalizedPrev.selectedPositions.includes(startBoxPos)
          ? startBoxPos
          : findSelectedAncestorBoxPos(doc, normalizedPrev.selectedPositions, startBoxPos)
        : null

    if (owningSelectedBoxPos !== null) {
      const parentNode = doc.nodeAt(owningSelectedBoxPos)
      if (parentNode?.type.name === 'boxBlock') {
        const hitChildBoxPositions: number[] = []
        parentNode.descendants((child, relPos) => {
          if (child.type.name === 'boxBlock') {
            const absPos = owningSelectedBoxPos + 1 + relPos
            const hitRect = getNodeHitRect(view, absPos, child)
            if (hitRect && rectsIntersect(rect, hitRect)) {
              hitChildBoxPositions.push(absPos)
              return false
            }
          }
          return true
        })

        if (hitChildBoxPositions.length > 0) {
          const excludedSet = new Set(normalizedPrev.excludedPositions)
          for (const childPos of hitChildBoxPositions) {
            if (excludedSet.has(childPos)) excludedSet.delete(childPos)
            else excludedSet.add(childPos)
          }
          return normalizeMultiSelectState(doc, {
            selectedPositions: normalizedPrev.selectedPositions,
            excludedPositions: Array.from(excludedSet),
            anchorPos: normalizedPrev.anchorPos,
          })
        }
      }
    }
  }

  // Determine lasso container scope
  let scopeContainerPos: number | null = null
  const insideContent = startEl?.closest('.box-block-content') as HTMLElement | null
  if (insideContent && view.dom.contains(insideContent)) {
    const contentBoxPos = resolveBoxPosFromDomElement(view, insideContent)
    if (contentBoxPos !== null) {
      const parentContainer = getParentBoxPos(doc, contentBoxPos)
      const siblings = getDirectChildrenPositions(doc, parentContainer)
      const hitsOtherSibling = siblings.some((sib) => {
        if (sib.pos === contentBoxPos) return false
        const sibRect = getNodeHitRect(view, sib.pos, sib.node)
        return Boolean(sibRect && rectsIntersect(rect, sibRect))
      })
      scopeContainerPos = hitsOtherSibling ? parentContainer : contentBoxPos
    }
  } else {
    const startBoxPos = resolveBoxPosFromDomElement(view, startEl)
    if (startBoxPos !== null) {
      scopeContainerPos = getParentBoxPos(doc, startBoxPos)
    }
  }

  const candidates = getSelectableCandidatesInContainer(doc, scopeContainerPos)
  const hits: number[] = []
  for (const item of candidates) {
    const hitRect = getNodeHitRect(view, item.pos, item.node)
    if (hitRect && rectsIntersect(rect, hitRect)) {
      hits.push(item.pos)
    }
  }

  if (mode === 'replace') {
    return normalizeMultiSelectState(doc, {
      selectedPositions: hits,
      excludedPositions: [],
      anchorPos: hits[0] ?? null,
    })
  }

  const selectedSet = new Set(normalizedPrev.selectedPositions)
  for (const pos of hits) {
    if (selectedSet.has(pos)) selectedSet.delete(pos)
    else selectedSet.add(pos)
  }
  return normalizeMultiSelectState(doc, {
    selectedPositions: Array.from(selectedSet),
    excludedPositions: normalizedPrev.excludedPositions,
    anchorPos: hits[0] ?? normalizedPrev.anchorPos,
  })
}

export function collectExcludedBlockIds(
  doc: ProseMirrorNode,
  excludedPositions: number[]
): Set<string> {
  const ids = new Set<string>()
  for (const pos of excludedPositions) {
    const node = doc.nodeAt(pos)
    if (node?.type.name === 'boxBlock') {
      const blockId = typeof node.attrs.blockId === 'string' ? node.attrs.blockId : ''
      if (blockId) ids.add(blockId)
    }
  }
  return ids
}

export function stripExcludedSubBoxesFromJson(
  nodeJSON: Record<string, any>,
  excludedBlockIds: Set<string>
): Record<string, any> {
  if (excludedBlockIds.size === 0) return nodeJSON

  const clone = (raw: Record<string, any>): Record<string, any> => {
    const out: Record<string, any> = { ...raw }
    if (raw.attrs && typeof raw.attrs === 'object') {
      out.attrs = { ...raw.attrs }
    }
    if (Array.isArray(raw.content)) {
      const nextContent: any[] = []
      for (const child of raw.content) {
        if (!child || typeof child !== 'object') {
          nextContent.push(child)
          continue
        }
        if (child.type === 'boxBlock') {
          const childId = typeof child.attrs?.blockId === 'string' ? child.attrs.blockId : ''
          if (childId && excludedBlockIds.has(childId)) {
            continue
          }
        }
        nextContent.push(clone(child))
      }
      if (raw.type === 'boxBlock' && nextContent.length === 0) {
        nextContent.push({ type: 'paragraph' })
      }
      out.content = nextContent
    }
    return out
  }

  return clone(nodeJSON)
}

export function collectBoxTagValuesExcluding(
  node: ProseMirrorNode,
  blockValuesMap: Record<string, BlockTagValue[]> | undefined,
  excludedBlockIds: Set<string>
): Record<string, CopiedTagValue[]> {
  const result: Record<string, CopiedTagValue[]> = {}
  if (!blockValuesMap) return result

  const visit = (target: ProseMirrorNode) => {
    if (target.type.name === 'boxBlock') {
      const blockId = typeof target.attrs.blockId === 'string' ? target.attrs.blockId : ''
      if (blockId && excludedBlockIds.has(blockId)) {
        return
      }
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
      if (child.isBlock) visit(child)
    })
  }

  visit(node)
  return result
}

export function collectLiftedExcludedSubBoxes(
  _doc: ProseMirrorNode,
  containerPos: number,
  containerNode: ProseMirrorNode,
  excludedPositions: number[]
): ProseMirrorNode[] {
  if (containerNode.type.name !== 'boxBlock' || excludedPositions.length === 0) return []
  const excludedSet = new Set(excludedPositions)
  const lifted: ProseMirrorNode[] = []

  containerNode.descendants((child, relPos) => {
    if (child.type.name === 'boxBlock') {
      const absPos = containerPos + 1 + relPos
      if (excludedSet.has(absPos)) {
        lifted.push(child)
        return false
      }
    }
    return true
  })

  return lifted
}

/**
 * Remove selected nodes in a single undoable transaction, lifting any excluded
 * descendant boxBlocks in-place and preserving schema invariants.
 */
export function batchRemoveSelectedNodes(
  editor: Editor,
  selectedPositionsArg?: number[],
  excludedPositionsArg?: number[]
): boolean {
  const { state } = editor
  const rawState = selectedPositionsArg
    ? {
        selectedPositions: selectedPositionsArg,
        excludedPositions: excludedPositionsArg ?? [],
        anchorPos: null,
      }
    : getMultiSelectState(state)
  const normalized = normalizeMultiSelectState(state.doc, rawState)
  if (normalized.selectedPositions.length === 0) return false

  editor.view.dispatch(closeHistory(state.tr))
  const liveState = editor.state
  const tr = closeHistory(liveState.tr)
  tr.setMeta('blockExplicitlyRemoved', true)
  tr.setMeta(multiSelectPluginKey, { type: 'clear' } satisfies MultiSelectMetaAction)

  const paragraphType = liveState.schema.nodes.paragraph
  const boxType = liveState.schema.nodes.boxBlock
  let lastFocusPos = 0

  // Process in descending order so earlier positions remain valid against original doc
  for (let i = normalized.selectedPositions.length - 1; i >= 0; i--) {
    const pos = normalized.selectedPositions[i]
    const node = liveState.doc.nodeAt(pos)
    if (!node) continue

    const lifted = collectLiftedExcludedSubBoxes(
      liveState.doc,
      pos,
      node,
      normalized.excludedPositions
    )
    const mappedStart = tr.mapping.map(pos, 1)
    const mappedEnd = tr.mapping.map(pos + node.nodeSize, -1)

    if (lifted.length > 0) {
      tr.replaceWith(mappedStart, mappedEnd, lifted)
      lastFocusPos = mappedStart
      continue
    }

    const $mapped = tr.doc.resolve(mappedStart)
    if ($mapped.depth === 0) {
      let topBoxCount = 0
      for (let c = 0; c < tr.doc.childCount; c++) {
        if (tr.doc.child(c).type.name === 'boxBlock') topBoxCount += 1
      }
      if (node.type.name === 'boxBlock' && topBoxCount <= 1 && boxType && paragraphType) {
        const emptyBox = boxType.create({ width: 100, collapsed: false }, paragraphType.create())
        tr.replaceWith(mappedStart, mappedEnd, emptyBox)
        lastFocusPos = mappedStart + 2
      } else {
        tr.delete(mappedStart, mappedEnd)
        lastFocusPos = mappedStart
      }
    } else {
      lastFocusPos = deleteNodeAndPruneEmptyLists(tr, mappedStart, mappedEnd, paragraphType)
    }
  }

  const safePos = Math.min(Math.max(0, lastFocusPos), tr.doc.content.size)
  tr.setSelection(TextSelection.near(tr.doc.resolve(safePos)))
  editor.view.dispatch(tr.scrollIntoView())
  return true
}

function collectEffectiveTextRanges(
  doc: ProseMirrorNode,
  selectedPositions: number[],
  excludedPositions: number[]
): Array<{ from: number; to: number; node: ProseMirrorNode }> {
  const excludedSet = new Set(excludedPositions)
  const ranges: Array<{ from: number; to: number; node: ProseMirrorNode }> = []

  for (const selPos of selectedPositions) {
    const selNode = doc.nodeAt(selPos)
    if (!selNode) continue
    selNode.descendants((child, relPos) => {
      const absPos = selPos + 1 + relPos
      if (child.type.name === 'boxBlock' && excludedSet.has(absPos)) {
        return false
      }
      if (child.isText && child.text && child.text.length > 0) {
        ranges.push({ from: absPos, to: absPos + child.nodeSize, node: child })
      }
      return true
    })
  }

  return ranges
}

export function isMarkActiveInMultiSelection(
  state: EditorState,
  selectedPositions: number[],
  excludedPositions: number[],
  markName: string
): boolean {
  const normalized = normalizeMultiSelectState(state.doc, {
    selectedPositions,
    excludedPositions,
    anchorPos: null,
  })
  const markType = state.schema.marks[markName]
  if (!markType) return false
  const ranges = collectEffectiveTextRanges(
    state.doc,
    normalized.selectedPositions,
    normalized.excludedPositions
  )
  if (ranges.length === 0) return false
  return ranges.every((r) => Boolean(markType.isInSet(r.node.marks)))
}

export function batchApplyInlineMark(
  editor: Editor,
  selectedPositions: number[],
  excludedPositions: number[],
  action: InlineMarkAction
): boolean {
  const { state } = editor
  const normalized = normalizeMultiSelectState(state.doc, {
    selectedPositions,
    excludedPositions,
    anchorPos: null,
  })
  if (normalized.selectedPositions.length === 0) return false

  const ranges = collectEffectiveTextRanges(
    state.doc,
    normalized.selectedPositions,
    normalized.excludedPositions
  )
  if (ranges.length === 0) return false

  const tr = state.tr
  tr.setMeta('keepMultiSelect', true)

  if (action.type === 'toggleMark') {
    const markType = state.schema.marks[action.mark]
    if (!markType) return false
    const active = ranges.every((r) => Boolean(markType.isInSet(r.node.marks)))
    for (const r of ranges) {
      if (active) tr.removeMark(r.from, r.to, markType)
      else tr.addMark(r.from, r.to, markType.create())
    }
  } else {
    const textStyleType = state.schema.marks.textStyle
    if (!textStyleType) return false
    const attrKey = action.type
    const nextVal = action.value && action.value.trim() ? action.value.trim() : null

    for (const r of ranges) {
      const existing = textStyleType.isInSet(r.node.marks)
      const nextAttrs: Record<string, any> = { ...(existing?.attrs ?? {}) }
      nextAttrs[attrKey] = nextVal
      const hasAnyValue = Object.values(nextAttrs).some(
        (v) => v !== null && v !== undefined && v !== ''
      )
      if (hasAnyValue) {
        tr.addMark(r.from, r.to, textStyleType.create(nextAttrs))
      } else {
        tr.removeMark(r.from, r.to, textStyleType)
      }
    }
  }

  if (!tr.docChanged) return false
  editor.view.dispatch(tr)
  return true
}

function extractParagraphNodesFromBlock(node: ProseMirrorNode, schema: Schema): ProseMirrorNode[] | null {
  const paragraphType = schema.nodes.paragraph
  if (!paragraphType) return null

  switch (node.type.name) {
    case 'paragraph':
    case 'heading':
      return [paragraphType.create(null, node.content, node.marks)]
    case 'codeBlock': {
      const rawText = node.textContent
      const lines = rawText.split(/\r?\n/)
      return lines.map((line) =>
        line ? paragraphType.create(null, schema.text(line)) : paragraphType.create()
      )
    }
    case 'blockquote': {
      const out: ProseMirrorNode[] = []
      node.forEach((child) => {
        const inner = extractParagraphNodesFromBlock(child, schema)
        if (inner) out.push(...inner)
      })
      return out.length > 0 ? out : [paragraphType.create()]
    }
    case 'bulletList':
    case 'orderedList':
    case 'taskList': {
      const out: ProseMirrorNode[] = []
      node.forEach((item) => {
        item.forEach((child) => {
          const inner = extractParagraphNodesFromBlock(child, schema)
          if (inner) out.push(...inner)
        })
      })
      return out.length > 0 ? out : [paragraphType.create()]
    }
    case 'listItem':
    case 'taskItem': {
      const out: ProseMirrorNode[] = []
      node.forEach((child) => {
        const inner = extractParagraphNodesFromBlock(child, schema)
        if (inner) out.push(...inner)
      })
      return out.length > 0 ? out : [paragraphType.create()]
    }
    default:
      return null
  }
}

function buildConvertedBlockNodes(
  node: ProseMirrorNode,
  target: BatchConvertTarget,
  schema: Schema
): ProseMirrorNode[] | null {
  const paragraphs = extractParagraphNodesFromBlock(node, schema)
  if (!paragraphs) return null

  switch (target) {
    case 'paragraph':
      return paragraphs
    case 'h1':
    case 'h2':
    case 'h3':
    case 'h4': {
      const headingType = schema.nodes.heading
      if (!headingType) return null
      const level = Number(target.slice(1))
      return paragraphs.map((p) => headingType.create({ level }, p.content))
    }
    case 'codeBlock': {
      const codeBlockType = schema.nodes.codeBlock
      if (!codeBlockType) return null
      const joinedText = paragraphs.map((p) => p.textContent).join('\n')
      return [codeBlockType.create(null, joinedText ? schema.text(joinedText) : undefined)]
    }
    case 'blockquote': {
      const blockquoteType = schema.nodes.blockquote
      if (!blockquoteType) return null
      return [blockquoteType.create(null, paragraphs)]
    }
    case 'bulletList': {
      const bulletListType = schema.nodes.bulletList
      const listItemType = schema.nodes.listItem
      if (!bulletListType || !listItemType) return null
      return [
        bulletListType.create(
          null,
          paragraphs.map((p) => listItemType.create(null, p))
        ),
      ]
    }
    case 'orderedList': {
      const orderedListType = schema.nodes.orderedList
      const listItemType = schema.nodes.listItem
      if (!orderedListType || !listItemType) return null
      return [
        orderedListType.create(
          null,
          paragraphs.map((p) => listItemType.create(null, p))
        ),
      ]
    }
    case 'taskList': {
      const taskListType = schema.nodes.taskList
      const taskItemType = schema.nodes.taskItem
      if (!taskListType || !taskItemType) return null
      return [
        taskListType.create(
          null,
          paragraphs.map((p) => taskItemType.create({ checked: false }, p))
        ),
      ]
    }
    default:
      return null
  }
}

/**
 * Convert multiple regular inner blocks into the target block structure.
 * Strictly refuses if ANY selected node is a `boxBlock`.
 */
export function batchConvertInnerBlocks(
  editor: Editor,
  selectedPositions: number[],
  target: BatchConvertTarget
): boolean {
  const { state } = editor
  const normalized = normalizeMultiSelectState(state.doc, {
    selectedPositions,
    excludedPositions: [],
    anchorPos: null,
  })
  if (normalized.selectedPositions.length === 0) return false

  // Strict guard: never convert when any boxBlock is selected
  for (const pos of normalized.selectedPositions) {
    const node = state.doc.nodeAt(pos)
    if (!node || node.type.name === 'boxBlock' || node.type.name === 'dateDivider') {
      return false
    }
  }

  const schema = state.schema
  const hasListItem = normalized.selectedPositions.some((pos) => {
    const node = state.doc.nodeAt(pos)
    return Boolean(node && isListItemType(node.type.name))
  })

  if (hasListItem) {
    type Segment = { nodes: ProseMirrorNode[]; selectMode: 'none' | 'all' | 'listItems' }
    type Unit =
      | { kind: 'block'; from: number; to: number; node: ProseMirrorNode }
      | { kind: 'listContainer'; from: number; to: number; listNode: ProseMirrorNode; selectedChildPositions: Set<number> }

    const listUnits = new Map<number, { kind: 'listContainer'; from: number; to: number; listNode: ProseMirrorNode; selectedChildPositions: Set<number> }>()
    const units: Unit[] = []

    for (const pos of normalized.selectedPositions) {
      const node = state.doc.nodeAt(pos)!
      if (isListItemType(node.type.name)) {
        const $pos = state.doc.resolve(pos)
        if ($pos.depth >= 1 && isListContainerType($pos.parent.type.name)) {
          const listPos = $pos.before($pos.depth)
          let unit = listUnits.get(listPos)
          if (!unit) {
            unit = {
              kind: 'listContainer',
              from: listPos,
              to: listPos + $pos.parent.nodeSize,
              listNode: $pos.parent,
              selectedChildPositions: new Set<number>(),
            }
            listUnits.set(listPos, unit)
            units.push(unit)
          }
          unit.selectedChildPositions.add(pos)
          continue
        }
      }
      units.push({ kind: 'block', from: pos, to: pos + node.nodeSize, node })
    }

    units.sort((a, b) => a.from - b.from)

    const isListTarget =
      target === 'bulletList' || target === 'orderedList' || target === 'taskList'
    const targetListType = isListTarget ? schema.nodes[target] : null

    const unitPlans: Array<{ from: number; to: number; segments: Segment[]; changed: boolean }> = []
    let hasAnyConversion = false

    for (const unit of units) {
      if (unit.kind === 'block') {
        const replacement = buildConvertedBlockNodes(unit.node, target, schema)
        if (replacement) {
          hasAnyConversion = true
          unitPlans.push({
            from: unit.from,
            to: unit.to,
            segments: [{ nodes: replacement, selectMode: 'all' }],
            changed: true,
          })
        } else {
          unitPlans.push({
            from: unit.from,
            to: unit.to,
            segments: [{ nodes: [unit.node], selectMode: 'all' }],
            changed: false,
          })
        }
      } else {
        const segments: Segment[] = []
        let unselectedRun: ProseMirrorNode[] = []
        let selectedRun: ProseMirrorNode[] = []

        const flushUnselected = () => {
          if (unselectedRun.length === 0) return
          segments.push({
            nodes: [unit.listNode.type.create(unit.listNode.attrs, unselectedRun)],
            selectMode: 'none',
          })
          unselectedRun = []
        }

        const flushSelected = () => {
          if (selectedRun.length === 0) return
          if (isListTarget && targetListType) {
            const coercedItems = selectedRun.map((item) =>
              coerceListItemForContainer(item, target, schema)
            )
            segments.push({
              nodes: [targetListType.create(null, coercedItems)],
              selectMode: 'listItems',
            })
            hasAnyConversion = true
          } else {
            const convertedBlocks: ProseMirrorNode[] = []
            for (const item of selectedRun) {
              const res = buildConvertedBlockNodes(item, target, schema)
              if (res) {
                convertedBlocks.push(...res)
                hasAnyConversion = true
              } else {
                convertedBlocks.push(
                  unit.listNode.type.create(unit.listNode.attrs, [item])
                )
              }
            }
            if (convertedBlocks.length > 0) {
              segments.push({ nodes: convertedBlocks, selectMode: 'all' })
            }
          }
          selectedRun = []
        }

        let childOffset = unit.from + 1
        for (let i = 0; i < unit.listNode.childCount; i++) {
          const child = unit.listNode.child(i)
          if (unit.selectedChildPositions.has(childOffset)) {
            flushUnselected()
            selectedRun.push(child)
          } else {
            flushSelected()
            unselectedRun.push(child)
          }
          childOffset += child.nodeSize
        }
        flushUnselected()
        flushSelected()

        unitPlans.push({
          from: unit.from,
          to: unit.to,
          segments,
          changed: true,
        })
      }
    }

    if (!hasAnyConversion) return false

    editor.view.dispatch(closeHistory(state.tr))
    const liveState = editor.state
    const tr = closeHistory(liveState.tr)

    for (let i = unitPlans.length - 1; i >= 0; i--) {
      const plan = unitPlans[i]
      if (!plan.changed) continue
      const allNodes = plan.segments.flatMap((s) => s.nodes)
      tr.replaceWith(plan.from, plan.to, Fragment.from(allNodes))
    }

    const newSelectedPositions: number[] = []
    let delta = 0
    for (const plan of unitPlans) {
      let cursor = plan.from + delta
      let nextSize = 0
      for (const seg of plan.segments) {
        for (const n of seg.nodes) {
          if (seg.selectMode === 'all') {
            newSelectedPositions.push(cursor)
          } else if (seg.selectMode === 'listItems') {
            let itemOffset = 0
            for (let j = 0; j < n.childCount; j++) {
              newSelectedPositions.push(cursor + 1 + itemOffset)
              itemOffset += n.child(j).nodeSize
            }
          }
          cursor += n.nodeSize
          nextSize += n.nodeSize
        }
      }
      delta += nextSize - (plan.to - plan.from)
    }

    tr.setMeta(multiSelectPluginKey, {
      type: 'set',
      selectedPositions: newSelectedPositions,
      excludedPositions: [],
      anchorPos: newSelectedPositions[0] ?? null,
    } satisfies MultiSelectMetaAction)
    tr.setMeta('keepMultiSelect', true)
    editor.view.dispatch(tr)
    return true
  }

  const plan: Array<{ from: number; to: number; replacement: ProseMirrorNode[] | null }> = []
  let hasAnyConversion = false

  for (const pos of normalized.selectedPositions) {
    const node = state.doc.nodeAt(pos)!
    const replacement = buildConvertedBlockNodes(node, target, schema)
    if (replacement) hasAnyConversion = true
    plan.push({ from: pos, to: pos + node.nodeSize, replacement })
  }

  if (!hasAnyConversion) return false

  editor.view.dispatch(closeHistory(state.tr))
  const liveState = editor.state
  const tr = closeHistory(liveState.tr)

  const newSelectedPositions: number[] = []
  // Track replacements from end to start while remembering inserted start positions via mapping
  const insertedSlots: Array<{ posBeforeEdit: number; count: number; nodeSizes: number[] }> = []
  for (let i = plan.length - 1; i >= 0; i--) {
    const item = plan[i]
    if (!item.replacement) {
      insertedSlots.push({
        posBeforeEdit: item.from,
        count: 1,
        nodeSizes: [item.to - item.from],
      })
      continue
    }
    tr.replaceWith(item.from, item.to, Fragment.from(item.replacement))
    insertedSlots.push({
      posBeforeEdit: item.from,
      count: item.replacement.length,
      nodeSizes: item.replacement.map((n) => n.nodeSize),
    })
  }

  // Recompute positions in final doc by walking ascending plan entries via tr.mapping
  let delta = 0
  for (let i = 0; i < plan.length; i++) {
    const item = plan[i]
    const finalStart = item.from + delta
    if (!item.replacement) {
      newSelectedPositions.push(finalStart)
    } else {
      let cursor = finalStart
      for (const n of item.replacement) {
        newSelectedPositions.push(cursor)
        cursor += n.nodeSize
      }
      const nextSize = item.replacement.reduce((sum, n) => sum + n.nodeSize, 0)
      delta += nextSize - (item.to - item.from)
    }
  }

  tr.setMeta(multiSelectPluginKey, {
    type: 'set',
    selectedPositions: newSelectedPositions,
    excludedPositions: [],
    anchorPos: newSelectedPositions[0] ?? null,
  } satisfies MultiSelectMetaAction)
  tr.setMeta('keepMultiSelect', true)
  editor.view.dispatch(tr)
  return true
}

/**
 * Wrap all selected sibling nodes into ONE new parent `boxBlock`, lifting any
 * excluded sub-boxes in-place at the original level.
 */
export function batchWrapSelectedInBox(
  editor: Editor,
  selectedPositionsArg?: number[],
  excludedPositionsArg?: number[]
): boolean {
  const { state } = editor
  const rawState = selectedPositionsArg
    ? {
        selectedPositions: selectedPositionsArg,
        excludedPositions: excludedPositionsArg ?? [],
        anchorPos: null,
      }
    : getMultiSelectState(state)
  const normalized = normalizeMultiSelectState(state.doc, rawState)
  if (normalized.selectedPositions.length === 0) return false

  const boxType = state.schema.nodes.boxBlock
  const paragraphType = state.schema.nodes.paragraph
  if (!boxType || !paragraphType) return false

  const excludedIds = collectExcludedBlockIds(state.doc, normalized.excludedPositions)
  const rawItems: Array<{ node: ProseMirrorNode; sourceListType?: ListContainerTypeName | null }> = []
  const liftedByIndex = new Map<number, ProseMirrorNode[]>()

  for (let i = 0; i < normalized.selectedPositions.length; i++) {
    const pos = normalized.selectedPositions[i]
    const node = state.doc.nodeAt(pos)
    if (!node) continue
    const lifted = collectLiftedExcludedSubBoxes(
      state.doc,
      pos,
      node,
      normalized.excludedPositions
    )
    const sourceListType = isListItemType(node.type.name)
      ? getParentListTypeName(state.doc, pos)
      : undefined
    if (lifted.length > 0) {
      liftedByIndex.set(i, lifted)
      const strippedJson = stripExcludedSubBoxesFromJson(
        node.toJSON() as Record<string, any>,
        excludedIds
      )
      rawItems.push({ node: state.schema.nodeFromJSON(strippedJson), sourceListType })
    } else {
      rawItems.push({ node, sourceListType })
    }
  }

  if (rawItems.length === 0) return false
  const childrenForNewBox = wrapListItemsForBlockContainer(rawItems, state.schema)
  const newBox = boxType.create({ width: 100, collapsed: false }, childrenForNewBox)

  editor.view.dispatch(closeHistory(state.tr))
  const liveState = editor.state
  const tr = closeHistory(liveState.tr)
  tr.setMeta('blockExplicitlyRemoved', true)

  const firstPos = normalized.selectedPositions[0]
  const outerListDepth = findOutermostListDepthInBox(liveState.doc, firstPos)
  const enclosingCol = findEnclosingColumnLayout(liveState.doc.resolve(firstPos))
  let newBoxFinalPos = firstPos

  if (outerListDepth !== null || enclosingCol !== null) {
    const hoistEnd = enclosingCol
      ? enclosingCol.layoutPos + enclosingCol.layoutNode.nodeSize
      : liveState.doc.resolve(firstPos).after(outerListDepth!)
    const allLifted: ProseMirrorNode[] = []
    for (let i = 0; i < normalized.selectedPositions.length; i++) {
      const lifted = liftedByIndex.get(i)
      if (lifted && lifted.length > 0) allLifted.push(...lifted)
    }

    for (let i = normalized.selectedPositions.length - 1; i >= 0; i--) {
      const pos = normalized.selectedPositions[i]
      const node = liveState.doc.nodeAt(pos)
      if (!node) continue
      const lifted = liftedByIndex.get(i) ?? []
      const mappedStart = tr.mapping.map(pos, 1)
      const mappedEnd = tr.mapping.map(pos + node.nodeSize, -1)
      if (lifted.length > 0) {
        tr.replaceWith(mappedStart, mappedEnd, lifted)
      } else {
        deleteNodeAndPruneEmptyLists(tr, mappedStart, mappedEnd, paragraphType)
      }
    }

    let insertPos = Math.min(tr.mapping.map(hoistEnd, 1), tr.doc.content.size)
    let $ins = tr.doc.resolve(insertPos)
    const insOuterListDepth = findOutermostListDepthInBox(tr.doc, insertPos)
    if (insOuterListDepth !== null) {
      insertPos = Math.min($ins.after(insOuterListDepth), tr.doc.content.size)
      $ins = tr.doc.resolve(insertPos)
    }
    const insCol = findEnclosingColumnLayout($ins)
    if (insCol !== null) {
      insertPos = Math.min(insCol.layoutPos + insCol.layoutNode.nodeSize, tr.doc.content.size)
      $ins = tr.doc.resolve(insertPos)
    }

    if (
      $ins.parent.type.name === 'boxBlock' &&
      $ins.parent.childCount === 1 &&
      $ins.parent.firstChild?.type.name === 'paragraph' &&
      $ins.parent.firstChild.content.size === 0
    ) {
      tr.replaceWith($ins.start(), $ins.end(), [newBox, ...allLifted])
      newBoxFinalPos = $ins.start()
    } else {
      tr.insert(insertPos, Fragment.from([newBox, ...allLifted]))
      newBoxFinalPos = insertPos
    }
  } else {
    for (let i = normalized.selectedPositions.length - 1; i >= 0; i--) {
      const pos = normalized.selectedPositions[i]
      const node = liveState.doc.nodeAt(pos)
      if (!node) continue
      const lifted = liftedByIndex.get(i) ?? []
      const mappedStart = tr.mapping.map(pos, 1)
      const mappedEnd = tr.mapping.map(pos + node.nodeSize, -1)

      if (i === 0) {
        tr.replaceWith(mappedStart, mappedEnd, [newBox, ...lifted])
        newBoxFinalPos = mappedStart
      } else if (lifted.length > 0) {
        tr.replaceWith(mappedStart, mappedEnd, lifted)
      } else {
        deleteNodeAndPruneEmptyLists(tr, mappedStart, mappedEnd, paragraphType)
      }
    }
  }

  tr.setMeta(multiSelectPluginKey, {
    type: 'set',
    selectedPositions: [newBoxFinalPos],
    excludedPositions: [],
    anchorPos: newBoxFinalPos,
  } satisfies MultiSelectMetaAction)
  tr.setMeta('keepMultiSelect', true)
  const safeCursor = Math.min(newBoxFinalPos + 2, tr.doc.content.size)
  tr.setSelection(TextSelection.near(tr.doc.resolve(safeCursor), 1))
  editor.view.dispatch(tr.scrollIntoView())
  return true
}

export function batchSetBoxesCollapsed(
  editor: Editor,
  selectedPositions: number[],
  collapsed: boolean
): boolean {
  const { state } = editor
  const normalized = normalizeMultiSelectState(state.doc, {
    selectedPositions,
    excludedPositions: [],
    anchorPos: null,
  })
  if (normalized.selectedPositions.length === 0) return false

  const tr = state.tr
  let changed = false
  for (const pos of normalized.selectedPositions) {
    const node = state.doc.nodeAt(pos)
    if (node?.type.name === 'boxBlock' && Boolean(node.attrs.collapsed) !== collapsed) {
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, collapsed })
      changed = true
    }
  }
  if (!changed) return false
  tr.setMeta('keepMultiSelect', true)
  tr.setMeta('skipAutoDateDivider', true)
  editor.view.dispatch(tr)
  return true
}

export function batchSetNodesBackgroundColor(
  editor: Editor,
  selectedPositions: number[],
  backgroundColor: string | null,
  scope: 'boxBlock' | 'innerBlock' = 'innerBlock'
): boolean {
  const { state } = editor
  const normalized = normalizeMultiSelectState(state.doc, {
    selectedPositions,
    excludedPositions: [],
    anchorPos: null,
  })
  if (normalized.selectedPositions.length === 0) return false

  const nextVal =
    typeof backgroundColor === 'string' && backgroundColor.trim()
      ? backgroundColor.trim()
      : null
  const tr = state.tr
  let changed = false

  for (const pos of normalized.selectedPositions) {
    const node = state.doc.nodeAt(pos)
    if (!node) continue
    const matches =
      scope === 'boxBlock'
        ? node.type.name === 'boxBlock'
        : supportsBlockBackgroundColor(node.type.name)
    if (!matches) continue
    const currentVal =
      typeof node.attrs.backgroundColor === 'string' && node.attrs.backgroundColor.trim()
        ? node.attrs.backgroundColor.trim()
        : null
    if (currentVal === nextVal) continue
    tr.setNodeMarkup(pos, undefined, {
      ...node.attrs,
      backgroundColor: nextVal,
      ...(scope === 'boxBlock' ? { updatedAt: Date.now() } : {}),
    })
    changed = true
  }

  if (!changed) return false
  tr.setMeta('keepMultiSelect', true)
  tr.setMeta('skipAutoDateDivider', true)
  editor.view.dispatch(tr)
  return true
}

export function MultiSelect() {
  return Extension.create({
    name: 'multiSelect',
    priority: 950,

    addKeyboardShortcuts() {
      return {
        Escape: () => {
          const ms = getMultiSelectState(this.editor.state)
          if (ms.selectedPositions.length === 0 && ms.excludedPositions.length === 0) return false
          clearMultiSelect(this.editor)
          return true
        },
        Backspace: () => {
          const ms = getMultiSelectState(this.editor.state)
          if (ms.selectedPositions.length === 0) return false
          return batchRemoveSelectedNodes(this.editor, ms.selectedPositions, ms.excludedPositions)
        },
        Delete: () => {
          const ms = getMultiSelectState(this.editor.state)
          if (ms.selectedPositions.length === 0) return false
          return batchRemoveSelectedNodes(this.editor, ms.selectedPositions, ms.excludedPositions)
        },
        'Mod-b': () => {
          const ms = getMultiSelectState(this.editor.state)
          if (ms.selectedPositions.length === 0) return false
          return batchApplyInlineMark(this.editor, ms.selectedPositions, ms.excludedPositions, {
            type: 'toggleMark',
            mark: 'bold',
          })
        },
        'Mod-i': () => {
          const ms = getMultiSelectState(this.editor.state)
          if (ms.selectedPositions.length === 0) return false
          return batchApplyInlineMark(this.editor, ms.selectedPositions, ms.excludedPositions, {
            type: 'toggleMark',
            mark: 'italic',
          })
        },
        'Mod-u': () => {
          const ms = getMultiSelectState(this.editor.state)
          if (ms.selectedPositions.length === 0) return false
          return batchApplyInlineMark(this.editor, ms.selectedPositions, ms.excludedPositions, {
            type: 'toggleMark',
            mark: 'underline',
          })
        },
      }
    },

    addProseMirrorPlugins() {
      return [
        new Plugin<MultiSelectState>({
          key: multiSelectPluginKey,
          state: {
            init: () => EMPTY_MULTI_SELECT_STATE,
            apply(tr: Transaction, prev: MultiSelectState, _oldState: EditorState, newState: EditorState) {
              const meta = tr.getMeta(multiSelectPluginKey) as MultiSelectMetaAction | undefined
              if (meta) {
                if (meta.type === 'clear') return EMPTY_MULTI_SELECT_STATE
                return normalizeMultiSelectState(newState.doc, {
                  selectedPositions: meta.selectedPositions,
                  excludedPositions: meta.excludedPositions ?? [],
                  anchorPos: meta.anchorPos ?? null,
                })
              }

              if (prev.selectedPositions.length === 0 && prev.excludedPositions.length === 0) {
                return prev
              }

              const keep = Boolean(tr.getMeta('keepMultiSelect'))
              const isHistory = Boolean(tr.getMeta('history$'))

              if (tr.docChanged) {
                if (!keep && tr.selectionSet && !isHistory) {
                  return EMPTY_MULTI_SELECT_STATE
                }
                const remapList = (positions: number[]) =>
                  positions
                    .map((p) => {
                      const res = tr.mapping.mapResult(p, 1)
                      return res.deleted ? -1 : res.pos
                    })
                    .filter((p) => p >= 0)

                const mappedAnchor =
                  prev.anchorPos !== null
                    ? (() => {
                        const r = tr.mapping.mapResult(prev.anchorPos, 1)
                        return r.deleted ? null : r.pos
                      })()
                    : null

                return normalizeMultiSelectState(newState.doc, {
                  selectedPositions: remapList(prev.selectedPositions),
                  excludedPositions: remapList(prev.excludedPositions),
                  anchorPos: mappedAnchor,
                })
              }

              if (tr.selectionSet && !keep) {
                const isNodeOrRangeSel =
                  tr.selection instanceof NodeSelection ||
                  tr.selection.constructor?.name === 'NodeRangeSelection'
                if (
                  isNodeOrRangeSel &&
                  isPosCoveredByMultiSelect(newState.doc, prev, tr.selection.from)
                ) {
                  return prev
                }
                return EMPTY_MULTI_SELECT_STATE
              }

              return prev
            },
          },
          props: {
            decorations(state: EditorState) {
              const ms = getMultiSelectState(state)
              if (ms.selectedPositions.length === 0 && ms.excludedPositions.length === 0) {
                return DecorationSet.empty
              }
              const decos: Decoration[] = []
              for (const pos of ms.selectedPositions) {
                const node = state.doc.nodeAt(pos)
                if (node) {
                  decos.push(
                    Decoration.node(pos, pos + node.nodeSize, {
                      class: 'multi-selected-node',
                    })
                  )
                }
              }
              for (const pos of ms.excludedPositions) {
                const node = state.doc.nodeAt(pos)
                if (node) {
                  decos.push(
                    Decoration.node(pos, pos + node.nodeSize, {
                      class: 'multi-excluded-node',
                    })
                  )
                }
              }
              return DecorationSet.create(state.doc, decos)
            },
          },
        }),
      ]
    },
  })
}
