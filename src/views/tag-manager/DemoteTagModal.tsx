import React, { useState, useEffect } from 'react'
import { ArrowDownToDot, X } from 'lucide-react'
import { Button } from '../../components/ui/button'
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
    <div className="fixed inset-0 z-50 bg-background/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div
        className="bg-card text-card-foreground border border-border rounded-xl shadow-2xl max-w-md w-full p-6 space-y-4 animate-in fade-in zoom-in-95 duration-150"
        data-testid="demote-tag-modal"
      >
        <div className="flex items-center justify-between pb-3 border-b border-border">
          <div className="flex items-center gap-2 font-bold text-sm text-foreground">
            <ArrowDownToDot className="w-4 h-4 text-amber-500" />
            <span>降级收编为预设: #{sourceTag.name}</span>
          </div>
          <button
            onClick={onClose}
            className="text-muted-foreground hover:text-foreground p-1 rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="text-xs text-muted-foreground space-y-2">
          <p>
            将原本独立的 <strong className="text-foreground">#{sourceTag.name}</strong> 降级收编为母标签旗下的快捷预设。
          </p>
          <div className="p-3 bg-muted/50 rounded-lg space-y-1.5 text-[11px] border border-border/50">
            <div className="font-semibold text-foreground">降级收编后系统将自动：</div>
            <div>• 在母标签下新建对应预设；</div>
            <div>• 批量检索所有打标此标签的段落，将其标签替换为母标签；</div>
            <div>• 彻底销毁原独立标签，消除冗余孤立实体。</div>
          </div>
        </div>

        <div className="space-y-3">
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-foreground">选择归属的母标签：</label>
            <select
              value={demoteParentTagId}
              onChange={(e) => setDemoteParentTagId(e.target.value)}
              className="w-full h-8 px-2.5 bg-background border border-border rounded text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary cursor-pointer"
              data-testid="demote-parent-select"
            >
              {candidateParents.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.icon || '🏷️'} {t.name} ({t.id})
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-foreground">新快捷预设名称：</label>
            <input
              type="text"
              value={demotePresetName}
              onChange={(e) => setDemotePresetName(e.target.value)}
              placeholder="输入预设名称..."
              className="w-full h-8 px-2.5 bg-background border border-border rounded text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              data-testid="demote-preset-name-input"
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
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
        </div>
      </div>
    </div>
  )
}

