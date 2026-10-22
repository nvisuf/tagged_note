import React, { useState, useRef, useEffect } from 'react'
import { Plus, Tag as TagIcon, X } from 'lucide-react'
import type { Tag } from '../../types/domain'

interface TagAutocompleteModalProps {
  existingTags: Tag[]
  currentTagIds: string[]
  onSelectTag: (tag: Tag) => void
  onCreateTag: (name: string) => void
  onClose: () => void
}

export const TagAutocompleteModal: React.FC<TagAutocompleteModalProps> = ({
  existingTags,
  currentTagIds,
  onSelectTag,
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

  const filtered = existingTags.filter(
    (t) =>
      t.name.toLowerCase().includes(query.toLowerCase()) ||
      t.id.toLowerCase().includes(query.toLowerCase())
  )

  const isExactMatch = existingTags.some(
    (t) => t.name.toLowerCase() === query.trim().toLowerCase()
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
            <span>选择或新建标签</span>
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
          placeholder="搜索标签名称..."
          className="w-full bg-muted/50 border border-input rounded-md px-3 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
        />

        {/* Tag List */}
        <div className="max-h-52 overflow-y-auto space-y-1">
          {filtered.map((t) => {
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
              >
                <div className="flex items-center gap-2">
                  <span>{t.icon || '🏷️'}</span>
                  <span>{t.name}</span>
                </div>
                {isApplied && <span className="text-[10px] text-blue-500">已添加</span>}
              </button>
            )
          })}

          {filtered.length === 0 && query.trim() && !isExactMatch && (
            <button
              onClick={() => {
                onCreateTag(query.trim())
                onClose()
              }}
              className="w-full flex items-center gap-2 px-2.5 py-2 rounded text-xs text-primary hover:bg-primary/10 transition-colors font-medium text-left"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>新建标签 "#{query.trim()}"</span>
            </button>
          )}

          {filtered.length === 0 && !query.trim() && (
            <div className="py-6 text-center text-xs text-muted-foreground">
              输入名称以新建标签
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
