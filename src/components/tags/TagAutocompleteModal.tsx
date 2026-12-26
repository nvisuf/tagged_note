import React, { useState, useRef, useEffect, useLayoutEffect, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { Plus, Tag as TagIcon, X, Zap } from 'lucide-react'
import type { Tag, TagPreset } from '../../types/domain'
import { Badge, Input } from '@/components/ui'
import {
  getMatchedAlias,
  matchesPresetQuery,
  matchesTagQuery,
  normalizeTagSearchQuery,
} from '../../utils/tag-search'

export interface TagAutocompleteModalProps {
  existingTags: Tag[]
  presets?: TagPreset[]
  currentTagIds: string[]
  excludeTagIds?: string[]
  anchorPosition?: { x: number; y: number } | null
  allowCreate?: boolean
  keepOpenOnSelect?: boolean
  showAllOption?: boolean
  allOptionLabel?: string
  isAllSelected?: boolean
  initialQuery?: string
  title?: string
  placeholder?: string
  presetValueFormatter?: (propId: string, val: unknown) => string
  onSelectAll?: () => void
  onSelectTag: (tag: Tag) => void
  onSelectPreset?: (preset: TagPreset) => void
  onCreateTag?: (name: string) => void
  onClose: () => void
}

const MENU_WIDTH = 300
const ESTIMATED_HEIGHT = 340

type NavigableItem =
  | { kind: 'all'; key: string }
  | { kind: 'preset'; key: string; preset: TagPreset }
  | { kind: 'tag'; key: string; tag: Tag }
  | { kind: 'create'; key: string; name: string }

export const TagAutocompleteModal: React.FC<TagAutocompleteModalProps> = ({
  existingTags,
  presets = [],
  currentTagIds,
  excludeTagIds,
  anchorPosition,
  allowCreate = true,
  keepOpenOnSelect = false,
  showAllOption = false,
  allOptionLabel = '全部标签 (跨标签查询)',
  isAllSelected = false,
  initialQuery = '',
  title = '选择或新建标签 / 快捷标签',
  placeholder = '搜索标签或快捷别名 (如 3v, 维吉尔)...',
  presetValueFormatter,
  onSelectAll,
  onSelectTag,
  onSelectPreset,
  onCreateTag,
  onClose,
}) => {
  const [query, setQuery] = useState(initialQuery)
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
        e.stopPropagation()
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

  const excludeSet = useMemo(() => new Set(excludeTagIds ?? []), [excludeTagIds])
  const cleanQuery = normalizeTagSearchQuery(query)
  const rawCreateName = query.trim().replace(/^#/, '').trim()

  const filteredTags = useMemo(
    () =>
      existingTags.filter((t) => {
        if (excludeSet.has(t.id)) return false
        return matchesTagQuery(t, cleanQuery)
      }),
    [existingTags, excludeSet, cleanQuery]
  )

  const filteredPresets = useMemo(
    () =>
      presets.filter((p) => {
        if (excludeSet.has(p.tag_id)) return false
        const hostTag = existingTags.find((t) => t.id === p.tag_id)
        return matchesPresetQuery(p, cleanQuery, hostTag)
      }),
    [presets, existingTags, excludeSet, cleanQuery]
  )

  const isExactMatch = useMemo(
    () => existingTags.some((t) => t.name.toLowerCase() === cleanQuery),
    [existingTags, cleanQuery]
  )

  const canCreate = Boolean(allowCreate && onCreateTag && rawCreateName && !isExactMatch)
  const hasAllOption = Boolean(showAllOption && onSelectAll)

  const navigableItems = useMemo<NavigableItem[]>(() => {
    const items: NavigableItem[] = []
    if (hasAllOption) {
      items.push({ kind: 'all', key: 'all' })
    }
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
  }, [hasAllOption, onSelectPreset, filteredPresets, filteredTags, canCreate, rawCreateName])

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
    if (item.kind === 'all') {
      onSelectAll?.()
    } else if (item.kind === 'preset') {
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
      data-testid="tag-autocomplete-modal"
      style={{ left: `${coords.left}px`, top: `${coords.top}px`, width: `${MENU_WIDTH}px` }}
      className="fixed z-[80] pointer-events-auto rounded-lg border border-border bg-popover text-popover-foreground p-3 shadow-xl space-y-2.5"
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between border-b border-border pb-2 px-0.5">
        <div className="flex items-center gap-1.5 text-xs font-semibold truncate">
          <TagIcon className="w-3.5 h-3.5 text-primary shrink-0" />
          <span className="truncate">{title}</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-0.5 rounded text-muted-foreground hover:bg-accent hover:text-foreground transition-colors shrink-0 cursor-pointer"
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
        data-testid="tag-autocomplete-search-input"
      />

      {/* List */}
      <div className="max-h-60 overflow-y-auto space-y-2">
        {hasAllOption && (() => {
          cursorIndex += 1
          const idx = cursorIndex
          const isHighlighted = idx === activeIndex
          return (
            <button
              ref={(el) => {
                itemRefs.current.all = el
              }}
              type="button"
              onMouseEnter={() => setActiveIndex(idx)}
              onClick={() => activateItem({ kind: 'all', key: 'all' })}
              className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded text-xs transition-colors text-left cursor-pointer ${
                isHighlighted
                  ? 'bg-accent text-accent-foreground ring-1 ring-primary/30'
                  : isAllSelected
                  ? 'bg-primary/10 text-primary font-medium'
                  : 'hover:bg-accent'
              }`}
              data-highlighted={isHighlighted ? 'true' : 'false'}
              data-testid="target-option-all"
            >
              <span className="flex items-center gap-2">
                <span>🌐</span>
                <span>{allOptionLabel}</span>
              </span>
            </button>
          )
        })()}

        {/* 1. Shortcuts / Presets */}
        {onSelectPreset && filteredPresets.length > 0 && (
          <div className="space-y-1">
            <div className="px-2 py-0.5 text-[10px] font-semibold text-warning uppercase tracking-wider flex items-center gap-1">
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
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded text-xs transition-colors text-left border cursor-pointer ${
                    isHighlighted
                      ? 'bg-accent text-accent-foreground border-warning/40'
                      : 'border-transparent hover:bg-accent hover:border-warning/30'
                  }`}
                  data-highlighted={isHighlighted ? 'true' : 'false'}
                  data-testid={`select-preset-${p.name}`}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="shrink-0">{p.icon || hostTag?.icon || '⚡'}</span>
                    <span className="font-semibold text-foreground truncate">#{p.name}</span>
                    <span className="text-muted-foreground text-[11px] truncate">
                      ➔ {hostTag?.icon} {hostTag?.name || p.tag_id}
                    </span>
                  </div>
                  <div className="flex items-center gap-1 flex-wrap shrink-0 max-w-[110px] justify-end">
                    {Object.entries(p.preset_values || {}).map(([propId, val]) => (
                      <Badge key={propId} variant="muted" size="sm" className="font-mono truncate max-w-full">
                        {presetValueFormatter
                          ? presetValueFormatter(propId, val)
                          : typeof val === 'object'
                          ? JSON.stringify(val)
                          : String(val)}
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
                className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded text-xs transition-colors text-left cursor-pointer ${
                  isHighlighted
                    ? 'bg-accent text-accent-foreground ring-1 ring-primary/30'
                    : isApplied
                    ? 'bg-primary/10 text-primary font-medium'
                    : 'hover:bg-accent'
                }`}
                data-highlighted={isHighlighted ? 'true' : 'false'}
                data-testid={`select-tag-${t.id}`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="shrink-0">{t.icon || '🏷️'}</span>
                  <span className="truncate">{t.name}</span>
                  {cleanQuery && !t.name.toLowerCase().includes(cleanQuery) && (() => {
                    const matchedAlias = getMatchedAlias(t.aliases, cleanQuery)
                    return matchedAlias ? (
                      <span
                        data-testid={`tag-alias-hint-${t.id}`}
                        className="text-[10px] text-muted-foreground shrink-0"
                      >
                        别名: {matchedAlias}
                      </span>
                    ) : null
                  })()}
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
              className={`w-full flex items-center gap-2 px-2.5 py-2 rounded text-xs text-primary transition-colors font-medium text-left cursor-pointer ${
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
