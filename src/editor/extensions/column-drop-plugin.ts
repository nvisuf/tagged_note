import { NodeSelection, Plugin, PluginKey } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import {
  CROSS_EDITOR_DRAG_MIME,
  getActiveCrossEditorDrag,
  parseCrossEditorDragPayload,
  type CrossEditorDragPayload,
} from '../editor-registry'
import {
  canApplyColumnDrop,
  isDisallowedInColumn,
  type ColumnDropTarget,
} from './column-layout-ops'

export const columnDropPluginKey = new PluginKey('columnDropAssist')

export interface ColumnDropResolution {
  target: ColumnDropTarget
  indicatorRect: { left: number; top: number; height: number }
}

const VERTICAL_SNAP_MARGIN_PX = 12

export function isPayloadEligibleForColumnDrop(
  payload: CrossEditorDragPayload | null
): payload is CrossEditorDragPayload {
  if (!payload || payload.kind !== 'block') return false
  if (isDisallowedInColumn(payload.nodeJSON.type)) return false
  if (payload.multiItems && payload.multiItems.length > 0) {
    return payload.multiItems.every(
      (item) => item.kind === 'block' && !isDisallowedInColumn(item.nodeJSON.type)
    )
  }
  return true
}

function getSourcePositionsForSameEditor(
  view: EditorView,
  payload: CrossEditorDragPayload
): number[] {
  if (!payload.sourceEditorId) return []
  const items =
    payload.multiItems && payload.multiItems.length > 0
      ? payload.multiItems
      : [{ sourcePos: payload.sourcePos, nodeJSON: payload.nodeJSON }]
  const positions: number[] = []
  for (const item of items) {
    const pos = item.sourcePos
    if (
      Number.isInteger(pos) &&
      pos >= 0 &&
      pos < view.state.doc.content.size &&
      view.state.doc.nodeAt(pos)?.type.name === item.nodeJSON.type
    ) {
      positions.push(pos)
    }
  }
  return positions
}

function extractHitElement(view: EditorView, event: DragEvent): Element | null {
  const raw = event.target
  const directEl =
    raw instanceof Element ? raw : ((raw as globalThis.Node | null)?.parentElement ?? null)
  if (directEl && view.dom.contains(directEl)) {
    return directEl
  }
  if (typeof document !== 'undefined' && typeof document.elementFromPoint === 'function') {
    const el = document.elementFromPoint(event.clientX, event.clientY)
    if (el && view.dom.contains(el)) {
      return el
    }
  }
  return null
}

function resolveBoxPosFromShell(view: EditorView, shellEl: HTMLElement): number | null {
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
      if ($pos.node(d).type.name === 'boxBlock') {
        return $pos.before(d)
      }
    }
  } catch {
    return null
  }
  return null
}

function hasForeignDragType(event: DragEvent): boolean {
  const dtTypes = event.dataTransfer?.types ? Array.from(event.dataTransfer.types) : []
  if (dtTypes.includes(CROSS_EDITOR_DRAG_MIME)) return false
  return (
    dtTypes.includes('application/x-tagged-note-tree') ||
    dtTypes.includes('application/x-tagged-note-tab') ||
    dtTypes.includes('Files')
  )
}

export function isExternalImageOrAssetDrag(event: DragEvent): boolean {
  const dtTypes = event.dataTransfer?.types ? Array.from(event.dataTransfer.types) : []
  if (
    dtTypes.includes(CROSS_EDITOR_DRAG_MIME) ||
    dtTypes.includes('application/x-tagged-note-tab')
  ) {
    return false
  }
  return dtTypes.includes('application/x-tagged-note-tree') || dtTypes.includes('Files')
}

function getPayloadFromEvent(view: EditorView, event: DragEvent): CrossEditorDragPayload | null {
  if (hasForeignDragType(event)) return null

  const active = getActiveCrossEditorDrag()
  if (active) return active

  try {
    const raw = event.dataTransfer?.getData(CROSS_EDITOR_DRAG_MIME) ?? ''
    if (raw) {
      const parsed = parseCrossEditorDragPayload(raw)
      if (parsed) return parsed
    }
  } catch {
    // Ignore restricted dragover dataTransfer access
  }

  // Fallback to ProseMirror's active dragging state for single-block NodeSelection drags
  const dragging = (view as unknown as { dragging?: unknown }).dragging
  const sel = view.state.selection
  if (dragging && sel instanceof NodeSelection && !isDisallowedInColumn(sel.node.type.name)) {
    const editorId = view.dom.getAttribute('data-editor-id') || '__local__'
    return {
      version: 1,
      sourceEditorId: editorId,
      sourceDocumentId: '__local__',
      kind: 'block',
      sourcePos: sel.from,
      nodeJSON: sel.node.toJSON() as Record<string, any>,
    }
  }

  return null
}

function resolveEnclosingBoxShell(hitEl: Element, view: EditorView): HTMLElement | null {
  let shellEl = hitEl.closest('.box-block-shell') as HTMLElement | null
  if (!shellEl) {
    const renderer = hitEl.closest('.node-boxBlock') as HTMLElement | null
    shellEl =
      (renderer?.querySelector(':scope > .box-block-shell') as HTMLElement | null) ?? null
  }
  if (!shellEl || !view.dom.contains(shellEl)) return null

  const contentEl = shellEl.querySelector('.box-block-content') as HTMLElement | null
  if (!contentEl || contentEl.classList.contains('hidden')) return null
  return shellEl
}

function resolveColumnDropTargetCore(
  view: EditorView,
  event: DragEvent,
  options: { sourcePositions: number[]; isCopy: boolean }
): ColumnDropResolution | null {
  const { sourcePositions, isCopy } = options
  const hitEl = extractHitElement(view, event)
  if (!hitEl) return null

  const shellEl = resolveEnclosingBoxShell(hitEl, view)
  if (!shellEl) return null

  const boxPos = resolveBoxPosFromShell(view, shellEl)
  if (boxPos === null) return null

  const boxNode = view.state.doc.nodeAt(boxPos)
  if (!boxNode || boxNode.type.name !== 'boxBlock') return null

  // Walk direct children of the enclosing boxBlock to find the block matching event.clientY
  const clientY = event.clientY
  let bestMatch: {
    pos: number
    dom: HTMLElement
    rect: DOMRect
    dist: number
  } | null = null

  let offset = boxPos + 1
  for (let i = 0; i < boxNode.childCount; i++) {
    const child = boxNode.child(i)
    const childPos = offset
    offset += child.nodeSize

    const rawDom = view.nodeDOM(childPos)
    if (!(rawDom instanceof HTMLElement)) continue
    const rect = rawDom.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) continue

    if (clientY >= rect.top && clientY <= rect.bottom) {
      bestMatch = { pos: childPos, dom: rawDom, rect, dist: 0 }
      break
    }

    const dist = clientY < rect.top ? rect.top - clientY : clientY - rect.bottom
    if (dist <= VERTICAL_SNAP_MARGIN_PX && (!bestMatch || dist < bestMatch.dist)) {
      bestMatch = { pos: childPos, dom: rawDom, rect, dist }
    }
  }

  if (!bestMatch) return null

  const targetNode = view.state.doc.nodeAt(bestMatch.pos)
  if (!targetNode) return null

  const clientX = event.clientX

  // Path A: Matched child is an existing columnLayout
  if (targetNode.type.name === 'columnLayout') {
    const layoutEl = bestMatch.dom
    const colEls = Array.from(layoutEl.children).filter((el): el is HTMLElement =>
      el.classList.contains('column-item')
    )
    if (colEls.length === 0) return null

    const layoutRect = bestMatch.rect
    const colRects = colEls.map((el) => el.getBoundingClientRect())

    let insertColIndex: number | null = null
    let indicatorLeft = 0

    // Left of the first column (including box left padding)
    if (clientX < colRects[0].left) {
      insertColIndex = 0
      indicatorLeft = colRects[0].left - 2
    } else if (clientX > colRects[colRects.length - 1].right) {
      // Right of the last column (including box right padding)
      insertColIndex = colRects.length
      indicatorLeft = colRects[colRects.length - 1].right - 2
    }

    // Gaps between adjacent columns
    if (insertColIndex === null) {
      for (let i = 0; i < colRects.length - 1; i++) {
        if (clientX > colRects[i].right && clientX < colRects[i + 1].left) {
          insertColIndex = i + 1
          indicatorLeft = (colRects[i].right + colRects[i + 1].left) / 2 - 2
          break
        }
      }
    }

    // Left/right edges of each column
    if (insertColIndex === null) {
      for (let i = 0; i < colRects.length; i++) {
        const colRect = colRects[i]
        if (clientX >= colRect.left && clientX <= colRect.right) {
          const edgePx = Math.min(64, Math.max(24, colRect.width * 0.25))
          if (clientX - colRect.left <= edgePx) {
            insertColIndex = i
            indicatorLeft =
              i === 0 ? colRect.left - 2 : (colRects[i - 1].right + colRect.left) / 2 - 2
          } else if (colRect.right - clientX <= edgePx) {
            insertColIndex = i + 1
            indicatorLeft =
              i === colRects.length - 1
                ? colRect.right - 2
                : (colRect.right + colRects[i + 1].left) / 2 - 2
          } else {
            return null
          }
          break
        }
      }
    }

    if (insertColIndex === null) return null

    const target: ColumnDropTarget = {
      kind: 'add-column',
      layoutPos: bestMatch.pos,
      insertColIndex,
    }
    if (
      !canApplyColumnDrop({
        doc: view.state.doc,
        target,
        sourcePositions,
        isCopy,
      })
    ) {
      return null
    }

    return {
      target,
      indicatorRect: {
        left: indicatorLeft,
        top: layoutRect.top,
        height: Math.max(24, layoutRect.height),
      },
    }
  }

  // Path B: Matched child is a regular inner block (paragraph, heading, blockquote, codeBlock, image, list, etc.)
  if (isDisallowedInColumn(targetNode.type.name)) {
    return null
  }

  const rect = bestMatch.rect
  const leftZone = Math.min(120, Math.max(36, rect.width * 0.18))
  const rightZone = Math.min(300, Math.max(80, rect.width * 0.35))

  let side: 'left' | 'right' | null = null
  let indicatorLeft = 0

  if (targetNode.type.name === 'image') {
    const imgWrapper = bestMatch.dom.querySelector('[data-resize-wrapper]') as HTMLElement | null
    const imgRect = imgWrapper ? imgWrapper.getBoundingClientRect() : null
    if (imgRect && imgRect.width > 0) {
      const effectiveLeftZone = Math.min(leftZone, Math.max(24, imgRect.width * 0.3))
      const effectiveRightImgZone = Math.min(60, Math.max(24, imgRect.width * 0.3))
      if (clientX <= imgRect.left + effectiveLeftZone) {
        side = 'left'
        indicatorLeft = imgRect.left - 2
      } else if (
        clientX >= rect.right - rightZone ||
        clientX >= imgRect.right - effectiveRightImgZone
      ) {
        side = 'right'
        indicatorLeft =
          imgRect.right < rect.right - 12
            ? Math.min(rect.right - 2, imgRect.right + 6)
            : rect.right - 2
      }
    } else if (clientX <= rect.left + leftZone) {
      side = 'left'
      indicatorLeft = rect.left - 2
    } else if (clientX >= rect.right - rightZone) {
      side = 'right'
      indicatorLeft = rect.right - 2
    }
  } else if (clientX <= rect.left + leftZone) {
    side = 'left'
    indicatorLeft = rect.left - 2
  } else if (clientX >= rect.right - rightZone) {
    side = 'right'
    indicatorLeft = rect.right - 2
  }

  if (!side) return null

  const target: ColumnDropTarget = {
    kind: 'wrap-block',
    targetPos: bestMatch.pos,
    side,
  }
  if (
    !canApplyColumnDrop({
      doc: view.state.doc,
      target,
      sourcePositions,
      isCopy,
    })
  ) {
    return null
  }

  return {
    target,
    indicatorRect: {
      left: indicatorLeft,
      top: rect.top,
      height: Math.max(24, rect.height),
    },
  }
}

export function resolveColumnDropTarget(
  view: EditorView,
  event: DragEvent,
  payload: CrossEditorDragPayload | null,
  isSameEditorOverride?: boolean
): ColumnDropResolution | null {
  if (hasForeignDragType(event)) return null
  if (!isPayloadEligibleForColumnDrop(payload)) return null

  const isCopy = Boolean(event.ctrlKey || event.altKey)
  const isSameEditor =
    isSameEditorOverride !== undefined
      ? isSameEditorOverride
      : Boolean(
          payload.sourceEditorId &&
            (view.dom.getAttribute('data-editor-id') === payload.sourceEditorId ||
              payload.sourceEditorId === '__local__')
        )
  const sourcePositions = isSameEditor ? getSourcePositionsForSameEditor(view, payload) : []

  return resolveColumnDropTargetCore(view, event, { sourcePositions, isCopy })
}

export function resolveExternalColumnDropTarget(
  view: EditorView,
  event: DragEvent
): ColumnDropResolution | null {
  if (!isExternalImageOrAssetDrag(event)) return null
  return resolveColumnDropTargetCore(view, event, { sourcePositions: [], isCopy: true })
}

export function createColumnDropPlugin(): Plugin {
  let indicatorEl: HTMLDivElement | null = null
  let activeView: EditorView | null = null
  let activeOffsetParent: HTMLElement | null = null

  const showIndicator = (
    view: EditorView,
    rect: { left: number; top: number; height: number }
  ) => {
    if (!indicatorEl) return
    indicatorEl.style.left = `${Math.round(rect.left)}px`
    indicatorEl.style.top = `${Math.round(rect.top)}px`
    indicatorEl.style.height = `${Math.round(rect.height)}px`
    indicatorEl.style.display = 'block'

    view.dom.classList.add('column-drop-active')
    const offsetParent = view.dom.offsetParent
    if (offsetParent instanceof HTMLElement && offsetParent !== activeOffsetParent) {
      activeOffsetParent?.classList.remove('column-drop-active')
      offsetParent.classList.add('column-drop-active')
      activeOffsetParent = offsetParent
    }
    activeView = view
  }

  const hideIndicator = (view?: EditorView | null) => {
    if (indicatorEl) {
      indicatorEl.style.display = 'none'
    }
    const target = view ?? activeView
    if (target) {
      target.dom.classList.remove('column-drop-active')
      if (target.dom.offsetParent instanceof HTMLElement) {
        target.dom.offsetParent.classList.remove('column-drop-active')
      }
    }
    if (activeOffsetParent) {
      activeOffsetParent.classList.remove('column-drop-active')
      activeOffsetParent = null
    }
    activeView = null
  }

  return new Plugin({
    key: columnDropPluginKey,
    view(editorView) {
      if (typeof document !== 'undefined') {
        indicatorEl = document.createElement('div')
        indicatorEl.className = 'column-drop-indicator'
        indicatorEl.style.display = 'none'
        document.body.appendChild(indicatorEl)
      }

      const onDragOver = (event: DragEvent) => {
        const payload = getPayloadFromEvent(editorView, event)
        const internalResolution = resolveColumnDropTarget(editorView, event, payload)
        if (internalResolution) {
          event.preventDefault()
          if (event.dataTransfer) {
            event.dataTransfer.dropEffect = event.ctrlKey || event.altKey ? 'copy' : 'move'
          }
          showIndicator(editorView, internalResolution.indicatorRect)
          return
        }

        if (isExternalImageOrAssetDrag(event)) {
          const externalResolution = resolveExternalColumnDropTarget(editorView, event)
          if (externalResolution) {
            event.preventDefault()
            if (event.dataTransfer) {
              event.dataTransfer.dropEffect = 'copy'
            }
            showIndicator(editorView, externalResolution.indicatorRect)
            return
          }
        }

        hideIndicator(editorView)
      }

      const onWindowClear = () => hideIndicator(editorView)

      const onDomDragLeave = (e: DragEvent) => {
        const related = e.relatedTarget as globalThis.Node | null
        if (related && editorView.dom.contains(related)) return
        if (!related) {
          const domRect = editorView.dom.getBoundingClientRect()
          const inside =
            e.clientX >= domRect.left &&
            e.clientX <= domRect.right &&
            e.clientY >= domRect.top &&
            e.clientY <= domRect.bottom
          if (inside) return
        }
        hideIndicator(editorView)
      }

      // Capture phase ensures column hit-testing runs before boxDropAssistPlugin and prosemirror-dropcursor
      editorView.dom.addEventListener('dragover', onDragOver, true)
      editorView.dom.addEventListener('dragleave', onDomDragLeave)
      window.addEventListener('drop', onWindowClear)
      window.addEventListener('dragend', onWindowClear)

      return {
        destroy() {
          editorView.dom.removeEventListener('dragover', onDragOver, true)
          editorView.dom.removeEventListener('dragleave', onDomDragLeave)
          window.removeEventListener('drop', onWindowClear)
          window.removeEventListener('dragend', onWindowClear)
          hideIndicator(editorView)
          indicatorEl?.remove()
          indicatorEl = null
        },
      }
    },
  })
}
