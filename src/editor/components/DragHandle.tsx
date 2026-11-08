import React, { useState, useRef, useEffect } from 'react'
import { GripVertical, Plus, Trash2, Tag, Heading1, Heading2, Heading3, CheckSquare, AlignLeft } from 'lucide-react'
import type { BlockType } from '../../types/domain'

interface DragHandleProps {
  onAddBelow: () => void
  onDelete: () => void
  onTypeChange: (type: BlockType) => void
  onOpenTagMenu?: () => void
}

export const DragHandle: React.FC<DragHandleProps> = ({
  onAddBelow,
  onDelete,
  onTypeChange,
  onOpenTagMenu,
}) => {
  const [isOpen, setIsOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setIsOpen(false)
      }
    }
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside)
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [isOpen])

  return (
    <div className="relative flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
      <button
        onClick={onAddBelow}
        className="p-1 hover:bg-accent text-muted-foreground hover:text-foreground rounded cursor-pointer transition-colors"
        title="在下方添加块"
      >
        <Plus className="w-3.5 h-3.5" />
      </button>

      <button
        onClick={() => setIsOpen(!isOpen)}
        className="p-1 hover:bg-accent text-muted-foreground hover:text-foreground rounded cursor-grab active:cursor-grabbing transition-colors"
        title="拖拽排序 / 点击块菜单"
      >
        <GripVertical className="w-3.5 h-3.5" />
      </button>

      {isOpen && (
        <div
          ref={menuRef}
          className="absolute left-6 top-0 z-50 w-48 bg-popover text-popover-foreground rounded-lg shadow-lg border border-border p-1 text-xs space-y-0.5 animate-in fade-in zoom-in-95 duration-100"
        >
          <div className="px-2 py-1 text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
            转换块类型
          </div>

          <button
            onClick={() => { onTypeChange('paragraph'); setIsOpen(false); }}
            className="w-full flex items-center gap-2 px-2 py-1.5 rounded hover:bg-accent hover:text-accent-foreground text-left"
          >
            <AlignLeft className="w-3.5 h-3.5 text-muted-foreground" />
            <span>普通段落</span>
          </button>

          <button
            onClick={() => { onTypeChange('heading1'); setIsOpen(false); }}
            className="w-full flex items-center gap-2 px-2 py-1.5 rounded hover:bg-accent hover:text-accent-foreground text-left"
          >
            <Heading1 className="w-3.5 h-3.5 text-blue-500" />
            <span>一级标题 (H1)</span>
          </button>

          <button
            onClick={() => { onTypeChange('heading2'); setIsOpen(false); }}
            className="w-full flex items-center gap-2 px-2 py-1.5 rounded hover:bg-accent hover:text-accent-foreground text-left"
          >
            <Heading2 className="w-3.5 h-3.5 text-blue-400" />
            <span>二级标题 (H2)</span>
          </button>

          <button
            onClick={() => { onTypeChange('heading3'); setIsOpen(false); }}
            className="w-full flex items-center gap-2 px-2 py-1.5 rounded hover:bg-accent hover:text-accent-foreground text-left"
          >
            <Heading3 className="w-3.5 h-3.5 text-blue-300" />
            <span>三级标题 (H3)</span>
          </button>

          <button
            onClick={() => { onTypeChange('checklist'); setIsOpen(false); }}
            className="w-full flex items-center gap-2 px-2 py-1.5 rounded hover:bg-accent hover:text-accent-foreground text-left"
          >
            <CheckSquare className="w-3.5 h-3.5 text-emerald-500" />
            <span>待办事项 (Checklist)</span>
          </button>

          <div className="border-t border-border my-1" />

          {onOpenTagMenu && (
            <button
              onClick={() => { onOpenTagMenu(); setIsOpen(false); }}
              className="w-full flex items-center gap-2 px-2 py-1.5 rounded hover:bg-accent hover:text-accent-foreground text-left text-blue-500 font-medium"
            >
              <Tag className="w-3.5 h-3.5" />
              <span>为本块打标签 (Tag)...</span>
            </button>
          )}

          <button
            onClick={() => { onDelete(); setIsOpen(false); }}
            className="w-full flex items-center gap-2 px-2 py-1.5 rounded hover:bg-destructive/10 text-destructive text-left"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>删除块</span>
          </button>
        </div>
      )}
    </div>
  )
}
