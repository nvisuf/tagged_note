import type { Editor } from '@tiptap/core'
import { Fragment, type Node as ProseMirrorNode, type ResolvedPos } from '@tiptap/pm/model'
import { closeHistory } from '@tiptap/pm/history'
import { TextSelection, type Transaction } from '@tiptap/pm/state'
import {
  deleteNodeAndPruneEmptyLists,
  isListContainerType,
  wrapListItemsForBlockContainer,
  type ListContainerTypeName,
} from '../list-helpers'
import { multiSelectPluginKey } from './MultiSelect'

export const MAX_COLUMNS = 6
export const MIN_COLUMN_WIDTH = 12
export const COLUMN_SNAP_TARGETS = [25, 33.33, 50, 66.67, 75] as const
export const COLUMN_SNAP_THRESHOLD = 1.5

export type ColumnDropTarget =
  | { kind: 'wrap-block'; targetPos: number; side: 'left' | 'right' }
  | { kind: 'add-column'; layoutPos: number; insertColIndex: number }

export interface EnclosingColumnLayoutInfo {
  layoutDepth: number
  layoutPos: number
  layoutNode: ProseMirrorNode
  columnDepth: number
  columnPos: number
  columnIndex: number
}

const DISALLOWED_COLUMN_TYPES = new Set(['boxBlock', 'columnLayout', 'column', 'dateDivider'])

export function roundColumnWidth(n: number): number {
  if (!Number.isFinite(n)) return 0
  return Math.round(n * 100) / 100
}

export function equalizeWidths(count: number): number[] {
  if (count <= 0) return []
  if (count === 1) return [100]
  const base = roundColumnWidth(100 / count)
  const widths: number[] = []
  let sum = 0
  for (let i = 0; i < count - 1; i++) {
    widths.push(base)
    sum += base
  }
  widths.push(roundColumnWidth(100 - sum))
  return widths
}

export function normalizeColumnWidths(
  rawWidths: Array<number | null | undefined>,
  count: number
): number[] {
  if (count <= 0) return []
  if (count === 1) return [100]

  const minAllowed = Math.min(MIN_COLUMN_WIDTH, roundColumnWidth(100 / count))
  const fallback = 100 / count

  let values = Array.from({ length: count }, (_, i) => {
    const raw = rawWidths[i]
    return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : fallback
  })

  // Scale proportionally to 100
  const initialTotal = values.reduce((a, b) => a + b, 0)
  if (initialTotal <= 0) {
    return equalizeWidths(count)
  }
  values = values.map((v) => (v / initialTotal) * 100)

  // Enforce minimum width iteratively while distributing deficit from unlocked columns
  const locked = new Array<boolean>(count).fill(false)
  for (let iter = 0; iter < count; iter++) {
    let deficit = 0
    let unlockedSum = 0
    let changed = false

    for (let i = 0; i < count; i++) {
      if (locked[i]) continue
      if (values[i] < minAllowed) {
        deficit += minAllowed - values[i]
        values[i] = minAllowed
        locked[i] = true
        changed = true
      } else {
        unlockedSum += values[i]
      }
    }

    if (!changed || deficit <= 0) break
    if (unlockedSum <= 0) {
      return equalizeWidths(count)
    }
    for (let i = 0; i < count; i++) {
      if (!locked[i]) {
        values[i] -= (values[i] / unlockedSum) * deficit
      }
    }
  }

  // Round to 2 decimals and fix rounding drift on last column (while keeping >= minAllowed)
  const rounded = values.map((v) => roundColumnWidth(v))
  let sumExceptLast = 0
  for (let i = 0; i < count - 1; i++) {
    sumExceptLast += rounded[i]
  }
  rounded[count - 1] = roundColumnWidth(100 - sumExceptLast)

  if (rounded[count - 1] < minAllowed) {
    // Borrow remainder from the widest earlier column
    let borrow = roundColumnWidth(minAllowed - rounded[count - 1])
    rounded[count - 1] = minAllowed
    for (let i = count - 2; i >= 0 && borrow > 0; i--) {
      const avail = roundColumnWidth(rounded[i] - minAllowed)
      if (avail > 0) {
        const take = Math.min(avail, borrow)
        rounded[i] = roundColumnWidth(rounded[i] - take)
        borrow = roundColumnWidth(borrow - take)
      }
    }
  }

  return rounded
}

export function computeWidthsAfterColumnInsert(
  existingWidths: number[],
  insertIndex: number
): number[] {
  const k = existingWidths.length
  if (k <= 0) return [100]
  const newCount = k + 1
  const clampedIndex = Math.max(0, Math.min(k, insertIndex))
  const normExisting = normalizeColumnWidths(existingWidths, k)
  const newW = roundColumnWidth(100 / newCount)
  const scale = (100 - newW) / 100
  const scaled = normExisting.map((w) => roundColumnWidth(w * scale))
  scaled.splice(clampedIndex, 0, newW)
  return normalizeColumnWidths(scaled, newCount)
}

export function computeResizedAdjacentWidths(
  startLeft: number,
  startRight: number,
  deltaPercent: number,
  colCount: number,
  disableSnap = false
): { left: number; right: number } {
  const pairSum = roundColumnWidth(startLeft + startRight)
  const minAllowed = Math.min(MIN_COLUMN_WIDTH, roundColumnWidth(pairSum / 2))
  const maxLeft = roundColumnWidth(pairSum - minAllowed)

  let left = Math.min(maxLeft, Math.max(minAllowed, startLeft + deltaPercent))

  if (!disableSnap && colCount >= 2) {
    const equalTarget = 100 / colCount
    const candidates: number[] = [equalTarget, ...COLUMN_SNAP_TARGETS]
    let bestTarget: number | null = null
    let bestDist = COLUMN_SNAP_THRESHOLD

    for (const target of candidates) {
      if (target < minAllowed || target > maxLeft) continue
      const dist = Math.abs(left - target)
      if (dist <= bestDist) {
        bestDist = dist
        bestTarget = target
      }
    }

    if (bestTarget !== null) {
      left = roundColumnWidth(bestTarget)
    } else {
      left = roundColumnWidth(left)
    }
  } else {
    left = roundColumnWidth(left)
  }

  left = Math.min(maxLeft, Math.max(minAllowed, left))
  const right = roundColumnWidth(pairSum - left)
  return { left, right }
}

export function isDisallowedInColumn(typeName: string): boolean {
  return DISALLOWED_COLUMN_TYPES.has(typeName)
}

export function findEnclosingColumnLayout($pos: ResolvedPos): EnclosingColumnLayoutInfo | null {
  let columnDepth: number | null = null
  for (let d = $pos.depth; d >= 1; d--) {
    const name = $pos.node(d).type.name
    if (name === 'column' && columnDepth === null) {
      columnDepth = d
    } else if (name === 'columnLayout' && columnDepth !== null) {
      const layoutNode = $pos.node(d)
      const layoutPos = $pos.before(d)
      const columnPos = $pos.before(columnDepth)
      const columnIndex = $pos.index(d)
      return {
        layoutDepth: d,
        layoutPos,
        layoutNode,
        columnDepth,
        columnPos,
        columnIndex,
      }
    } else if (name === 'boxBlock') {
      break
    }
  }
  return null
}

export function isPosInsideColumn(doc: ProseMirrorNode, pos: number): boolean {
  if (!Number.isInteger(pos) || pos < 0 || pos >= doc.content.size) return false
  const $pos = doc.resolve(pos)
  return findEnclosingColumnLayout($pos) !== null
}

function getColumnChildRange(
  layoutNode: ProseMirrorNode,
  layoutPos: number,
  colIndex: number
): { pos: number; end: number; node: ProseMirrorNode } | null {
  if (colIndex < 0 || colIndex >= layoutNode.childCount) return null
  let offset = layoutPos + 1
  for (let i = 0; i < layoutNode.childCount; i++) {
    const child = layoutNode.child(i)
    if (i === colIndex) {
      return { pos: offset, end: offset + child.nodeSize, node: child }
    }
    offset += child.nodeSize
  }
  return null
}

/**
 * Flatten all children from a columnLayout node in visual order.
 */
function flattenColumnLayoutChildren(layoutNode: ProseMirrorNode): ProseMirrorNode[] {
  const out: ProseMirrorNode[] = []
  layoutNode.forEach((col) => {
    if (col.type.name === 'column') {
      col.forEach((child) => {
        if (child.type.name === 'columnLayout') {
          out.push(...flattenColumnLayoutChildren(child))
        } else {
          out.push(child)
        }
      })
    } else {
      out.push(col)
    }
  })
  return out
}

function hasValidNormalizedWidths(layoutNode: ProseMirrorNode): boolean {
  const count = layoutNode.childCount
  if (count < 2) return true
  const minAllowed = Math.min(MIN_COLUMN_WIDTH, roundColumnWidth(100 / count))
  let sum = 0
  for (let i = 0; i < count; i++) {
    const w = layoutNode.child(i).attrs?.width
    if (typeof w !== 'number' || !Number.isFinite(w) || w <= 0) return false
    if (w < minAllowed - 0.05) return false
    sum += w
  }
  return Math.abs(sum - 100) <= 0.05
}

/**
 * Normalize columnLayout invariants in a transaction (up to 10 passes):
 * 1. Flatten any columnLayout nested inside a column.
 * 2. Lift any boxBlock directly inside a column out right after the enclosing columnLayout.
 * 3. Delete empty columnLayouts (replacing an emptied parent boxBlock with a paragraph).
 * 4. Dissolve 1-column columnLayouts back into normal blocks while preserving selection.
 * 5. Normalize invalid/unbalanced widths on 2+ column layouts so they sum to 100.
 */
export function normalizeColumnLayoutsInTransaction(tr: Transaction): boolean {
  let modified = false
  const paragraphType = tr.doc.type.schema.nodes.paragraph

  for (let pass = 0; pass < 10; pass++) {
    let passChanged = false

    // 1. Nested columnLayout inside a column -> flatten directly into outer column
    let nestedLayout: { pos: number; node: ProseMirrorNode } | null = null
    tr.doc.descendants((node, pos) => {
      if (nestedLayout) return false
      if (node.type.name === 'columnLayout') {
        const $pos = tr.doc.resolve(pos)
        for (let d = $pos.depth; d >= 1; d--) {
          if ($pos.node(d).type.name === 'column') {
            nestedLayout = { pos, node }
            return false
          }
          if ($pos.node(d).type.name === 'boxBlock') break
        }
      }
      return true
    })
    if (nestedLayout) {
      const { pos, node } = nestedLayout as { pos: number; node: ProseMirrorNode }
      const flattened = flattenColumnLayoutChildren(node)
      if (flattened.length > 0) {
        tr.replaceWith(pos, pos + node.nodeSize, Fragment.from(flattened))
      } else if (paragraphType) {
        tr.replaceWith(pos, pos + node.nodeSize, paragraphType.create())
      } else {
        tr.delete(pos, pos + node.nodeSize)
      }
      modified = true
      passChanged = true
      continue
    }

    // 2. boxBlock directly inside a column -> lift out right after the enclosing columnLayout
    let strayBox: {
      boxPos: number
      boxNode: ProseMirrorNode
      colPos: number
      colNode: ProseMirrorNode
      layoutEndPos: number
    } | null = null
    tr.doc.descendants((node, pos) => {
      if (strayBox) return false
      if (node.type.name === 'boxBlock') {
        const $pos = tr.doc.resolve(pos)
        if ($pos.parent.type.name === 'column') {
          const info = findEnclosingColumnLayout($pos)
          if (info) {
            strayBox = {
              boxPos: pos,
              boxNode: node,
              colPos: info.columnPos,
              colNode: $pos.parent,
              layoutEndPos: info.layoutPos + info.layoutNode.nodeSize,
            }
            return false
          }
        }
      }
      return true
    })
    if (strayBox) {
      const { boxPos, boxNode, colPos, colNode, layoutEndPos } = strayBox as {
        boxPos: number
        boxNode: ProseMirrorNode
        colPos: number
        colNode: ProseMirrorNode
        layoutEndPos: number
      }
      if (colNode.childCount === 1) {
        tr.delete(colPos, colPos + colNode.nodeSize)
      } else {
        tr.delete(boxPos, boxPos + boxNode.nodeSize)
      }
      const insertPos = Math.min(tr.mapping.map(layoutEndPos, 1), tr.doc.content.size)
      tr.insert(insertPos, boxNode)
      modified = true
      passChanged = true
      continue
    }

    // 3. Empty columnLayout -> delete it
    let emptyLayout: { pos: number; node: ProseMirrorNode } | null = null
    tr.doc.descendants((node, pos) => {
      if (emptyLayout) return false
      if (node.type.name === 'columnLayout' && node.childCount === 0) {
        emptyLayout = { pos, node }
        return false
      }
      return true
    })
    if (emptyLayout) {
      const { pos, node } = emptyLayout as { pos: number; node: ProseMirrorNode }
      const $pos = tr.doc.resolve(pos)
      if ($pos.parent.type.name === 'boxBlock' && $pos.parent.childCount === 1 && paragraphType) {
        tr.replaceWith(pos, pos + node.nodeSize, paragraphType.create())
      } else {
        tr.delete(pos, pos + node.nodeSize)
      }
      modified = true
      passChanged = true
      continue
    }

    // 4. Single-column columnLayout -> dissolve back into normal blocks
    let singleLayout: { pos: number; node: ProseMirrorNode } | null = null
    tr.doc.descendants((node, pos) => {
      if (singleLayout) return false
      if (node.type.name === 'columnLayout' && node.childCount === 1) {
        singleLayout = { pos, node }
        return false
      }
      return true
    })
    if (singleLayout) {
      const { pos, node } = singleLayout as { pos: number; node: ProseMirrorNode }
      const onlyCol = node.firstChild!
      const colStart = pos + 2
      const colEnd = pos + 2 + onlyCol.content.size
      const prevAnchor = tr.selection.anchor
      const prevHead = tr.selection.head
      const selWasInside = prevAnchor >= colStart && prevAnchor <= colEnd && prevHead >= colStart && prevHead <= colEnd

      const content =
        onlyCol.type.name === 'column' ? onlyCol.content : Fragment.from(onlyCol)
      tr.replaceWith(pos, pos + node.nodeSize, content)

      if (selWasInside) {
        const nextAnchor = Math.min(Math.max(0, prevAnchor - 2), tr.doc.content.size)
        const nextHead = Math.min(Math.max(0, prevHead - 2), tr.doc.content.size)
        try {
          tr.setSelection(TextSelection.create(tr.doc, nextAnchor, nextHead))
        } catch {
          tr.setSelection(TextSelection.near(tr.doc.resolve(nextAnchor), 1))
        }
      }

      modified = true
      passChanged = true
      continue
    }

    // 5. Normalize invalid/unbalanced widths on 2+ column layouts
    let widthFixed = false
    tr.doc.descendants((node, pos) => {
      if (node.type.name === 'columnLayout' && node.childCount >= 2) {
        if (!hasValidNormalizedWidths(node)) {
          const rawWidths: Array<number | null | undefined> = []
          for (let i = 0; i < node.childCount; i++) {
            rawWidths.push(node.child(i).attrs?.width as number | null | undefined)
          }
          const normalized = normalizeColumnWidths(rawWidths, node.childCount)
          let offset = pos + 1
          for (let i = 0; i < node.childCount; i++) {
            const col = node.child(i)
            if (col.attrs?.width !== normalized[i]) {
              tr.setNodeMarkup(offset, undefined, { ...col.attrs, width: normalized[i] })
              widthFixed = true
            }
            offset += col.nodeSize
          }
        }
        return false
      }
      return true
    })
    if (widthFixed) {
      modified = true
      passChanged = true
      continue
    }

    if (!passChanged) break
  }

  return modified
}

function isRangeCoveredBySources(
  doc: ProseMirrorNode,
  targetPos: number,
  sourcePositions: number[]
): boolean {
  for (const srcPos of sourcePositions) {
    const srcNode = doc.nodeAt(srcPos)
    if (!srcNode) continue
    if (targetPos >= srcPos && targetPos < srcPos + srcNode.nodeSize) {
      return true
    }
  }
  return false
}

function countRemainingListItems(
  doc: ProseMirrorNode,
  listPos: number,
  listNode: ProseMirrorNode,
  sourcePositions: number[]
): number {
  let remaining = 0
  let offset = listPos + 1
  for (let i = 0; i < listNode.childCount; i++) {
    const item = listNode.child(i)
    if (!isRangeCoveredBySources(doc, offset, sourcePositions)) {
      remaining += 1
    }
    offset += item.nodeSize
  }
  return remaining
}

function analyzeColumnRemovalsForLayout(
  doc: ProseMirrorNode,
  layoutPos: number,
  layoutNode: ProseMirrorNode,
  sourcePositions: number[]
): {
  emptiedColIndices: number[]
  allSourcesInSingleCol: number | null
} {
  const emptiedColIndices: number[] = []
  const sourceColSet = new Set<number>()
  let hasSourceOutsideLayout = false

  const layoutEnd = layoutPos + layoutNode.nodeSize
  for (const srcPos of sourcePositions) {
    if (srcPos < layoutPos || srcPos >= layoutEnd) {
      hasSourceOutsideLayout = true
      continue
    }
    const $src = doc.resolve(srcPos)
    const info = findEnclosingColumnLayout($src)
    if (info && info.layoutPos === layoutPos) {
      sourceColSet.add(info.columnIndex)
    } else {
      hasSourceOutsideLayout = true
    }
  }

  let offset = layoutPos + 1
  for (let i = 0; i < layoutNode.childCount; i++) {
    const col = layoutNode.child(i)
    let remainingBlocks = 0
    let childOffset = offset + 1
    for (let j = 0; j < col.childCount; j++) {
      const child = col.child(j)
      if (isRangeCoveredBySources(doc, childOffset, sourcePositions)) {
        // Entire child removed
      } else if (
        isListContainerType(child.type.name) &&
        countRemainingListItems(doc, childOffset, child, sourcePositions) === 0
      ) {
        // All list items removed -> list pruned
      } else {
        remainingBlocks += 1
      }
      childOffset += child.nodeSize
    }
    if (remainingBlocks === 0) {
      emptiedColIndices.push(i)
    }
    offset += col.nodeSize
  }

  const allSourcesInSingleCol =
    !hasSourceOutsideLayout && sourceColSet.size === 1 ? Array.from(sourceColSet)[0] : null

  return { emptiedColIndices, allSourcesInSingleCol }
}

/**
 * Checks whether dropping `sourcePositions` onto `target` would be a no-op self-drop
 * or violate MAX_COLUMNS. Reusable by hit-testing in `column-drop-plugin.ts`.
 */
export function canApplyColumnDrop(params: {
  doc: ProseMirrorNode
  target: ColumnDropTarget
  sourcePositions: number[]
  isCopy: boolean
}): boolean {
  const { doc, target, sourcePositions, isCopy } = params

  if (target.kind === 'wrap-block') {
    if (target.targetPos < 0 || target.targetPos >= doc.content.size) return false
    const targetNode = doc.nodeAt(target.targetPos)
    if (!targetNode || isDisallowedInColumn(targetNode.type.name)) return false
    const $target = doc.resolve(target.targetPos)
    if ($target.parent.type.name !== 'boxBlock') return false

    if (!isCopy && sourcePositions.length > 0) {
      if (isRangeCoveredBySources(doc, target.targetPos, sourcePositions)) return false
      if (
        isListContainerType(targetNode.type.name) &&
        countRemainingListItems(doc, target.targetPos, targetNode, sourcePositions) === 0
      ) {
        return false
      }
    }
    return true
  }

  // target.kind === 'add-column'
  if (target.layoutPos < 0 || target.layoutPos >= doc.content.size) return false
  const layoutNode = doc.nodeAt(target.layoutPos)
  if (!layoutNode || layoutNode.type.name !== 'columnLayout') return false

  if (isCopy || sourcePositions.length === 0) {
    return layoutNode.childCount + 1 <= MAX_COLUMNS
  }

  const { emptiedColIndices, allSourcesInSingleCol } = analyzeColumnRemovalsForLayout(
    doc,
    target.layoutPos,
    layoutNode,
    sourcePositions
  )

  if (
    allSourcesInSingleCol !== null &&
    emptiedColIndices.includes(allSourcesInSingleCol) &&
    (target.insertColIndex === allSourcesInSingleCol ||
      target.insertColIndex === allSourcesInSingleCol + 1)
  ) {
    return false
  }

  const resultingCount = layoutNode.childCount - emptiedColIndices.length + 1
  return resultingCount <= MAX_COLUMNS
}

export interface ApplyColumnSideDropOptions {
  editor: Editor
  preparedItems: Array<{ node: ProseMirrorNode; sourceListType?: ListContainerTypeName | null }>
  target: ColumnDropTarget
  sourcePositions: number[]
  isCopy: boolean
}

export function applyColumnSideDrop(options: ApplyColumnSideDropOptions): boolean {
  const { editor, preparedItems, target, sourcePositions, isCopy } = options
  const { state } = editor
  const schema = state.schema
  const columnLayoutType = schema.nodes.columnLayout
  const columnType = schema.nodes.column
  const paragraphType = schema.nodes.paragraph
  if (!columnLayoutType || !columnType) return false

  const wrappedNodes = wrapListItemsForBlockContainer(preparedItems, schema).filter(
    (n) => !isDisallowedInColumn(n.type.name)
  )
  if (wrappedNodes.length === 0) return false

  const sortedSources = Array.from(new Set(sourcePositions))
    .filter((p) => Number.isInteger(p) && p >= 0 && p < state.doc.content.size && Boolean(state.doc.nodeAt(p)))
    .sort((a, b) => a - b)

  if (
    !canApplyColumnDrop({
      doc: state.doc,
      target,
      sourcePositions: sortedSources,
      isCopy,
    })
  ) {
    return false
  }

  let preDeleteBoundaryPos = -1
  if (target.kind === 'add-column') {
    const layoutNode = state.doc.nodeAt(target.layoutPos)
    if (!layoutNode || layoutNode.type.name !== 'columnLayout') return false
    const clampedIdx = Math.max(0, Math.min(layoutNode.childCount, target.insertColIndex))
    if (clampedIdx < layoutNode.childCount) {
      const colRange = getColumnChildRange(layoutNode, target.layoutPos, clampedIdx)
      preDeleteBoundaryPos = colRange ? colRange.pos : target.layoutPos + layoutNode.nodeSize - 1
    } else {
      preDeleteBoundaryPos = target.layoutPos + layoutNode.nodeSize - 1
    }
  }

  editor.view.dispatch(closeHistory(state.tr))
  const liveState = editor.state
  const tr = closeHistory(liveState.tr)

  if (!isCopy && sortedSources.length > 0) {
    tr.setMeta('blockExplicitlyRemoved', true)
    for (let i = sortedSources.length - 1; i >= 0; i--) {
      const srcPos = sortedSources[i]
      const srcNode = liveState.doc.nodeAt(srcPos)
      if (!srcNode) continue
      const mappedStart = tr.mapping.map(srcPos, 1)
      const mappedEnd = tr.mapping.map(srcPos + srcNode.nodeSize, -1)
      deleteNodeAndPruneEmptyLists(tr, mappedStart, mappedEnd, paragraphType)
    }
  }

  let newColSelectionPos = 0

  if (target.kind === 'wrap-block') {
    let mappedTargetPos = tr.mapping.map(target.targetPos, -1)
    let liveTarget =
      mappedTargetPos >= 0 && mappedTargetPos < tr.doc.content.size
        ? tr.doc.nodeAt(mappedTargetPos)
        : null
    if (!liveTarget || isDisallowedInColumn(liveTarget.type.name)) {
      mappedTargetPos = tr.mapping.map(target.targetPos, 1)
      liveTarget =
        mappedTargetPos >= 0 && mappedTargetPos < tr.doc.content.size
          ? tr.doc.nodeAt(mappedTargetPos)
          : null
    }
    if (!liveTarget || isDisallowedInColumn(liveTarget.type.name)) {
      return false
    }

    const newCol = columnType.create({ width: 50 }, wrappedNodes)
    const existingCol = columnType.create({ width: 50 }, liveTarget)
    const cols = target.side === 'left' ? [newCol, existingCol] : [existingCol, newCol]
    const layout = columnLayoutType.create(null, cols)

    tr.replaceWith(mappedTargetPos, mappedTargetPos + liveTarget.nodeSize, layout)
    newColSelectionPos =
      target.side === 'left'
        ? mappedTargetPos + 2
        : mappedTargetPos + 1 + existingCol.nodeSize + 1
  } else {
    const mappedLayoutPos = tr.mapping.map(target.layoutPos, -1)
    const liveLayout =
      mappedLayoutPos >= 0 && mappedLayoutPos < tr.doc.content.size
        ? tr.doc.nodeAt(mappedLayoutPos)
        : null
    if (!liveLayout || liveLayout.type.name !== 'columnLayout') {
      return false
    }

    const mappedBoundary = Math.min(
      Math.max(mappedLayoutPos + 1, tr.mapping.map(preDeleteBoundaryPos, 1)),
      mappedLayoutPos + liveLayout.nodeSize - 1
    )

    let insertIdx = liveLayout.childCount
    let offset = mappedLayoutPos + 1
    for (let i = 0; i < liveLayout.childCount; i++) {
      const col = liveLayout.child(i)
      if (mappedBoundary <= offset + Math.floor(col.nodeSize / 2)) {
        insertIdx = i
        break
      }
      offset += col.nodeSize
    }

    if (liveLayout.childCount + 1 > MAX_COLUMNS) return false

    const existingWidths: Array<number | null | undefined> = []
    for (let i = 0; i < liveLayout.childCount; i++) {
      existingWidths.push(liveLayout.child(i).attrs?.width as number | null | undefined)
    }
    const normalizedExisting = normalizeColumnWidths(existingWidths, liveLayout.childCount)
    const nextWidths = computeWidthsAfterColumnInsert(normalizedExisting, insertIdx)

    const updatedCols: ProseMirrorNode[] = []
    let newColOffsetInsideLayout = 1
    let existingPtr = 0
    for (let i = 0; i < nextWidths.length; i++) {
      if (i === insertIdx) {
        const newCol = columnType.create({ width: nextWidths[i] }, wrappedNodes)
        newColOffsetInsideLayout =
          1 + updatedCols.reduce((sum, c) => sum + c.nodeSize, 0) + 1
        updatedCols.push(newCol)
      } else {
        const col = liveLayout.child(existingPtr++)
        updatedCols.push(columnType.create({ ...col.attrs, width: nextWidths[i] }, col.content))
      }
    }

    const nextLayout = columnLayoutType.create(liveLayout.attrs, updatedCols)
    tr.replaceWith(mappedLayoutPos, mappedLayoutPos + liveLayout.nodeSize, nextLayout)
    newColSelectionPos = mappedLayoutPos + newColOffsetInsideLayout
  }

  normalizeColumnLayoutsInTransaction(tr)
  tr.setMeta(multiSelectPluginKey, { type: 'clear' })
  const safeSelPos = Math.min(Math.max(0, newColSelectionPos), tr.doc.content.size)
  tr.setSelection(TextSelection.near(tr.doc.resolve(safeSelPos), 1))
  editor.view.dispatch(tr.scrollIntoView())
  return true
}

export function equalizeColumnsAtPos(tr: Transaction, layoutPos: number): boolean {
  if (!Number.isInteger(layoutPos) || layoutPos < 0 || layoutPos >= tr.doc.content.size) {
    return false
  }
  const layout = tr.doc.nodeAt(layoutPos)
  if (!layout || layout.type.name !== 'columnLayout' || layout.childCount < 1) {
    return false
  }
  const widths = equalizeWidths(layout.childCount)
  let changed = false
  let offset = layoutPos + 1
  for (let i = 0; i < layout.childCount; i++) {
    const col = layout.child(i)
    if (col.attrs?.width !== widths[i]) {
      tr.setNodeMarkup(offset, undefined, { ...col.attrs, width: widths[i] })
      changed = true
    }
    offset += col.nodeSize
  }
  return changed
}

export function dissolveColumnsAtPos(tr: Transaction, layoutPos: number): boolean {
  if (!Number.isInteger(layoutPos) || layoutPos < 0 || layoutPos >= tr.doc.content.size) {
    return false
  }
  const layout = tr.doc.nodeAt(layoutPos)
  if (!layout || layout.type.name !== 'columnLayout') {
    return false
  }
  const flattened = flattenColumnLayoutChildren(layout)
  const paragraphType = tr.doc.type.schema.nodes.paragraph
  const replacement =
    flattened.length > 0 ? flattened : paragraphType ? [paragraphType.create()] : []
  if (replacement.length === 0) return false

  tr.replaceWith(layoutPos, layoutPos + layout.nodeSize, Fragment.from(replacement))
  const safePos = Math.min(Math.max(0, layoutPos + 1), tr.doc.content.size)
  tr.setSelection(TextSelection.near(tr.doc.resolve(safePos), 1))
  return true
}

export function setAdjacentColumnWidths(
  tr: Transaction,
  layoutPos: number,
  leftColIndex: number,
  leftWidth: number,
  rightWidth: number
): boolean {
  if (!Number.isInteger(layoutPos) || layoutPos < 0 || layoutPos >= tr.doc.content.size) {
    return false
  }
  const layout = tr.doc.nodeAt(layoutPos)
  if (!layout || layout.type.name !== 'columnLayout') return false
  if (leftColIndex < 0 || leftColIndex >= layout.childCount - 1) return false

  const leftRange = getColumnChildRange(layout, layoutPos, leftColIndex)
  const rightRange = getColumnChildRange(layout, layoutPos, leftColIndex + 1)
  if (!leftRange || !rightRange) return false

  const nextLeft = roundColumnWidth(leftWidth)
  const nextRight = roundColumnWidth(rightWidth)
  if (leftRange.node.attrs?.width === nextLeft && rightRange.node.attrs?.width === nextRight) {
    return false
  }

  tr.setNodeMarkup(leftRange.pos, undefined, { ...leftRange.node.attrs, width: nextLeft })
  tr.setNodeMarkup(rightRange.pos, undefined, { ...rightRange.node.attrs, width: nextRight })
  return true
}
