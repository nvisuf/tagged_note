import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  X,
  ExternalLink,
  Trash2,
  ArrowRightLeft,
  Image as ImageIcon,
  FileText,
  Maximize2,
  Plus,
  ClipboardPaste,
} from 'lucide-react'
import { Badge, Button, HalfStarRating, Input } from '@/components/ui'
import { EntityTagBar } from '../../components/tags/EntityTagBar'
import { TagAutocompleteModal } from '../../components/tags/TagAutocompleteModal'
import type { AppRepositories } from '../../db/database-service'
import type { AssetDocumentBacklink } from '../../db/repositories/asset-repo'
import type { Asset, EntityTagInstance, Tag, TagPreset } from '../../types/domain'
import type { EffectiveTagProperty } from '../../services/tag-schema-cache'
import {
  resolveAncestorChainEffectiveTags,
  type EffectiveTagInstance,
} from '../../services/tag-inheritance'
import {
  INSPECTOR_DEFAULT_WIDTH,
  INSPECTOR_MAX_WIDTH,
  INSPECTOR_MIN_WIDTH,
} from '../../store/useAppStore'
import { BROWSER_IMAGE_EXTS, getAssetPreviewUrl } from '../../services/asset-media-url'
import { formatBytes, getAssetDimensions, getAssetKindIcon } from './database-utils'

export { getAssetDimensions }

function getKindPlaceholderIcon(kind: Asset['asset_kind']) {
  return getAssetKindIcon(kind, 'w-10 h-10 opacity-70')
}

interface AssetInspectorProps {
  selectedAssets: Asset[]
  repos: AppRepositories
  width: number
  onWidthChange: (width: number) => void
  onClose: () => void
  allTags: Tag[]
  presets: TagPreset[]
  tagPropertiesMap: Record<string, EffectiveTagProperty[]>
  liveDimensionsMap?: Record<string, { width: number; height: number }>
  copiedTagCount?: number
  onPasteTags?: (assetIds: string[]) => Promise<void>
  onRenameAsset: (asset: Asset, nextName: string) => Promise<void>
  onUpdateAssetMeta: (assetId: string, updates: { rating?: number; annotation?: string }) => Promise<void>
  onBatchUpdateMeta?: (assetIds: string[], updates: { rating?: number }) => Promise<void>
  onRevealAsset: (asset: Asset) => Promise<void>
  onMoveAsset: (asset: Asset) => void
  onBatchMove?: (assets: Asset[]) => void
  onTrashAsset: (asset: Asset) => Promise<void>
  onBatchTrash?: (assets: Asset[]) => Promise<void>
  onOpenPreview?: (asset: Asset) => void
  onNavigateToDocument?: (documentId: string) => void
  onTagsChanged?: () => void
  externalTagVersion?: number
}

interface GroupedDocumentBacklink {
  document_id: string
  document_title: string
  count: number
  snippet: string
}

export const AssetInspector: React.FC<AssetInspectorProps> = ({
  selectedAssets,
  repos,
  width,
  onWidthChange,
  onClose,
  allTags,
  presets,
  tagPropertiesMap,
  liveDimensionsMap,
  copiedTagCount = 0,
  onPasteTags,
  onRenameAsset,
  onUpdateAssetMeta,
  onBatchUpdateMeta,
  onRevealAsset,
  onMoveAsset,
  onBatchMove,
  onTrashAsset,
  onBatchTrash,
  onOpenPreview,
  onNavigateToDocument,
  onTagsChanged,
  externalTagVersion = 0,
}) => {
  const singleAsset = selectedAssets.length === 1 ? selectedAssets[0] : null
  const isMulti = selectedAssets.length > 1

  const [draftName, setDraftName] = useState('')
  const [draftAnnotation, setDraftAnnotation] = useState('')
  const [isResizing, setIsResizing] = useState(false)
  const resizeStartRef = useRef<{ startX: number; startWidth: number } | null>(null)

  // Single asset folder inheritance state
  const [folderInheritedTags, setFolderInheritedTags] = useState<EffectiveTagInstance[]>([])
  const [backlinks, setBacklinks] = useState<GroupedDocumentBacklink[]>([])

  // Multi-select tag state
  const [multiTagCounts, setMultiTagCounts] = useState<Record<string, number>>({})
  const [multiPickerAnchor, setMultiPickerAnchor] = useState<{ x: number; y: number } | null>(null)
  const [localTagVersion, setLocalTagVersion] = useState(0)
  const [createdTagsMap, setCreatedTagsMap] = useState<Record<string, Tag>>({})

  useEffect(() => {
    setDraftName(singleAsset?.original_name ?? '')
    setDraftAnnotation(singleAsset?.annotation ?? '')
  }, [singleAsset?.id, singleAsset?.original_name, singleAsset?.annotation])

  // Load ancestor folder inherited tags for single selected asset
  useEffect(() => {
    let cancelled = false
    if (!singleAsset?.folder_id) {
      setFolderInheritedTags([])
      return
    }
    ;(async () => {
      const ancestorIds = await repos.folderRepo.getAncestorFolderIds(singleAsset.folder_id!, {
        includeSelf: true,
      })
      if (cancelled) return
      if (ancestorIds.length === 0) {
        setFolderInheritedTags([])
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
    })().catch((err) => {
      console.error('Failed to load folder inherited tags for asset:', err)
    })
    return () => {
      cancelled = true
    }
  }, [singleAsset?.id, singleAsset?.folder_id, repos, tagPropertiesMap, localTagVersion, externalTagVersion])

  // Load referencing document backlinks for single selected asset
  useEffect(() => {
    let cancelled = false
    if (!singleAsset?.id) {
      setBacklinks([])
      return
    }
    ;(async () => {
      const rows: AssetDocumentBacklink[] = await repos.assetRepo.getAssetDocumentBacklinks(
        singleAsset.id
      )
      if (cancelled) return
      const grouped = new Map<string, GroupedDocumentBacklink>()
      for (const row of rows) {
        const existing = grouped.get(row.document_id)
        if (existing) {
          existing.count += 1
          if (!existing.snippet && row.snippet.trim()) {
            existing.snippet = row.snippet.trim()
          }
        } else {
          grouped.set(row.document_id, {
            document_id: row.document_id,
            document_title: row.document_title || '无标题文档',
            count: 1,
            snippet: row.snippet.trim(),
          })
        }
      }
      setBacklinks(Array.from(grouped.values()))
    })().catch(() => {
      if (!cancelled) setBacklinks([])
    })
    return () => {
      cancelled = true
    }
  }, [singleAsset?.id, repos])

  // Load two-state tags when multiple assets are selected
  useEffect(() => {
    let cancelled = false
    if (!isMulti) {
      setMultiTagCounts({})
      return
    }
    ;(async () => {
      const batch = await repos.tagRepo.getBatchEntityTagsAndValues(
        selectedAssets.map((a) => ({ entityType: 'asset' as const, entityId: a.id }))
      )
      if (cancelled) return
      const counts: Record<string, number> = {}
      for (const a of selectedAssets) {
        const seenForAsset = new Set<string>()
        const bindings = batch.tagsByKey[`asset:${a.id}`] || []
        for (const b of bindings) {
          if (!seenForAsset.has(b.tag_id)) {
            seenForAsset.add(b.tag_id)
            counts[b.tag_id] = (counts[b.tag_id] ?? 0) + 1
          }
        }
      }
      setMultiTagCounts(counts)
    })().catch((err) => {
      console.error('Failed to load multi-asset tags:', err)
    })
    return () => {
      cancelled = true
    }
  }, [isMulti, selectedAssets, repos, localTagVersion])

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

  const tagById = useMemo(() => {
    const map: Record<string, Tag> = { ...createdTagsMap }
    for (const t of allTags) map[t.id] = t
    return map
  }, [allTags, createdTagsMap])

  const commitName = async () => {
    if (!singleAsset) return
    const trimmed = draftName.trim()
    if (!trimmed || trimmed === singleAsset.original_name) {
      setDraftName(singleAsset.original_name)
      return
    }
    await onRenameAsset(singleAsset, trimmed)
  }

  const commitAnnotation = async () => {
    if (!singleAsset) return
    if (draftAnnotation === (singleAsset.annotation ?? '')) return
    await onUpdateAssetMeta(singleAsset.id, { annotation: draftAnnotation })
  }

  const batchAddTag = async (tag: Tag, preset?: TagPreset) => {
    for (const asset of selectedAssets) {
      const existing = await repos.tagRepo.getEntityTagInstances('asset', asset.id)
      const alreadyHas = existing.some((i) => i.tag_id === tag.id)
      if (!alreadyHas) {
        const next: EntityTagInstance[] = [
          ...existing,
          {
            entity_type: 'asset',
            entity_id: asset.id,
            tag_id: tag.id,
            instance_id: '',
            preset_id: preset?.id ?? null,
          },
        ]
        await repos.tagRepo.setEntityTagInstances('asset', asset.id, next)
      }
      if (preset?.preset_values) {
        for (const [propId, val] of Object.entries(preset.preset_values)) {
          if (val === undefined || val === null || val === '') continue
          await repos.tagRepo.setEntityTagValue({
            entity_type: 'asset',
            entity_id: asset.id,
            tag_id: tag.id,
            instance_id: '',
            property_id: propId,
            val_json: JSON.stringify(val),
            val_num_min: typeof val === 'number' ? val : (val as any)?.min ?? undefined,
            val_num_max: typeof val === 'number' ? val : (val as any)?.max ?? undefined,
          })
        }
      }
    }
    setLocalTagVersion((v) => v + 1)
    onTagsChanged?.()
  }

  const batchRemoveTag = async (tagId: string) => {
    for (const asset of selectedAssets) {
      const existing = await repos.tagRepo.getEntityTagInstances('asset', asset.id)
      const next = existing.filter((i) => i.tag_id !== tagId)
      if (next.length !== existing.length) {
        await repos.tagRepo.setEntityTagInstances('asset', asset.id, next)
        await repos.tagRepo.deleteEntityTagInstanceValues('asset', asset.id, tagId, '')
      }
    }
    setLocalTagVersion((v) => v + 1)
    onTagsChanged?.()
  }

  const canPreviewImage = Boolean(
    singleAsset && !singleAsset.missing_at && BROWSER_IMAGE_EXTS.has(singleAsset.ext.toLowerCase())
  )
  const previewUrl = singleAsset
    ? getAssetPreviewUrl(singleAsset, 300, { preferOriginalForGif: true }).url
    : ''
  const singleDims = singleAsset ? getAssetDimensions(singleAsset, liveDimensionsMap) : null

  const multiCommonRating = useMemo(() => {
    if (!isMulti) return 0
    const first = selectedAssets[0].rating
    return selectedAssets.every((a) => a.rating === first) ? first : 0
  }, [isMulti, selectedAssets])

  const totalMultiBytes = useMemo(
    () => selectedAssets.reduce((sum, a) => sum + (a.size_bytes || 0), 0),
    [selectedAssets]
  )

  const multiTagEntries = useMemo(() => {
    const entries = Object.entries(multiTagCounts).map(([tagId, count]) => ({
      tagId,
      count,
      isAll: count === selectedAssets.length,
      tag: tagById[tagId],
    }))
    entries.sort((a, b) => Number(b.isAll) - Number(a.isAll) || b.count - a.count)
    return entries
  }, [multiTagCounts, selectedAssets.length, tagById])

  return (
    <aside
      data-testid="database-inspector"
      style={{ width: `${width}px` }}
      className="relative h-full border-l border-border bg-card/70 flex flex-col shrink-0 select-none overflow-hidden"
    >
      {/* Left-edge Resize Handle */}
      <div
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label="调整右侧栏宽度"
        aria-valuenow={width}
        aria-valuemin={INSPECTOR_MIN_WIDTH}
        aria-valuemax={INSPECTOR_MAX_WIDTH}
        data-testid="inspector-resize-handle"
        title="拖动调整宽度（双击恢复默认）"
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
          className={`w-[2px] h-full transition-colors duration-150 ${
            isResizing ? 'bg-primary/60' : 'bg-transparent group-hover:bg-primary/40'
          }`}
        />
      </div>

      {/* Header */}
      <div className="h-9 px-3 border-b border-border flex items-center justify-between shrink-0">
        <span className="text-xs font-semibold text-foreground/90">
          {isMulti ? `多选检查 (${selectedAssets.length})` : '属性检查器'}
        </span>
        <Button
          variant="ghost"
          size="icon"
          onClick={onClose}
          title="关闭右侧栏"
          data-testid="inspector-close-btn"
          className="h-6 w-6 text-muted-foreground hover:text-foreground"
        >
          <X className="w-3.5 h-3.5" />
        </Button>
      </div>

      {selectedAssets.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center text-xs text-muted-foreground gap-2">
          <ImageIcon className="w-8 h-8 opacity-25" />
          <p>点击或框选中间文件查看与编辑详情</p>
        </div>
      ) : isMulti ? (
        /* Multi-Selection Inspector */
        <div className="flex-1 overflow-y-auto p-3 space-y-4 text-xs" data-testid="inspector-multi-view">
          {/* Collage of up to 4 items */}
          <div className="grid grid-cols-2 gap-1 rounded-lg border border-border/80 bg-muted/30 p-1.5 aspect-[4/3] overflow-hidden">
            {selectedAssets.slice(0, 4).map((a) => {
              const isImg = !a.missing_at && BROWSER_IMAGE_EXTS.has(a.ext.toLowerCase())
              const url = getAssetPreviewUrl(a, 140).url
              return (
                <div
                  key={a.id}
                  className="rounded bg-muted/60 overflow-hidden flex items-center justify-center"
                >
                  {isImg ? (
                    <img src={url} alt={a.original_name} className="w-full h-full object-cover" />
                  ) : (
                    getKindPlaceholderIcon(a.asset_kind)
                  )}
                </div>
              )
            })}
          </div>

          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
            <span>共选中 {selectedAssets.length} 个文件</span>
            <span className="font-mono">{formatBytes(totalMultiBytes)}</span>
          </div>

          {/* Batch Rating (10-point) */}
          <div className="space-y-1">
            <label className="text-[11px] font-medium text-muted-foreground">批量评分（10分制）</label>
            <div>
              <HalfStarRating
                value={multiCommonRating}
                onChange={(r) =>
                  void onBatchUpdateMeta?.(
                    selectedAssets.map((a) => a.id),
                    { rating: r }
                  )
                }
                showScore
                testIdPrefix="inspector-batch-rating"
              />
            </div>
          </div>

          {/* Two-State Merged Tags */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-medium text-muted-foreground">
                标签（实心=共有，虚线=部分拥有）
              </label>
              {copiedTagCount > 0 && onPasteTags && (
                <button
                  type="button"
                  onClick={() => void onPasteTags(selectedAssets.map((a) => a.id))}
                  className="inline-flex items-center gap-1 text-[10px] text-primary hover:underline"
                  title="粘贴已复制的标签到所有选中项"
                >
                  <ClipboardPaste className="w-3 h-3" />
                  粘贴({copiedTagCount})
                </button>
              )}
            </div>

            <div className="flex flex-wrap gap-1.5" data-testid="inspector-multi-tags">
              {multiTagEntries.map(({ tagId, count, isAll, tag }) => {
                const label = tag?.name || tagId
                return (
                  <span
                    key={tagId}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] border transition-colors ${
                      isAll
                        ? 'bg-blue-500/15 text-blue-500 border-blue-500/40 font-medium'
                        : 'bg-muted/40 text-muted-foreground border-dashed border-border opacity-85 hover:opacity-100'
                    }`}
                    title={isAll ? '所有选中项均有此标签' : `仅 ${count}/${selectedAssets.length} 项拥有（点击补全到全部）`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (!isAll && tag) void batchAddTag(tag)
                      }}
                      className="inline-flex items-center gap-1 cursor-pointer"
                    >
                      {tag?.icon && <span>{tag.icon}</span>}
                      <span>{label}</span>
                      {!isAll && (
                        <span className="text-[9px] font-mono opacity-75">
                          ({count}/{selectedAssets.length})
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void batchRemoveTag(tagId)}
                      className="hover:text-destructive ml-0.5"
                      title="从所有选中项移除"
                      data-testid={`multi-remove-tag-${tagId}`}
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </span>
                )
              })}

              <button
                type="button"
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect()
                  setMultiPickerAnchor({ x: rect.left, y: rect.bottom + 6 })
                }}
                data-testid="multi-add-tag-btn"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] border border-dashed border-border text-muted-foreground hover:text-foreground hover:border-foreground/40 transition-colors"
              >
                <Plus className="w-3 h-3" />
                标签
              </button>
            </div>

            {multiPickerAnchor && (
              <TagAutocompleteModal
                existingTags={allTags}
                presets={presets}
                currentTagIds={multiTagEntries.filter((e) => e.isAll).map((e) => e.tagId)}
                anchorPosition={multiPickerAnchor}
                onSelectTag={(t) => void batchAddTag(t)}
                onSelectPreset={(p) => {
                  const host = tagById[p.tag_id]
                  if (host) void batchAddTag(host, p)
                }}
                onCreateTag={async (name) => {
                  const newTag = await repos.tagRepo.createTag({
                    id: `tag_${Date.now().toString(36)}`,
                    name,
                    color: '#8b5cf6',
                  })
                  setCreatedTagsMap((prev) => ({ ...prev, [newTag.id]: newTag }))
                  await batchAddTag(newTag)
                }}
                onClose={() => setMultiPickerAnchor(null)}
              />
            )}
          </div>

          {/* Batch Actions */}
          <div className="pt-2 border-t border-border/70 flex flex-col gap-1.5">
            {onBatchMove && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => onBatchMove(selectedAssets)}
                className="w-full justify-start gap-2 h-7 text-xs"
              >
                <ArrowRightLeft className="w-3.5 h-3.5" />
                批量移动到文件夹
              </Button>
            )}
            {onBatchTrash && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void onBatchTrash(selectedAssets)}
                className="w-full justify-start gap-2 h-7 text-xs text-destructive hover:text-destructive hover:bg-destructive/10"
              >
                <Trash2 className="w-3.5 h-3.5" />
                批量移入系统回收站
              </Button>
            )}
          </div>
        </div>
      ) : singleAsset ? (
        /* Single Asset Inspector */
        <div className="flex-1 overflow-y-auto p-3 space-y-3.5 text-xs">
          {/* Top Preview */}
          <div className="relative rounded-lg border border-border/80 bg-muted/40 overflow-hidden aspect-[4/3] flex items-center justify-center group">
            {canPreviewImage ? (
              <>
                <img
                  src={previewUrl}
                  alt={singleAsset.original_name}
                  className="max-w-full max-h-full object-contain"
                />
                {onOpenPreview && (
                  <button
                    type="button"
                    onClick={() => onOpenPreview(singleAsset)}
                    title="查看大图"
                    className="absolute bottom-1.5 right-1.5 p-1 rounded bg-background/80 text-foreground opacity-0 group-hover:opacity-100 transition-opacity border border-border/60"
                  >
                    <Maximize2 className="w-3 h-3" />
                  </button>
                )}
              </>
            ) : (
              <div className="flex flex-col items-center gap-1.5 text-muted-foreground">
                {getKindPlaceholderIcon(singleAsset.asset_kind)}
                <span className="text-[11px] uppercase tracking-wider font-medium">
                  {singleAsset.ext || singleAsset.asset_kind}
                </span>
              </div>
            )}
          </div>

          {/* Filename (editable) */}
          <div className="space-y-1">
            <label className="text-[11px] font-medium text-muted-foreground">文件名</label>
            <Input
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              onBlur={() => void commitName()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.currentTarget.blur()
                } else if (e.key === 'Escape') {
                  setDraftName(singleAsset.original_name)
                  e.currentTarget.blur()
                }
              }}
              data-testid="inspector-name-input"
              className="h-7 text-xs px-2"
            />
          </div>

          {/* Rating (10-point half-star) */}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-medium text-muted-foreground">评分（10分制）</label>
              {singleAsset.rating > 0 && (
                <button
                  type="button"
                  onClick={() => void onUpdateAssetMeta(singleAsset.id, { rating: 0 })}
                  className="text-[10px] text-muted-foreground hover:text-foreground"
                >
                  清除
                </button>
              )}
            </div>
            <div data-testid="inspector-rating-stars">
              <HalfStarRating
                value={singleAsset.rating}
                onChange={(r) => void onUpdateAssetMeta(singleAsset.id, { rating: r })}
                showScore
                testIdPrefix="inspector-rating"
              />
            </div>
          </div>

          {/* Tags (with folder inheritance!) */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-medium text-muted-foreground">标签</label>
              {copiedTagCount > 0 && onPasteTags && (
                <button
                  type="button"
                  onClick={() => void onPasteTags([singleAsset.id])}
                  className="inline-flex items-center gap-1 text-[10px] text-primary hover:underline"
                  title="粘贴已复制的标签"
                >
                  <ClipboardPaste className="w-3 h-3" />
                  粘贴({copiedTagCount})
                </button>
              )}
            </div>
            <EntityTagBar
              entityType="asset"
              entityId={singleAsset.id}
              entityLabel={singleAsset.original_name}
              tagRepo={repos.tagRepo}
              allTags={allTags}
              presets={presets}
              tagPropertiesMap={tagPropertiesMap}
              parentEffectiveTags={folderInheritedTags}
              showInherited
              compact
              onChanged={() => {
                setLocalTagVersion((v) => v + 1)
                onTagsChanged?.()
              }}
            />
          </div>

          {/* Annotation */}
          <div className="space-y-1">
            <label className="text-[11px] font-medium text-muted-foreground">备注</label>
            <textarea
              value={draftAnnotation}
              onChange={(e) => setDraftAnnotation(e.target.value)}
              onBlur={() => void commitAnnotation()}
              rows={3}
              placeholder="添加素材备注或灵感说明..."
              data-testid="inspector-annotation-input"
              className="w-full rounded-md border border-input bg-background px-2 py-1.5 text-xs text-foreground placeholder:text-muted-foreground/60 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring resize-y select-text"
            />
          </div>

          {/* Metadata */}
          <div className="space-y-1.5 pt-2 border-t border-border/70 text-[11px]">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">格式 / 大小</span>
              <span className="font-mono text-foreground/90">
                {(singleAsset.ext || 'file').toUpperCase()} · {formatBytes(singleAsset.size_bytes)}
              </span>
            </div>
            {singleDims && (
              <div className="flex items-center justify-between" data-testid="inspector-dimensions">
                <span className="text-muted-foreground">尺寸</span>
                <span className="font-mono text-foreground/90">
                  {singleDims.width} × {singleDims.height} px
                </span>
              </div>
            )}
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground shrink-0">修改时间</span>
              <span className="text-foreground/80 truncate">
                {new Date(singleAsset.updated_at).toLocaleString()}
              </span>
            </div>
            <div className="space-y-0.5">
              <span className="text-muted-foreground">相对路径</span>
              <div
                className="font-mono text-[10px] text-foreground/80 bg-muted/40 rounded px-1.5 py-1 break-all select-text"
                title={singleAsset.relative_path}
              >
                {singleAsset.relative_path}
              </div>
            </div>
            {singleAsset.missing_at && (
              <Badge variant="destructive" size="sm">
                磁盘文件失联
              </Badge>
            )}
          </div>

          {/* Document Backlinks */}
          <div className="space-y-1.5 pt-2 border-t border-border/70" data-testid="inspector-backlinks">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-muted-foreground">引用文档</span>
              {backlinks.length > 0 && (
                <span className="text-[10px] font-mono text-muted-foreground">{backlinks.length}</span>
              )}
            </div>
            {backlinks.length === 0 ? (
              <div className="text-[11px] text-muted-foreground/70">暂未被任何文档引用</div>
            ) : (
              <div className="space-y-1">
                {backlinks.map((doc) => (
                  <button
                    key={doc.document_id}
                    type="button"
                    data-testid={`inspector-backlink-${doc.document_id}`}
                    onClick={() => onNavigateToDocument?.(doc.document_id)}
                    className="w-full text-left px-2 py-1.5 rounded-md border border-border/60 bg-muted/20 hover:bg-accent/50 transition-colors space-y-0.5"
                    title="点击跳转到该文档"
                  >
                    <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                      <FileText className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                      <span className="truncate flex-1">{doc.document_title}</span>
                      {doc.count > 1 && (
                        <Badge variant="muted" size="sm" className="text-[10px] px-1 py-0 font-mono">
                          ×{doc.count}
                        </Badge>
                      )}
                    </div>
                    {doc.snippet && (
                      <div className="text-[10px] text-muted-foreground truncate pl-5">
                        {doc.snippet}
                      </div>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Actions */}
          <div className="pt-2 border-t border-border/70 flex flex-col gap-1.5">
            <Button
              size="sm"
              variant="outline"
              onClick={() => void onRevealAsset(singleAsset)}
              data-testid="inspector-reveal-btn"
              className="w-full justify-start gap-2 h-7 text-xs"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              在资源管理器中定位
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => onMoveAsset(singleAsset)}
              className="w-full justify-start gap-2 h-7 text-xs"
            >
              <ArrowRightLeft className="w-3.5 h-3.5" />
              移动到其他文件夹
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void onTrashAsset(singleAsset)}
              className="w-full justify-start gap-2 h-7 text-xs text-destructive hover:text-destructive hover:bg-destructive/10"
            >
              <Trash2 className="w-3.5 h-3.5" />
              移入系统回收站
            </Button>
          </div>
        </div>
      ) : null}
    </aside>
  )
}
