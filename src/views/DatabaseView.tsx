import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Database,
  FolderOpen,
  RefreshCw,
  Trash2,
  Pencil,
  ExternalLink,
  AlertTriangle,
  HardDrive,
  Unlink,
  ArrowRightLeft,
  File as FileIcon,
  Image as ImageIcon,
  Film,
  Music,
  FileText,
  Box,
  Search,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react'
import {
  Badge,
  Button,
  Card,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
} from '@/components/ui'
import type { AppRepositories } from '../db/database-service'
import { useAppStore } from '../store/useAppStore'
import type { Asset, Folder, StorageRoot } from '../types/domain'

interface DatabaseViewProps {
  repos: AppRepositories | null
  onFoldersChanged?: () => void | Promise<void>
}

const PAGE_SIZE = 60
const BROWSER_IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'avif', 'bmp', 'ico'])

function getAssetKindIcon(kind: Asset['asset_kind']) {
  switch (kind) {
    case 'image':
      return <ImageIcon className="w-4 h-4 text-pink-500 shrink-0" />
    case 'video':
      return <Film className="w-4 h-4 text-violet-500 shrink-0" />
    case 'audio':
      return <Music className="w-4 h-4 text-emerald-500 shrink-0" />
    case 'document':
      return <FileText className="w-4 h-4 text-blue-500 shrink-0" />
    case 'model_3d':
      return <Box className="w-4 h-4 text-amber-500 shrink-0" />
    default:
      return <FileIcon className="w-4 h-4 text-muted-foreground shrink-0" />
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

export const DatabaseView: React.FC<DatabaseViewProps> = ({ repos, onFoldersChanged }) => {
  const {
    folders,
    selectedDatabaseFolderId,
    selectedDatabaseRootId,
    databaseShowMissingOnly,
    databaseIncludeSubfolders,
    selectDatabaseFolder,
    setDatabaseShowMissingOnly,
    setDatabaseIncludeSubfolders,
  } = useAppStore()

  const [roots, setRoots] = useState<StorageRoot[]>([])
  const [assets, setAssets] = useState<Asset[]>([])
  const [totalCount, setTotalCount] = useState(0)
  const [missingCount, setMissingCount] = useState(0)
  const [page, setPage] = useState(0)
  const [searchText, setSearchText] = useState('')
  const [bindPath, setBindPath] = useState('')
  const [bindName, setBindName] = useState('')
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [isBusy, setIsBusy] = useState(false)
  const [movingAsset, setMovingAsset] = useState<Asset | null>(null)
  const [moveTargetFolderId, setMoveTargetFolderId] = useState<string>('')

  useEffect(() => {
    setPage(0)
  }, [selectedDatabaseFolderId, selectedDatabaseRootId, databaseShowMissingOnly, databaseIncludeSubfolders, searchText])

  const refreshData = useCallback(async () => {
    if (!repos) return

    let folderIdsFilter: string[] | undefined = undefined
    if (!databaseShowMissingOnly && selectedDatabaseFolderId) {
      if (databaseIncludeSubfolders) {
        const descIds = await repos.folderRepo.getDescendantFolderIds(selectedDatabaseFolderId)
        folderIdsFilter = [selectedDatabaseFolderId, ...descIds]
      } else {
        folderIdsFilter = [selectedDatabaseFolderId]
      }
    }

    const filterArgs = {
      rootId:
        !databaseShowMissingOnly && !selectedDatabaseFolderId
          ? selectedDatabaseRootId || undefined
          : undefined,
      folderIds: folderIdsFilter,
      includeMissing: databaseShowMissingOnly,
      missingOnly: databaseShowMissingOnly,
      search: searchText || undefined,
    }

    const [nextRoots, nextAssets, nextTotal, nextMissing] = await Promise.all([
      repos.storageRootRepo.listStorageRoots(false),
      repos.assetRepo.listAssets({
        ...filterArgs,
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
      }),
      repos.assetRepo.countAssets(filterArgs),
      repos.assetRepo.countMissingAssets(),
    ])
    setRoots(nextRoots)
    setAssets(nextAssets)
    setTotalCount(nextTotal)
    setMissingCount(nextMissing)
  }, [
    repos,
    selectedDatabaseFolderId,
    selectedDatabaseRootId,
    databaseShowMissingOnly,
    databaseIncludeSubfolders,
    searchText,
    page,
  ])

  useEffect(() => {
    void refreshData()
  }, [refreshData])

  useEffect(() => {
    if (!repos) return
    return repos.subscribeEvents((ev) => {
      if (ev.type === 'fs_synced') {
        const s = ev.summary
        if (!s.online) {
          setStatusMessage(`根目录离线，已保留索引记录（未触发删除）`)
        } else {
          setStatusMessage(
            `已同步：扫描 ${s.scannedFiles} 文件 / ${s.scannedFolders} 文件夹（新增 ${s.addedAssets}，移动认亲 ${s.movedAssets}，丢失 ${s.missingAssets}）`
          )
        }
        void refreshData()
      } else if (ev.type === 'roots_changed' || ev.type === 'db_mutated') {
        void refreshData()
      }
    })
  }, [repos, refreshData])

  const syncedFolders = useMemo(() => folders.filter((f) => Boolean(f.root_id)), [folders])

  const folderById = useMemo(() => {
    const map = new Map<string, Folder>()
    for (const f of syncedFolders) map.set(f.id, f)
    return map
  }, [syncedFolders])

  const activeFolder = selectedDatabaseFolderId ? folderById.get(selectedDatabaseFolderId) ?? null : null
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE))

  const runAction = async (fn: () => Promise<void>) => {
    setErrorMessage(null)
    setIsBusy(true)
    try {
      await fn()
      await refreshData()
      await onFoldersChanged?.()
    } catch (err: any) {
      setErrorMessage(err?.message || String(err))
    } finally {
      setIsBusy(false)
    }
  }

  const handlePickFolder = async () => {
    if (!repos) return
    setErrorMessage(null)
    try {
      const picked = await repos.fileSync.pickFolderDialog()
      if (picked) {
        setBindPath(picked)
      }
    } catch (err: any) {
      setErrorMessage(err?.message || '打开系统文件夹选择框失败')
    }
  }

  const handleBindRoot = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!repos || !bindPath.trim()) return
    await runAction(async () => {
      const res = await repos.fileSync.bindStorageRoot(bindPath.trim(), {
        name: bindName.trim() || undefined,
      })
      setBindPath('')
      setBindName('')
      const latestFolders = await repos.folderRepo.listFolders()
      const rootFolder = latestFolders.find((f) => f.root_id === res.root.id && (f.relative_path ?? '') === '')
      selectDatabaseFolder(rootFolder?.id ?? null, res.root.id)
      setStatusMessage(
        `已绑定「${res.root.name}」：扫描 ${res.summary.scannedFiles} 个文件，${res.summary.scannedFolders} 个文件夹`
      )
    })
  }

  const handleRenameAsset = async (asset: Asset) => {
    if (!repos) return
    const nextName = window.prompt('重命名文件（含扩展名）', asset.original_name)
    if (!nextName?.trim() || nextName.trim() === asset.original_name) return
    await runAction(async () => {
      await repos.fileSync.renameAsset(asset.id, nextName.trim())
      setStatusMessage(`已将文件重命名为「${nextName.trim()}」`)
    })
  }

  const handleConfirmMoveAsset = async () => {
    if (!repos || !movingAsset || !moveTargetFolderId || moveTargetFolderId === movingAsset.folder_id) {
      setMovingAsset(null)
      return
    }
    const targetAsset = movingAsset
    const targetId = moveTargetFolderId
    setMovingAsset(null)
    await runAction(async () => {
      await repos.fileSync.moveAsset(targetAsset.id, targetId)
      setStatusMessage(`已移动文件「${targetAsset.original_name}」并同步硬盘`)
    })
  }

  const handleTrashAsset = async (asset: Asset) => {
    if (!repos) return
    if (!window.confirm(`确定将文件「${asset.original_name}」移入系统回收站吗？`)) return
    await runAction(async () => {
      await repos.fileSync.trashAsset(asset.id)
      setStatusMessage(`已将「${asset.original_name}」移入系统回收站（可在软件回收站还原）`)
    })
  }

  if (!repos) {
    return <div className="p-8 text-sm text-muted-foreground">正在连接本地 Node SQLite 服务...</div>
  }

  const moveCandidates = movingAsset
    ? syncedFolders.filter((sf) => sf.root_id === movingAsset.root_id)
    : []

  return (
    <div className="space-y-4 animate-in fade-in duration-150">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-border pb-3 gap-4 flex-wrap">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-cyan-500/10 text-cyan-500 flex items-center justify-center">
            <Database className="w-4 h-4" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-foreground">
              {databaseShowMissingOnly
                ? '文件丢失'
                : activeFolder
                ? activeFolder.name
                : '全部素材'}
            </h1>
            <p className="text-xs text-muted-foreground mt-0.5">
              {activeFolder?.relative_path
                ? `路径：${activeFolder.relative_path}`
                : '文件树已在左侧边栏统一展示；此处用于绑定根目录与验证双向同步'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant={databaseShowMissingOnly ? 'destructive' : 'outline'}
            onClick={() => setDatabaseShowMissingOnly(!databaseShowMissingOnly)}
            className="gap-1.5 text-xs"
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            文件丢失 ({missingCount})
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={isBusy}
            onClick={() => runAction(async () => {
              await repos.fileSync.scanAllRoots()
            })}
            className="gap-1.5 text-xs"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
            全量对账扫描
          </Button>
        </div>
      </div>

      {statusMessage && (
        <div className="px-3 py-2 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300">
          {statusMessage}
        </div>
      )}
      {errorMessage && (
        <div className="px-3 py-2 rounded-lg bg-destructive/10 border border-destructive/30 text-xs text-destructive">
          {errorMessage}
        </div>
      )}

      {/* Bind & Manage Storage Roots */}
      <Card className="p-3.5 space-y-2.5 shadow-none">
        <form onSubmit={handleBindRoot} className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground mr-1">
            <HardDrive className="w-4 h-4 text-cyan-500" />
            <span>挂载目录</span>
          </div>
          <Input
            value={bindPath}
            onChange={(e) => setBindPath(e.target.value)}
            placeholder="输入或选择本地文件夹路径（如 D:\Assets\Refs）"
            className="flex-1 min-w-[240px] h-8 text-xs"
            data-testid="bind-root-path-input"
          />
          <Button type="button" variant="outline" size="sm" onClick={handlePickFolder} disabled={isBusy} className="h-8 text-xs">
            <FolderOpen className="w-3.5 h-3.5 mr-1.5" />
            选择文件夹
          </Button>
          <Input
            value={bindName}
            onChange={(e) => setBindName(e.target.value)}
            placeholder="显示名称（可选）"
            className="w-36 h-8 text-xs"
          />
          <Button type="submit" size="sm" disabled={isBusy || !bindPath.trim()} data-testid="bind-root-submit-btn" className="h-8 text-xs">
            绑定并扫描
          </Button>
        </form>

        {roots.length > 0 && (
          <div className="flex flex-wrap gap-2 pt-1">
            {roots.map((r) => (
              <div
                key={r.id}
                className="flex items-center gap-2 px-2.5 py-1 rounded-md border border-border bg-muted/20 text-xs"
              >
                <Badge variant={r.is_online ? 'default' : 'destructive'} size="sm">
                  {r.is_online ? '在线' : '离线'}
                </Badge>
                <span className="font-semibold text-foreground">{r.name}</span>
                <span className="text-muted-foreground font-mono text-[11px] max-w-[220px] truncate">{r.last_mount_path}</span>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => runAction(async () => {
                    const s = await repos.fileSync.scanStorageRoot(r.id)
                    setStatusMessage(`「${r.name}」扫描完成：${s.scannedFiles} 文件`)
                  })}
                  className="text-muted-foreground hover:text-foreground p-0.5"
                  title="重新扫描此目录"
                >
                  <RefreshCw className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => runAction(async () => {
                    if (!window.confirm(`确定解绑「${r.name}」的索引吗？（不会删除硬盘原文件，仅移除索引与根目录标识文件）`)) return
                    await repos.fileSync.unbindStorageRoot(r.id)
                    if (selectedDatabaseRootId === r.id) selectDatabaseFolder(null, null)
                    setStatusMessage(`已解绑「${r.name}」`)
                  })}
                  className="text-muted-foreground hover:text-destructive p-0.5"
                  title="解绑此根目录"
                >
                  <Unlink className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Full-width Paginated Asset List */}
      <Card className="p-4 space-y-3 shadow-none">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3">
            <span className="text-sm font-semibold">
              {databaseShowMissingOnly ? `丢失文件 (${totalCount})` : `文件列表 (${totalCount})`}
            </span>
            {totalPages > 1 && (
              <div className="flex items-center gap-1 text-xs text-muted-foreground">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={page === 0}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                  className="h-6 w-6 p-0"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </Button>
                <span className="px-1.5">
                  {page + 1} / {totalPages}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={page + 1 >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                  className="h-6 w-6 p-0"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </Button>
              </div>
            )}
          </div>
          <div className="flex items-center gap-3 flex-wrap">
            {!databaseShowMissingOnly && selectedDatabaseFolderId && (
              <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={databaseIncludeSubfolders}
                  onChange={(e) => setDatabaseIncludeSubfolders(e.target.checked)}
                  className="rounded border-border"
                />
                包含子文件夹
              </label>
            )}
            <div className="relative w-56">
              <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
              <Input
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="搜索文件名或路径..."
                className="h-8 pl-8 text-xs"
              />
            </div>
          </div>
        </div>

        <div className="space-y-1.5 max-h-[600px] overflow-y-auto">
          {assets.length === 0 ? (
            <div className="text-xs text-muted-foreground py-12 text-center">
              {databaseShowMissingOnly
                ? '没有已丢失的文件记录'
                : roots.length === 0
                ? '暂无挂载目录，请在上方或左侧「素材列表」绑定本地文件夹'
                : '当前文件夹下暂无文件'}
            </div>
          ) : (
            assets.map((asset) => {
              const isMissing = asset.missing_at !== null && asset.missing_at !== undefined
              const canBrowserImg =
                asset.asset_kind === 'image' &&
                !isMissing &&
                BROWSER_IMAGE_EXTS.has(asset.ext.toLowerCase())

              return (
                <div
                  key={asset.id}
                  className={`flex items-center justify-between gap-3 p-2 rounded-lg border text-xs ${
                    isMissing ? 'border-rose-500/40 bg-rose-500/5' : 'border-border bg-card'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    {canBrowserImg ? (
                      <img
                        src={`/api/fs-file?assetId=${encodeURIComponent(asset.id)}`}
                        alt={asset.original_name}
                        className="w-10 h-10 rounded object-cover border border-border shrink-0 bg-muted"
                        loading="lazy"
                        decoding="async"
                      />
                    ) : (
                      <div className="w-10 h-10 rounded border border-border bg-muted/40 flex items-center justify-center shrink-0">
                        {getAssetKindIcon(asset.asset_kind)}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-medium text-foreground truncate">{asset.original_name}</span>
                        {isMissing && (
                          <Badge variant="destructive" size="sm" className="gap-1">
                            <AlertTriangle className="w-2.5 h-2.5" />
                            文件丢失
                          </Badge>
                        )}
                      </div>
                      <div className="text-[11px] text-muted-foreground font-mono truncate">
                        {asset.relative_path} · {formatBytes(asset.size_bytes)}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {!isMissing && (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setMovingAsset(asset)
                            setMoveTargetFolderId(asset.folder_id || '')
                          }}
                          className="h-7 px-2 text-xs"
                          title="移动到其他文件夹"
                        >
                          <ArrowRightLeft className="w-3 h-3" />
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => void handleRenameAsset(asset)}
                          className="h-7 px-2 text-xs"
                          title="重命名文件"
                        >
                          <Pencil className="w-3 h-3" />
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            void repos.fileSync.revealInExplorer('asset', asset.id).catch((err) => {
                              setErrorMessage(err?.message || '打开资源管理器失败')
                            })
                          }
                          className="h-7 px-2 text-xs"
                          title="在资源管理器中定位"
                        >
                          <ExternalLink className="w-3 h-3" />
                        </Button>
                      </>
                    )}
                    {isMissing ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => runAction(async () => {
                          await repos.fileSync.purgeMissingAsset(asset.id)
                          setStatusMessage(`已清理丢失记录「${asset.original_name}」`)
                        })}
                        className="h-7 px-2 text-xs text-destructive"
                      >
                        清理记录
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => void handleTrashAsset(asset)}
                        className="h-7 px-2 text-xs text-destructive"
                        title="移入系统回收站"
                      >
                        <Trash2 className="w-3 h-3" />
                      </Button>
                    )}
                  </div>
                </div>
              )
            })
          )}
        </div>
      </Card>

      {/* Shared Move Asset Dialog (avoids rendering 500x31 select options in DOM) */}
      <Dialog open={Boolean(movingAsset)} onOpenChange={(open) => !open && setMovingAsset(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>移动文件「{movingAsset?.original_name}」</DialogTitle>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <div className="text-xs text-muted-foreground">选择目标文件夹（将同步移动硬盘原文件）：</div>
            <Select
              value={moveTargetFolderId}
              onChange={(e) => setMoveTargetFolderId(e.target.value)}
              className="w-full"
            >
              {moveCandidates.map((sf) => (
                <option key={sf.id} value={sf.id}>
                  {sf.relative_path ? sf.relative_path : `${sf.name} (根目录)`}
                </option>
              ))}
            </Select>
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setMovingAsset(null)}>
              取消
            </Button>
            <Button type="button" size="sm" onClick={() => void handleConfirmMoveAsset()}>
              确认移动
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
