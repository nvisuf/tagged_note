import React, { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRightLeft, ExternalLink, FileText, Trash2, X } from 'lucide-react'
import { Button, Input } from '@/components/ui'
import { EntityTagBar } from '../../components/tags/EntityTagBar'
import { extractAssetRefsFromContentJson } from '../../db/backfill-assets'
import type { AppRepositories } from '../../db/database-service'
import {
  resolveAncestorChainEffectiveTags,
  type EffectiveTagInstance,
} from '../../services/tag-inheritance'
import type { EffectiveTagProperty } from '../../services/tag-schema-cache'
import {
  INSPECTOR_DEFAULT_WIDTH,
  INSPECTOR_MAX_WIDTH,
  INSPECTOR_MIN_WIDTH,
} from '../../store/useAppStore'
import type { Document, Folder, Tag, TagPreset } from '../../types/domain'

interface DocumentInspectorProps {
  selectedDocuments: Document[]
  repos: AppRepositories
  width: number
  onWidthChange: (width: number) => void
  onClose: () => void
  allTags: Tag[]
  presets: TagPreset[]
  tagPropertiesMap: Record<string, EffectiveTagProperty[]>
  docFolders: Folder[]
  onOpenDocument?: (docId: string) => void
  onRenameDocument: (doc: Document, nextTitle: string) => Promise<void>
  onMoveDocument: (doc: Document) => void
  onTrashDocuments: (docs: Document[]) => Promise<void>
  onTagsChanged?: () => void
  externalTagVersion?: number
}

export const DocumentInspector: React.FC<DocumentInspectorProps> = ({
  selectedDocuments,
  repos,
  width,
  onWidthChange,
  onClose,
  allTags,
  presets,
  tagPropertiesMap,
  docFolders,
  onOpenDocument,
  onRenameDocument,
  onMoveDocument,
  onTrashDocuments,
  onTagsChanged,
  externalTagVersion = 0,
}) => {
  const singleDoc = selectedDocuments.length === 1 ? selectedDocuments[0] : null
  const isMulti = selectedDocuments.length > 1

  const [draftTitle, setDraftTitle] = useState('')
  const [isResizing, setIsResizing] = useState(false)
  const resizeStartRef = useRef<{ startX: number; startWidth: number } | null>(null)
  const [folderInheritedTags, setFolderInheritedTags] = useState<EffectiveTagInstance[]>([])
  const [stats, setStats] = useState<{ blocks: number; embeddedImages: number }>({
    blocks: 0,
    embeddedImages: 0,
  })

  useEffect(() => {
    setDraftTitle(singleDoc?.title ?? '')
  }, [singleDoc?.id, singleDoc?.title])

  useEffect(() => {
    let cancelled = false
    if (!singleDoc) {
      setStats({ blocks: 0, embeddedImages: 0 })
      return
    }
    ;(async () => {
      const blocks = await repos.blockRepo.getBlocksByDocument(singleDoc.id)
      if (cancelled) return
      let imgCount = 0
      for (const b of blocks) {
        imgCount += extractAssetRefsFromContentJson(b.content_json).length
      }
      setStats({ blocks: blocks.length, embeddedImages: imgCount })
    })().catch(() => {
      if (!cancelled) setStats({ blocks: 0, embeddedImages: 0 })
    })
    return () => {
      cancelled = true
    }
  }, [singleDoc?.id, repos])

  useEffect(() => {
    let cancelled = false
    if (!singleDoc?.folder_id) {
      setFolderInheritedTags([])
      return
    }
    ;(async () => {
      const ancestorIds = await repos.folderRepo.getAncestorFolderIds(singleDoc.folder_id!, {
        includeSelf: true,
      })
      if (cancelled || ancestorIds.length === 0) {
        if (!cancelled) setFolderInheritedTags([])
        return
      }
      const [batch, ancestorFolders] = await Promise.all([
        repos.tagRepo.getBatchEntityTagsAndValues(
          ancestorIds.map((fid) => ({ entityType: 'folder' as const, entityId: fid }))
        ),
        Promise.all(ancestorIds.map((fid) => repos.folderRepo.getFolder(fid))),
      ])
      if (cancelled) return
      const chain = ancestorIds.map((fid, idx) => {
        const folder = ancestorFolders[idx]
        return {
          source: { entityType: 'folder' as const, entityId: fid, label: folder?.name || fid },
          bindings: batch.tagsByKey[`folder:${fid}`] || [],
          values: batch.valuesByKey[`folder:${fid}`] || [],
        }
      })
      setFolderInheritedTags(resolveAncestorChainEffectiveTags(chain, tagPropertiesMap))
    })().catch(() => {
      if (!cancelled) setFolderInheritedTags([])
    })
    return () => {
      cancelled = true
    }
  }, [singleDoc?.id, singleDoc?.folder_id, repos, tagPropertiesMap, externalTagVersion])

  useEffect(() => {
    if (!isResizing) return
    const prevCursor = document.body.style.cursor
    const prevSelect = document.body.style.userSelect
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'

    const handleMove = (e: MouseEvent) => {
      const start = resizeStartRef.current
      if (!start) return
      onWidthChange(start.startWidth + (start.startX - e.clientX))
    }
    const handleUp = () => {
      resizeStartRef.current = null
      setIsResizing(false)
    }

    window.addEventListener('mousemove', handleMove)
    window.addEventListener('mouseup', handleUp)
    return () => {
      document.body.style.cursor = prevCursor
      document.body.style.userSelect = prevSelect
      window.removeEventListener('mousemove', handleMove)
      window.removeEventListener('mouseup', handleUp)
    }
  }, [isResizing, onWidthChange])

  const folderName = useMemo(() => {
    if (!singleDoc?.folder_id) return '文档根目录'
    return docFolders.find((f) => f.id === singleDoc.folder_id)?.name ?? '未知文件夹'
  }, [singleDoc?.folder_id, docFolders])

  const commitTitle = async () => {
    if (!singleDoc) return
    const trimmed = draftTitle.trim()
    if (!trimmed || trimmed === singleDoc.title) {
      setDraftTitle(singleDoc.title)
      return
    }
    await onRenameDocument(singleDoc, trimmed)
  }

  return (
    <aside
      data-testid="database-document-inspector"
      style={{ width: `${width}px` }}
      className="relative h-full border-l border-border bg-card/70 flex flex-col shrink-0 select-none overflow-hidden"
    >
      <div
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label="调整右侧栏宽度"
        aria-valuenow={width}
        aria-valuemin={INSPECTOR_MIN_WIDTH}
        aria-valuemax={INSPECTOR_MAX_WIDTH}
        onMouseDown={(e) => {
          if (e.button !== 0) return
          e.preventDefault()
          resizeStartRef.current = { startX: e.clientX, startWidth: width }
          setIsResizing(true)
        }}
        onDoubleClick={() => onWidthChange(INSPECTOR_DEFAULT_WIDTH)}
        className="group absolute top-0 left-0 bottom-0 w-1.5 cursor-col-resize z-20 flex justify-start"
      >
        <div
          className={`w-[2px] h-full transition-colors ${
            isResizing ? 'bg-primary' : 'bg-transparent group-hover:bg-primary/60'
          }`}
        />
      </div>

      <div className="h-9 px-3 border-b border-border flex items-center justify-between shrink-0">
        <span className="text-xs font-semibold text-foreground truncate">
          {isMulti ? `已选中 ${selectedDocuments.length} 篇文档` : '文档属性'}
        </span>
        <button
          type="button"
          onClick={onClose}
          title="关闭右侧栏"
          className="p-1 rounded hover:bg-accent text-muted-foreground hover:text-foreground"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {isMulti ? (
        <div className="flex-1 overflow-y-auto p-3 space-y-4">
          <div className="rounded-lg border border-border bg-muted/30 p-3 text-xs space-y-1">
            <div className="font-semibold">已选中 {selectedDocuments.length} 篇文档</div>
          </div>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void onTrashDocuments(selectedDocuments)}
            className="w-full justify-start gap-2 h-7 text-xs text-destructive hover:text-destructive hover:bg-destructive/10"
          >
            <Trash2 className="w-3.5 h-3.5" />
            批量移入回收站
          </Button>
        </div>
      ) : singleDoc ? (
        <div className="flex-1 overflow-y-auto p-3 space-y-3.5">
          <div className="h-24 rounded-lg border border-border bg-muted/30 flex flex-col items-center justify-center gap-1.5 text-muted-foreground">
            <FileText className="w-8 h-8 text-blue-500/80" />
            <span className="text-[11px] font-medium text-foreground/80">Tagged Note 文档</span>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-medium text-muted-foreground">文档标题</label>
            <Input
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              onBlur={() => void commitTitle()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.currentTarget.blur()
                } else if (e.key === 'Escape') {
                  setDraftTitle(singleDoc.title)
                  e.currentTarget.blur()
                }
              }}
              data-testid="doc-inspector-title-input"
              className="h-7 text-xs px-2"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-medium text-muted-foreground">标签</label>
            <EntityTagBar
              entityType="document"
              entityId={singleDoc.id}
              entityLabel={singleDoc.title}
              tagRepo={repos.tagRepo}
              allTags={allTags}
              presets={presets}
              tagPropertiesMap={tagPropertiesMap}
              parentEffectiveTags={folderInheritedTags}
              showInherited
              compact
              onChanged={() => onTagsChanged?.()}
            />
          </div>

          <div className="space-y-1.5 pt-2 border-t border-border/70 text-[11px]">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">所属位置</span>
              <span className="text-foreground/90 truncate max-w-[10rem]">{folderName}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">内容统计</span>
              <span className="font-mono text-foreground/90">
                {stats.blocks} 块 · {stats.embeddedImages} 引用图
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground shrink-0">修改时间</span>
              <span className="text-foreground/80 truncate">
                {new Date(singleDoc.updated_at).toLocaleString()}
              </span>
            </div>
          </div>

          <div className="pt-2 border-t border-border/70 flex flex-col gap-1.5">
            {onOpenDocument && (
              <Button
                size="sm"
                variant="default"
                onClick={() => onOpenDocument(singleDoc.id)}
                data-testid="doc-inspector-open-btn"
                className="w-full justify-start gap-2 h-7 text-xs"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                在编辑器中打开
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              onClick={() => onMoveDocument(singleDoc)}
              className="w-full justify-start gap-2 h-7 text-xs"
            >
              <ArrowRightLeft className="w-3.5 h-3.5" />
              移动到其他文件夹
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void onTrashDocuments([singleDoc])}
              className="w-full justify-start gap-2 h-7 text-xs text-destructive hover:text-destructive hover:bg-destructive/10"
            >
              <Trash2 className="w-3.5 h-3.5" />
              移入回收站
            </Button>
          </div>
        </div>
      ) : null}
    </aside>
  )
}
