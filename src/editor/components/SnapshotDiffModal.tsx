import React, { useMemo, useState, useEffect } from 'react'
import { Copy, Check, PlusSquare, RotateCcw, ChevronDown, ChevronRight, Clock, AlertTriangle } from 'lucide-react'
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui'
import type { Block, DocumentSnapshotPayload, DocumentSnapshotRecord } from '../../types/domain'
import {
  buildClipboardPayloadFromSnapshotBlock,
  computeSnapshotDiff,
  type BlockDiffItem,
} from '../../services/snapshot-diff'
import { CLIPBOARD_ATTR } from '../box-clipboard'
import { formatSnapshotTime, formatSnapshotTrigger } from './DocumentHistoryDrawer'

interface SnapshotDiffModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  snapshot: DocumentSnapshotRecord | null
  previousSnapshot: DocumentSnapshotRecord | null
  livePayload: DocumentSnapshotPayload | null
  tagNames: Record<string, string>
  onInsertBlock: (snapshotId: string, blockId: string) => Promise<void> | void
  onRestoreDocument: (snapshotId: string) => Promise<void> | void
  initialConfirmRestore?: boolean
}

function escapeHtmlAttr(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

async function copySnapshotBlockToClipboard(
  snapshot: DocumentSnapshotPayload,
  block: Block
): Promise<void> {
  const payload = buildClipboardPayloadFromSnapshotBlock(snapshot, block.id)
  const plainText = block.content_text || ''
  if (typeof navigator !== 'undefined' && navigator.clipboard) {
    if (payload && typeof ClipboardItem !== 'undefined' && typeof navigator.clipboard.write === 'function') {
      const encoded = escapeHtmlAttr(JSON.stringify(payload))
      const html = `<div ${CLIPBOARD_ATTR}="${encoded}">${escapeHtmlAttr(plainText)}</div>`
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([plainText], { type: 'text/plain' }),
        }),
      ])
      return
    }
    if (typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(plainText)
      return
    }
  }
}

export const SnapshotDiffModal: React.FC<SnapshotDiffModalProps> = ({
  open,
  onOpenChange,
  snapshot,
  previousSnapshot,
  livePayload,
  tagNames,
  onInsertBlock,
  onRestoreDocument,
  initialConfirmRestore = false,
}) => {
  const [viewMode, setViewMode] = useState<'diff' | 'preview'>('diff')
  const [compareBase, setCompareBase] = useState<'previous' | 'current'>('previous')
  const [expandedGroups, setExpandedGroups] = useState<Set<number>>(new Set())
  const [copiedBlockId, setCopiedBlockId] = useState<string | null>(null)
  const [insertedBlockId, setInsertedBlockId] = useState<string | null>(null)
  const [confirmRestoreOpen, setConfirmRestoreOpen] = useState(initialConfirmRestore)
  const [isRestoring, setIsRestoring] = useState(false)

  useEffect(() => {
    setConfirmRestoreOpen(initialConfirmRestore)
  }, [initialConfirmRestore, snapshot?.id])

  useEffect(() => {
    setExpandedGroups(new Set())
    setCopiedBlockId(null)
    setInsertedBlockId(null)
  }, [snapshot?.id, compareBase, viewMode])

  const diffResult = useMemo(() => {
    if (!snapshot) return null
    if (compareBase === 'current' && livePayload) {
      return computeSnapshotDiff(livePayload, snapshot.payload, tagNames)
    }
    return computeSnapshotDiff(previousSnapshot?.payload ?? null, snapshot.payload, tagNames)
  }, [snapshot, previousSnapshot, livePayload, compareBase, tagNames])

  // Group consecutive unchanged items for clean folding
  const groupedItems = useMemo(() => {
    if (!diffResult) return []
    const groups: Array<
      | { kind: 'item'; item: BlockDiffItem; index: number }
      | { kind: 'unchanged'; items: BlockDiffItem[]; groupKey: number }
    > = []

    let i = 0
    while (i < diffResult.items.length) {
      const item = diffResult.items[i]
      if (item.status === 'unchanged') {
        const start = i
        const chunk: BlockDiffItem[] = []
        while (i < diffResult.items.length && diffResult.items[i].status === 'unchanged') {
          chunk.push(diffResult.items[i])
          i++
        }
        groups.push({ kind: 'unchanged', items: chunk, groupKey: start })
      } else {
        groups.push({ kind: 'item', item, index: i })
        i++
      }
    }
    return groups
  }, [diffResult])

  if (!snapshot) return null

  const badge = formatSnapshotTrigger(snapshot.trigger)
  const snapshotBlockIdSet = new Set(snapshot.payload.blocks.map((b) => b.id))

  const handleCopyBlock = async (block: Block) => {
    try {
      await copySnapshotBlockToClipboard(snapshot.payload, block)
      setCopiedBlockId(block.id)
      setTimeout(() => setCopiedBlockId((cur) => (cur === block.id ? null : cur)), 1500)
    } catch (err) {
      console.error('Copy snapshot block failed:', err)
    }
  }

  const handleInsertBlock = async (blockId: string) => {
    try {
      await onInsertBlock(snapshot.id, blockId)
      setInsertedBlockId(blockId)
      setTimeout(() => setInsertedBlockId((cur) => (cur === blockId ? null : cur)), 2000)
    } catch (err) {
      console.error('Insert snapshot block failed:', err)
    }
  }

  const handleConfirmRestore = async () => {
    setIsRestoring(true)
    try {
      await onRestoreDocument(snapshot.id)
      setConfirmRestoreOpen(false)
      onOpenChange(false)
    } finally {
      setIsRestoring(false)
    }
  }

  const renderBlockActions = (block: Block | null) => {
    if (!block || !snapshotBlockIdSet.has(block.id)) return null
    const isCopied = copiedBlockId === block.id
    const isInserted = insertedBlockId === block.id
    return (
      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={() => void handleCopyBlock(block)}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-border bg-background hover:bg-accent text-[10px] text-foreground transition-colors"
          title="复制此 Box（含样式和标签）到剪贴板"
          data-testid={`copy-snapshot-block-${block.id}`}
        >
          {isCopied ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
          <span>{isCopied ? '已复制' : '复制 Box'}</span>
        </button>
        <button
          type="button"
          onClick={() => void handleInsertBlock(block.id)}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-primary/30 bg-primary/10 hover:bg-primary/20 text-[10px] text-primary transition-colors"
          title="把此 Box（含标签和属性值）追加到当前文档末尾"
          data-testid={`insert-snapshot-block-${block.id}`}
        >
          {isInserted ? <Check className="w-3 h-3" /> : <PlusSquare className="w-3 h-3" />}
          <span>{isInserted ? '已插回末尾' : '插回当前文档'}</span>
        </button>
      </div>
    )
  }

  const renderDiffItem = (item: BlockDiffItem) => {
    const targetBlock = item.afterBlock ?? item.beforeBlock
    const statusStyle =
      item.status === 'added'
        ? 'border-emerald-500/40 bg-emerald-500/5'
        : item.status === 'deleted'
          ? 'border-rose-500/40 bg-rose-500/5'
          : item.status === 'modified'
            ? 'border-amber-500/40 bg-amber-500/5'
            : 'border-border bg-background'
    const statusLabel =
      item.status === 'added'
        ? '新增'
        : item.status === 'deleted'
          ? '删除'
          : item.status === 'modified'
            ? '修改'
            : '未变'

    return (
      <div
        key={`${item.status}-${item.blockId}`}
        data-testid={`diff-block-${item.blockId}`}
        className={`rounded-lg border p-3 space-y-2 text-xs ${statusStyle}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="muted" size="sm" className="font-medium">
              {statusLabel}
            </Badge>
            <span className="text-[10px] font-mono text-muted-foreground">
              {targetBlock?.type || 'boxBlock'}
            </span>
            {item.addedTags.map((t) => (
              <span
                key={`add-${t.tagId}`}
                className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
              >
                + #{t.tagName}
              </span>
            ))}
            {item.removedTags.map((t) => (
              <span
                key={`del-${t.tagId}`}
                className="text-[10px] px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-700 dark:text-rose-300 line-through"
              >
                - #{t.tagName}
              </span>
            ))}
            {item.propChanges.length > 0 && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300">
                属性变动 {item.propChanges.length} 项
              </span>
            )}
            {item.timestampChanged && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-700 dark:text-sky-300">
                时间戳已改
              </span>
            )}
            {item.moved && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-700 dark:text-violet-300">
                位置/层级变化
              </span>
            )}
          </div>
          {renderBlockActions(item.afterBlock)}
        </div>

        <div className="whitespace-pre-wrap break-words leading-relaxed text-foreground">
          {item.textSegments.length > 0 ? (
            item.textSegments.map((seg, idx) => {
              if (seg.kind === 'del') {
                return (
                  <del
                    key={idx}
                    className="bg-rose-500/20 text-rose-700 dark:text-rose-300 line-through px-0.5 rounded"
                  >
                    {seg.text}
                  </del>
                )
              }
              if (seg.kind === 'add') {
                return (
                  <ins
                    key={idx}
                    className="bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 no-underline px-0.5 rounded"
                  >
                    {seg.text}
                  </ins>
                )
              }
              return <span key={idx}>{seg.text}</span>
            })
          ) : (
            <span className="text-muted-foreground italic">（无纯文本，可能包含图片/表格/公式/空行）</span>
          )}
        </div>
      </div>
    )
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          className="max-w-4xl max-h-[85vh] flex flex-col gap-0 p-0 overflow-hidden"
          data-testid="snapshot-diff-modal"
        >
          {/* Header */}
          <DialogHeader className="px-5 py-4 border-b border-border space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-primary" />
                <DialogTitle className="text-base">
                  历史快照 · {formatSnapshotTime(snapshot.created_at)}
                </DialogTitle>
                <span className={`text-[10px] px-1.5 py-0.5 rounded border font-medium ${badge.className}`}>
                  {badge.label}
                </span>
                {snapshot.label && (
                  <Badge variant="muted" size="sm">
                    {snapshot.label}
                  </Badge>
                )}
              </div>
              <Button
                size="sm"
                onClick={() => setConfirmRestoreOpen(true)}
                className="h-7 px-3 text-xs gap-1"
                data-testid="restore-full-snapshot-btn"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>恢复整篇到此版本</span>
              </Button>
            </div>
            <div className="text-xs flex flex-wrap items-center justify-between gap-2">
              <DialogDescription className="text-xs">
                {diffResult?.summary || snapshot.summary}
              </DialogDescription>
              <div className="flex items-center gap-2">
                <div className="inline-flex rounded-md border border-border overflow-hidden text-[11px]">
                  <button
                    type="button"
                    onClick={() => setViewMode('diff')}
                    className={`px-2.5 py-1 transition-colors ${viewMode === 'diff' ? 'bg-primary text-primary-foreground' : 'bg-background hover:bg-accent text-muted-foreground'}`}
                    data-testid="diff-mode-btn"
                  >
                    改动对比
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('preview')}
                    className={`px-2.5 py-1 transition-colors ${viewMode === 'preview' ? 'bg-primary text-primary-foreground' : 'bg-background hover:bg-accent text-muted-foreground'}`}
                    data-testid="preview-mode-btn"
                  >
                    整版预览
                  </button>
                </div>

                {viewMode === 'diff' && (
                  <div className="inline-flex rounded-md border border-border overflow-hidden text-[11px]">
                    <button
                      type="button"
                      onClick={() => setCompareBase('previous')}
                      className={`px-2.5 py-1 transition-colors ${compareBase === 'previous' ? 'bg-accent text-foreground font-medium' : 'bg-background text-muted-foreground hover:bg-accent/50'}`}
                      data-testid="compare-prev-btn"
                    >
                      与上一版对比
                    </button>
                    <button
                      type="button"
                      onClick={() => setCompareBase('current')}
                      className={`px-2.5 py-1 transition-colors ${compareBase === 'current' ? 'bg-accent text-foreground font-medium' : 'bg-background text-muted-foreground hover:bg-accent/50'}`}
                      data-testid="compare-current-btn"
                    >
                      与当前文档对比
                    </button>
                  </div>
                )}
              </div>
            </div>
          </DialogHeader>

          {/* Body */}
          <div className="flex-1 overflow-y-auto p-5 space-y-2.5 bg-muted/20">
            {viewMode === 'preview' ? (
              <div className="space-y-2">
                <div className="text-sm font-bold text-foreground pb-2 border-b border-border">
                  {snapshot.payload.title || '无标题文档'}
                </div>
                {snapshot.payload.blocks.length === 0 ? (
                  <div className="py-12 text-center text-xs text-muted-foreground">该版本为空文档</div>
                ) : (
                  snapshot.payload.blocks.map((block) => (
                    <div
                      key={block.id}
                      data-testid={`preview-block-${block.id}`}
                      className={`rounded-lg border border-border bg-card p-3 space-y-1.5 text-xs ${block.parent_block_id ? 'ml-6' : ''}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-mono text-muted-foreground">{block.type}</span>
                        {renderBlockActions(block)}
                      </div>
                      <div className="whitespace-pre-wrap break-words leading-relaxed text-foreground">
                        {block.content_text || (
                          <span className="text-muted-foreground italic">（空内容或非文本块）</span>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            ) : diffResult ? (
              <div className="space-y-2">
                {diffResult.titleChanged && (
                  <div className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-xs flex flex-wrap items-center gap-2">
                    <span className="font-medium text-muted-foreground">标题：</span>
                    <del className="bg-rose-500/20 text-rose-700 dark:text-rose-300 px-1 rounded">
                      {diffResult.beforeTitle}
                    </del>
                    <span>→</span>
                    <ins className="bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 no-underline px-1 rounded">
                      {diffResult.afterTitle}
                    </ins>
                  </div>
                )}

                {groupedItems.map((entry) => {
                  if (entry.kind === 'item') {
                    return renderDiffItem(entry.item)
                  }
                  const isExpanded = expandedGroups.has(entry.groupKey)
                  return (
                    <div key={`fold-${entry.groupKey}`} className="space-y-2">
                      <button
                        type="button"
                        onClick={() => {
                          setExpandedGroups((prev) => {
                            const next = new Set(prev)
                            if (next.has(entry.groupKey)) next.delete(entry.groupKey)
                            else next.add(entry.groupKey)
                            return next
                          })
                        }}
                        className="w-full flex items-center justify-center gap-1.5 py-1.5 px-3 rounded border border-dashed border-border bg-background/60 hover:bg-accent text-[11px] text-muted-foreground transition-colors"
                      >
                        {isExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                        <span>
                          {isExpanded ? '收起' : '展开'} {entry.items.length} 个未改动块
                        </span>
                      </button>
                      {isExpanded && entry.items.map(renderDiffItem)}
                    </div>
                  )
                })}
              </div>
            ) : null}
          </div>
        </DialogContent>
      </Dialog>

      {/* Confirm restore alert */}
      <Dialog open={confirmRestoreOpen} onOpenChange={setConfirmRestoreOpen}>
        <DialogContent className="max-w-md" data-testid="confirm-restore-dialog">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-500" />
              <span>确认恢复整篇文档</span>
            </DialogTitle>
            <DialogDescription>
              确定将整篇文档恢复到 {formatSnapshotTime(snapshot.created_at)} 的版本？恢复前会自动保存当前状态，随时可以切回。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setConfirmRestoreOpen(false)}>
              取消
            </Button>
            <Button
              size="sm"
              onClick={() => void handleConfirmRestore()}
              disabled={isRestoring}
              data-testid="confirm-restore-submit-btn"
            >
              {isRestoring ? '恢复中...' : '确认恢复'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
