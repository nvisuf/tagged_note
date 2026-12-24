import { useCallback, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { ChevronLeft, ChevronRight, Database, X, ZoomIn, ZoomOut } from 'lucide-react'
import { EntityTagBar } from '../../components/tags/EntityTagBar'
import type { AssetRepository } from '../../db/repositories/asset-repo'
import type { FolderRepository } from '../../db/repositories/folder-repo'
import type { TagRepository } from '../../db/repositories/tag-repo'
import type { MaybeAsyncRepo } from '../../db/rpc-client'
import {
  loadAssetFolderInheritedTags,
  resolveImageAsset,
} from '../../services/asset-tag-helper'
import type { EffectiveTagInstance } from '../../services/tag-inheritance'
import type { EffectiveTagProperty } from '../../services/tag-schema-cache'
import type { Asset, Tag, TagPreset } from '../../types/domain'

export interface LightboxImageItem {
  src: string
  alt?: string
  isInline: boolean
  mediaId?: string | null
}

interface ImageLightboxProps {
  images: LightboxImageItem[]
  initialIndex: number | null
  onClose: () => void
  onOpenInDatabase?: (item: LightboxImageItem) => void
  assetRepo?: MaybeAsyncRepo<AssetRepository>
  folderRepo?: MaybeAsyncRepo<FolderRepository>
  tagRepo?: MaybeAsyncRepo<TagRepository>
  allTags?: Tag[]
  presets?: TagPreset[]
  tagPropertiesMap?: Record<string, EffectiveTagProperty[]>
  externalTagVersion?: number
  onAssetTagsChanged?: () => void
  onNavigateToTag?: (tagId: string) => void
}

const MIN_SCALE = 0.25
const MAX_SCALE = 4
const SCALE_STEP = 0.2

function clampScale(next: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, Number(next.toFixed(2))))
}

/**
 * Collect all block and inline images in document order.
 */
export function collectDocumentImages(doc: ProseMirrorNode): LightboxImageItem[] {
  const items: LightboxImageItem[] = []
  doc.descendants((node) => {
    if (node.type.name === 'image' || node.type.name === 'inlineImage') {
      const src = typeof node.attrs.src === 'string' ? node.attrs.src : ''
      if (src) {
        const mediaId =
          typeof node.attrs.mediaId === 'string' && node.attrs.mediaId
            ? node.attrs.mediaId
            : undefined
        items.push({
          src,
          alt:
            typeof node.attrs.alt === 'string' && node.attrs.alt
              ? node.attrs.alt
              : undefined,
          isInline: node.type.name === 'inlineImage',
          ...(mediaId ? { mediaId } : {}),
        })
      }
    }
    return true
  })
  return items
}

export const ImageLightbox: React.FC<ImageLightboxProps> = ({
  images,
  initialIndex,
  onClose,
  onOpenInDatabase,
  assetRepo,
  folderRepo,
  tagRepo,
  allTags,
  presets,
  tagPropertiesMap,
  externalTagVersion = 0,
  onAssetTagsChanged,
  onNavigateToTag,
}) => {
  const [scale, setScale] = useState(1)
  const [excludeInline, setExcludeInline] = useState(false)
  const [currentOriginalIndex, setCurrentOriginalIndex] = useState(0)
  const [activeAsset, setActiveAsset] = useState<Asset | null>(null)
  const [folderInheritedTags, setFolderInheritedTags] = useState<EffectiveTagInstance[]>([])

  const isOpen = initialIndex !== null && images.length > 0

  useEffect(() => {
    if (initialIndex !== null) {
      setCurrentOriginalIndex(initialIndex)
      setScale(1)
    }
  }, [initialIndex, images])

  const visibleEntries = useMemo(
    () =>
      images
        .map((item, originalIndex) => ({ item, originalIndex }))
        .filter((entry) => !excludeInline || !entry.item.isInline),
    [images, excludeInline]
  )

  let activeVisibleIdx = visibleEntries.findIndex(
    (entry) => entry.originalIndex === currentOriginalIndex
  )
  if (activeVisibleIdx === -1 && visibleEntries.length > 0) {
    const nextIdx = visibleEntries.findIndex(
      (entry) => entry.originalIndex > currentOriginalIndex
    )
    activeVisibleIdx = nextIdx !== -1 ? nextIdx : visibleEntries.length - 1
  }

  const activeEntry = activeVisibleIdx >= 0 ? visibleEntries[activeVisibleIdx] : null
  const activeSrc = activeEntry?.item.src ?? ''
  const activeMediaId = activeEntry?.item.mediaId ?? null

  useEffect(() => {
    if (!isOpen || !activeSrc || !assetRepo || !tagRepo) {
      setActiveAsset(null)
      setFolderInheritedTags([])
      return
    }
    let cancelled = false
    void (async () => {
      const asset = await resolveImageAsset({
        src: activeSrc,
        mediaId: activeMediaId,
        assetRepo,
      })
      if (cancelled) return
      setActiveAsset(asset)
      if (!asset) {
        setFolderInheritedTags([])
        return
      }
      const inherited = await loadAssetFolderInheritedTags({
        asset,
        folderRepo,
        tagRepo,
        tagPropertiesMap,
      })
      if (!cancelled) setFolderInheritedTags(inherited)
    })().catch(() => {
      if (!cancelled) {
        setActiveAsset(null)
        setFolderInheritedTags([])
      }
    })
    return () => {
      cancelled = true
    }
  }, [
    isOpen,
    activeSrc,
    activeMediaId,
    assetRepo,
    folderRepo,
    tagRepo,
    tagPropertiesMap,
    externalTagVersion,
  ])

  const goPrev = useCallback(() => {
    if (visibleEntries.length <= 1 || activeVisibleIdx < 0) return
    const nextVisibleIdx =
      (activeVisibleIdx - 1 + visibleEntries.length) % visibleEntries.length
    setCurrentOriginalIndex(visibleEntries[nextVisibleIdx].originalIndex)
    setScale(1)
  }, [visibleEntries, activeVisibleIdx])

  const goNext = useCallback(() => {
    if (visibleEntries.length <= 1 || activeVisibleIdx < 0) return
    const nextVisibleIdx = (activeVisibleIdx + 1) % visibleEntries.length
    setCurrentOriginalIndex(visibleEntries[nextVisibleIdx].originalIndex)
    setScale(1)
  }, [visibleEntries, activeVisibleIdx])

  useEffect(() => {
    if (!isOpen) return

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (
        target &&
        target.closest('input, textarea, select, [contenteditable="true"]')
      ) {
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        goPrev()
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        goNext()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [isOpen, onClose, goPrev, goNext])

  if (!isOpen || typeof document === 'undefined') return null

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault()
    const delta = e.deltaY < 0 ? SCALE_STEP : -SCALE_STEP
    setScale((prev) => clampScale(prev + delta))
  }

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="图片全屏预览"
      className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-6 select-none"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      onWheel={handleWheel}
    >
      {/* 右上角控制栏：排除行内图 + 计数 + 缩放 + 关闭 */}
      <div
        className="fixed top-4 right-4 z-10 flex items-center gap-1 px-2 py-1.5 rounded-lg bg-zinc-900/90 border border-white/15 text-white shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={() => setExcludeInline((prev) => !prev)}
          className={`px-2 py-0.5 rounded text-xs transition-colors ${
            excludeInline
              ? 'bg-primary text-primary-foreground font-medium'
              : 'text-white/80 hover:bg-white/15 hover:text-white'
          }`}
          title="切换是否跳过行内小图"
        >
          排除行内图
        </button>

        <span className="px-1.5 font-mono text-xs text-white/75">
          {visibleEntries.length > 0 ? `${activeVisibleIdx + 1} / ${visibleEntries.length}` : '0 / 0'}
        </span>

        <div className="w-px h-4 bg-white/20 mx-0.5" />

        <button
          type="button"
          onClick={() => setScale((s) => clampScale(s - SCALE_STEP))}
          className="p-1 rounded hover:bg-white/15 transition-colors"
          title="缩小"
          aria-label="缩小"
        >
          <ZoomOut className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => setScale(1)}
          className="px-2 py-0.5 rounded hover:bg-white/15 font-mono text-xs min-w-[3.2rem] text-center transition-colors"
          title="点击恢复 100%"
        >
          {Math.round(scale * 100)}%
        </button>

        <button
          type="button"
          onClick={() => setScale((s) => clampScale(s + SCALE_STEP))}
          className="p-1 rounded hover:bg-white/15 transition-colors"
          title="放大"
          aria-label="放大"
        >
          <ZoomIn className="w-4 h-4" />
        </button>

        <div className="w-px h-4 bg-white/20 mx-0.5" />

        {onOpenInDatabase &&
          activeEntry &&
          (Boolean(activeEntry.item.mediaId) ||
            activeEntry.item.src.startsWith('/api/fs-file') ||
            activeEntry.item.src.startsWith('/api/assets/')) && (
            <>
              <button
                type="button"
                data-testid="lightbox-open-in-database-btn"
                onClick={() => onOpenInDatabase(activeEntry.item)}
                className="flex items-center gap-1 px-2 py-0.5 rounded hover:bg-white/15 text-xs text-cyan-300 transition-colors"
                title="在素材库中定位此图片"
              >
                <Database className="w-3.5 h-3.5" />
                <span>在素材库查看</span>
              </button>
              <div className="w-px h-4 bg-white/20 mx-0.5" />
            </>
          )}

        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded hover:bg-white/15 transition-colors"
          title="关闭 (Esc)"
          aria-label="关闭"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* 左侧上一张按钮 */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          goPrev()
        }}
        disabled={visibleEntries.length <= 1}
        className="fixed left-4 top-1/2 -translate-y-1/2 z-10 p-2.5 rounded-full bg-zinc-900/80 border border-white/15 text-white hover:bg-zinc-800 disabled:opacity-30 disabled:cursor-not-allowed transition-colors shadow-lg"
        title="上一张 (←)"
        aria-label="上一张"
      >
        <ChevronLeft className="w-6 h-6" />
      </button>

      {/* 右侧下一张按钮 */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          goNext()
        }}
        disabled={visibleEntries.length <= 1}
        className="fixed right-4 top-1/2 -translate-y-1/2 z-10 p-2.5 rounded-full bg-zinc-900/80 border border-white/15 text-white hover:bg-zinc-800 disabled:opacity-30 disabled:cursor-not-allowed transition-colors shadow-lg"
        title="下一张 (→)"
        aria-label="下一张"
      >
        <ChevronRight className="w-6 h-6" />
      </button>

      {/* 居中大图或空筛选提示 */}
      {activeEntry ? (
        <div
          className="max-w-[85vw] max-h-[85vh] flex items-center justify-center"
          onClick={(e) => e.stopPropagation()}
        >
          <img
            src={activeEntry.item.src}
            alt={activeEntry.item.alt || '预览图片'}
            style={{
              transform: `scale(${scale})`,
              transformOrigin: 'center center',
            }}
            className="max-w-[85vw] max-h-[85vh] object-contain rounded-lg shadow-2xl transition-transform duration-100 ease-out cursor-default"
            draggable={false}
          />
        </div>
      ) : (
        <div
          className="px-4 py-3 rounded-lg bg-zinc-900/90 border border-white/15 text-sm text-white/85"
          onClick={(e) => e.stopPropagation()}
        >
          当前无非行内图片，可取消“排除行内图”
        </div>
      )}

      {/* 底部标题说明与标签栏 */}
      {activeEntry &&
        (activeEntry.item.alt || activeEntry.item.isInline || (activeAsset && tagRepo)) && (
          <div
            data-testid="lightbox-bottom-bar"
            className="fixed bottom-4 left-1/2 -translate-x-1/2 max-w-[85vw] flex flex-wrap items-center justify-center gap-2 px-3 py-1.5 rounded-2xl bg-zinc-900/90 border border-white/15 text-xs text-white/90 shadow-md"
            onClick={(e) => e.stopPropagation()}
          >
            {activeEntry.item.isInline && (
              <span className="shrink-0 px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px]">
                行内图
              </span>
            )}
            {activeEntry.item.alt && (
              <span className="truncate max-w-[30vw]">{activeEntry.item.alt}</span>
            )}
            {activeAsset && tagRepo && (
              <div className="flex items-center gap-1 border-l border-white/20 pl-2">
                <EntityTagBar
                  entityType="asset"
                  entityId={activeAsset.id}
                  entityLabel={activeAsset.original_name}
                  tagRepo={tagRepo}
                  allTags={allTags ?? []}
                  presets={presets ?? []}
                  tagPropertiesMap={tagPropertiesMap ?? {}}
                  parentEffectiveTags={folderInheritedTags}
                  showInherited={true}
                  externalVersion={externalTagVersion}
                  onChanged={onAssetTagsChanged}
                  onNavigateToTag={(tagId) => {
                    onClose()
                    onNavigateToTag?.(tagId)
                  }}
                  compact
                />
              </div>
            )}
          </div>
        )}
    </div>,
    document.body
  )
}
