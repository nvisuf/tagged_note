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
  Trash2,
} from 'lucide-react'
import { Button } from '../ui/button'

interface HeaderProps {
  onTitleChange?: (newTitle: string) => void
  isSaving?: boolean
}

export const Header: React.FC<HeaderProps> = ({ onTitleChange, isSaving }) => {
  const { activeView, activeDocumentId, documents, isSidebarCollapsed, toggleSidebar } = useAppStore()
  const activeDoc = documents.find((d) => d.id === activeDocumentId)

  const renderTitleContent = () => {
    switch (activeView) {
      case 'editor':
        if (activeDoc) {
          return (
            <div className="flex items-center gap-2 w-full">
              <FileText className="w-5 h-5 text-muted-foreground shrink-0" />
              <input
                type="text"
                value={activeDoc.title}
                onChange={(e) => onTitleChange?.(e.target.value)}
                placeholder="无标题文档"
                className="bg-transparent font-semibold text-lg text-foreground focus:outline-none w-full border-b border-transparent hover:border-border focus:border-primary transition-colors"
              />
            </div>
          )
        }
        return (
          <div className="flex items-center gap-2 text-foreground font-semibold text-lg">
            <FileText className="w-5 h-5 text-muted-foreground" />
            <span>文档编辑</span>
          </div>
        )
      case 'home':
        return (
          <div className="flex items-center gap-2 text-foreground font-semibold text-lg">
            <Home className="w-5 h-5 text-emerald-500" />
            <span>主页</span>
          </div>
        )
      case 'tiptap':
        return (
          <div className="flex items-center gap-2 text-foreground font-semibold text-lg">
            <PenTool className="w-5 h-5 text-violet-500" />
            <span>TipTap 编辑器</span>
          </div>
        )
      case 'gallery':
        return (
          <div className="flex items-center gap-2 text-foreground font-semibold text-lg">
            <Image className="w-5 h-5 text-pink-500" />
            <span>相册</span>
          </div>
        )
      case 'tags':
        return (
          <div className="flex items-center gap-2 text-foreground font-semibold text-lg">
            <Tag className="w-5 h-5 text-blue-500" />
            <span>标签管理与关系图谱</span>
          </div>
        )
      case 'search':
        return (
          <div className="flex items-center gap-2 text-foreground font-semibold text-lg">
            <Search className="w-5 h-5 text-purple-500" />
            <span>全局检索与属性查询</span>
          </div>
        )
      case 'database':
        return (
          <div className="flex items-center gap-2 text-foreground font-semibold text-lg">
            <Database className="w-5 h-5 text-cyan-500" />
            <span>数据库</span>
          </div>
        )
      case 'test':
        return (
          <div className="flex items-center gap-2 text-foreground font-semibold text-lg">
            <FlaskConical className="w-5 h-5 text-orange-500" />
            <span>集成测试与调试</span>
          </div>
        )
      case 'trash':
        return (
          <div className="flex items-center gap-2 text-foreground font-semibold text-lg">
            <Trash2 className="w-5 h-5 text-rose-500" />
            <span>回收站</span>
          </div>
        )
      default:
        return (
          <div className="flex items-center gap-2 text-foreground font-semibold text-lg">
            <Search className="w-5 h-5 text-purple-500" />
            <span>全局检索与属性查询</span>
          </div>
        )
    }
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
