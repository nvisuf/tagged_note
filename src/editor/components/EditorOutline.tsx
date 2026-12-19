import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Editor } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { CalendarDays, Heading as HeadingIcon } from 'lucide-react'
import type { DateDividerLevel } from '../../utils/box-timestamp'
import {
  computeHiddenPositions,
  DATE_LEVEL_RANK,
  getDividerDisplayLabel,
  normalizeDividerLevel,
} from '../extensions/DateDivider'

export type OutlineItem =
  | {
      id: string
      kind: 'date'
      level: DateDividerLevel
      label: string
      fullDate: string
      pos: number
      collapsed: boolean
    }
  | {
      id: string
      kind: 'heading'
      headingLevel: number
      label: string
      pos: number
    }

export function extractOutlineItems(
  doc: ProseMirrorNode,
  options: { showDates: boolean; showHeadings: boolean }
): OutlineItem[] {
  const items: OutlineItem[] = []
  let idx = 0

  doc.descendants((node, pos) => {
    if (node.type.name === 'dateDivider') {
      if (options.showDates) {
        const level = normalizeDividerLevel(node.attrs.level)
        const fullDate = String(node.attrs.date || '')
        items.push({
          id: `date-${pos}-${idx++}`,
          kind: 'date',
          level,
          label: getDividerDisplayLabel(level, fullDate),
          fullDate,
          pos,
          collapsed: Boolean(node.attrs.collapsed),
        })
      }
      return false
    }

    if (node.type.name === 'heading') {
      if (options.showHeadings) {
        const headingLevel = Number(node.attrs.level) || 1
        items.push({
          id: `heading-${pos}-${idx++}`,
          kind: 'heading',
          headingLevel,
          label: node.textContent.trim() || '无标题',
          pos,
        })
      }
      return false
    }

    return true
  })

  return items
}

function findScrollContainer(el: HTMLElement | null): HTMLElement | null {
  let curr = el?.parentElement ?? null
  while (curr) {
    const style = window.getComputedStyle(curr)
    if (
      (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
      curr.scrollHeight > curr.clientHeight
    ) {
      return curr
    }
    curr = curr.parentElement
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement
}

function getTickWidthClass(item: OutlineItem): string {
  if (item.kind === 'date') {
    if (item.level === 'year') return 'w-4'
    if (item.level === 'month') return 'w-3'
    return 'w-2'
  }
  if (item.headingLevel <= 1) return 'w-4'
  if (item.headingLevel === 2) return 'w-3'
  return 'w-2'
}

function getItemIndentClass(item: OutlineItem): string {
  if (item.kind === 'date') {
    if (item.level === 'year') return 'pl-1.5 font-semibold text-primary'
    if (item.level === 'month') return 'pl-4 font-medium text-foreground/85'
    return 'pl-6 text-muted-foreground'
  }
  if (item.headingLevel <= 1) return 'pl-1.5 font-medium text-foreground'
  if (item.headingLevel === 2) return 'pl-4 text-foreground/85'
  return 'pl-6 text-muted-foreground'
}

export interface EditorOutlineProps {
  editor: Editor
  showDates: boolean
  showHeadings: boolean
  onToggleDates: () => void
  onToggleHeadings: () => void
}

export const EditorOutline: React.FC<EditorOutlineProps> = ({
  editor,
  showDates,
  showHeadings,
  onToggleDates,
  onToggleHeadings,
}) => {
  const [isHovered, setIsHovered] = useState(false)
  const [docVersion, setDocVersion] = useState(0)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [paneBodyEl, setPaneBodyEl] = useState<HTMLElement | null>(null)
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
    const bump = () => setDocVersion((v) => v + 1)
    editor.on('update', bump)
    editor.on('transaction', bump)
    return () => {
      editor.off('update', bump)
      editor.off('transaction', bump)
    }
  }, [editor])

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current)
    }
  }, [])

  const items = useMemo(() => {
    void docVersion
    return extractOutlineItems(editor.state.doc, { showDates, showHeadings })
  }, [editor, showDates, showHeadings, docVersion])

  // Track active outline item while scrolling
  useEffect(() => {
    if (items.length === 0) {
      setActiveId(null)
      return
    }

    const scrollContainer = findScrollContainer(editor.view.dom)
    const isPaneScroller =
      scrollContainer &&
      scrollContainer !== document.documentElement &&
      scrollContainer !== document.body

    const updateActive = () => {
      let bestId: string | null = items[0]?.id ?? null
      const thresholdY = isPaneScroller
        ? scrollContainer.getBoundingClientRect().top + 140
        : 180

      for (const item of items) {
        try {
          const dom = editor.view.nodeDOM(item.pos)
          const resolvedNode =
            dom instanceof HTMLElement
              ? dom
              : editor.view.domAtPos(Math.min(item.pos + 1, editor.state.doc.content.size)).node
          const targetEl =
            resolvedNode instanceof HTMLElement
              ? resolvedNode
              : resolvedNode?.parentElement ?? null
          if (!targetEl) continue
          const rect = targetEl.getBoundingClientRect()
          if (rect.height === 0 && rect.width === 0) continue
          if (rect.top <= thresholdY) {
            bestId = item.id
          } else {
            break
          }
        } catch {
          // ignore transient positions
        }
      }
      setActiveId(bestId)
    }

    updateActive()
    const target: HTMLElement | Window = isPaneScroller ? scrollContainer : window

    target.addEventListener('scroll', updateActive, { passive: true })
    return () => {
      target.removeEventListener('scroll', updateActive)
    }
  }, [editor, items])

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

  const handleItemClick = useCallback(
    (item: OutlineItem) => {
      const { doc } = editor.state
      const tr = editor.state.tr
      let expanded = false

      // 1. Expand any collapsed dateDivider that hides this top-level node
      const hiddenSet = computeHiddenPositions(doc)
      const $target = doc.resolve(Math.min(item.pos, doc.content.size))
      const topLevelPos = $target.depth >= 1 ? $target.before(1) : item.pos

      if (hiddenSet.has(topLevelPos)) {
        // Walk backward through top-level children before topLevelPos and unfold blocking dividers
        let scanPos = 0
        const topNodes: Array<{ pos: number; node: ProseMirrorNode }> = []
        for (let i = 0; i < doc.childCount; i++) {
          const child = doc.child(i)
          if (scanPos >= topLevelPos) break
          topNodes.push({ pos: scanPos, node: child })
          scanPos += child.nodeSize
        }

        let minSeenRank = Infinity
        for (let i = topNodes.length - 1; i >= 0; i--) {
          const { pos: dPos, node: dNode } = topNodes[i]
          if (dNode.type.name !== 'dateDivider') continue
          const rank = DATE_LEVEL_RANK[normalizeDividerLevel(dNode.attrs.level)]
          if (rank < minSeenRank) {
            minSeenRank = rank
            if (dNode.attrs.collapsed) {
              tr.setNodeMarkup(dPos, undefined, { ...dNode.attrs, collapsed: false })
              expanded = true
            }
          }
        }
      }

      // 2. Expand any collapsed ancestor boxBlock around a target heading
      if (item.kind === 'heading') {
        for (let d = $target.depth; d >= 1; d--) {
          const ancestor = $target.node(d)
          if (ancestor.type.name === 'boxBlock' && ancestor.attrs.collapsed) {
            tr.setNodeMarkup($target.before(d), undefined, {
              ...ancestor.attrs,
              collapsed: false,
            })
            expanded = true
          }
        }
      }

      if (expanded) {
        editor.view.dispatch(tr)
      }

      setActiveId(item.id)

      const scrollTarget = () => {
        try {
          const dom = editor.view.nodeDOM(item.pos)
          let el: HTMLElement | null = dom instanceof HTMLElement ? dom : null
          if (!el) {
            const resolved = editor.view.domAtPos(
              Math.min(item.pos + 1, editor.state.doc.content.size)
            ).node
            el = resolved instanceof HTMLElement ? resolved : resolved.parentElement
          }
          el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        } catch {
          // ignore if node moved concurrently
        }
      }

      if (expanded && typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(() => window.requestAnimationFrame(scrollTarget))
      } else {
        scrollTarget()
      }
    },
    [editor]
  )

  const outlineNode = (
    <div
      data-testid="editor-outline-root"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      className={
        paneBodyEl
          ? 'absolute right-3 top-1/2 -translate-y-1/2 z-40 flex items-center justify-end'
          : 'fixed right-4 top-1/2 -translate-y-1/2 z-40 flex items-center justify-end'
      }
    >
      {!isHovered ? (
        <div
          data-testid="outline-tick-rail"
          className="flex flex-col items-end gap-1.5 py-2.5 px-2 rounded-lg cursor-pointer hover:bg-accent/40 transition-colors"
          title="悬停查看目录"
        >
          {items.length > 0 ? (
            items.slice(0, 36).map((item) => {
              const isActive = item.id === activeId
              const widthClass = getTickWidthClass(item)
              const colorClass = isActive
                ? 'bg-primary'
                : item.kind === 'date'
                  ? 'bg-violet-400/70'
                  : 'bg-muted-foreground/45'
              return (
                <span
                  key={item.id}
                  className={`block h-[2px] rounded-full transition-all ${widthClass} ${colorClass}`}
                />
              )
            })
          ) : (
            <div className="flex flex-col items-end gap-1.5 opacity-60">
              <span className="block h-[2px] w-4 rounded-full bg-muted-foreground" />
              <span className="block h-[2px] w-3 rounded-full bg-muted-foreground" />
              <span className="block h-[2px] w-2 rounded-full bg-muted-foreground" />
            </div>
          )}
        </div>
      ) : (
        <div
          data-testid="outline-panel"
          className={`w-64 flex flex-col rounded-xl border border-border bg-popover/95 backdrop-blur shadow-xl p-2.5 animate-in fade-in duration-100 ${
            paneBodyEl ? 'max-h-[min(65vh,calc(100%-1.5rem))]' : 'max-h-[65vh]'
          }`}
        >
          <div className="flex items-center justify-between gap-2 pb-2 mb-1.5 border-b border-border/60">
            <span className="text-xs font-semibold text-foreground px-1">目录</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-pressed={showDates}
                onClick={onToggleDates}
                title="显示/关闭日期"
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] transition-colors ${
                  showDates
                    ? 'bg-violet-500/20 text-violet-400 font-medium'
                    : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                }`}
              >
                <CalendarDays className="w-3 h-3" />
                <span>日期</span>
              </button>
              <button
                type="button"
                aria-pressed={showHeadings}
                onClick={onToggleHeadings}
                title="显示/关闭标题"
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] transition-colors ${
                  showHeadings
                    ? 'bg-primary/15 text-primary font-medium'
                    : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                }`}
              >
                <HeadingIcon className="w-3 h-3" />
                <span>标题</span>
              </button>
            </div>
          </div>

          <div className="overflow-y-auto flex-1 space-y-0.5 pr-0.5">
            {items.length === 0 ? (
              <div className="py-6 text-center text-xs text-muted-foreground">
                {!showDates && !showHeadings
                  ? '已隐藏日期与标题'
                  : '暂无可显示的目录项'}
              </div>
            ) : (
              items.map((item) => {
                const isActive = item.id === activeId
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleItemClick(item)}
                    title={item.kind === 'date' ? item.fullDate || item.label : item.label}
                    className={`w-full text-left flex items-center gap-1.5 py-1 pr-2 rounded text-xs transition-colors truncate ${getItemIndentClass(
                      item
                    )} ${
                      isActive
                        ? 'bg-accent text-foreground'
                        : 'hover:bg-accent/60 hover:text-foreground'
                    }`}
                  >
                    {item.kind === 'date' && (
                      <span className="font-mono text-[10px] opacity-60 shrink-0">-</span>
                    )}
                    <span className="truncate">{item.label}</span>
                  </button>
                )
              })
            )}
          </div>
        </div>
      )}
    </div>
  )

  return paneBodyEl ? createPortal(outlineNode, paneBodyEl) : outlineNode
}
