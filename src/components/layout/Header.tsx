import React from 'react'
import { useAppStore } from '../../store/useAppStore'
import { Tag, Search, FileText } from 'lucide-react'

interface HeaderProps {
  onTitleChange?: (newTitle: string) => void
  isSaving?: boolean
}

export const Header: React.FC<HeaderProps> = ({ onTitleChange, isSaving }) => {
  const { activeView, activeDocumentId, documents } = useAppStore()
  const activeDoc = documents.find((d) => d.id === activeDocumentId)

  return (
    <header className="h-14 border-b border-border bg-background px-6 flex items-center justify-between">
      <div className="flex items-center gap-3 flex-1 max-w-xl">
        {activeView === 'editor' && activeDoc ? (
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
        ) : activeView === 'tags' ? (
          <div className="flex items-center gap-2 text-foreground font-semibold text-lg">
            <Tag className="w-5 h-5 text-blue-500" />
            <span>标签管理与关系图谱</span>
          </div>
        ) : (
          <div className="flex items-center gap-2 text-foreground font-semibold text-lg">
            <Search className="w-5 h-5 text-purple-500" />
            <span>全局检索与属性查询</span>
          </div>
        )}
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
