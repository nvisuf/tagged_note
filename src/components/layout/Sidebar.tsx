import React from 'react'
import { FileText, Tag, Search, Plus, Moon, Sun, Trash2 } from 'lucide-react'
import { useAppStore } from '../../store/useAppStore'
import { Button } from '../ui/button'

interface SidebarProps {
  onCreateDocument?: () => void
  onDeleteDocument?: (id: string) => void
}

export const Sidebar: React.FC<SidebarProps> = ({ onCreateDocument, onDeleteDocument }) => {
  const {
    activeView,
    setActiveView,
    activeDocumentId,
    setActiveDocumentId,
    documents,
    theme,
    toggleTheme,
  } = useAppStore()

  return (
    <aside className="w-64 h-screen border-r border-border bg-card flex flex-col select-none">
      {/* App Branding */}
      <div className="p-4 border-b border-border flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="text-xl">🏷️</span>
          <span className="font-bold tracking-tight text-foreground">Tagged Note</span>
        </div>
        <Button
          variant="ghost"
          size="icon"
          data-testid="theme-toggle"
          onClick={toggleTheme}
          title={theme === 'dark' ? '切换到亮色模式' : '切换到暗色模式'}
        >
          {theme === 'dark' ? <Sun className="w-4 h-4 text-yellow-400" /> : <Moon className="w-4 h-4" />}
        </Button>
      </div>

      {/* Main Views Navigation */}
      <div className="p-3 space-y-1">
        <button
          onClick={() => setActiveView('tags')}
          className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
            activeView === 'tags'
              ? 'bg-accent text-accent-foreground font-semibold'
              : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground'
          }`}
        >
          <Tag className="w-4 h-4 text-blue-500" />
          <span>标签管理</span>
        </button>

        <button
          onClick={() => setActiveView('search')}
          className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
            activeView === 'search'
              ? 'bg-accent text-accent-foreground font-semibold'
              : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground'
          }`}
        >
          <Search className="w-4 h-4 text-purple-500" />
          <span>检索与查询</span>
        </button>
      </div>

      <div className="border-t border-border my-1" />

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
                  className={`group flex items-center justify-between px-2.5 py-1.5 rounded-md text-sm cursor-pointer transition-colors ${
                    isActive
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

      {/* Footer Info */}
      <div className="p-3 border-t border-border text-[11px] text-muted-foreground flex justify-between items-center">
        <span>Local-First SQLite</span>
        <span className="px-1.5 py-0.5 bg-muted rounded text-[10px]">v0.1</span>
      </div>
    </aside>
  )
}
