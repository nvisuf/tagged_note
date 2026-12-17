import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  FileText,
  Folder as FolderIcon,
  FolderOpen,
  FolderPlus,
  ChevronRight,
  ChevronDown,
  Tag,
  Search,
  Plus,
  Moon,
  Sun,
  Trash2,
  PanelLeftClose,
  Home,
  PenTool,
  Image,
  Database,
  FlaskConical,
  Calendar,
  X,
} from 'lucide-react'
import { useAppStore, type ActiveView } from '../../store/useAppStore'
import { Badge, Button, Separator } from '@/components/ui'
import { EntityTagBar } from '../tags/EntityTagBar'
import type { TagRepository } from '../../db/repositories/tag-repo'
import type { FolderRepository } from '../../db/repositories/folder-repo'
import type { TagSchemaCache, EffectiveTagProperty } from '../../services/tag-schema-cache'
import { resolveAncestorChainEffectiveTags, type EffectiveTagInstance } from '../../services/tag-inheritance'
import type { Document, Folder } from '../../types/domain'

interface SidebarProps {
  onCreateDocument?: (folderId?: string | null) => void
  onDeleteDocument?: (id: string) => void
  onCreateFolder?: (parentId?: string | null) => void
  onDeleteFolder?: (id: string) => void
  onMoveDocumentToFolder?: (docId: string, folderId: string | null) => void
  onMoveFolder?: (folderId: string, newParentId: string | null) => void
  tagRepo?: TagRepository
  folderRepo?: FolderRepository
  tagSchemaCache?: TagSchemaCache
  onEntityTagsChanged?: () => void
}

type DragPayload =
  | { type: 'doc'; id: string; parentFolderId: string | null }
  | { type: 'folder'; id: string; parentFolderId: string | null }

interface TaggingTargetState {
  type: 'folder' | 'document'
  id: string
  name: string
  folderId?: string | null
  anchor: { x: number; y: number }
}

const POPOVER_WIDTH = 320
const POPOVER_ESTIMATED_HEIGHT = 220

const NAV_ITEMS: {
  id: ActiveView
  label: string
  testId: string
  icon: React.ComponentType<{ className?: string }>
  iconClass: string
}[] = [
  { id: 'home', label: '主页', testId: 'nav-home', icon: Home, iconClass: 'text-emerald-500' },
  { id: 'calendar', label: '日历', testId: 'nav-calendar', icon: Calendar, iconClass: 'text-yellow-500' },
  { id: 'tiptap', label: 'TipTap 编辑器', testId: 'nav-tiptap', icon: PenTool, iconClass: 'text-violet-500' },
  { id: 'gallery', label: '相册', testId: 'nav-gallery', icon: Image, iconClass: 'text-pink-500' },
  { id: 'tags', label: '标签管理', testId: 'nav-tags', icon: Tag, iconClass: 'text-yellow-500' },
  { id: 'search', label: '检索与查询', testId: 'nav-search', icon: Search, iconClass: 'text-purple-500' },
  { id: 'database', label: '数据库', testId: 'nav-database', icon: Database, iconClass: 'text-cyan-500' },
  { id: 'test', label: '测试', testId: 'nav-test', icon: FlaskConical, iconClass: 'text-orange-500' },
  { id: 'trash', label: '回收站', testId: 'nav-trash', icon: Trash2, iconClass: 'text-rose-500' },
]

export const Sidebar: React.FC<SidebarProps> = ({
  onCreateDocument,
  onDeleteDocument,
  onCreateFolder,
  onDeleteFolder,
  onMoveDocumentToFolder,
  onMoveFolder,
  tagRepo,
  folderRepo,
  tagSchemaCache,
  onEntityTagsChanged,
}) => {
  const {
    activeView,
    setActiveView,
    activeDocumentId,
    setActiveDocumentId,
    documents,
    folders,
    theme,
    toggleTheme,
    isSidebarCollapsed,
    toggleSidebar,
  } = useAppStore()

  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({})
  const [taggingTarget, setTaggingTarget] = useState<TaggingTargetState | null>(null)
  const [tagRefresh, setTagRefresh] = useState(0)
  const [draggingItem, setDraggingItem] = useState<DragPayload | null>(null)
  const [dropTargetKey, setDropTargetKey] = useState<string | null>(null)
  const tagPopoverRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!taggingTarget) return

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (document.querySelector('[data-tag-popover-portal="true"]')) return
      setTaggingTarget(null)
    }

    const handleMouseDown = (e: MouseEvent) => {
      const targetEl = e.target as Element | null
      if (!targetEl) return
      if (tagPopoverRef.current?.contains(targetEl)) return
      if (targetEl.closest('[data-tag-popover-portal="true"]')) return
      if (targetEl.closest('[role="dialog"]')) return
      setTaggingTarget(null)
    }

    let rafId = 0
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      rafId = window.requestAnimationFrame(() => {
        document.addEventListener('mousedown', handleMouseDown)
      })
    } else {
      document.addEventListener('mousedown', handleMouseDown)
    }
    window.addEventListener('keydown', handleKeyDown)

    return () => {
      if (rafId && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(rafId)
      }
      document.removeEventListener('mousedown', handleMouseDown)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [taggingTarget])

  const toggleFolderExpand = (folderId: string) => {
    setExpandedFolders((prev) => ({
      ...prev,
      [folderId]: prev[folderId] === undefined ? false : !prev[folderId],
    }))
  }

  const foldersByParent = useMemo(() => {
    const map = new Map<string | null, Folder[]>()
    for (const f of folders) {
      const pId = f.parent_id ?? null
      const list = map.get(pId) || []
      list.push(f)
      map.set(pId, list)
    }
    return map
  }, [folders])

  const docsByFolder = useMemo(() => {
    const map = new Map<string | null, Document[]>()
    for (const d of documents) {
      const fId = d.folder_id ?? null
      const list = map.get(fId) || []
      list.push(d)
      map.set(fId, list)
    }
    return map
  }, [documents])

  const allTags = useMemo(() => (tagRepo ? tagRepo.listTags() : []), [tagRepo, tagRefresh])
  const presets = useMemo(() => (tagRepo ? tagRepo.listAllPresets() : []), [tagRepo, tagRefresh])
  const tagPropertiesMap = useMemo<Record<string, EffectiveTagProperty[]>>(() => {
    if (tagSchemaCache) {
      return tagSchemaCache.getEffectivePropertiesMap()
    }
    if (!tagRepo) return {}
    const map: Record<string, EffectiveTagProperty[]> = {}
    for (const t of allTags) {
      map[t.id] = tagRepo.getTagProperties(t.id).map((p) => ({ ...p, inheritedFromTagId: null }))
    }
    return map
  }, [tagSchemaCache, tagRepo, allTags, tagRefresh])

  const taggingParentEffective = useMemo<EffectiveTagInstance[]>(() => {
    if (!taggingTarget || !tagRepo) return []
    let ancestorFolderIds: string[] = []
    if (taggingTarget.type === 'folder' && folderRepo) {
      ancestorFolderIds = folderRepo.getAncestorFolderIds(taggingTarget.id, { includeSelf: false })
    } else if (taggingTarget.type === 'document' && taggingTarget.folderId && folderRepo) {
      ancestorFolderIds = folderRepo.getAncestorFolderIds(taggingTarget.folderId, { includeSelf: true })
    }
    if (ancestorFolderIds.length === 0) return []
    const batch = tagRepo.getBatchEntityTagsAndValues(
      ancestorFolderIds.map((id) => ({ entityType: 'folder' as const, entityId: id }))
    )
    const chain = ancestorFolderIds.map((fid) => {
      const folder = folderRepo?.getFolder(fid)
      return {
        source: { entityType: 'folder' as const, entityId: fid, label: folder?.name || fid },
        bindings: batch.tagsByKey[`folder:${fid}`] || [],
        values: batch.valuesByKey[`folder:${fid}`] || [],
      }
    })
    return resolveAncestorChainEffectiveTags(chain, tagPropertiesMap)
  }, [taggingTarget, tagRepo, folderRepo, tagPropertiesMap, tagRefresh])

  const readDragPayload = (e: React.DragEvent): DragPayload | null => {
    const raw = e.dataTransfer?.getData('application/x-tagged-note-tree')
    if (raw) {
      try {
        const parsed = JSON.parse(raw)
        if (parsed && (parsed.type === 'doc' || parsed.type === 'folder') && typeof parsed.id === 'string') {
          return parsed
        }
      } catch {}
    }
    return draggingItem
  }

  const writeDragPayload = (e: React.DragEvent, payload: DragPayload) => {
    setDraggingItem(payload)
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move'
      try {
        e.dataTransfer.setData('application/x-tagged-note-tree', JSON.stringify(payload))
        e.dataTransfer.setData('text/plain', payload.id)
      } catch {}
    }
  }

  const handleDropOnFolder = (e: React.DragEvent, targetFolderId: string) => {
    e.preventDefault()
    e.stopPropagation()
    const payload = readDragPayload(e)
    setDropTargetKey(null)
    setDraggingItem(null)
    if (!payload) return

    if (payload.type === 'doc') {
      if (payload.parentFolderId !== targetFolderId) {
        onMoveDocumentToFolder?.(payload.id, targetFolderId)
        setExpandedFolders((prev) => ({ ...prev, [targetFolderId]: true }))
      }
    } else if (payload.type === 'folder') {
      if (payload.id !== targetFolderId && payload.parentFolderId !== targetFolderId) {
        onMoveFolder?.(payload.id, targetFolderId)
        setExpandedFolders((prev) => ({ ...prev, [targetFolderId]: true }))
      }
    }
  }

  const handleDropOnRoot = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    const payload = readDragPayload(e)
    setDropTargetKey(null)
    setDraggingItem(null)
    if (!payload) return

    if (payload.type === 'doc' && payload.parentFolderId !== null) {
      onMoveDocumentToFolder?.(payload.id, null)
    } else if (payload.type === 'folder' && payload.parentFolderId !== null) {
      onMoveFolder?.(payload.id, null)
    }
  }

  const openTagPopoverAtTrigger = (
    e: React.MouseEvent<HTMLElement>,
    target: Omit<TaggingTargetState, 'anchor'>
  ) => {
    e.stopPropagation()
    const rect = e.currentTarget.getBoundingClientRect()
    const rawX = rect.right > 0 ? rect.right + 8 : 264
    const rawY = rect.top > 0 ? rect.top : 120
    setTaggingTarget({
      ...target,
      anchor: { x: rawX, y: rawY },
    })
  }

  const renderDocumentRow = (doc: Document, depth: number) => {
    const isActive = activeView === 'editor' && activeDocumentId === doc.id
    const isDraggingThis = draggingItem?.type === 'doc' && draggingItem.id === doc.id
    return (
      <div
        key={doc.id}
        data-testid={`sidebar-doc-${doc.id}`}
        draggable={Boolean(onMoveDocumentToFolder)}
        onDragStart={(e) => {
          e.stopPropagation()
          writeDragPayload(e, { type: 'doc', id: doc.id, parentFolderId: doc.folder_id ?? null })
        }}
        onDragEnd={() => {
          setDraggingItem(null)
          setDropTargetKey(null)
        }}
        onClick={() => setActiveDocumentId(doc.id)}
        style={depth > 0 ? { paddingLeft: `${depth * 14 + 10}px` } : undefined}
        className={`group flex items-center justify-between px-2.5 py-1.5 rounded-md text-sm cursor-pointer transition-colors ${
          isActive
            ? 'bg-accent text-accent-foreground font-medium'
            : 'text-muted-foreground hover:bg-accent/40 hover:text-foreground'
        } ${isDraggingThis ? 'opacity-50' : ''}`}
      >
        <div className="flex items-center gap-2 truncate">
          <FileText className="w-4 h-4 shrink-0 text-muted-foreground" />
          <span className="truncate">{doc.title || '无标题文档'}</span>
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          {tagRepo && (
            <button
              type="button"
              onClick={(e) =>
                openTagPopoverAtTrigger(e, {
                  type: 'document',
                  id: doc.id,
                  name: doc.title || '无标题文档',
                  folderId: doc.folder_id ?? null,
                })
              }
              className="opacity-0 group-hover:opacity-100 hover:text-primary p-1 rounded transition-opacity"
              title="文档标签"
              data-testid={`sidebar-doc-tag-btn-${doc.id}`}
            >
              <Tag className="w-3 h-3" />
            </button>
          )}
          {onDeleteDocument && (
            <button
              onClick={(e) => {
                e.stopPropagation()
                onDeleteDocument(doc.id)
              }}
              className="opacity-0 group-hover:opacity-100 hover:text-destructive p-1 rounded transition-opacity"
              title="删除文档"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>
    )
  }

  const renderFolderBranch = (folder: Folder, depth: number): React.ReactNode => {
    const isExpanded = expandedFolders[folder.id] ?? true
    const childFolders = foldersByParent.get(folder.id) || []
    const childDocs = docsByFolder.get(folder.id) || []
    const isDropOver = dropTargetKey === `folder:${folder.id}`
    const isDraggingThis = draggingItem?.type === 'folder' && draggingItem.id === folder.id

    return (
      <div key={folder.id} data-testid={`sidebar-folder-${folder.id}`}>
        <div
          data-testid={`sidebar-folder-row-${folder.id}`}
          draggable={Boolean(onMoveFolder)}
          onDragStart={(e) => {
            e.stopPropagation()
            writeDragPayload(e, {
              type: 'folder',
              id: folder.id,
              parentFolderId: folder.parent_id ?? null,
            })
          }}
          onDragEnd={() => {
            setDraggingItem(null)
            setDropTargetKey(null)
          }}
          onDragOver={(e) => {
            if (!onMoveDocumentToFolder && !onMoveFolder) return
            e.preventDefault()
            e.stopPropagation()
            if (dropTargetKey !== `folder:${folder.id}`) {
              setDropTargetKey(`folder:${folder.id}`)
            }
          }}
          onDragLeave={(e) => {
            e.stopPropagation()
            if (dropTargetKey === `folder:${folder.id}`) {
              setDropTargetKey(null)
            }
          }}
          onDrop={(e) => handleDropOnFolder(e, folder.id)}
          style={{ paddingLeft: `${depth * 14 + 6}px` }}
          className={`group flex items-center justify-between pr-2 py-1 rounded-md text-sm text-muted-foreground hover:bg-accent/40 hover:text-foreground cursor-pointer transition-colors ${
            isDropOver ? 'bg-primary/15 ring-1 ring-primary text-foreground' : ''
          } ${isDraggingThis ? 'opacity-50' : ''}`}
          onClick={() => toggleFolderExpand(folder.id)}
        >
          <div className="flex items-center gap-1.5 truncate min-w-0">
            {isExpanded ? (
              <ChevronDown className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 shrink-0" />
            )}
            {isExpanded ? (
              <FolderOpen className="w-4 h-4 shrink-0 text-amber-500/80" />
            ) : (
              <FolderIcon className="w-4 h-4 shrink-0 text-amber-500/80" />
            )}
            <span className="truncate font-medium text-foreground/90">{folder.name}</span>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            {onCreateDocument && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  onCreateDocument(folder.id)
                }}
                className="opacity-0 group-hover:opacity-100 hover:text-foreground p-0.5 rounded transition-opacity"
                title="在文件夹中新建文档"
                data-testid={`sidebar-folder-add-doc-${folder.id}`}
              >
                <Plus className="w-3 h-3" />
              </button>
            )}
            {onCreateFolder && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  onCreateFolder(folder.id)
                }}
                className="opacity-0 group-hover:opacity-100 hover:text-foreground p-0.5 rounded transition-opacity"
                title="新建子文件夹"
                data-testid={`sidebar-folder-add-subfolder-${folder.id}`}
              >
                <FolderPlus className="w-3 h-3" />
              </button>
            )}
            {tagRepo && (
              <button
                type="button"
                onClick={(e) =>
                  openTagPopoverAtTrigger(e, {
                    type: 'folder',
                    id: folder.id,
                    name: folder.name,
                  })
                }
                className="opacity-0 group-hover:opacity-100 hover:text-primary p-0.5 rounded transition-opacity"
                title="文件夹标签"
                data-testid={`sidebar-folder-tag-btn-${folder.id}`}
              >
                <Tag className="w-3 h-3" />
              </button>
            )}
            {onDeleteFolder && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  onDeleteFolder(folder.id)
                }}
                className="opacity-0 group-hover:opacity-100 hover:text-destructive p-0.5 rounded transition-opacity"
                title="删除文件夹"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        {isExpanded && (
          <div className="space-y-0.5">
            {childFolders.map((cf) => renderFolderBranch(cf, depth + 1))}
            {childDocs.map((d) => renderDocumentRow(d, depth + 1))}
          </div>
        )}
      </div>
    )
  }

  const rootFolders = foldersByParent.get(null) || []
  const rootDocs = docsByFolder.get(null) || []
  const canDropToRoot = Boolean(draggingItem && draggingItem.parentFolderId !== null)

  const popoverCoords = taggingTarget
    ? {
        left:
          typeof window !== 'undefined'
            ? Math.min(Math.max(8, taggingTarget.anchor.x), Math.max(8, window.innerWidth - POPOVER_WIDTH - 8))
            : taggingTarget.anchor.x,
        top:
          typeof window !== 'undefined'
            ? Math.min(Math.max(8, taggingTarget.anchor.y), Math.max(8, window.innerHeight - POPOVER_ESTIMATED_HEIGHT - 8))
            : taggingTarget.anchor.y,
      }
    : null

  return (
    <aside
      data-testid="sidebar"
      className={`h-screen border-r border-border bg-card flex flex-col select-none transition-all duration-200 ease-in-out shrink-0 overflow-hidden ${
        isSidebarCollapsed ? 'w-0 border-r-0' : 'w-64'
      }`}
    >
      {/* App Branding & Collapse Button */}
      <div className="p-4 border-b border-border flex items-center justify-between min-w-[16rem]">
        <div className="flex items-center gap-2 truncate">
          <span className="text-xl">🏷️</span>
          <span className="font-bold tracking-tight text-foreground truncate">Tagged Note</span>
        </div>
        <Button
          variant="ghost"
          size="icon"
          data-testid="sidebar-collapse-btn"
          onClick={toggleSidebar}
          title="折叠侧边栏"
          className="h-7 w-7 text-muted-foreground hover:text-foreground shrink-0"
        >
          <PanelLeftClose className="w-4 h-4" />
        </Button>
      </div>

      {/* Main Views Navigation */}
      <div className="p-3 space-y-1">
        {NAV_ITEMS.map(({ id, label, testId, icon: Icon, iconClass }) => (
          <Button
            key={id}
            variant="ghost"
            onClick={() => setActiveView(id)}
            className={`w-full justify-start gap-2.5 px-3 py-2 h-auto text-sm font-medium ${
              activeView === id
                ? 'bg-accent text-accent-foreground font-semibold'
                : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground'
            }`}
            data-testid={testId}
          >
            <Icon className={`w-4 h-4 ${iconClass}`} />
            <span>{label}</span>
          </Button>
        ))}
      </div>

      <Separator className="my-1" />

      {/* Folder Tree & Document Section (also acts as root dropzone) */}
      <div
        data-testid="sidebar-root-dropzone"
        onDragOver={(e) => {
          if (!onMoveDocumentToFolder && !onMoveFolder) return
          e.preventDefault()
          if (dropTargetKey !== 'root') {
            setDropTargetKey('root')
          }
        }}
        onDragLeave={() => {
          if (dropTargetKey === 'root') {
            setDropTargetKey(null)
          }
        }}
        onDrop={handleDropOnRoot}
        className={`flex-1 overflow-y-auto px-3 py-2 transition-colors ${
          dropTargetKey === 'root' && canDropToRoot ? 'bg-primary/5 ring-1 ring-inset ring-primary/40' : ''
        }`}
      >
        <div className="flex items-center justify-between px-2 mb-2">
          <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">文档列表</span>
          <div className="flex items-center gap-1">
            {onCreateFolder && (
              <Button
                variant="ghost"
                size="sm"
                className="h-6 w-6 p-0 hover:bg-accent"
                onClick={() => onCreateFolder(null)}
                title="新建文件夹"
                data-testid="sidebar-create-folder-btn"
              >
                <FolderPlus className="w-3.5 h-3.5" />
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              className="h-6 w-6 p-0 hover:bg-accent"
              onClick={() => onCreateDocument?.(null)}
              title="新建文档"
            >
              <Plus className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>

        {canDropToRoot && (
          <div className="mx-1 mb-1.5 px-2 py-1 rounded border border-dashed border-primary/40 text-[10px] text-primary text-center bg-primary/5">
            松开以移回根目录
          </div>
        )}

        {rootFolders.length === 0 && documents.length === 0 ? (
          <div className="px-3 py-6 text-center text-xs text-muted-foreground">
            暂无文档，点击上方 + 新建
          </div>
        ) : (
          <div className="space-y-0.5">
            {rootFolders.map((f) => renderFolderBranch(f, 0))}
            {rootDocs.map((doc) => renderDocumentRow(doc, 0))}
          </div>
        )}
      </div>

      {/* Footer Info & Night Mode Toggle */}
      <div className="p-3 border-t border-border text-[11px] text-muted-foreground flex justify-between items-center min-w-[16rem]">
        <div className="flex items-center gap-2">
          <span>Local-First SQLite</span>
          <Badge variant="muted" size="sm">v0.1</Badge>
        </div>
        <Button
          variant="ghost"
          size="sm"
          data-testid="theme-toggle"
          onClick={toggleTheme}
          className="h-7 px-2 flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
          title={theme === 'dark' ? '切换到亮色模式' : '切换到暗色模式'}
        >
          {theme === 'dark' ? (
            <>
              <Sun className="w-3.5 h-3.5 text-yellow-400" />
              <span>亮色</span>
            </>
          ) : (
            <>
              <Moon className="w-3.5 h-3.5 text-slate-400" />
              <span>暗色</span>
            </>
          )}
        </Button>
      </div>

      {/* Non-modal, non-blurred anchor-positioned Tag Popover */}
      {typeof document !== 'undefined' &&
        tagRepo &&
        taggingTarget &&
        popoverCoords &&
        createPortal(
          <div
            ref={tagPopoverRef}
            data-testid="sidebar-tag-popover"
            style={{
              left: `${popoverCoords.left}px`,
              top: `${popoverCoords.top}px`,
              width: `${POPOVER_WIDTH}px`,
            }}
            onMouseDown={(e) => e.stopPropagation()}
            className="fixed z-[60] rounded-xl border border-border bg-popover text-popover-foreground p-3.5 shadow-xl space-y-2.5 animate-in fade-in duration-100"
          >
            <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold truncate">
                <Tag className="w-3.5 h-3.5 text-primary shrink-0" />
                <span className="truncate">
                  {taggingTarget.type === 'folder' ? '文件夹标签' : '文档标签'}：{taggingTarget.name}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setTaggingTarget(null)}
                className="p-0.5 rounded text-muted-foreground hover:bg-accent hover:text-foreground transition-colors shrink-0"
                aria-label="关闭标签菜单"
                data-testid="sidebar-tag-popover-close"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <p className="text-[11px] text-muted-foreground leading-snug">
              添加或修改的属性将虚拟继承给下属节点；修改主属性时可选择是否覆盖下属覆写值。
            </p>

            <EntityTagBar
              entityType={taggingTarget.type}
              entityId={taggingTarget.id}
              entityLabel={taggingTarget.name}
              tagRepo={tagRepo}
              allTags={allTags}
              presets={presets}
              tagPropertiesMap={tagPropertiesMap}
              parentEffectiveTags={taggingParentEffective}
              showInherited
              onChanged={() => {
                setTagRefresh((v) => v + 1)
                onEntityTagsChanged?.()
              }}
            />
          </div>,
          document.body
        )}
    </aside>
  )
}
