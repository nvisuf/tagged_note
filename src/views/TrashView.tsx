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
} from 'lucide-react'
import { Badge, Button, Card } from '@/components/ui'
import type { Document, Tag, Property, TagPreset, Folder, Asset } from '../types/domain'
import type { DocumentRepository } from '../db/repositories/document-repo'
import type { TagRepository } from '../db/repositories/tag-repo'
import type { FolderRepository } from '../db/repositories/folder-repo'
import type { AssetRepository } from '../db/repositories/asset-repo'
import type { FileSyncClientApi } from '../db/database-service'
import type { MaybeAsyncRepo } from '../db/rpc-client'

interface TrashViewProps {
  docRepo: MaybeAsyncRepo<DocumentRepository>
  tagRepo: MaybeAsyncRepo<TagRepository>
  folderRepo?: MaybeAsyncRepo<FolderRepository>
  assetRepo?: MaybeAsyncRepo<AssetRepository>
  fileSync?: MaybeAsyncRepo<FileSyncClientApi>
  onDocumentRestored?: (docId: string) => void | Promise<void>
  onFolderRestored?: (folderId: string) => void | Promise<void>
  onAssetRestored?: (assetId: string) => void | Promise<void>
  onTagRestored?: (tagId: string) => void | Promise<void>
  onPropertyRestored?: (propId: string) => void | Promise<void>
  onPresetRestored?: (presetId: string) => void | Promise<void>
  onTrashCleared?: () => void | Promise<void>
}

export const TrashView: React.FC<TrashViewProps> = ({
  docRepo,
  tagRepo,
  folderRepo,
  assetRepo,
  fileSync,
  onDocumentRestored,
  onFolderRestored,
  onAssetRestored,
  onTagRestored,
  onPropertyRestored,
  onPresetRestored,
  onTrashCleared,
}) => {
  const [trashedDocs, setTrashedDocs] = useState<Document[]>([])
  const [trashedFolders, setTrashedFolders] = useState<Folder[]>([])
  const [trashedAssets, setTrashedAssets] = useState<Asset[]>([])
  const [trashedTags, setTrashedTags] = useState<Tag[]>([])
  const [trashedProps, setTrashedProps] = useState<Property[]>([])
  const [trashedPresets, setTrashedPresets] = useState<TagPreset[]>([])
  const [tagNamesMap, setTagNamesMap] = useState<Record<string, string>>({})
  const [activeTab, setActiveTab] = useState<
    'all' | 'documents' | 'folders' | 'assets' | 'tags' | 'properties' | 'presets'
  >('all')
  const [isConfirmingClear, setIsConfirmingClear] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const reloadTrash = async () => {
    const [docs, folders, assets, tags, props, presets] = await Promise.all([
      Promise.resolve(docRepo.listTrashedDocuments()),
      folderRepo ? Promise.resolve(folderRepo.listTrashedFolders()) : Promise.resolve([]),
      assetRepo ? Promise.resolve(assetRepo.listTrashedAssets()) : Promise.resolve([]),
      Promise.resolve(tagRepo.listTrashedTags()),
      Promise.resolve(tagRepo.listTrashedProperties()),
      Promise.resolve(tagRepo.listTrashedPresets()),
    ])
    setTrashedDocs(docs)
    setTrashedFolders(folders)
    setTrashedAssets(assets)
    setTrashedTags(tags)
    setTrashedProps(props)
    setTrashedPresets(presets)

    const uniqueTagIds = Array.from(new Set(presets.map((p) => p.tag_id)))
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
  }, [docRepo, tagRepo, folderRepo, assetRepo])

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

  const handleClearAll = async () => {
    setErrorMessage(null)
    try {
      await docRepo.clearTrashDocuments()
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
    trashedFolders.length +
    trashedAssets.length +
    trashedTags.length +
    trashedProps.length +
    trashedPresets.length
  const showDocs = activeTab === 'all' || activeTab === 'documents'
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
      </div>

      {/* 3. Error banner */}
      {errorMessage && (
        <div className="px-3 py-2 rounded-lg bg-destructive/10 border border-destructive/30 text-xs text-destructive">
          {errorMessage}
        </div>
      )}

      {/* 4. List Content */}
      {totalCount === 0 ? (
        <div className="py-20 text-center space-y-3">
          <div className="w-12 h-12 rounded-full bg-muted/60 text-muted-foreground mx-auto flex items-center justify-center">
            <Trash2 className="w-6 h-6 opacity-40" />
          </div>
          <p className="text-sm text-muted-foreground font-medium">回收站是空的</p>
          <p className="text-xs text-muted-foreground/80">删除的文档、文件夹、素材文件、标签、属性和快捷标签会出现在这里</p>
        </div>
      ) : (
        <div className="space-y-6">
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
    </div>
  )
}
