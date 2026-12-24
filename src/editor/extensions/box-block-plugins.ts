import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { GapCursor } from '@tiptap/pm/gapcursor'
import {
  NodeSelection,
  Plugin,
  PluginKey,
  TextSelection,
  type EditorState,
  type Transaction,
} from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { CROSS_EDITOR_DRAG_MIME, getActiveCrossEditorDrag } from '../editor-registry'

const DROP_EDGE_RATIO = 0.25
const AUTO_SCROLL_EDGE_PX = 80
const IME_GUARD_WINDOW_MS = 80

export const boxDropAssistPluginKey = new PluginKey('boxDropAssist')
export const imageSideCursorPluginKey = new PluginKey('imageSideCursor')
export const imeCompositionGuardPluginKey = new PluginKey('imeCompositionGuard')

const imeViewTrackerMap = new WeakMap<EditorView, { lastCompositionEndAt: number }>()

/**
 * Returns true when ProseMirror is actively composing or within a short window after compositionend.
 */
export function isImeComposingOrJustEnded(view: EditorView): boolean {
  if (view.composing) return true
  const tracker = imeViewTrackerMap.get(view)
  return Boolean(tracker && Date.now() - tracker.lastCompositionEndAt < IME_GUARD_WINDOW_MS)
}

function clearDropIndicators(view: EditorView, keepEl?: Element | null): void {
  view.dom.querySelectorAll('[data-drop-position]').forEach((el) => {
    if (el !== keepEl) el.removeAttribute('data-drop-position')
  })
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

export function findScrollableContainer(startEl: HTMLElement): HTMLElement | null {
  let el: HTMLElement | null = startEl.parentElement
  while (el) {
    const style = window.getComputedStyle(el)
    const overflowY = style.overflowY
    if (
      (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') &&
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

export function createBoxDropAssistPlugin(): Plugin {
  return new Plugin({
    key: boxDropAssistPluginKey,
    view(editorView) {
      let isEditorDragging = false
      let scrollRafId: number | null = null
      let scrollSpeed = 0
      let scrollTargetEl: HTMLElement | null = null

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
        clearDropIndicators(editorView)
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
          clearDropIndicators(editorView)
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
          const activeDrag = getActiveCrossEditorDrag()
          const hasMultiDrag = Boolean(
            activeDrag &&
              ((activeDrag.multiItems && activeDrag.multiItems.length > 1) ||
                (activeDrag.excludedBlockIds && activeDrag.excludedBlockIds.length > 0))
          )
          const crossDrag = !isOwnEditorDragging || hasMultiDrag ? activeDrag : null
          const hasCrossDragMime =
            (!isOwnEditorDragging || hasMultiDrag) && dtTypes.includes(CROSS_EDITOR_DRAG_MIME)

          if (crossDrag && crossDrag.kind === 'boxBlock') {
            const resolved = resolveBoxShellTarget(view, event)
            if (resolved && resolved.placement) {
              const isInsideOwnMultiSelection =
                hasMultiDrag &&
                isOwnEditorDragging &&
                !(event.ctrlKey || event.altKey) &&
                Boolean(
                  crossDrag.multiItems?.some((item) => {
                    const n = view.state.doc.nodeAt(item.sourcePos)
                    return n && resolved.pos >= item.sourcePos && resolved.pos < item.sourcePos + n.nodeSize
                  })
                )
              if (isInsideOwnMultiSelection) {
                clearDropIndicators(view)
                return false
              }
              event.preventDefault()
              if (event.dataTransfer) {
                event.dataTransfer.dropEffect = event.ctrlKey || event.altKey ? 'copy' : 'move'
              }
              clearDropIndicators(view, resolved.shellEl)
              resolved.shellEl.setAttribute('data-drop-position', resolved.placement)
              return true
            }
            event.preventDefault()
            return false
          }

          if (hasTreeAssetDrag || (!isOwnEditorDragging && (hasCrossDragMime || (crossDrag && crossDrag.kind === 'block')))) {
            event.preventDefault()
            if (event.dataTransfer) {
              event.dataTransfer.dropEffect =
                hasTreeAssetDrag || event.ctrlKey || event.altKey ? 'copy' : 'move'
            }
            return false
          }

          // For own-editor inner-block multi-drag, let ProseMirror's dropcursor plugin
          // render the insertion line and editHandlers.dragover allow dropping.
          if (isOwnEditorDragging && crossDrag && crossDrag.kind === 'block') {
            return false
          }

          if (!hasIntraBoxDrag) {
            return false
          }

          const resolved = resolveBoxShellTarget(view, event)
          if (!resolved || !resolved.placement) {
            clearDropIndicators(view)
            return false
          }

          const isDateSorted = Boolean(view.dom.closest?.('[data-date-sorted="true"]'))
          const sel = view.state.selection
          if (sel instanceof NodeSelection && sel.node.type.name === 'boxBlock') {
            if (isDateSorted && view.state.doc.resolve(sel.from).depth === 0) {
              clearDropIndicators(view)
              return false
            }
            if (resolved.pos >= sel.from && resolved.pos < sel.from + sel.node.nodeSize) {
              clearDropIndicators(view)
              return false
            }
          }

          event.preventDefault()
          clearDropIndicators(view, resolved.shellEl)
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
        clearDropIndicators(view)

        if (!resolved || !resolved.placement) {
          return false
        }

        const sel = view.state.selection
        if (!(sel instanceof NodeSelection) || sel.node.type.name !== 'boxBlock') {
          return false
        }

        if (
          Boolean(view.dom.closest?.('[data-date-sorted="true"]')) &&
          view.state.doc.resolve(sel.from).depth === 0
        ) {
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

export function createImageSideCursorPlugin(): Plugin {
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
          if (!target || target.closest?.('[data-resize-handle], [data-image-tag-bar="true"]')) return false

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

export function createImeCompositionGuardPlugin(): Plugin {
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
