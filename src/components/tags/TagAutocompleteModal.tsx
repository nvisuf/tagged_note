import React, { useState, useRef, useEffect } from 'react'
import { Plus, Tag as TagIcon, X, Zap } from 'lucide-react'
import type { Tag, TagPreset } from '../../types/domain'

interface TagAutocompleteModalProps {
  existingTags: Tag[]
  presets?: TagPreset[]
  currentTagIds: string[]
  onSelectTag: (tag: Tag) => void
  onSelectPreset?: (preset: TagPreset) => void
  onCreateTag: (name: string) => void
  onClose: () => void
}

export const TagAutocompleteModal: React.FC<TagAutocompleteModalProps> = ({
  existingTags,
  presets = [],
  currentTagIds,
  onSelectTag,
  onSelectPreset,
  onCreateTag,
  onClose,
}) => {
  const [query, setQuery] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const modalRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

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

  return (
    <div className="fixed inset-0 z-50 bg-background/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-100">
      <div
        ref={modalRef}
        className="w-full max-w-sm bg-popover text-popover-foreground border border-border shadow-2xl rounded-xl p-3 space-y-3"
      >
        <div className="flex items-center justify-between border-b border-border pb-2 px-1">
          <div className="flex items-center gap-1.5 font-semibold text-xs text-foreground">
            <TagIcon className="w-3.5 h-3.5 text-blue-500" />
            <span>选择或新建标签 / 快捷标签</span>
          </div>
          <button onClick={onClose} className="text-muted-foreground hover:text-foreground">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Search input */}
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索标签或快捷别名 (如 3v, 维吉尔)..."
          className="w-full bg-muted/50 border border-input rounded-md px-3 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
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
                        <span
                          key={propId}
                          className="text-[10px] bg-muted/80 px-1.5 py-0.5 rounded text-muted-foreground font-mono"
                        >
                          {typeof val === 'object' ? JSON.stringify(val) : String(val)}
                        </span>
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
                  {isApplied && <span className="text-[10px] text-blue-500">已添加</span>}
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
      </div>
    </div>
  )
}
