import React, { useMemo, useRef, useState } from 'react'
import { NodeViewContent, NodeViewWrapper, type NodeViewProps } from '@tiptap/react'
import { ChevronDown, ChevronRight, FileText, Plus } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { formatBoxTimestampDisplay, type TimestampSource } from '../../utils/box-timestamp'
import { getBoxSummaryText, normalizeBoxHeight } from '../extensions/BoxBlock'
import { applyMultiSelectClick } from '../extensions/MultiSelect'
import { removeNodeAtPos } from '../box-clipboard'
import { BoxActionMenu } from './BoxActionMenu'
import { useBoxEditorContext, useBlockTagValuesVersion } from './BoxEditorContext'
import {
  BoxInheritedTagBadges,
  BoxOwnTagBadges,
  collectBoxChainBlockIds,
  resolveBoxEffectiveTags,
} from './BoxTagList'
import { useResizableNodeWidth } from './useResizableNodeWidth'
import { useResizableNodeHeight } from './useResizableNodeHeight'
import type { EffectiveTagInstance } from '../../services/tag-inheritance'

const BoxNodeViewImpl: React.FC<NodeViewProps> = ({
  editor,
  node,
  getPos,
  selected,
  updateAttributes,
  deleteNode,
}) => {
  const ctx = useBoxEditorContext()
  const wrapperRef = useRef<HTMLDivElement>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [menuOpen, setMenuOpen] = useState(false)

  const blockId = (node.attrs.blockId as string) || ''
  const syncGroupId = (node.attrs.syncGroupId as string) || ''
  const syncRefs = syncGroupId ? ctx.syncGroupRefs?.[syncGroupId] ?? [] : []
  const isSynced = Boolean(syncGroupId && syncRefs.length > 1)
  const createdAt = node.attrs.createdAt as number | undefined
  const updatedAt = node.attrs.updatedAt as number | undefined
  const customCreatedAt = node.attrs.customCreatedAt as number | null | undefined
  const customCreatedAtHasTime = node.attrs.customCreatedAtHasTime as boolean | undefined
  const timestampSource = node.attrs.timestampSource as TimestampSource | undefined
  const timestampDisplay = useMemo(
    () =>
      ctx.showTimestamps
        ? formatBoxTimestampDisplay({
            createdAt,
            updatedAt,
            customCreatedAt,
            customCreatedAtHasTime,
            timestampSource,
          })
        : null,
    [ctx.showTimestamps, createdAt, updatedAt, customCreatedAt, customCreatedAtHasTime, timestampSource]
  )
  const attrWidth =
    typeof node.attrs.width === 'number'
      ? node.attrs.width
      : Number(node.attrs.width) || 100
  const { activeWidth, isResizing, handleResizePointerDown } = useResizableNodeWidth({
    wrapperRef,
    attrWidth,
    onCommitWidth: (width) => updateAttributes({ width }),
  })
  const collapsed = Boolean(node.attrs.collapsed)
  const attrHeight = normalizeBoxHeight(node.attrs.height)
  const attrLastHeight = normalizeBoxHeight(node.attrs.lastHeight)
  const {
    activeHeight,
    isResizingHeight,
    isAtNaturalMax,
    handleHeightResizePointerDown,
    handleHeightResizeDoubleClick,
  } = useResizableNodeHeight({
    cardRef,
    scrollRef,
    attrHeight,
    attrLastHeight,
    collapsed,
    onCommitHeight: ({ height, lastHeight }) =>
      updateAttributes({
        height,
        ...(lastHeight !== undefined ? { lastHeight } : {}),
      }),
  })
  const boxBackgroundColor =
    typeof node.attrs.backgroundColor === 'string' && node.attrs.backgroundColor.trim()
      ? node.attrs.backgroundColor.trim()
      : null
  const summaryText = collapsed ? getBoxSummaryText(node) : ''

  const hasMetaBar = ctx.showTags || ctx.showTimestamps || ctx.showUid

  const relevantBlockIds = useMemo(
    () => (ctx.showTags ? collectBoxChainBlockIds(editor, getPos(), blockId) : []),
    [ctx.showTags, editor, getPos, blockId, node]
  )
  const blockValuesVersion = useBlockTagValuesVersion(
    ctx.blockValuesStore,
    relevantBlockIds,
    ctx.showTags
  )

  const effectiveTags: EffectiveTagInstance[] = useMemo(() => {
    if (!ctx.showTags) return []
    void blockValuesVersion
    return resolveBoxEffectiveTags({
      editor,
      node,
      pos: getPos(),
      blockId,
      ctx,
    })
  }, [ctx, editor, node, getPos, blockId, blockValuesVersion])

  const ownOrMergedTags = effectiveTags.filter(
    (item) => item.origin === 'own' || item.origin === 'merged'
  )
  const inheritedOnlyTags = ctx.showInheritedTags
    ? effectiveTags.filter((item) => item.origin === 'inherited')
    : []

  const handleDelete = () => {
    const pos = getPos()
    if (typeof pos === 'number') {
      removeNodeAtPos(editor, pos, 'boxBlock')
      return
    }
    deleteNode()
  }

  const handleShellMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !(e.ctrlKey || e.metaKey || e.shiftKey)) return
    const target = e.target as HTMLElement | null
    if (!target) return
    if (target.closest('button, a, input, select, textarea, [data-drag-handle], .box-resize-handle, .box-height-resize-handle')) {
      return
    }
    const shellEl = wrapperRef.current
    if (!shellEl) return
    // Ctrl+Alt+Click anywhere inside a nested box toggles sub-box exclusion.
    // Otherwise only intercept clicks on the outer shell / card border.
    const isCtrlAlt = (e.ctrlKey || e.metaKey) && e.altKey
    const isInsideCardContent = Boolean(target.closest('.box-block-content'))
    if (!isCtrlAlt && isInsideCardContent) {
      return
    }
    const pos = getPos()
    if (typeof pos === 'number' && pos >= 0) {
      e.preventDefault()
      e.stopPropagation()
      applyMultiSelectClick(editor, pos, {
        ctrl: e.ctrlKey || e.metaKey,
        shift: e.shiftKey,
        alt: e.altKey,
      })
    }
  }

  return (
    <NodeViewWrapper
      ref={wrapperRef}
      data-type="box-block"
      data-block-id={blockId}
      data-width={String(activeWidth)}
      data-height={activeHeight != null ? String(activeHeight) : undefined}
      data-collapsed={collapsed ? 'true' : 'false'}
      data-menu-open={menuOpen ? 'true' : 'false'}
      onMouseDown={handleShellMouseDown}
      className="box-block-shell relative flex items-stretch p-0.5 min-w-0 w-full box-border"
    >
      {/* 左侧控制区：与方框同属 .box-block-shell，无断层连接，鼠标在模块和手柄间移动不会消失 */}
      <div
        contentEditable={false}
        style={{ userSelect: 'none' }}
        className="box-left-controls flex flex-col items-center shrink-0 pr-0.5 select-none"
      >
        <button
          type="button"
          contentEditable={false}
          data-collapsed={collapsed ? 'true' : 'false'}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => updateAttributes({ collapsed: !collapsed })}
          className="box-collapse-btn shrink-0 p-0.5 mt-0.5 mb-0.5 rounded text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
          title={collapsed ? '展开盒子' : '折叠为一行摘要'}
          aria-label={collapsed ? '展开盒子' : '折叠为一行摘要'}
        >
          {collapsed ? (
            <ChevronRight className="w-3.5 h-3.5" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5" />
          )}
        </button>
        <BoxActionMenu
          editor={editor}
          node={node}
          getPos={getPos}
          width={activeWidth}
          collapsed={collapsed}
          onToggleCollapse={() => updateAttributes({ collapsed: !collapsed })}
          onDelete={handleDelete}
          onOpenChange={setMenuOpen}
          onOpenTagPicker={blockId ? (anchor) => ctx.onOpenTagPicker(blockId, anchor) : undefined}
        />
      </div>

      {/* 右侧圆角方框主体（无 Header） */}
      <div
        ref={cardRef}
        data-bg-color={boxBackgroundColor ?? undefined}
        style={{
          ...(boxBackgroundColor ? { backgroundColor: boxBackgroundColor } : {}),
          ...(!collapsed && activeHeight != null ? { maxHeight: `${activeHeight}px` } : {}),
        }}
        className={`box-card flex-1 min-w-0 flex flex-col relative rounded-lg border ${
          !collapsed && activeHeight != null ? 'overflow-hidden' : ''
        } ${
          boxBackgroundColor ? '' : 'bg-card/60'
        } transition-colors ${isResizing || isResizingHeight || selected
          ? 'border-primary/70 ring-1 ring-primary/30'
          : isSynced
            ? 'border-cyan-500/45 hover:border-cyan-500/70'
            : ctx.showBoxBorders
              ? 'border-border/70 hover:border-border'
              : 'border-transparent'
          }`}
      >
        {isSynced && (
          <div
            contentEditable={false}
            style={{ userSelect: 'none' }}
            className="absolute top-0.5 right-0.5 z-20 select-none flex items-center justify-center"
          >
            <DropdownMenu
              modal={false}
              onOpenChange={(open) => {
                if (open) ctx.onSyncBoxChanged?.()
              }}
            >
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  data-testid={`sync-box-badge-${blockId}`}
                  onMouseDown={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                  }}
                  onClick={(e) => e.stopPropagation()}
                  className="group p-1 rounded-full cursor-pointer transition-colors hover:bg-cyan-500/15"
                  title={`同步盒子（${syncRefs.length} 处引用）：点击查看全部引用位置`}
                  aria-label={`同步盒子（${syncRefs.length} 处引用）：点击查看全部引用位置`}
                >
                  <span className="block w-2 h-2 rounded-full bg-cyan-500 ring-2 ring-cyan-500/20 group-hover:scale-125 transition-transform" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                side="bottom"
                contentEditable={false}
                className="w-60 p-2 space-y-1.5 text-xs"
              >
                <div className="font-semibold text-foreground px-1">引用此同步盒的文档</div>
                {syncRefs.length === 0 ? (
                  <div className="text-[11px] text-muted-foreground px-1 py-1">
                    仅当前文档引用，粘贴「复制为同步盒」可同步到其他文档
                  </div>
                ) : (
                  <div className="space-y-0.5 max-h-48 overflow-y-auto">
                    {syncRefs.map((ref) => {
                      const isCurrent = ref.blockId === blockId
                      return (
                        <button
                          key={`${ref.documentId}:${ref.blockId}`}
                          type="button"
                          disabled={isCurrent}
                          onClick={() => {
                            if (!isCurrent) ctx.onNavigateToDocument?.(ref.documentId)
                          }}
                          className={`w-full flex items-center gap-1.5 px-2 py-1 rounded text-left transition-colors ${
                            isCurrent
                              ? 'bg-muted/60 text-muted-foreground cursor-default'
                              : 'hover:bg-accent text-foreground'
                          }`}
                        >
                          <FileText className="w-3 h-3 text-cyan-500 shrink-0" />
                          <span className="truncate flex-1">
                            {ref.documentTitle || ref.documentId}
                          </span>
                          {isCurrent && (
                            <span className="text-[10px] opacity-70 shrink-0">(当前)</span>
                          )}
                        </button>
                      )
                    })}
                  </div>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
        {(isResizing || isResizingHeight) && (
          <div
            contentEditable={false}
            className="pointer-events-none absolute top-1 right-2.5 z-20 px-1.5 py-0.5 rounded bg-primary text-primary-foreground font-mono text-[10px] font-semibold shadow-sm"
          >
            {isResizing
              ? `${Math.round(activeWidth)}%`
              : isAtNaturalMax || activeHeight == null
                ? '自动'
                : `${Math.round(activeHeight)}px`}
          </div>
        )}

        {/* 元数据与标签栏（仅在开启对应开关时显示，严格 contentEditable=false） */}
        {hasMetaBar && (
          <div
            contentEditable={false}
            style={{ userSelect: 'none' }}
            className="shrink-0 select-none flex flex-wrap items-center gap-x-2.5 gap-y-1 pl-3 pr-2.5 pt-1.5 pb-1 border-b border-border/40 text-[11px] text-muted-foreground/80"
          >
            {(ctx.showTimestamps || ctx.showUid) && (
              <span className="font-mono tracking-tight truncate">
                {ctx.showTimestamps && timestampDisplay && (
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                    }}
                    onClick={(e) => {
                      e.stopPropagation()
                      const pos = getPos()
                      if (typeof pos === 'number' && pos >= 0) {
                        ctx.onEditBoxTimestamp?.(pos)
                      }
                    }}
                    className="text-left hover:underline hover:text-foreground cursor-pointer transition-colors"
                    title="点击修改创建时间"
                  >
                    <span>{timestampDisplay.primary}</span>
                    {timestampDisplay.secondary && (
                      <span className="opacity-70 ml-1.5">({timestampDisplay.secondary})</span>
                    )}
                  </button>
                )}
                {ctx.showTimestamps && ctx.showUid && ' | '}
                {ctx.showUid && <>UID: {blockId || '未分配'}</>}
              </span>
            )}

            {ctx.showTags && (
              <div className="flex flex-wrap items-center gap-1">
                <BoxOwnTagBadges items={ownOrMergedTags} blockId={blockId} ctx={ctx} />
                <BoxInheritedTagBadges
                  items={inheritedOnlyTags}
                  blockId={blockId}
                  ctx={ctx}
                  keyPrefix="inherited"
                />

                {blockId && (
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      const rect = e.currentTarget.getBoundingClientRect()
                      ctx.onOpenTagPicker(blockId, { x: rect.left, y: rect.bottom + 4 })
                    }}
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-dashed border-border/70 text-[10px] hover:bg-accent hover:text-foreground transition-colors"
                    title="为该盒子添加标签"
                  >
                    <Plus className="w-2.5 h-2.5" />
                    <span>标签</span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* 折叠摘要栏 */}
        {collapsed && (
          <div
            contentEditable={false}
            onClick={() => updateAttributes({ collapsed: false })}
            className="flex items-center justify-between gap-2 pl-3 pr-2 py-1.5 cursor-pointer hover:bg-accent/40 transition-colors select-none rounded-lg"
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
        <div
          ref={scrollRef}
          className={`box-block-scroll flex-1 min-h-0 ${
            !collapsed && activeHeight != null ? 'overflow-y-auto' : ''
          } ${collapsed ? 'hidden' : ''}`}
        >
          <NodeViewContent
            className={`box-block-content pl-3 ${isSynced ? 'pr-4' : 'pr-2'} py-1.5 ${collapsed ? 'hidden' : ''}`}
          />
        </div>

        {/* 右侧边缘拖拽调宽手柄 */}
        <div
          contentEditable={false}
          draggable={false}
          data-resizing={isResizing ? 'true' : 'false'}
          onPointerDown={handleResizePointerDown}
          onDoubleClick={(e) => {
            e.stopPropagation()
            updateAttributes({ width: 100 })
          }}
          onDragStart={(e) => e.stopPropagation()}
          title="左右拖动调整宽度（按住 Alt 取消吸附，双击恢复 100%）"
          className={`box-resize-handle absolute top-1.5 bottom-1.5 right-0 w-1.5 cursor-col-resize flex items-center justify-center rounded-r transition-colors z-10 ${isResizing
            ? 'bg-primary/20'
            : 'hover:bg-primary/10'
            }`}
        >
          <div
            className={`box-resize-bar w-px h-5 rounded-full transition-colors ${isResizing ? 'bg-primary' : 'bg-border'
              }`}
          />
        </div>

        {/* 底部边缘拖拽调高（窗口化）手柄 */}
        {!collapsed && (
          <div
            contentEditable={false}
            draggable={false}
            data-resizing={isResizingHeight ? 'true' : 'false'}
            data-windowed={activeHeight != null ? 'true' : 'false'}
            onPointerDown={handleHeightResizePointerDown}
            onDoubleClick={handleHeightResizeDoubleClick}
            onDragStart={(e) => e.stopPropagation()}
            title="上下拖动调整窗口高度（双击还原/恢复上次高度）"
            className={`box-height-resize-handle absolute left-2 right-2 bottom-0 h-1.5 cursor-row-resize flex items-center justify-center rounded-b transition-colors z-10 ${isResizingHeight
              ? 'bg-primary/20'
              : 'hover:bg-primary/10'
              }`}
          >
            <div
              className={`box-height-resize-bar h-px w-8 rounded-full transition-colors ${isResizingHeight ? 'bg-primary' : 'bg-border'
                }`}
            />
          </div>
        )}
      </div>
    </NodeViewWrapper>
  )
}

export const BoxNodeView = React.memo(
  BoxNodeViewImpl,
  (prev, next) =>
    prev.node === next.node &&
    prev.selected === next.selected &&
    prev.editor === next.editor
)
