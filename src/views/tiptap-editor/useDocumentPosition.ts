import type React from 'react'
import { useEffect, useLayoutEffect, useRef } from 'react'
import type { Editor } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { TextSelection, type Selection } from '@tiptap/pm/state'
import {
  captureViewportAnchor,
  computeRestoredScrollTop,
  findEditorScrollContainer,
  isRootScrollContainer,
  loadSavedDocumentPosition,
  saveDocumentPosition,
  setScrollTop,
  type DocumentPositionRecord,
  type DocumentSelectionAnchor,
} from './document-position'

const SAVE_DEBOUNCE_MS = 200
const SETTLE_MAX_DURATION_MS = 1500
const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'])

export interface UseDocumentPositionParams {
  editor: Editor | null
  documentId: string
  tabId?: string
  surfaceRef: React.RefObject<HTMLDivElement | null>
  isDocLoadedRef: React.MutableRefObject<boolean>
  docLoadedVersion: number
  isActivePane?: boolean
}

function readSelectionAnchor(editor: Editor): DocumentSelectionAnchor | null {
  if (editor.isDestroyed) return null
  const { doc, selection } = editor.state
  const { anchor, head } = selection
  if (!Number.isFinite(anchor) || !Number.isFinite(head)) return null

  const result: DocumentSelectionAnchor = { anchor, head }
  try {
    const clampedAnchor = Math.min(Math.max(0, Math.round(anchor)), doc.content.size)
    const $anchor = doc.resolve(clampedAnchor)
    for (let d = $anchor.depth; d >= 1; d--) {
      const node = $anchor.node(d)
      const blockId = typeof node.attrs?.blockId === 'string' ? node.attrs.blockId : ''
      if (node.type.name === 'boxBlock' && blockId) {
        const blockPos = $anchor.before(d)
        const blockEnd = blockPos + node.nodeSize
        result.blockId = blockId
        result.anchorOffsetInBlock = Math.max(0, anchor - blockPos)
        result.headOffsetInBlock =
          head >= blockPos && head <= blockEnd ? Math.max(0, head - blockPos) : null
        break
      }
    }
  } catch {
    // Keep absolute anchor/head fallback if resolving throws
  }
  return result
}

function resolveSelectionPositions(
  doc: ProseMirrorNode,
  selection: DocumentSelectionAnchor
): { anchor: number; head: number } {
  const maxPos = doc.content.size

  if (selection.blockId && typeof selection.anchorOffsetInBlock === 'number') {
    let matchedPos: number | null = null
    let matchedSize = 0
    doc.descendants((node, pos) => {
      if (matchedPos !== null) return false
      if (node.type.name === 'boxBlock' && node.attrs?.blockId === selection.blockId) {
        matchedPos = pos
        matchedSize = node.nodeSize
        return false
      }
      return true
    })

    if (matchedPos !== null && matchedSize >= 2) {
      const minInBlock = matchedPos + 1
      const maxInBlock = matchedPos + matchedSize - 1
      const resolvedAnchor = Math.min(
        Math.max(minInBlock, matchedPos + Math.round(selection.anchorOffsetInBlock)),
        maxInBlock
      )
      const resolvedHead =
        typeof selection.headOffsetInBlock === 'number'
          ? Math.min(
              Math.max(minInBlock, matchedPos + Math.round(selection.headOffsetInBlock)),
              maxInBlock
            )
          : resolvedAnchor
      return { anchor: resolvedAnchor, head: resolvedHead }
    }
  }

  return {
    anchor: Math.min(Math.max(0, Math.round(selection.anchor)), maxPos),
    head: Math.min(Math.max(0, Math.round(selection.head)), maxPos),
  }
}

function shouldAutoFocusEditor(editor: Editor, isActivePane: boolean): boolean {
  if (!isActivePane || editor.isDestroyed) return false
  if (typeof document === 'undefined') return false
  const active = document.activeElement
  if (
    active instanceof HTMLElement &&
    active !== editor.view.dom &&
    !editor.view.dom.contains(active) &&
    active.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]')
  ) {
    return false
  }
  return true
}

function restoreSelectionWithoutScroll(editor: Editor, selection: DocumentSelectionAnchor): void {
  if (editor.isDestroyed) return
  const { doc } = editor.state
  const { anchor, head } = resolveSelectionPositions(doc, selection)

  let nextSelection: Selection | null = null
  try {
    const $anchor = doc.resolve(anchor)
    const $head = doc.resolve(head)
    if ($anchor.parent.inlineContent && $head.parent.inlineContent) {
      nextSelection = TextSelection.create(doc, anchor, head)
    } else {
      nextSelection = TextSelection.near($anchor)
    }
  } catch {
    try {
      nextSelection = TextSelection.near(doc.resolve(anchor))
    } catch {
      nextSelection = null
    }
  }
  if (!nextSelection) return

  const tr = editor.state.tr.setSelection(nextSelection)
  tr.setMeta('addToHistory', false)
  tr.setMeta('isPositionRestore', true)
  editor.view.dispatch(tr)
}

export function useDocumentPosition({
  editor,
  documentId,
  tabId,
  surfaceRef,
  isDocLoadedRef,
  docLoadedVersion,
  isActivePane = true,
}: UseDocumentPositionParams): void {
  const latestPositionRef = useRef<DocumentPositionRecord | null>(null)
  const hasRestoredForDocRef = useRef(false)
  const isSettlingRef = useRef(false)
  const isProgrammaticScrollRef = useRef(false)
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const isActivePaneRef = useRef(isActivePane)
  isActivePaneRef.current = isActivePane

  // Effect A: Track scroll/selection changes and flush position synchronously before unmount
  useLayoutEffect(() => {
    hasRestoredForDocRef.current = false
    latestPositionRef.current = null
    isSettlingRef.current = false
    isProgrammaticScrollRef.current = false

    if (!editor || !documentId) return

    const clearDebounce = () => {
      if (debounceTimerRef.current !== null) {
        clearTimeout(debounceTimerRef.current)
        debounceTimerRef.current = null
      }
    }

    const resolveContainer = (): HTMLElement | null => {
      return findEditorScrollContainer(surfaceRef.current)
    }

    const captureCurrent = (): DocumentPositionRecord | null => {
      const surfaceEl = surfaceRef.current
      const container = resolveContainer()
      if (!surfaceEl || !container || editor.isDestroyed) return null
      const anchor = captureViewportAnchor(container, surfaceEl)
      return {
        ...anchor,
        selection: readSelectionAnchor(editor),
        updatedAt: Date.now(),
      }
    }

    const persistRecord = (record: DocumentPositionRecord) => {
      latestPositionRef.current = record
      saveDocumentPosition(documentId, record, tabId)
    }

    const scheduleSave = () => {
      clearDebounce()
      debounceTimerRef.current = setTimeout(() => {
        debounceTimerRef.current = null
        if (!isDocLoadedRef.current || !hasRestoredForDocRef.current) return
        const current = latestPositionRef.current
        if (current) {
          saveDocumentPosition(documentId, current, tabId)
        }
      }, SAVE_DEBOUNCE_MS)
    }

    const handleUserStateChange = () => {
      if (
        !isDocLoadedRef.current ||
        !hasRestoredForDocRef.current ||
        isProgrammaticScrollRef.current ||
        isSettlingRef.current
      ) {
        return
      }
      const next = captureCurrent()
      if (!next) return
      latestPositionRef.current = next
      scheduleSave()
    }

    const handleSelectionUpdate = ({
      transaction,
    }: {
      transaction?: { getMeta?: (key: string) => unknown }
    }) => {
      if (transaction?.getMeta?.('isPositionRestore')) return
      handleUserStateChange()
    }

    const flushNow = () => {
      clearDebounce()
      if (!isDocLoadedRef.current || !hasRestoredForDocRef.current) return
      if (!isSettlingRef.current) {
        const recaptured = captureCurrent()
        if (recaptured) {
          persistRecord(recaptured)
          return
        }
      }
      if (latestPositionRef.current) {
        saveDocumentPosition(documentId, latestPositionRef.current, tabId)
      }
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushNow()
      }
    }

    const container = resolveContainer()
    const scrollTarget: HTMLElement | Window | null = container
      ? isRootScrollContainer(container)
        ? window
        : container
      : null

    scrollTarget?.addEventListener('scroll', handleUserStateChange, { passive: true })
    editor.on('selectionUpdate', handleSelectionUpdate)
    window.addEventListener('pagehide', flushNow)
    window.addEventListener('beforeunload', flushNow)
    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      scrollTarget?.removeEventListener('scroll', handleUserStateChange)
      editor.off('selectionUpdate', handleSelectionUpdate)
      window.removeEventListener('pagehide', flushNow)
      window.removeEventListener('beforeunload', flushNow)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      flushNow()
    }
  }, [editor, documentId, tabId, surfaceRef, isDocLoadedRef])

  // Effect B: Restore scroll position and visible cursor after document finishes loading
  useEffect(() => {
    if (!editor || editor.isDestroyed || docLoadedVersion <= 0 || !isDocLoadedRef.current) {
      return
    }

    const surfaceEl = surfaceRef.current
    const container = findEditorScrollContainer(surfaceEl)
    const saved = loadSavedDocumentPosition(documentId, tabId)
    const hasSavedScroll = Boolean(container && surfaceEl && saved && saved.scrollTop > 0)

    const setScrollSafely = (target: number) => {
      if (!container) return
      isProgrammaticScrollRef.current = true
      setScrollTop(container, target)
      isProgrammaticScrollRef.current = false
    }

    // 1. Position viewport scroll first before focusing / placing DOM cursor
    if (hasSavedScroll && container && surfaceEl && saved) {
      setScrollSafely(computeRestoredScrollTop(container, surfaceEl, saved))
    } else if (container) {
      setScrollSafely(0)
    }

    // 2. Focus editor without scrolling (when active pane & no input/dialog holds focus)
    //    and immediately dispatch setSelection so ProseMirror places the blinking caret cleanly.
    if (saved?.selection) {
      if (shouldAutoFocusEditor(editor, isActivePaneRef.current)) {
        editor.view.dom.focus({ preventScroll: true })
      }
      restoreSelectionWithoutScroll(editor, saved.selection)
    }

    // 3. Guard viewport scroll right after selection sync
    if (!hasSavedScroll || !container || !surfaceEl || !saved) {
      if (container) {
        setScrollSafely(0)
      }
      latestPositionRef.current = {
        scrollTop: 0,
        anchorBlockId: null,
        anchorOffsetTop: 0,
        selection: readSelectionAnchor(editor),
        updatedAt: Date.now(),
      }
      hasRestoredForDocRef.current = true
      isSettlingRef.current = false
      return
    }

    latestPositionRef.current = saved
    hasRestoredForDocRef.current = true
    isSettlingRef.current = true

    const applyScrollRestore = () => {
      if (!isSettlingRef.current || editor.isDestroyed) return
      const liveSurface = surfaceRef.current
      const liveContainer = findEditorScrollContainer(liveSurface)
      if (!liveSurface || !liveContainer) return
      const targetScrollTop = computeRestoredScrollTop(liveContainer, liveSurface, saved)
      isProgrammaticScrollRef.current = true
      setScrollTop(liveContainer, targetScrollTop)
      isProgrammaticScrollRef.current = false
    }

    let rafId1: number | null = null
    let rafId2: number | null = null
    let settleTimer: ReturnType<typeof setTimeout> | null = null
    let resizeObserver: ResizeObserver | null = null
    let stopped = false

    const handleUserKeyDown = (e: KeyboardEvent) => {
      if (!MODIFIER_KEYS.has(e.key)) {
        stopSettling()
      }
    }

    const handleEditorActivity = ({
      transaction,
    }: {
      transaction?: { getMeta?: (key: string) => unknown }
    }) => {
      if (transaction?.getMeta?.('isPositionRestore')) return
      stopSettling()
    }

    const stopSettling = () => {
      if (stopped) return
      stopped = true
      isSettlingRef.current = false
      if (rafId1 !== null) {
        window.cancelAnimationFrame(rafId1)
        rafId1 = null
      }
      if (rafId2 !== null) {
        window.cancelAnimationFrame(rafId2)
        rafId2 = null
      }
      if (settleTimer !== null) {
        clearTimeout(settleTimer)
        settleTimer = null
      }
      if (resizeObserver) {
        resizeObserver.disconnect()
        resizeObserver = null
      }
      window.removeEventListener('wheel', stopSettling, true)
      window.removeEventListener('pointerdown', stopSettling, true)
      window.removeEventListener('touchstart', stopSettling, true)
      window.removeEventListener('keydown', handleUserKeyDown, true)
      editor.off('selectionUpdate', handleEditorActivity)
      editor.off('update', handleEditorActivity)
    }

    window.addEventListener('wheel', stopSettling, { capture: true, passive: true })
    window.addEventListener('pointerdown', stopSettling, { capture: true, passive: true })
    window.addEventListener('touchstart', stopSettling, { capture: true, passive: true })
    window.addEventListener('keydown', handleUserKeyDown, { capture: true, passive: true })
    editor.on('selectionUpdate', handleEditorActivity)
    editor.on('update', handleEditorActivity)

    applyScrollRestore()

    if (typeof window.requestAnimationFrame === 'function') {
      rafId1 = window.requestAnimationFrame(() => {
        rafId1 = null
        applyScrollRestore()
        rafId2 = window.requestAnimationFrame(() => {
          rafId2 = null
          applyScrollRestore()
        })
      })
    }

    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        applyScrollRestore()
      })
      resizeObserver.observe(surfaceEl)
    }

    settleTimer = setTimeout(() => {
      stopSettling()
    }, SETTLE_MAX_DURATION_MS)

    return () => {
      stopSettling()
    }
  }, [editor, documentId, tabId, docLoadedVersion, surfaceRef, isDocLoadedRef])
}
