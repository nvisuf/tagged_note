import React, { useState, useEffect } from 'react'
import { Layers, GitMerge, ArrowDownToDot, Trash2, Plus, X, Search } from 'lucide-react'
import { Badge, Button, Input } from '@/components/ui'
import type { Tag } from '../../types/domain'
import { matchesTagQuery } from '../../utils/tag-search'
import type { TagRepository } from '../../db/repositories/tag-repo'
import type { MaybeAsyncRepo } from '../../db/rpc-client'

export interface TagDetailHeaderProps {
  selectedTag: Tag
  tags: Tag[]
  tagRepo: MaybeAsyncRepo<TagRepository>
  parentTags: Tag[]
  childTags: Tag[]
  onSelectTag: (tagId: string) => void
  onSelectTagForQuery?: (tagId: string) => void
  onDeleteTag: (tagId: string) => void
  onAddParentTag: (parentId: string) => void
  onRemoveParentTag: (parentId: string) => void
  onOpenMergeModal: () => void
  onOpenDemoteModal: () => void
}

export const TagDetailHeader: React.FC<TagDetailHeaderProps> = ({
  selectedTag,
  tags: _tags,
  tagRepo,
  parentTags,
  childTags,
  onSelectTag,
  onSelectTagForQuery,
  onDeleteTag,
  onAddParentTag,
  onRemoveParentTag,
  onOpenMergeModal,
  onOpenDemoteModal,
}) => {
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false)
  const [isAddingParent, setIsAddingParent] = useState(false)
  const [parentSearchText, setParentSearchText] = useState('')
  const [rawCandidateParents, setRawCandidateParents] = useState<Tag[]>([])

  useEffect(() => {
    setIsConfirmingDelete(false)
    setIsAddingParent(false)
    setParentSearchText('')
  }, [selectedTag.id])

  useEffect(() => {
    let cancelled = false
    Promise.resolve(tagRepo.getCandidateParentTags(selectedTag.id))
      .then((list) => {
        if (!cancelled) setRawCandidateParents(list)
      })
      .catch((err) => console.error('Failed to load candidate parent tags:', err))
    return () => {
      cancelled = true
    }
  }, [tagRepo, selectedTag.id, parentTags, childTags])

  const candidateParents = rawCandidateParents.filter((t) =>
    matchesTagQuery(t, parentSearchText)
  )

  const handleSelectCandidate = (parentId: string) => {
    onAddParentTag(parentId)
    setIsAddingParent(false)
    setParentSearchText('')
  }

  return (
    <div className="border-b border-border pb-4 space-y-3">
      {/* Row 1: Basic info + actions */}
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <span className="text-3xl shrink-0">{selectedTag.icon || '🏷️'}</span>
          <div className="min-w-0">
            <div className="flex items-baseline gap-2.5 flex-wrap">
              <h2 className="text-xl font-bold text-foreground truncate">{selectedTag.name}</h2>
              <span className="text-xs text-muted-foreground font-mono">UID: {selectedTag.id}</span>
            </div>

            {/* 别名展示 (Aliases) */}
            {selectedTag.aliases && selectedTag.aliases.length > 0 && (
              <div
                className="flex items-center gap-1.5 mt-1 text-[11px] text-muted-foreground flex-wrap"
                data-testid="tag-aliases-container"
              >
                <span className="font-medium shrink-0">别名:</span>
                {selectedTag.aliases.map((alias) => (
                  <Badge
                    key={alias}
                    variant="outline"
                    size="sm"
                    data-testid={`tag-alias-chip-${alias}`}
                    className="bg-muted/80 font-normal shrink-0"
                  >
                    {alias}
                  </Badge>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onSelectTagForQuery && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => onSelectTagForQuery(selectedTag.id)}
              className="gap-1.5 text-xs"
            >
              <Layers className="w-3.5 h-3.5" />
              查看Blocks
            </Button>
          )}

          {/* Dynamic Evolution: Merge Tag */}
          <Button
            variant="outline"
            size="sm"
            onClick={onOpenMergeModal}
            className="gap-1.5 text-xs text-blue-600 dark:text-blue-400 hover:text-blue-700"
            data-testid="open-merge-tag-modal-btn"
            title="将此标签完全合并入另一个标签"
          >
            <GitMerge className="w-3.5 h-3.5" />
            <span>合并</span>
          </Button>

          {/* Dynamic Evolution: Demote Tag to Preset */}
          <Button
            variant="outline"
            size="sm"
            onClick={onOpenDemoteModal}
            className="gap-1.5 text-xs text-amber-600 dark:text-amber-400 hover:text-amber-700"
            data-testid="open-demote-tag-modal-btn"
            title="将此标签降级为某个母标签旗下的快捷预设"
          >
            <ArrowDownToDot className="w-3.5 h-3.5" />
            <span>降级预设</span>
          </Button>

          {isConfirmingDelete ? (
            <div className="flex items-center gap-1.5 bg-destructive/10 border border-destructive/30 px-2 py-1 rounded-md animate-in fade-in duration-150">
              <span className="text-xs text-destructive font-medium">确认删除?</span>
              <Button
                variant="destructive"
                size="sm"
                onClick={() => onDeleteTag(selectedTag.id)}
                className="h-7 px-2 text-xs"
                data-testid="confirm-delete-tag-btn"
              >
                确定
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setIsConfirmingDelete(false)}
                className="h-7 px-2 text-xs"
              >
                取消
              </Button>
            </div>
          ) : (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsConfirmingDelete(true)}
              className="gap-1.5 text-xs text-destructive hover:text-destructive hover:bg-destructive/10 border-destructive/30"
              data-testid="delete-tag-btn"
            >
              <Trash2 className="w-3.5 h-3.5" />

            </Button>
          )}
        </div>
      </div>

      {/* Row 2: 所属标签 (Parent Tags) - Full width horizontal row */}
      <div
        className="flex items-center flex-wrap gap-2 text-xs pt-2 border-t border-border/40 w-full"
        data-testid="parent-tags-container"
      >
        <span className="text-muted-foreground font-medium shrink-0 text-xs">所属标签:</span>
        {parentTags.length === 0 && !isAddingParent && (
          <span className="text-muted-foreground/60 italic mr-1 text-xs">无</span>
        )}

        {parentTags.map((pTag) => (
          <span
            key={pTag.id}
            data-testid={`parent-tag-pill-${pTag.id}`}
            onClick={() => onSelectTag(pTag.id)}
            className="group/pill inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium border cursor-pointer transition-all hover:scale-[1.02] shrink-0"
            style={{
              backgroundColor: pTag.color ? `${pTag.color}15` : 'rgba(59, 130, 246, 0.1)',
              borderColor: pTag.color ? `${pTag.color}30` : 'rgba(59, 130, 246, 0.3)',
              color: pTag.color || '#3b82f6',
            }}
            title={`点击查看父级标签：${pTag.name}`}
          >
            <span>{pTag.icon || '🏷️'}</span>
            <span className="font-semibold">{pTag.name}</span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onRemoveParentTag(pTag.id)
              }}
              data-testid={`remove-parent-tag-${pTag.id}`}
              className="opacity-0 group-hover/pill:opacity-100 hover:text-destructive p-0.5 -mr-1 rounded transition-opacity"
              title="解除父级归属"
            >
              <X className="w-3 h-3" />
            </button>
          </span>
        ))}

        {/* [+ 添加标签] */}
        <div className="relative inline-block shrink-0">
          <button
            type="button"
            onClick={() => {
              setIsAddingParent(!isAddingParent)
              setParentSearchText('')
            }}
            data-testid="add-parent-tag-btn"
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium text-primary hover:bg-primary/10 border border-primary/20 hover:border-primary/40 transition-colors cursor-pointer"
            title="为当前标签添加父级分类标签"
          >
            <Plus className="w-3 h-3" />
            <span>添加标签</span>
          </button>

          {isAddingParent && (
            <div
              className="absolute left-0 top-full mt-1.5 z-50 w-56 bg-popover text-popover-foreground rounded-lg shadow-xl border border-border p-2 space-y-1.5 animate-in fade-in zoom-in-95 duration-100"
              data-testid="parent-tag-popover"
            >
              <div className="flex items-center justify-between pb-1 border-b border-border text-[10px] text-muted-foreground font-semibold uppercase tracking-wider">
                <span>选择所属父标签</span>
                <button
                  type="button"
                  onClick={() => setIsAddingParent(false)}
                  className="hover:text-foreground"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>

              <div className="relative">
                <Input
                  type="text"
                  autoFocus
                  inputSize="xs"
                  value={parentSearchText}
                  onChange={(e) => setParentSearchText(e.target.value)}
                  placeholder="搜索父标签..."
                  data-testid="parent-tag-search-input"
                  className="pl-6"
                />
                <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-1.5 top-1.5" />
              </div>

              <div className="max-h-40 overflow-y-auto space-y-0.5 pt-0.5">
                {candidateParents.length === 0 ? (
                  <div className="text-[11px] text-muted-foreground py-2 text-center">
                    {parentSearchText ? '未找到匹配标签' : '无可选父标签（已全部添加或会导致闭环）'}
                  </div>
                ) : (
                  candidateParents.map((cand) => (
                    <button
                      key={cand.id}
                      type="button"
                      onClick={() => handleSelectCandidate(cand.id)}
                      data-testid={`candidate-parent-${cand.id}`}
                      className="w-full flex items-center justify-between px-2 py-1 rounded hover:bg-accent text-left text-xs transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-1.5 truncate">
                        <span>{cand.icon || '🏷️'}</span>
                        <span className="font-medium truncate">{cand.name}</span>
                      </div>
                      <span className="text-[10px] text-muted-foreground font-mono shrink-0">
                        {cand.id}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Row 3: 下级标签 (Child Tags) - Full width horizontal row */}
      {childTags.length > 0 && (
        <div className="flex items-center flex-wrap gap-2 text-xs w-full" data-testid="child-tags-container">
          <span className="text-muted-foreground font-medium shrink-0 text-xs">下级标签:</span>
          {childTags.map((cTag) => (
            <span
              key={cTag.id}
              onClick={() => onSelectTag(cTag.id)}
              data-testid={`child-tag-pill-${cTag.id}`}
              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-normal bg-muted/60 hover:bg-muted text-foreground border border-border cursor-pointer transition-colors shrink-0"
              title={`点击查看下级标签：${cTag.name}`}
            >
              <span>{cTag.icon || '🏷️'}</span>
              <span>{cTag.name}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

