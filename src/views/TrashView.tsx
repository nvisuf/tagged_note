import React, { useState, useEffect } from 'react'
import { Trash2, RotateCcw, FileText, Tag as TagIcon, AlertTriangle, SlidersHorizontal, Bookmark } from 'lucide-react'
import { Button } from '../components/ui/button'
import type { Document, Tag, Property, TagPreset } from '../types/domain'
import type { DocumentRepository } from '../db/repositories/document-repo'
import type { TagRepository } from '../db/repositories/tag-repo'

interface TrashViewProps {
  docRepo: DocumentRepository
  tagRepo: TagRepository
  onDocumentRestored?: (docId: string) => void
  onTagRestored?: (tagId: string) => void
  onPropertyRestored?: (propId: string) => void
  onPresetRestored?: (presetId: string) => void
  onTrashCleared?: () => void
}

export const TrashView: React.FC<TrashViewProps> = ({
  docRepo,
  tagRepo,
  onDocumentRestored,
  onTagRestored,
  onPropertyRestored,
  onPresetRestored,
  onTrashCleared,
}) => {
  const [trashedDocs, setTrashedDocs] = useState<Document[]>([])
  const [trashedTags, setTrashedTags] = useState<Tag[]>([])
  const [trashedProps, setTrashedProps] = useState<Property[]>([])
  const [trashedPresets, setTrashedPresets] = useState<TagPreset[]>([])
  const [activeTab, setActiveTab] = useState<'all' | 'documents' | 'tags' | 'properties' | 'presets'>('all')
  const [isConfirmingClear, setIsConfirmingClear] = useState(false)

  const reloadTrash = () => {
    setTrashedDocs(docRepo.listTrashedDocuments())
    setTrashedTags(tagRepo.listTrashedTags())
    setTrashedProps(tagRepo.listTrashedProperties())
    setTrashedPresets(tagRepo.listTrashedPresets())
  }

  useEffect(() => {
    reloadTrash()
  }, [docRepo, tagRepo])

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

  const handleRestoreDoc = (docId: string) => {
    try {
      docRepo.restoreDocument(docId)
      triggerPersist()
      onDocumentRestored?.(docId)
    } finally {
      reloadTrash()
    }
  }

  const handleDeleteDocPermanently = (docId: string) => {
    try {
      docRepo.deleteDocument(docId)
      triggerPersist()
      onTrashCleared?.()
    } catch (err) {
      console.error('Failed to delete document permanently:', err)
    } finally {
      reloadTrash()
    }
  }

  const handleRestoreTag = (tagId: string) => {
    try {
      tagRepo.restoreTag(tagId)
      triggerPersist()
      onTagRestored?.(tagId)
    } finally {
      reloadTrash()
    }
  }

  const handleDeleteTagPermanently = (tagId: string) => {
    try {
      tagRepo.deleteTag(tagId)
      triggerPersist()
      onTrashCleared?.()
    } catch (err) {
      console.error('Failed to delete tag permanently:', err)
    } finally {
      reloadTrash()
    }
  }

  const handleRestoreProperty = (propId: string) => {
    try {
      tagRepo.restoreProperty(propId)
      triggerPersist()
      onPropertyRestored?.(propId)
    } finally {
      reloadTrash()
    }
  }

  const handleDeletePropertyPermanently = (propId: string) => {
    try {
      tagRepo.deleteTagProperty(propId)
      triggerPersist()
      onTrashCleared?.()
    } catch (err) {
      console.error('Failed to delete property permanently:', err)
    } finally {
      reloadTrash()
    }
  }

  const handleRestorePreset = (presetId: string) => {
    try {
      tagRepo.restoreTagPreset(presetId)
      triggerPersist()
      onPresetRestored?.(presetId)
    } finally {
      reloadTrash()
    }
  }

  const handleDeletePresetPermanently = (presetId: string) => {
    try {
      tagRepo.deleteTagPreset(presetId)
      triggerPersist()
      onTrashCleared?.()
    } catch (err) {
      console.error('Failed to delete preset permanently:', err)
    } finally {
      reloadTrash()
    }
  }

  const handleClearAll = () => {
    try {
      docRepo.clearTrashDocuments()
      tagRepo.clearTrashTags()
      tagRepo.clearTrashProperties()
      tagRepo.clearTrashPresets()
      triggerPersist()
      onTrashCleared?.()
    } catch (err) {
      console.error('Failed to clear trash:', err)
    } finally {
      setIsConfirmingClear(false)
      reloadTrash()
    }
  }

  const formatTime = (ts?: number | null) => {
    if (!ts) return ''
    const d = new Date(ts)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  }

  const totalCount = trashedDocs.length + trashedTags.length + trashedProps.length + trashedPresets.length
  const showDocs = activeTab === 'all' || activeTab === 'documents'
  const showTags = activeTab === 'all' || activeTab === 'tags'
  const showProps = activeTab === 'all' || activeTab === 'properties'
  const showPresets = activeTab === 'all' || activeTab === 'presets'

  const getTagName = (tagId: string) => {
    const tag = tagRepo.getTag(tagId, true)
    return tag ? tag.name : tagId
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
              <span className="text-xs font-normal px-2 py-0.5 rounded-full bg-muted text-muted-foreground">
                共 {totalCount} 项
              </span>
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
          className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
            activeTab === 'all'
              ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
              : 'text-muted-foreground hover:bg-muted hover:text-foreground'
          }`}
          data-testid="tab-all"
        >
          全部 ({totalCount})
        </button>
        <button
          onClick={() => setActiveTab('documents')}
          className={`px-3 py-1.5 rounded-md font-medium transition-colors flex items-center gap-1.5 ${
            activeTab === 'documents'
              ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
              : 'text-muted-foreground hover:bg-muted hover:text-foreground'
          }`}
          data-testid="tab-documents"
        >
          <FileText className="w-3.5 h-3.5" />
          <span>文档 ({trashedDocs.length})</span>
        </button>
        <button
          onClick={() => setActiveTab('tags')}
          className={`px-3 py-1.5 rounded-md font-medium transition-colors flex items-center gap-1.5 ${
            activeTab === 'tags'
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
          className={`px-3 py-1.5 rounded-md font-medium transition-colors flex items-center gap-1.5 ${
            activeTab === 'properties'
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
          className={`px-3 py-1.5 rounded-md font-medium transition-colors flex items-center gap-1.5 ${
            activeTab === 'presets'
              ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
              : 'text-muted-foreground hover:bg-muted hover:text-foreground'
          }`}
          data-testid="tab-presets"
        >
          <Bookmark className="w-3.5 h-3.5" />
          <span>快捷标签 ({trashedPresets.length})</span>
        </button>
      </div>

      {/* 3. List Content */}
      {totalCount === 0 ? (
        <div className="py-20 text-center space-y-3">
          <div className="w-12 h-12 rounded-full bg-muted/60 text-muted-foreground mx-auto flex items-center justify-center">
            <Trash2 className="w-6 h-6 opacity-40" />
          </div>
          <p className="text-sm text-muted-foreground font-medium">回收站是空的</p>
          <p className="text-xs text-muted-foreground/80">删除的文档、标签、属性和快捷标签会首先出现在这里</p>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Trashed Documents */}
          {showDocs && trashedDocs.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5" />
                <span>已删除文档 ({trashedDocs.length})</span>
              </div>
              <div className="space-y-1.5">
                {trashedDocs.map((doc) => (
                  <div
                    key={doc.id}
                    className="flex items-center justify-between p-3 bg-card border border-border rounded-xl hover:border-muted-foreground/30 transition-all text-xs"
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
                  </div>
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
                  <div
                    key={tag.id}
                    className="flex items-center justify-between p-3 bg-card border border-border rounded-xl hover:border-muted-foreground/30 transition-all text-xs"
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
                  </div>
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
                  <div
                    key={prop.id}
                    className="flex items-center justify-between p-3 bg-card border border-border rounded-xl hover:border-muted-foreground/30 transition-all text-xs"
                    data-testid={`trashed-prop-${prop.id}`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="p-1.5 bg-amber-500/10 text-amber-500 rounded-lg shrink-0">
                        <SlidersHorizontal className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="font-semibold text-foreground flex items-center gap-2 truncate">
                          <span>{prop.name}</span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground font-mono">
                            {prop.type}
                          </span>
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
                  </div>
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
                  <div
                    key={preset.id}
                    className="flex items-center justify-between p-3 bg-card border border-border rounded-xl hover:border-muted-foreground/30 transition-all text-xs"
                    data-testid={`trashed-preset-${preset.id}`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="text-lg shrink-0">{preset.icon || '🔖'}</span>
                      <div className="min-w-0">
                        <div className="font-semibold text-foreground flex items-center gap-2 truncate">
                          <span>{preset.name}</span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                            所属标签: {getTagName(preset.tag_id)}
                          </span>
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
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
