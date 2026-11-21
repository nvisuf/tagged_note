import React, { useState, useEffect } from 'react'
import { GitMerge, X } from 'lucide-react'
import { Button } from '../../components/ui/button'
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
    <div className="fixed inset-0 z-50 bg-background/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div
        className="bg-card text-card-foreground border border-border rounded-xl shadow-2xl max-w-md w-full p-6 space-y-4 animate-in fade-in zoom-in-95 duration-150"
        data-testid="merge-tag-modal"
      >
        <div className="flex items-center justify-between pb-3 border-b border-border">
          <div className="flex items-center gap-2 font-bold text-sm text-foreground">
            <GitMerge className="w-4 h-4 text-blue-500" />
            <span>合并标签: #{sourceTag.name}</span>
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
            将 <strong className="text-foreground">#{sourceTag.name}</strong> 完全合并进目标标签。
          </p>
          <div className="p-3 bg-muted/50 rounded-lg space-y-1.5 text-[11px] border border-border/50">
            <div className="font-semibold text-foreground">合并后系统将自动：</div>
            <div>• 批量将所有打标此标签的段落迁移至目标标签（自动去重）；</div>
            <div>• 继承与合并所有属性定义与段落属性值；</div>
            <div>• 重定向关系网络连线并清理自身；</div>
            <div>
              • 将 <span className="font-mono text-primary font-semibold">"{sourceTag.name}"</span> 存入目标标签的别名列表中。
            </div>
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-semibold text-foreground">选择合并的目标标签：</label>
          <select
            value={mergeTargetTagId}
            onChange={(e) => setMergeTargetTagId(e.target.value)}
            className="w-full h-8 px-2.5 bg-background border border-border rounded text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary cursor-pointer"
            data-testid="merge-target-select"
          >
            {candidateTargets.map((t) => (
              <option key={t.id} value={t.id}>
                {t.icon || '🏷️'} {t.name} ({t.id})
              </option>
            ))}
          </select>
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
            onClick={() => onConfirm(mergeTargetTagId)}
            disabled={!mergeTargetTagId}
            className="text-xs bg-blue-600 hover:bg-blue-700 text-white"
            data-testid="confirm-merge-tag-btn"
          >
            确认合并
          </Button>
        </div>
      </div>
    </div>
  )
}

