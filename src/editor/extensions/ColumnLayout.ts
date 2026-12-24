import { mergeAttributes, Node } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import { createColumnDropPlugin } from './column-drop-plugin'
import {
  computeResizedAdjacentWidths,
  dissolveColumnsAtPos,
  equalizeColumnsAtPos,
  findEnclosingColumnLayout,
  MIN_COLUMN_WIDTH,
  normalizeColumnLayoutsInTransaction,
  normalizeColumnWidths,
  setAdjacentColumnWidths,
} from './column-layout-ops'

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    columnLayout: {
      equalizeColumnsAtPos: (layoutPos: number) => ReturnType
      dissolveColumnsAtPos: (layoutPos: number) => ReturnType
      setAdjacentColumnWidths: (
        layoutPos: number,
        leftColIndex: number,
        leftWidth: number,
        rightWidth: number
      ) => ReturnType
    }
  }
}

export const columnNormalizerPluginKey = new PluginKey('columnNormalizer')

function parseColumnWidth(raw: string | null): number | null {
  if (!raw) return null
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed <= 0) return null
  return Math.min(100, Math.max(MIN_COLUMN_WIDTH, Math.round(parsed * 100) / 100))
}

export const Column = Node.create({
  name: 'column',
  content: 'block+',
  defining: true,
  isolating: true,

  addAttributes() {
    return {
      width: {
        default: null,
        parseHTML: (element) => parseColumnWidth(element.getAttribute('data-width')),
        renderHTML: (attributes) => {
          const w = attributes.width
          if (typeof w === 'number' && Number.isFinite(w) && w > 0) {
            return {
              'data-width': String(w),
              style: `flex: ${w} 1 0%`,
            }
          }
          return {}
        },
      },
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-type="column"]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, { 'data-type': 'column', class: 'column-item' }),
      0,
    ]
  },

  addNodeView() {
    return ({ node, getPos, editor }) => {
      let currentNode: ProseMirrorNode = node
      let cleanupResize: (() => void) | null = null

      const dom = document.createElement('div')
      dom.className = 'column-item'
      dom.setAttribute('data-type', 'column')

      const contentDOM = document.createElement('div')
      contentDOM.className = 'column-item-content'

      const handle = document.createElement('div')
      handle.className = 'column-resize-handle'
      handle.setAttribute('contenteditable', 'false')
      handle.setAttribute('draggable', 'false')
      handle.setAttribute('title', '左右拖动调整栏宽（按住 Alt 取消吸附，双击平分栏宽）')

      const bar = document.createElement('div')
      bar.className = 'column-resize-bar'

      const badge = document.createElement('div')
      badge.className = 'column-resize-badge'

      handle.append(bar, badge)
      dom.append(contentDOM, handle)

      const applyWidthStyle = (w: unknown) => {
        if (typeof w === 'number' && Number.isFinite(w) && w > 0) {
          dom.dataset.width = String(w)
          dom.style.flex = `${w} 1 0%`
        } else {
          delete dom.dataset.width
          dom.style.flex = '1 1 0%'
        }
      }

      applyWidthStyle(node.attrs.width)

      const onPointerDown = (e: PointerEvent) => {
        if (e.button !== 0 || !editor.isEditable) return
        e.preventDefault()
        e.stopPropagation()

        const colPos = typeof getPos === 'function' ? getPos() : undefined
        if (typeof colPos !== 'number' || colPos < 0) return

        const $col = editor.state.doc.resolve(colPos)
        if ($col.parent.type.name !== 'columnLayout') return
        const layoutNode = $col.parent
        const layoutPos = $col.before($col.depth)
        const colIndex = $col.index($col.depth)
        if (colIndex < 0 || colIndex >= layoutNode.childCount - 1) return

        const layoutEl = dom.parentElement
        if (!layoutEl) return
        const colEls = Array.from(layoutEl.children).filter((el): el is HTMLElement =>
          el.classList.contains('column-item')
        )
        const nextColEl = colEls[colIndex + 1]
        if (!nextColEl) return

        const totalUsableWidth = colEls.reduce(
          (sum, el) => sum + el.getBoundingClientRect().width,
          0
        )
        if (totalUsableWidth <= 0) return

        const rawWidths: Array<number | null | undefined> = []
        for (let i = 0; i < layoutNode.childCount; i++) {
          rawWidths.push(layoutNode.child(i).attrs?.width as number | null | undefined)
        }
        const startWidths = normalizeColumnWidths(rawWidths, layoutNode.childCount)
        const startLeft = startWidths[colIndex]
        const startRight = startWidths[colIndex + 1]
        const startX = e.clientX
        let latestLeft = startLeft
        let latestRight = startRight

        cleanupResize?.()
        handle.dataset.resizing = 'true'
        badge.textContent = `${Math.round(startLeft)}% | ${Math.round(startRight)}%`

        const onPointerMove = (moveEvent: PointerEvent) => {
          const deltaPercent = ((moveEvent.clientX - startX) / totalUsableWidth) * 100
          const next = computeResizedAdjacentWidths(
            startLeft,
            startRight,
            deltaPercent,
            layoutNode.childCount,
            moveEvent.altKey
          )
          latestLeft = next.left
          latestRight = next.right
          dom.style.flex = `${latestLeft} 1 0%`
          nextColEl.style.flex = `${latestRight} 1 0%`
          badge.textContent = `${Math.round(latestLeft)}% | ${Math.round(latestRight)}%`
        }

        const finish = () => {
          window.removeEventListener('pointermove', onPointerMove)
          window.removeEventListener('pointerup', finish)
          window.removeEventListener('pointercancel', finish)
          cleanupResize = null
          delete handle.dataset.resizing
          badge.textContent = ''
          if (latestLeft !== startLeft || latestRight !== startRight) {
            editor.commands.setAdjacentColumnWidths(
              layoutPos,
              colIndex,
              latestLeft,
              latestRight
            )
          }
        }

        cleanupResize = () => {
          window.removeEventListener('pointermove', onPointerMove)
          window.removeEventListener('pointerup', finish)
          window.removeEventListener('pointercancel', finish)
          delete handle.dataset.resizing
          badge.textContent = ''
        }

        window.addEventListener('pointermove', onPointerMove)
        window.addEventListener('pointerup', finish)
        window.addEventListener('pointercancel', finish)
      }

      const onDoubleClick = (e: MouseEvent) => {
        if (!editor.isEditable) return
        e.preventDefault()
        e.stopPropagation()
        const colPos = typeof getPos === 'function' ? getPos() : undefined
        if (typeof colPos !== 'number' || colPos < 0) return
        const $col = editor.state.doc.resolve(colPos)
        if ($col.parent.type.name !== 'columnLayout') return
        const layoutPos = $col.before($col.depth)
        editor.commands.equalizeColumnsAtPos(layoutPos)
      }

      handle.addEventListener('pointerdown', onPointerDown)
      handle.addEventListener('dblclick', onDoubleClick)

      return {
        dom,
        contentDOM,
        update(updatedNode) {
          if (updatedNode.type !== currentNode.type) return false
          currentNode = updatedNode
          applyWidthStyle(updatedNode.attrs.width)
          return true
        },
        stopEvent(event) {
          return handle.contains(event.target as globalThis.Node | null)
        },
        ignoreMutation(mutation) {
          if (handle.contains(mutation.target)) return true
          if (mutation.type === 'attributes' && mutation.target === dom) return true
          return false
        },
        destroy() {
          cleanupResize?.()
          handle.removeEventListener('pointerdown', onPointerDown)
          handle.removeEventListener('dblclick', onDoubleClick)
        },
      }
    }
  },

  addKeyboardShortcuts() {
    return {
      Backspace: () => {
        const { state } = this.editor
        const { selection } = state
        if (!selection.empty) return false
        const { $from } = selection
        if (
          $from.parent.type.name !== 'paragraph' ||
          $from.parent.content.size !== 0 ||
          $from.parentOffset !== 0 ||
          $from.depth < 3
        ) {
          return false
        }
        const info = findEnclosingColumnLayout($from)
        if (!info) return false
        const colNode = $from.node(info.columnDepth)
        if (colNode.childCount !== 1) return false

        const tr = state.tr
        const colStart = info.columnPos
        const colEnd = colStart + colNode.nodeSize
        tr.delete(colStart, colEnd)
        normalizeColumnLayoutsInTransaction(tr)

        const targetPos =
          info.columnIndex > 0
            ? Math.max(0, Math.min(colStart - 1, tr.doc.content.size))
            : Math.min(colStart, tr.doc.content.size)
        tr.setSelection(TextSelection.near(tr.doc.resolve(targetPos), info.columnIndex > 0 ? -1 : 1))
        this.editor.view.dispatch(tr.scrollIntoView())
        return true
      },
    }
  },
})

export const ColumnLayout = Node.create({
  name: 'columnLayout',
  group: 'block',
  content: 'column+',
  defining: true,

  parseHTML() {
    return [{ tag: 'div[data-type="column-layout"]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, { 'data-type': 'column-layout', class: 'column-layout' }),
      0,
    ]
  },

  addCommands() {
    return {
      equalizeColumnsAtPos:
        (layoutPos: number) =>
        ({ tr, dispatch }) => {
          const changed = equalizeColumnsAtPos(tr, layoutPos)
          if (changed && dispatch) dispatch(tr)
          return changed
        },
      dissolveColumnsAtPos:
        (layoutPos: number) =>
        ({ tr, dispatch }) => {
          const changed = dissolveColumnsAtPos(tr, layoutPos)
          if (changed && dispatch) dispatch(tr.scrollIntoView())
          return changed
        },
      setAdjacentColumnWidths:
        (layoutPos: number, leftColIndex: number, leftWidth: number, rightWidth: number) =>
        ({ tr, dispatch }) => {
          const changed = setAdjacentColumnWidths(tr, layoutPos, leftColIndex, leftWidth, rightWidth)
          if (changed && dispatch) {
            tr.setMeta('skipAutoDateDivider', true)
            dispatch(tr)
          }
          return changed
        },
    }
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: columnNormalizerPluginKey,
        appendTransaction(transactions, _oldState, newState) {
          if (!transactions.some((t) => t.docChanged)) return null
          const tr = newState.tr
          const modified = normalizeColumnLayoutsInTransaction(tr)
          return modified ? tr : null
        },
      }),
      createColumnDropPlugin(),
    ]
  },
})
