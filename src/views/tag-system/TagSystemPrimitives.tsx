import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Crop,
  Folder as FolderIcon,
  FolderOpen,
  Image as ImageIcon,
  Network,
  RotateCcw,
  Search,
  X,
} from 'lucide-react'
import {
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui'
import { useAppStore } from '../../store/useAppStore'
import type { Asset, Folder, Tag, TagPreset } from '../../types/domain'
import type { AppRepositories } from '../../db/database-service'
import type { AssetRepository } from '../../db/repositories/asset-repo'
import type { FolderRepository } from '../../db/repositories/folder-repo'
import type { MaybeAsyncRepo } from '../../db/rpc-client'
import { getAssetPreviewUrl } from '../../services/asset-media-url'
import {
  DatabaseView,
  type DatabaseTabViewPatch,
  type DatabaseViewProps,
} from '../databaseview/DatabaseView'
import {
  DEFAULT_IMAGE_CROP,
  getAssetImageUrl,
  getCardAvatarFrameClass,
  getCroppedImageStyle,
  getDetailAvatarFrameClass,
  normalizeImageCrop,
  resolveEffectiveAppearance,
  TAG_BADGE_COLOR_SWATCHES,
  type AvatarFrameShape,
  type AvatarFrameSize,
  type ImageCropConfig,
} from '../../utils/tag-appearance'

export interface EntityAvatarProps {
  avatarAssetId?: string | null
  crop?: ImageCropConfig | null
  icon: string
  shape?: AvatarFrameShape
  size?: AvatarFrameSize
  variant?: 'detail' | 'card'
  alt?: string
  className?: string
}

export const EntityAvatar: React.FC<EntityAvatarProps> = ({
  avatarAssetId,
  crop,
  icon,
  shape = 'rounded',
  size = 'md',
  variant = 'card',
  alt = '',
  className = '',
}) => {
  const [imgFailed, setImgFailed] = useState(false)
  const url = getAssetImageUrl(avatarAssetId)
  const cropStyle = getCroppedImageStyle(crop)

  useEffect(() => {
    setImgFailed(false)
  }, [avatarAssetId])

  const frameClass =
    variant === 'detail'
      ? getDetailAvatarFrameClass(shape, size)
      : getCardAvatarFrameClass(shape)

  const iconTextClass =
    variant === 'detail'
      ? size === 'lg'
        ? 'text-5xl'
        : size === 'sm'
          ? 'text-2xl'
          : 'text-4xl'
      : 'text-2xl'

  return (
    <div
      className={`${frameClass} shrink-0 overflow-hidden border border-border bg-secondary text-foreground flex items-center justify-center select-none ${className}`}
    >
      {url && !imgFailed ? (
        <img
          src={url}
          alt={alt}
          style={cropStyle}
          className="w-full h-full object-cover"
          onError={() => setImgFailed(true)}
        />
      ) : (
        <span className={iconTextClass}>{icon}</span>
      )}
    </div>
  )
}

export interface EntityColorBadgeProps {
  entity: Tag | TagPreset
  primaryTypeTag?: Tag | null
  parentTag?: Tag | null
  parentPrimaryTypeTag?: Tag | null
  isPreset?: boolean
  count?: number
  className?: string
}

export const EntityColorBadge: React.FC<EntityColorBadgeProps> = ({
  entity,
  primaryTypeTag,
  parentTag,
  parentPrimaryTypeTag,
  isPreset,
  count,
  className = '',
}) => {
  const presetFlag = Boolean(isPreset || 'tag_id' in entity)
  const resolved = resolveEffectiveAppearance(entity, primaryTypeTag, {
    isPreset: presetFlag,
    parentTag,
    parentPrimaryTypeTag,
  })
  const colorStyle: React.CSSProperties | undefined = resolved.badgeColor
    ? {
        borderColor: `${resolved.badgeColor}88`,
        backgroundColor: `${resolved.badgeColor}1f`,
      }
    : undefined

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-xs font-medium whitespace-nowrap text-foreground ${
        resolved.badgeColor ? '' : 'border-border bg-secondary'
      } ${className}`}
      style={colorStyle}
    >
      <span className="shrink-0">{resolved.icon}</span>
      <span className="truncate max-w-[10rem]">{entity.name}</span>
      {count !== undefined && (
        <span className="px-1.5 py-0 rounded-full bg-background/80 text-muted-foreground tabular-nums text-[11px]">
          {count}
        </span>
      )}
    </span>
  )
}

export interface AssetImagePickerDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  repos?: AppRepositories | null
  assetRepo?: MaybeAsyncRepo<AssetRepository>
  folderRepo?: MaybeAsyncRepo<FolderRepository>
  currentAssetId?: string | null
  onSelect: (assetId: string | null) => void
}

const INITIAL_VISIBLE_ASSETS = 80
const LOAD_MORE_STEP = 80

function collectDescendantIds(folderId: string, folders: Folder[]): string[] {
  const childrenMap = new Map<string, string[]>()
  for (const f of folders) {
    if (!f.parent_id) continue
    const list = childrenMap.get(f.parent_id) ?? []
    list.push(f.id)
    childrenMap.set(f.parent_id, list)
  }
  const visited = new Set<string>([folderId])
  const queue = [folderId]
  while (queue.length > 0) {
    const cur = queue.shift()!
    for (const childId of childrenMap.get(cur) ?? []) {
      if (!visited.has(childId)) {
        visited.add(childId)
        queue.push(childId)
      }
    }
  }
  return Array.from(visited)
}

const PickerAssetTile: React.FC<{
  asset: Asset
  isSelected: boolean
  onClick: () => void
}> = ({ asset, isSelected, onClick }) => {
  const thumbUrl = getAssetPreviewUrl(asset, 200).url
  const origUrl = getAssetImageUrl(asset.id)
  const [src, setSrc] = useState<string | null>(thumbUrl)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    setSrc(thumbUrl)
    setFailed(false)
  }, [thumbUrl])

  return (
    <button
      type="button"
      data-testid={`picker-asset-${asset.id}`}
      onClick={onClick}
      className={`group rounded-lg overflow-hidden border text-left transition cursor-pointer ${
        isSelected ? 'border-primary ring-2 ring-primary/40' : 'border-border hover:border-primary'
      }`}
    >
      <div className="aspect-square bg-secondary overflow-hidden flex items-center justify-center">
        {src && !failed ? (
          <img
            src={src}
            alt={asset.original_name}
            loading="lazy"
            className="w-full h-full object-cover"
            onError={() => {
              if (origUrl && src !== origUrl) {
                setSrc(origUrl)
              } else {
                setFailed(true)
              }
            }}
          />
        ) : (
          <ImageIcon className="w-6 h-6 text-muted-foreground" />
        )}
      </div>
      <div className="px-1.5 py-1 text-[11px] text-foreground truncate bg-card">
        {asset.original_name}
      </div>
    </button>
  )
}

export const AssetImagePickerDialog: React.FC<AssetImagePickerDialogProps> = ({
  open,
  onOpenChange,
  title,
  repos,
  assetRepo,
  folderRepo,
  currentAssetId,
  onSelect,
}) => {
  const effectiveFolderRepo = folderRepo ?? repos?.folderRepo
  const effectiveAssetRepo = assetRepo ?? repos?.assetRepo
  const storeFolders = useAppStore((s) => s.folders)
  const [folders, setFolders] = useState<Folder[]>(storeFolders)
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null)
  const [selectedRootId, setSelectedRootId] = useState<string | null>(null)
  const [includeSubfolders, setIncludeSubfolders] = useState(true)
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set())
  const [search, setSearch] = useState('')
  const [assets, setAssets] = useState<Asset[]>([])
  const [loading, setLoading] = useState(false)
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE_ASSETS)

  // Isolated view state when reusing full DatabaseView
  const [pickerViewState, setPickerViewState] = useState<DatabaseTabViewPatch>({
    databaseViewMode: 'masonry',
    databaseEntityScope: 'assets',
    databaseSortBy: 'updated_at',
    databaseSortOrder: 'desc',
    databaseZoomSize: 180,
    databaseIncludeSubfolders: true,
  })
  const [selectedAsset, setSelectedAsset] = useState<Asset | null>(null)

  const pickerPaneTabState: DatabaseViewProps['paneTabState'] = useMemo(
    () => ({
      folderId: selectedFolderId,
      rootId: selectedRootId,
      showMissingOnly: false,
      viewMode: pickerViewState.databaseViewMode,
      entityScope: 'assets',
      sortBy: pickerViewState.databaseSortBy,
      sortOrder: pickerViewState.databaseSortOrder,
      zoomSize: pickerViewState.databaseZoomSize,
      includeSubfolders: pickerViewState.databaseIncludeSubfolders,
    }),
    [selectedFolderId, selectedRootId, pickerViewState]
  )

  // Reset picker selection when reopening
  useEffect(() => {
    if (open) {
      setSelectedAsset(null)
    }
  }, [open, currentAssetId])

  // Load folders when dialog opens
  useEffect(() => {
    if (!open) return
    if (!effectiveFolderRepo) {
      setFolders(storeFolders)
      return
    }
    let cancelled = false
    Promise.resolve(effectiveFolderRepo.listFolders())
      .then((list) => {
        if (!cancelled) setFolders(list)
      })
      .catch(() => {
        if (!cancelled) setFolders(storeFolders)
      })
    return () => {
      cancelled = true
    }
  }, [open, effectiveFolderRepo, storeFolders])

  // Prefer synced asset folders in the picker tree when present
  const treeFolders = useMemo(() => {
    const synced = folders.filter((f) => Boolean(f.root_id))
    return synced.length > 0 ? synced : folders
  }, [folders])

  // Build folder children index
  const { rootFolders, childrenByParent } = useMemo(() => {
    const idSet = new Set(treeFolders.map((f) => f.id))
    const byParent = new Map<string, Folder[]>()
    const roots: Folder[] = []
    for (const f of treeFolders) {
      if (f.parent_id && idSet.has(f.parent_id)) {
        const list = byParent.get(f.parent_id) ?? []
        list.push(f)
        byParent.set(f.parent_id, list)
      } else {
        roots.push(f)
      }
    }
    return { rootFolders: roots, childrenByParent: byParent }
  }, [treeFolders])

  // Auto-expand root folders on open
  useEffect(() => {
    if (open && rootFolders.length > 0 && expandedIds.size === 0) {
      setExpandedIds(new Set(rootFolders.map((f) => f.id)))
    }
  }, [open, rootFolders, expandedIds.size])

  // Fallback query when full `repos` is not provided (lightweight environments/tests)
  useEffect(() => {
    if (!open || repos || !effectiveAssetRepo) return
    let cancelled = false
    setLoading(true)
    setVisibleCount(INITIAL_VISIBLE_ASSETS)

    const filters: Parameters<AssetRepository['listAssets']>[0] = {
      assetKind: 'image',
      search: search.trim() || undefined,
      sortBy: 'updated_at',
      sortOrder: 'desc',
    }
    if (selectedFolderId) {
      if (includeSubfolders) {
        filters.folderIds = collectDescendantIds(selectedFolderId, treeFolders)
      } else {
        filters.folderId = selectedFolderId
      }
    }

    Promise.resolve(effectiveAssetRepo.listAssets(filters))
      .then((list) => {
        if (!cancelled) setAssets(list)
      })
      .catch(() => {
        if (!cancelled) setAssets([])
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [open, repos, effectiveAssetRepo, search, selectedFolderId, includeSubfolders, treeFolders])

  const toggleExpand = (folderId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev)
      if (next.has(folderId)) next.delete(folderId)
      else next.add(folderId)
      return next
    })
  }

  const handleSelectFolder = (folderId: string | null, rootId: string | null = null) => {
    setSelectedFolderId(folderId)
    setSelectedRootId(rootId)
  }

  const renderFolderNode = (folder: Folder, depth: number): React.ReactNode => {
    const children = childrenByParent.get(folder.id) ?? []
    const hasChildren = children.length > 0
    const isExpanded = expandedIds.has(folder.id)
    const isSelected = selectedFolderId === folder.id

    return (
      <div key={folder.id}>
        <div
          className={`flex items-center gap-1 rounded-md px-1.5 py-1 text-xs cursor-pointer transition ${
            isSelected
              ? 'bg-primary/15 text-foreground font-medium'
              : 'text-muted-foreground hover:bg-accent hover:text-foreground'
          }`}
          style={{ paddingLeft: `${depth * 12 + 4}px` }}
          onClick={() => handleSelectFolder(folder.id, folder.root_id ?? null)}
          data-testid={`picker-folder-${folder.id}`}
        >
          {hasChildren ? (
            <button
              type="button"
              aria-label={isExpanded ? '收起子文件夹' : '展开子文件夹'}
              onClick={(e) => {
                e.stopPropagation()
                toggleExpand(folder.id)
              }}
              className="p-0.5 rounded hover:bg-foreground/10 shrink-0 cursor-pointer"
            >
              {isExpanded ? (
                <ChevronDown className="w-3 h-3" />
              ) : (
                <ChevronRight className="w-3 h-3" />
              )}
            </button>
          ) : (
            <span className="w-4 shrink-0" />
          )}
          {isSelected ? (
            <FolderOpen className="w-3.5 h-3.5 text-primary shrink-0" />
          ) : (
            <FolderIcon className="w-3.5 h-3.5 shrink-0 opacity-75" />
          )}
          <span className="truncate">{folder.name}</span>
        </div>
        {hasChildren && isExpanded && children.map((child) => renderFolderNode(child, depth + 1))}
      </div>
    )
  }

  const visibleAssets = assets.slice(0, visibleCount)
  const remainingCount = Math.max(0, assets.length - visibleCount)

  return (
    <>
      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            aria-hidden="true"
            className="fixed inset-0 z-40 bg-background/80 backdrop-blur-sm animate-in fade-in duration-100"
            onClick={() => {
              if (!document.querySelector('[data-tag-popover-portal="true"]')) {
                onOpenChange(false)
              }
            }}
          />,
          document.body
        )}
      <Dialog open={open} onOpenChange={onOpenChange} modal={false}>
      <DialogContent
        className={
          repos
            ? 'max-w-[92vw] w-[1120px] h-[82vh] flex flex-col p-4 gap-3 overflow-hidden'
            : 'max-w-4xl'
        }
        data-testid="asset-image-picker-dialog"
      >
        <DialogHeader className="shrink-0">
          <DialogTitle className="text-sm font-semibold">{title}</DialogTitle>
        </DialogHeader>

        {repos ? (
          <>
            <div className="flex-1 min-h-0 flex flex-col sm:flex-row border border-border rounded-lg overflow-hidden bg-background">
              {/* Left: Persistent Folder Tree Sidebar */}
              <aside
                data-testid="picker-folder-tree"
                className="sm:w-56 shrink-0 border-b sm:border-b-0 sm:border-r border-border p-2 overflow-y-auto max-h-[160px] sm:max-h-none bg-muted/15 space-y-0.5"
              >
                <button
                  type="button"
                  data-testid="picker-folder-all"
                  onClick={() => handleSelectFolder(null, null)}
                  className={`w-full flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs cursor-pointer transition ${
                    selectedFolderId === null && selectedRootId === null
                      ? 'bg-primary/15 text-foreground font-medium'
                      : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                  }`}
                >
                  <ImageIcon className="w-3.5 h-3.5 shrink-0" />
                  <span>全部图片</span>
                </button>
                {rootFolders.length === 0 ? (
                  <div className="px-2 py-3 text-[11px] text-muted-foreground">暂无文件夹</div>
                ) : (
                  rootFolders.map((f) => renderFolderNode(f, 0))
                )}
              </aside>

              {/* Right: Reused DatabaseView in isolated image-only pickerMode */}
              <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
                <DatabaseView
                  repos={repos}
                  pickerMode
                  initialSelectedAssetId={currentAssetId}
                  paneTabState={pickerPaneTabState}
                  onSelectFolder={(folderId, rootId = null) => handleSelectFolder(folderId, rootId)}
                  onUpdateTabViewState={(patch) =>
                    setPickerViewState((prev) => ({ ...prev, ...patch }))
                  }
                  onSelectedAssetChange={setSelectedAsset}
                  onPickAsset={(asset) => {
                    onSelect(asset.id)
                    onOpenChange(false)
                  }}
                />
              </div>
            </div>

            <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="text-xs text-muted-foreground truncate max-w-[60%]">
                {selectedAsset ? (
                  <span data-testid="picker-selected-name" className="text-foreground font-medium">
                    已选：{selectedAsset.original_name}
                  </span>
                ) : (
                  <span>单击选中图片，双击图片可直接确认</span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {currentAssetId && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 text-xs gap-1"
                    onClick={() => {
                      onSelect(null)
                      onOpenChange(false)
                    }}
                  >
                    <X className="w-3.5 h-3.5" />
                    清除图片
                  </Button>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 text-xs"
                  onClick={() => onOpenChange(false)}
                >
                  取消
                </Button>
                <Button
                  size="sm"
                  className="h-8 text-xs"
                  disabled={!selectedAsset}
                  data-testid="picker-confirm-btn"
                  onClick={() => {
                    if (!selectedAsset) return
                    onSelect(selectedAsset.id)
                    onOpenChange(false)
                  }}
                >
                  确认选择
                </Button>
              </div>
            </div>
          </>
        ) : (
          <div className="flex flex-col sm:flex-row gap-3 min-h-[380px]">
            {/* Left: Folder Tree Sidebar */}
            <aside
              data-testid="picker-folder-tree"
              className="sm:w-52 shrink-0 border-b sm:border-b-0 sm:border-r border-border pb-2 sm:pb-0 sm:pr-2 overflow-y-auto max-h-[160px] sm:max-h-[460px] space-y-0.5"
            >
              <button
                type="button"
                data-testid="picker-folder-all"
                onClick={() => handleSelectFolder(null, null)}
                className={`w-full flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs cursor-pointer transition ${
                  selectedFolderId === null
                    ? 'bg-primary/15 text-foreground font-medium'
                    : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                }`}
              >
                <ImageIcon className="w-3.5 h-3.5 shrink-0" />
                <span>全部图片</span>
              </button>
              {rootFolders.length === 0 ? (
                <div className="px-2 py-3 text-[11px] text-muted-foreground">暂无文件夹</div>
              ) : (
                rootFolders.map((f) => renderFolderNode(f, 0))
              )}
            </aside>

            {/* Right: Search + Grid */}
            <div className="flex-1 min-w-0 space-y-3 flex flex-col">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[180px]">
                  <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <Input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="搜索素材库图片名称..."
                    className="pl-8 h-8 text-xs"
                    data-testid="picker-search-input"
                  />
                </div>

                {selectedFolderId && (
                  <label className="inline-flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer select-none whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={includeSubfolders}
                      onChange={(e) => setIncludeSubfolders(e.target.checked)}
                      className="accent-primary"
                      data-testid="picker-include-subfolders"
                    />
                    <span>包含子文件夹</span>
                  </label>
                )}

                <span
                  className="text-[11px] text-muted-foreground tabular-nums whitespace-nowrap"
                  data-testid="picker-asset-count"
                >
                  共 {assets.length} 张
                </span>

                {currentAssetId && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 text-xs gap-1"
                    onClick={() => {
                      onSelect(null)
                      onOpenChange(false)
                    }}
                  >
                    <X className="w-3.5 h-3.5" />
                    清除图片
                  </Button>
                )}
              </div>

              {!effectiveAssetRepo ? (
                <div className="py-10 text-center text-xs text-muted-foreground border border-dashed border-border rounded-lg">
                  当前环境未挂载素材库仓库
                </div>
              ) : loading ? (
                <div className="py-10 text-center text-xs text-muted-foreground">正在加载图片...</div>
              ) : assets.length === 0 ? (
                <div className="py-10 text-center text-xs text-muted-foreground border border-dashed border-border rounded-lg">
                  当前范围内暂无图片，请切换文件夹或先在素材库中导入图片
                </div>
              ) : (
                <div
                  className="flex-1 overflow-y-auto max-h-[400px] pr-1 space-y-3"
                  onScroll={(e) => {
                    if (remainingCount <= 0) return
                    const el = e.currentTarget
                    if (el.scrollHeight - el.scrollTop - el.clientHeight < 120) {
                      setVisibleCount((prev) => prev + LOAD_MORE_STEP)
                    }
                  }}
                >
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                    {visibleAssets.map((asset) => (
                      <PickerAssetTile
                        key={asset.id}
                        asset={asset}
                        isSelected={asset.id === currentAssetId}
                        onClick={() => {
                          onSelect(asset.id)
                          onOpenChange(false)
                        }}
                      />
                    ))}
                  </div>
                  {remainingCount > 0 && (
                    <div className="flex justify-center pb-1">
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs"
                        data-testid="picker-load-more-btn"
                        onClick={() => setVisibleCount((prev) => prev + LOAD_MORE_STEP)}
                      >
                        加载更多（剩余 {remainingCount} 张）
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
    </>
  )
}

export const QUICK_ICONS = [
  '🏷️',
  '⚡',
  '🔥',
  '⚔️',
  '🗡️',
  '👤',
  '🎮',
  '🛡️',
  '🔫',
  '🦾',
  '💀',
  '🌙',
  '✨',
  '👑',
  '📌',
  '🎯',
]

const SHAPE_OPTIONS: Array<{ value: AvatarFrameShape; label: string }> = [
  { value: 'circle', label: '圆形' },
  { value: 'rounded', label: '圆角方' },
  { value: 'poster', label: '竖版 2:3' },
  { value: 'wide', label: '横版 16:9' },
]

const SIZE_OPTIONS: Array<{ value: AvatarFrameSize; label: string }> = [
  { value: 'sm', label: '小' },
  { value: 'md', label: '中' },
  { value: 'lg', label: '大' },
]

export interface ImageCropDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  assetId: string | null
  mode: 'avatar' | 'banner'
  avatarShape?: AvatarFrameShape
  initialCrop?: ImageCropConfig | null
  onConfirm: (crop: ImageCropConfig) => void
}

function getCropPreviewFrameClass(mode: 'avatar' | 'banner', shape: AvatarFrameShape): string {
  if (mode === 'banner') return 'w-full aspect-[4/1] min-h-[120px] max-h-[220px] rounded-lg'
  switch (shape) {
    case 'circle':
      return 'w-56 h-56 rounded-full'
    case 'poster':
      return 'w-44 h-[264px] rounded-xl'
    case 'wide':
      return 'w-80 h-44 rounded-xl'
    case 'rounded':
    default:
      return 'w-56 h-56 rounded-xl'
  }
}

export const ImageCropDialog: React.FC<ImageCropDialogProps> = ({
  open,
  onOpenChange,
  title,
  assetId,
  mode,
  avatarShape = 'rounded',
  initialCrop,
  onConfirm,
}) => {
  const [crop, setCrop] = useState<ImageCropConfig>(
    () => normalizeImageCrop(initialCrop) ?? { ...DEFAULT_IMAGE_CROP }
  )
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null)
  const [isDragging, setIsDragging] = useState(false)
  const frameRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{
    startClientX: number
    startClientY: number
    startCrop: ImageCropConfig
    frameW: number
    frameH: number
  } | null>(null)

  useEffect(() => {
    if (!open) return
    setCrop(normalizeImageCrop(initialCrop) ?? { ...DEFAULT_IMAGE_CROP })
    setNaturalSize(null)
    setIsDragging(false)
  }, [open, assetId, initialCrop])

  useEffect(() => {
    if (!isDragging) return

    const handleMove = (e: PointerEvent) => {
      const drag = dragRef.current
      if (!drag) return
      const dx = e.clientX - drag.startClientX
      const dy = e.clientY - drag.startClientY
      const W = drag.frameW > 0 ? drag.frameW : 200
      const H = drag.frameH > 0 ? drag.frameH : 200
      const natW = naturalSize && naturalSize.w > 0 ? naturalSize.w : W
      const natH = naturalSize && naturalSize.h > 0 ? naturalSize.h : H

      const scaleCover = Math.max(W / natW, H / natH)
      const baseW = natW * scaleCover
      const baseH = natH * scaleCover
      const panRangeX = drag.startCrop.zoom * baseW - W
      const panRangeY = drag.startCrop.zoom * baseH - H

      const nextX =
        panRangeX > 0.5
          ? Math.min(100, Math.max(0, drag.startCrop.x - (dx / panRangeX) * 100))
          : 50
      const nextY =
        panRangeY > 0.5
          ? Math.min(100, Math.max(0, drag.startCrop.y - (dy / panRangeY) * 100))
          : 50

      setCrop({
        x: Math.round(nextX * 100) / 100,
        y: Math.round(nextY * 100) / 100,
        zoom: drag.startCrop.zoom,
      })
    }

    const handleUp = () => {
      dragRef.current = null
      setIsDragging(false)
    }

    window.addEventListener('pointermove', handleMove)
    window.addEventListener('pointerup', handleUp)
    window.addEventListener('pointercancel', handleUp)
    return () => {
      window.removeEventListener('pointermove', handleMove)
      window.removeEventListener('pointerup', handleUp)
      window.removeEventListener('pointercancel', handleUp)
    }
  }, [isDragging, naturalSize])

  const url = getAssetImageUrl(assetId)
  const previewFrameClass = getCropPreviewFrameClass(mode, avatarShape)
  const cropStyle = getCroppedImageStyle(crop)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={mode === 'banner' ? 'max-w-2xl' : 'max-w-md'}
        data-testid="image-crop-dialog"
      >
        <DialogHeader>
          <DialogTitle className="text-sm font-semibold">{title}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="rounded-lg bg-muted/40 border border-border p-4 flex items-center justify-center">
            <div
              ref={frameRef}
              data-testid="image-crop-frame"
              onPointerDown={(e) => {
                if (!url) return
                e.preventDefault()
                const rect = frameRef.current?.getBoundingClientRect()
                dragRef.current = {
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  startCrop: crop,
                  frameW: rect?.width ?? 224,
                  frameH: rect?.height ?? 224,
                }
                setIsDragging(true)
              }}
              onWheel={(e) => {
                e.preventDefault()
                const delta = e.deltaY < 0 ? 0.1 : -0.1
                setCrop((prev) => ({
                  ...prev,
                  zoom: Math.round(Math.min(4, Math.max(1, prev.zoom + delta)) * 100) / 100,
                }))
              }}
              className={`${previewFrameClass} relative overflow-hidden border-2 border-primary/70 bg-secondary select-none touch-none ${
                isDragging ? 'cursor-grabbing' : 'cursor-grab'
              }`}
            >
              {url ? (
                <img
                  src={url}
                  alt="构图预览"
                  draggable={false}
                  style={cropStyle}
                  onLoad={(e) => {
                    const img = e.currentTarget
                    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                      setNaturalSize({ w: img.naturalWidth, h: img.naturalHeight })
                    }
                  }}
                  className="w-full h-full object-cover pointer-events-none"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-muted-foreground text-xs">
                  无图片
                </div>
              )}
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>拖动画面调整位置，滚轮或滑块缩放（无损，不生成新图）</span>
              <span className="font-mono tabular-nums text-foreground">
                {Math.round(crop.zoom * 100)}%
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={1}
                max={4}
                step={0.05}
                value={crop.zoom}
                onChange={(e) => {
                  const nextZoom = Number(e.target.value)
                  setCrop((prev) => ({
                    ...prev,
                    zoom: Math.round(Math.min(4, Math.max(1, nextZoom)) * 100) / 100,
                  }))
                }}
                data-testid="image-crop-zoom-slider"
                className="flex-1 h-1.5 accent-primary cursor-pointer"
              />
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs gap-1 shrink-0"
                data-testid="image-crop-reset-btn"
                onClick={() => setCrop({ ...DEFAULT_IMAGE_CROP })}
              >
                <RotateCcw className="w-3 h-3" />
                重置
              </Button>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <Button
              variant="outline"
              size="sm"
              className="h-8 text-xs"
              onClick={() => onOpenChange(false)}
            >
              取消
            </Button>
            <Button
              size="sm"
              className="h-8 text-xs"
              data-testid="image-crop-confirm-btn"
              onClick={() => {
                onConfirm(crop)
                onOpenChange(false)
              }}
            >
              确认构图
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export interface AppearancePopoverProps {
  trigger: React.ReactNode
  icon: string
  avatarAssetId?: string | null
  canAdjustAvatarCrop?: boolean
  badgeColor?: string | null
  shape?: AvatarFrameShape
  size?: AvatarFrameSize
  hasInheritedColor?: boolean
  hasInheritedIcon?: boolean
  hasInheritedShape?: boolean
  hasInheritedSize?: boolean
  inheritedFromLabel?: string | null
  onChangeIcon: (icon: string | null) => void
  onChangeColor: (color: string | null) => void
  onChangeShape: (shape: AvatarFrameShape | null) => void
  onChangeSize: (size: AvatarFrameSize | null) => void
  onPickAvatar: () => void
  onAdjustAvatarCrop?: () => void
  onClearAvatar: () => void
}

export const AppearancePopover: React.FC<AppearancePopoverProps> = ({
  trigger,
  icon,
  avatarAssetId,
  canAdjustAvatarCrop,
  badgeColor,
  shape = 'rounded',
  size = 'md',
  hasInheritedColor,
  hasInheritedIcon,
  hasInheritedShape,
  hasInheritedSize,
  inheritedFromLabel,
  onChangeIcon,
  onChangeColor,
  onChangeShape,
  onChangeSize,
  onPickAvatar,
  onAdjustAvatarCrop,
  onClearAvatar,
}) => {
  const [iconDraft, setIconDraft] = useState(icon)

  useEffect(() => {
    setIconDraft(icon)
  }, [icon])

  return (
    <Popover>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-3 space-y-3 text-xs">
        <div className="font-semibold text-foreground">头像 / 形状 / 图标 / Badge 颜色</div>

        <div className="space-y-1.5">
          <div className="text-muted-foreground">详情页与卡片头像</div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button variant="outline" size="sm" className="h-7 text-xs gap-1" onClick={onPickAvatar}>
              <ImageIcon className="w-3.5 h-3.5" />
              {avatarAssetId ? '更换头像图' : '从素材库选择头像'}
            </Button>
            {canAdjustAvatarCrop && onAdjustAvatarCrop && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs gap-1"
                data-testid="appearance-adjust-crop-btn"
                onClick={onAdjustAvatarCrop}
              >
                <Crop className="w-3.5 h-3.5" />
                调整构图
              </Button>
            )}
            {avatarAssetId && (
              <Button variant="ghost" size="sm" className="h-7 text-xs text-destructive" onClick={onClearAvatar}>
                清除
              </Button>
            )}
          </div>
        </div>

        {/* Avatar Frame Shape & Size */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">头像框形状与大小</span>
            {(hasInheritedShape === false || hasInheritedSize === false) && (
              <button
                type="button"
                data-testid="appearance-reset-shape-btn"
                onClick={() => {
                  onChangeShape(null)
                  onChangeSize(null)
                }}
                className="text-[11px] text-primary hover:underline cursor-pointer"
              >
                {inheritedFromLabel ? `继承 ${inheritedFromLabel}` : '恢复默认'}
              </button>
            )}
          </div>
          <div className="grid grid-cols-4 gap-1">
            {SHAPE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                data-testid={`appearance-shape-${opt.value}`}
                onClick={() => onChangeShape(opt.value)}
                className={`px-1 py-1 rounded-md border text-[11px] cursor-pointer transition ${
                  shape === opt.value
                    ? 'border-primary bg-primary/15 text-foreground font-medium'
                    : 'border-border text-muted-foreground hover:border-primary/60 hover:text-foreground'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-3 gap-1">
            {SIZE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                data-testid={`appearance-size-${opt.value}`}
                onClick={() => onChangeSize(opt.value)}
                className={`px-1 py-1 rounded-md border text-[11px] cursor-pointer transition ${
                  size === opt.value
                    ? 'border-primary bg-primary/15 text-foreground font-medium'
                    : 'border-border text-muted-foreground hover:border-primary/60 hover:text-foreground'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">小图标（用于标签页 / Badge / 列表）</span>
            <button
              type="button"
              data-testid="appearance-reset-icon-btn"
              onClick={() => onChangeIcon(null)}
              className="text-[11px] text-primary hover:underline cursor-pointer"
            >
              {inheritedFromLabel ? `继承 ${inheritedFromLabel}` : '清除'}
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            <Input
              value={iconDraft}
              onChange={(e) => setIconDraft(e.target.value)}
              className="h-7 text-xs w-16 text-center"
              placeholder="Emoji"
            />
            <Button
              variant="secondary"
              size="sm"
              className="h-7 text-xs"
              onClick={() => {
                if (iconDraft.trim()) onChangeIcon(iconDraft.trim())
              }}
            >
              应用
            </Button>
          </div>
          <div className="flex flex-wrap gap-1 pt-0.5">
            {QUICK_ICONS.map((ic) => (
              <button
                key={ic}
                type="button"
                onClick={() => onChangeIcon(ic)}
                className={`w-7 h-7 rounded-md border text-sm cursor-pointer transition ${
                  icon === ic ? 'border-primary bg-secondary' : 'border-border hover:border-primary/60'
                }`}
              >
                {ic}
              </button>
            ))}
          </div>
          {hasInheritedIcon && inheritedFromLabel && (
            <div className="text-[11px] text-muted-foreground">
              当前图标继承自「{inheritedFromLabel}」
            </div>
          )}
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">TagBadge 颜色</span>
            <button
              type="button"
              onClick={() => onChangeColor(null)}
              className="text-[11px] text-primary hover:underline cursor-pointer"
            >
              {inheritedFromLabel ? `继承 ${inheritedFromLabel}` : '恢复默认'}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {TAG_BADGE_COLOR_SWATCHES.map((hex) => (
              <button
                key={hex}
                type="button"
                onClick={() => onChangeColor(hex)}
                title={hex}
                className={`w-5 h-5 rounded-full border cursor-pointer transition ${
                  badgeColor === hex ? 'ring-2 ring-foreground scale-110' : 'border-border'
                }`}
                style={{ backgroundColor: hex }}
              />
            ))}
          </div>
          {hasInheritedColor && inheritedFromLabel && (
            <div className="text-[11px] text-muted-foreground">
              当前颜色继承自「{inheritedFromLabel}」
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}

export interface EntityEmptyTabPlaceholderProps {
  kind: 'graph' | 'calendar'
  title?: string
}

export const EntityEmptyTabPlaceholder: React.FC<EntityEmptyTabPlaceholderProps> = ({
  kind,
  title,
}) => {
  const isGraph = kind === 'graph'
  return (
    <div
      data-testid={`placeholder-${kind}`}
      className="rounded-lg border border-dashed border-border bg-muted/20 py-14 px-6 flex flex-col items-center justify-center text-center space-y-2"
    >
      {isGraph ? (
        <Network className="w-8 h-8 text-muted-foreground/60" />
      ) : (
        <CalendarDays className="w-8 h-8 text-muted-foreground/60" />
      )}
      <div className="text-sm font-medium text-foreground">
        {title || (isGraph ? '关系图视图（预留空位）' : '日历视图（预留空位）')}
      </div>
      <p className="text-xs text-muted-foreground max-w-sm">
        {isGraph
          ? '本轮按约定先留空，后续接入层级深度控制、节点拖拽与多选批量管理。'
          : '本轮按约定先留空，后续接入基于 effective_at 与日期属性的月/日历视图。'}
      </p>
    </div>
  )
}
