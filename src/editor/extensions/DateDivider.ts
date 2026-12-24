import { Node, mergeAttributes } from '@tiptap/core'
import Document from '@tiptap/extension-document'
import { GapCursor } from '@tiptap/pm/gapcursor'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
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
import {
  advanceTrackerWithDivider,
  buildMissingDividers,
  computeHiddenPositions,
  createDateDividerNode,
  insertBoxUnderDate,
  normalizeDividerLevel,
  parseFlexibleDateString,
  reconcileDateDividers,
  type TrackerState,
} from './date-divider-logic'

export {
  DATE_LEVEL_RANK,
  computeHiddenPositions,
  getDividerDisplayLabel,
  getSectionStats,
  normalizeDividerLevel,
  parseFlexibleDateString,
  reconcileDateDividers,
} from './date-divider-logic'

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
                      createDateDividerNode(dividerType, item.level, item.date)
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
          const newBox = boxType.create(
            {
              blockId: generateBlockId(),
              createdAt: now,
              updatedAt: now,
              customCreatedAt: applyDateToTimestamp(null, 'day', target.fullDate, false),
              customCreatedAtHasTime: false,
              timestampSource: 'manual',
              width: 100,
              collapsed: false,
            },
            paragraphType.create()
          )

          if (dispatch) {
            insertBoxUnderDate(tr, target, newBox, dividerType)
            tr.setMeta('skipAutoDateDivider', true)
            dispatch(tr.scrollIntoView())
          }
          return true
        },

      reconcileDateDividers:
        () =>
        ({ state, tr, dispatch }) => {
          if (!reconcileDateDividers(state.doc, tr)) return false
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

          if (tr.doc.resolve(boxPos).depth !== 0) return false

          const boxNode = tr.doc.nodeAt(boxPos)
          if (!boxNode || boxNode.type.name !== 'boxBlock') return false

          let currentDayDate: string | null = null
          let scanPos = 0
          for (let i = 0; i < tr.doc.childCount; i++) {
            const child = tr.doc.child(i)
            if (scanPos === boxPos) break
            if (
              child.type.name === 'dateDivider' &&
              normalizeDividerLevel(child.attrs.level) === 'day'
            ) {
              currentDayDate =
                parseFlexibleDateString(String(child.attrs.date || ''))?.fullDate ?? null
            }
            scanPos += child.nodeSize
          }
          if (currentDayDate === target.fullDate) {
            return true
          }

          if (dispatch) {
            tr.delete(boxPos, boxPos + boxNode.nodeSize)
            insertBoxUnderDate(tr, target, boxNode, dividerType)
            tr.setMeta('skipAutoDateDivider', true)
            dispatch(tr.scrollIntoView())
          }
          return true
        },
    }
  },

  addProseMirrorPlugins() {
    const buildDateFoldDecorations = (doc: ProseMirrorNode): DecorationSet => {
      const hiddenPositions = computeHiddenPositions(doc)
      if (hiddenPositions.size === 0) return DecorationSet.empty

      const decorations: Decoration[] = []
      hiddenPositions.forEach((pos) => {
        const node = doc.nodeAt(pos)
        if (node) {
          decorations.push(
            Decoration.node(pos, pos + node.nodeSize, {
              class: 'date-folded-hidden',
            })
          )
        }
      })
      return DecorationSet.create(doc, decorations)
    }

    return [
      new Plugin<DecorationSet>({
        key: dateDividerFoldPluginKey,
        state: {
          init(_, state) {
            return buildDateFoldDecorations(state.doc)
          },
          apply(tr, oldSet, _oldState, newState) {
            if (!tr.docChanged) return oldSet
            return buildDateFoldDecorations(newState.doc)
          },
        },
        props: {
          decorations(state) {
            return dateDividerFoldPluginKey.getState(state) ?? DecorationSet.empty
          },
        },
      }),

      new Plugin({
        key: dateDividerAutoPluginKey,
        appendTransaction(transactions, oldState, newState) {
          if (!transactions.some((t) => t.docChanged)) return null
          if (
            transactions.some(
              (t) =>
                Boolean(t.getMeta('skipDateDividerReconcile')) ||
                Boolean(t.getMeta('fromPeerSync')) ||
                Boolean(t.getMeta('fromSyncGroup')) ||
                Boolean(t.getMeta('isDateSortReorder'))
            )
          ) {
            return null
          }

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
                if (
                  (node.type.name === 'boxBlock' || node.type.name === 'dateDivider') &&
                  node.attrs.blockId
                ) {
                  oldIds.add(String(node.attrs.blockId))
                }
                return true
              })

              const prevChild = newState.doc.child(lastIndex - 1)
              const prevChildId = prevChild.attrs.blockId as string | null
              const isEndAppend =
                !oldIds.has(lastBlockId) && Boolean(prevChildId && oldIds.has(prevChildId))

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
                      tr.insert(
                        insertPos,
                        missing.map((item) =>
                          createDateDividerNode(dividerType, item.level, item.date)
                        )
                      )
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
          if (
            newState.selection instanceof GapCursor &&
            (newState.selection.$from.nodeAfter?.type.name === 'image' ||
              newState.selection.$from.nodeBefore?.type.name === 'image')
          ) {
            const mappedPos = Math.min(
              Math.max(0, tr.mapping.map(newState.selection.$from.pos)),
              tr.doc.content.size
            )
            const $mapped = tr.doc.resolve(mappedPos)
            if (
              $mapped.nodeAfter?.type.name === 'image' ||
              $mapped.nodeBefore?.type.name === 'image'
            ) {
              tr.setSelection(new GapCursor($mapped))
            }
          }
          tr.setMeta('skipDateDividerReconcile', true)
          return tr
        },
      }),
    ]
  },
})
