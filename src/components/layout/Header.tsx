import React from 'react'
import { useAppStore } from '../../store/useAppStore'
import {
  Tag,
  Search,
  FileText,
  PanelLeft,
  Home,
  Database,
  Trash2,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Zap,
} from 'lucide-react'
import { Button } from '@/components/ui'
import {
  closeSidebarPeekImmediately,
  openSidebarPeek,
  scheduleCloseSidebarPeek,
} from './sidebar-hover'

interface HeaderProps {
  onTitleChange?: (newTitle: string) => void
  isSaving?: boolean
}

export const VIEW_META: Record<string, { icon: React.ComponentType<{ className?: string }>; iconClass: string; title: string }> = {
  editor: { icon: FileText, iconClass: 'text-muted-foreground', title: '文档编辑' },
  home: { icon: Home, iconClass: 'text-emerald-500', title: '主页' },
  calendar: { icon: Calendar, iconClass: 'text-yellow-500', title: '日历' },
  tags: { icon: Tag, iconClass: 'text-blue-500', title: '标签库' },
  tag_detail: { icon: Tag, iconClass: 'text-primary', title: '标签详情' },
  preset_detail: { icon: Zap, iconClass: 'text-warning', title: '预设详情' },
  search: { icon: Search, iconClass: 'text-purple-500', title: '全局检索与属性查询' },
  database: { icon: Database, iconClass: 'text-cyan-500', title: '数据库' },
  trash: { icon: Trash2, iconClass: 'text-rose-500', title: '回收站' },
}

export const Header: React.FC<HeaderProps> = ({ isSaving }) => {
  const {
    activeView,
    activeDocumentId,
    documents,
    tags,
    selectedTagId,
    isSidebarCollapsed,
    toggleSidebar,
    navHistory,
    navHistoryIndex,
    navigateBack,
    navigateForward,
  } = useAppStore()
  const activeDoc = documents.find((d) => d.id === activeDocumentId)
  const activeTag =
    (activeView === 'tag_detail' || activeView === 'preset_detail') && selectedTagId
      ? tags.find((t) => t.id === selectedTagId)
      : undefined

  const canGoBack = Array.isArray(navHistory) && navHistoryIndex > 0
  const canGoForward = Array.isArray(navHistory) && navHistoryIndex < navHistory.length - 1

  const meta = VIEW_META[activeView] ?? VIEW_META.search
  const Icon = meta.icon
  const tabTitle = activeView === 'editor' && activeDoc ? activeDoc.title || '无标题文档' : meta.title

  return (
    <header
      data-testid="app-header"
      className="h-9 border-b border-border bg-background/95 px-3 flex items-center justify-between shrink-0 select-none"
    >
      {/* Left: Sidebar expand + Back/Forward + Compact Tab Slot */}
      <div className="flex items-center gap-1 min-w-0 flex-1">
        {isSidebarCollapsed && (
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

        <div className="flex items-center gap-0.5 shrink-0 mr-1">
          <Button
            variant="ghost"
            size="icon"
            disabled={!canGoBack}
            onClick={navigateBack}
            data-testid="nav-back-btn"
            title="后退 (Alt + ←)"
            className="h-6 w-6 text-muted-foreground hover:text-foreground disabled:opacity-30"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            disabled={!canGoForward}
            onClick={navigateForward}
            data-testid="nav-forward-btn"
            title="前进 (Alt + →)"
            className="h-6 w-6 text-muted-foreground hover:text-foreground disabled:opacity-30"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </Button>
        </div>

        <div
          data-testid="header-active-tab"
          className="inline-flex items-center gap-1.5 h-6 px-2.5 rounded-md bg-accent/60 text-foreground text-xs font-medium max-w-[16rem]"
        >
          {activeTag?.icon?.trim() ? (
            <span className="text-[13px] leading-none shrink-0">{activeTag.icon.trim()}</span>
          ) : (
            <Icon className={`w-3.5 h-3.5 shrink-0 ${meta.iconClass}`} />
          )}
          <span className="truncate">{tabTitle}</span>
        </div>
      </div>

      {/* Right: Minimal Sync Indicator */}
      <div className="flex items-center gap-2 text-[11px] text-muted-foreground shrink-0">
        {isSaving ? (
          <span className="flex items-center gap-1.5 text-amber-500">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
            保存中
          </span>
        ) : (
          <span className="flex items-center gap-1.5 text-emerald-500/90" title="本地已同步">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
            <span className="hidden sm:inline">已同步</span>
          </span>
        )}
      </div>
    </header>
  )
}
