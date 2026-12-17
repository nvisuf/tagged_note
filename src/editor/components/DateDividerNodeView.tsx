import React from 'react'
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react'
import { ChevronDown, ChevronRight, Trash2 } from 'lucide-react'
import {
  getDividerDisplayLabel,
  getSectionStats,
  normalizeDividerLevel,
} from '../extensions/DateDivider'

export const DateDividerNodeView: React.FC<NodeViewProps> = ({
  editor,
  node,
  getPos,
  selected,
  updateAttributes,
  deleteNode,
}) => {
  const level = normalizeDividerLevel(node.attrs.level)
  const date = String(node.attrs.date || '')
  const collapsed = Boolean(node.attrs.collapsed)
  const displayLabel = getDividerDisplayLabel(level, date)
  const isDay = level === 'day'

  const rawPos = typeof getPos === 'function' ? getPos() : undefined
  const pos = typeof rawPos === 'number' ? rawPos : -1
  const hiddenCount =
    collapsed && pos >= 0 ? getSectionStats(editor.state.doc, pos).hiddenCount : 0

  const lineClass =
    level === 'year'
      ? 'border-t-2 border-primary/40'
      : level === 'month'
        ? 'border-t border-border'
        : 'border-t border-dashed border-border/80'

  const labelClass =
    level === 'year'
      ? 'text-xs font-bold text-primary'
      : level === 'month'
        ? 'text-[11px] font-semibold text-foreground/85'
        : 'text-[11px] font-medium text-muted-foreground'

  const leadingLineWidthClass =
    level === 'year' ? 'w-2' : level === 'month' ? 'w-8' : 'w-14'

  const handleToggleCollapse = (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    updateAttributes({ collapsed: !collapsed })
  }

  return (
    <NodeViewWrapper
      as="div"
      contentEditable={false}
      draggable={false}
      data-type="date-divider"
      data-block-id={(node.attrs.blockId as string) || ''}
      data-level={level}
      data-date={date}
      data-collapsed={collapsed ? 'true' : 'false'}
      style={{ userSelect: 'none' }}
      className={`date-divider-shell group/divider select-none flex items-center gap-1 w-full py-0 px-1 leading-none min-h-[18px] rounded transition-colors ${selected ? 'bg-primary/10 ring-1 ring-primary/30' : 'hover:bg-accent/30'
        }`}
    >
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={handleToggleCollapse}
        className="p-0 rounded text-muted-foreground hover:bg-accent hover:text-foreground transition-colors shrink-0"
        title={collapsed ? '展开该时间段' : '折叠该时间段'}
        aria-label={collapsed ? '展开该时间段' : '折叠该时间段'}
      >
        {collapsed ? (
          <ChevronRight className="w-3.5 h-3.5" />
        ) : (
          <ChevronDown className="w-3.5 h-3.5" />
        )}
      </button>

      <div className={`shrink-0 ${leadingLineWidthClass} ${lineClass}`} />

      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={handleToggleCollapse}
        className={`font-mono tracking-wider px-1 py-0 leading-tight rounded hover:bg-accent transition-colors shrink-0 ${labelClass}`}
        title={collapsed ? '展开该时间段' : '折叠该时间段'}
      >
        {displayLabel}
      </button>

      <div className={`flex-1 min-w-[24px] ${lineClass}`} />

      {collapsed && hiddenCount > 0 && (
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={handleToggleCollapse}
          className="shrink-0 text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground hover:text-foreground transition-colors"
          title="点击展开"
        >
          已折叠 {hiddenCount} 项
        </button>
      )}

      {isDay && (
        <div className="opacity-0 group-hover/divider:opacity-100 focus-within:opacity-100 flex items-center gap-0.5 transition-opacity shrink-0">
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              e.stopPropagation()
              deleteNode()
            }}
            className="p-1 rounded text-muted-foreground hover:bg-destructive/15 hover:text-destructive transition-colors"
            title="仅删除此日期分割线（不删除盒子）"
            aria-label="删除日期分割线"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      )}
    </NodeViewWrapper>
  )
}
