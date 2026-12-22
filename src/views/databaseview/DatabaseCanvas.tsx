import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { FileText, Folder as FolderIcon, FolderOpen, HardDrive, Star } from 'lucide-react'
import { Badge, Button } from '@/components/ui'
import type { DatabaseCardDisplayOptions, DatabaseEntityScope } from '../../store/useAppStore'
import type { Asset, Document, Folder, Tag } from '../../types/domain'
import { BROWSER_IMAGE_EXTS, getAssetPreviewUrl } from '../../services/asset-media-url'
import {
  formatBytes,
  getAssetDimensions,
  getAssetKindIcon,
  MASONRY_GAP,
  type LiveDimensionsMap,
} from './database-utils'
import {
  computeVirtualLayout,
  findIntersectingVirtualItems,
  getVisibleVirtualItems,
  VIRTUAL_OVERSCAN_PX,
  type VirtualLayoutItem,
  type VirtualLayoutResult,
} from './virtual-layout'

interface DatabaseCanvasProps {
  viewMode: 'masonry' | 'grid' | 'list'
  entityScope: DatabaseEntityScope
  zoomSize: number
  onZoomChange: (nextSize: number) => void
  cardDisplayOptions: DatabaseCardDisplayOptions
  rootsCount: number
  resetScrollKey: string
  displayAssets: Asset[]
  filteredDocuments: Document[]
  visibleChildFolders: Folder[]
  visibleChildDocFolders: Folder[]
  docFolderById: Map<string, Folder>
  assetTagsMap: Record<string, Tag[]>
  liveDimensionsMap: LiveDimensionsMap
  selectedAssetIds: string[]
  setSelectedAssetIds: React.Dispatch<React.SetStateAction<string[]>>
  selectedIdSet: Set<string>
  selectedDocIdSet: Set<string>
  selectedFolderIds: string[]
  setSelectedFolderIds: React.Dispatch<React.SetStateAction<string[]>>
  selectedFolderIdSet: Set<string>
  focusedDatabaseAssetId: string | null
  onFocusAssetFound: (assetId: string) => void
  onVisibleAssetIdsChange: (assetIds: string[]) => void
  onAssetClick: (e: React.MouseEvent, asset: Asset) => void
  onAssetDragStart: (e: React.DragEvent, asset: Asset) => void
  onAssetContextMenu: (e: React.MouseEvent, asset: Asset) => void
  onOpenLightbox: (asset: Asset) => void
  onImageLoaded: (asset: Asset, img: HTMLImageElement) => void
  onFolderClick: (e: React.MouseEvent, folder: Folder, list: Folder[]) => void
  onFolderContextMenu: (e: React.MouseEvent, folder: Folder) => void
  onOpenSyncedFolder: (folder: Folder) => void
  onOpenDocFolder: (folderId: string) => void
  onDropAssetsOnFolder: (assetIds: string[], targetFolder: Folder) => void
  onDocumentClick: (e: React.MouseEvent, doc: Document, allowMulti: boolean) => void
  onDocumentContextMenu: (e: React.MouseEvent, doc: Document) => void
  onNavigateToDocument?: (documentId: string) => void
  onClearSelection: () => void
  onOpenMountDialog: () => void
}

export const DatabaseCanvas: React.FC<DatabaseCanvasProps> = ({
  viewMode,
  entityScope,
  zoomSize,
  onZoomChange,
  cardDisplayOptions,
  rootsCount,
  resetScrollKey,
  displayAssets,
  filteredDocuments,
  visibleChildFolders,
  visibleChildDocFolders,
  docFolderById,
  assetTagsMap,
  liveDimensionsMap,
  selectedAssetIds,
  setSelectedAssetIds,
  selectedIdSet,
  selectedDocIdSet,
  selectedFolderIds,
  setSelectedFolderIds,
  selectedFolderIdSet,
  focusedDatabaseAssetId,
  onFocusAssetFound,
  onVisibleAssetIdsChange,
  onAssetClick,
  onAssetDragStart,
  onAssetContextMenu,
  onOpenLightbox,
  onImageLoaded,
  onFolderClick,
  onFolderContextMenu,
  onOpenSyncedFolder,
  onOpenDocFolder,
  onDropAssetsOnFolder,
  onDocumentClick,
  onDocumentContextMenu,
  onNavigateToDocument,
  onClearSelection,
  onOpenMountDialog,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const assetsContainerRef = useRef<HTMLDivElement>(null)
  const foldersSectionRef = useRef<HTMLDivElement>(null)
  const suppressNextBackgroundClickRef = useRef(false)
  const scrollRafRef = useRef<number | null>(null)
  const pendingScrollRatioRef = useRef<number | null>(null)
  const prevZoomRef = useRef(zoomSize)
  const prevTotalHeightRef = useRef(0)
  const lastReportedVisibleIdsRef = useRef<string[]>([])

  const [canvasWidth, setCanvasWidth] = useState(960)
  const [viewportHeight, setViewportHeight] = useState(800)
  const [scrollTop, setScrollTop] = useState(0)
  const [assetsTopOffset, setAssetsTopOffset] = useState(0)
  const [folderDropTargetId, setFolderDropTargetId] = useState<string | null>(null)
  const [lassoRect, setLassoRect] = useState<{
    left: number
    top: number
    width: number
    height: number
  } | null>(null)

  const virtualLayoutRef = useRef<VirtualLayoutResult>({
    items: [],
    totalHeight: 0,
    colCount: 1,
    colWidth: 240,
  })

  useEffect(() => {
    const el = scrollContainerRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const updateSize = () => {
      const w = el.clientWidth
      const h = el.clientHeight
      if (w > 0) setCanvasWidth(w)
      if (h > 0) setViewportHeight(h)
      if (assetsContainerRef.current) {
        setAssetsTopOffset(assetsContainerRef.current.offsetTop)
      }
    }
    updateSize()
    const obs = new ResizeObserver(() => updateSize())
    obs.observe(el)
    if (foldersSectionRef.current) {
      obs.observe(foldersSectionRef.current)
    }
    return () => obs.disconnect()
  }, [])

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(scrollRafRef.current)
      }
    }
  }, [])

  const handleCanvasScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const nextScrollTop = e.currentTarget.scrollTop
    if (typeof requestAnimationFrame !== 'function') {
      setScrollTop(nextScrollTop)
      return
    }
    if (scrollRafRef.current !== null) {
      cancelAnimationFrame(scrollRafRef.current)
    }
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null
      setScrollTop(nextScrollTop)
    })
  }, [])

  useEffect(() => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0
    }
    setScrollTop(0)
  }, [resetScrollKey])

  const innerCanvasWidth = Math.max(240, canvasWidth - 24)
  const virtualLayout = useMemo(
    () =>
      computeVirtualLayout({
        assets: displayAssets,
        viewMode,
        containerWidth: innerCanvasWidth,
        zoomSize,
        gap: MASONRY_GAP,
        displayOptions: cardDisplayOptions,
        liveDimensionsMap,
        assetTagsMap,
      }),
    [
      displayAssets,
      viewMode,
      innerCanvasWidth,
      zoomSize,
      cardDisplayOptions,
      liveDimensionsMap,
      assetTagsMap,
    ]
  )
  virtualLayoutRef.current = virtualLayout

  useLayoutEffect(() => {
    if (assetsContainerRef.current) {
      setAssetsTopOffset(assetsContainerRef.current.offsetTop)
    } else {
      setAssetsTopOffset(0)
    }
  }, [visibleChildFolders.length, viewMode, canvasWidth])

  // Preserve relative scroll position when zoom changes
  useLayoutEffect(() => {
    if (prevZoomRef.current !== zoomSize) {
      prevZoomRef.current = zoomSize
      if (
        scrollContainerRef.current &&
        scrollContainerRef.current.scrollTop > 0 &&
        prevTotalHeightRef.current > 0
      ) {
        pendingScrollRatioRef.current =
          Math.max(0, scrollContainerRef.current.scrollTop - assetsTopOffset) /
          prevTotalHeightRef.current
      }
    }
    prevTotalHeightRef.current = virtualLayout.totalHeight
  }, [zoomSize, virtualLayout.totalHeight, assetsTopOffset])

  useLayoutEffect(() => {
    if (pendingScrollRatioRef.current === null || !scrollContainerRef.current) return
    const ratio = pendingScrollRatioRef.current
    pendingScrollRatioRef.current = null
    const nextTop = Math.round(assetsTopOffset + ratio * virtualLayout.totalHeight)
    scrollContainerRef.current.scrollTop = nextTop
    setScrollTop(nextTop)
  }, [virtualLayout.totalHeight, assetsTopOffset])

  const effectiveScrollTop = Math.max(0, scrollTop - assetsTopOffset)
  const visibleVirtualItems = useMemo(
    () =>
      getVisibleVirtualItems(
        virtualLayout.items,
        effectiveScrollTop,
        viewportHeight,
        VIRTUAL_OVERSCAN_PX
      ),
    [virtualLayout.items, effectiveScrollTop, viewportHeight]
  )

  useEffect(() => {
    const nextIds = visibleVirtualItems.map((it) => it.asset.id)
    const prevIds = lastReportedVisibleIdsRef.current
    if (prevIds.length === nextIds.length && prevIds.every((id, i) => id === nextIds[i])) {
      return
    }
    lastReportedVisibleIdsRef.current = nextIds
    onVisibleAssetIdsChange(nextIds)
  }, [visibleVirtualItems, onVisibleAssetIdsChange])

  // Focus & scroll to an asset when jumped from editor Lightbox
  useEffect(() => {
    if (!focusedDatabaseAssetId) return
    const targetItem = virtualLayout.items.find((it) => it.asset.id === focusedDatabaseAssetId)
    if (!targetItem) return
    onFocusAssetFound(focusedDatabaseAssetId)
    if (scrollContainerRef.current) {
      const nextTop = Math.max(0, assetsTopOffset + targetItem.top - 40)
      scrollContainerRef.current.scrollTop = nextTop
      setScrollTop(nextTop)
    }
  }, [focusedDatabaseAssetId, virtualLayout.items, assetsTopOffset, onFocusAssetFound])

  const handleFolderDrop = (e: React.DragEvent, targetFolder: Folder) => {
    e.preventDefault()
    e.stopPropagation()
    setFolderDropTargetId(null)
    const raw = e.dataTransfer?.getData('application/x-tagged-note-tree')
    if (!raw) return
    try {
      const parsed = JSON.parse(raw)
      if (parsed?.type === 'asset' && Array.isArray(parsed.assetIds) && parsed.assetIds.length > 0) {
        onDropAssetsOnFolder(parsed.assetIds, targetFolder)
      }
    } catch {
      // Ignore malformed drop payload
    }
  }

  const handleCanvasMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    const targetEl = e.target as HTMLElement | null
    if (!targetEl) return
    if (
      targetEl.closest('[data-asset-card-id]') ||
      targetEl.closest('[data-folder-card-id]') ||
      targetEl.closest('button, input, select, textarea, a')
    ) {
      return
    }

    const startX = e.clientX
    const startY = e.clientY
    const additive = e.ctrlKey || e.metaKey
    const initialIds = additive ? [...selectedAssetIds] : []
    const initialFolderIds = additive ? [...selectedFolderIds] : []
    let didDrag = false

    const handleMove = (moveEvent: MouseEvent) => {
      const dx = moveEvent.clientX - startX
      const dy = moveEvent.clientY - startY
      if (!didDrag && Math.hypot(dx, dy) < 4) return
      didDrag = true
      suppressNextBackgroundClickRef.current = true

      const rect = {
        left: Math.min(startX, moveEvent.clientX),
        top: Math.min(startY, moveEvent.clientY),
        width: Math.abs(dx),
        height: Math.abs(dy),
      }
      setLassoRect(rect)

      let hitIds: string[] = []
      const assetsEl = assetsContainerRef.current
      if (assetsEl) {
        const assetsRect = assetsEl.getBoundingClientRect()
        hitIds = findIntersectingVirtualItems(virtualLayoutRef.current.items, {
          left: rect.left - assetsRect.left,
          top: rect.top - assetsRect.top,
          right: rect.left + rect.width - assetsRect.left,
          bottom: rect.top + rect.height - assetsRect.top,
        })
      }

      const hitFolderIds: string[] = []
      const foldersEl = foldersSectionRef.current
      if (foldersEl) {
        const rectRight = rect.left + rect.width
        const rectBottom = rect.top + rect.height
        foldersEl.querySelectorAll('[data-folder-card-id]').forEach((card) => {
          const id = card.getAttribute('data-folder-card-id')
          if (!id) return
          const cr = card.getBoundingClientRect()
          if (cr.left < rectRight && cr.right > rect.left && cr.top < rectBottom && cr.bottom > rect.top) {
            hitFolderIds.push(id)
          }
        })
      }

      setSelectedAssetIds(additive ? Array.from(new Set([...initialIds, ...hitIds])) : hitIds)
      setSelectedFolderIds(
        additive ? Array.from(new Set([...initialFolderIds, ...hitFolderIds])) : hitFolderIds
      )
    }

    const handleUp = () => {
      window.removeEventListener('mousemove', handleMove)
      window.removeEventListener('mouseup', handleUp)
      setLassoRect(null)
    }

    window.addEventListener('mousemove', handleMove)
    window.addEventListener('mouseup', handleUp)
  }

  const handleCanvasWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!e.ctrlKey && !e.metaKey) return
    e.preventDefault()
    const step = e.deltaY < 0 ? 20 : -20
    onZoomChange(zoomSize + step)
  }

  const renderSyncedFolderCard = (folder: Folder, isList: boolean) => {
    const isDropOver = folderDropTargetId === folder.id
    const isFolderSelected = selectedFolderIdSet.has(folder.id)
    const stateClass = isList
      ? isDropOver
        ? 'bg-blue-500/15 ring-1 ring-blue-500'
        : isFolderSelected
        ? 'bg-cyan-500/15 ring-2 ring-cyan-500 text-foreground'
        : 'hover:bg-accent/50 text-foreground'
      : isDropOver
      ? 'bg-blue-500/15 border-blue-500 ring-2 ring-blue-500'
      : isFolderSelected
      ? 'bg-cyan-500/15 border-cyan-500 ring-2 ring-cyan-500'
      : 'bg-card/80 border-border/60 hover:bg-accent/50 hover:border-border'

    return (
      <div
        key={folder.id}
        data-testid={`database-folder-card-${folder.id}`}
        data-folder-card-id={folder.id}
        data-selected={isFolderSelected ? 'true' : 'false'}
        onClick={(e) => onFolderClick(e, folder, visibleChildFolders)}
        onDoubleClick={(e) => {
          e.stopPropagation()
          onOpenSyncedFolder(folder)
        }}
        onContextMenu={(e) => onFolderContextMenu(e, folder)}
        onDragOver={(e) => {
          e.preventDefault()
          e.stopPropagation()
          if (folderDropTargetId !== folder.id) setFolderDropTargetId(folder.id)
        }}
        onDragLeave={() => {
          if (folderDropTargetId === folder.id) setFolderDropTargetId(null)
        }}
        onDrop={(e) => handleFolderDrop(e, folder)}
        title={isList ? undefined : `${folder.name}（双击打开，支持拖入文件）`}
        className={`flex items-center text-xs cursor-pointer transition-colors ${
          isList ? 'gap-2.5 px-2.5 py-1.5 rounded-md' : 'gap-2 px-2.5 py-2 rounded-lg border'
        } ${stateClass}`}
      >
        <FolderIcon className="w-4 h-4 text-cyan-500 shrink-0" />
        <span
          className={`font-medium truncate ${isList ? 'flex-1' : 'text-foreground/90'}`}
        >
          {folder.name}
        </span>
        {isList && <span className="text-[11px] text-muted-foreground">文件夹</span>}
      </div>
    )
  }

  const renderCardMetaOverlay = (asset: Asset) => {
    const { showName, showDimensions, showTags, showRating, showAnnotation } = cardDisplayOptions
    if (!showName && !showDimensions && !showTags && !showRating && !showAnnotation) return null

    const assetTags = assetTagsMap[asset.id] || []
    const dims = getAssetDimensions(asset, liveDimensionsMap)
    const sizeText = `${(asset.ext || 'file').toUpperCase()} · ${formatBytes(asset.size_bytes)}`

    return (
      <div className="px-2 py-1.5 space-y-1 bg-card/95 border-t border-border/40">
        {(showName || showRating) && (
          <div className="flex items-center justify-between gap-1.5">
            {showName && (
              <span className="text-[11px] font-medium text-foreground truncate" title={asset.original_name}>
                {asset.original_name}
              </span>
            )}
            {showRating && asset.rating > 0 && (
              <span className="inline-flex items-center gap-0.5 text-[10px] text-amber-400 shrink-0 font-mono">
                <Star className="w-2.5 h-2.5 fill-amber-400" />
                {asset.rating}/10
              </span>
            )}
          </div>
        )}
        {showDimensions && (
          <div className="text-[10px] text-muted-foreground font-mono" data-testid={`card-dims-${asset.id}`}>
            {dims ? `${dims.width}×${dims.height} · ${sizeText}` : sizeText}
          </div>
        )}
        {showTags && assetTags.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {assetTags.slice(0, 4).map((t) => (
              <span
                key={t.id}
                className="inline-flex items-center px-1.5 py-0 rounded text-[10px] bg-accent text-accent-foreground"
              >
                {t.name}
              </span>
            ))}
            {assetTags.length > 4 && (
              <span className="text-[10px] text-muted-foreground">+{assetTags.length - 4}</span>
            )}
          </div>
        )}
        {showAnnotation && asset.annotation && (
          <p className="text-[10px] text-muted-foreground line-clamp-2">{asset.annotation}</p>
        )}
      </div>
    )
  }

  const renderVisualAssetCard = (item: VirtualLayoutItem, isSquareGrid: boolean) => {
    const { asset, left, top, width, height, mediaHeight } = item
    const isSelected = selectedIdSet.has(asset.id)
    const isImg = !asset.missing_at && BROWSER_IMAGE_EXTS.has(asset.ext.toLowerCase())
    const preview = getAssetPreviewUrl(asset, isSquareGrid ? Math.round(width) : zoomSize)

    return (
      <div
        key={asset.id}
        data-testid={`asset-item-${asset.id}`}
        data-asset-card-id={asset.id}
        data-selected={isSelected ? 'true' : 'false'}
        draggable
        onDragStart={(e) => onAssetDragStart(e, asset)}
        onClick={(e) => onAssetClick(e, asset)}
        onDoubleClick={(e) => {
          e.stopPropagation()
          if (isImg) onOpenLightbox(asset)
        }}
        onContextMenu={(e) => onAssetContextMenu(e, asset)}
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          width: `${width}px`,
          height: `${height}px`,
          transform: `translate3d(${left}px, ${top}px, 0)`,
        }}
        className={`group flex flex-col rounded-lg overflow-hidden border bg-card cursor-pointer transition-colors ${
          isSelected
            ? 'ring-2 ring-blue-500 border-blue-500'
            : 'border-border/50 hover:border-border'
        }`}
      >
        <div
          style={{ height: `${mediaHeight}px` }}
          className="w-full shrink-0 bg-muted/40 flex items-center justify-center overflow-hidden"
        >
          {isImg ? (
            <img
              src={preview.url}
              alt={asset.original_name}
              loading="lazy"
              decoding="async"
              onLoad={(e) => {
                if (!preview.isThumbnail) onImageLoaded(asset, e.currentTarget)
              }}
              className="w-full h-full object-cover block"
            />
          ) : (
            <div className="flex flex-col items-center gap-1 text-muted-foreground p-2">
              {getAssetKindIcon(asset.asset_kind, 'w-7 h-7')}
              <span className="text-[10px] font-mono uppercase truncate max-w-full">
                {isSquareGrid ? asset.ext || asset.asset_kind : asset.original_name}
              </span>
            </div>
          )}
        </div>
        {renderCardMetaOverlay(asset)}
      </div>
    )
  }

  return (
    <div className="relative flex-1 flex flex-col min-w-0 overflow-hidden" onWheel={handleCanvasWheel}>
      <div
        ref={scrollContainerRef}
        data-testid="database-canvas"
        onScroll={handleCanvasScroll}
        onMouseDown={handleCanvasMouseDown}
        onClick={() => {
          if (suppressNextBackgroundClickRef.current) {
            suppressNextBackgroundClickRef.current = false
            return
          }
          onClearSelection()
        }}
        className="relative flex-1 overflow-y-auto p-3 select-none space-y-3"
      >
        {visibleChildFolders.length === 0 &&
        visibleChildDocFolders.length === 0 &&
        displayAssets.length === 0 &&
        filteredDocuments.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center text-muted-foreground gap-2 p-8">
            <FolderOpen className="w-10 h-10 opacity-25" />
            <p className="text-sm font-medium">
              {rootsCount === 0 ? '尚未挂载本地素材文件夹' : '当前条件下暂无内容'}
            </p>
            {rootsCount === 0 && (
              <Button
                size="sm"
                variant="outline"
                onClick={onOpenMountDialog}
                className="mt-1 gap-1.5 text-xs"
              >
                <HardDrive className="w-3.5 h-3.5 text-cyan-500" />
                挂载本地文件夹
              </Button>
            )}
          </div>
        ) : (
          <>
            {entityScope === 'documents' && (
              <div className="space-y-3">
                {visibleChildDocFolders.length > 0 && (
                  <div
                    className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-2"
                    data-testid="database-doc-folders"
                  >
                    {visibleChildDocFolders.map((folder) => {
                      const isFolderSelected = selectedFolderIdSet.has(folder.id)
                      return (
                        <div
                          key={folder.id}
                          data-testid={`database-doc-folder-card-${folder.id}`}
                          data-folder-card-id={folder.id}
                          data-selected={isFolderSelected ? 'true' : 'false'}
                          onClick={(e) => onFolderClick(e, folder, visibleChildDocFolders)}
                          onDoubleClick={(e) => {
                            e.stopPropagation()
                            onOpenDocFolder(folder.id)
                          }}
                          className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border text-xs cursor-pointer transition-colors ${
                            isFolderSelected
                              ? 'ring-2 ring-amber-500 border-amber-500 bg-amber-500/15'
                              : 'border-border/60 bg-card/80 hover:bg-accent/50'
                          }`}
                        >
                          <FolderIcon className="w-4 h-4 text-amber-500 shrink-0" />
                          <span className="truncate font-medium">{folder.name}</span>
                        </div>
                      )
                    })}
                  </div>
                )}

                {filteredDocuments.length > 0 && (
                  <div
                    data-testid="database-documents-list"
                    className={
                      viewMode === 'list'
                        ? 'space-y-1'
                        : 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5'
                    }
                  >
                    {filteredDocuments.map((doc) => {
                      const isDocSelected = selectedDocIdSet.has(doc.id)
                      const folderLabel = doc.folder_id
                        ? docFolderById.get(doc.folder_id)?.name ?? ''
                        : '根目录'
                      return (
                        <div
                          key={doc.id}
                          data-testid={`database-doc-item-${doc.id}`}
                          data-selected={isDocSelected ? 'true' : 'false'}
                          onClick={(e) => onDocumentClick(e, doc, true)}
                          onDoubleClick={(e) => {
                            e.stopPropagation()
                            onNavigateToDocument?.(doc.id)
                          }}
                          onContextMenu={(e) => onDocumentContextMenu(e, doc)}
                          className={`flex items-center gap-2.5 px-3 py-2.5 rounded-lg border text-xs cursor-pointer transition-colors ${
                            isDocSelected
                              ? 'ring-2 ring-blue-500 border-blue-500 bg-card'
                              : 'bg-card/80 border-border/60 hover:bg-accent/40'
                          }`}
                        >
                          <FileText className="w-4 h-4 text-blue-500 shrink-0" />
                          <div className="min-w-0 flex-1">
                            <div className="font-medium truncate text-foreground">
                              {doc.title || '无标题文档'}
                            </div>
                            <div className="text-[10px] text-muted-foreground truncate">
                              {folderLabel} · {new Date(doc.updated_at).toLocaleDateString()}
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )}

            {entityScope === 'all' && filteredDocuments.length > 0 && (
              <div className="space-y-1.5" data-testid="database-all-docs-strip">
                <div className="text-[11px] font-medium text-muted-foreground">
                  匹配文档 ({filteredDocuments.length})
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2">
                  {filteredDocuments.slice(0, 15).map((doc) => {
                    const isDocSelected = selectedDocIdSet.has(doc.id)
                    return (
                      <div
                        key={doc.id}
                        data-testid={`database-doc-item-${doc.id}`}
                        data-selected={isDocSelected ? 'true' : 'false'}
                        onClick={(e) => onDocumentClick(e, doc, false)}
                        onDoubleClick={(e) => {
                          e.stopPropagation()
                          onNavigateToDocument?.(doc.id)
                        }}
                        onContextMenu={(e) => onDocumentContextMenu(e, doc)}
                        className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border text-xs cursor-pointer transition-colors ${
                          isDocSelected
                            ? 'ring-2 ring-blue-500 border-blue-500 bg-card'
                            : 'bg-card/80 border-border/60 hover:bg-accent/40'
                        }`}
                      >
                        <FileText className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                        <span className="truncate font-medium">{doc.title || '无标题文档'}</span>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {entityScope !== 'documents' && visibleChildFolders.length > 0 && (
              <div ref={foldersSectionRef} data-testid="database-center-folders">
                {viewMode === 'list' ? (
                  <div className="space-y-0.5 mb-1">
                    {visibleChildFolders.map((folder) => renderSyncedFolderCard(folder, true))}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-2">
                    {visibleChildFolders.map((folder) => renderSyncedFolderCard(folder, false))}
                  </div>
                )}
              </div>
            )}

            {displayAssets.length > 0 && (
              <div
                ref={assetsContainerRef}
                data-testid={
                  viewMode === 'list'
                    ? 'database-list-view'
                    : viewMode === 'grid'
                    ? 'database-grid-view'
                    : 'database-masonry-view'
                }
                className="relative w-full"
                style={{ height: `${virtualLayout.totalHeight}px` }}
              >
                {viewMode === 'list'
                  ? visibleVirtualItems.map((item) => {
                      const { asset, left, top, width, height } = item
                      const isSelected = selectedIdSet.has(asset.id)
                      const isImg =
                        !asset.missing_at && BROWSER_IMAGE_EXTS.has(asset.ext.toLowerCase())
                      const listPreview = getAssetPreviewUrl(asset, 48)
                      const assetTags = assetTagsMap[asset.id] || []
                      const dims = getAssetDimensions(asset, liveDimensionsMap)
                      return (
                        <div
                          key={asset.id}
                          data-testid={`asset-item-${asset.id}`}
                          data-asset-card-id={asset.id}
                          data-selected={isSelected ? 'true' : 'false'}
                          draggable
                          onDragStart={(e) => onAssetDragStart(e, asset)}
                          onClick={(e) => onAssetClick(e, asset)}
                          onDoubleClick={(e) => {
                            e.stopPropagation()
                            if (isImg) onOpenLightbox(asset)
                          }}
                          onContextMenu={(e) => onAssetContextMenu(e, asset)}
                          style={{
                            position: 'absolute',
                            left: 0,
                            top: 0,
                            width: `${width}px`,
                            height: `${height}px`,
                            transform: `translate3d(${left}px, ${top}px, 0)`,
                          }}
                          className={`flex items-center gap-2.5 px-2.5 py-1.5 rounded-md text-xs cursor-pointer transition-colors border ${
                            isSelected
                              ? 'border-blue-500 ring-1 ring-blue-500 bg-card text-foreground'
                              : 'border-transparent hover:bg-accent/50 text-foreground/90'
                          }`}
                        >
                          <div className="w-7 h-7 rounded bg-muted/50 flex items-center justify-center overflow-hidden shrink-0">
                            {isImg ? (
                              <img
                                src={listPreview.url}
                                alt={asset.original_name}
                                loading="lazy"
                                decoding="async"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              getAssetKindIcon(asset.asset_kind, 'w-3.5 h-3.5')
                            )}
                          </div>
                          <span className="font-medium truncate flex-1 min-w-0">
                            {asset.original_name}
                          </span>
                          {dims && (
                            <span className="hidden lg:inline text-[10px] text-muted-foreground font-mono shrink-0">
                              {dims.width}×{dims.height}
                            </span>
                          )}
                          {assetTags.length > 0 && (
                            <div className="hidden md:flex items-center gap-1 shrink-0">
                              {assetTags.slice(0, 3).map((t) => (
                                <Badge
                                  key={t.id}
                                  variant="muted"
                                  size="sm"
                                  className="text-[10px] px-1.5 py-0"
                                >
                                  {t.name}
                                </Badge>
                              ))}
                            </div>
                          )}
                          {asset.rating > 0 && (
                            <span className="inline-flex items-center gap-0.5 text-[11px] text-amber-400 shrink-0 font-mono">
                              <Star className="w-3 h-3 fill-amber-400" />
                              {asset.rating}/10
                            </span>
                          )}
                          <span className="text-[11px] text-muted-foreground font-mono uppercase w-12 text-right shrink-0">
                            {asset.ext || 'file'}
                          </span>
                          <span className="text-[11px] text-muted-foreground font-mono w-16 text-right shrink-0">
                            {formatBytes(asset.size_bytes)}
                          </span>
                        </div>
                      )
                    })
                  : visibleVirtualItems.map((item) =>
                      renderVisualAssetCard(item, viewMode === 'grid')
                    )}
              </div>
            )}
          </>
        )}
      </div>

      {/* Lasso Selection Overlay */}
      {lassoRect && (
        <div
          data-testid="database-lasso-box"
          style={{
            left: `${lassoRect.left}px`,
            top: `${lassoRect.top}px`,
            width: `${lassoRect.width}px`,
            height: `${lassoRect.height}px`,
          }}
          className="fixed z-40 pointer-events-none border border-blue-500 bg-blue-500/15 rounded-[2px]"
        />
      )}
    </div>
  )
}
