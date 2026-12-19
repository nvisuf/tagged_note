import React, { useState, useEffect } from 'react'
import {
  Trash2,
  RotateCcw,
  FileText,
  Tag as TagIcon,
  AlertTriangle,
  SlidersHorizontal,
  Bookmark,
  Folder as FolderIcon,
  Image as ImageIcon,
  Box as BoxIcon,
  HardDrive,
  FolderOpen,
  Download,
} from 'lucide-react'
import {
  Badge,
  Button,
  Card,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui'
import type {
  Document,
  Tag,
  Property,
  TagPreset,
  Folder,
  Asset,
  TrashedBlockGroup,
  RestoreBlockResult,
} from '../types/domain'
import type { DocumentRepository } from '../db/repositories/document-repo'
import type { BlockRepository } from '../db/repositories/block-repo'
import type { TagRepository } from '../db/repositories/tag-repo'
import type { FolderRepository } from '../db/repositories/folder-repo'
import type { AssetRepository } from '../db/repositories/asset-repo'
import type { BackupClientApi, FileSyncClientApi } from '../db/database-service'
import type { BackupEntry, BackupStatus } from '../server/backup-service'
import type { MaybeAsyncRepo } from '../db/rpc-client'

interface TrashViewProps {
  docRepo: MaybeAsyncRepo<DocumentRepository>
  blockRepo?: MaybeAsyncRepo<BlockRepository>
  tagRepo: MaybeAsyncRepo<TagRepository>
  folderRepo?: MaybeAsyncRepo<FolderRepository>
  assetRepo?: MaybeAsyncRepo<AssetRepository>
  fileSync?: MaybeAsyncRepo<FileSyncClientApi>
  backupService?: MaybeAsyncRepo<BackupClientApi>
  liveDocuments?: Document[]
  onDocumentRestored?: (docId: string) => void | Promise<void>
  onBlockRestored?: (result: Extract<RestoreBlockResult, { status: 'restored' }>) => void | Promise<void>
  onFolderRestored?: (folderId: string) => void | Promise<void>
  onAssetRestored?: (assetId: string) => void | Promise<void>
  onTagRestored?: (tagId: string) => void | Promise<void>
  onPropertyRestored?: (propId: string) => void | Promise<void>
  onPresetRestored?: (presetId: string) => void | Promise<void>
  onTrashCleared?: () => void | Promise<void>
}

export const TrashView: React.FC<TrashViewProps> = ({
  docRepo,
  blockRepo,
  tagRepo,
  folderRepo,
  assetRepo,
  fileSync,
  backupService,
  liveDocuments,
  onDocumentRestored,
  onBlockRestored,
  onFolderRestored,
  onAssetRestored,
  onTagRestored,
  onPropertyRestored,
  onPresetRestored,
  onTrashCleared,
}) => {
  const [trashedDocs, setTrashedDocs] = useState<Document[]>([])
  const [trashedBlocks, setTrashedBlocks] = useState<TrashedBlockGroup[]>([])
  const [trashedFolders, setTrashedFolders] = useState<Folder[]>([])
  const [trashedAssets, setTrashedAssets] = useState<Asset[]>([])
  const [trashedTags, setTrashedTags] = useState<Tag[]>([])
  const [trashedProps, setTrashedProps] = useState<Property[]>([])
  const [trashedPresets, setTrashedPresets] = useState<TagPreset[]>([])
  const [tagNamesMap, setTagNamesMap] = useState<Record<string, string>>({})
  const [activeTab, setActiveTab] = useState<
    'all' | 'documents' | 'blocks' | 'folders' | 'assets' | 'tags' | 'properties' | 'presets' | 'backups'
  >('all')
  const [isConfirmingClear, setIsConfirmingClear] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null)

  const [backups, setBackups] = useState<BackupEntry[]>([])
  const [backupStatus, setBackupStatus] = useState<BackupStatus | null>(null)
  const [isBackingUp, setIsBackingUp] = useState(false)

  const [pendingBlockRestore, setPendingBlockRestore] = useState<{
    group: TrashedBlockGroup
    reason: 'parent_doc_trashed' | 'parent_doc_missing'
    parentDocTitle: string | null
  } | null>(null)
  const [targetDocIdForRestore, setTargetDocIdForRestore] = useState<string>('__new__')
  const [availableDocs, setAvailableDocs] = useState<Document[]>([])

  const reloadBackups = async () => {
    if (!backupService) return
    try {
      const [list, status] = await Promise.all([
        Promise.resolve(backupService.listBackups()),
        Promise.resolve(backupService.getStatus()),
      ])
      setBackups(list)
      setBackupStatus(status)
    } catch (err: any) {
      setErrorMessage(err?.message || '读取备份列表失败')
    }
  }

  const reloadTrash = async () => {
    const [docs, blocks, folders, assets, tags, props, presets, liveDocs] = await Promise.all([
      Promise.resolve(docRepo.listTrashedDocuments()),
      blockRepo ? Promise.resolve(blockRepo.listTrashedBlockGroups()) : Promise.resolve([]),
      folderRepo ? Promise.resolve(folderRepo.listTrashedFolders()) : Promise.resolve([]),
      assetRepo ? Promise.resolve(assetRepo.listTrashedAssets()) : Promise.resolve([]),
      Promise.resolve(tagRepo.listTrashedTags()),
      Promise.resolve(tagRepo.listTrashedProperties()),
      Promise.resolve(tagRepo.listTrashedPresets()),
      liveDocuments ? Promise.resolve(liveDocuments) : Promise.resolve(docRepo.listDocuments()),
    ])
    setTrashedDocs(docs)
    setTrashedBlocks(blocks)
    setTrashedFolders(folders)
    setTrashedAssets(assets)
    setTrashedTags(tags)
    setTrashedProps(props)
    setTrashedPresets(presets)
    setAvailableDocs(liveDocs)

    const uniqueTagIds = Array.from(
      new Set([...presets.map((p) => p.tag_id), ...blocks.flatMap((b) => b.tagIds)])
    )
    if (uniqueTagIds.length > 0) {
      const resolvedTags = await Promise.all(
        uniqueTagIds.map((tid) => Promise.resolve(tagRepo.getTag(tid, true)))
      )
      const nextMap: Record<string, string> = {}
      uniqueTagIds.forEach((tid, idx) => {
        nextMap[tid] = resolvedTags[idx]?.name ?? tid
      })
      setTagNamesMap(nextMap)
    } else {
      setTagNamesMap({})
    }
  }

  useEffect(() => {
    void reloadTrash()
    void reloadBackups()
  }, [docRepo, blockRepo, tagRepo, folderRepo, assetRepo, backupService])

  const triggerPersist = () => {
    try {
      const db = (docRepo as any).db
      if (db && typeof db.persistNow === 'function') {
        db.persistNow()
      }
    } catch (e) {
      console.error('Failed to trigger immediate persistence:', e)
    }
  }

  const handleRestoreDoc = async (docId: string) => {
    try {
      await docRepo.restoreDocument(docId)
      triggerPersist()
      await onDocumentRestored?.(docId)
    } finally {
      await reloadTrash()
    }
  }

  const handleDeleteDocPermanently = async (docId: string) => {
    try {
      await docRepo.deleteDocument(docId)
      triggerPersist()
      await onTrashCleared?.()
    } catch (err) {
      console.error('Failed to delete document permanently:', err)
    } finally {
      await reloadTrash()
    }
  }

  const handleRestoreTag = async (tagId: string) => {
    try {
      await tagRepo.restoreTag(tagId)
      triggerPersist()
      await onTagRestored?.(tagId)
    } finally {
      await reloadTrash()
    }
  }

  const handleDeleteTagPermanently = async (tagId: string) => {
    try {
      await tagRepo.deleteTag(tagId)
      triggerPersist()
      await onTrashCleared?.()
    } catch (err) {
      console.error('Failed to delete tag permanently:', err)
    } finally {
      await reloadTrash()
    }
  }

  const handleRestoreProperty = async (propId: string) => {
    try {
      await tagRepo.restoreProperty(propId)
      triggerPersist()
      await onPropertyRestored?.(propId)
    } finally {
      await reloadTrash()
    }
  }

  const handleDeletePropertyPermanently = async (propId: string) => {
    try {
      await tagRepo.deleteTagProperty(propId)
      triggerPersist()
      await onTrashCleared?.()
    } catch (err) {
      console.error('Failed to delete property permanently:', err)
    } finally {
      await reloadTrash()
    }
  }

  const handleRestorePreset = async (presetId: string) => {
    try {
      await tagRepo.restoreTagPreset(presetId)
      triggerPersist()
      await onPresetRestored?.(presetId)
    } finally {
      await reloadTrash()
    }
  }

  const handleDeletePresetPermanently = async (presetId: string) => {
    try {
      await tagRepo.deleteTagPreset(presetId)
      triggerPersist()
      await onTrashCleared?.()
    } catch (err) {
      console.error('Failed to delete preset permanently:', err)
    } finally {
      await reloadTrash()
    }
  }

  const handleRestoreFolder = async (folder: Folder) => {
    setErrorMessage(null)
    try {
      if (fileSync) {
        await fileSync.restoreTrashedFolder(folder.id)
      } else if (folderRepo) {
        await folderRepo.restoreFolder(folder.id)
      }
      triggerPersist()
      await onFolderRestored?.(folder.id)
    } catch (err: any) {
      setErrorMessage(err?.message || '恢复文件夹失败')
    } finally {
      await reloadTrash()
    }
  }

  const handleDeleteFolderPermanently = async (folderId: string) => {
    if (!folderRepo) return
    setErrorMessage(null)
    try {
      await folderRepo.deleteFolder(folderId)
      triggerPersist()
      await onTrashCleared?.()
    } catch (err: any) {
      setErrorMessage(err?.message || '彻底删除文件夹记录失败')
    } finally {
      await reloadTrash()
    }
  }

  const handleRestoreAsset = async (asset: Asset) => {
    setErrorMessage(null)
    try {
      if (fileSync) {
        await fileSync.restoreTrashedAsset(asset.id)
      } else if (assetRepo) {
        await assetRepo.restoreAsset(asset.id)
      }
      triggerPersist()
      await onAssetRestored?.(asset.id)
    } catch (err: any) {
      setErrorMessage(err?.message || '恢复素材失败')
    } finally {
      await reloadTrash()
    }
  }

  const handleDeleteAssetPermanently = async (assetId: string) => {
    if (!assetRepo) return
    setErrorMessage(null)
    try {
      await assetRepo.deleteAsset(assetId)
      triggerPersist()
      await onTrashCleared?.()
    } catch (err: any) {
      setErrorMessage(err?.message || '彻底删除素材记录失败')
    } finally {
      await reloadTrash()
    }
  }

  const handleRestoreBlock = async (group: TrashedBlockGroup) => {
    if (!blockRepo) return
    setErrorMessage(null)
    setNoticeMessage(null)
    try {
      const res = await blockRepo.restoreBlockSubtree(group.rootBlock.id)
      if (res.status === 'restored') {
        triggerPersist()
        if (res.fallbackToEnd) {
          setNoticeMessage(`原位置已变，已恢复到《${res.documentTitle || '目标文档'}》末尾`)
        } else {
          setNoticeMessage(`已恢复到《${res.documentTitle || '原文档'}》`)
        }
        await onBlockRestored?.(res)
      } else if (res.status === 'parent_doc_trashed') {
        setTargetDocIdForRestore(availableDocs[0]?.id ?? '__new__')
        setPendingBlockRestore({
          group,
          reason: 'parent_doc_trashed',
          parentDocTitle: res.documentTitle,
        })
      } else if (res.status === 'parent_doc_missing') {
        setTargetDocIdForRestore(availableDocs[0]?.id ?? '__new__')
        setPendingBlockRestore({
          group,
          reason: 'parent_doc_missing',
          parentDocTitle: null,
        })
      }
    } catch (err: any) {
      setErrorMessage(err?.message || '恢复 Box 失败')
    } finally {
      await reloadTrash()
    }
  }

  const handleConfirmRestoreBlockWithParent = async () => {
    if (!blockRepo || !pendingBlockRestore) return
    const { group } = pendingBlockRestore
    setErrorMessage(null)
    setPendingBlockRestore(null)
    try {
      const res = await blockRepo.restoreBlockSubtree(group.rootBlock.id, {
        restoreParentDocument: true,
      })
      if (res.status === 'restored') {
        triggerPersist()
        setNoticeMessage(`已连同原文档《${res.documentTitle || '未命名'}》一起恢复`)
        await onDocumentRestored?.(res.documentId)
        await onBlockRestored?.(res)
      }
    } catch (err: any) {
      setErrorMessage(err?.message || '恢复失败')
    } finally {
      await reloadTrash()
    }
  }

  const handleConfirmRestoreBlockToTarget = async () => {
    if (!blockRepo || !pendingBlockRestore) return
    const { group } = pendingBlockRestore
    setErrorMessage(null)
    setPendingBlockRestore(null)
    try {
      let destId = targetDocIdForRestore
      if (!destId || destId === '__new__') {
        const created = await docRepo.createDocument({
          id: `doc_restored_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          title: '已恢复的 Box',
        })
        destId = created.id
      }
      const res = await blockRepo.restoreBlockSubtree(group.rootBlock.id, {
        targetDocumentId: destId,
      })
      if (res.status === 'restored') {
        triggerPersist()
        setNoticeMessage(`已恢复到《${res.documentTitle || '已恢复的 Box'}》末尾`)
        await onDocumentRestored?.(res.documentId)
        await onBlockRestored?.(res)
      }
    } catch (err: any) {
      setErrorMessage(err?.message || '恢复到目标文档失败')
    } finally {
      await reloadTrash()
    }
  }

  const handleDeleteBlockPermanently = async (rootBlockId: string) => {
    if (!blockRepo) return
    setErrorMessage(null)
    try {
      await blockRepo.deleteBlockSubtreePermanently(rootBlockId)
      triggerPersist()
      await onTrashCleared?.()
    } catch (err: any) {
      setErrorMessage(err?.message || '彻底删除 Box 失败')
    } finally {
      await reloadTrash()
    }
  }

  const handleManualBackup = async () => {
    if (!backupService || isBackingUp) return
    setIsBackingUp(true)
    setErrorMessage(null)
    setNoticeMessage(null)
    try {
      const entry = await backupService.createBackup('manual')
      setNoticeMessage(`已创建手动备份：${entry.filename}`)
      await reloadBackups()
    } catch (err: any) {
      setErrorMessage(err?.message || '创建备份失败')
    } finally {
      setIsBackingUp(false)
    }
  }

  const handleOpenBackupsFolder = async () => {
    if (!backupService) return
    setErrorMessage(null)
    try {
      await backupService.openBackupsFolder()
    } catch (err: any) {
      setErrorMessage(err?.message || '打开备份文件夹失败')
    }
  }

  const formatBytes = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / 1024 / 1024).toFixed(2)} MB`
  }

  const handleClearAll = async () => {
    setErrorMessage(null)
    try {
      await docRepo.clearTrashDocuments()
      if (blockRepo) await blockRepo.emptyTrashedBlocks()
      if (folderRepo) await folderRepo.clearTrashFolders()
      if (assetRepo) await assetRepo.clearTrashAssets()
      await tagRepo.clearTrashTags()
      await tagRepo.clearTrashProperties()
      await tagRepo.clearTrashPresets()
      triggerPersist()
      await onTrashCleared?.()
    } catch (err) {
      console.error('Failed to clear trash:', err)
    } finally {
      setIsConfirmingClear(false)
      await reloadTrash()
    }
  }

  const formatTime = (ts?: number | null) => {
    if (!ts) return ''
    const d = new Date(ts)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  }

  const totalCount =
    trashedDocs.length +
    trashedBlocks.length +
    trashedFolders.length +
    trashedAssets.length +
    trashedTags.length +
    trashedProps.length +
    trashedPresets.length
  const showDocs = activeTab === 'all' || activeTab === 'documents'
  const showBlocks = activeTab === 'all' || activeTab === 'blocks'
  const showFolders = activeTab === 'all' || activeTab === 'folders'
  const showAssets = activeTab === 'all' || activeTab === 'assets'
  const showTags = activeTab === 'all' || activeTab === 'tags'
  const showProps = activeTab === 'all' || activeTab === 'properties'
  const showPresets = activeTab === 'all' || activeTab === 'presets'

  const getTagName = (tagId: string) => {
    return tagNamesMap[tagId] ?? tagId
  }

  return (
    <div className="space-y-6 animate-in fade-in duration-150">
      {/* 1. Header & Quick Actions */}
      <div className="flex items-center justify-between border-b border-border pb-5">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-rose-500/10 text-rose-500 rounded-xl border border-rose-500/20">
            <Trash2 className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-foreground flex items-center gap-2">
              <span>回收站</span>
              <Badge variant="muted" size="pill" className="font-normal">
                共 {totalCount} 项
              </Badge>
            </h1>
            <p className="text-xs text-muted-foreground mt-0.5">
              已删除的文档、标签、属性和快捷标签会保留在此处，可随时恢复；也可以彻底删除以释放空间。
            </p>
          </div>
        </div>

        {totalCount > 0 && (
          <div>
            {isConfirmingClear ? (
              <div className="flex items-center gap-2 bg-destructive/10 border border-destructive/30 px-3 py-1.5 rounded-lg animate-in fade-in duration-150">
                <AlertTriangle className="w-4 h-4 text-destructive" />
                <span className="text-xs text-destructive font-medium">确认永久清空所有内容?</span>
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={handleClearAll}
                  className="h-7 px-2.5 text-xs"
                  data-testid="confirm-clear-trash-btn"
                >
                  确定清空
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setIsConfirmingClear(false)}
                  className="h-7 px-2.5 text-xs"
                >
                  取消
                </Button>
              </div>
            ) : (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setIsConfirmingClear(true)}
                className="text-xs gap-1.5 text-rose-500 hover:text-rose-600 hover:bg-rose-500/10 border-rose-500/30"
                data-testid="clear-trash-btn"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>清空回收站</span>
              </Button>
            )}
          </div>
        )}
      </div>

      {/* 2. Tabs */}
      <div className="flex items-center gap-2 border-b border-border pb-2 text-xs flex-wrap">
        <button
          onClick={() => setActiveTab('all')}
          className={`px-3 py-1.5 rounded-md font-medium transition-colors ${activeTab === 'all'
              ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
              : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            }`}
          data-testid="tab-all"
        >
          全部 ({totalCount})
        </button>
        <button
          onClick={() => setActiveTab('documents')}
          className={`px-3 py-1.5 rounded-md font-medium transition-colors flex items-center gap-1.5 ${activeTab === 'documents'
              ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
              : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            }`}
          data-testid="tab-documents"
        >
          <FileText className="w-3.5 h-3.5" />
          <span>文档 ({trashedDocs.length})</span>
        </button>
        {(blockRepo || trashedBlocks.length > 0) && (
          <button
            onClick={() => setActiveTab('blocks')}
            className={`px-3 py-1.5 rounded-md font-medium transition-colors flex items-center gap-1.5 ${activeTab === 'blocks'
                ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            data-testid="tab-blocks"
          >
            <BoxIcon className="w-3.5 h-3.5" />
            <span>已删 Box ({trashedBlocks.length})</span>
          </button>
        )}
        {(folderRepo || trashedFolders.length > 0) && (
          <button
            onClick={() => setActiveTab('folders')}
            className={`px-3 py-1.5 rounded-md font-medium transition-colors flex items-center gap-1.5 ${activeTab === 'folders'
                ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            data-testid="tab-folders"
          >
            <FolderIcon className="w-3.5 h-3.5" />
            <span>文件夹 ({trashedFolders.length})</span>
          </button>
        )}
        {(assetRepo || trashedAssets.length > 0) && (
          <button
            onClick={() => setActiveTab('assets')}
            className={`px-3 py-1.5 rounded-md font-medium transition-colors flex items-center gap-1.5 ${activeTab === 'assets'
                ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            data-testid="tab-assets"
          >
            <ImageIcon className="w-3.5 h-3.5" />
            <span>素材文件 ({trashedAssets.length})</span>
          </button>
        )}
        <button
          onClick={() => setActiveTab('tags')}
          className={`px-3 py-1.5 rounded-md font-medium transition-colors flex items-center gap-1.5 ${activeTab === 'tags'
              ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
              : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            }`}
          data-testid="tab-tags"
        >
          <TagIcon className="w-3.5 h-3.5" />
          <span>标签 ({trashedTags.length})</span>
        </button>
        <button
          onClick={() => setActiveTab('properties')}
          className={`px-3 py-1.5 rounded-md font-medium transition-colors flex items-center gap-1.5 ${activeTab === 'properties'
              ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
              : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            }`}
          data-testid="tab-properties"
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span>属性 ({trashedProps.length})</span>
        </button>
        <button
          onClick={() => setActiveTab('presets')}
          className={`px-3 py-1.5 rounded-md font-medium transition-colors flex items-center gap-1.5 ${activeTab === 'presets'
              ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
              : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            }`}
          data-testid="tab-presets"
        >
          <Bookmark className="w-3.5 h-3.5" />
          <span>快捷标签 ({trashedPresets.length})</span>
        </button>
        {backupService && (
          <button
            onClick={() => {
              setActiveTab('backups')
              void reloadBackups()
            }}
            className={`ml-auto px-3 py-1.5 rounded-md font-medium transition-colors flex items-center gap-1.5 ${activeTab === 'backups'
                ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            data-testid="tab-backups"
          >
            <HardDrive className="w-3.5 h-3.5" />
            <span>数据备份 ({backups.length})</span>
          </button>
        )}
      </div>

      {/* 3. Status banners */}
      {errorMessage && (
        <div className="px-3 py-2 rounded-lg bg-destructive/10 border border-destructive/30 text-xs text-destructive">
          {errorMessage}
        </div>
      )}
      {noticeMessage && (
        <div className="px-3 py-2 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-600 dark:text-emerald-400">
          {noticeMessage}
        </div>
      )}

      {/* 4. List Content */}
      {activeTab === 'backups' ? (
        <div className="space-y-4" data-testid="backups-panel">
          <Card className="p-4 flex flex-wrap items-center justify-between gap-4 shadow-none">
            <div className="space-y-1">
              <div className="text-sm font-semibold text-foreground flex items-center gap-2">
                <HardDrive className="w-4 h-4 text-primary" />
                <span>数据库自动备份</span>
              </div>
              <p className="text-xs text-muted-foreground">
                每 15 分钟检测到数据库变动时自动备份（保留最近 12 份 + 7 天每日 1 份 + 4 周每周 1 份）。仅备份数据库本身，不包含缩略图缓存。
              </p>
              <div className="text-[11px] text-muted-foreground flex flex-wrap gap-3 pt-1">
                <span>
                  最近备份：{backupStatus?.lastBackupAt ? formatTime(backupStatus.lastBackupAt) : '暂无'}
                </span>
                <span>备份数量：{backupStatus?.count ?? backups.length} 份</span>
                <span>总占用：{formatBytes(backupStatus?.totalBytes ?? 0)}</span>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                variant="outline"
                size="sm"
                onClick={handleOpenBackupsFolder}
                className="text-xs gap-1.5"
                data-testid="open-backups-folder-btn"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>打开备份文件夹</span>
              </Button>
              <Button
                size="sm"
                onClick={handleManualBackup}
                disabled={isBackingUp}
                className="text-xs gap-1.5"
                data-testid="manual-backup-btn"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{isBackingUp ? '备份中...' : '立即备份'}</span>
              </Button>
            </div>
          </Card>

          {backups.length === 0 ? (
            <div className="py-12 text-center text-xs text-muted-foreground">
              暂无备份文件，点击「立即备份」生成第一份本地快照。
            </div>
          ) : (
            <div className="space-y-1.5">
              {backups.map((b) => (
                <Card
                  key={b.filename}
                  className="flex items-center justify-between p-3 shadow-none text-xs"
                  data-testid={`backup-entry-${b.filename}`}
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-medium text-foreground truncate">{b.filename}</span>
                      <Badge
                        variant="muted"
                        size="sm"
                        className={
                          b.kind === 'manual'
                            ? 'text-blue-600 dark:text-blue-400'
                            : b.kind === 'migration'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-emerald-600 dark:text-emerald-400'
                        }
                      >
                        {b.kind === 'manual' ? '手动' : b.kind === 'migration' ? '升级前' : '自动'}
                      </Badge>
                    </div>
                    <div className="text-[11px] text-muted-foreground flex gap-3">
                      <span>{formatTime(b.createdAt)}</span>
                      <span>{formatBytes(b.sizeBytes)}</span>
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
      ) : totalCount === 0 ? (
        <div className="py-20 text-center space-y-3">
          <div className="w-12 h-12 rounded-full bg-muted/60 text-muted-foreground mx-auto flex items-center justify-center">
            <Trash2 className="w-6 h-6 opacity-40" />
          </div>
          <p className="text-sm text-muted-foreground font-medium">回收站是空的</p>
          <p className="text-xs text-muted-foreground/80">删除的文档、Box、文件夹、素材文件、标签、属性和快捷标签会出现在这里</p>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Trashed Boxes */}
          {showBlocks && trashedBlocks.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                <BoxIcon className="w-3.5 h-3.5 text-violet-500" />
                <span>已删除 Box ({trashedBlocks.length})</span>
              </div>
              <div className="space-y-1.5">
                {trashedBlocks.map((group) => {
                  const b = group.rootBlock
                  const preview = (b.content_text || '').trim().replace(/\s+/g, ' ').slice(0, 120) || '（无纯文本内容，可能包含图片/表格/标签）'
                  return (
                    <Card
                      key={b.id}
                      className="flex items-center justify-between gap-3 p-3 shadow-none hover:border-muted-foreground/30 transition-all text-xs"
                      data-testid={`trashed-block-${b.id}`}
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="font-medium text-foreground truncate">{preview}</div>
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                          <span>所属文档：{group.documentTitle ?? '原文档已彻底删除'}</span>
                          {group.documentDeletedAt != null && (
                            <Badge variant="muted" size="sm" className="text-amber-600 dark:text-amber-400">
                              原文档在回收站
                            </Badge>
                          )}
                          {group.descendantCount > 0 && (
                            <Badge variant="muted" size="sm">
                              含 {group.descendantCount} 个子块
                            </Badge>
                          )}
                          {group.tagIds.map((tid) => (
                            <Badge key={tid} variant="muted" size="sm">
                              #{getTagName(tid)}
                            </Badge>
                          ))}
                          <span>删除时间：{formatTime(b.deleted_at)}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handleRestoreBlock(group)}
                          className="h-7 px-2.5 text-xs gap-1 text-primary hover:text-primary hover:bg-primary/10 border-primary/30"
                          title="还原 Box"
                          data-testid={`restore-block-${b.id}`}
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>还原</span>
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handleDeleteBlockPermanently(b.id)}
                          className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive hover:bg-destructive/10 hover:border-destructive/30"
                          title="永久彻底删除"
                          data-testid={`perm-delete-block-${b.id}`}
                        >
                          <Trash2 className="w-3 h-3" />
                        </Button>
                      </div>
                    </Card>
                  )
                })}
              </div>
            </div>
          )}

          {/* Trashed Folders */}
          {showFolders && trashedFolders.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                <FolderIcon className="w-3.5 h-3.5 text-cyan-500" />
                <span>已删除文件夹 ({trashedFolders.length})</span>
              </div>
              <div className="space-y-1.5">
                {trashedFolders.map((folder) => (
                  <Card
                    key={folder.id}
                    className="flex items-center justify-between p-3 shadow-none hover:border-muted-foreground/30 transition-all text-xs"
                    data-testid={`trashed-folder-${folder.id}`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <FolderIcon className={`w-4 h-4 shrink-0 ${folder.root_id ? 'text-cyan-500' : 'text-amber-500'}`} />
                      <div className="min-w-0">
                        <div className="font-semibold text-foreground flex items-center gap-2 truncate">
                          <span>{folder.name}</span>
                          <Badge variant="muted" size="sm">
                            {folder.root_id ? '本地同步目录' : '笔记文件夹'}
                          </Badge>
                        </div>
                        <div className="text-[11px] text-muted-foreground mt-0.5 truncate">
                          {folder.relative_path ? `原路径: ${folder.relative_path} · ` : ''}
                          删除时间: {formatTime(folder.deleted_at)}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void handleRestoreFolder(folder)}
                        className="h-7 px-2.5 text-xs gap-1 text-primary hover:text-primary hover:bg-primary/10 border-primary/30"
                        title={folder.root_id ? '从系统回收站还原文件夹与索引' : '恢复文件夹'}
                        data-testid={`restore-folder-${folder.id}`}
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>恢复</span>
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void handleDeleteFolderPermanently(folder.id)}
                        className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive hover:bg-destructive/10 hover:border-destructive/30"
                        title="永久彻底删除数据库记录"
                        data-testid={`perm-delete-folder-${folder.id}`}
                      >
                        <Trash2 className="w-3 h-3" />
                      </Button>
                    </div>
                  </Card>
                ))}
              </div>
            </div>
          )}

          {/* Trashed Assets */}
          {showAssets && trashedAssets.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                <ImageIcon className="w-3.5 h-3.5 text-pink-500" />
                <span>已删除素材文件 ({trashedAssets.length})</span>
              </div>
              <div className="space-y-1.5">
                {trashedAssets.map((asset) => (
                  <Card
                    key={asset.id}
                    className="flex items-center justify-between p-3 shadow-none hover:border-muted-foreground/30 transition-all text-xs"
                    data-testid={`trashed-asset-${asset.id}`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <ImageIcon className="w-4 h-4 text-pink-500 shrink-0" />
                      <div className="min-w-0">
                        <div className="font-semibold text-foreground truncate">{asset.original_name}</div>
                        <div className="text-[11px] text-muted-foreground mt-0.5 font-mono truncate">
                          {asset.relative_path} · 删除时间: {formatTime(asset.deleted_at)}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void handleRestoreAsset(asset)}
                        className="h-7 px-2.5 text-xs gap-1 text-primary hover:text-primary hover:bg-primary/10 border-primary/30"
                        title="从系统回收站还原原文件与标签索引"
                        data-testid={`restore-asset-${asset.id}`}
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>恢复</span>
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void handleDeleteAssetPermanently(asset.id)}
                        className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive hover:bg-destructive/10 hover:border-destructive/30"
                        title="永久彻底删除数据库索引与标签"
                        data-testid={`perm-delete-asset-${asset.id}`}
                      >
                        <Trash2 className="w-3 h-3" />
                      </Button>
                    </div>
                  </Card>
                ))}
              </div>
            </div>
          )}

          {/* Trashed Documents */}
          {showDocs && trashedDocs.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5" />
                <span>已删除文档 ({trashedDocs.length})</span>
              </div>
              <div className="space-y-1.5">
                {trashedDocs.map((doc) => (
                  <Card
                    key={doc.id}
                    className="flex items-center justify-between p-3 shadow-none hover:border-muted-foreground/30 transition-all text-xs"
                    data-testid={`trashed-doc-${doc.id}`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <FileText className="w-4 h-4 text-muted-foreground shrink-0" />
                      <div className="min-w-0">
                        <div className="font-semibold text-foreground truncate">{doc.title || '无标题文档'}</div>
                        <div className="text-[11px] text-muted-foreground mt-0.5">
                          删除时间: {formatTime(doc.deleted_at)}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleRestoreDoc(doc.id)}
                        className="h-7 px-2.5 text-xs gap-1 text-primary hover:text-primary hover:bg-primary/10 border-primary/30"
                        title="恢复文档"
                        data-testid={`restore-doc-${doc.id}`}
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>恢复</span>
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleDeleteDocPermanently(doc.id)}
                        className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive hover:bg-destructive/10 hover:border-destructive/30"
                        title="永久彻底删除"
                        data-testid={`perm-delete-doc-${doc.id}`}
                      >
                        <Trash2 className="w-3 h-3" />
                      </Button>
                    </div>
                  </Card>
                ))}
              </div>
            </div>
          )}

          {/* Trashed Tags */}
          {showTags && trashedTags.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                <TagIcon className="w-3.5 h-3.5 text-blue-500" />
                <span>已删除标签 ({trashedTags.length})</span>
              </div>
              <div className="space-y-1.5">
                {trashedTags.map((tag) => (
                  <Card
                    key={tag.id}
                    className="flex items-center justify-between p-3 shadow-none hover:border-muted-foreground/30 transition-all text-xs"
                    data-testid={`trashed-tag-${tag.id}`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="text-lg shrink-0">{tag.icon || '🏷️'}</span>
                      <div className="min-w-0">
                        <div className="font-semibold text-foreground flex items-center gap-2 truncate">
                          <span>{tag.name}</span>
                          <span className="text-[10px] text-muted-foreground font-mono">UID: {tag.id}</span>
                        </div>
                        <div className="text-[11px] text-muted-foreground mt-0.5">
                          删除时间: {formatTime(tag.deleted_at)}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleRestoreTag(tag.id)}
                        className="h-7 px-2.5 text-xs gap-1 text-primary hover:text-primary hover:bg-primary/10 border-primary/30"
                        title="恢复标签"
                        data-testid={`restore-tag-${tag.id}`}
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>恢复</span>
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleDeleteTagPermanently(tag.id)}
                        className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive hover:bg-destructive/10 hover:border-destructive/30"
                        title="永久彻底删除"
                        data-testid={`perm-delete-tag-${tag.id}`}
                      >
                        <Trash2 className="w-3 h-3" />
                      </Button>
                    </div>
                  </Card>
                ))}
              </div>
            </div>
          )}

          {/* Trashed Properties */}
          {showProps && trashedProps.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                <SlidersHorizontal className="w-3.5 h-3.5 text-amber-500" />
                <span>已删除属性 ({trashedProps.length})</span>
              </div>
              <div className="space-y-1.5">
                {trashedProps.map((prop) => (
                  <Card
                    key={prop.id}
                    className="flex items-center justify-between p-3 shadow-none hover:border-muted-foreground/30 transition-all text-xs"
                    data-testid={`trashed-prop-${prop.id}`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="p-1.5 bg-amber-500/10 text-amber-500 rounded-lg shrink-0">
                        <SlidersHorizontal className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="font-semibold text-foreground flex items-center gap-2 truncate">
                          <span>{prop.name}</span>
                          <Badge variant="muted" size="sm" className="font-mono">
                            {prop.type}
                          </Badge>
                          <span className="text-[10px] text-muted-foreground font-mono">UID: {prop.id}</span>
                        </div>
                        <div className="text-[11px] text-muted-foreground mt-0.5">
                          删除时间: {formatTime(prop.deleted_at)}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleRestoreProperty(prop.id)}
                        className="h-7 px-2.5 text-xs gap-1 text-primary hover:text-primary hover:bg-primary/10 border-primary/30"
                        title="恢复属性"
                        data-testid={`restore-prop-${prop.id}`}
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>恢复</span>
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleDeletePropertyPermanently(prop.id)}
                        className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive hover:bg-destructive/10 hover:border-destructive/30"
                        title="永久彻底删除"
                        data-testid={`perm-delete-prop-${prop.id}`}
                      >
                        <Trash2 className="w-3 h-3" />
                      </Button>
                    </div>
                  </Card>
                ))}
              </div>
            </div>
          )}

          {/* Trashed Presets */}
          {showPresets && trashedPresets.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                <Bookmark className="w-3.5 h-3.5 text-purple-500" />
                <span>已删除快捷标签 ({trashedPresets.length})</span>
              </div>
              <div className="space-y-1.5">
                {trashedPresets.map((preset) => (
                  <Card
                    key={preset.id}
                    className="flex items-center justify-between p-3 shadow-none hover:border-muted-foreground/30 transition-all text-xs"
                    data-testid={`trashed-preset-${preset.id}`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="text-lg shrink-0">{preset.icon || '🔖'}</span>
                      <div className="min-w-0">
                        <div className="font-semibold text-foreground flex items-center gap-2 truncate">
                          <span>{preset.name}</span>
                          <Badge variant="muted" size="sm">
                            所属标签: {getTagName(preset.tag_id)}
                          </Badge>
                          <span className="text-[10px] text-muted-foreground font-mono">UID: {preset.id}</span>
                        </div>
                        <div className="text-[11px] text-muted-foreground mt-0.5 flex items-center gap-2">
                          <span>删除时间: {formatTime(preset.deleted_at)}</span>
                          {preset.preset_values && Object.keys(preset.preset_values).length > 0 && (
                            <span className="text-[10px] text-muted-foreground/80 truncate">
                              ({Object.entries(preset.preset_values).map(([k, v]) => `${k}: ${String(v)}`).join(', ')})
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleRestorePreset(preset.id)}
                        className="h-7 px-2.5 text-xs gap-1 text-primary hover:text-primary hover:bg-primary/10 border-primary/30"
                        title="恢复快捷标签"
                        data-testid={`restore-preset-${preset.id}`}
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>恢复</span>
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleDeletePresetPermanently(preset.id)}
                        className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive hover:bg-destructive/10 hover:border-destructive/30"
                        title="永久彻底删除"
                        data-testid={`perm-delete-preset-${preset.id}`}
                      >
                        <Trash2 className="w-3 h-3" />
                      </Button>
                    </div>
                  </Card>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      <Dialog
        open={pendingBlockRestore !== null}
        onOpenChange={(open) => {
          if (!open) setPendingBlockRestore(null)
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {pendingBlockRestore?.reason === 'parent_doc_trashed'
                ? '原文档在回收站中'
                : '原文档已不存在'}
            </DialogTitle>
            <DialogDescription>
              {pendingBlockRestore?.reason === 'parent_doc_trashed'
                ? `这个 Box 属于已删除的文档《${pendingBlockRestore.parentDocTitle || '未命名'}》。请选择恢复方式：`
                : '这个 Box 的原文档已被彻底删除。请选择要恢复到哪篇文档末尾：'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2 text-xs">
            <label className="block text-muted-foreground">恢复到指定文档末尾：</label>
            <select
              value={targetDocIdForRestore}
              onChange={(e) => setTargetDocIdForRestore(e.target.value)}
              className="w-full h-9 px-2.5 rounded-md border border-border bg-background text-foreground text-xs"
              data-testid="restore-target-doc-select"
            >
              {availableDocs.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title || '无标题文档'}
                </option>
              ))}
              <option value="__new__">+ 新建文档「已恢复的 Box」</option>
            </select>
          </div>
          <DialogFooter className="flex flex-wrap gap-2 justify-end">
            <Button variant="outline" size="sm" onClick={() => setPendingBlockRestore(null)}>
              取消
            </Button>
            {pendingBlockRestore?.reason === 'parent_doc_trashed' && (
              <Button
                variant="outline"
                size="sm"
                onClick={handleConfirmRestoreBlockWithParent}
                data-testid="restore-with-parent-doc-btn"
              >
                连同原文档一起恢复
              </Button>
            )}
            <Button
              size="sm"
              onClick={handleConfirmRestoreBlockToTarget}
              data-testid="restore-to-target-doc-btn"
            >
              恢复到所选文档
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
