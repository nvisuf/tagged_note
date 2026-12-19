import type { Editor } from '@tiptap/core'
import { Extension, Node, mergeAttributes } from '@tiptap/core'
import Document from '@tiptap/extension-document'
import type { Node as ProseMirrorNode, ResolvedPos } from '@tiptap/pm/model'
import { GapCursor } from '@tiptap/pm/gapcursor'
import {
  NodeSelection,
  Plugin,
  PluginKey,
  TextSelection,
  type EditorState,
  type Transaction,
} from '@tiptap/pm/state'
import { liftTarget } from '@tiptap/pm/transform'
import type { EditorView } from '@tiptap/pm/view'
import { ReactNodeViewRenderer } from '@tiptap/react'
import { BoxNodeView } from '../components/BoxNodeView'
import { getBoxTagBindings, getTagIdsFromBindings, mergeBoxTagBindings } from '../../utils/tag-instance'
import { CROSS_EDITOR_DRAG_MIME, getActiveCrossEditorDrag } from '../editor-registry'

export const SNAP_WIDTHS = [25, 33, 50, 66, 75, 100] as const
const SNAP_THRESHOLD = 2.5
const MIN_BOX_WIDTH = 20
const MAX_BOX_WIDTH = 100
const DROP_EDGE_RATIO = 0.25
const AUTO_SCROLL_EDGE_PX = 80

export const boxDropAssistPluginKey = new PluginKey('boxDropAssist')
export const imageSideCursorPluginKey = new PluginKey('imageSideCursor')
export const imeCompositionGuardPluginKey = new PluginKey('imeCompositionGuard')

const IME_GUARD_WINDOW_MS = 80
const imeViewTrackerMap = new WeakMap<EditorView, { lastCompositionEndAt: number }>()

/**
 * Returns true when ProseMirror is actively composing or within a short window after compositionend.
 */
export function isImeComposingOrJustEnded(view: EditorView): boolean {
  if (view.composing) return true
  const tracker = imeViewTrackerMap.get(view)
  return Boolean(tracker && Date.now() - tracker.lastCompositionEndAt < IME_GUARD_WINDOW_MS)
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    boxBlock: {
      insertSiblingBox: () => ReturnType
      insertNestedBox: () => ReturnType
      exitToParentBoxNextLine: () => ReturnType
      wrapParagraphInNestedBox: () => ReturnType
      wrapBlockAtPosInNestedBox: (pos: number) => ReturnType
      mergeNextBoxForward: () => ReturnType
      mergePrevBoxBackward: () => ReturnType
    }
  }
}

/**
 * Clamp width percentage to [20, 100] and snap to common column fractions unless disabled.
 */
export function snapBoxWidth(rawPercent: number, disableSnap = false): number {
  if (!Number.isFinite(rawPercent)) return MAX_BOX_WIDTH
  const clamped = Math.min(MAX_BOX_WIDTH, Math.max(MIN_BOX_WIDTH, rawPercent))
  if (!disableSnap) {
    for (const target of SNAP_WIDTHS) {
      if (Math.abs(clamped - target) <= SNAP_THRESHOLD) {
        return target
      }
    }
  }
  return Math.round(clamped)
}

function firstNonEmptyLine(text: string): string | null {
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (trimmed) return trimmed
  }
  return null
}

/**
 * Extract a single-line summary from the first child of a boxBlock.
 */
export function getBoxSummaryText(node: ProseMirrorNode): string {
  const firstChild = node.firstChild
  if (!firstChild) return '空盒子'

  const typeName = firstChild.type.name

  if (typeName === 'boxBlock') {
    const nested = getBoxSummaryText(firstChild)
    return nested === '空盒子' ? '嵌套盒子' : `↳ ${nested}`
  }

  if (typeName === 'image') {
    const alt = typeof firstChild.attrs?.alt === 'string' ? firstChild.attrs.alt.trim() : ''
    return `[图片] ${alt || '未命名图片'}`
  }

  if (typeName === 'assetFile') {
    const name = typeof firstChild.attrs?.name === 'string' ? firstChild.attrs.name.trim() : ''
    return `[文件] ${name || '未命名文件'}`
  }

  if (typeName === 'rawHtmlBlock') {
    const rawHtml = typeof firstChild.attrs?.html === 'string' ? firstChild.attrs.html : ''
    const plain = rawHtml
      .replace(/<\/(p|div|li|h[1-6]|tr|blockquote|pre)>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]*>/g, '')
    return firstNonEmptyLine(plain) || '[HTML 块]'
  }

  if (typeName === 'horizontalRule') {
    return '[分割线]'
  }

  if (typeName === 'blockMath') {
    const latex = typeof firstChild.attrs?.latex === 'string' ? firstChild.attrs.latex.trim() : ''
    return latex ? `[公式] ${latex}` : '[公式]'
  }

  const text = firstChild.textBetween(0, firstChild.content.size, '\n', '\n')
  return firstNonEmptyLine(text) || '空盒子'
}

function findClosestBoxBlockDepth($pos: ResolvedPos): number | null {
  for (let d = $pos.depth; d >= 1; d--) {
    if ($pos.node(d).type.name === 'boxBlock') {
      return d
    }
  }
  return null
}

/**
 * Move a boxBlock node before or after another boxBlock node cleanly.
 * Returns null if source/target are invalid or target is inside source.
 */
export function moveBoxBlockRelative(
  state: EditorState,
  sourcePos: number,
  targetPos: number,
  placement: 'before' | 'after'
): Transaction | null {
  const sourceNode = state.doc.nodeAt(sourcePos)
  const targetNode = state.doc.nodeAt(targetPos)
  if (!sourceNode || sourceNode.type.name !== 'boxBlock') return null
  if (!targetNode || targetNode.type.name !== 'boxBlock') return null

  if (targetPos >= sourcePos && targetPos < sourcePos + sourceNode.nodeSize) {
    return null
  }

  const rawInsertPos =
    placement === 'before' ? targetPos : targetPos + targetNode.nodeSize
  const tr = state.tr
  tr.delete(sourcePos, sourcePos + sourceNode.nodeSize)
  const mappedInsertPos = tr.mapping.map(rawInsertPos)
  tr.insert(mappedInsertPos, sourceNode)
  tr.setSelection(
    TextSelection.near(
      tr.doc.resolve(Math.min(mappedInsertPos + 2, tr.doc.content.size))
    )
  )
  return tr.scrollIntoView()
}

function findScrollableContainer(startEl: HTMLElement): HTMLElement | null {
  let el: HTMLElement | null = startEl.parentElement
  while (el) {
    const style = window.getComputedStyle(el)
    const overflowY = style.overflowY
    if (
      (overflowY === 'auto' || overflowY === 'scroll') &&
      el.scrollHeight > el.clientHeight
    ) {
      return el
    }
    el = el.parentElement
  }
  return (document.scrollingElement as HTMLElement | null) ?? null
}

export function resolveBoxShellTarget(
  view: EditorView,
  event: DragEvent
): { shellEl: HTMLElement; pos: number; placement: 'before' | 'after' | null } | null {
  const targetEl = event.target as HTMLElement | null
  if (!targetEl) return null

  let shellEl = targetEl.closest?.('.box-block-shell') as HTMLElement | null
  if (!shellEl) {
    const renderer = targetEl.closest?.('.node-boxBlock') as HTMLElement | null
    shellEl = (renderer?.querySelector?.(':scope > .box-block-shell') as HTMLElement | null) ?? null
  }
  if (!shellEl || !view.dom.contains(shellEl)) return null

  try {
    const domPos = view.posAtDOM(shellEl, 0)
    const $pos = view.state.doc.resolve(domPos)
    const expectedRenderer = shellEl.parentElement?.classList.contains('react-renderer')
      ? shellEl.parentElement
      : shellEl

    let matchedPos: number | null = null
    for (let d = $pos.depth; d >= 1; d--) {
      if ($pos.node(d).type.name === 'boxBlock') {
        const candidatePos = $pos.before(d)
        const candidateDom = view.nodeDOM(candidatePos)
        if (candidateDom === expectedRenderer || candidateDom === shellEl) {
          matchedPos = candidatePos
          break
        }
        if (matchedPos === null) {
          matchedPos = candidatePos
        }
      }
    }

    if (matchedPos === null) return null

    const rect = shellEl.getBoundingClientRect()
    const ratio = rect.height > 0 ? (event.clientY - rect.top) / rect.height : 0.5
    const placement: 'before' | 'after' | null =
      ratio <= DROP_EDGE_RATIO
        ? 'before'
        : ratio >= 1 - DROP_EDGE_RATIO
          ? 'after'
          : null

    return { shellEl, pos: matchedPos, placement }
  } catch {
    return null
  }
}

function createBoxDropAssistPlugin(): Plugin {
  return new Plugin({
    key: boxDropAssistPluginKey,
    view(editorView) {
      let isEditorDragging = false
      let scrollRafId: number | null = null
      let scrollSpeed = 0
      let scrollTargetEl: HTMLElement | null = null

      const clearDropIndicator = () => {
        editorView.dom
          .querySelectorAll('[data-drop-position]')
          .forEach((el) => el.removeAttribute('data-drop-position'))
      }

      const stopAutoScroll = () => {
        scrollSpeed = 0
        scrollTargetEl = null
        if (scrollRafId !== null) {
          window.cancelAnimationFrame(scrollRafId)
          scrollRafId = null
        }
      }

      const stepAutoScroll = () => {
        if (scrollSpeed !== 0 && scrollTargetEl) {
          scrollTargetEl.scrollTop += scrollSpeed
          scrollRafId = window.requestAnimationFrame(stepAutoScroll)
        } else {
          scrollRafId = null
        }
      }

      const updateAutoScroll = (clientY: number) => {
        const container = findScrollableContainer(editorView.dom)
        if (!container) {
          stopAutoScroll()
          return
        }

        const isRootScroller =
          container === document.scrollingElement ||
          container === document.documentElement ||
          container === document.body
        const rect = isRootScroller
          ? { top: 0, bottom: window.innerHeight }
          : container.getBoundingClientRect()

        let nextSpeed = 0
        if (clientY < rect.top + AUTO_SCROLL_EDGE_PX) {
          const factor = 1 - Math.max(0, clientY - rect.top) / AUTO_SCROLL_EDGE_PX
          nextSpeed = -Math.round(6 + 12 * factor)
        } else if (clientY > rect.bottom - AUTO_SCROLL_EDGE_PX) {
          const factor = 1 - Math.max(0, rect.bottom - clientY) / AUTO_SCROLL_EDGE_PX
          nextSpeed = Math.round(6 + 12 * factor)
        }

        if (nextSpeed === 0) {
          stopAutoScroll()
          return
        }

        scrollSpeed = nextSpeed
        scrollTargetEl = container
        if (scrollRafId === null) {
          scrollRafId = window.requestAnimationFrame(stepAutoScroll)
        }
      }

      const onWindowDragStart = (event: DragEvent) => {
        const target = event.target as HTMLElement | null
        if (target && editorView.dom.contains(target)) {
          isEditorDragging = true
        }
      }

      const onWindowDragOver = (event: DragEvent) => {
        if (!isEditorDragging && !(editorView as unknown as { dragging?: unknown }).dragging) {
          return
        }
        updateAutoScroll(event.clientY)
      }

      const onWindowDragFinish = () => {
        isEditorDragging = false
        clearDropIndicator()
        stopAutoScroll()
      }

      editorView.dom.addEventListener('dragstart', onWindowDragStart)
      window.addEventListener('dragover', onWindowDragOver)
      window.addEventListener('drop', onWindowDragFinish)
      window.addEventListener('dragend', onWindowDragFinish)

      return {
        destroy() {
          editorView.dom.removeEventListener('dragstart', onWindowDragStart)
          window.removeEventListener('dragover', onWindowDragOver)
          window.removeEventListener('drop', onWindowDragFinish)
          window.removeEventListener('dragend', onWindowDragFinish)
          clearDropIndicator()
          stopAutoScroll()
        },
      }
    },
    props: {
      handleDOMEvents: {
        dragover(view, event) {
          const dragging = (view as unknown as {
            dragging?: { slice?: { content?: { firstChild?: ProseMirrorNode | null } } }
          }).dragging
          const isOwnEditorDragging = Boolean(dragging)
          const draggedNode = dragging?.slice?.content?.firstChild
          const hasIntraBoxDrag = Boolean(draggedNode && draggedNode.type.name === 'boxBlock')

          const dtTypes = event.dataTransfer?.types ? Array.from(event.dataTransfer.types) : []
          const hasTreeAssetDrag = dtTypes.includes('application/x-tagged-note-tree')
          const crossDrag = !isOwnEditorDragging ? getActiveCrossEditorDrag() : null
          const hasCrossDragMime = !isOwnEditorDragging && dtTypes.includes(CROSS_EDITOR_DRAG_MIME)

          if (crossDrag && crossDrag.kind === 'boxBlock') {
            const resolved = resolveBoxShellTarget(view, event)
            if (resolved && resolved.placement) {
              event.preventDefault()
              if (event.dataTransfer) {
                event.dataTransfer.dropEffect = event.ctrlKey || event.altKey ? 'copy' : 'move'
              }
              view.dom
                .querySelectorAll('[data-drop-position]')
                .forEach((el) => {
                  if (el !== resolved.shellEl) el.removeAttribute('data-drop-position')
                })
              resolved.shellEl.setAttribute('data-drop-position', resolved.placement)
              return true
            }
            event.preventDefault()
            return false
          }

          if (hasTreeAssetDrag || hasCrossDragMime || (crossDrag && crossDrag.kind === 'block')) {
            event.preventDefault()
            if (event.dataTransfer) {
              event.dataTransfer.dropEffect =
                hasTreeAssetDrag || event.ctrlKey || event.altKey ? 'copy' : 'move'
            }
            return false
          }

          if (!hasIntraBoxDrag) {
            return false
          }

          const resolved = resolveBoxShellTarget(view, event)
          if (!resolved || !resolved.placement) {
            // Clear existing indicator on middle 50% so native dropcursor takes over
            view.dom
              .querySelectorAll('[data-drop-position]')
              .forEach((el) => el.removeAttribute('data-drop-position'))
            return false
          }

          const sel = view.state.selection
          if (sel instanceof NodeSelection && sel.node.type.name === 'boxBlock') {
            if (resolved.pos >= sel.from && resolved.pos < sel.from + sel.node.nodeSize) {
              view.dom
                .querySelectorAll('[data-drop-position]')
                .forEach((el) => el.removeAttribute('data-drop-position'))
              return false
            }
          }

          event.preventDefault()
          view.dom
            .querySelectorAll('[data-drop-position]')
            .forEach((el) => {
              if (el !== resolved.shellEl) el.removeAttribute('data-drop-position')
            })
          resolved.shellEl.setAttribute('data-drop-position', resolved.placement)
          return true
        },
      },
      handleDrop(view, event, slice, moved) {
        if (!moved) return false
        const draggedNode = slice.content.firstChild
        if (!draggedNode || draggedNode.type.name !== 'boxBlock') {
          return false
        }

        const resolved = resolveBoxShellTarget(view, event)
        view.dom
          .querySelectorAll('[data-drop-position]')
          .forEach((el) => el.removeAttribute('data-drop-position'))

        if (!resolved || !resolved.placement) {
          return false
        }

        const sel = view.state.selection
        if (!(sel instanceof NodeSelection) || sel.node.type.name !== 'boxBlock') {
          return false
        }

        const tr = moveBoxBlockRelative(
          view.state,
          sel.from,
          resolved.pos,
          resolved.placement
        )
        if (!tr) return false

        view.dispatch(tr)
        return true
      },
    },
  })
}

/**
 * Detect whether current GapCursor sits immediately on the left or right of a block image.
 */
export function getImageSideCursor(
  state: EditorState
): { pos: number; side: 'left' | 'right' } | null {
  if (!(state.selection instanceof GapCursor)) return null
  const { $from } = state.selection
  if ($from.nodeAfter?.type.name === 'image') {
    return { pos: $from.pos, side: 'left' }
  }
  if ($from.nodeBefore?.type.name === 'image') {
    return { pos: $from.pos - $from.nodeBefore.nodeSize, side: 'right' }
  }
  return null
}

function createImageSideCursorPlugin(): Plugin {
  return new Plugin({
    key: imageSideCursorPluginKey,
    view(editorView) {
      let activeEl: HTMLElement | null = null

      const clear = () => {
        if (activeEl) {
          activeEl.classList.remove('image-cursor-left', 'image-cursor-right')
          activeEl = null
        }
      }

      const sync = (view: EditorView) => {
        clear()
        const hit = getImageSideCursor(view.state)
        if (!hit) return
        const rawDom = view.nodeDOM(hit.pos)
        if (!(rawDom instanceof HTMLElement)) return
        const targetEl =
          (rawDom.closest?.('[data-resize-container]') as HTMLElement | null) ?? rawDom
        targetEl.classList.add(
          hit.side === 'left' ? 'image-cursor-left' : 'image-cursor-right'
        )
        activeEl = targetEl
      }

      sync(editorView)

      return {
        update(view) {
          sync(view)
        },
        destroy() {
          clear()
        },
      }
    },
    props: {
      handleDOMEvents: {
        mousedown(view, event) {
          if (event.button !== 0 || !view.editable) return false
          const target = event.target as HTMLElement | null
          if (!target || target.closest?.('[data-resize-handle]')) return false

          const container = target.closest?.(
            '[data-resize-container][data-node="image"]'
          ) as HTMLElement | null
          if (!container || !view.dom.contains(container)) return false

          const imgEl = (container.querySelector('img') ??
            container.querySelector('[data-resize-wrapper]') ??
            container) as HTMLElement
          const rect = imgEl.getBoundingClientRect()
          const isLeft = event.clientX <= rect.left + 8
          const isRight = event.clientX >= rect.right - 8
          if (!isLeft && !isRight) return false

          try {
            const domPos = view.posAtDOM(container, 0)
            let imgPos: number | null = null
            if (view.state.doc.nodeAt(domPos)?.type.name === 'image') {
              imgPos = domPos
            } else if (
              domPos > 0 &&
              view.state.doc.nodeAt(domPos - 1)?.type.name === 'image'
            ) {
              imgPos = domPos - 1
            }
            if (imgPos === null) return false

            const imgNode = view.state.doc.nodeAt(imgPos)
            if (!imgNode) return false

            const targetPos = isLeft ? imgPos : imgPos + imgNode.nodeSize
            event.preventDefault()
            view.dispatch(
              view.state.tr.setSelection(
                new GapCursor(view.state.doc.resolve(targetPos))
              )
            )
            view.focus()
            return true
          } catch {
            return false
          }
        },
      },
    },
  })
}

function createImeCompositionGuardPlugin(): Plugin {
  let compositionStartPos: number | null = null
  let expectedDocSizeAfterCancel: number | null = null
  let pendingCancelledPos: number | null = null
  let pendingCancelledUntil = 0
  let lastWindowPointerDownAt = 0
  let recoveryTimers: Array<ReturnType<typeof setTimeout>> = []

  const clearRecoveryTimers = () => {
    for (const timerId of recoveryTimers) {
      clearTimeout(timerId)
    }
    recoveryTimers = []
  }

  const clearPendingCancel = () => {
    clearRecoveryTimers()
    pendingCancelledPos = null
    pendingCancelledUntil = 0
    expectedDocSizeAfterCancel = null
  }

  const getDomSelection = (view: EditorView): Selection | null => {
    const rootWithSel = view.root as unknown as { getSelection?: () => Selection | null }
    return rootWithSel.getSelection?.() ?? window.getSelection()
  }

  const restoreDomFocusAndCaretIfBroken = (
    view: EditorView,
    savedPos: number,
    expectedDocSize: number | null
  ) => {
    if (view.isDestroyed || !view.editable || view.composing) return
    if (typeof document !== 'undefined' && typeof document.hasFocus === 'function' && !document.hasFocus()) {
      return
    }
    if (expectedDocSize !== null && view.state.doc.content.size !== expectedDocSize) {
      return
    }

    const activeEl = document.activeElement
    if (
      activeEl &&
      activeEl !== document.body &&
      activeEl !== document.documentElement &&
      !view.dom.contains(activeEl)
    ) {
      return
    }

    const targetPos = Math.max(0, Math.min(savedPos, view.state.doc.content.size))
    const $target = view.state.doc.resolve(targetPos)
    if (!$target.parent.isTextblock) return

    const hasFocus = view.hasFocus()
    const domSel = getDomSelection(view)
    const focusNode = domSel?.focusNode ?? null
    const focusEl = focusNode
      ? focusNode.nodeType === 1
        ? (focusNode as Element)
        : focusNode.parentElement
      : null
    const isInNonEditable = Boolean(focusEl?.closest('[contenteditable="false"]'))
    const domSelBroken =
      !hasFocus ||
      !domSel ||
      domSel.rangeCount === 0 ||
      !focusNode ||
      !view.dom.contains(focusNode) ||
      isInNonEditable
    const pmSelJumped =
      view.state.selection.from !== targetPos || view.state.selection.to !== targetPos

    if (!domSelBroken && !pmSelJumped) return

    try {
      if (!hasFocus) {
        view.dom.focus({ preventScroll: true })
      }
      if (pmSelJumped) {
        view.dispatch(
          view.state.tr
            .setSelection(TextSelection.create(view.state.doc, targetPos))
            .setMeta('imeSelectionRestored', true)
        )
      }
      const domPos = view.domAtPos(targetPos)
      const sel = getDomSelection(view)
      if (sel && domPos.node && view.dom.contains(domPos.node)) {
        const range = document.createRange()
        range.setStart(domPos.node, domPos.offset)
        range.collapse(true)
        sel.removeAllRanges()
        sel.addRange(range)
      }
    } catch {
      // Ignore transient DOM errors during teardown or layout
    }
  }

  return new Plugin({
    key: imeCompositionGuardPluginKey,
    view() {
      const onWindowPointer = () => {
        lastWindowPointerDownAt = Date.now()
        clearPendingCancel()
      }
      window.addEventListener('pointerdown', onWindowPointer, true)
      window.addEventListener('mousedown', onWindowPointer, true)
      return {
        destroy() {
          window.removeEventListener('pointerdown', onWindowPointer, true)
          window.removeEventListener('mousedown', onWindowPointer, true)
          clearPendingCancel()
        },
      }
    },
    props: {
      handleDOMEvents: {
        compositionstart(view) {
          clearRecoveryTimers()
          compositionStartPos = view.state.selection.from
          expectedDocSizeAfterCancel =
            view.state.doc.content.size - (view.state.selection.to - view.state.selection.from)
          pendingCancelledPos = null
          pendingCancelledUntil = 0
          return false
        },
        compositionend(view, event) {
          const now = Date.now()
          const tracker = imeViewTrackerMap.get(view)
          if (tracker) {
            tracker.lastCompositionEndAt = now
          } else {
            imeViewTrackerMap.set(view, { lastCompositionEndAt: now })
          }

          if (!event.data && compositionStartPos !== null && now - lastWindowPointerDownAt >= 200) {
            const savedPos = compositionStartPos
            const savedExpectedSize = expectedDocSizeAfterCancel
            clearRecoveryTimers()
            pendingCancelledPos = savedPos
            pendingCancelledUntil = now + IME_GUARD_WINDOW_MS
            recoveryTimers.push(
              setTimeout(() => restoreDomFocusAndCaretIfBroken(view, savedPos, savedExpectedSize), 0),
              setTimeout(() => restoreDomFocusAndCaretIfBroken(view, savedPos, savedExpectedSize), 35)
            )
          } else {
            clearPendingCancel()
          }
          compositionStartPos = null
          return false
        },
        mousedown() {
          clearPendingCancel()
          return false
        },
        pointerdown() {
          clearPendingCancel()
          return false
        },
        keydown(_view, event) {
          if (!event.isComposing && event.keyCode !== 229) {
            clearPendingCancel()
          }
          return false
        },
      },
    },
    appendTransaction(transactions, _oldState, newState) {
      if (pendingCancelledPos === null) return null

      if (Date.now() > pendingCancelledUntil) {
        clearPendingCancel()
        return null
      }

      if (
        transactions.some(
          (t) => Boolean(t.getMeta('imeSelectionRestored')) || Boolean(t.getMeta('pointer'))
        )
      ) {
        return null
      }

      if (
        expectedDocSizeAfterCancel !== null &&
        newState.doc.content.size !== expectedDocSizeAfterCancel
      ) {
        return null
      }

      const targetPos = Math.max(0, Math.min(pendingCancelledPos, newState.doc.content.size))
      const $target = newState.doc.resolve(targetPos)
      if (
        $target.parent.isTextblock &&
        (newState.selection.from !== targetPos || newState.selection.to !== targetPos)
      ) {
        return newState.tr
          .setSelection(TextSelection.create(newState.doc, targetPos))
          .setMeta('imeSelectionRestored', true)
      }

      return null
    },
  })
}

export const BoxDocument = Document.extend({
  content: 'boxBlock+',
})

export const BoxBlock = Node.create({
  name: 'boxBlock',
  priority: 1000,
  group: 'block',
  content: 'block+',
  defining: true,
  draggable: true,

  addAttributes() {
    return {
      width: {
        default: 100,
        parseHTML: (element) => {
          const raw = element.getAttribute('data-width')
          if (!raw) return 100
          const parsed = Number(raw)
          return Number.isFinite(parsed)
            ? Math.min(MAX_BOX_WIDTH, Math.max(MIN_BOX_WIDTH, Math.round(parsed)))
            : 100
        },
        renderHTML: (attributes) => {
          return { 'data-width': String(attributes.width ?? 100) }
        },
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
    return [{ tag: 'div[data-type="box-block"]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'box-block' }), 0]
  },

  addNodeView() {
    return ReactNodeViewRenderer(BoxNodeView)
  },

  addExtensions() {
    return [BoxSafeClearNodes]
  },

  addProseMirrorPlugins() {
    return [
      createBoxDropAssistPlugin(),
      createImageSideCursorPlugin(),
      createImeCompositionGuardPlugin(),
    ]
  },

  addCommands() {
    return {
      insertSiblingBox:
        () =>
        ({ state, tr, dispatch }) => {
          if (
            tr.selection instanceof NodeSelection &&
            tr.selection.node.type.name === 'rawHtmlBlock'
          ) {
            return false
          }

          const boxType = state.schema.nodes.boxBlock
          const paragraphType = state.schema.nodes.paragraph
          if (!boxType || !paragraphType) return false

          if (!tr.selection.empty) {
            tr.deleteSelection()
          }

          const { $from } = tr.selection
          const depth = findClosestBoxBlockDepth($from)

          if (depth !== null) {
            const boxNode = $from.node(depth)
            const boxPos = $from.before(depth)
            const boxEndPos = $from.after(depth)
            const childIndex = $from.index(depth)

            const headChildren: ProseMirrorNode[] = []
            const tailChildren: ProseMirrorNode[] = []

            if ($from.depth === depth + 1 && $from.parent.isTextblock) {
              const textBlock = $from.parent
              const offset = $from.parentOffset
              const size = textBlock.content.size

              for (let i = 0; i < childIndex; i++) {
                headChildren.push(boxNode.child(i))
              }

              if (offset > 0 && offset < size) {
                const beforeNode = textBlock.type.create(
                  textBlock.attrs,
                  textBlock.content.cut(0, offset),
                  textBlock.marks
                )
                const afterNode = textBlock.type.create(
                  textBlock.attrs,
                  textBlock.content.cut(offset, size),
                  textBlock.marks
                )
                headChildren.push(beforeNode)
                tailChildren.push(afterNode)
              } else if (offset === 0) {
                tailChildren.push(textBlock)
              } else {
                headChildren.push(textBlock)
              }

              for (let i = childIndex + 1; i < boxNode.childCount; i++) {
                tailChildren.push(boxNode.child(i))
              }
            } else if ($from.depth === depth) {
              for (let i = 0; i < boxNode.childCount; i++) {
                if (i < childIndex) {
                  headChildren.push(boxNode.child(i))
                } else {
                  tailChildren.push(boxNode.child(i))
                }
              }
            } else {
              for (let i = 0; i < boxNode.childCount; i++) {
                if (i <= childIndex) {
                  headChildren.push(boxNode.child(i))
                } else {
                  tailChildren.push(boxNode.child(i))
                }
              }
            }

            if (headChildren.length === 0) {
              headChildren.push(paragraphType.create())
            }
            if (tailChildren.length === 0) {
              tailChildren.push(paragraphType.create())
            }

            const updatedFirstBox = boxType.create(boxNode.attrs, headChildren)
            const newSiblingBox = boxType.create(
              {
                ...boxNode.attrs,
                blockId: null,
                createdAt: null,
                updatedAt: null,
                customCreatedAt: null,
                customCreatedAtHasTime: true,
                timestampSource: 'auto',
                tags: [],
                tagInstances: [],
                collapsed: false,
                width: boxNode.attrs.width ?? 100,
              },
              tailChildren
            )

            if (dispatch) {
              tr.replaceWith(boxPos, boxEndPos, [updatedFirstBox, newSiblingBox])
              const newBoxStart = boxPos + updatedFirstBox.nodeSize
              const cursorPos = Math.min(newBoxStart + 1, tr.doc.content.size)
              tr.setSelection(TextSelection.near(tr.doc.resolve(cursorPos), 1))
              dispatch(tr.scrollIntoView())
            }
            return true
          }

          const insertPos = tr.doc.content.size
          const newBox = boxType.create(
            { width: 100, collapsed: false },
            paragraphType.create()
          )

          if (dispatch) {
            tr.insert(insertPos, newBox)
            const cursorPos = Math.min(insertPos + 2, tr.doc.content.size)
            tr.setSelection(TextSelection.near(tr.doc.resolve(cursorPos)))
            dispatch(tr.scrollIntoView())
          }
          return true
        },

      insertNestedBox:
        () =>
        ({ state, tr, dispatch }) => {
          const boxType = state.schema.nodes.boxBlock
          const paragraphType = state.schema.nodes.paragraph
          if (!boxType || !paragraphType) return false

          const { $from } = state.selection
          const depth = findClosestBoxBlockDepth($from)
          if (depth === null) return false

          const parentPos = $from.before(depth)
          const parentNode = $from.node(depth)
          const insertPos =
            $from.depth >= depth + 1 ? $from.after(depth + 1) : $from.end(depth)
          const newBox = boxType.create(
            { width: 100, collapsed: false },
            paragraphType.create()
          )

          if (dispatch) {
            if (parentNode.attrs.collapsed) {
              tr.setNodeMarkup(parentPos, undefined, {
                ...parentNode.attrs,
                collapsed: false,
              })
            }
            tr.insert(insertPos, newBox)
            const cursorPos = Math.min(insertPos + 2, tr.doc.content.size)
            tr.setSelection(TextSelection.near(tr.doc.resolve(cursorPos)))
            dispatch(tr.scrollIntoView())
          }
          return true
        },

      exitToParentBoxNextLine:
        () =>
        ({ state, tr, dispatch }) => {
          if (
            tr.selection instanceof NodeSelection &&
            tr.selection.node.type.name === 'rawHtmlBlock'
          ) {
            return false
          }

          const paragraphType = state.schema.nodes.paragraph
          if (!paragraphType) return false

          const { $from } = state.selection
          let innerDepth: number | null = null
          let parentDepth: number | null = null
          for (let d = $from.depth; d >= 1; d--) {
            if ($from.node(d).type.name === 'boxBlock') {
              if (innerDepth === null) {
                innerDepth = d
              } else {
                parentDepth = d
                break
              }
            }
          }

          if (innerDepth === null || parentDepth === null) return false

          const afterInnerPos = $from.after(innerDepth)
          const nextNode = state.doc.nodeAt(afterInnerPos)

          if (dispatch) {
            if (
              nextNode &&
              nextNode.type.name === 'paragraph' &&
              nextNode.content.size === 0
            ) {
              tr.setSelection(TextSelection.near(tr.doc.resolve(afterInnerPos + 1)))
            } else {
              tr.insert(afterInnerPos, paragraphType.create())
              tr.setSelection(TextSelection.near(tr.doc.resolve(afterInnerPos + 1)))
            }
            dispatch(tr.scrollIntoView())
          }
          return true
        },

      wrapParagraphInNestedBox:
        () =>
        ({ state, tr, dispatch }) => {
          const boxType = state.schema.nodes.boxBlock
          const paragraphType = state.schema.nodes.paragraph
          if (!boxType || !paragraphType) return false

          const { selection } = state
          const { $from } = selection

          // 情况 1：块级图片左侧（GapCursor 或 empty）按 Tab 将图片原地包裹进子盒
          if (
            (selection instanceof GapCursor || selection.empty) &&
            $from.parent.type.name === 'boxBlock' &&
            $from.nodeAfter?.type.name === 'image'
          ) {
            const imgPos = $from.pos
            const imgNode = $from.nodeAfter
            const newBox = boxType.create({ width: 100, collapsed: false }, imgNode)
            if (dispatch) {
              tr.replaceWith(imgPos, imgPos + imgNode.nodeSize, newBox)
              tr.setSelection(new GapCursor(tr.doc.resolve(imgPos + 1)))
              dispatch(tr.scrollIntoView())
            }
            return true
          }

          if (!selection.empty) return false
          if (
            $from.parent.type.name !== 'paragraph' &&
            $from.parent.type.name !== 'heading'
          ) {
            return false
          }
          if ($from.depth < 2 || $from.node($from.depth - 1)?.type.name !== 'boxBlock') {
            return false
          }

          // 情况 2a：段落或标题行首按 Tab 将整块包裹进子盒
          if ($from.parentOffset === 0) {
            const paraPos = $from.before($from.depth)
            const paraNode = $from.parent
            const newBox = boxType.create(
              { width: 100, collapsed: false },
              paraNode
            )

            if (dispatch) {
              tr.replaceWith(paraPos, paraPos + paraNode.nodeSize, newBox)
              tr.setSelection(
                TextSelection.near(
                  tr.doc.resolve(Math.min(paraPos + 2, tr.doc.content.size))
                )
              )
              dispatch(tr.scrollIntoView())
            }
            return true
          }

          // 情况 2b：段落中间的行内图片左侧按 Tab 将该行内图抽离包裹成新子盒
          const inlineImgNode = $from.nodeAfter
          if (inlineImgNode?.type.name === 'inlineImage') {
            const inlineImgPos = $from.pos
            const afterParaPos = $from.after($from.depth)
            const newBox = boxType.create(
              { width: 100, collapsed: false },
              paragraphType.create(null, inlineImgNode)
            )

            if (dispatch) {
              tr.delete(inlineImgPos, inlineImgPos + inlineImgNode.nodeSize)
              const mappedAfterPara = tr.mapping.map(afterParaPos)
              tr.insert(mappedAfterPara, newBox)
              tr.setSelection(
                TextSelection.near(
                  tr.doc.resolve(Math.min(mappedAfterPara + 2, tr.doc.content.size))
                )
              )
              dispatch(tr.scrollIntoView())
            }
            return true
          }

          return false
        },

      wrapBlockAtPosInNestedBox:
        (pos: number) =>
        ({ state, tr, dispatch }) => {
          const boxType = state.schema.nodes.boxBlock
          if (!boxType || !Number.isInteger(pos) || pos < 0 || pos >= state.doc.content.size) {
            return false
          }

          const node = state.doc.nodeAt(pos)
          if (!node || node.type.name === 'boxBlock' || node.type.name === 'dateDivider') {
            return false
          }

          const $pos = state.doc.resolve(pos)
          if ($pos.parent.type.name !== 'boxBlock') {
            return false
          }

          const newBox = boxType.create({ width: 100, collapsed: false }, node)
          if (dispatch) {
            tr.replaceWith(pos, pos + node.nodeSize, newBox)
            if (node.type.name === 'image') {
              tr.setSelection(new GapCursor(tr.doc.resolve(pos + 1)))
            } else {
              tr.setSelection(
                TextSelection.near(
                  tr.doc.resolve(Math.min(pos + 1, tr.doc.content.size)),
                  1
                )
              )
            }
            dispatch(tr.scrollIntoView())
          }
          return true
        },

      mergeNextBoxForward:
        () =>
        ({ state, tr, dispatch }) => {
          const boxType = state.schema.nodes.boxBlock
          if (!boxType) return false

          const { selection } = state
          if (!selection.empty) return false

          const { $from } = selection
          const depth = findClosestBoxBlockDepth($from)
          if (depth === null) return false

          const curBox = $from.node(depth)
          if (
            $from.depth !== depth + 1 ||
            $from.index(depth) !== curBox.childCount - 1 ||
            !$from.parent.isTextblock ||
            $from.parentOffset !== $from.parent.content.size
          ) {
            return false
          }

          const curPos = $from.before(depth)
          const curEndPos = $from.after(depth)
          let nextPos = curEndPos
          let nextNode = state.doc.nodeAt(nextPos)
          const interveningDividers: ProseMirrorNode[] = []
          while (nextNode && nextNode.type.name === 'dateDivider') {
            interveningDividers.push(nextNode)
            nextPos += nextNode.nodeSize
            nextNode = state.doc.nodeAt(nextPos)
          }

          if (!nextNode || nextNode.type.name !== 'boxBlock') {
            // Do not let default joinForward pull a trailing dateDivider into curBox
            return nextPos > curEndPos
          }

          const curTags: string[] = Array.isArray(curBox.attrs.tags) ? curBox.attrs.tags : []
          const nextTags: string[] = Array.isArray(nextNode.attrs.tags) ? nextNode.attrs.tags : []
          const mergedBindings = mergeBoxTagBindings(
            getBoxTagBindings(curBox.attrs),
            getBoxTagBindings(nextNode.attrs)
          )
          const mergedTags = Array.from(
            new Set([...curTags, ...nextTags, ...getTagIdsFromBindings(mergedBindings)])
          )

          const isCurEmpty =
            curBox.childCount === 1 &&
            Boolean(curBox.firstChild?.isTextblock) &&
            curBox.firstChild!.content.size === 0

          if (isCurEmpty) {
            const mergedBox = boxType.create(
              {
                ...nextNode.attrs,
                tags: mergedTags,
                tagInstances: mergedBindings,
                updatedAt: Date.now(),
              },
              nextNode.content
            )
            if (dispatch) {
              tr.replaceWith(
                curPos,
                nextPos + nextNode.nodeSize,
                interveningDividers.length > 0 ? [mergedBox, ...interveningDividers] : mergedBox
              )
              tr.setSelection(
                TextSelection.near(
                  tr.doc.resolve(Math.min(curPos + 1, tr.doc.content.size)),
                  1
                )
              )
              tr.setMeta('blockContainerMerged', true)
              tr.setMeta('skipAutoDateDivider', true)
              dispatch(tr.scrollIntoView())
            }
            return true
          }

          const mergedChildren: ProseMirrorNode[] = []
          for (let i = 0; i < curBox.childCount - 1; i++) {
            mergedChildren.push(curBox.child(i))
          }

          const lastCurChild = curBox.lastChild!
          const firstNextChild = nextNode.firstChild
          let nextStartIndex = 0
          const savedCursorPos = $from.pos

          if (
            lastCurChild.type.name === 'paragraph' &&
            firstNextChild?.type.name === 'paragraph'
          ) {
            mergedChildren.push(
              lastCurChild.type.create(
                lastCurChild.attrs,
                lastCurChild.content.append(firstNextChild.content),
                lastCurChild.marks
              )
            )
            nextStartIndex = 1
          } else {
            mergedChildren.push(lastCurChild)
          }

          for (let i = nextStartIndex; i < nextNode.childCount; i++) {
            mergedChildren.push(nextNode.child(i))
          }

          const mergedBox = boxType.create(
            {
              ...curBox.attrs,
              tags: mergedTags,
              tagInstances: mergedBindings,
              updatedAt: Date.now(),
            },
            mergedChildren
          )

          if (dispatch) {
            tr.replaceWith(
              curPos,
              nextPos + nextNode.nodeSize,
              interveningDividers.length > 0 ? [mergedBox, ...interveningDividers] : mergedBox
            )
            tr.setSelection(
              TextSelection.near(tr.doc.resolve(Math.min(savedCursorPos, tr.doc.content.size)))
            )
            tr.setMeta('blockContainerMerged', true)
            tr.setMeta('skipAutoDateDivider', true)
            dispatch(tr.scrollIntoView())
          }
          return true
        },

      mergePrevBoxBackward:
        () =>
        ({ state, tr, dispatch }) => {
          const boxType = state.schema.nodes.boxBlock
          if (!boxType) return false

          const { selection } = state
          if (!selection.empty) return false

          const { $from } = selection
          const depth = findClosestBoxBlockDepth($from)
          if (depth === null) return false

          const curBox = $from.node(depth)
          if (
            $from.depth !== depth + 1 ||
            $from.index(depth) !== 0 ||
            !$from.parent.isTextblock ||
            $from.parentOffset !== 0
          ) {
            return false
          }

          const parentNode = $from.node(depth - 1)
          const indexInParent = $from.index(depth - 1)
          if (indexInParent === 0) {
            if (parentNode.type.name === 'boxBlock' && $from.parent.type.name !== 'codeBlock') {
              const parentPos = $from.before(depth - 1)
              const parentEndPos = $from.after(depth - 1)

              const parentTags: string[] = Array.isArray(parentNode.attrs.tags)
                ? parentNode.attrs.tags
                : []
              const curTags: string[] = Array.isArray(curBox.attrs.tags) ? curBox.attrs.tags : []
              const mergedBindings = mergeBoxTagBindings(
                getBoxTagBindings(parentNode.attrs),
                getBoxTagBindings(curBox.attrs)
              )
              const mergedTags = Array.from(
                new Set([...parentTags, ...curTags, ...getTagIdsFromBindings(mergedBindings)])
              )

              const mergedChildren: ProseMirrorNode[] = []
              for (let i = 0; i < curBox.childCount; i++) {
                mergedChildren.push(curBox.child(i))
              }
              for (let i = 1; i < parentNode.childCount; i++) {
                mergedChildren.push(parentNode.child(i))
              }

              const mergedParentBox = boxType.create(
                {
                  ...parentNode.attrs,
                  tags: mergedTags,
                  tagInstances: mergedBindings,
                  updatedAt: Date.now(),
                },
                mergedChildren
              )

              if (dispatch) {
                tr.replaceWith(parentPos, parentEndPos, mergedParentBox)
                tr.setSelection(
                  TextSelection.near(
                    tr.doc.resolve(Math.min(parentPos + 1, tr.doc.content.size)),
                    1
                  )
                )
                tr.setMeta('blockContainerMerged', true)
                tr.setMeta('skipAutoDateDivider', true)
                dispatch(tr.scrollIntoView())
              }
              return true
            }
            return false
          }

          const prevImmediate = parentNode.child(indexInParent - 1)
          if (prevImmediate.type.name !== 'dateDivider') {
            return false
          }

          let prevIndex = indexInParent - 1
          while (prevIndex >= 0 && parentNode.child(prevIndex).type.name === 'dateDivider') {
            prevIndex -= 1
          }

          if (prevIndex < 0) {
            // Only dateDividers precede the first box; keep them intact
            return true
          }

          const prevBox = parentNode.child(prevIndex)
          if (prevBox.type.name !== 'boxBlock') {
            return true
          }

          const interveningDividers: ProseMirrorNode[] = []
          for (let i = prevIndex + 1; i < indexInParent; i++) {
            interveningDividers.push(parentNode.child(i))
          }

          const parentStart = depth - 1 === 0 ? 0 : $from.start(depth - 1)
          let prevBoxPos = parentStart
          for (let i = 0; i < prevIndex; i++) {
            prevBoxPos += parentNode.child(i).nodeSize
          }
          const curEndPos = $from.after(depth)

          const prevTags: string[] = Array.isArray(prevBox.attrs.tags) ? prevBox.attrs.tags : []
          const curTags: string[] = Array.isArray(curBox.attrs.tags) ? curBox.attrs.tags : []
          const mergedBindings = mergeBoxTagBindings(
            getBoxTagBindings(prevBox.attrs),
            getBoxTagBindings(curBox.attrs)
          )
          const mergedTags = Array.from(
            new Set([...prevTags, ...curTags, ...getTagIdsFromBindings(mergedBindings)])
          )

          const isPrevEmpty =
            prevBox.childCount === 1 &&
            Boolean(prevBox.firstChild?.isTextblock) &&
            prevBox.firstChild!.content.size === 0

          if (isPrevEmpty) {
            const mergedBox = boxType.create(
              {
                ...curBox.attrs,
                tags: mergedTags,
                tagInstances: mergedBindings,
                updatedAt: Date.now(),
              },
              curBox.content
            )
            if (dispatch) {
              tr.replaceWith(
                prevBoxPos,
                curEndPos,
                interveningDividers.length > 0 ? [mergedBox, ...interveningDividers] : mergedBox
              )
              tr.setSelection(
                TextSelection.near(
                  tr.doc.resolve(Math.min(prevBoxPos + 1, tr.doc.content.size)),
                  1
                )
              )
              tr.setMeta('blockContainerMerged', true)
              tr.setMeta('skipAutoDateDivider', true)
              dispatch(tr.scrollIntoView())
            }
            return true
          }

          const mergedChildren: ProseMirrorNode[] = []
          let joinCursorPos = prevBoxPos + 1
          for (let i = 0; i < prevBox.childCount - 1; i++) {
            const child = prevBox.child(i)
            mergedChildren.push(child)
            joinCursorPos += child.nodeSize
          }

          const lastPrevChild = prevBox.lastChild!
          const firstCurChild = curBox.firstChild
          let curStartIndex = 0

          if (
            lastPrevChild.type.name === 'paragraph' &&
            firstCurChild?.type.name === 'paragraph'
          ) {
            joinCursorPos += 1 + lastPrevChild.content.size
            mergedChildren.push(
              lastPrevChild.type.create(
                lastPrevChild.attrs,
                lastPrevChild.content.append(firstCurChild.content),
                lastPrevChild.marks
              )
            )
            curStartIndex = 1
          } else {
            mergedChildren.push(lastPrevChild)
            joinCursorPos += lastPrevChild.nodeSize + 1
          }

          for (let i = curStartIndex; i < curBox.childCount; i++) {
            mergedChildren.push(curBox.child(i))
          }

          const mergedBox = boxType.create(
            {
              ...prevBox.attrs,
              tags: mergedTags,
              tagInstances: mergedBindings,
              updatedAt: Date.now(),
            },
            mergedChildren
          )

          if (dispatch) {
            tr.replaceWith(
              prevBoxPos,
              curEndPos,
              interveningDividers.length > 0 ? [mergedBox, ...interveningDividers] : mergedBox
            )
            tr.setSelection(
              TextSelection.near(
                tr.doc.resolve(Math.min(joinCursorPos, tr.doc.content.size)),
                1
              )
            )
            tr.setMeta('blockContainerMerged', true)
            tr.setMeta('skipAutoDateDivider', true)
            dispatch(tr.scrollIntoView())
          }
          return true
        },
    }
  },

  addKeyboardShortcuts() {
    return {
      Enter: () => {
        const { selection } = this.editor.state
        if (!selection.empty || selection instanceof GapCursor) {
          return false
        }
        const { $from } = selection
        if (
          $from.depth >= 2 &&
          $from.node($from.depth - 1)?.type.name === 'boxBlock' &&
          $from.parent.isTextblock &&
          $from.parent.type.name !== 'codeBlock' &&
          $from.parent.content.size === 0
        ) {
          return this.editor.commands.splitBlock()
        }
        return false
      },
      'Mod-Enter': () => this.editor.commands.insertSiblingBox(),
      'Mod-Shift-Enter': () => this.editor.commands.insertNestedBox(),
      'Alt-Enter': () => this.editor.commands.exitToParentBoxNextLine(),
      Tab: () => this.editor.commands.wrapParagraphInNestedBox(),
      Delete: () => this.editor.commands.mergeNextBoxForward(),
      Backspace: () => {
        if (isImeComposingOrJustEnded(this.editor.view)) {
          return false
        }
        return this.editor.commands.mergePrevBoxBackward()
      },
    }
  },
})

/**
 * Unwrap the nearest enclosing blockquote around the current selection without
 * using ProseMirror's generic lift(), which could lift an outer boxBlock.
 */
export function unwrapNearestBlockquote(editor: Editor): boolean {
  const { state, view } = editor
  const { $from, $to, empty } = state.selection
  for (let d = $from.depth; d >= 1; d--) {
    if ($from.node(d).type.name === 'blockquote') {
      const bqPos = $from.before(d)
      const bqNode = $from.node(d)
      const fromOffset = Math.max(0, $from.pos - (bqPos + 1))
      const toOffset = Math.max(fromOffset, $to.pos - (bqPos + 1))
      const tr = state.tr.replaceWith(bqPos, bqPos + bqNode.nodeSize, bqNode.content)
      if (empty) {
        const nextPos = Math.min(bqPos + fromOffset, tr.doc.content.size)
        tr.setSelection(TextSelection.near(tr.doc.resolve(nextPos), 1))
      } else {
        const mappedFrom = TextSelection.near(
          tr.doc.resolve(Math.min(bqPos + fromOffset, tr.doc.content.size)),
          1
        ).from
        const mappedTo = TextSelection.near(
          tr.doc.resolve(Math.min(bqPos + toOffset, tr.doc.content.size)),
          -1
        ).to
        tr.setSelection(TextSelection.create(tr.doc, mappedFrom, mappedTo))
      }
      view.dispatch(tr)
      return true
    }
  }
  return false
}

export const BoxSafeClearNodes = Extension.create({
  name: 'boxSafeClearNodes',
  priority: 1,
  addCommands() {
    return {
      clearNodes:
        () =>
        ({ tr, dispatch }) => {
          const { selection } = tr
          const { ranges } = selection
          if (!dispatch) return true
          const startMapsLength = tr.mapping.maps.length
          ranges.forEach(({ $from, $to }) => {
            const from = $from.pos
            const to = $to.pos
            const depthMapping = tr.mapping.slice(startMapsLength)
            let maxSweeps = 1
            tr.doc.nodesBetween(depthMapping.map(from), depthMapping.map(to), (_node, pos) => {
              maxSweeps = Math.max(maxSweeps, tr.doc.resolve(pos).depth + 1)
            })
            for (let sweep = 0; sweep < maxSweeps; sweep += 1) {
              const docBefore = tr.doc
              const sweepMapsLength = tr.mapping.maps.length
              const rangeMapping = tr.mapping.slice(startMapsLength)
              let cachedMapsLength = sweepMapsLength
              let sweepMapping = tr.mapping.slice(sweepMapsLength)
              const mappedFrom = rangeMapping.map(from)
              const mappedTo = rangeMapping.map(to)
              docBefore.nodesBetween(mappedFrom, mappedTo, (node, pos) => {
                if (node.type.isText || node.type.name === 'boxBlock') return
                if (tr.mapping.maps.length !== cachedMapsLength) {
                  cachedMapsLength = tr.mapping.maps.length
                  sweepMapping = tr.mapping.slice(sweepMapsLength)
                }
                const $mappedFrom = tr.doc.resolve(sweepMapping.map(pos))
                const $mappedTo = tr.doc.resolve(sweepMapping.map(pos + node.nodeSize))
                const nodeRange = $mappedFrom.blockRange($mappedTo)
                if (!nodeRange) return
                const targetLiftDepth = liftTarget(nodeRange)
                if (node.type.isTextblock) {
                  const { defaultType } = $mappedFrom.parent.contentMatchAt($mappedFrom.index())
                  const target = tr.doc.nodeAt(nodeRange.start)
                  if (
                    defaultType &&
                    target &&
                    !target.hasMarkup(defaultType) &&
                    defaultType.validContent(target.content)
                  ) {
                    tr.setNodeMarkup(nodeRange.start, defaultType)
                  }
                }
                if (
                  nodeRange.parent.type.name !== 'boxBlock' &&
                  (targetLiftDepth || targetLiftDepth === 0)
                ) {
                  tr.lift(nodeRange, targetLiftDepth)
                }
              })
              if (tr.doc.eq(docBefore)) break
            }
          })
          return true
        },
    }
  },
})

export const PreventTabFocusEscape = Extension.create({
  name: 'preventTabFocusEscape',
  priority: 1,
  addKeyboardShortcuts() {
    return {
      Tab: () => true,
      'Shift-Tab': () => true,
    }
  },
})
