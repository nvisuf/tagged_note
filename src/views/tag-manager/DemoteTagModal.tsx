import React, { useState, useEffect } from 'react'
import { ArrowDownToDot } from 'lucide-react'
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
  Select,
} from '@/components/ui'
import type { Tag } from '../../types/domain'

export interface DemoteTagModalProps {
  isOpen: boolean
  sourceTag: Tag | null
  tags: Tag[]
  onConfirm: (parentTagId: string, presetName: string) => void
  onClose: () => void
}

export const DemoteTagModal: React.FC<DemoteTagModalProps> = ({
  isOpen,
  sourceTag,
  tags,
  onConfirm,
  onClose,
}) => {
  const [demoteParentTagId, setDemoteParentTagId] = useState<string>('')
  const [demotePresetName, setDemotePresetName] = useState<string>('')

  const candidateParents = sourceTag ? tags.filter((t) => t.id !== sourceTag.id) : []

  useEffect(() => {
    if (candidateParents.length > 0) {
      setDemoteParentTagId(candidateParents[0].id)
    } else {
      setDemoteParentTagId('')
    }
    if (sourceTag) {
      setDemotePresetName(sourceTag.name)
    } else {
      setDemotePresetName('')
    }
  }, [isOpen, sourceTag?.id])

  if (!isOpen || !sourceTag) return null

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="p-6" data-testid="demote-tag-modal">
        <DialogHeader className="pb-3 border-b border-border">
          <DialogTitle className="flex items-center gap-2 font-bold">
            <ArrowDownToDot className="w-4 h-4 text-amber-500" />
            <span>降级收编为预设: #{sourceTag.name}</span>
          </DialogTitle>
          <DialogDescription>
            将原本独立的 <strong className="text-foreground">#{sourceTag.name}</strong> 降级收编为母标签旗下的快捷预设。
          </DialogDescription>
        </DialogHeader>

        <Card variant="muted" className="p-3 space-y-1.5 text-[11px] text-muted-foreground">
          <div className="font-semibold text-foreground">降级收编后系统将自动：</div>
          <div>• 在母标签下新建对应预设；</div>
          <div>• 批量检索所有打标此标签的段落，将其转为归属该快捷预设（保留快捷标签身份）；</div>
          <div>• 彻底销毁原独立标签，消除冗余孤立实体。</div>
        </Card>

        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label variant="section">选择归属的母标签：</Label>
            <Select
              selectSize="sm"
              value={demoteParentTagId}
              onChange={(e) => setDemoteParentTagId(e.target.value)}
              className="cursor-pointer"
              data-testid="demote-parent-select"
            >
              {candidateParents.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.icon || '🏷️'} {t.name} ({t.id})
                </option>
              ))}
            </Select>
          </div>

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
            onClick={() => onConfirm(demoteParentTagId, demotePresetName)}
            disabled={!demoteParentTagId || !demotePresetName.trim()}
            className="text-xs bg-amber-600 hover:bg-amber-700 text-white"
            data-testid="confirm-demote-tag-btn"
          >
            确认收编
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

