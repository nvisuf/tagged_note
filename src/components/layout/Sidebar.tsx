import React from 'react'
import {
  FileText,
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
  LayoutGrid,
  Calendar,
} from 'lucide-react'
import { useAppStore, type ActiveView } from '../../store/useAppStore'
import { Badge, Button, Separator } from '@/components/ui'

interface SidebarProps {
  onCreateDocument?: () => void
  onDeleteDocument?: (id: string) => void
}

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
    { id: 'box-test', label: '盒子测试', testId: 'nav-box-test', icon: LayoutGrid, iconClass: 'text-sky-500' },
    { id: 'trash', label: '回收站', testId: 'nav-trash', icon: Trash2, iconClass: 'text-rose-500' },
  ]

export const Sidebar: React.FC<SidebarProps> = ({ onCreateDocument, onDeleteDocument }) => {
  const {
    activeView,
    setActiveView,
    activeDocumentId,
    setActiveDocumentId,
    documents,
    theme,
    toggleTheme,
    isSidebarCollapsed,
    toggleSidebar,
  } = useAppStore()

  return (
    <aside
      data-testid="sidebar"
      className={`h-screen border-r border-border bg-card flex flex-col select-none transition-all duration-200 ease-in-out shrink-0 overflow-hidden ${isSidebarCollapsed ? 'w-0 border-r-0' : 'w-64'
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
            className={`w-full justify-start gap-2.5 px-3 py-2 h-auto text-sm font-medium ${activeView === id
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

      {/* Document Section */}
      <div className="flex-1 overflow-y-auto px-3 py-2">
        <div className="flex items-center justify-between px-2 mb-2">
          <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">文档列表</span>
          <Button
            variant="ghost"
            size="sm"
            className="h-6 w-6 p-0 hover:bg-accent"
            onClick={onCreateDocument}
            title="新建文档"
          >
            <Plus className="w-3.5 h-3.5" />
          </Button>
        </div>

        {documents.length === 0 ? (
          <div className="px-3 py-6 text-center text-xs text-muted-foreground">
            暂无文档，点击上方 + 新建
          </div>
        ) : (
          <div className="space-y-0.5">
            {documents.map((doc) => {
              const isActive = activeView === 'editor' && activeDocumentId === doc.id
              return (
                <div
                  key={doc.id}
                  onClick={() => setActiveDocumentId(doc.id)}
                  className={`group flex items-center justify-between px-2.5 py-1.5 rounded-md text-sm cursor-pointer transition-colors ${isActive
                    ? 'bg-accent text-accent-foreground font-medium'
                    : 'text-muted-foreground hover:bg-accent/40 hover:text-foreground'
                    }`}
                >
                  <div className="flex items-center gap-2 truncate">
                    <FileText className="w-4 h-4 shrink-0 text-muted-foreground" />
                    <span className="truncate">{doc.title || '无标题文档'}</span>
                  </div>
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
              )
            })}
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
    </aside>
  )
}
