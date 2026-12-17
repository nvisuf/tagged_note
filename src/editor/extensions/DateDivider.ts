import { Node, mergeAttributes } from '@tiptap/core'
import Document from '@tiptap/extension-document'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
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
      insertDateDivider: (attrs?: Partial<{ level: DateDividerLevel; date: string }>) => ReturnType
      generateMissingDateDividers: () => ReturnType
      insertDateEntryAtChronologicalPosition: (dateStr: string) => ReturnType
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

export function getDefaultDateForLevel(level: DateDividerLevel, ts = Date.now()): string {
  const parts = formatDateParts(ts)
  if (level === 'year') return parts.year
  if (level === 'month') return parts.yearMonth
  return parts.fullDate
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
  const d = trimmed.match(/^\d{4}-\d{1,2}-(\d{1,2})/)
  return d ? d[1].padStart(2, '0') : trimmed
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

export const DateDivider = Node.create({
  name: 'dateDivider',
  atom: true,
  selectable: true,
  draggable: true,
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
      insertDateDivider:
        (attrs) =>
        ({ state, tr, dispatch }) => {
          const dividerType = state.schema.nodes.dateDivider
          if (!dividerType) return false

          const level = normalizeDividerLevel(attrs?.level)
          const date = attrs?.date?.trim() || getDefaultDateForLevel(level)
          const dividerNode = dividerType.create({
            blockId: generateBlockId(),
            level,
            date,
            collapsed: false,
          })

          const { $from } = state.selection
          let insertPos = state.doc.content.size
          if ($from.depth >= 1) {
            insertPos = $from.before(1)
          }

          if (dispatch) {
            tr.insert(insertPos, dividerNode)
            tr.setMeta('skipAutoDateDivider', true)
            dispatch(tr.scrollIntoView())
          }
          return true
        },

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

          const tracker: TrackerState = {}
          let insertPos = state.doc.content.size
          const precedingDividers: Array<{ pos: number; node: ProseMirrorNode }> = []

          let pos = 0
          for (let i = 0; i < state.doc.childCount; i++) {
            const child = state.doc.child(i)
            if (child.type.name === 'dateDivider') {
              const level = normalizeDividerLevel(child.attrs.level)
              const parsed = parseDividerDateParts(level, String(child.attrs.date || ''))
              const isAfterTarget =
                (level === 'year' && Boolean(parsed.year && parsed.year > target.year)) ||
                (level === 'month' && Boolean(parsed.yearMonth && parsed.yearMonth > target.yearMonth)) ||
                (level === 'day' && Boolean(parsed.fullDate && parsed.fullDate > target.fullDate))

              if (isAfterTarget) {
                insertPos = pos
                break
              }
              precedingDividers.push({ pos, node: child })
              advanceTrackerWithDivider(tracker, child)
            } else if (child.type.name === 'boxBlock') {
              if (!tracker.fullDate) {
                const effectiveTs = getEffectiveBoxTimestamp(child.attrs)
                if (effectiveTs !== null) {
                  const boxDate = formatDateParts(effectiveTs).fullDate
                  if (boxDate > target.fullDate) {
                    insertPos = pos
                    break
                  }
                }
              }
            }
            pos += child.nodeSize
          }

          const missing = buildMissingDividers(tracker, target)
          const dividerNodes = missing.map((item) =>
            dividerType.create({
              blockId: generateBlockId(),
              level: item.level,
              date: item.date,
              collapsed: false,
            })
          )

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

          if (dispatch) {
            // Unfold any collapsed enclosing dateDivider above insertPos
            let minSeenRank = Infinity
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

            const nodesToInsert = [...dividerNodes, newBox]
            tr.insert(insertPos, nodesToInsert)
            const newBoxPos =
              insertPos + dividerNodes.reduce((sum, n) => sum + n.nodeSize, 0)
            tr.setSelection(
              TextSelection.near(
                tr.doc.resolve(Math.min(newBoxPos + 2, tr.doc.content.size)),
                1
              )
            )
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
                for (let i = 0; i < lastIndex; i++) {
                  const node = newState.doc.child(i)
                  if (node.type.name === 'dateDivider') {
                    advanceTrackerWithDivider(tracker, node)
                  } else if (node.type.name === 'boxBlock') {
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
                      const insertPos = newState.doc.content.size - lastNode.nodeSize
                      const nodesToInsert = missing.map((item) =>
                        dividerType.create({
                          blockId: generateBlockId(),
                          level: item.level,
                          date: item.date,
                          collapsed: false,
                        })
                      )
                      tr.insert(insertPos, nodesToInsert)
                      tr.setMeta('skipAutoDateDivider', true)
                      modified = true
                    }
                  }
                }
              }
            }
          }

          return modified ? tr : null
        },
      }),
    ]
  },
})
