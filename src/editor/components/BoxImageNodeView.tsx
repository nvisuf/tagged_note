import React, { useEffect, useMemo, useRef, useState } from 'react'
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react'
import { Download, Loader2 } from 'lucide-react'
import { EntityTagBar } from '../../components/tags/EntityTagBar'
import { TagBadge } from '../../components/tags/TagBadge'
import {
  loadAssetFolderInheritedTags,
  resolveImageAsset,
} from '../../services/asset-tag-helper'
import { importImageFromUrl } from '../../services/asset-storage'
import {
  formatSpatialSourceLabel,
  type EffectiveTagInstance,
} from '../../services/tag-inheritance'
import { useAppStore } from '../../store/useAppStore'
import type { Asset, Tag } from '../../types/domain'
import { useBlockTagValuesVersion, useBoxEditorContext } from './BoxEditorContext'
import {
  collectAncestorBoxBlockIds,
  resolveAncestorBoxEffectiveTags,
} from './BoxTagList'

type ResizeDirection = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'

const RESIZE_DIRECTIONS: ResizeDirection[] = [
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right',
]
const MIN_WIDTH = 60
const MIN_HEIGHT = 40

function isHttpUrl(raw: string): boolean {
  return raw.startsWith('http://') || raw.startsWith('https://')
}

export const BoxImageNodeView: React.FC<NodeViewProps> = ({
  editor,
  node,
  getPos,
  selected,
  updateAttributes,
}) => {
  const ctx = useBoxEditorContext()
  const imgRef = useRef<HTMLImageElement | null>(null)
  const [isResizing, setIsResizing] = useState(false)
  const [draftSize, setDraftSize] = useState<{ width: number; height: number } | null>(null)
  const prevSrcRef = useRef<string>('')
  const [resolvedAsset, setResolvedAsset] = useState<Asset | null>(null)
  const [assetFolderInheritedTags, setAssetFolderInheritedTags] = useState<EffectiveTagInstance[]>(
    []
  )
  const [docRev, setDocRev] = useState(0)
  const [importing, setImporting] = useState(false)
  const [importError, setImportError] = useState<string | null>(null)

  const src = typeof node.attrs.src === 'string' ? node.attrs.src : ''
  const alt = typeof node.attrs.alt === 'string' ? node.attrs.alt : undefined
  const title = typeof node.attrs.title === 'string' ? node.attrs.title : undefined
  const mediaId = typeof node.attrs.mediaId === 'string' ? node.attrs.mediaId : null
  const attrWidth = typeof node.attrs.width === 'number' ? node.attrs.width : null
  const attrHeight = typeof node.attrs.height === 'number' ? node.attrs.height : null

  // Reset stale draft size when image src is replaced without explicit width/height
  useEffect(() => {
    if (prevSrcRef.current && prevSrcRef.current !== src && attrWidth == null && attrHeight == null) {
      setDraftSize(null)
    }
    prevSrcRef.current = src
    setImportError(null)
  }, [src, attrWidth, attrHeight])

  // Clear draft size once committed attributes match
  useEffect(() => {
    if (!isResizing) {
      setDraftSize(null)
    }
  }, [attrWidth, attrHeight, isResizing])

  // Resolve backing Asset record only while document tags are visible
  useEffect(() => {
    if (!ctx.showTags || !ctx.assetRepo) {
      setResolvedAsset(null)
      setAssetFolderInheritedTags([])
      return
    }
    let cancelled = false
    void (async () => {
      const asset = await resolveImageAsset({
        src,
        mediaId,
        assetRepo: ctx.assetRepo,
      })
      if (cancelled) return
      setResolvedAsset(asset)
      if (!asset || !ctx.showInheritedTags) {
        setAssetFolderInheritedTags([])
        return
      }
      const inherited = await loadAssetFolderInheritedTags({
        asset,
        folderRepo: ctx.folderRepo,
        tagRepo: ctx.tagRepo,
        tagPropertiesMap: ctx.tagProperties,
      })
      if (!cancelled) {
        setAssetFolderInheritedTags(inherited)
      }
    })().catch(() => {
      if (!cancelled) {
        setResolvedAsset(null)
        setAssetFolderInheritedTags([])
      }
    })

    return () => {
      cancelled = true
    }
  }, [
    ctx.showTags,
    ctx.showInheritedTags,
    ctx.assetRepo,
    ctx.folderRepo,
    ctx.tagRepo,
    ctx.tagProperties,
    ctx.assetTagVersion,
    src,
    mediaId,
  ])

  // Track enclosing box tags while both showTags & showInheritedTags are enabled
  const shouldShowBoxInherited = ctx.showTags && ctx.showInheritedTags
  useEffect(() => {
    if (!shouldShowBoxInherited) return
    const onTx = ({ transaction }: { transaction: { docChanged: boolean } }) => {
      if (transaction.docChanged) {
        setDocRev((v) => v + 1)
      }
    }
    editor.on('transaction', onTx)
    return () => {
      editor.off('transaction', onTx)
    }
  }, [editor, shouldShowBoxInherited])

  const pos = getPos()
  const ancestorBlockIds = useMemo(() => {
    if (!shouldShowBoxInherited) return []
    void docRev
    return collectAncestorBoxBlockIds(editor, pos)
  }, [shouldShowBoxInherited, editor, pos, docRev])

  const blockValuesVersion = useBlockTagValuesVersion(
    ctx.blockValuesStore,
    ancestorBlockIds,
    shouldShowBoxInherited
  )

  const boxInheritedTags: EffectiveTagInstance[] = useMemo(() => {
    if (!shouldShowBoxInherited) return []
    void docRev
    void blockValuesVersion
    return resolveAncestorBoxEffectiveTags({ editor, pos, ctx })
  }, [shouldShowBoxInherited, editor, pos, ctx, docRev, blockValuesVersion])

  const handleResizeMouseDown = (dir: ResizeDirection) => (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()
    const imgEl = imgRef.current
    if (!imgEl || !editor.isEditable) return

    const rect = imgEl.getBoundingClientRect()
    const startX = e.clientX
    const startWidth = rect.width || attrWidth || 200
    const startHeight = rect.height || attrHeight || 150
    const aspectRatio =
      imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0
        ? imgEl.naturalWidth / imgEl.naturalHeight
        : startWidth / Math.max(1, startHeight)

    const isLeft = dir === 'top-left' || dir === 'bottom-left'
    let latestSize = { width: Math.round(startWidth), height: Math.round(startHeight) }
    setIsResizing(true)
    setDraftSize(latestSize)

    const onMouseMove = (moveEvent: MouseEvent) => {
      const dx = isLeft ? startX - moveEvent.clientX : moveEvent.clientX - startX
      let nextWidth = Math.max(MIN_WIDTH, startWidth + dx)
      let nextHeight = nextWidth / aspectRatio
      if (nextHeight < MIN_HEIGHT) {
        nextHeight = MIN_HEIGHT
        nextWidth = nextHeight * aspectRatio
      }
      latestSize = {
        width: Math.round(nextWidth),
        height: Math.round(nextHeight),
      }
      setDraftSize(latestSize)
    }

    const onMouseUp = () => {
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('mouseup', onMouseUp)
      setIsResizing(false)
      updateAttributes({ width: latestSize.width, height: latestSize.height })
    }

    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('mouseup', onMouseUp)
  }

  const handleSaveExternalToLibrary = async () => {
    if (!isHttpUrl(src) || importing) return
    setImporting(true)
    setImportError(null)
    const targetFolderId = useAppStore.getState().editorImageUploadFolderId
    const res = await importImageFromUrl(src, { targetFolderId })
    setImporting(false)
    if (!res.ok) {
      setImportError(res.error)
      return
    }
    updateAttributes({
      src: res.asset.src,
      mediaId: res.asset.mediaId,
      alt: alt || res.asset.originalName,
    })
    ctx.onAssetTagsChanged?.()
    if (res.asset.matched) {
      ctx.onNotifyHint?.('已识别素材库原图（直接引用，未重复拷贝）')
    } else {
      ctx.onNotifyHint?.('已转存到本机素材库，现在可直接打标')
    }
  }

  const displayWidth = draftSize?.width ?? attrWidth
  const displayHeight = draftSize?.height ?? attrHeight
  const imgStyle: React.CSSProperties = {
    ...(displayWidth != null ? { width: `${displayWidth}px` } : {}),
    ...(displayHeight != null ? { height: `${displayHeight}px` } : {}),
  }

  const fallbackTag = (tagId: string): Tag =>
    ctx.tagDefinitions[tagId] || {
      id: tagId,
      name: tagId,
      color: '#8b5cf6',
      created_at: 0,
      updated_at: 0,
      deleted_at: null,
    }

  const isExternalHttp = isHttpUrl(src)

  return (
    <NodeViewWrapper
      data-resize-container=""
      data-node="image"
      data-resize-state={isResizing ? 'true' : 'false'}
      className="flex flex-col items-start"
    >
      {ctx.showTags && (
        <div
          contentEditable={false}
          data-image-tag-bar="true"
          style={{ userSelect: 'none' }}
          className="mb-1 flex flex-wrap items-center gap-1 select-none text-[11px] max-w-full"
        >
          {resolvedAsset && ctx.tagRepo ? (
            <EntityTagBar
              entityType="asset"
              entityId={resolvedAsset.id}
              entityLabel={resolvedAsset.original_name}
              tagRepo={ctx.tagRepo}
              allTags={ctx.allTags}
              presets={ctx.presets}
              tagPropertiesMap={ctx.tagProperties}
              parentEffectiveTags={assetFolderInheritedTags}
              extraInheritedTags={ctx.showInheritedTags ? boxInheritedTags : []}
              allowOverrideInherited={true}
              externalVersion={ctx.assetTagVersion}
              showInherited={ctx.showInheritedTags}
              onChanged={ctx.onAssetTagsChanged}
              onNavigateToTag={ctx.onNavigateToTag}
              compact
            />
          ) : (
            <>
              {ctx.showInheritedTags &&
                boxInheritedTags.map((item) => (
                  <TagBadge
                    key={`ext-img-inherited-${item.source.entityType}-${item.source.entityId}-${item.tagId}::${item.instanceId}`}
                    tag={fallbackTag(item.tagId)}
                    presetId={item.presetId}
                    properties={ctx.tagProperties[item.tagId] || []}
                    values={item.values}
                    presets={ctx.presets}
                    allTags={ctx.allTags}
                    onNavigateToTag={ctx.onNavigateToTag}
                    inherited
                    inheritedSourceLabel={formatSpatialSourceLabel(
                      item.inheritedFrom ?? item.source
                    )}
                  />
                ))}
              <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-muted text-muted-foreground text-[10px]">
                {isExternalHttp ? '外链图' : '未入库图片'}
              </span>
              {isExternalHttp && ctx.assetRepo && (
                <button
                  type="button"
                  disabled={importing}
                  onMouseDown={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                  }}
                  onClick={(e) => {
                    e.stopPropagation()
                    void handleSaveExternalToLibrary()
                  }}
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-dashed border-border/80 text-[10px] text-sky-600 dark:text-sky-400 hover:bg-accent transition-colors disabled:opacity-50"
                  title="下载到本机素材库后即可直接打标"
                >
                  {importing ? (
                    <Loader2 className="w-2.5 h-2.5 animate-spin" />
                  ) : (
                    <Download className="w-2.5 h-2.5" />
                  )}
                  <span>转存可打标</span>
                </button>
              )}
              {importError && (
                <span className="text-[10px] text-destructive">{importError}</span>
              )}
            </>
          )}
        </div>
      )}

      <div
        data-resize-wrapper=""
        className={selected ? 'ring-2 ring-primary/50 rounded' : undefined}
        style={{ position: 'relative', display: 'inline-block', maxWidth: '100%' }}
      >
        <img
          ref={imgRef}
          src={src}
          alt={alt}
          title={title}
          data-media-id={mediaId ?? undefined}
          draggable={false}
          style={imgStyle}
          className="rounded max-w-full block"
        />
        {isExternalHttp && ctx.assetRepo && editor.isEditable && (
          <button
            type="button"
            contentEditable={false}
            data-external-image-download="true"
            data-testid="external-image-download-badge"
            disabled={importing}
            title="外链图片：点击下载到素材库"
            onMouseDown={(e) => {
              e.preventDefault()
              e.stopPropagation()
            }}
            onClick={(e) => {
              e.preventDefault()
              e.stopPropagation()
              void handleSaveExternalToLibrary()
            }}
            className="absolute top-2 right-2 z-10 inline-flex items-center gap-1 rounded-md border border-white/15 bg-black/65 hover:bg-black/80 px-1.5 py-0.5 text-[10px] text-white backdrop-blur-sm shadow-sm transition-colors disabled:opacity-60 select-none"
          >
            {importing ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Download className="w-3 h-3" />
            )}
            <span>{importing ? '下载中...' : '外链'}</span>
          </button>
        )}
        {editor.isEditable &&
          RESIZE_DIRECTIONS.map((dir) => (
            <div
              key={dir}
              data-resize-handle={dir}
              contentEditable={false}
              onMouseDown={handleResizeMouseDown(dir)}
              style={{ position: 'absolute' }}
            />
          ))}
      </div>
      {!ctx.showTags && importError && (
        <span className="mt-1 text-[10px] text-destructive">{importError}</span>
      )}
    </NodeViewWrapper>
  )
}
