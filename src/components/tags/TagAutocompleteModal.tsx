import React, { useState, useRef, useEffect, useLayoutEffect, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { Plus, Tag as TagIcon, X, Zap } from 'lucide-react'
import type { Tag, TagPreset } from '../../types/domain'
import { Badge, Input } from '@/components/ui'

interface TagAutocompleteModalProps {
  existingTags: Tag[]
  presets?: TagPreset[]
  currentTagIds: string[]
  anchorPosition?: { x: number; y: number } | null
  allowCreate?: boolean
  keepOpenOnSelect?: boolean
  title?: string
  placeholder?: string
  onSelectTag: (tag: Tag) => void
  onSelectPreset?: (preset: TagPreset) => void
  onCreateTag?: (name: string) => void
  onClose: () => void
}

const MENU_WIDTH = 288
const ESTIMATED_HEIGHT = 340

type NavigableItem =
  | { kind: 'preset'; key: string; preset: TagPreset }
  | { kind: 'tag'; key: string; tag: Tag }
  | { kind: 'create'; key: string; name: string }

export const TagAutocompleteModal: React.FC<TagAutocompleteModalProps> = ({
  existingTags,
  presets = [],
  currentTagIds,
  anchorPosition,
  allowCreate = true,
  keepOpenOnSelect = false,
  title = '选择或新建标签 / 快捷标签',
  placeholder = '搜索标签或快捷别名 (如 3v, 维吉尔)...',
  onSelectTag,
  onSelectPreset,
  onCreateTag,
  onClose,
}) => {
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [coords, setCoords] = useState<{ left: number; top: number }>(() => {
    const rawLeft = anchorPosition?.x ?? 16
    const rawTop = anchorPosition?.y ?? 64
    const maxLeft =
      typeof window !== 'undefined' ? Math.max(8, window.innerWidth - MENU_WIDTH - 8) : rawLeft
    const maxTop =
      typeof window !== 'undefined' ? Math.max(8, window.innerHeight - ESTIMATED_HEIGHT - 8) : rawTop
    return {
      left: Math.min(Math.max(8, rawLeft), maxLeft),
      top: Math.min(Math.max(8, rawTop), maxTop),
    }
  })

  const inputRef = useRef<HTMLInputElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const itemRefs = useRef<Record<string, HTMLButtonElement | null>>({})

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }

    const handlePointerDown = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        onClose()
      }
    }

    let rafId = 0
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      rafId = window.requestAnimationFrame(() => {
        document.addEventListener('mousedown', handlePointerDown)
      })
    } else {
      document.addEventListener('mousedown', handlePointerDown)
    }
    window.addEventListener('keydown', handleKeyDown)

    return () => {
      if (rafId && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(rafId)
      }
      document.removeEventListener('mousedown', handlePointerDown)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [onClose])

  const cleanQuery = query.trim().toLowerCase().replace(/^#/, '')
  const rawCreateName = query.trim().replace(/^#/, '').trim()

  const filteredTags = useMemo(
    () =>
      existingTags.filter(
        (t) =>
          t.name.toLowerCase().includes(cleanQuery) ||
          t.id.toLowerCase().includes(cleanQuery)
      ),
    [existingTags, cleanQuery]
  )

  const filteredPresets = useMemo(
    () =>
      presets.filter((p) => {
        if (!cleanQuery) return true
        if (p.name.toLowerCase().includes(cleanQuery)) return true
        const hostTag = existingTags.find((t) => t.id === p.tag_id)
        if (hostTag && hostTag.name.toLowerCase().includes(cleanQuery)) return true
        return false
      }),
    [presets, existingTags, cleanQuery]
  )

  const isExactMatch = useMemo(
    () => existingTags.some((t) => t.name.toLowerCase() === cleanQuery),
    [existingTags, cleanQuery]
  )

  const canCreate = Boolean(allowCreate && onCreateTag && rawCreateName && !isExactMatch)

  const navigableItems = useMemo<NavigableItem[]>(() => {
    const items: NavigableItem[] = []
    if (onSelectPreset) {
      for (const p of filteredPresets) {
        items.push({ kind: 'preset', key: `preset:${p.id}`, preset: p })
      }
    }
    for (const t of filteredTags) {
      items.push({ kind: 'tag', key: `tag:${t.id}`, tag: t })
    }
    if (canCreate) {
      items.push({ kind: 'create', key: `create:${rawCreateName}`, name: rawCreateName })
    }
    return items
  }, [onSelectPreset, filteredPresets, filteredTags, canCreate, rawCreateName])

  useEffect(() => {
    setActiveIndex(0)
  }, [cleanQuery])

  useEffect(() => {
    if (navigableItems.length === 0) return
    if (activeIndex >= navigableItems.length) {
      setActiveIndex(navigableItems.length - 1)
      return
    }
    const current = navigableItems[activeIndex]
    const el = current ? itemRefs.current[current.key] : null
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' })
    }
  }, [activeIndex, navigableItems])

  useLayoutEffect(() => {
    if (typeof window === 'undefined' || !panelRef.current) return
    const rect = panelRef.current.getBoundingClientRect()
    const measuredW = rect.width > 0 ? rect.width : MENU_WIDTH
    const measuredH = rect.height > 0 ? rect.height : ESTIMATED_HEIGHT
    const rawLeft = anchorPosition?.x ?? 16
    const rawTop = anchorPosition?.y ?? 64
    const maxLeft = Math.max(8, window.innerWidth - measuredW - 8)
    const maxTop = Math.max(8, window.innerHeight - measuredH - 8)
    const nextLeft = Math.min(Math.max(8, rawLeft), maxLeft)
    const nextTop = Math.min(Math.max(8, rawTop), maxTop)
    setCoords((prev) =>
      prev.left === nextLeft && prev.top === nextTop ? prev : { left: nextLeft, top: nextTop }
    )
  }, [anchorPosition, navigableItems.length])

  if (typeof document === 'undefined') return null

  const activateItem = (item: NavigableItem) => {
    if (item.kind === 'preset') {
      onSelectPreset?.(item.preset)
    } else if (item.kind === 'tag') {
      onSelectTag(item.tag)
    } else if (item.kind === 'create') {
      onCreateTag?.(item.name)
    }
    if (!keepOpenOnSelect) {
      onClose()
    } else {
      inputRef.current?.focus()
    }
  }

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      if (navigableItems.length === 0) return
      e.preventDefault()
      setActiveIndex((prev) => (prev + 1) % navigableItems.length)
    } else if (e.key === 'ArrowUp') {
      if (navigableItems.length === 0) return
      e.preventDefault()
      setActiveIndex((prev) => (prev - 1 + navigableItems.length) % navigableItems.length)
    } else if (e.key === 'Enter') {
      const target = navigableItems[activeIndex]
      if (!target) return
      e.preventDefault()
      activateItem(target)
    }
  }

  let cursorIndex = -1

  return createPortal(
    <div
      ref={panelRef}
      role="dialog"
      aria-label={title}
      data-tag-popover-portal="true"
      style={{ left: `${coords.left}px`, top: `${coords.top}px`, width: `${MENU_WIDTH}px` }}
      className="fixed z-[80] rounded-lg border border-border bg-popover text-popover-foreground p-3 shadow-xl space-y-2.5"
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between border-b border-border pb-2 px-0.5">
        <div className="flex items-center gap-1.5 text-xs font-semibold truncate">
          <TagIcon className="w-3.5 h-3.5 text-blue-500 shrink-0" />
          <span className="truncate">{title}</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-0.5 rounded text-muted-foreground hover:bg-accent hover:text-foreground transition-colors shrink-0"
          aria-label="关闭标签菜单"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Search input with Arrow/Enter support */}
      <Input
        ref={inputRef}
        type="text"
        variant="muted"
        inputSize="sm"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={handleInputKeyDown}
        placeholder={placeholder}
      />

      {/* List */}
      <div className="max-h-60 overflow-y-auto space-y-2">
        {/* 1. Shortcuts / Presets */}
        {onSelectPreset && filteredPresets.length > 0 && (
          <div className="space-y-1">
            <div className="px-2 py-0.5 text-[10px] font-semibold text-amber-500 uppercase tracking-wider flex items-center gap-1">
              <Zap className="w-3 h-3" />
              <span>快捷标签 / 预设组合</span>
            </div>
            {filteredPresets.map((p) => {
              cursorIndex += 1
              const idx = cursorIndex
              const isHighlighted = idx === activeIndex
              const itemKey = `preset:${p.id}`
              const hostTag = existingTags.find((t) => t.id === p.tag_id)
              return (
                <button
                  key={p.id}
                  ref={(el) => {
                    itemRefs.current[itemKey] = el
                  }}
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => activateItem({ kind: 'preset', key: itemKey, preset: p })}
                  className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded text-xs transition-colors text-left border ${
                    isHighlighted
                      ? 'bg-accent text-accent-foreground border-amber-500/40'
                      : 'border-transparent hover:bg-accent hover:border-amber-500/30'
                  }`}
                  data-highlighted={isHighlighted ? 'true' : 'false'}
                  data-testid={`select-preset-${p.name}`}
                >
                  <div className="flex items-center gap-2 truncate">
                    <span className="text-amber-500">{p.icon || '⚡'}</span>
                    <span className="font-semibold text-foreground">#{p.name}</span>
                    <span className="text-muted-foreground text-[11px] truncate">
                      ➔ {hostTag?.icon} {hostTag?.name || p.tag_id}
                    </span>
                  </div>
                  <div className="flex items-center gap-1 flex-wrap shrink-0">
                    {Object.entries(p.preset_values).map(([propId, val]) => (
                      <Badge key={propId} variant="muted" size="sm" className="font-mono">
                        {typeof val === 'object' ? JSON.stringify(val) : String(val)}
                      </Badge>
                    ))}
                  </div>
                </button>
              )
            })}
          </div>
        )}

        {/* 2. Base Tags */}
        <div className="space-y-1">
          {onSelectPreset && filteredPresets.length > 0 && filteredTags.length > 0 && (
            <div className="px-2 py-0.5 text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
              基础标签
            </div>
          )}
          {filteredTags.map((t) => {
            cursorIndex += 1
            const idx = cursorIndex
            const isHighlighted = idx === activeIndex
            const itemKey = `tag:${t.id}`
            const isApplied = currentTagIds.includes(t.id)
            return (
              <button
                key={t.id}
                ref={(el) => {
                  itemRefs.current[itemKey] = el
                }}
                type="button"
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => activateItem({ kind: 'tag', key: itemKey, tag: t })}
                className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded text-xs transition-colors text-left ${
                  isHighlighted
                    ? 'bg-accent text-accent-foreground ring-1 ring-primary/30'
                    : isApplied
                    ? 'bg-blue-500/10 text-blue-500 font-medium'
                    : 'hover:bg-accent'
                }`}
                data-highlighted={isHighlighted ? 'true' : 'false'}
                data-testid={`select-tag-${t.id}`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span>{t.icon || '🏷️'}</span>
                  <span className="truncate">{t.name}</span>
                </div>
                {isApplied && (
                  <Badge variant="info" size="sm" className="shrink-0">
                    {keepOpenOnSelect ? '已选' : '已添加'}
                  </Badge>
                )}
              </button>
            )
          })}
        </div>

        {canCreate && (() => {
          cursorIndex += 1
          const idx = cursorIndex
          const isHighlighted = idx === activeIndex
          const itemKey = `create:${rawCreateName}`
          return (
            <button
              ref={(el) => {
                itemRefs.current[itemKey] = el
              }}
              type="button"
              onMouseEnter={() => setActiveIndex(idx)}
              onClick={() => activateItem({ kind: 'create', key: itemKey, name: rawCreateName })}
              className={`w-full flex items-center gap-2 px-2.5 py-2 rounded text-xs text-primary transition-colors font-medium text-left ${
                isHighlighted ? 'bg-primary/15 ring-1 ring-primary/40' : 'hover:bg-primary/10'
              }`}
              data-highlighted={isHighlighted ? 'true' : 'false'}
              data-testid="create-tag-option"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">新建标签 "#{rawCreateName}"</span>
            </button>
          )
        })()}

        {filteredTags.length === 0 && filteredPresets.length === 0 && !canCreate && (
          <div className="py-6 text-center text-xs text-muted-foreground">
            {cleanQuery ? '未找到匹配标签' : '输入名称以搜索或新建标签'}
          </div>
        )}
      </div>

      <div className="pt-1 border-t border-border/60 flex items-center justify-between text-[10px] text-muted-foreground px-0.5">
        <span>↑↓ 选择 · Enter 确认</span>
        <span>Esc 关闭</span>
      </div>
    </div>,
    document.body
  )
}
