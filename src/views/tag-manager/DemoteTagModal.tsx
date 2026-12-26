import React, { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { ArrowDownToDot, ChevronDown, Search } from 'lucide-react'
import {
  Button,
  Card,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from '@/components/ui'
import { TagAutocompleteModal } from '../../components/tags/TagAutocompleteModal'
import type { Tag } from '../../types/domain'

export interface DemoteTagModalProps {
  isOpen: boolean
  sourceTag?: Tag | null
  sourceTags?: Tag[]
  tags: Tag[]
  onConfirm: (parentTagId: string, presetName: string) => void
  onClose: () => void
}

export const DemoteTagModal: React.FC<DemoteTagModalProps> = ({
  isOpen,
  sourceTag,
  sourceTags,
  tags,
  onConfirm,
  onClose,
}) => {
  const [demoteParentTagId, setDemoteParentTagId] = useState<string>('')
  const [demotePresetName, setDemotePresetName] = useState<string>('')
  const [pickerAnchor, setPickerAnchor] = useState<{ x: number; y: number } | null>(null)

  const resolvedSources =
    sourceTags && sourceTags.length > 0 ? sourceTags : sourceTag ? [sourceTag] : []
  const sourceIdKey = resolvedSources.map((t) => t.id).join(',')
  const isBatch = resolvedSources.length > 1
  const selectedParent = demoteParentTagId ? tags.find((t) => t.id === demoteParentTagId) ?? null : null

  useEffect(() => {
    setDemoteParentTagId('')
    setPickerAnchor(null)
    if (resolvedSources.length === 1) {
      setDemotePresetName(resolvedSources[0].name)
    } else {
      setDemotePresetName('')
    }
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
        <DialogContent className="p-6" data-testid="demote-tag-modal">
          <DialogHeader className="pb-3 border-b border-border">
            <DialogTitle className="flex items-center gap-2 font-bold">
              <ArrowDownToDot className="w-4 h-4 text-amber-500" />
              <span>
                {isBatch
                  ? `批量降级 ${resolvedSources.length} 个标签为预设`
                  : `降级收编为预设: #${primarySource.name}`}
              </span>
            </DialogTitle>
            <DialogDescription>
              {isBatch ? (
                <span>将选中的 {resolvedSources.length} 个标签分别降级收编为母标签旗下的快捷预设。</span>
              ) : (
                <>
                  将原本独立的 <strong className="text-foreground">#{primarySource.name}</strong> 降级收编为母标签旗下的快捷预设。
                </>
              )}
            </DialogDescription>
          </DialogHeader>

          {isBatch && (
            <div className="flex flex-wrap gap-1.5" data-testid="demote-source-list">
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
            <div className="font-semibold text-foreground">降级收编后系统将自动：</div>
            <div>• 在母标签下新建对应预设；</div>
            <div>• 批量检索所有打标此标签的段落，将其转为归属该快捷预设（保留快捷标签身份）；</div>
            <div>• 彻底销毁原独立标签，消除冗余孤立实体。</div>
          </Card>

          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label variant="section">选择归属的母标签：</Label>
              <button
                type="button"
                data-testid="demote-parent-trigger"
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect()
                  setPickerAnchor((prev) =>
                    prev ? null : { x: rect.left, y: rect.bottom + 6 }
                  )
                }}
                className="w-full h-9 px-3 rounded-md border border-input bg-background text-xs flex items-center justify-between gap-2 hover:border-primary transition-colors cursor-pointer text-left"
              >
                {selectedParent ? (
                  <span className="flex items-center gap-2 min-w-0">
                    <span className="shrink-0">{selectedParent.icon || '🏷️'}</span>
                    <span className="truncate font-medium text-foreground">{selectedParent.name}</span>
                    <span className="font-mono text-[11px] text-muted-foreground truncate">
                      {selectedParent.id}
                    </span>
                  </span>
                ) : (
                  <span className="flex items-center gap-1.5 text-muted-foreground">
                    <Search className="w-3.5 h-3.5 shrink-0" />
                    <span>点击搜索并选择母标签...</span>
                  </span>
                )}
                <ChevronDown className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
              </button>
            </div>

            {isBatch ? (
              <p className="text-[11px] text-muted-foreground">
                批量降级时，每个标签将保留自身名称作为新预设名称。
              </p>
            ) : (
              <div className="space-y-1.5">
                <Label variant="section">新快捷预设名称：</Label>
                <Input
                  type="text"
                  inputSize="sm"
                  value={demotePresetName}
                  onChange={(e) => setDemotePresetName(e.target.value)}
                  placeholder="输入预设名称..."
                  data-testid="demote-preset-name-input"
                />
              </div>
            )}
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
              onClick={() => onConfirm(demoteParentTagId, isBatch ? '' : demotePresetName)}
              disabled={!demoteParentTagId || (!isBatch && !demotePresetName.trim())}
              className="text-xs bg-amber-600 hover:bg-amber-700 text-white"
              data-testid="confirm-demote-tag-btn"
            >
              确认收编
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
          title="选择归属的母标签"
          onSelectTag={(t) => {
            setDemoteParentTagId(t.id)
            setPickerAnchor(null)
          }}
          onClose={() => setPickerAnchor(null)}
        />
      )}
    </>
  )
}

