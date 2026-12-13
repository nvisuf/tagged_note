import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { NodeViewContent, NodeViewWrapper, type NodeViewProps } from '@tiptap/react'
import { TextSelection } from '@tiptap/pm/state'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { getBoxSummaryText, snapBoxWidth } from './BoxBlock'
import { BoxActionMenu } from './BoxActionMenu'

export const BoxNodeView: React.FC<NodeViewProps> = ({
  editor,
  node,
  getPos,
  selected,
  updateAttributes,
  deleteNode,
}) => {
  const wrapperRef = useRef<HTMLDivElement>(null)
  const cleanupResizeRef = useRef<(() => void) | null>(null)
  const [previewWidth, setPreviewWidth] = useState<number | null>(null)
  const [isResizing, setIsResizing] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)

  const attrWidth =
    typeof node.attrs.width === 'number'
      ? node.attrs.width
      : Number(node.attrs.width) || 100
  const activeWidth = previewWidth ?? attrWidth
  const collapsed = Boolean(node.attrs.collapsed)
  const summaryText = collapsed ? getBoxSummaryText(node) : ''

  useLayoutEffect(() => {
    const wrapper = wrapperRef.current
    if (!wrapper) return
    const outer = wrapper.parentElement
    if (outer && outer.classList.contains('react-renderer')) {
      outer.style.width = `${activeWidth}%`
      outer.style.flex = `0 0 ${activeWidth}%`
      outer.style.boxSizing = 'border-box'
      outer.style.minWidth = '0'
    }
  }, [activeWidth])

  useEffect(() => {
    return () => {
      cleanupResizeRef.current?.()
    }
  }, [])

  const handleDelete = () => {
    const pos = getPos()
    const isOnlyTopLevelBox =
      typeof pos === 'number' && pos === 0 && editor.state.doc.childCount <= 1

    if (isOnlyTopLevelBox) {
      editor
        .chain()
        .focus()
        .command(({ state, tr, dispatch }) => {
          const boxType = state.schema.nodes.boxBlock
          const paragraphType = state.schema.nodes.paragraph
          if (!boxType || !paragraphType) return false
          if (dispatch) {
            const emptyBox = boxType.create(
              { width: 100, collapsed: false },
              paragraphType.create()
            )
            tr.replaceWith(0, state.doc.content.size, emptyBox)
            tr.setSelection(TextSelection.near(tr.doc.resolve(2)))
          }
          return true
        })
        .run()
      return
    }

    deleteNode()
  }

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()

    const wrapper = wrapperRef.current
    if (!wrapper) return
    const outer = wrapper.parentElement
    const rowContainer = outer?.classList.contains('react-renderer')
      ? outer.parentElement
      : outer
    const containerWidth = rowContainer?.getBoundingClientRect().width ?? 0
    if (containerWidth <= 0) return

    cleanupResizeRef.current?.()

    const startX = e.clientX
    const startWidth = attrWidth
    let latestWidth = startWidth

    setIsResizing(true)
    setPreviewWidth(startWidth)

    const onPointerMove = (moveEvent: PointerEvent) => {
      const deltaPercent = ((moveEvent.clientX - startX) / containerWidth) * 100
      const nextWidth = snapBoxWidth(startWidth + deltaPercent, moveEvent.altKey)
      latestWidth = nextWidth
      setPreviewWidth(nextWidth)
    }

    const finish = () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
      cleanupResizeRef.current = null
      setIsResizing(false)
      setPreviewWidth(null)
      if (latestWidth !== attrWidth) {
        updateAttributes({ width: latestWidth })
      }
    }

    cleanupResizeRef.current = () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
    }

    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
  }

  return (
    <NodeViewWrapper
      ref={wrapperRef}
      data-type="box-block"
      data-width={String(activeWidth)}
      data-collapsed={collapsed ? 'true' : 'false'}
      data-menu-open={menuOpen ? 'true' : 'false'}
      className="box-block-shell group/box relative flex items-start p-0.5 min-w-0 w-full box-border"
    >
      {/* 左侧控制区：与方框同属 .box-block-shell，无断层连接，鼠标在模块和手柄间移动不会消失 */}
      <div
        contentEditable={false}
        style={{ userSelect: 'none' }}
        className="box-left-controls flex items-center shrink-0 pr-0 pt-1 select-none"
      >
        <BoxActionMenu
          editor={editor}
          node={node}
          getPos={getPos}
          width={activeWidth}
          collapsed={collapsed}
          onUpdateWidth={(w) => updateAttributes({ width: w })}
          onToggleCollapse={() => updateAttributes({ collapsed: !collapsed })}
          onDelete={handleDelete}
          onOpenChange={setMenuOpen}
        />
      </div>

      {/* 右侧圆角方框主体（无 Header） */}
      <div
        className={`box-card flex-1 min-w-0 relative rounded-lg border bg-card/60 transition-colors ${isResizing || selected
          ? 'border-primary/70 ring-1 ring-primary/30'
          : 'border-border/70 hover:border-border'
          }`}
      >
        <button
          type="button"
          contentEditable={false}
          data-collapsed={collapsed ? 'true' : 'false'}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => updateAttributes({ collapsed: !collapsed })}
          className="box-collapse-btn absolute top-1 left-1 z-20 p-0.5 rounded text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
          title={collapsed ? '展开盒子' : '折叠为一行摘要'}
          aria-label={collapsed ? '展开盒子' : '折叠为一行摘要'}
        >
          {collapsed ? (
            <ChevronRight className="w-3.5 h-3.5" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5" />
          )}
        </button>

        {isResizing && (
          <div
            contentEditable={false}
            className="pointer-events-none absolute top-1 right-2.5 z-20 px-1.5 py-0.5 rounded bg-primary text-primary-foreground font-mono text-[10px] font-semibold shadow-sm"
          >
            {Math.round(activeWidth)}%
          </div>
        )}

        {/* 折叠摘要栏 */}
        {collapsed && (
          <div
            contentEditable={false}
            onClick={() => updateAttributes({ collapsed: false })}
            className="flex items-center justify-between gap-2 pl-5 pr-2 py-1.5 cursor-pointer hover:bg-accent/40 transition-colors select-none rounded-lg"
            title="点击展开盒子"
          >
            <span className="text-sm text-foreground/90 truncate">{summaryText}</span>
            {node.childCount > 1 && (
              <span className="shrink-0 text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                含 {node.childCount} 项
              </span>
            )}
          </div>
        )}

        {/* 实际内容区域（始终保留在 DOM 中避免 ProseMirror 选区异常） */}
        <NodeViewContent
          className={`box-block-content pl-3 pr-2 py-1.5 ${collapsed ? 'hidden' : ''}`}
        />

        {/* 右侧边缘拖拽调宽手柄 */}
        <div
          contentEditable={false}
          draggable={false}
          onPointerDown={handleResizePointerDown}
          onDoubleClick={(e) => {
            e.stopPropagation()
            updateAttributes({ width: 100 })
          }}
          onDragStart={(e) => e.stopPropagation()}
          title="左右拖动调整宽度（按住 Alt 取消吸附，双击恢复 100%）"
          className={`absolute top-1 bottom-1 right-0 w-2 cursor-col-resize flex items-center justify-center rounded-r transition-colors z-10 ${isResizing
            ? 'bg-primary/25'
            : 'opacity-0 group-hover/box:opacity-100 hover:bg-primary/15'
            }`}
        >
          <div
            className={`w-0.5 h-6 rounded-full ${isResizing ? 'bg-primary' : 'bg-border group-hover/box:bg-primary/60'
              }`}
          />
        </div>
      </div>
    </NodeViewWrapper>
  )
}
