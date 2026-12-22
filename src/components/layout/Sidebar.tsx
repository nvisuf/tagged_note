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
  PanelLeft,
  PanelLeftClose,
  Home,
  Database,
  Calendar,
  X,
  GripVertical,
  HardDrive,
  RefreshCw,
  Pencil,
  ExternalLink,
  AlertTriangle,
  Layers,
  Paperclip,
  Upload,
  Table2,
  Columns2,
  Rows2,
} from 'lucide-react'
import { DEFAULT_STORAGE_ROOT_ID } from '../../types/domain'
import {
  cancelCloseSidebarPeek,
  closeSidebarPeekImmediately,
  scheduleCloseSidebarPeek,
} from './sidebar-hover'
import {
  useAppStore,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_MAX_WIDTH,
  type ActiveView,
  type SidebarSectionId,
} from '../../store/useAppStore'
import { Badge, Button, Separator, useContextMenu, type ContextMenuItem } from '@/components/ui'
import { EntityTagBar } from '../tags/EntityTagBar'
import type { TagRepository } from '../../db/repositories/tag-repo'
import type { FolderRepository } from '../../db/repositories/folder-repo'
import type { MaybeAsyncRepo } from '../../db/rpc-client'
import type { TagSchemaCacheReader, EffectiveTagProperty } from '../../services/tag-schema-cache'
import { resolveAncestorChainEffectiveTags, type EffectiveTagInstance } from '../../services/tag-inheritance'
import type { Document, Folder, Tag as TagModel, TagPreset } from '../../types/domain'

interface SidebarProps {
  onCreateDocument?: (folderId?: string | null) => void
  onDeleteDocument?: (id: string) => void
  onCreateFolder?: (parentId?: string | null) => void
  onRenameFolder?: (folder: Folder) => void
  onDeleteFolder?: (id: string) => void
  onMoveDocumentToFolder?: (docId: string, folderId: string | null) => void
  onMoveFolder?: (folderId: string, newParentId: string | null) => void
  onMoveAssetsToFolder?: (assetIds: string[], targetFolderId: string) => void | Promise<void>
  onRevealFolder?: (folderId: string) => void
  onBindStorageRoot?: () => void
  onScanAllRoots?: () => void
  missingAssetsCount?: number
  tagRepo?: MaybeAsyncRepo<TagRepository>
  folderRepo?: MaybeAsyncRepo<FolderRepository>
  tagSchemaCache?: TagSchemaCacheReader
  onEntityTagsChanged?: () => void
}

type DragPayload =
  | { type: 'doc'; id: string; parentFolderId: string | null }
  | { type: 'folder'; id: string; parentFolderId: string | null; rootId?: string | null }
  | { type: 'asset'; assetIds: string[]; rootId?: string | null }

interface TaggingTargetState {
  type: 'folder' | 'document'
  id: string
  name: string
  folderId?: string | null
  anchor: { x: number; y: number }
}

const POPOVER_WIDTH = 320
const POPOVER_ESTIMATED_HEIGHT = 220
const AUTO_EXPAND_HOVER_MS = 450

const NAV_ITEMS: {
  id: ActiveView
  label: string
  testId: string
  icon: React.ComponentType<{ className?: string }>
  iconClass: string
}[] = [
    { id: 'home', label: '主页', testId: 'nav-home', icon: Home, iconClass: 'text-emerald-500' },
    { id: 'calendar', label: '日历', testId: 'nav-calendar', icon: Calendar, iconClass: 'text-yellow-500' },
    { id: 'tags', label: '标签管理', testId: 'nav-tags', icon: Tag, iconClass: 'text-yellow-500' },
    { id: 'search', label: '搜索', testId: 'nav-search', icon: Search, iconClass: 'text-purple-500' },
    { id: 'database', label: '数据库', testId: 'nav-database', icon: Database, iconClass: 'text-cyan-500' },
    { id: 'trash', label: '回收站', testId: 'nav-trash', icon: Trash2, iconClass: 'text-rose-500' },
  ]

export const Sidebar: React.FC<SidebarProps> = ({
  onCreateDocument,
  onDeleteDocument,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onMoveDocumentToFolder,
  onMoveFolder,
  onMoveAssetsToFolder,
  onRevealFolder,
  onBindStorageRoot,
  onScanAllRoots,
  missingAssetsCount = 0,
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
    isSidebarHoverOpen,
    setSidebarCollapsed,
    toggleSidebar,
    sidebarWidth,
    setSidebarWidth,
    sidebarSectionOrder,
    sidebarSectionCollapsed,
    setSidebarSectionOrder,
    toggleSidebarSection,
    selectedDatabaseFolderId,
    selectedDatabaseRootId,
    databaseShowMissingOnly,
    editorImageUploadFolderId,
    setEditorImageUploadFolderId,
    selectDatabaseFolder,
    setDatabaseShowMissingOnly,
    openTab,
    splitPane,
    activePaneId,
  } = useAppStore()

  const { openContextMenu } = useContextMenu()
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({})
  const [taggingTarget, setTaggingTarget] = useState<TaggingTargetState | null>(null)
  const [tagRefresh, setTagRefresh] = useState(0)
  const [draggingItem, setDraggingItem] = useState<DragPayload | null>(null)
  const [dropTargetKey, setDropTargetKey] = useState<string | null>(null)
  const [draggingSection, setDraggingSection] = useState<SidebarSectionId | null>(null)
  const [dropSectionKey, setDropSectionKey] = useState<SidebarSectionId | null>(null)
  const [isResizing, setIsResizing] = useState(false)
  const [peekPhase, setPeekPhase] = useState<'hidden' | 'open' | 'closing'>('hidden')
  const peekCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const tagPopoverRef = useRef<HTMLDivElement>(null)
  const resizeStartRef = useRef<{ startX: number; startWidth: number } | null>(null)
  const autoExpandRef = useRef<{ folderId: string; timer: ReturnType<typeof setTimeout> } | null>(null)

  useEffect(() => {
    if (peekCloseTimerRef.current) {
      clearTimeout(peekCloseTimerRef.current)
      peekCloseTimerRef.current = null
    }
    if (!isSidebarCollapsed) {
      setPeekPhase('hidden')
      return
    }
    if (isSidebarHoverOpen) {
      setPeekPhase('open')
      return
    }
    setPeekPhase((prev) => {
      if (prev === 'open' || prev === 'closing') {
        peekCloseTimerRef.current = setTimeout(() => {
          peekCloseTimerRef.current = null
          setPeekPhase('hidden')
        }, 160)
        return 'closing'
      }
      return 'hidden'
    })
  }, [isSidebarCollapsed, isSidebarHoverOpen])

  useEffect(() => {
    return () => {
      if (peekCloseTimerRef.current) {
        clearTimeout(peekCloseTimerRef.current)
        peekCloseTimerRef.current = null
      }
    }
  }, [])

  const clearAutoExpandTimer = () => {
    if (autoExpandRef.current) {
      clearTimeout(autoExpandRef.current.timer)
      autoExpandRef.current = null
    }
  }

  const scheduleAutoExpand = (folderId: string) => {
    if (autoExpandRef.current?.folderId === folderId) return
    clearAutoExpandTimer()
    const timer = setTimeout(() => {
      setExpandedFolders((prev) => ({ ...prev, [folderId]: true }))
      autoExpandRef.current = null
    }, AUTO_EXPAND_HOVER_MS)
    autoExpandRef.current = { folderId, timer }
  }

  useEffect(() => {
    return () => clearAutoExpandTimer()
  }, [])

  useEffect(() => {
    if (!isResizing) return

    const prevCursor = document.body.style.cursor
    const prevUserSelect = document.body.style.userSelect
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'

    const handleMouseMove = (e: MouseEvent) => {
      const start = resizeStartRef.current
      if (!start) return
      setSidebarWidth(start.startWidth + (e.clientX - start.startX))
    }

    const handleMouseUp = () => {
      resizeStartRef.current = null
      setIsResizing(false)
    }

    window.addEventListener('mousemove', handleMouseMove)
    window.addEventListener('mouseup', handleMouseUp)

    return () => {
      document.body.style.cursor = prevCursor
      document.body.style.userSelect = prevUserSelect
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('mouseup', handleMouseUp)
    }
  }, [isResizing, setSidebarWidth])

  const handleResizeMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || isSidebarCollapsed) return
    e.preventDefault()
    resizeStartRef.current = { startX: e.clientX, startWidth: sidebarWidth }
    setIsResizing(true)
  }

  const handleResizeKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault()
      setSidebarWidth(sidebarWidth - 16)
    } else if (e.key === 'ArrowRight') {
      e.preventDefault()
      setSidebarWidth(sidebarWidth + 16)
    } else if (e.key === 'Home') {
      e.preventDefault()
      setSidebarWidth(SIDEBAR_DEFAULT_WIDTH)
    }
  }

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

  const toggleFolderExpand = (folderId: string, defaultExpanded: boolean) => {
    setExpandedFolders((prev) => ({
      ...prev,
      [folderId]: prev[folderId] === undefined ? !defaultExpanded : !prev[folderId],
    }))
  }

  const docFolders = useMemo(() => folders.filter((f) => !f.root_id), [folders])
  const assetFolders = useMemo(() => folders.filter((f) => Boolean(f.root_id)), [folders])

  const docFoldersByParent = useMemo(() => {
    const map = new Map<string | null, Folder[]>()
    for (const f of docFolders) {
      const pId = f.parent_id ?? null
      const list = map.get(pId) || []
      list.push(f)
      map.set(pId, list)
    }
    return map
  }, [docFolders])

  const assetFoldersByParent = useMemo(() => {
    const map = new Map<string | null, Folder[]>()
    for (const f of assetFolders) {
      const pId = f.parent_id ?? null
      const list = map.get(pId) || []
      list.push(f)
      map.set(pId, list)
    }
    return map
  }, [assetFolders])

  const docFolderIds = useMemo(() => new Set(docFolders.map((f) => f.id)), [docFolders])

  const docsByFolder = useMemo(() => {
    const map = new Map<string | null, Document[]>()
    for (const d of documents) {
      const fId = d.folder_id && docFolderIds.has(d.folder_id) ? d.folder_id : null
      const list = map.get(fId) || []
      list.push(d)
      map.set(fId, list)
    }
    return map
  }, [documents, docFolderIds])

  const [allTags, setAllTags] = useState<TagModel[]>([])
  const [presets, setPresets] = useState<TagPreset[]>([])
  const [tagPropertiesMap, setTagPropertiesMap] = useState<Record<string, EffectiveTagProperty[]>>({})
  const [taggingParentEffective, setTaggingParentEffective] = useState<EffectiveTagInstance[]>([])

  useEffect(() => {
    if (!tagRepo) {
      setAllTags([])
      setPresets([])
      setTagPropertiesMap({})
      return
    }
    let cancelled = false
    Promise.all([
      Promise.resolve(tagRepo.listTags()),
      Promise.resolve(tagRepo.listAllPresets()),
    ])
      .then(async ([tagsList, presetList]) => {
        if (cancelled) return
        setAllTags(tagsList)
        setPresets(presetList)
        if (tagSchemaCache) {
          setTagPropertiesMap(tagSchemaCache.getEffectivePropertiesMap())
        } else {
          const map: Record<string, EffectiveTagProperty[]> = {}
          const propLists = await Promise.all(tagsList.map((t) => Promise.resolve(tagRepo.getTagProperties(t.id))))
          if (cancelled) return
          tagsList.forEach((t, idx) => {
            map[t.id] = propLists[idx].map((p) => ({ ...p, inheritedFromTagId: null }))
          })
          setTagPropertiesMap(map)
        }
      })
      .catch((err) => console.error('Failed to load sidebar tags:', err))
    return () => {
      cancelled = true
    }
  }, [tagRepo, tagSchemaCache, tagRefresh])

  useEffect(() => {
    if (!taggingTarget || !tagRepo) {
      setTaggingParentEffective([])
      return
    }
    let cancelled = false
      ; (async () => {
        let ancestorFolderIds: string[] = []
        if (taggingTarget.type === 'folder' && folderRepo) {
          ancestorFolderIds = await folderRepo.getAncestorFolderIds(taggingTarget.id, { includeSelf: false })
        } else if (taggingTarget.type === 'document' && taggingTarget.folderId && folderRepo) {
          ancestorFolderIds = await folderRepo.getAncestorFolderIds(taggingTarget.folderId, { includeSelf: true })
        }
        if (cancelled) return
        if (ancestorFolderIds.length === 0) {
          setTaggingParentEffective([])
          return
        }
        const [batch, ancestorFolders] = await Promise.all([
          Promise.resolve(
            tagRepo.getBatchEntityTagsAndValues(
              ancestorFolderIds.map((id) => ({ entityType: 'folder' as const, entityId: id }))
            )
          ),
          Promise.all(ancestorFolderIds.map((fid) => Promise.resolve(folderRepo?.getFolder(fid) ?? null))),
        ])
        if (cancelled) return
        const chain = ancestorFolderIds.map((fid, idx) => {
          const folder = ancestorFolders[idx]
          return {
            source: { entityType: 'folder' as const, entityId: fid, label: folder?.name || fid },
            bindings: batch.tagsByKey[`folder:${fid}`] || [],
            values: batch.valuesByKey[`folder:${fid}`] || [],
          }
        })
        setTaggingParentEffective(resolveAncestorChainEffectiveTags(chain, tagPropertiesMap))
      })().catch((err) => console.error('Failed to load inherited tags:', err))
    return () => {
      cancelled = true
    }
  }, [taggingTarget, tagRepo, folderRepo, tagPropertiesMap, tagRefresh])

  const readDragPayload = (e: React.DragEvent): DragPayload | null => {
    const raw = e.dataTransfer?.getData('application/x-tagged-note-tree')
    if (raw) {
      try {
        const parsed = JSON.parse(raw)
        if (parsed && (parsed.type === 'doc' || parsed.type === 'folder') && typeof parsed.id === 'string') {
          return parsed
        }
        if (parsed && parsed.type === 'asset' && Array.isArray(parsed.assetIds)) {
          return parsed
        }
      } catch { }
    }
    return draggingItem
  }

  const writeDragPayload = (e: React.DragEvent, payload: DragPayload) => {
    setDraggingItem(payload)
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move'
      try {
        e.dataTransfer.setData('application/x-tagged-note-tree', JSON.stringify(payload))
        e.dataTransfer.setData(
          'text/plain',
          payload.type === 'asset' ? payload.assetIds.join(',') : payload.id
        )
      } catch { }
    }
  }

  const handleDropOnDocFolder = (e: React.DragEvent, targetFolderId: string) => {
    e.preventDefault()
    e.stopPropagation()
    clearAutoExpandTimer()
    const payload = readDragPayload(e)
    setDropTargetKey(null)
    setDraggingItem(null)
    if (!payload) return

    if (payload.type === 'doc') {
      if (payload.parentFolderId !== targetFolderId) {
        onMoveDocumentToFolder?.(payload.id, targetFolderId)
        setExpandedFolders((prev) => ({ ...prev, [targetFolderId]: true }))
      }
    } else if (payload.type === 'folder' && !payload.rootId) {
      if (payload.id !== targetFolderId && payload.parentFolderId !== targetFolderId) {
        onMoveFolder?.(payload.id, targetFolderId)
        setExpandedFolders((prev) => ({ ...prev, [targetFolderId]: true }))
      }
    }
  }

  const handleDropOnAssetFolder = (e: React.DragEvent, targetFolderId: string) => {
    e.preventDefault()
    e.stopPropagation()
    clearAutoExpandTimer()
    const payload = readDragPayload(e)
    setDropTargetKey(null)
    setDraggingItem(null)
    if (!payload) return

    if (payload.type === 'asset' && payload.assetIds.length > 0) {
      void onMoveAssetsToFolder?.(payload.assetIds, targetFolderId)
      setExpandedFolders((prev) => ({ ...prev, [targetFolderId]: true }))
      return
    }

    if (payload.type === 'folder' && payload.rootId) {
      if (payload.id !== targetFolderId && payload.parentFolderId !== targetFolderId) {
        onMoveFolder?.(payload.id, targetFolderId)
        setExpandedFolders((prev) => ({ ...prev, [targetFolderId]: true }))
      }
    }
  }

  const handleDropOnDocRoot = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    clearAutoExpandTimer()
    const payload = readDragPayload(e)
    setDropTargetKey(null)
    setDraggingItem(null)
    if (!payload) return

    if (payload.type === 'doc' && payload.parentFolderId !== null) {
      onMoveDocumentToFolder?.(payload.id, null)
    } else if (payload.type === 'folder' && !payload.rootId && payload.parentFolderId !== null) {
      onMoveFolder?.(payload.id, null)
    }
  }

  const handleSectionDragStart = (e: React.DragEvent, sectionId: SidebarSectionId) => {
    setDraggingSection(sectionId)
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move'
      try {
        e.dataTransfer.setData('application/x-tagged-note-section', sectionId)
      } catch { }
    }
  }

  const handleSectionDrop = (e: React.DragEvent, targetSectionId: SidebarSectionId) => {
    const raw = e.dataTransfer?.getData('application/x-tagged-note-section') as SidebarSectionId | ''
    const source = raw || draggingSection
    setDropSectionKey(null)
    setDraggingSection(null)
    if (!source || source === targetSectionId) return
    e.preventDefault()
    e.stopPropagation()
    const nextOrder: SidebarSectionId[] = [source, targetSectionId]
    setSidebarSectionOrder(nextOrder)
  }

  const openTagPopoverAtAnchor = (
    anchor: { x: number; y: number },
    target: Omit<TaggingTargetState, 'anchor'>
  ) => {
    setTaggingTarget({
      ...target,
      anchor,
    })
  }

  const getContextAnchorFromRow = (e: React.MouseEvent<HTMLElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    return {
      x: rect.right > 0 ? rect.right + 8 : e.clientX + 8,
      y: rect.top > 0 ? rect.top - 8 : e.clientY - 8,
    }
  }

  const renderDocumentRow = (doc: Document, depth: number) => {
    const isActive = activeDocumentId === doc.id && activeView === 'editor'
    const isDraggingThis = draggingItem?.type === 'doc' && draggingItem.id === doc.id
    return (
      <div
        key={doc.id}
        data-testid={`sidebar-doc-${doc.id}`}
        draggable={Boolean(onMoveDocumentToFolder)}
        onDragStart={(e) => {
          e.stopPropagation()
          writeDragPayload(e, {
            type: 'doc',
            id: doc.id,
            parentFolderId: doc.folder_id && docFolderIds.has(doc.folder_id) ? doc.folder_id : null,
          })
        }}
        onDragEnd={() => {
          setDraggingItem(null)
          setDropTargetKey(null)
        }}
        style={{ paddingLeft: `${depth * 12 + 8}px` }}
        className={`group flex items-center justify-between pr-1.5 py-1 rounded-md text-xs cursor-pointer transition-colors ${isActive
          ? 'bg-primary/10 text-primary font-medium'
          : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground'
          } ${isDraggingThis ? 'opacity-50' : ''}`}
        onClick={(e) => {
          if (e.ctrlKey || e.metaKey) {
            openTab({ view: 'editor', documentId: doc.id }, { forceNewTab: true })
          } else {
            setActiveDocumentId(doc.id)
          }
        }}
        onMouseDown={(e) => {
          if (e.button === 1) e.preventDefault()
        }}
        onAuxClick={(e) => {
          if (e.button === 1) {
            e.preventDefault()
            openTab({ view: 'editor', documentId: doc.id }, { forceNewTab: true })
          }
        }}
        onContextMenu={(e) => {
          const anchor = getContextAnchorFromRow(e)
          const items: ContextMenuItem[] = [
            {
              id: 'open-new-tab',
              label: '在新标签页打开',
              icon: <Plus />,
              onSelect: () => openTab({ view: 'editor', documentId: doc.id }, { forceNewTab: true }),
            },
            {
              id: 'split-right',
              label: '向右分屏打开',
              icon: <Columns2 />,
              onSelect: () => splitPane(activePaneId, 'horizontal', { view: 'editor', documentId: doc.id }),
            },
            {
              id: 'split-down',
              label: '向下分屏打开',
              icon: <Rows2 />,
              onSelect: () => splitPane(activePaneId, 'vertical', { view: 'editor', documentId: doc.id }),
            },
            { type: 'separator' },
          ]
          if (tagRepo) {
            items.push({
              id: 'tag',
              label: '打标签',
              icon: <Tag />,
              onSelect: () =>
                openTagPopoverAtAnchor(anchor, {
                  type: 'document',
                  id: doc.id,
                  name: doc.title || '无标题文档',
                  folderId: doc.folder_id ?? null,
                }),
            })
          }
          if (onDeleteDocument) {
            items.push({ type: 'separator' })
            items.push({
              id: 'delete',
              label: '删除文档',
              icon: <Trash2 />,
              variant: 'destructive',
              onSelect: () => onDeleteDocument(doc.id),
            })
          }
          openContextMenu(e, items)
        }}
      >
        <div className="flex items-center gap-1.5 truncate min-w-0">
          <FileText className="w-3.5 h-3.5 shrink-0 opacity-70" />
          <span className="truncate">{doc.title || '无标题文档'}</span>
        </div>
      </div>
    )
  }

  const renderDocFolderBranch = (folder: Folder, depth: number): React.ReactNode => {
    const defaultExpanded = true
    const isExpanded = expandedFolders[folder.id] ?? defaultExpanded
    const childFolders = docFoldersByParent.get(folder.id) || []
    const childDocs = docsByFolder.get(folder.id) || []
    const isDropOver = dropTargetKey === `doc-folder:${folder.id}`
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
              rootId: null,
            })
          }}
          onDragEnd={() => {
            clearAutoExpandTimer()
            setDraggingItem(null)
            setDropTargetKey(null)
          }}
          onDragOver={(e) => {
            if (!onMoveDocumentToFolder && !onMoveFolder) return
            if (e.dataTransfer?.types.includes('application/x-tagged-note-section')) return
            e.preventDefault()
            e.stopPropagation()
            if (dropTargetKey !== `doc-folder:${folder.id}`) {
              setDropTargetKey(`doc-folder:${folder.id}`)
            }
            if (!isExpanded && (childFolders.length > 0 || childDocs.length > 0)) {
              scheduleAutoExpand(folder.id)
            }
          }}
          onDragLeave={(e) => {
            e.stopPropagation()
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              if (dropTargetKey === `doc-folder:${folder.id}`) {
                setDropTargetKey(null)
              }
              if (autoExpandRef.current?.folderId === folder.id) {
                clearAutoExpandTimer()
              }
            }
          }}
          onDrop={(e) => handleDropOnDocFolder(e, folder.id)}
          style={{ paddingLeft: `${depth * 12 + 4}px` }}
          className={`group flex items-center justify-between pr-1.5 py-1 rounded-md text-xs text-muted-foreground hover:bg-accent/40 hover:text-foreground cursor-pointer transition-colors ${isDropOver ? 'bg-primary/15 ring-1 ring-primary text-foreground' : ''
            } ${isDraggingThis ? 'opacity-50' : ''}`}
          onClick={() => toggleFolderExpand(folder.id, defaultExpanded)}
          onContextMenu={(e) => {
            const anchor = getContextAnchorFromRow(e)
            const items: ContextMenuItem[] = []
            if (onCreateDocument) {
              items.push({
                id: 'create-doc',
                label: '新建文档',
                icon: <Plus />,
                onSelect: () => onCreateDocument(folder.id),
              })
            }
            if (onCreateFolder) {
              items.push({
                id: 'create-subfolder',
                label: '新建子文件夹',
                icon: <FolderPlus />,
                onSelect: () => onCreateFolder(folder.id),
              })
            }
            if (tagRepo) {
              items.push({
                id: 'tag',
                label: '打标签',
                icon: <Tag />,
                onSelect: () =>
                  openTagPopoverAtAnchor(anchor, {
                    type: 'folder',
                    id: folder.id,
                    name: folder.name,
                  }),
              })
            }
            const isUploadTarget = editorImageUploadFolderId === folder.id
            items.push({
              id: 'set-upload-target',
              label: isUploadTarget ? '取消设为文档图片上传目录' : '设为文档图片上传目录',
              icon: <Upload />,
              onSelect: () => setEditorImageUploadFolderId(isUploadTarget ? null : folder.id),
            })
            if (onDeleteFolder) {
              items.push({ type: 'separator' })
              items.push({
                id: 'delete',
                label: '删除文件夹',
                icon: <Trash2 />,
                variant: 'destructive',
                onSelect: () => onDeleteFolder(folder.id),
              })
            }
            openContextMenu(e, items)
          }}
        >
          <div className="flex items-center gap-1 truncate min-w-0">
            {isExpanded ? (
              <ChevronDown className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 shrink-0" />
            )}
            {isExpanded ? (
              <FolderOpen className="w-3.5 h-3.5 shrink-0 text-amber-500/85" />
            ) : (
              <FolderIcon className="w-3.5 h-3.5 shrink-0 text-amber-500/85" />
            )}
            <span className="truncate font-medium text-foreground/90">{folder.name}</span>
          </div>
        </div>

        {isExpanded && (
          <div className="space-y-0.5">
            {childFolders.map((cf) => renderDocFolderBranch(cf, depth + 1))}
            {childDocs.map((d) => renderDocumentRow(d, depth + 1))}
          </div>
        )}
      </div>
    )
  }

  const renderAssetFolderBranch = (folder: Folder, depth: number): React.ReactNode => {
    const isRootMount = (folder.relative_path ?? '') === ''
    const defaultExpanded = depth === 0
    const isExpanded = expandedFolders[folder.id] ?? defaultExpanded
    const childFolders = assetFoldersByParent.get(folder.id) || []
    const isDropOver = dropTargetKey === `asset-folder:${folder.id}`
    const isDraggingThis = draggingItem?.type === 'folder' && draggingItem.id === folder.id
    const isSelected = activeView === 'database' && !databaseShowMissingOnly && selectedDatabaseFolderId === folder.id

    return (
      <div key={folder.id} data-testid={`sidebar-asset-folder-${folder.id}`}>
        <div
          data-testid={`sidebar-folder-row-${folder.id}`}
          draggable={Boolean(onMoveFolder) && !isRootMount}
          onDragStart={(e) => {
            if (isRootMount) return
            e.stopPropagation()
            writeDragPayload(e, {
              type: 'folder',
              id: folder.id,
              parentFolderId: folder.parent_id ?? null,
              rootId: folder.root_id ?? null,
            })
          }}
          onDragEnd={() => {
            clearAutoExpandTimer()
            setDraggingItem(null)
            setDropTargetKey(null)
          }}
          onDragOver={(e) => {
            if (!onMoveFolder && !onMoveAssetsToFolder) return
            if (e.dataTransfer?.types.includes('application/x-tagged-note-section')) return
            e.preventDefault()
            e.stopPropagation()
            if (dropTargetKey !== `asset-folder:${folder.id}`) {
              setDropTargetKey(`asset-folder:${folder.id}`)
            }
            if (!isExpanded && childFolders.length > 0) {
              scheduleAutoExpand(folder.id)
            }
          }}
          onDragLeave={(e) => {
            e.stopPropagation()
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              if (dropTargetKey === `asset-folder:${folder.id}`) {
                setDropTargetKey(null)
              }
              if (autoExpandRef.current?.folderId === folder.id) {
                clearAutoExpandTimer()
              }
            }
          }}
          onDrop={(e) => handleDropOnAssetFolder(e, folder.id)}
          style={{ paddingLeft: `${depth * 12 + 4}px` }}
          className={`group flex items-center justify-between pr-1 py-1 rounded-md text-xs cursor-pointer transition-colors ${isSelected
            ? 'bg-cyan-500/15 text-foreground font-semibold ring-1 ring-cyan-500/30'
            : 'text-muted-foreground hover:bg-accent/40 hover:text-foreground'
            } ${isDropOver ? 'bg-primary/15 ring-1 ring-primary text-foreground' : ''} ${isDraggingThis ? 'opacity-50' : ''
            }`}
          onClick={(e) => {
            if (e.ctrlKey || e.metaKey) {
              openTab(
                {
                  view: 'database',
                  databaseFolderId: folder.id,
                  databaseRootId: folder.root_id ?? null,
                  databaseShowMissingOnly: false,
                },
                { forceNewTab: true }
              )
            } else {
              selectDatabaseFolder(folder.id, folder.root_id ?? null)
            }
          }}
          onMouseDown={(e) => {
            if (e.button === 1) e.preventDefault()
          }}
          onAuxClick={(e) => {
            if (e.button === 1) {
              e.preventDefault()
              openTab(
                {
                  view: 'database',
                  databaseFolderId: folder.id,
                  databaseRootId: folder.root_id ?? null,
                  databaseShowMissingOnly: false,
                },
                { forceNewTab: true }
              )
            }
          }}
          onContextMenu={(e) => {
            const anchor = getContextAnchorFromRow(e)
            const items: ContextMenuItem[] = [
              {
                id: 'open-new-tab',
                label: '在新标签页打开',
                icon: <Plus />,
                onSelect: () =>
                  openTab(
                    {
                      view: 'database',
                      databaseFolderId: folder.id,
                      databaseRootId: folder.root_id ?? null,
                      databaseShowMissingOnly: false,
                    },
                    { forceNewTab: true }
                  ),
              },
              {
                id: 'split-right',
                label: '向右分屏打开',
                icon: <Columns2 />,
                onSelect: () =>
                  splitPane(activePaneId, 'horizontal', {
                    view: 'database',
                    databaseFolderId: folder.id,
                    databaseRootId: folder.root_id ?? null,
                    databaseShowMissingOnly: false,
                  }),
              },
              {
                id: 'split-down',
                label: '向下分屏打开',
                icon: <Rows2 />,
                onSelect: () =>
                  splitPane(activePaneId, 'vertical', {
                    view: 'database',
                    databaseFolderId: folder.id,
                    databaseRootId: folder.root_id ?? null,
                    databaseShowMissingOnly: false,
                  }),
              },
              { type: 'separator' },
            ]
            if (onCreateFolder) {
              items.push({
                id: 'create-subfolder',
                label: '新建子文件夹',
                icon: <FolderPlus />,
                onSelect: () => {
                  onCreateFolder(folder.id)
                  setExpandedFolders((prev) => ({ ...prev, [folder.id]: true }))
                },
              })
            }
            if (onRenameFolder && !isRootMount) {
              items.push({
                id: 'rename',
                label: '重命名',
                icon: <Pencil />,
                onSelect: () => onRenameFolder(folder),
              })
            }
            if (tagRepo) {
              items.push({
                id: 'tag',
                label: '打标签',
                icon: <Tag />,
                onSelect: () =>
                  openTagPopoverAtAnchor(anchor, {
                    type: 'folder',
                    id: folder.id,
                    name: folder.name,
                  }),
              })
            }
            const isUploadTarget = editorImageUploadFolderId === folder.id
            items.push({
              id: 'set-upload-target',
              label: isUploadTarget ? '取消设为文档图片上传目录' : '设为文档图片上传目录',
              icon: <Upload />,
              onSelect: () => setEditorImageUploadFolderId(isUploadTarget ? null : folder.id),
            })
            if (onRevealFolder) {
              items.push({
                id: 'reveal',
                label: '在资源管理器定位',
                icon: <ExternalLink />,
                onSelect: () => onRevealFolder(folder.id),
              })
            }
            if (onDeleteFolder && !isRootMount) {
              items.push({ type: 'separator' })
              items.push({
                id: 'delete',
                label: '移入系统回收站',
                icon: <Trash2 />,
                variant: 'destructive',
                onSelect: () => onDeleteFolder(folder.id),
              })
            }
            openContextMenu(e, items)
          }}
        >
          <div className="flex items-center gap-1 truncate min-w-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                toggleFolderExpand(folder.id, defaultExpanded)
              }}
              className="p-0.5 -ml-0.5 rounded hover:bg-accent/70 shrink-0"
              title={isExpanded ? '折叠' : '展开'}
            >
              {childFolders.length > 0 ? (
                isExpanded ? (
                  <ChevronDown className="w-3 h-3" />
                ) : (
                  <ChevronRight className="w-3 h-3" />
                )
              ) : (
                <span className="inline-block w-3 h-3" />
              )}
            </button>
            {isRootMount ? (
              <HardDrive className="w-3.5 h-3.5 shrink-0 text-cyan-500" />
            ) : isExpanded ? (
              <FolderOpen className="w-3.5 h-3.5 shrink-0 text-cyan-500/85" />
            ) : (
              <FolderIcon className="w-3.5 h-3.5 shrink-0 text-cyan-500/85" />
            )}
            <span
              className="truncate text-foreground/90"
              title={folder.relative_path || folder.name}
            >
              {folder.name}
            </span>
            {editorImageUploadFolderId === folder.id && (
              <span
                className="ml-auto shrink-0 px-1 rounded text-[9px] bg-emerald-500/15 text-emerald-500 font-medium"
                title="文档粘贴/上传图片默认保存到此目录"
              >
                上传目录
              </span>
            )}
          </div>
        </div>

        {isExpanded && childFolders.length > 0 && (
          <div className="space-y-0.5">
            {childFolders.map((cf) => renderAssetFolderBranch(cf, depth + 1))}
          </div>
        )}
      </div>
    )
  }

  const rootDocFolders = docFoldersByParent.get(null) || []
  const rootAssetFolders = assetFoldersByParent.get(null) || []
  const rootDocs = docsByFolder.get(null) || []
  const canDropToDocRoot = Boolean(
    draggingItem &&
    draggingItem.type !== 'asset' &&
    draggingItem.parentFolderId !== null &&
    !(draggingItem.type === 'folder' && draggingItem.rootId)
  )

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

  const renderDocsSection = () => {
    const collapsed = sidebarSectionCollapsed.docs
    const isSectionDrop = dropSectionKey === 'docs' && draggingSection && draggingSection !== 'docs'
    return (
      <div
        key="docs"
        data-testid="sidebar-root-dropzone"
        onDragOver={(e) => {
          if (e.dataTransfer?.types.includes('application/x-tagged-note-section') || draggingSection) {
            if (draggingSection && draggingSection !== 'docs') {
              e.preventDefault()
              setDropSectionKey('docs')
            }
            return
          }
          if (!onMoveDocumentToFolder && !onMoveFolder) return
          e.preventDefault()
          if (dropTargetKey !== 'root') {
            setDropTargetKey('root')
          }
        }}
        onDragLeave={() => {
          if (dropSectionKey === 'docs') setDropSectionKey(null)
          if (dropTargetKey === 'root') setDropTargetKey(null)
        }}
        onDrop={(e) => {
          if (e.dataTransfer?.types.includes('application/x-tagged-note-section') || draggingSection) {
            handleSectionDrop(e, 'docs')
            return
          }
          handleDropOnDocRoot(e)
        }}
        className={`px-2.5 py-2 transition-colors ${isSectionDrop ? 'bg-primary/10 ring-1 ring-inset ring-primary/50 rounded-md' : ''
          } ${dropTargetKey === 'root' && canDropToDocRoot ? 'bg-primary/5 ring-1 ring-inset ring-primary/40 rounded-md' : ''}`}
      >
        <div
          draggable
          onDragStart={(e) => handleSectionDragStart(e, 'docs')}
          onDragEnd={() => {
            setDraggingSection(null)
            setDropSectionKey(null)
          }}
          className="flex items-center justify-between px-1 mb-1.5 group"
          data-testid="sidebar-section-header-docs"
        >
          <button
            type="button"
            onClick={() => toggleSidebarSection('docs')}
            className="flex items-center gap-1 text-[11px] font-semibold text-muted-foreground hover:text-foreground uppercase tracking-wider"
          >
            <GripVertical className="w-3 h-3 opacity-40 group-hover:opacity-90 cursor-grab shrink-0" />
            {collapsed ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            <span>文档列表</span>
          </button>
          <div className="flex items-center gap-0.5">
            <Button
              variant="ghost"
              size="sm"
              className="h-5 w-5 p-0 hover:bg-accent"
              onClick={() => {
                openTab(
                  {
                    view: 'database',
                    databaseEntityScope: 'documents',
                    databaseViewMode: 'table',
                  },
                  { replaceActiveTab: true }
                )
              }}
              title="在数据库表格中管理文档"
              data-testid="sidebar-manage-docs-in-db-btn"
            >
              <Table2 className="w-3 h-3 text-blue-500" />
            </Button>
            {onCreateFolder && (
              <Button
                variant="ghost"
                size="sm"
                className="h-5 w-5 p-0 hover:bg-accent"
                onClick={() => onCreateFolder(null)}
                title="新建笔记文件夹"
                data-testid="sidebar-create-folder-btn"
              >
                <FolderPlus className="w-3 h-3" />
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              className="h-5 w-5 p-0 hover:bg-accent"
              onClick={() => onCreateDocument?.(null)}
              title="新建文档"
            >
              <Plus className="w-3 h-3" />
            </Button>
          </div>
        </div>

        {!collapsed && (
          <>
            {canDropToDocRoot && (
              <div className="mx-1 mb-1.5 px-2 py-1 rounded border border-dashed border-primary/40 text-[10px] text-primary text-center bg-primary/5">
                松开以移回根目录
              </div>
            )}

            {rootDocFolders.length === 0 && rootDocs.length === 0 ? (
              <div className="px-2 py-3 text-center text-[11px] text-muted-foreground">
                暂无文档，点击上方 + 新建
              </div>
            ) : (
              <div className="space-y-0.5">
                {rootDocFolders.map((f) => renderDocFolderBranch(f, 0))}
                {rootDocs.map((doc) => renderDocumentRow(doc, 0))}
              </div>
            )}
          </>
        )}
      </div>
    )
  }

  const renderAssetsSection = () => {
    const collapsed = sidebarSectionCollapsed.assets
    const isSectionDrop = dropSectionKey === 'assets' && draggingSection && draggingSection !== 'assets'
    const isAllAssetsSelected =
      activeView === 'database' &&
      !databaseShowMissingOnly &&
      selectedDatabaseFolderId === null &&
      selectedDatabaseRootId === null
    const isManagedAssetsSelected =
      activeView === 'database' &&
      !databaseShowMissingOnly &&
      selectedDatabaseFolderId === null &&
      selectedDatabaseRootId === DEFAULT_STORAGE_ROOT_ID
    const isMissingSelected = activeView === 'database' && databaseShowMissingOnly

    return (
      <div
        key="assets"
        onDragOver={(e) => {
          if (draggingSection && draggingSection !== 'assets') {
            e.preventDefault()
            setDropSectionKey('assets')
          }
        }}
        onDragLeave={() => {
          if (dropSectionKey === 'assets') setDropSectionKey(null)
        }}
        onDrop={(e) => handleSectionDrop(e, 'assets')}
        className={`px-2.5 py-2 transition-colors ${isSectionDrop ? 'bg-primary/10 ring-1 ring-inset ring-primary/50 rounded-md' : ''
          }`}
      >
        <div
          draggable
          onDragStart={(e) => handleSectionDragStart(e, 'assets')}
          onDragEnd={() => {
            setDraggingSection(null)
            setDropSectionKey(null)
          }}
          className="flex items-center justify-between px-1 mb-1.5 group"
          data-testid="sidebar-section-header-assets"
        >
          <button
            type="button"
            onClick={() => toggleSidebarSection('assets')}
            className="flex items-center gap-1 text-[11px] font-semibold text-muted-foreground hover:text-foreground uppercase tracking-wider"
          >
            <GripVertical className="w-3 h-3 opacity-40 group-hover:opacity-90 cursor-grab shrink-0" />
            {collapsed ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            <span>素材列表</span>
          </button>
          <div className="flex items-center gap-0.5">
            {onScanAllRoots && (
              <Button
                variant="ghost"
                size="sm"
                className="h-5 w-5 p-0 hover:bg-accent"
                onClick={onScanAllRoots}
                title="扫描同步全部素材库"
              >
                <RefreshCw className="w-3 h-3" />
              </Button>
            )}
            {onBindStorageRoot && (
              <Button
                variant="ghost"
                size="sm"
                className="h-5 w-5 p-0 hover:bg-accent"
                onClick={onBindStorageRoot}
                title="绑定本地文件夹"
                data-testid="sidebar-bind-root-btn"
              >
                <FolderPlus className="w-3 h-3 text-cyan-500" />
              </Button>
            )}
          </div>
        </div>

        {!collapsed && (
          <div className="space-y-0.5">
            <div
              onClick={(e) => {
                if (e.ctrlKey || e.metaKey) {
                  openTab(
                    { view: 'database', databaseFolderId: null, databaseRootId: null, databaseShowMissingOnly: false },
                    { forceNewTab: true }
                  )
                } else {
                  selectDatabaseFolder(null, null)
                }
              }}
              onMouseDown={(e) => {
                if (e.button === 1) e.preventDefault()
              }}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault()
                  openTab(
                    { view: 'database', databaseFolderId: null, databaseRootId: null, databaseShowMissingOnly: false },
                    { forceNewTab: true }
                  )
                }
              }}
              onContextMenu={(e) => {
                const target = { view: 'database' as const, databaseFolderId: null, databaseRootId: null, databaseShowMissingOnly: false }
                openContextMenu(e, [
                  { id: 'open-new-tab', label: '在新标签页打开', icon: <Plus />, onSelect: () => openTab(target, { forceNewTab: true }) },
                  { id: 'split-right', label: '向右分屏打开', icon: <Columns2 />, onSelect: () => splitPane(activePaneId, 'horizontal', target) },
                  { id: 'split-down', label: '向下分屏打开', icon: <Rows2 />, onSelect: () => splitPane(activePaneId, 'vertical', target) },
                ])
              }}
              className={`flex items-center justify-between px-2 py-1 rounded-md text-xs cursor-pointer transition-colors ${isAllAssetsSelected
                ? 'bg-cyan-500/15 text-foreground font-semibold ring-1 ring-cyan-500/30'
                : 'text-muted-foreground hover:bg-accent/40 hover:text-foreground'
                }`}
              data-testid="sidebar-all-assets-btn"
            >
              <div className="flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-cyan-500" />
                <span>全部素材</span>
              </div>
            </div>

            <div
              onClick={(e) => {
                if (e.ctrlKey || e.metaKey) {
                  openTab(
                    { view: 'database', databaseFolderId: null, databaseRootId: DEFAULT_STORAGE_ROOT_ID, databaseShowMissingOnly: false },
                    { forceNewTab: true }
                  )
                } else {
                  selectDatabaseFolder(null, DEFAULT_STORAGE_ROOT_ID)
                }
              }}
              onMouseDown={(e) => {
                if (e.button === 1) e.preventDefault()
              }}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault()
                  openTab(
                    { view: 'database', databaseFolderId: null, databaseRootId: DEFAULT_STORAGE_ROOT_ID, databaseShowMissingOnly: false },
                    { forceNewTab: true }
                  )
                }
              }}
              onContextMenu={(e) => {
                const target = { view: 'database' as const, databaseFolderId: null, databaseRootId: DEFAULT_STORAGE_ROOT_ID, databaseShowMissingOnly: false }
                openContextMenu(e, [
                  { id: 'open-new-tab', label: '在新标签页打开', icon: <Plus />, onSelect: () => openTab(target, { forceNewTab: true }) },
                  { id: 'split-right', label: '向右分屏打开', icon: <Columns2 />, onSelect: () => splitPane(activePaneId, 'horizontal', target) },
                  { id: 'split-down', label: '向下分屏打开', icon: <Rows2 />, onSelect: () => splitPane(activePaneId, 'vertical', target) },
                ])
              }}
              className={`flex items-center justify-between px-2 py-1 rounded-md text-xs cursor-pointer transition-colors ${isManagedAssetsSelected
                ? 'bg-cyan-500/15 text-foreground font-semibold ring-1 ring-cyan-500/30'
                : 'text-muted-foreground hover:bg-accent/40 hover:text-foreground'
                }`}
              data-testid="sidebar-managed-assets-btn"
              title="查看文档中粘贴/上传并托管在 data/assets/ 的图片"
            >
              <div className="flex items-center gap-1.5">
                <Paperclip className="w-3.5 h-3.5 text-emerald-500" />
                <span>文档附件</span>
              </div>
            </div>

            {missingAssetsCount > 0 && (
              <div
                onClick={(e) => {
                  if (e.ctrlKey || e.metaKey) {
                    openTab(
                      { view: 'database', databaseFolderId: null, databaseRootId: null, databaseShowMissingOnly: true },
                      { forceNewTab: true }
                    )
                  } else {
                    setDatabaseShowMissingOnly(true)
                    setActiveView('database')
                  }
                }}
                onMouseDown={(e) => {
                  if (e.button === 1) e.preventDefault()
                }}
                onAuxClick={(e) => {
                  if (e.button === 1) {
                    e.preventDefault()
                    openTab(
                      { view: 'database', databaseFolderId: null, databaseRootId: null, databaseShowMissingOnly: true },
                      { forceNewTab: true }
                    )
                  }
                }}
                onContextMenu={(e) => {
                  const target = { view: 'database' as const, databaseFolderId: null, databaseRootId: null, databaseShowMissingOnly: true }
                  openContextMenu(e, [
                    { id: 'open-new-tab', label: '在新标签页打开', icon: <Plus />, onSelect: () => openTab(target, { forceNewTab: true }) },
                    { id: 'split-right', label: '向右分屏打开', icon: <Columns2 />, onSelect: () => splitPane(activePaneId, 'horizontal', target) },
                    { id: 'split-down', label: '向下分屏打开', icon: <Rows2 />, onSelect: () => splitPane(activePaneId, 'vertical', target) },
                  ])
                }}
                className={`flex items-center justify-between px-2 py-1 rounded-md text-xs cursor-pointer transition-colors ${isMissingSelected
                  ? 'bg-rose-500/15 text-rose-500 font-semibold ring-1 ring-rose-500/30'
                  : 'text-rose-500/90 hover:bg-rose-500/10'
                  }`}
                data-testid="sidebar-missing-assets-btn"
              >
                <div className="flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>文件丢失</span>
                </div>
                <Badge variant="destructive" size="sm">
                  {missingAssetsCount}
                </Badge>
              </div>
            )}

            {rootAssetFolders.length === 0 ? (
              <div className="px-2 py-3 text-center text-[11px] text-muted-foreground">
                未挂载本地素材库，点击右上角 + 绑定
              </div>
            ) : (
              rootAssetFolders.map((f) => renderAssetFolderBranch(f, 0))
            )}
          </div>
        )}
      </div>
    )
  }

  const isFloating = isSidebarCollapsed && (peekPhase === 'open' || peekPhase === 'closing')
  const isPeekOpen = isSidebarCollapsed && peekPhase === 'open'
  const sidebarMode = !isSidebarCollapsed
    ? 'docked'
    : peekPhase === 'open'
      ? 'peek'
      : peekPhase === 'closing'
        ? 'peek-closing'
        : 'collapsed'

  return (
    <aside
      data-testid="sidebar"
      data-sidebar-mode={sidebarMode}
      onMouseEnter={() => {
        if (isFloating) {
          cancelCloseSidebarPeek()
          if (isSidebarCollapsed && peekPhase === 'closing') {
            setPeekPhase('open')
            useAppStore.getState().setSidebarHoverOpen(true)
          }
        }
      }}
      onMouseLeave={(e) => {
        if (!isPeekOpen) return
        if (taggingTarget || draggingItem) return
        const related = e.relatedTarget
        if (related instanceof HTMLElement && related.closest('[role="menu"]')) {
          return
        }
        scheduleCloseSidebarPeek(220)
      }}
      style={{ width: isSidebarCollapsed && !isFloating ? 0 : `${sidebarWidth}px` }}
      className={
        isFloating
          ? `fixed left-0 top-9 bottom-3 z-[70] rounded-r-xl border border-l-0 border-border bg-card shadow-2xl flex flex-col select-none overflow-hidden transition-[transform,opacity] duration-150 ease-out ${
              peekPhase === 'open'
                ? 'translate-x-0 opacity-100 pointer-events-auto'
                : '-translate-x-full opacity-0 pointer-events-none'
            }`
          : isSidebarCollapsed
            ? 'relative h-screen border-r-0 bg-card flex flex-col select-none shrink-0 overflow-hidden w-0'
            : `relative h-screen border-r border-border bg-card flex flex-col select-none shrink-0 overflow-hidden ${isResizing ? 'transition-none' : 'transition-[width] duration-200 ease-in-out'}`
      }
    >
      {/* Slim Header */}
      <div className="px-3 py-2.5 border-b border-border flex items-center justify-between min-w-[200px] shrink-0">
        <div className="flex items-center gap-2 truncate">
          <span className="text-lg">🏷️</span>
          <span className="text-sm font-bold tracking-tight text-foreground truncate">Tagged Note</span>
        </div>
        {isFloating ? (
          <Button
            variant="ghost"
            size="icon"
            data-testid="sidebar-pin-btn"
            onClick={() => {
              closeSidebarPeekImmediately()
              setSidebarCollapsed(false)
            }}
            title="固定侧边栏"
            className="h-6 w-6 text-muted-foreground hover:text-foreground shrink-0"
          >
            <PanelLeft className="w-3.5 h-3.5" />
          </Button>
        ) : (
          <Button
            variant="ghost"
            size="icon"
            data-testid="sidebar-collapse-btn"
            onClick={toggleSidebar}
            title="折叠侧边栏"
            className="h-6 w-6 text-muted-foreground hover:text-foreground shrink-0"
          >
            <PanelLeftClose className="w-3.5 h-3.5" />
          </Button>
        )}
      </div>

      {/* Unified Whole-Sidebar Scrollable Body (Eagle-style) */}
      <div className="flex-1 overflow-y-auto min-w-[200px] sidebar-scrollbar">
        {/* Compact Page Navigation Grid */}
        <div className="p-2 grid grid-cols-2 gap-1">
          {NAV_ITEMS.map(({ id, label, testId, icon: Icon, iconClass }) => (
            <Button
              key={id}
              variant="ghost"
              onClick={(e) => {
                if (e.ctrlKey || e.metaKey) {
                  openTab({ view: id }, { forceNewTab: true })
                } else {
                  setActiveView(id)
                }
              }}
              onMouseDown={(e) => {
                if (e.button === 1) e.preventDefault()
              }}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault()
                  openTab({ view: id }, { forceNewTab: true })
                }
              }}
              onContextMenu={(e) => {
                openContextMenu(e, [
                  {
                    id: 'open-new-tab',
                    label: '在新标签页打开',
                    icon: <Plus />,
                    onSelect: () => openTab({ view: id }, { forceNewTab: true }),
                  },
                  {
                    id: 'split-right',
                    label: '向右分屏打开',
                    icon: <Columns2 />,
                    onSelect: () => splitPane(activePaneId, 'horizontal', { view: id }),
                  },
                  {
                    id: 'split-down',
                    label: '向下分屏打开',
                    icon: <Rows2 />,
                    onSelect: () => splitPane(activePaneId, 'vertical', { view: id }),
                  },
                ])
              }}
              className={`w-full justify-start gap-1.5 px-2 py-1 h-7 text-xs font-medium ${activeView === id
                  ? 'bg-accent text-accent-foreground font-semibold'
                  : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground'
                }`}
              data-testid={testId}
            >
              <Icon className={`w-3.5 h-3.5 shrink-0 ${iconClass}`} />
              <span className="truncate">{label}</span>
            </Button>
          ))}
        </div>

        <Separator />

        {/* Reorderable Collapsible Tree Sections: 文档列表 & 素材列表 */}
        <div className="divide-y divide-border/60">
          {sidebarSectionOrder.map((sectionId) =>
            sectionId === 'docs' ? renderDocsSection() : renderAssetsSection()
          )}
        </div>
      </div>

      {/* Footer Info & Night Mode Toggle */}
      <div className="px-3 py-2 border-t border-border text-[11px] text-muted-foreground flex justify-between items-center min-w-[200px] shrink-0">
        <div className="flex items-center gap-1.5">
          <span>Node SQLite</span>
          <Badge variant="muted" size="sm">WAL</Badge>
        </div>
        <Button
          variant="ghost"
          size="sm"
          data-testid="theme-toggle"
          onClick={toggleTheme}
          className="h-6 px-2 flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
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
            className="fixed z-[90] rounded-lg border border-border bg-card shadow-xl p-3 space-y-2.5 animate-in fade-in duration-100"
          >
            <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-border/70">
              <div className="flex items-center gap-1.5 min-w-0">
                <Tag className="w-3.5 h-3.5 text-primary shrink-0" />
                <span className="text-xs font-semibold truncate">{taggingTarget.name}</span>
              </div>
              <button
                type="button"
                onClick={() => setTaggingTarget(null)}
                className="p-0.5 rounded text-muted-foreground hover:text-foreground hover:bg-accent"
                title="关闭"
                data-testid="close-sidebar-tag-popover"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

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
              onNavigateToTag={(tagId) => {
                useAppStore.getState().setSelectedTagId(tagId)
                setActiveView('tags')
                setTaggingTarget(null)
              }}
            />
          </div>,
          document.body
        )}
      {!isSidebarCollapsed && (
        <div
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label="调整侧边栏宽度"
          aria-valuenow={sidebarWidth}
          aria-valuemin={SIDEBAR_MIN_WIDTH}
          aria-valuemax={SIDEBAR_MAX_WIDTH}
          data-testid="sidebar-resize-handle"
          title="拖动调整侧边栏宽度（双击恢复默认）"
          onMouseDown={handleResizeMouseDown}
          onDoubleClick={() => setSidebarWidth(SIDEBAR_DEFAULT_WIDTH)}
          onKeyDown={handleResizeKeyDown}
          className="group absolute top-0 right-0 bottom-0 w-1.5 cursor-col-resize z-20 flex justify-end focus:outline-none"
        >
          <div
            className={`w-[2px] h-full transition-colors duration-150 ${isResizing
              ? 'bg-primary/60'
              : 'bg-transparent group-hover:bg-primary/40 group-focus-visible:bg-primary/50'
              }`}
          />
        </div>
      )}
    </aside>
  )
}
