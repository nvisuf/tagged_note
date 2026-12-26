import React, { useState } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  Columns2,
  FilePlus2,
  PanelLeft,
  Plus,
  Rows2,
  X,
} from 'lucide-react'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui'
import { useAppStore, type ActiveView } from '../../store/useAppStore'
import type { WorkspaceTab } from '../../store/workspace-layout'
import { clearActiveCrossEditorDrag } from '../../editor/editor-registry'
import { VIEW_META } from './Header'
import {
  closeSidebarPeekImmediately,
  openSidebarPeek,
  scheduleCloseSidebarPeek,
} from './sidebar-hover'

export const WORKSPACE_TAB_DRAG_MIME = 'application/x-tagged-note-tab'

interface PaneTabBarProps {
  paneId: string
  isActivePane: boolean
  isTopLeftPane: boolean
  paneCount: number
  isSaving?: boolean
  onCreateDocument?: (folderId?: string | null) => void
}

const NEW_TAB_VIEWS: Array<{ view: ActiveView; label: string }> = [
  { view: 'home', label: '主页' },
  { view: 'database', label: '数据库' },
  { view: 'tags', label: '标签管理' },
  { view: 'search', label: '全局检索' },
  { view: 'calendar', label: '日历' },
  { view: 'trash', label: '回收站' },
]

export const PaneTabBar: React.FC<PaneTabBarProps> = ({
  paneId,
  isActivePane,
  isTopLeftPane,
  paneCount,
  isSaving,
  onCreateDocument,
}) => {
  const pane = useAppStore((s) => s.panes[paneId])
  const documents = useAppStore((s) => s.documents)
  const folders = useAppStore((s) => s.folders)
  const tags = useAppStore((s) => s.tags)
  const isSidebarCollapsed = useAppStore((s) => s.isSidebarCollapsed)
  const toggleSidebar = useAppStore((s) => s.toggleSidebar)
  const activateTab = useAppStore((s) => s.activateTab)
  const closeTab = useAppStore((s) => s.closeTab)
  const openTab = useAppStore((s) => s.openTab)
  const splitPane = useAppStore((s) => s.splitPane)
  const closePane = useAppStore((s) => s.closePane)
  const moveTab = useAppStore((s) => s.moveTab)
  const navigatePaneBack = useAppStore((s) => s.navigatePaneBack)
  const navigatePaneForward = useAppStore((s) => s.navigatePaneForward)

  const [dropTabIndex, setDropTabIndex] = useState<number | null>(null)
  const [isStripDropOver, setIsStripDropOver] = useState(false)

  if (!pane) return null

  const canGoBack = Array.isArray(pane.navHistory) && pane.navHistoryIndex > 0
  const canGoForward =
    Array.isArray(pane.navHistory) && pane.navHistoryIndex < pane.navHistory.length - 1

  const getTabTitle = (tab: WorkspaceTab): string => {
    if (tab.view === 'editor') {
      if (!tab.documentId) return VIEW_META.editor.title
      const doc = documents.find((d) => d.id === tab.documentId)
      return doc?.title || '无标题文档'
    }
    if (tab.view === 'database') {
      if (tab.databaseShowMissingOnly) return '文件丢失'
      if (tab.databaseFolderId) {
        const folder = folders.find((f) => f.id === tab.databaseFolderId)
        return folder?.name || VIEW_META.database.title
      }
      return VIEW_META.database.title
    }
    if (tab.view === 'tag_detail') {
      const t = tab.tagId ? tags.find((x) => x.id === tab.tagId) : undefined
      return t?.name || tab.tabLabel || '标签详情'
    }
    if (tab.view === 'preset_detail') {
      return tab.tabLabel || '预设详情'
    }
    return VIEW_META[tab.view]?.title ?? tab.view
  }

  const getTabIconDisplay = (tab: WorkspaceTab): string | null => {
    if (tab.view === 'tag_detail') {
      if (tab.tabIcon && tab.tabIcon.trim()) return tab.tabIcon.trim()
      const t = tab.tagId ? tags.find((x) => x.id === tab.tagId) : undefined
      return t?.icon?.trim() || null
    }
    if (tab.view === 'preset_detail') {
      if (tab.tabIcon && tab.tabIcon.trim()) return tab.tabIcon.trim()
      const parentTag = tab.tagId ? tags.find((x) => x.id === tab.tagId) : undefined
      return parentTag?.icon?.trim() || null
    }
    return null
  }

  const parseTabDrag = (e: React.DragEvent): { sourcePaneId: string; tabId: string } | null => {
    const raw = e.dataTransfer?.getData(WORKSPACE_TAB_DRAG_MIME)
    if (!raw) return null
    try {
      const parsed = JSON.parse(raw)
      if (typeof parsed?.sourcePaneId === 'string' && typeof parsed?.tabId === 'string') {
        return parsed
      }
    } catch {
      return null
    }
    return null
  }

  const hasTabDragType = (e: React.DragEvent): boolean =>
    Boolean(e.dataTransfer?.types && Array.from(e.dataTransfer.types).includes(WORKSPACE_TAB_DRAG_MIME))

  const barToneClass =
    paneCount >= 2
      ? isActivePane
        ? 'border-t-2 border-t-primary bg-background/95'
        : 'border-t-2 border-t-transparent bg-muted/40 text-muted-foreground'
      : 'bg-background/95'

  return (
    <header
      data-testid={isActivePane ? 'app-header' : `pane-header-${paneId}`}
      onDragOver={(e) => {
        if (!hasTabDragType(e)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        setIsStripDropOver(true)
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) {
          setIsStripDropOver(false)
          setDropTabIndex(null)
        }
      }}
      onDrop={(e) => {
        setIsStripDropOver(false)
        setDropTabIndex(null)
        const drag = parseTabDrag(e)
        if (!drag) return
        e.preventDefault()
        moveTab(drag.sourcePaneId, drag.tabId, paneId)
      }}
      className={`h-9 border-b border-border px-2 flex items-center justify-between gap-1 shrink-0 select-none transition-colors ${barToneClass}`}
    >
      {/* Left: Sidebar expand (top-left pane only) + Per-pane Back/Forward */}
      <div className="flex items-center gap-0.5 shrink-0">
        {isTopLeftPane && isSidebarCollapsed && (
          <Button
            variant="ghost"
            size="icon"
            data-testid="sidebar-expand-btn"
            onMouseEnter={openSidebarPeek}
            onMouseLeave={() => scheduleCloseSidebarPeek()}
            onClick={() => {
              closeSidebarPeekImmediately()
              toggleSidebar()
            }}
            title="展开侧边栏（悬停预览，点击固定）"
            className="h-6 w-6 text-muted-foreground hover:text-foreground shrink-0"
          >
            <PanelLeft className="w-3.5 h-3.5" />
          </Button>
        )}

        <Button
          variant="ghost"
          size="icon"
          disabled={!canGoBack}
          onClick={() => navigatePaneBack(paneId)}
          data-testid={isActivePane ? 'nav-back-btn' : `pane-nav-back-${paneId}`}
          title="后退 (Alt + ←)"
          className="h-6 w-6 text-muted-foreground hover:text-foreground disabled:opacity-30"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          disabled={!canGoForward}
          onClick={() => navigatePaneForward(paneId)}
          data-testid={isActivePane ? 'nav-forward-btn' : `pane-nav-forward-${paneId}`}
          title="前进 (Alt + →)"
          className="h-6 w-6 text-muted-foreground hover:text-foreground disabled:opacity-30"
        >
          <ChevronRight className="w-3.5 h-3.5" />
        </Button>
      </div>

      {/* Middle: Draggable Tab Strip */}
      <div
        data-testid={`pane-tab-strip-${paneId}`}
        className={`flex items-center gap-1 min-w-0 flex-1 overflow-x-auto overflow-y-hidden vscode-h-scroll py-0.5 px-0.5 rounded transition-colors ${
          isStripDropOver ? 'bg-primary/10 ring-1 ring-primary/30' : ''
        }`}
        onWheel={(e) => {
          if (e.deltaY !== 0 && Math.abs(e.deltaY) >= Math.abs(e.deltaX)) {
            e.currentTarget.scrollLeft += e.deltaY
          }
        }}
        onDragOver={(e) => {
          if (!hasTabDragType(e)) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          setIsStripDropOver(true)
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) {
            setIsStripDropOver(false)
            setDropTabIndex(null)
          }
        }}
        onDrop={(e) => {
          setIsStripDropOver(false)
          setDropTabIndex(null)
          const drag = parseTabDrag(e)
          if (!drag) return
          e.preventDefault()
          moveTab(drag.sourcePaneId, drag.tabId, paneId)
        }}
      >
        {pane.tabs.map((tab, idx) => {
          const meta = VIEW_META[tab.view] ?? VIEW_META.search
          const Icon = meta.icon
          const isTabActive = tab.id === pane.activeTabId
          const tabTitle = getTabTitle(tab)
          const isDropBefore = dropTabIndex === idx

          return (
            <div
              key={tab.id}
              draggable
              data-testid={
                isActivePane && isTabActive ? 'header-active-tab' : `pane-tab-${tab.id}`
              }
              onDragStart={(e) => {
                clearActiveCrossEditorDrag()
                e.dataTransfer.effectAllowed = 'move'
                e.dataTransfer.setData(
                  WORKSPACE_TAB_DRAG_MIME,
                  JSON.stringify({ sourcePaneId: paneId, tabId: tab.id })
                )
                try {
                  e.dataTransfer.setData('text/plain', tabTitle || tab.id)
                } catch {
                  // Ignore dataTransfer errors in headless environments
                }
              }}
              onDragOver={(e) => {
                if (!hasTabDragType(e)) return
                e.preventDefault()
                e.stopPropagation()
                e.dataTransfer.dropEffect = 'move'
                setDropTabIndex(idx)
              }}
              onDragLeave={() => {
                if (dropTabIndex === idx) setDropTabIndex(null)
              }}
              onDrop={(e) => {
                e.stopPropagation()
                setDropTabIndex(null)
                setIsStripDropOver(false)
                const drag = parseTabDrag(e)
                if (!drag) return
                e.preventDefault()
                moveTab(drag.sourcePaneId, drag.tabId, paneId, idx)
              }}
              onClick={() => activateTab(paneId, tab.id)}
              onMouseDown={(e) => {
                if (e.button === 1) {
                  e.preventDefault()
                }
              }}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault()
                  closeTab(paneId, tab.id)
                }
              }}
              title={tabTitle}
              className={`group relative inline-flex items-center gap-1.5 h-6 px-2 rounded-md text-xs max-w-[13rem] shrink-0 cursor-pointer transition-colors ${
                isTabActive
                  ? isActivePane || paneCount < 2
                    ? 'bg-accent/80 text-foreground font-medium shadow-xs'
                    : 'bg-accent/40 text-foreground/80 font-medium'
                  : 'text-muted-foreground hover:bg-accent/40 hover:text-foreground'
              } ${isDropBefore ? 'ring-l-2 ring-primary' : ''}`}
            >
              {isDropBefore && (
                <span className="absolute -left-0.5 top-0.5 bottom-0.5 w-0.5 bg-primary rounded-full" />
              )}
              {(() => {
                const customIcon = getTabIconDisplay(tab)
                if (customIcon) {
                  return (
                    <span
                      data-testid={`pane-tab-icon-${tab.id}`}
                      className="text-[13px] leading-none shrink-0"
                    >
                      {customIcon}
                    </span>
                  )
                }
                return <Icon className={`w-3.5 h-3.5 shrink-0 ${meta.iconClass}`} />
              })()}
              <span className="truncate">{tabTitle}</span>
              <button
                type="button"
                aria-label={`关闭标签页 ${tabTitle}`}
                data-testid={`close-tab-${tab.id}`}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation()
                  closeTab(paneId, tab.id)
                }}
                className="ml-0.5 p-0.5 rounded hover:bg-foreground/15 text-muted-foreground/70 hover:text-foreground opacity-70 group-hover:opacity-100 transition-opacity shrink-0"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )
        })}

        {/* New Tab Dropdown */}
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              data-testid={`new-tab-btn-${paneId}`}
              title="新建标签页"
              className="h-6 w-6 text-muted-foreground hover:text-foreground shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-40">
            {onCreateDocument && (
              <>
                <DropdownMenuItem
                  onSelect={() => {
                    onCreateDocument(null)
                  }}
                >
                  <FilePlus2 className="w-3.5 h-3.5 mr-2 text-violet-500" />
                  <span>新建文档</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}
            {NEW_TAB_VIEWS.map(({ view, label }) => {
              const meta = VIEW_META[view]
              const Icon = meta.icon
              return (
                <DropdownMenuItem
                  key={view}
                  onSelect={() => {
                    openTab(
                      { view, documentId: null },
                      { paneId, forceNewTab: true }
                    )
                  }}
                >
                  <Icon className={`w-3.5 h-3.5 mr-2 ${meta.iconClass}`} />
                  <span>{label}</span>
                </DropdownMenuItem>
              )
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Right: Sync indicator (fixed position LEFT of buttons) + Split / Close pane */}
      <div className="flex items-center gap-0.5 shrink-0">
        {(isActivePane || isTopLeftPane) && (
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground mr-1 pr-1.5 border-r border-border/60">
            {isSaving ? (
              <span className="flex items-center gap-1 text-amber-500">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                <span className="hidden xl:inline">保存中</span>
              </span>
            ) : (
              <span className="flex items-center gap-1 text-emerald-500/90" title="本地已同步">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                <span className="hidden xl:inline">已同步</span>
              </span>
            )}
          </div>
        )}

        <Button
          variant="ghost"
          size="icon"
          data-testid={`split-horizontal-${paneId}`}
          onClick={() => splitPane(paneId, 'horizontal', { view: 'home' })}
          title="向右分屏"
          className="h-6 w-6 text-muted-foreground hover:text-foreground"
        >
          <Columns2 className="w-3.5 h-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          data-testid={`split-vertical-${paneId}`}
          onClick={() => splitPane(paneId, 'vertical', { view: 'home' })}
          title="向下分屏"
          className="h-6 w-6 text-muted-foreground hover:text-foreground"
        >
          <Rows2 className="w-3.5 h-3.5" />
        </Button>
        {paneCount >= 2 && (
          <Button
            variant="ghost"
            size="icon"
            data-testid={`close-pane-${paneId}`}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              closePane(paneId)
            }}
            title="关闭此分屏"
            className="h-6 w-6 text-muted-foreground hover:text-destructive"
          >
            <X className="w-3.5 h-3.5" />
          </Button>
        )}
      </div>
    </header>
  )
}
