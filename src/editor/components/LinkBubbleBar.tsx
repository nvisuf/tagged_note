import React, { useCallback, useEffect, useRef, useState } from 'react'
import { getMarkRange, type Editor } from '@tiptap/core'
import { Check, Copy, ExternalLink, Pencil, Unlink } from 'lucide-react'
import {
  applyLinkToEditor,
  getActiveLinkRange,
  normalizeLinkHref,
  OPEN_LINK_EDITOR_EVENT,
  type ActiveLinkRange,
} from '../link-utils'
import { LinkForm } from './LinkForm'

export interface LinkBubbleBarProps {
  editor: Editor
}

type BubbleMode = 'preview' | 'edit'

interface BubbleState {
  mode: BubbleMode
  href: string
  text: string
  linkRange: ActiveLinkRange | null
  selectionRange: { from: number; to: number } | null
  rect: { left: number; top: number; bottom: number }
}

const PREVIEW_MAX_WIDTH = 340
const EDIT_WIDTH = 308
const PREVIEW_EST_HEIGHT = 40
const EDIT_EST_HEIGHT = 176

function clampPosition(
  rect: { left: number; top: number; bottom: number },
  panelWidth: number,
  panelHeight: number
): { left: number; top: number } {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1024
  const vh = typeof window !== 'undefined' ? window.innerHeight : 768
  const left = Math.max(8, Math.min(rect.left, vw - panelWidth - 8))
  let top = rect.bottom + 6
  if (top + panelHeight > vh - 8 && rect.top - panelHeight - 6 >= 8) {
    top = rect.top - panelHeight - 6
  } else {
    top = Math.max(8, Math.min(top, vh - panelHeight - 8))
  }
  return { left, top }
}

function getRangeFromAnchorElement(editor: Editor, anchor: HTMLAnchorElement): ActiveLinkRange | null {
  const linkType = editor.state.schema.marks.link
  if (!linkType) return null
  try {
    const domPos = editor.view.posAtDOM(anchor, 0)
    const maxPos = editor.state.doc.content.size
    const candidatePositions = [
      Math.min(domPos + 1, maxPos),
      Math.min(domPos, maxPos),
      Math.max(0, domPos - 1),
    ]
    for (const pos of candidatePositions) {
      const $pos = editor.state.doc.resolve(pos)
      const range = getMarkRange($pos, linkType)
      if (range) {
        let href = anchor.getAttribute('href') || ''
        editor.state.doc.nodesBetween(range.from, range.to, (node) => {
          const mark = node.marks.find((m) => m.type === linkType)
          if (mark && typeof mark.attrs?.href === 'string' && mark.attrs.href) {
            href = mark.attrs.href
            return false
          }
          return true
        })
        const text = editor.state.doc.textBetween(range.from, range.to, ' ', '')
        return { from: range.from, to: range.to, href, text }
      }
    }
  } catch {
    // Fall back to active selection lookup below
  }
  return getActiveLinkRange(editor)
}

function getCoordsRect(editor: Editor, pos: number): { left: number; top: number; bottom: number } {
  try {
    const safePos = Math.max(0, Math.min(pos, editor.state.doc.content.size))
    const coords = editor.view.coordsAtPos(safePos)
    return { left: coords.left, top: coords.top, bottom: coords.bottom }
  } catch {
    const domRect = editor.view.dom.getBoundingClientRect()
    return { left: domRect.left + 16, top: domRect.top + 16, bottom: domRect.top + 36 }
  }
}

export const LinkBubbleBar: React.FC<LinkBubbleBarProps> = ({ editor }) => {
  const [bubble, setBubble] = useState<BubbleState | null>(null)
  const [copied, setCopied] = useState(false)
  const barRef = useRef<HTMLDivElement | null>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const activeAnchorRef = useRef<HTMLAnchorElement | null>(null)
  const bubbleRef = useRef<BubbleState | null>(null)
  bubbleRef.current = bubble

  const closeBubble = useCallback(() => {
    setBubble(null)
    setCopied(false)
    activeAnchorRef.current = null
  }, [])

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    }
  }, [])

  // Subscribe to click on <a> elements and OPEN_LINK_EDITOR_EVENT (Ctrl+K)
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const dom = editor.view?.dom
    if (!dom) return

    const onDomClick = (e: MouseEvent) => {
      if (e.ctrlKey || e.metaKey) return
      const target = e.target as HTMLElement | null
      const anchor = target?.closest('a[href]') as HTMLAnchorElement | null
      if (!anchor || !dom.contains(anchor)) return

      const range = getRangeFromAnchorElement(editor, anchor)
      const href = range?.href || anchor.getAttribute('href') || ''
      if (!href) return

      activeAnchorRef.current = anchor
      const r = anchor.getBoundingClientRect()
      setCopied(false)
      setBubble({
        mode: 'preview',
        href,
        text: range?.text ?? (anchor.textContent || ''),
        linkRange: range,
        selectionRange: null,
        rect: { left: r.left, top: r.top, bottom: r.bottom },
      })
    }

    const onOpenLinkEditor = () => {
      const linkRange = getActiveLinkRange(editor)
      const { from, to } = editor.state.selection
      const selectionRange = !linkRange ? { from, to } : null
      const selectedText =
        !linkRange && from < to ? editor.state.doc.textBetween(from, to, ' ', '') : ''

      let rect: { left: number; top: number; bottom: number } | null = null
      if (linkRange) {
        try {
          const domAt = editor.view.domAtPos(Math.min(linkRange.from + 1, editor.state.doc.content.size))
          const el =
            domAt.node instanceof HTMLElement ? domAt.node : domAt.node.parentElement
          const anchor = el?.closest('a[href]') as HTMLAnchorElement | null
          if (anchor && dom.contains(anchor)) {
            activeAnchorRef.current = anchor
            const r = anchor.getBoundingClientRect()
            rect = { left: r.left, top: r.top, bottom: r.bottom }
          }
        } catch {
          // Fallback to coordsAtPos
        }
      }
      if (!rect) {
        activeAnchorRef.current = null
        rect = getCoordsRect(editor, linkRange ? linkRange.from : from)
      }

      setCopied(false)
      setBubble({
        mode: 'edit',
        href: linkRange?.href ?? '',
        text: linkRange?.text ?? selectedText,
        linkRange,
        selectionRange,
        rect,
      })
    }

    dom.addEventListener('click', onDomClick)
    dom.addEventListener(OPEN_LINK_EDITOR_EVENT, onOpenLinkEditor)
    return () => {
      dom.removeEventListener('click', onDomClick)
      dom.removeEventListener(OPEN_LINK_EDITOR_EVENT, onOpenLinkEditor)
    }
  }, [editor])

  // Sync or close preview mode when editor selection/content changes
  useEffect(() => {
    if (!editor || editor.isDestroyed) return

    const onSelectionOrTx = () => {
      const current = bubbleRef.current
      if (!current || current.mode !== 'preview') return
      if (!editor.isActive('link')) {
        closeBubble()
        return
      }
      const nextRange = getActiveLinkRange(editor)
      if (!nextRange) {
        closeBubble()
        return
      }
      if (nextRange.href !== current.href || nextRange.text !== current.text) {
        setBubble((prev) =>
          prev && prev.mode === 'preview'
            ? { ...prev, href: nextRange.href, text: nextRange.text, linkRange: nextRange }
            : prev
        )
      }
    }

    editor.on('selectionUpdate', onSelectionOrTx)
    editor.on('transaction', onSelectionOrTx)
    return () => {
      editor.off('selectionUpdate', onSelectionOrTx)
      editor.off('transaction', onSelectionOrTx)
    }
  }, [editor, closeBubble])

  // Dismiss on Escape, outside pointerdown, or scroll
  useEffect(() => {
    if (!bubble) return

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        closeBubble()
      }
    }

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null
      if (barRef.current && target && barRef.current.contains(target)) return
      if (activeAnchorRef.current && target && activeAnchorRef.current.contains(target)) return
      if (target instanceof Element && target.closest('a[href]') && editor.view.dom.contains(target)) {
        return
      }
      closeBubble()
    }

    const onScroll = () => {
      const anchor = activeAnchorRef.current
      if (anchor && anchor.isConnected) {
        const r = anchor.getBoundingClientRect()
        setBubble((prev) =>
          prev ? { ...prev, rect: { left: r.left, top: r.top, bottom: r.bottom } } : null
        )
      } else {
        closeBubble()
      }
    }

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [bubble, closeBubble, editor])

  if (!bubble) return null

  const handleOpen = () => {
    const normalized = normalizeLinkHref(bubble.href)
    if (!normalized) return
    window.open(normalized, '_blank', 'noopener,noreferrer')
  }

  const handleCopy = () => {
    const targetHref = bubble.href
    if (!targetHref) return
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(targetHref).catch(() => {})
    }
    setCopied(true)
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    copyTimerRef.current = setTimeout(() => {
      setCopied(false)
      copyTimerRef.current = null
    }, 1500)
  }

  const handleUnlink = () => {
    if (bubble.linkRange) {
      editor
        .chain()
        .focus()
        .setTextSelection({ from: bubble.linkRange.from, to: bubble.linkRange.to })
        .unsetLink()
        .setTextSelection(bubble.linkRange.to)
        .run()
    } else {
      editor.chain().focus().extendMarkRange('link').unsetLink().run()
    }
    closeBubble()
  }

  const handleSubmitEdit = ({ href, text }: { href: string; text: string }) => {
    const result = applyLinkToEditor(editor, {
      href,
      text,
      range: bubble.linkRange,
      selectionRange: bubble.selectionRange,
    })
    if (result.ok) {
      closeBubble()
    }
  }

  const pos = clampPosition(
    bubble.rect,
    bubble.mode === 'edit' ? EDIT_WIDTH : PREVIEW_MAX_WIDTH,
    bubble.mode === 'edit' ? EDIT_EST_HEIGHT : PREVIEW_EST_HEIGHT
  )

  return (
    <div
      ref={barRef}
      data-testid="link-bubble-bar"
      className="fixed z-50 rounded-lg border border-border bg-popover text-popover-foreground shadow-lg animate-in fade-in zoom-in-95 duration-100"
      style={{ left: pos.left, top: pos.top }}
    >
      {bubble.mode === 'preview' ? (
        <div className="flex items-center gap-1 px-2 py-1.5 max-w-[340px]">
          <a
            href={normalizeLinkHref(bubble.href) ?? '#'}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              e.preventDefault()
              handleOpen()
            }}
            title={bubble.href}
            className="text-xs text-blue-600 dark:text-blue-400 hover:underline truncate max-w-[200px] px-1"
          >
            {bubble.href}
          </a>
          <div className="w-px h-3.5 bg-border mx-0.5 shrink-0" />
          <button
            type="button"
            data-testid="link-bubble-open"
            onClick={handleOpen}
            title="新标签页打开 (或 Ctrl+点击)"
            aria-label="新标签页打开"
            className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-accent transition-colors shrink-0"
          >
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            data-testid="link-bubble-copy"
            onClick={handleCopy}
            title={copied ? '已复制' : '复制链接'}
            aria-label="复制链接"
            className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-accent transition-colors shrink-0"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-emerald-500" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
          </button>
          <button
            type="button"
            data-testid="link-bubble-edit"
            onClick={() => setBubble((prev) => (prev ? { ...prev, mode: 'edit' } : null))}
            title="编辑超链接"
            aria-label="编辑超链接"
            className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-accent transition-colors shrink-0"
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            data-testid="link-bubble-unlink"
            onClick={handleUnlink}
            title="取消超链接"
            aria-label="取消超链接"
            className="p-1 rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors shrink-0"
          >
            <Unlink className="w-3.5 h-3.5" />
          </button>
        </div>
      ) : (
        <div className="p-2.5">
          <LinkForm
            initialHref={bubble.href}
            initialText={bubble.text}
            isEditing={Boolean(bubble.linkRange)}
            onSubmit={handleSubmitEdit}
            onCancel={closeBubble}
            onRemove={bubble.linkRange ? handleUnlink : undefined}
          />
        </div>
      )}
    </div>
  )
}
