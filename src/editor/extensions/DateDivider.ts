import { Node, mergeAttributes } from '@tiptap/core'
import Document from '@tiptap/extension-document'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, TextSelection, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { ReactNodeViewRenderer } from '@tiptap/react'
import { generateBlockId } from '../block-operations'
import {
  applyDateToTimestamp,
  formatDateParts,
  getEffectiveBoxTimestamp,
  type DateDividerLevel,
  type DateParts,
} from '../../utils/box-timestamp'
import { DateDividerNodeView } from '../components/DateDividerNodeView'

export const DATE_LEVEL_RANK: Record<DateDividerLevel, number> = {
  year: 1,
  month: 2,
  day: 3,
}

export const dateDividerFoldPluginKey = new PluginKey('dateDividerFold')
export const dateDividerAutoPluginKey = new PluginKey('dateDividerAuto')

export const BoxTimelineDocument = Document.extend({
  content: '(boxBlock | dateDivider)+',
})

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    dateDivider: {
      generateMissingDateDividers: () => ReturnType
      insertDateEntryAtChronologicalPosition: (dateStr: string) => ReturnType
      reconcileDateDividers: () => ReturnType
      moveBoxToDate: (boxPos: number, dateStr: string) => ReturnType
    }
  }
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

function parseDividerDateParts(level: DateDividerLevel, date: string): Partial<DateParts> {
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

interface TrackerState {
  year?: string
  yearMonth?: string
  fullDate?: string
}

function buildMissingDividers(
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

function advanceTrackerWithDivider(tracker: TrackerState, node: ProseMirrorNode) {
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

interface DayDividerInfo {
  pos: number
  node: ProseMirrorNode
  fullDate: string
  sectionEndPos: number
}

function findDayDividerInfo(doc: ProseMirrorNode, fullDate: string): DayDividerInfo | null {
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

function findChronologicalInsertPos(doc: ProseMirrorNode, target: DateParts): number {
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

function unfoldEnclosingDividers(
  doc: ProseMirrorNode,
  tr: Transaction,
  upToPos: number,
  targetDividerPos?: number
) {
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
    return dividerType.create({
      blockId: generateBlockId(),
      level,
      date,
      collapsed: false,
    })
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
        String(chosenDay.node.attrs.date || '') === chosenDay.parts.fullDate && chosenDay.node.attrs.blockId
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

export const DateDivider = Node.create({
  name: 'dateDivider',
  atom: true,
  selectable: true,
  draggable: false,
  defining: true,

  addAttributes() {
    return {
      blockId: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-block-id') || null,
        renderHTML: (attributes) => {
          if (!attributes.blockId) return {}
          return { 'data-block-id': attributes.blockId }
        },
      },
      level: {
        default: 'day' as DateDividerLevel,
        parseHTML: (element) => normalizeDividerLevel(element.getAttribute('data-level')),
        renderHTML: (attributes) => ({
          'data-level': normalizeDividerLevel(attributes.level),
        }),
      },
      date: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-date') || '',
        renderHTML: (attributes) => ({
          'data-date': String(attributes.date || ''),
        }),
      },
      collapsed: {
        default: false,
        parseHTML: (element) => element.getAttribute('data-collapsed') === 'true',
        renderHTML: (attributes) => {
          if (!attributes.collapsed) return {}
          return { 'data-collapsed': 'true' }
        },
      },
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-type="date-divider"]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'date-divider' })]
  },

  addNodeView() {
    return ReactNodeViewRenderer(DateDividerNodeView)
  },

  addCommands() {
    return {
      generateMissingDateDividers:
        () =>
          ({ state, tr, dispatch }) => {
            const dividerType = state.schema.nodes.dateDivider
            if (!dividerType) return false

            const count = state.doc.childCount
            const boxDates: Array<string | null> = new Array(count).fill(null)
            for (let i = 0; i < count; i++) {
              const child = state.doc.child(i)
              if (child.type.name === 'boxBlock') {
                const effectiveTs = getEffectiveBoxTimestamp(child.attrs)
                if (effectiveTs !== null) {
                  boxDates[i] = formatDateParts(effectiveTs).fullDate
                }
              }
            }

            const suffixMinDate: Array<string | null> = new Array(count).fill(null)
            let runningMin: string | null = null
            for (let i = count - 1; i >= 0; i--) {
              const d = boxDates[i]
              if (d !== null && (runningMin === null || d < runningMin)) {
                runningMin = d
              }
              suffixMinDate[i] = runningMin
            }

            const tracker: TrackerState = {}
            const insertions: Array<{ pos: number; nodes: ProseMirrorNode[] }> = []

            let pos = 0
            for (let i = 0; i < count; i++) {
              const child = state.doc.child(i)
              if (child.type.name === 'dateDivider') {
                advanceTrackerWithDivider(tracker, child)
              } else if (child.type.name === 'boxBlock') {
                const targetDate = suffixMinDate[i]
                if (targetDate && targetDate > (tracker.fullDate ?? '')) {
                  const [year, month, day] = targetDate.split('-')
                  const parts: DateParts = {
                    year,
                    month,
                    day,
                    yearMonth: `${year}-${month}`,
                    fullDate: targetDate,
                  }
                  const missing = buildMissingDividers(tracker, parts)
                  if (missing.length > 0) {
                    insertions.push({
                      pos,
                      nodes: missing.map((item) =>
                        dividerType.create({
                          blockId: generateBlockId(),
                          level: item.level,
                          date: item.date,
                          collapsed: false,
                        })
                      ),
                    })
                  }
                  tracker.year = parts.year
                  tracker.yearMonth = parts.yearMonth
                  tracker.fullDate = parts.fullDate
                }
              }
              pos += child.nodeSize
            }

            if (insertions.length === 0) return false

            if (dispatch) {
              for (let i = insertions.length - 1; i >= 0; i--) {
                const { pos: insertPos, nodes } = insertions[i]
                tr.insert(insertPos, nodes)
              }
              tr.setMeta('skipAutoDateDivider', true)
              dispatch(tr)
            }
            return true
          },

      insertDateEntryAtChronologicalPosition:
        (dateStr: string) =>
          ({ state, tr, dispatch }) => {
            const target = parseFlexibleDateString(dateStr)
            const dividerType = state.schema.nodes.dateDivider
            const boxType = state.schema.nodes.boxBlock
            const paragraphType = state.schema.nodes.paragraph
            if (!target || !dividerType || !boxType || !paragraphType) return false

            const now = Date.now()
            const customCreatedAt = applyDateToTimestamp(null, 'day', target.fullDate, false)
            const newBox = boxType.create(
              {
                blockId: generateBlockId(),
                createdAt: now,
                updatedAt: now,
                customCreatedAt,
                customCreatedAtHasTime: false,
                timestampSource: 'manual',
                width: 100,
                collapsed: false,
              },
              paragraphType.create()
            )

            const existing = findDayDividerInfo(state.doc, target.fullDate)

            if (dispatch) {
              if (existing) {
                unfoldEnclosingDividers(state.doc, tr, existing.pos, existing.pos)
                tr.insert(existing.sectionEndPos, newBox)
                tr.setSelection(
                  TextSelection.near(
                    tr.doc.resolve(Math.min(existing.sectionEndPos + 2, tr.doc.content.size)),
                    1
                  )
                )
              } else {
                const insertPos = findChronologicalInsertPos(state.doc, target)
                unfoldEnclosingDividers(state.doc, tr, insertPos)
                const newDayDivider = dividerType.create({
                  blockId: generateBlockId(),
                  level: 'day',
                  date: target.fullDate,
                  collapsed: false,
                })
                tr.insert(insertPos, [newDayDivider, newBox])
                const newBoxPos = insertPos + newDayDivider.nodeSize
                tr.setSelection(
                  TextSelection.near(
                    tr.doc.resolve(Math.min(newBoxPos + 2, tr.doc.content.size)),
                    1
                  )
                )
              }
              tr.setMeta('skipAutoDateDivider', true)
              dispatch(tr.scrollIntoView())
            }
            return true
          },

      reconcileDateDividers:
        () =>
          ({ state, tr, dispatch }) => {
            const changed = reconcileDateDividers(state.doc, tr)
            if (!changed) return false
            if (dispatch) {
              tr.setMeta('skipAutoDateDivider', true)
              tr.setMeta('skipDateDividerReconcile', true)
              dispatch(tr)
            }
            return true
          },

      moveBoxToDate:
        (boxPos, dateStr) =>
        ({ tr, dispatch }) => {
          const target = parseFlexibleDateString(dateStr)
          const dividerType = tr.doc.type.schema.nodes.dateDivider
          if (!target || !dividerType) return false
          if (boxPos < 0 || boxPos >= tr.doc.content.size) return false

          const $pos = tr.doc.resolve(boxPos)
          if ($pos.depth !== 0) return false

          const boxNode = tr.doc.nodeAt(boxPos)
          if (!boxNode || boxNode.type.name !== 'boxBlock') return false

          let currentDayDate: string | null = null
          let scanPos = 0
          for (let i = 0; i < tr.doc.childCount; i++) {
            const child = tr.doc.child(i)
            if (scanPos === boxPos) break
            if (child.type.name === 'dateDivider' && normalizeDividerLevel(child.attrs.level) === 'day') {
              currentDayDate = parseFlexibleDateString(String(child.attrs.date || ''))?.fullDate ?? null
            }
            scanPos += child.nodeSize
          }
          if (currentDayDate === target.fullDate) {
            return true
          }

          if (dispatch) {
            tr.delete(boxPos, boxPos + boxNode.nodeSize)

            const existingTarget = findDayDividerInfo(tr.doc, target.fullDate)
            if (existingTarget) {
              unfoldEnclosingDividers(tr.doc, tr, existingTarget.pos, existingTarget.pos)
              const insertAt = existingTarget.sectionEndPos
              tr.insert(insertAt, boxNode)
              tr.setSelection(
                TextSelection.near(tr.doc.resolve(Math.min(insertAt + 2, tr.doc.content.size)), 1)
              )
            } else {
              const insertPos = findChronologicalInsertPos(tr.doc, target)
              unfoldEnclosingDividers(tr.doc, tr, insertPos)
              const newDayDivider = dividerType.create({
                blockId: generateBlockId(),
                level: 'day',
                date: target.fullDate,
                collapsed: false,
              })
              tr.insert(insertPos, [newDayDivider, boxNode])
              const movedBoxPos = insertPos + newDayDivider.nodeSize
              tr.setSelection(
                TextSelection.near(
                  tr.doc.resolve(Math.min(movedBoxPos + 2, tr.doc.content.size)),
                  1
                )
              )
            }

            tr.setMeta('skipAutoDateDivider', true)
            dispatch(tr.scrollIntoView())
          }
          return true
        },
    }
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: dateDividerFoldPluginKey,
        props: {
          decorations(state) {
            const hiddenPositions = computeHiddenPositions(state.doc)
            if (hiddenPositions.size === 0) return DecorationSet.empty

            const decorations: Decoration[] = []
            hiddenPositions.forEach((pos) => {
              const node = state.doc.nodeAt(pos)
              if (node) {
                decorations.push(
                  Decoration.node(pos, pos + node.nodeSize, {
                    class: 'date-folded-hidden',
                  })
                )
              }
            })
            return DecorationSet.create(state.doc, decorations)
          },
        },
      }),

      new Plugin({
        key: dateDividerAutoPluginKey,
        appendTransaction(transactions, oldState, newState) {
          if (!transactions.some((t) => t.docChanged)) return null
          if (transactions.some((t) => Boolean(t.getMeta('skipDateDividerReconcile')))) return null

          const tr = newState.tr
          let modified = false

          // 1. Ensure every dateDivider has a unique blockId
          const seenDividerIds = new Set<string>()
          let scanPos = 0
          for (let i = 0; i < newState.doc.childCount; i++) {
            const child = newState.doc.child(i)
            if (child.type.name === 'dateDivider') {
              const id = child.attrs.blockId as string | null
              if (!id || seenDividerIds.has(id)) {
                const nextId = generateBlockId()
                tr.setNodeMarkup(scanPos, undefined, {
                  ...child.attrs,
                  blockId: nextId,
                })
                seenDividerIds.add(nextId)
                modified = true
              } else {
                seenDividerIds.add(id)
              }
            }
            scanPos += child.nodeSize
          }

          // 2. Auto-insert date dividers ONLY when a new boxBlock is appended at the very end
          const skipAuto = transactions.some((t) => Boolean(t.getMeta('skipAutoDateDivider')))
          if (!skipAuto && newState.doc.childCount >= 2) {
            const lastIndex = newState.doc.childCount - 1
            const lastNode = newState.doc.child(lastIndex)
            const lastBlockId = lastNode.attrs.blockId as string | null

            if (lastNode.type.name === 'boxBlock' && lastBlockId) {
              const oldIds = new Set<string>()
              oldState.doc.descendants((node) => {
                if ((node.type.name === 'boxBlock' || node.type.name === 'dateDivider') && node.attrs.blockId) {
                  oldIds.add(String(node.attrs.blockId))
                }
                return true
              })

              // Verify the last node is brand new AND at least one preceding node existed before
              const prevChild = newState.doc.child(lastIndex - 1)
              const prevChildId = prevChild.attrs.blockId as string | null
              const isEndAppend = !oldIds.has(lastBlockId) && Boolean(prevChildId && oldIds.has(prevChildId))

              if (isEndAppend) {
                const tracker: TrackerState = {}
                let hasDivider = false
                for (let i = 0; i < lastIndex; i++) {
                  const node = newState.doc.child(i)
                  if (node.type.name === 'dateDivider') {
                    hasDivider = true
                    advanceTrackerWithDivider(tracker, node)
                  } else if (node.type.name === 'boxBlock' && !hasDivider) {
                    const ts = getEffectiveBoxTimestamp(node.attrs)
                    if (ts !== null) {
                      const parts = formatDateParts(ts)
                      tracker.year = parts.year
                      tracker.yearMonth = parts.yearMonth
                      tracker.fullDate = parts.fullDate
                    }
                  }
                }

                const newTs = getEffectiveBoxTimestamp(lastNode.attrs)
                if (tracker.year && newTs !== null) {
                  const newParts = formatDateParts(newTs)
                  if (newParts.fullDate > (tracker.fullDate ?? '')) {
                    const missing = buildMissingDividers(tracker, newParts)
                    const dividerType = newState.schema.nodes.dateDivider
                    if (dividerType && missing.length > 0) {
                      const insertPos = tr.doc.content.size - lastNode.nodeSize
                      const nodesToInsert = missing.map((item) =>
                        dividerType.create({
                          blockId: generateBlockId(),
                          level: item.level,
                          date: item.date,
                          collapsed: false,
                        })
                      )
                      tr.insert(insertPos, nodesToInsert)
                      modified = true
                    }
                  }
                }
              }
            }
          }

          // 3. Reconcile divider gaps: clean empty/out-of-order dividers and strictly derive year/month
          if (reconcileDateDividers(tr.doc, tr)) {
            modified = true
          }

          if (!modified) return null
          tr.setMeta('skipDateDividerReconcile', true)
          return tr
        },
      }),
    ]
  },
})
