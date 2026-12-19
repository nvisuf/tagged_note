import type { Node as ProseMirrorNode, NodeType } from '@tiptap/pm/model'
import { TextSelection, type Transaction } from '@tiptap/pm/state'
import { generateBlockId } from '../block-operations'
import {
  formatDateParts,
  getEffectiveBoxTimestamp,
  type DateDividerLevel,
  type DateParts,
} from '../../utils/box-timestamp'

export const DATE_LEVEL_RANK: Record<DateDividerLevel, number> = {
  year: 1,
  month: 2,
  day: 3,
}

export interface TrackerState {
  year?: string
  yearMonth?: string
  fullDate?: string
}

export interface DayDividerInfo {
  pos: number
  node: ProseMirrorNode
  fullDate: string
  sectionEndPos: number
}

export function createDateDividerNode(
  dividerType: NodeType,
  level: DateDividerLevel,
  date: string
): ProseMirrorNode {
  return dividerType.create({
    blockId: generateBlockId(),
    level,
    date,
    collapsed: false,
  })
}

/**
 * Parse YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD (1- or 2-digit month/day) into normalized DateParts.
 */
export function parseFlexibleDateString(raw: string): DateParts | null {
  const trimmed = raw.trim()
  const match = trimmed.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/)
  if (!match) return null

  const yearNum = Number.parseInt(match[1], 10)
  const monthNum = Number.parseInt(match[2], 10)
  const dayNum = Number.parseInt(match[3], 10)

  if (yearNum < 1900 || yearNum > 9999 || monthNum < 1 || monthNum > 12) {
    return null
  }
  const maxDays = new Date(yearNum, monthNum, 0).getDate()
  if (dayNum < 1 || dayNum > maxDays) {
    return null
  }

  const year = String(yearNum)
  const month = String(monthNum).padStart(2, '0')
  const day = String(dayNum).padStart(2, '0')
  return {
    year,
    month,
    day,
    yearMonth: `${year}-${month}`,
    fullDate: `${year}-${month}-${day}`,
  }
}

export function normalizeDividerLevel(raw: unknown): DateDividerLevel {
  if (raw === 'year' || raw === 'month' || raw === 'day') return raw
  return 'day'
}

export function getDividerDisplayLabel(level: DateDividerLevel, date: string): string {
  const trimmed = (date || '').trim()
  if (!trimmed) return '----'
  if (level === 'year') {
    return trimmed.slice(0, 4)
  }
  if (level === 'month') {
    const m = trimmed.match(/^\d{4}-(\d{1,2})/)
    return m ? m[1].padStart(2, '0') : trimmed
  }
  const d = trimmed.match(/^\d{2}(\d{2})-(\d{1,2})-(\d{1,2})/)
  return d ? `${d[1]}-${d[2].padStart(2, '0')}-${d[3].padStart(2, '0')}` : trimmed
}

export function parseDividerDateParts(level: DateDividerLevel, date: string): Partial<DateParts> {
  const trimmed = (date || '').trim()
  if (level === 'year') {
    const m = trimmed.match(/^(\d{4})/)
    return m ? { year: m[1] } : {}
  }
  if (level === 'month') {
    const m = trimmed.match(/^(\d{4})-(\d{1,2})/)
    if (!m) return {}
    const month = m[2].padStart(2, '0')
    return { year: m[1], month, yearMonth: `${m[1]}-${month}` }
  }
  const m = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)
  if (!m) return {}
  const month = m[2].padStart(2, '0')
  const day = m[3].padStart(2, '0')
  return {
    year: m[1],
    month,
    day,
    yearMonth: `${m[1]}-${month}`,
    fullDate: `${m[1]}-${month}-${day}`,
  }
}

/**
 * Compute top-level node positions that should be hidden due to collapsed dateDivider nodes.
 */
export function computeHiddenPositions(doc: ProseMirrorNode): Set<number> {
  const hidden = new Set<number>()
  let foldedRank: number | null = null
  let pos = 0

  for (let i = 0; i < doc.childCount; i++) {
    const child = doc.child(i)
    if (child.type.name === 'dateDivider') {
      const level = normalizeDividerLevel(child.attrs.level)
      const rank = DATE_LEVEL_RANK[level]

      if (foldedRank !== null && rank <= foldedRank) {
        foldedRank = null
      }

      if (foldedRank !== null) {
        hidden.add(pos)
      } else if (child.attrs.collapsed) {
        foldedRank = rank
      }
    } else if (foldedRank !== null) {
      hidden.add(pos)
    }

    pos += child.nodeSize
  }

  return hidden
}

/**
 * Collect all boxBlock positions (top-level and nested) and top-level item count
 * belonging to the dateDivider at `dividerPos`.
 */
export function getSectionStats(
  doc: ProseMirrorNode,
  dividerPos: number
): { boxPositions: number[]; hiddenCount: number } {
  const targetNode = doc.nodeAt(dividerPos)
  if (!targetNode || targetNode.type.name !== 'dateDivider') {
    return { boxPositions: [], hiddenCount: 0 }
  }

  const targetRank = DATE_LEVEL_RANK[normalizeDividerLevel(targetNode.attrs.level)]
  const boxPositions: number[] = []
  let hiddenCount = 0

  let pos = 0
  let started = false
  for (let i = 0; i < doc.childCount; i++) {
    const child = doc.child(i)
    if (!started) {
      if (pos === dividerPos) {
        started = true
      }
      pos += child.nodeSize
      continue
    }

    if (child.type.name === 'dateDivider') {
      const rank = DATE_LEVEL_RANK[normalizeDividerLevel(child.attrs.level)]
      if (rank <= targetRank) {
        break
      }
      hiddenCount += 1
    } else if (child.type.name === 'boxBlock') {
      hiddenCount += 1
      boxPositions.push(pos)
      child.descendants((desc, relPos) => {
        if (desc.type.name === 'boxBlock') {
          boxPositions.push(pos + 1 + relPos)
        }
        return true
      })
    }

    pos += child.nodeSize
  }

  return { boxPositions, hiddenCount }
}

export function buildMissingDividers(
  prev: TrackerState,
  targetParts: DateParts
): Array<{ level: DateDividerLevel; date: string }> {
  const dividers: Array<{ level: DateDividerLevel; date: string }> = []
  if (prev.year !== targetParts.year) {
    dividers.push({ level: 'year', date: targetParts.year })
    dividers.push({ level: 'month', date: targetParts.yearMonth })
    dividers.push({ level: 'day', date: targetParts.fullDate })
  } else if (prev.yearMonth !== targetParts.yearMonth) {
    dividers.push({ level: 'month', date: targetParts.yearMonth })
    dividers.push({ level: 'day', date: targetParts.fullDate })
  } else if (prev.fullDate !== targetParts.fullDate) {
    dividers.push({ level: 'day', date: targetParts.fullDate })
  }
  return dividers
}

export function advanceTrackerWithDivider(tracker: TrackerState, node: ProseMirrorNode): void {
  const level = normalizeDividerLevel(node.attrs.level)
  const parsed = parseDividerDateParts(level, String(node.attrs.date || ''))
  if (level === 'year' && parsed.year) {
    if (tracker.year !== parsed.year) {
      tracker.year = parsed.year
      tracker.yearMonth = undefined
      tracker.fullDate = undefined
    }
  } else if (level === 'month' && parsed.yearMonth) {
    tracker.year = parsed.year
    if (tracker.yearMonth !== parsed.yearMonth) {
      tracker.yearMonth = parsed.yearMonth
      tracker.fullDate = undefined
    }
  } else if (level === 'day' && parsed.fullDate) {
    tracker.year = parsed.year
    tracker.yearMonth = parsed.yearMonth
    tracker.fullDate = parsed.fullDate
  }
}

export function findDayDividerInfo(doc: ProseMirrorNode, fullDate: string): DayDividerInfo | null {
  let pos = 0
  let matched: DayDividerInfo | null = null

  for (let i = 0; i < doc.childCount; i++) {
    const child = doc.child(i)
    if (child.type.name === 'dateDivider') {
      if (matched) {
        matched.sectionEndPos = pos
        return matched
      }
      if (normalizeDividerLevel(child.attrs.level) === 'day') {
        const parsed = parseFlexibleDateString(String(child.attrs.date || ''))
        if (parsed && parsed.fullDate === fullDate) {
          matched = {
            pos,
            node: child,
            fullDate: parsed.fullDate,
            sectionEndPos: doc.content.size,
          }
        }
      }
    }
    pos += child.nodeSize
  }

  return matched
}

export function findChronologicalInsertPos(doc: ProseMirrorNode, target: DateParts): number {
  const tracker: TrackerState = {}
  let pos = 0
  for (let i = 0; i < doc.childCount; i++) {
    const child = doc.child(i)
    if (child.type.name === 'dateDivider') {
      const level = normalizeDividerLevel(child.attrs.level)
      const parsed = parseDividerDateParts(level, String(child.attrs.date || ''))
      const isAfterTarget =
        (level === 'year' && Boolean(parsed.year && parsed.year > target.year)) ||
        (level === 'month' && Boolean(parsed.yearMonth && parsed.yearMonth > target.yearMonth)) ||
        (level === 'day' && Boolean(parsed.fullDate && parsed.fullDate > target.fullDate))

      if (isAfterTarget) {
        return pos
      }
      advanceTrackerWithDivider(tracker, child)
    } else if (child.type.name === 'boxBlock') {
      if (!tracker.fullDate) {
        const effectiveTs = getEffectiveBoxTimestamp(child.attrs)
        if (effectiveTs !== null) {
          const boxDate = formatDateParts(effectiveTs).fullDate
          if (boxDate > target.fullDate) {
            return pos
          }
        }
      }
    }
    pos += child.nodeSize
  }
  return doc.content.size
}

export function unfoldEnclosingDividers(
  doc: ProseMirrorNode,
  tr: Transaction,
  upToPos: number,
  targetDividerPos?: number
): void {
  const precedingDividers: Array<{ pos: number; node: ProseMirrorNode }> = []
  let pos = 0
  for (let i = 0; i < doc.childCount; i++) {
    const child = doc.child(i)
    if (pos >= upToPos) break
    if (child.type.name === 'dateDivider') {
      precedingDividers.push({ pos, node: child })
    }
    pos += child.nodeSize
  }

  let minSeenRank = Infinity
  if (typeof targetDividerPos === 'number') {
    const targetNode = doc.nodeAt(targetDividerPos)
    if (targetNode && targetNode.type.name === 'dateDivider') {
      minSeenRank = DATE_LEVEL_RANK[normalizeDividerLevel(targetNode.attrs.level)]
      if (targetNode.attrs.collapsed) {
        tr.setNodeMarkup(targetDividerPos, undefined, { ...targetNode.attrs, collapsed: false })
      }
    }
  }

  for (let i = precedingDividers.length - 1; i >= 0; i--) {
    const { pos: dPos, node: dNode } = precedingDividers[i]
    const rank = DATE_LEVEL_RANK[normalizeDividerLevel(dNode.attrs.level)]
    if (rank < minSeenRank) {
      minSeenRank = rank
      if (dNode.attrs.collapsed) {
        tr.setNodeMarkup(dPos, undefined, { ...dNode.attrs, collapsed: false })
      }
    }
  }
}

/**
 * Insert `boxNode` under `target` date on `tr` (reusing existing day divider or creating one at
 * chronological position), unfolding enclosing dividers and placing selection inside the box.
 */
export function insertBoxUnderDate(
  tr: Transaction,
  target: DateParts,
  boxNode: ProseMirrorNode,
  dividerType: NodeType
): void {
  const existing = findDayDividerInfo(tr.doc, target.fullDate)
  if (existing) {
    unfoldEnclosingDividers(tr.doc, tr, existing.pos, existing.pos)
    tr.insert(existing.sectionEndPos, boxNode)
    tr.setSelection(
      TextSelection.near(
        tr.doc.resolve(Math.min(existing.sectionEndPos + 2, tr.doc.content.size)),
        1
      )
    )
  } else {
    const insertPos = findChronologicalInsertPos(tr.doc, target)
    unfoldEnclosingDividers(tr.doc, tr, insertPos)
    const newDayDivider = createDateDividerNode(dividerType, 'day', target.fullDate)
    tr.insert(insertPos, [newDayDivider, boxNode])
    const boxPos = insertPos + newDayDivider.nodeSize
    tr.setSelection(
      TextSelection.near(tr.doc.resolve(Math.min(boxPos + 2, tr.doc.content.size)), 1)
    )
  }
}

function dividerSlicesEqual(a: ProseMirrorNode[], b: ProseMirrorNode[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (
      a[i].type !== b[i].type ||
      normalizeDividerLevel(a[i].attrs.level) !== normalizeDividerLevel(b[i].attrs.level) ||
      String(a[i].attrs.date || '') !== String(b[i].attrs.date || '') ||
      (a[i].attrs.blockId || null) !== (b[i].attrs.blockId || null) ||
      Boolean(a[i].attrs.collapsed) !== Boolean(b[i].attrs.collapsed)
    ) {
      return false
    }
  }
  return true
}

/**
 * Surgically reconcile top-level dateDivider gaps on `tr`:
 * - Only touches divider gaps (never replaces boxBlock nodes, preserving selection).
 * - Drops empty day dividers (multiple day dividers in one gap or trailing dividers).
 * - Enforces strict chronological ascending order (drops duplicate or out-of-order day dividers).
 * - Strictly derives year/month dividers from remaining day dividers (preserving collapsed state).
 */
export function reconcileDateDividers(doc: ProseMirrorNode, tr: Transaction): boolean {
  const dividerType = doc.type.schema.nodes.dateDivider
  if (!dividerType) return false

  interface Gap {
    startPos: number
    endPos: number
    nodes: ProseMirrorNode[]
  }

  const gaps: Gap[] = []
  const existingAncestors = new Map<string, ProseMirrorNode>()

  let curGapStart = 0
  let curGapNodes: ProseMirrorNode[] = []
  let pos = 0

  for (let i = 0; i < doc.childCount; i++) {
    const child = doc.child(i)
    if (child.type.name === 'dateDivider') {
      const level = normalizeDividerLevel(child.attrs.level)
      if (level === 'year' || level === 'month') {
        const parsed = parseDividerDateParts(level, String(child.attrs.date || ''))
        const keyDate = level === 'year' ? parsed.year : parsed.yearMonth
        if (keyDate) {
          const key = `${level}:${keyDate}`
          if (!existingAncestors.has(key)) {
            existingAncestors.set(key, child)
          }
        }
      }
      curGapNodes.push(child)
    } else {
      gaps.push({ startPos: curGapStart, endPos: pos, nodes: curGapNodes })
      curGapStart = pos + child.nodeSize
      curGapNodes = []
    }
    pos += child.nodeSize
  }
  gaps.push({ startPos: curGapStart, endPos: pos, nodes: curGapNodes })

  let lastDayDate: string | undefined
  let prevYear: string | undefined
  let prevYearMonth: string | undefined

  const getOrCreateAncestor = (level: 'year' | 'month', date: string): ProseMirrorNode => {
    const key = `${level}:${date}`
    const existing = existingAncestors.get(key)
    if (existing) {
      existingAncestors.delete(key)
      if (String(existing.attrs.date || '') === date && existing.attrs.blockId) {
        return existing
      }
      return dividerType.create({
        ...existing.attrs,
        blockId: existing.attrs.blockId || generateBlockId(),
        level,
        date,
      })
    }
    return createDateDividerNode(dividerType, level, date)
  }

  const desiredGaps: ProseMirrorNode[][] = new Array(gaps.length)

  // Gaps 0..gaps.length-2 sit immediately before a boxBlock; trailing gap is always empty
  for (let g = 0; g < gaps.length - 1; g++) {
    const gap = gaps[g]
    let chosenDay: { node: ProseMirrorNode; parts: DateParts } | null = null
    for (let j = gap.nodes.length - 1; j >= 0; j--) {
      const candidate = gap.nodes[j]
      if (normalizeDividerLevel(candidate.attrs.level) === 'day') {
        const parsed = parseFlexibleDateString(String(candidate.attrs.date || ''))
        if (parsed) {
          chosenDay = { node: candidate, parts: parsed }
          break
        }
      }
    }

    if (chosenDay && (lastDayDate === undefined || chosenDay.parts.fullDate > lastDayDate)) {
      lastDayDate = chosenDay.parts.fullDate
      const ancestors: ProseMirrorNode[] = []
      if (prevYear !== chosenDay.parts.year) {
        ancestors.push(getOrCreateAncestor('year', chosenDay.parts.year))
        ancestors.push(getOrCreateAncestor('month', chosenDay.parts.yearMonth))
      } else if (prevYearMonth !== chosenDay.parts.yearMonth) {
        ancestors.push(getOrCreateAncestor('month', chosenDay.parts.yearMonth))
      }
      prevYear = chosenDay.parts.year
      prevYearMonth = chosenDay.parts.yearMonth

      const normalizedDayNode =
        String(chosenDay.node.attrs.date || '') === chosenDay.parts.fullDate &&
        chosenDay.node.attrs.blockId
          ? chosenDay.node
          : dividerType.create({
              ...chosenDay.node.attrs,
              blockId: chosenDay.node.attrs.blockId || generateBlockId(),
              level: 'day',
              date: chosenDay.parts.fullDate,
            })

      desiredGaps[g] = [...ancestors, normalizedDayNode]
    } else {
      desiredGaps[g] = []
    }
  }
  desiredGaps[gaps.length - 1] = []

  let modified = false
  for (let g = gaps.length - 1; g >= 0; g--) {
    const gap = gaps[g]
    const desired = desiredGaps[g]
    if (!dividerSlicesEqual(gap.nodes, desired)) {
      if (desired.length === 0) {
        tr.delete(gap.startPos, gap.endPos)
      } else {
        tr.replaceWith(gap.startPos, gap.endPos, desired)
      }
      modified = true
    }
  }

  return modified
}
