import React, { useState, useRef, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { Plus, Tag as TagIcon, X, Zap } from 'lucide-react'
import type { Tag, TagPreset } from '../../types/domain'
import { Badge, Input } from '@/components/ui'

interface TagAutocompleteModalProps {
  existingTags: Tag[]
  presets?: TagPreset[]
  currentTagIds: string[]
  anchorPosition?: { x: number; y: number } | null
  onSelectTag: (tag: Tag) => void
  onSelectPreset?: (preset: TagPreset) => void
  onCreateTag: (name: string) => void
  onClose: () => void
}

const MENU_WIDTH = 288
const ESTIMATED_HEIGHT = 340

export const TagAutocompleteModal: React.FC<TagAutocompleteModalProps> = ({
  existingTags,
  presets = [],
  currentTagIds,
  anchorPosition,
  onSelectTag,
  onSelectPreset,
  onCreateTag,
  onClose,
}) => {
  const [query, setQuery] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)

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

  if (typeof document === 'undefined') return null

  const rawLeft = anchorPosition?.x ?? 16
  const rawTop = anchorPosition?.y ?? 64
  const maxLeft =
    typeof window !== 'undefined'
      ? Math.max(8, window.innerWidth - MENU_WIDTH - 8)
      : rawLeft
  const maxTop =
    typeof window !== 'undefined'
      ? Math.max(8, window.innerHeight - ESTIMATED_HEIGHT - 8)
      : rawTop
  const left = Math.min(Math.max(8, rawLeft), maxLeft)
  const top = Math.min(Math.max(8, rawTop), maxTop)

  const cleanQuery = query.trim().toLowerCase().replace(/^#/, '')

  const filteredTags = existingTags.filter(
    (t) =>
      t.name.toLowerCase().includes(cleanQuery) ||
      t.id.toLowerCase().includes(cleanQuery)
  )

  const filteredPresets = presets.filter((p) => {
    if (!cleanQuery) return true
    if (p.name.toLowerCase().includes(cleanQuery)) return true
    const hostTag = existingTags.find((t) => t.id === p.tag_id)
    if (hostTag && hostTag.name.toLowerCase().includes(cleanQuery)) return true
    return false
  })

  const isExactMatch = existingTags.some(
    (t) => t.name.toLowerCase() === cleanQuery
  )

  return createPortal(
    <div
      ref={panelRef}
      role="dialog"
      aria-label="选择或新建标签"
      data-tag-popover-portal="true"
      style={{ left: `${left}px`, top: `${top}px`, width: `${MENU_WIDTH}px` }}
      className="fixed z-[70] rounded-lg border border-border bg-popover text-popover-foreground p-3 shadow-lg space-y-2.5"
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between border-b border-border pb-2 px-0.5">
        <div className="flex items-center gap-1.5 text-xs font-semibold">
          <TagIcon className="w-3.5 h-3.5 text-blue-500" />
          <span>选择或新建标签 / 快捷标签</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-0.5 rounded text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
          aria-label="关闭标签菜单"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Search input */}
      <Input
        ref={inputRef}
        type="text"
        variant="muted"
        inputSize="sm"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="搜索标签或快捷别名 (如 3v, 维吉尔)..."
      />

      {/* List */}
      <div className="max-h-60 overflow-y-auto space-y-2">
        {/* 1. Shortcuts / Presets */}
        {filteredPresets.length > 0 && (
          <div className="space-y-1">
            <div className="px-2 py-0.5 text-[10px] font-semibold text-amber-500 uppercase tracking-wider flex items-center gap-1">
              <Zap className="w-3 h-3" />
              <span>快捷标签 / 预设组合</span>
            </div>
            {filteredPresets.map((p) => {
              const hostTag = existingTags.find((t) => t.id === p.tag_id)
              return (
                <button
                  key={p.id}
                  onClick={() => {
                    onSelectPreset?.(p)
                    onClose()
                  }}
                  className="w-full flex items-center justify-between px-2.5 py-1.5 rounded text-xs transition-colors text-left hover:bg-accent border border-transparent hover:border-amber-500/30 group"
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
                      <Badge
                        key={propId}
                        variant="muted"
                        size="sm"
                        className="font-mono"
                      >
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
          {filteredPresets.length > 0 && filteredTags.length > 0 && (
            <div className="px-2 py-0.5 text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
              基础标签
            </div>
          )}
          {filteredTags.map((t) => {
            const isApplied = currentTagIds.includes(t.id)
            return (
              <button
                key={t.id}
                onClick={() => {
                  onSelectTag(t)
                  onClose()
                }}
                className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded text-xs transition-colors text-left ${
                  isApplied ? 'bg-blue-500/10 text-blue-500 font-medium' : 'hover:bg-accent'
                }`}
                data-testid={`select-tag-${t.id}`}
              >
                <div className="flex items-center gap-2">
                  <span>{t.icon || '🏷️'}</span>
                  <span>{t.name}</span>
                </div>
                {isApplied && <Badge variant="info" size="sm">已添加</Badge>}
              </button>
            )
          })}
        </div>

        {filteredTags.length === 0 && filteredPresets.length === 0 && cleanQuery && !isExactMatch && (
          <button
            onClick={() => {
              onCreateTag(cleanQuery)
              onClose()
            }}
            className="w-full flex items-center gap-2 px-2.5 py-2 rounded text-xs text-primary hover:bg-primary/10 transition-colors font-medium text-left"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>新建标签 "#{cleanQuery}"</span>
          </button>
        )}

        {filteredTags.length === 0 && filteredPresets.length === 0 && !cleanQuery && (
          <div className="py-6 text-center text-xs text-muted-foreground">
            输入名称以搜索或新建标签
          </div>
        )}
      </div>
    </div>,
    document.body
  )
}
