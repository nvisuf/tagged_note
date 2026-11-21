import React, { useState } from 'react'
import { Tag as TagIcon, Plus, Trash2, X, Search } from 'lucide-react'
import { Button } from '../../components/ui/button'
import type { Tag, TagPreset } from '../../types/domain'

export interface TagSidebarListProps {
  tags: Tag[]
  allPresets: TagPreset[]
  selectedTagId: string | null
  searchQuery: string
  onSearchQueryChange: (query: string) => void
  onSelectTag: (tagId: string) => void
  onCreateTag: (name: string, icon: string) => void
  onDeleteTag: (tagId: string) => void
}

export const TagSidebarList: React.FC<TagSidebarListProps> = ({
  tags,
  allPresets,
  selectedTagId,
  searchQuery,
  onSearchQueryChange,
  onSelectTag,
  onCreateTag,
  onDeleteTag,
}) => {
  const [newTagName, setNewTagName] = useState('')
  const [newTagIcon, setNewTagIcon] = useState('🏷️')

  const q = searchQuery.toLowerCase().trim().replace(/^#/, '')

  const filteredTags = tags.filter((t) => {
    if (!q) return true
    if (t.name.toLowerCase().includes(q) || t.id.toLowerCase().includes(q)) {
      return true
    }
    const tagPresets = allPresets.filter((p) => p.tag_id === t.id)
    return tagPresets.some((p) => {
      if (p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q)) {
        return true
      }
      return Object.values(p.preset_values).some((v) =>
        String(v).toLowerCase().includes(q)
      )
    })
  })

  const handleCreate = () => {
    if (!newTagName.trim()) return
    onCreateTag(newTagName.trim(), newTagIcon)
    setNewTagName('')
  }

  return (
    <div className="w-72 bg-card border border-border rounded-xl p-4 flex flex-col shrink-0">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2 font-semibold text-sm">
          <TagIcon className="w-4 h-4 text-blue-500" />
          <span>标签库 ({tags.length})</span>
        </div>
        {searchQuery && (
          <span className="text-[10px] text-muted-foreground bg-muted px-1.5 py-0.5 rounded">
            匹配 {filteredTags.length} 项
          </span>
        )}
      </div>

      {/* Search tag input */}
      <div className="relative mb-3">
        <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => onSearchQueryChange(e.target.value)}
          placeholder="搜索标签或快捷预设 (如: 3v, 维吉尔)..."
          className="w-full h-8 pl-8 pr-7 bg-muted/50 border border-input rounded text-xs text-foreground placeholder:text-muted-foreground/70 focus:outline-none focus:ring-1 focus:ring-primary"
          data-testid="tag-search-input"
        />
        {searchQuery && (
          <button
            onClick={() => onSearchQueryChange('')}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground p-0.5"
            title="清除搜索"
            data-testid="clear-tag-search-btn"
          >
            <X className="w-3 h-3" />
          </button>
        )}
      </div>

      {/* Create tag row */}
      <div className="flex items-center gap-1.5 mb-3">
        <input
          type="text"
          value={newTagIcon}
          onChange={(e) => setNewTagIcon(e.target.value)}
          className="w-9 h-8 text-center bg-muted/60 border border-input rounded text-sm focus:outline-none"
          title="图标表情"
        />
        <input
          type="text"
          value={newTagName}
          onChange={(e) => setNewTagName(e.target.value)}
          placeholder="新标签名称..."
          className="flex-1 h-8 px-2.5 bg-muted/60 border border-input rounded text-xs focus:outline-none focus:ring-1 focus:ring-primary"
        />
        <Button size="sm" onClick={handleCreate} className="h-8 px-2.5 text-xs">
          <Plus className="w-3.5 h-3.5" />
          <span className="sr-only">新建标签</span>
        </Button>
      </div>

      {/* List of tags */}
      <div className="flex-1 overflow-y-auto space-y-1">
        {filteredTags.length === 0 ? (
          <div className="py-8 text-center text-xs text-muted-foreground">
            {searchQuery ? `未找到匹配 "${searchQuery}" 的标签或预设` : '暂无标签'}
          </div>
        ) : (
          filteredTags.map((t) => {
            const isSelected = t.id === selectedTagId
            const matchingPresetsForTag = allPresets.filter((p) => {
              if (p.tag_id !== t.id) return false
              if (!q) return false
              if (p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q)) return true
              return Object.values(p.preset_values).some((v) =>
                String(v).toLowerCase().includes(q)
              )
            })

            return (
              <div
                key={t.id}
                onClick={() => onSelectTag(t.id)}
                className={`group flex items-center justify-between px-3 py-2 rounded-lg text-xs cursor-pointer transition-colors ${
                  isSelected
                    ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
                    : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                }`}
                data-testid={`tag-item-${t.id}`}
              >
                <div className="flex flex-col min-w-0 pr-1 truncate">
                  <div className="flex items-center gap-2 truncate">
                    <span>{t.icon || '🏷️'}</span>
                    <span className="truncate">{t.name}</span>
                  </div>

                  {/* Matching presets preview if search query matches preset */}
                  {searchQuery && matchingPresetsForTag.length > 0 && (
                    <div className="flex items-center gap-1 mt-1 flex-wrap">
                      {matchingPresetsForTag.map((p) => (
                        <span
                          key={p.id}
                          className={`inline-flex items-center gap-0.5 text-[10px] px-1 py-0.5 rounded font-mono font-medium ${
                            isSelected
                              ? 'bg-primary-foreground/25 text-primary-foreground'
                              : 'bg-amber-500/15 text-amber-500 border border-amber-500/30'
                          }`}
                          data-testid={`matched-preset-${t.id}-${p.name}`}
                        >
                          <span>{p.icon || '⚡'}</span>
                          <span>#{p.name}</span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    onDeleteTag(t.id)
                  }}
                  className={`opacity-0 group-hover:opacity-100 p-1 rounded transition-opacity shrink-0 ${
                    isSelected ? 'hover:text-destructive-foreground' : 'hover:text-destructive'
                  }`}
                  title="删除标签"
                  data-testid={`delete-tag-${t.id}`}
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}

