import React, { useState, useEffect } from 'react'
import { GitMerge } from 'lucide-react'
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
  Select,
} from '@/components/ui'
import type { Tag } from '../../types/domain'

export interface MergeTagModalProps {
  isOpen: boolean
  sourceTag: Tag | null
  tags: Tag[]
  onConfirm: (targetTagId: string) => void
  onClose: () => void
}

export const MergeTagModal: React.FC<MergeTagModalProps> = ({
  isOpen,
  sourceTag,
  tags,
  onConfirm,
  onClose,
}) => {
  const [mergeTargetTagId, setMergeTargetTagId] = useState<string>('')

  const candidateTargets = sourceTag ? tags.filter((t) => t.id !== sourceTag.id) : []

  useEffect(() => {
    if (candidateTargets.length > 0) {
      setMergeTargetTagId(candidateTargets[0].id)
    } else {
      setMergeTargetTagId('')
    }
  }, [isOpen, sourceTag?.id])

  if (!isOpen || !sourceTag) return null

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="p-6" data-testid="merge-tag-modal">
        <DialogHeader className="pb-3 border-b border-border">
          <DialogTitle className="flex items-center gap-2 font-bold">
            <GitMerge className="w-4 h-4 text-blue-500" />
            <span>合并标签: #{sourceTag.name}</span>
          </DialogTitle>
          <DialogDescription>
            将 <strong className="text-foreground">#{sourceTag.name}</strong> 完全合并进目标标签。
          </DialogDescription>
        </DialogHeader>

        <Card variant="muted" className="p-3 space-y-1.5 text-[11px] text-muted-foreground">
          <div className="font-semibold text-foreground">合并后系统将自动：</div>
          <div>• 批量将所有打标此标签的段落迁移至目标标签（自动去重）；</div>
          <div>• 继承与合并所有属性定义与段落属性值；</div>
          <div>• 重定向关系网络连线并清理自身；</div>
          <div>
            • 将 <span className="font-mono text-primary font-semibold">"{sourceTag.name}"</span> 存入目标标签的别名列表中。
          </div>
        </Card>

        <div className="space-y-1.5">
          <Label variant="section">选择合并的目标标签：</Label>
          <Select
            selectSize="sm"
            value={mergeTargetTagId}
            onChange={(e) => setMergeTargetTagId(e.target.value)}
            className="cursor-pointer"
            data-testid="merge-target-select"
          >
            {candidateTargets.map((t) => (
              <option key={t.id} value={t.id}>
                {t.icon || '🏷️'} {t.name} ({t.id})
              </option>
            ))}
          </Select>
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
  )
}

