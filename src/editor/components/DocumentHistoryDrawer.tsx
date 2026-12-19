import React, { useState } from 'react'
import { History, X, Save, RotateCcw, Eye, Trash2, Clock } from 'lucide-react'
import { Badge, Button, Input } from '@/components/ui'
import type { DocumentSnapshotMeta, SnapshotTrigger } from '../../types/domain'

interface DocumentHistoryDrawerProps {
  open: boolean
  onClose: () => void
  snapshots: DocumentSnapshotMeta[]
  loading?: boolean
  onSaveManual: (label?: string) => Promise<void> | void
  onSelectSnapshot: (snapshotId: string) => void
  onQuickRestore: (snapshotId: string) => void
  onDeleteSnapshot?: (snapshotId: string) => Promise<void> | void
}

export function formatSnapshotTrigger(trigger: SnapshotTrigger): {
  label: string
  className: string
} {
  switch (trigger) {
    case 'manual':
      return { label: '手动', className: 'text-blue-600 dark:text-blue-400 border-blue-500/30 bg-blue-500/10' }
    case 'major_change':
      return { label: '大改动前', className: 'text-amber-600 dark:text-amber-400 border-amber-500/30 bg-amber-500/10' }
    case 'before_restore':
      return { label: '恢复前', className: 'text-purple-600 dark:text-purple-400 border-purple-500/30 bg-purple-500/10' }
    default:
      return { label: '自动', className: 'text-emerald-600 dark:text-emerald-400 border-emerald-500/30 bg-emerald-500/10' }
  }
}

export function formatSnapshotTime(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

function formatRelativeTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (diffSec < 60) return '刚刚'
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`
  return `${Math.floor(diffSec / 86400)} 天前`
}

export const DocumentHistoryDrawer: React.FC<DocumentHistoryDrawerProps> = ({
  open,
  onClose,
  snapshots,
  loading = false,
  onSaveManual,
  onSelectSnapshot,
  onQuickRestore,
  onDeleteSnapshot,
}) => {
  const [labelInput, setLabelInput] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  if (!open) return null

  const handleSave = async () => {
    if (isSaving) return
    setIsSaving(true)
    try {
      await onSaveManual(labelInput.trim() || undefined)
      setLabelInput('')
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <aside
      data-testid="document-history-drawer"
      className="fixed right-0 top-0 bottom-0 z-40 w-80 sm:w-96 bg-card border-l border-border shadow-2xl flex flex-col animate-in slide-in-from-right duration-150"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-border">
        <div className="flex items-center gap-2">
          <History className="w-4 h-4 text-primary" />
          <h2 className="text-sm font-semibold text-foreground">文档历史</h2>
          <Badge variant="muted" size="sm" className="font-normal">
            {snapshots.length}
          </Badge>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded hover:bg-accent text-muted-foreground hover:text-foreground transition-colors"
          title="关闭历史面板"
          data-testid="close-history-drawer-btn"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Save manual snapshot */}
      <div className="px-3 py-2.5 border-b border-border bg-muted/30 space-y-2">
        <div className="flex items-center gap-1.5">
          <Input
            value={labelInput}
            onChange={(e) => setLabelInput(e.target.value)}
            placeholder="可选备注，例如：大改前存档"
            className="h-7 text-xs flex-1"
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                void handleSave()
              }
            }}
            data-testid="manual-snapshot-label-input"
          />
          <Button
            size="sm"
            onClick={() => void handleSave()}
            disabled={isSaving}
            className="h-7 px-2.5 text-xs gap-1 shrink-0"
            data-testid="save-manual-snapshot-btn"
          >
            <Save className="w-3 h-3" />
            <span>{isSaving ? '保存中' : '存档'}</span>
          </Button>
        </div>
        <p className="text-[10px] text-muted-foreground leading-relaxed">
          每 5 分钟自动拍快照；批量删除 ≥2 个 box 或字数骤减 ≥30% 前会自动抢拍。手动存档永久保留。
        </p>
      </div>

      {/* Snapshot list */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {loading ? (
          <div className="py-12 text-center text-xs text-muted-foreground flex items-center justify-center gap-2">
            <Clock className="w-3.5 h-3.5 animate-spin" />
            <span>读取历史记录中...</span>
          </div>
        ) : snapshots.length === 0 ? (
          <div className="py-12 text-center space-y-2 text-xs text-muted-foreground">
            <History className="w-8 h-8 mx-auto opacity-30" />
            <p>暂无历史快照</p>
            <p className="text-[11px] opacity-80">点击上方「存档」或继续编辑后会自动生成</p>
          </div>
        ) : (
          snapshots.map((snap) => {
            const badge = formatSnapshotTrigger(snap.trigger)
            return (
              <div
                key={snap.id}
                data-testid={`history-item-${snap.id}`}
                onClick={() => onSelectSnapshot(snap.id)}
                className="group p-2.5 rounded-lg border border-border bg-background hover:border-primary/40 hover:bg-accent/40 cursor-pointer transition-colors space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className={`text-[10px] px-1.5 py-0.5 rounded border font-medium shrink-0 ${badge.className}`}>
                      {badge.label}
                    </span>
                    <span className="text-xs font-medium text-foreground truncate">
                      {snap.label || formatRelativeTime(snap.created_at)}
                    </span>
                  </div>
                  <span className="text-[10px] text-muted-foreground font-mono shrink-0">
                    {formatRelativeTime(snap.created_at)}
                  </span>
                </div>

                <div className="text-[10px] text-muted-foreground font-mono">
                  {formatSnapshotTime(snap.created_at)} · 共 {snap.stats.blockCount} 块
                </div>

                {snap.summary && (
                  <div className="text-[11px] text-foreground/90 leading-snug line-clamp-2">
                    {snap.summary}
                  </div>
                )}

                <div className="flex items-center justify-between pt-0.5">
                  <div className="flex items-center gap-1.5 text-[10px] font-mono">
                    {snap.stats.added > 0 && (
                      <span className="text-emerald-600 dark:text-emerald-400">+{snap.stats.added}</span>
                    )}
                    {snap.stats.deleted > 0 && (
                      <span className="text-rose-600 dark:text-rose-400">-{snap.stats.deleted}</span>
                    )}
                    {snap.stats.modified > 0 && (
                      <span className="text-amber-600 dark:text-amber-400">~{snap.stats.modified}</span>
                    )}
                  </div>

                  <div
                    className="flex items-center gap-1 opacity-80 group-hover:opacity-100"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectSnapshot(snap.id)}
                      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] hover:bg-accent text-muted-foreground hover:text-foreground"
                      title="查看改动对比"
                      data-testid={`view-diff-${snap.id}`}
                    >
                      <Eye className="w-3 h-3" />
                      <span>对比</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onQuickRestore(snap.id)}
                      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] hover:bg-primary/10 text-primary"
                      title="恢复整篇到此版本"
                      data-testid={`quick-restore-${snap.id}`}
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>恢复</span>
                    </button>
                    {snap.trigger === 'manual' && onDeleteSnapshot && (
                      <button
                        type="button"
                        onClick={() => void onDeleteSnapshot(snap.id)}
                        className="p-0.5 rounded hover:bg-destructive/10 text-muted-foreground hover:text-destructive"
                        title="删除此手动存档"
                        data-testid={`delete-snapshot-${snap.id}`}
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )
          })
        )}
      </div>
    </aside>
  )
}
