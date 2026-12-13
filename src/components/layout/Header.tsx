import React from 'react'
import { useAppStore } from '../../store/useAppStore'
import {
  Tag,
  Search,
  FileText,
  PanelLeft,
  Home,
  PenTool,
  Image,
  Database,
  FlaskConical,
  LayoutGrid,
  Trash2,
  Calendar,
} from 'lucide-react'
import { Button, Input } from '@/components/ui'

interface HeaderProps {
  onTitleChange?: (newTitle: string) => void
  isSaving?: boolean
}

const VIEW_META: Record<string, { icon: React.ComponentType<{ className?: string }>; iconClass: string; title: string }> = {
  editor: { icon: FileText, iconClass: 'text-muted-foreground', title: '文档编辑' },
  home: { icon: Home, iconClass: 'text-emerald-500', title: '主页' },
  calendar: { icon: Calendar, iconClass: 'text-yellow-500', title: '日历' },
  tiptap: { icon: PenTool, iconClass: 'text-violet-500', title: 'TipTap 编辑器' },
  gallery: { icon: Image, iconClass: 'text-pink-500', title: '相册' },
  tags: { icon: Tag, iconClass: 'text-blue-500', title: '标签管理与关系图谱' },
  search: { icon: Search, iconClass: 'text-purple-500', title: '全局检索与属性查询' },
  database: { icon: Database, iconClass: 'text-cyan-500', title: '数据库' },
  test: { icon: FlaskConical, iconClass: 'text-orange-500', title: '集成测试与调试' },
  'box-test': { icon: LayoutGrid, iconClass: 'text-sky-500', title: '通用盒子模型测试 (MVP)' },
  trash: { icon: Trash2, iconClass: 'text-rose-500', title: '回收站' },
}

export const Header: React.FC<HeaderProps> = ({ onTitleChange, isSaving }) => {
  const { activeView, activeDocumentId, documents, isSidebarCollapsed, toggleSidebar } = useAppStore()
  const activeDoc = documents.find((d) => d.id === activeDocumentId)

  const renderTitleContent = () => {
    if (activeView === 'editor' && activeDoc) {
      return (
        <div className="flex items-center gap-2 w-full">
          <FileText className="w-5 h-5 text-muted-foreground shrink-0" />
          <Input
            type="text"
            variant="ghost"
            value={activeDoc.title}
            onChange={(e) => onTitleChange?.(e.target.value)}
            placeholder="无标题文档"
            className="h-auto px-0 py-0 rounded-none border-0 border-b border-transparent font-semibold text-lg"
          />
        </div>
      )
    }

    const meta = VIEW_META[activeView] ?? VIEW_META.search
    const Icon = meta.icon
    return (
      <div className="flex items-center gap-2 text-foreground font-semibold text-lg">
        <Icon className={`w-5 h-5 ${meta.iconClass}`} />
        <span>{meta.title}</span>
      </div>
    )
  }

  return (
    <header className="h-14 border-b border-border bg-background px-6 flex items-center justify-between">
      <div className="flex items-center gap-3 flex-1 max-w-xl">
        {isSidebarCollapsed && (
          <Button
            variant="ghost"
            size="icon"
            data-testid="sidebar-expand-btn"
            onClick={toggleSidebar}
            title="展开侧边栏"
            className="h-8 w-8 -ml-2 text-muted-foreground hover:text-foreground shrink-0"
          >
            <PanelLeft className="w-4 h-4" />
          </Button>
        )}
        {renderTitleContent()}
      </div>

      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        {isSaving ? (
          <span className="flex items-center gap-1.5 text-amber-500">
            <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
            保存中...
          </span>
        ) : (
          <span className="flex items-center gap-1.5 text-emerald-500">
            <span className="w-2 h-2 rounded-full bg-emerald-500" />
            本地已同步
          </span>
        )}
      </div>
    </header>
  )
}
