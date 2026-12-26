import React, { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, GitMerge, Search } from 'lucide-react'
import {
  Button,
  Card,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
} from '@/components/ui'
import { TagAutocompleteModal } from '../../components/tags/TagAutocompleteModal'
import type { Tag } from '../../types/domain'

export interface MergeTagModalProps {
  isOpen: boolean
  sourceTag?: Tag | null
  sourceTags?: Tag[]
  tags: Tag[]
  onConfirm: (targetTagId: string) => void
  onClose: () => void
}

export const MergeTagModal: React.FC<MergeTagModalProps> = ({
  isOpen,
  sourceTag,
  sourceTags,
  tags,
  onConfirm,
  onClose,
}) => {
  const [mergeTargetTagId, setMergeTargetTagId] = useState<string>('')
  const [pickerAnchor, setPickerAnchor] = useState<{ x: number; y: number } | null>(null)

  const resolvedSources =
    sourceTags && sourceTags.length > 0 ? sourceTags : sourceTag ? [sourceTag] : []
  const sourceIdKey = resolvedSources.map((t) => t.id).join(',')
  const isBatch = resolvedSources.length > 1
  const selectedTarget = mergeTargetTagId ? tags.find((t) => t.id === mergeTargetTagId) ?? null : null

  useEffect(() => {
    setMergeTargetTagId('')
    setPickerAnchor(null)
  }, [isOpen, sourceIdKey])

  if (!isOpen || resolvedSources.length === 0) return null

  const primarySource = resolvedSources[0]

  return (
    <>
      {isOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            aria-hidden="true"
            className="fixed inset-0 z-40 bg-background/80 backdrop-blur-sm animate-in fade-in duration-100"
            onClick={() => {
              if (!document.querySelector('[data-tag-popover-portal="true"]')) {
                onClose()
              }
            }}
          />,
          document.body
        )}
      <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()} modal={false}>
        <DialogContent className="p-6" data-testid="merge-tag-modal">
          <DialogHeader className="pb-3 border-b border-border">
            <DialogTitle className="flex items-center gap-2 font-bold">
              <GitMerge className="w-4 h-4 text-blue-500" />
              <span>
                {isBatch
                  ? `批量合并 ${resolvedSources.length} 个标签`
                  : `合并标签: #${primarySource.name}`}
              </span>
            </DialogTitle>
            <DialogDescription>
              {isBatch ? (
                <span>将以下选中的标签完全合并进目标标签。</span>
              ) : (
                <>
                  将 <strong className="text-foreground">#{primarySource.name}</strong> 完全合并进目标标签。
                </>
              )}
            </DialogDescription>
          </DialogHeader>

          {isBatch && (
            <div className="flex flex-wrap gap-1.5" data-testid="merge-source-list">
              {resolvedSources.map((st) => (
                <span
                  key={st.id}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-secondary border border-border text-[11px] text-foreground"
                >
                  <span>{st.icon || '🏷️'}</span>
                  <span>{st.name}</span>
                </span>
              ))}
            </div>
          )}

          <Card variant="muted" className="p-3 space-y-1.5 text-[11px] text-muted-foreground">
            <div className="font-semibold text-foreground">合并后系统将自动：</div>
            <div>• 批量将所有打标此标签的段落迁移至目标标签（自动去重）；</div>
            <div>• 继承与合并所有属性定义与段落属性值；</div>
            <div>• 重定向关系网络连线并清理自身；</div>
            <div>
              • 将{' '}
              <span className="font-mono text-primary font-semibold">
                {isBatch ? '各源标签名称及别名' : `"${primarySource.name}"`}
              </span>{' '}
              存入目标标签的别名列表中。
            </div>
          </Card>

          <div className="space-y-1.5">
            <Label variant="section">选择合并的目标标签：</Label>
            <button
              type="button"
              data-testid="merge-target-trigger"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect()
                setPickerAnchor((prev) =>
                  prev ? null : { x: rect.left, y: rect.bottom + 6 }
                )
              }}
              className="w-full h-9 px-3 rounded-md border border-input bg-background text-xs flex items-center justify-between gap-2 hover:border-primary transition-colors cursor-pointer text-left"
            >
              {selectedTarget ? (
                <span className="flex items-center gap-2 min-w-0">
                  <span className="shrink-0">{selectedTarget.icon || '🏷️'}</span>
                  <span className="truncate font-medium text-foreground">{selectedTarget.name}</span>
                  <span className="font-mono text-[11px] text-muted-foreground truncate">
                    {selectedTarget.id}
                  </span>
                </span>
              ) : (
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  <Search className="w-3.5 h-3.5 shrink-0" />
                  <span>点击搜索并选择目标标签...</span>
                </span>
              )}
              <ChevronDown className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
            </button>
          </div>

          <DialogFooter className="pt-2 border-t border-border">
            <Button
              variant="outline"
              size="sm"
              onClick={onClose}
              className="text-xs"
            >
              取消
            </Button>
            <Button
              size="sm"
              onClick={() => onConfirm(mergeTargetTagId)}
              disabled={!mergeTargetTagId}
              className="text-xs bg-blue-600 hover:bg-blue-700 text-white"
              data-testid="confirm-merge-tag-btn"
            >
              确认合并
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {pickerAnchor && (
        <TagAutocompleteModal
          existingTags={tags}
          currentTagIds={[]}
          excludeTagIds={resolvedSources.map((t) => t.id)}
          anchorPosition={pickerAnchor}
          allowCreate={false}
          title="选择合并的目标标签"
          onSelectTag={(t) => {
            setMergeTargetTagId(t.id)
            setPickerAnchor(null)
          }}
          onClose={() => setPickerAnchor(null)}
        />
      )}
    </>
  )
}

