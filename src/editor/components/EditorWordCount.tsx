import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Editor } from '@tiptap/core'
import {
  computeSelectionStats,
  countBoxes,
  countCharsNoSpaces,
  countCharsWithSpaces,
  countWords,
  estimateReadingMinutes,
  type SelectionWordCountStats,
} from '../word-count'

export interface EditorWordCountProps {
  editor: Editor
}

interface DocWordCountStats {
  words: number
  charsNoSpaces: number
  charsWithSpaces: number
  boxes: number
  readingMinutes: number
}

function readDocStats(editor: Editor): DocWordCountStats {
  const { doc } = editor.state
  const words =
    editor.storage.characterCount?.words() ??
    countWords(doc.textBetween(0, doc.content.size, ' ', ' '))
  const charsNoSpaces =
    editor.storage.characterCount?.characters() ??
    countCharsNoSpaces(doc.textBetween(0, doc.content.size, undefined, ' '))
  const charsWithSpaces = countCharsWithSpaces(doc)
  const boxes = countBoxes(doc)
  const readingMinutes = estimateReadingMinutes(words)
  return { words, charsNoSpaces, charsWithSpaces, boxes, readingMinutes }
}

function readSelectionStats(editor: Editor): SelectionWordCountStats | null {
  const { from, to } = editor.state.selection
  if (from >= to) return null
  return computeSelectionStats(editor.state.doc, from, to)
}

export const EditorWordCount: React.FC<EditorWordCountProps> = ({ editor }) => {
  const [paneBodyEl, setPaneBodyEl] = useState<HTMLElement | null>(null)
  const [docStats, setDocStats] = useState<DocWordCountStats>(() => readDocStats(editor))
  const [selectionStats, setSelectionStats] = useState<SelectionWordCountStats | null>(() =>
    readSelectionStats(editor)
  )
  const [isHovered, setIsHovered] = useState(false)
  const [isPinned, setIsPinned] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useLayoutEffect(() => {
    if (!editor || editor.isDestroyed) {
      setPaneBodyEl(null)
      return
    }
    const found = editor.view?.dom?.closest?.('[data-pane-body]') as HTMLElement | null
    setPaneBodyEl(found ?? null)
  }, [editor])

  useEffect(() => {
    if (!editor || editor.isDestroyed) return

    // Sync immediately when editor instance changes
    setDocStats(readDocStats(editor))
    setSelectionStats(readSelectionStats(editor))

    const onTransaction = ({
      transaction,
    }: {
      transaction: { docChanged: boolean; selectionSet: boolean }
    }) => {
      if (transaction.docChanged) {
        setDocStats(readDocStats(editor))
      }
      if (transaction.docChanged || transaction.selectionSet) {
        setSelectionStats(readSelectionStats(editor))
      }
    }

    editor.on('transaction', onTransaction)
    return () => {
      editor.off('transaction', onTransaction)
    }
  }, [editor])

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (!isPinned) return

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsPinned(false)
        setIsHovered(false)
      }
    }
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null
      if (rootRef.current && target && rootRef.current.contains(target)) return
      setIsPinned(false)
      setIsHovered(false)
    }

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('pointerdown', onPointerDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('pointerdown', onPointerDown, true)
    }
  }, [isPinned])

  const handleMouseEnter = () => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
    setIsHovered(true)
  }

  const handleMouseLeave = () => {
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current)
    closeTimerRef.current = setTimeout(() => {
      setIsHovered(false)
    }, 150)
  }

  const showPopover = isHovered || isPinned
  const hasSelectedText = Boolean(
    selectionStats && (selectionStats.words > 0 || selectionStats.charsNoSpaces > 0)
  )

  const pillText = hasSelectedText && selectionStats
    ? `已选 ${selectionStats.words.toLocaleString()} / 共 ${docStats.words.toLocaleString()} 字`
    : `共 ${docStats.words.toLocaleString()} 字`

  const node = (
    <div
      ref={rootRef}
      data-testid="editor-word-count-root"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      className={
        paneBodyEl
          ? 'absolute right-3 bottom-3 z-40'
          : 'fixed right-4 bottom-4 z-40'
      }
    >
      {showPopover && (
        <div
          data-testid="editor-word-count-popover"
          className="absolute right-0 bottom-full mb-1.5 w-52 rounded-xl border border-border bg-popover/95 backdrop-blur p-3 shadow-xl text-xs text-popover-foreground animate-in fade-in duration-100"
        >
          {hasSelectedText && selectionStats && (
            <div className="pb-2 mb-2 border-b border-border/60 space-y-1">
              <div className="text-[11px] font-semibold text-foreground mb-1">选中统计</div>
              <div className="flex items-center justify-between gap-2 text-muted-foreground">
                <span>字数</span>
                <span className="font-mono text-foreground">
                  {selectionStats.words.toLocaleString()}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 text-muted-foreground">
                <span>字符（不含空格）</span>
                <span className="font-mono text-foreground">
                  {selectionStats.charsNoSpaces.toLocaleString()}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 text-muted-foreground">
                <span>字符（含空格）</span>
                <span className="font-mono text-foreground">
                  {selectionStats.charsWithSpaces.toLocaleString()}
                </span>
              </div>
            </div>
          )}

          <div className="space-y-1">
            <div className="text-[11px] font-semibold text-foreground mb-1">全文统计</div>
            <div className="flex items-center justify-between gap-2 text-muted-foreground">
              <span>字数（中文字+英文词）</span>
              <span className="font-mono text-foreground">
                {docStats.words.toLocaleString()}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 text-muted-foreground">
              <span>字符（不含空格）</span>
              <span className="font-mono text-foreground">
                {docStats.charsNoSpaces.toLocaleString()}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 text-muted-foreground">
              <span>字符（含空格）</span>
              <span className="font-mono text-foreground">
                {docStats.charsWithSpaces.toLocaleString()}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 text-muted-foreground">
              <span>盒子数</span>
              <span className="font-mono text-foreground">
                {docStats.boxes.toLocaleString()}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 text-muted-foreground">
              <span>预计阅读</span>
              <span className="font-mono text-foreground">
                {docStats.readingMinutes} 分钟
              </span>
            </div>
          </div>
        </div>
      )}

      <button
        type="button"
        data-testid="editor-word-count-pill"
        aria-expanded={showPopover}
        onClick={() => setIsPinned((prev) => !prev)}
        className={`inline-flex items-center px-2.5 py-1 rounded-full border text-[11px] font-medium backdrop-blur shadow-sm transition-colors ${
          isPinned
            ? 'border-primary/50 bg-popover text-foreground'
            : 'border-border/80 bg-card/85 text-muted-foreground hover:bg-popover hover:text-foreground'
        }`}
        title="悬停或点击查看字数详情"
      >
        {pillText}
      </button>
    </div>
  )

  return paneBodyEl ? createPortal(node, paneBodyEl) : node
}
