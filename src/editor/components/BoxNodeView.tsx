import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { NodeViewContent, NodeViewWrapper, type NodeViewProps } from '@tiptap/react'
import { TextSelection } from '@tiptap/pm/state'
import { ChevronDown, ChevronRight, Plus } from 'lucide-react'
import { TagBadge } from '../../components/tags/TagBadge'
import type { Tag } from '../../types/domain'
import { formatBoxTimestampDisplay, type TimestampSource } from '../../utils/box-timestamp'
import { getBoxSummaryText, snapBoxWidth } from '../extensions/BoxBlock'
import { BoxActionMenu } from './BoxActionMenu'
import { useBoxEditorContext } from './BoxEditorContext'
import { getBoxTagBindings } from '../../utils/tag-instance'
import {
  formatSpatialSourceLabel,
  resolveEffectiveTags,
  type EffectiveTagInstance,
} from '../../services/tag-inheritance'

export const BoxNodeView: React.FC<NodeViewProps> = ({
  editor,
  node,
  getPos,
  selected,
  updateAttributes,
  deleteNode,
}) => {
  const ctx = useBoxEditorContext()
  const wrapperRef = useRef<HTMLDivElement>(null)
  const cleanupResizeRef = useRef<(() => void) | null>(null)
  const [previewWidth, setPreviewWidth] = useState<number | null>(null)
  const [isResizing, setIsResizing] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)

  const blockId = (node.attrs.blockId as string) || ''
  const createdAt = node.attrs.createdAt as number | undefined
  const updatedAt = node.attrs.updatedAt as number | undefined
  const customCreatedAt = node.attrs.customCreatedAt as number | null | undefined
  const customCreatedAtHasTime = node.attrs.customCreatedAtHasTime as boolean | undefined
  const timestampSource = node.attrs.timestampSource as TimestampSource | undefined
  const timestampDisplay = formatBoxTimestampDisplay({
    createdAt,
    updatedAt,
    customCreatedAt,
    customCreatedAtHasTime,
    timestampSource,
  })
  const tagBindings = getBoxTagBindings(node.attrs)

  const attrWidth =
    typeof node.attrs.width === 'number'
      ? node.attrs.width
      : Number(node.attrs.width) || 100
  const activeWidth = previewWidth ?? attrWidth
  const collapsed = Boolean(node.attrs.collapsed)
  const summaryText = collapsed ? getBoxSummaryText(node) : ''

  const hasMetaBar = ctx.showTags || ctx.showTimestamps || ctx.showUid
  const blockValues = ctx.blockValuesMap[blockId] || []

  const effectiveTags: EffectiveTagInstance[] = useMemo(() => {
    if (!ctx.showTags) return []
    const pos = getPos()
    let ancestorEffective = ctx.docInheritedTags || []

    if (typeof pos === 'number') {
      const $pos = editor.state.doc.resolve(pos)
      for (let d = 1; d <= $pos.depth; d++) {
        const ancestor = $pos.node(d)
        if (ancestor.type.name === 'boxBlock') {
          const ancestorBlockId = (ancestor.attrs.blockId as string) || ''
          const ancestorBindings = getBoxTagBindings(ancestor.attrs)
          const ancestorBlockValues = ancestorBlockId ? ctx.blockValuesMap[ancestorBlockId] || [] : []
          ancestorEffective = resolveEffectiveTags(
            ancestorEffective,
            ancestorBindings,
            ancestorBlockValues,
            { entityType: 'block', entityId: ancestorBlockId || `depth_${d}` },
            ctx.tagProperties
          )
        }
      }
    }

    return resolveEffectiveTags(
      ancestorEffective,
      tagBindings,
      blockValues,
      { entityType: 'block', entityId: blockId },
      ctx.tagProperties
    )
  }, [
    ctx.showTags,
    ctx.docInheritedTags,
    ctx.blockValuesMap,
    ctx.tagProperties,
    editor.state.doc,
    getPos,
    tagBindings,
    blockValues,
    blockId,
  ])

  const ownOrMergedTags = effectiveTags.filter(
    (item) => item.origin === 'own' || item.origin === 'merged'
  )
  const inheritedOnlyTags = ctx.showInheritedTags
    ? effectiveTags.filter((item) => item.origin === 'inherited')
    : []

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
    let topLevelBoxCount = 0
    let isCurrentTopLevel = false
    let scanPos = 0
    for (let i = 0; i < editor.state.doc.childCount; i++) {
      const child = editor.state.doc.child(i)
      if (child.type.name === 'boxBlock') {
        topLevelBoxCount += 1
        if (typeof pos === 'number' && scanPos === pos) {
          isCurrentTopLevel = true
        }
      }
      scanPos += child.nodeSize
    }

    if (isCurrentTopLevel && topLevelBoxCount <= 1 && typeof pos === 'number') {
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
            tr.replaceWith(pos, pos + node.nodeSize, emptyBox)
            tr.setSelection(TextSelection.near(tr.doc.resolve(pos + 2)))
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
      data-block-id={blockId}
      data-width={String(activeWidth)}
      data-collapsed={collapsed ? 'true' : 'false'}
      data-menu-open={menuOpen ? 'true' : 'false'}
      className="box-block-shell relative flex items-stretch p-0.5 min-w-0 w-full box-border"
    >
      {/* 左侧控制区：与方框同属 .box-block-shell，无断层连接，鼠标在模块和手柄间移动不会消失 */}
      <div
        contentEditable={false}
        style={{ userSelect: 'none' }}
        className="box-left-controls flex items-stretch shrink-0 pr-0.5 select-none"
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
          onOpenTagPicker={blockId ? (anchor) => ctx.onOpenTagPicker(blockId, anchor) : undefined}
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

        {/* 元数据与标签栏（仅在开启对应开关时显示，严格 contentEditable=false） */}
        {hasMetaBar && (
          <div
            contentEditable={false}
            style={{ userSelect: 'none' }}
            className="select-none flex flex-wrap items-center gap-x-2.5 gap-y-1 pl-6 pr-2.5 pt-1.5 pb-1 border-b border-border/40 text-[11px] text-muted-foreground/80"
          >
            {(ctx.showTimestamps || ctx.showUid) && (
              <span className="font-mono tracking-tight truncate">
                {ctx.showTimestamps && (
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
                {ownOrMergedTags.map((item) => {
                  const tagDef: Tag = ctx.tagDefinitions[item.tagId] || {
                    id: item.tagId,
                    name: item.tagId,
                    color: '#8b5cf6',
                    created_at: 0,
                    updated_at: 0,
                    deleted_at: null,
                  }
                  return (
                    <TagBadge
                      key={`${item.tagId}::${item.instanceId}`}
                      tag={tagDef}
                      presetId={item.presetId}
                      properties={ctx.tagProperties[item.tagId] || []}
                      values={item.values}
                      propertySources={item.propertySources}
                      presets={ctx.presets}
                      allTags={ctx.allTags}
                      onNavigateToTag={ctx.onNavigateToTag}
                      onUpdateValue={(propId, rawVal, numMin, numMax) =>
                        ctx.onUpdatePropertyValue(
                          blockId,
                          item.tagId,
                          propId,
                          rawVal,
                          numMin,
                          numMax,
                          item.instanceId
                        )
                      }
                      onRemove={() => ctx.onRemoveTag(blockId, item.tagId, item.instanceId)}
                    />
                  )
                })}

                {inheritedOnlyTags.map((item) => {
                  const tagDef: Tag = ctx.tagDefinitions[item.tagId] || {
                    id: item.tagId,
                    name: item.tagId,
                    color: '#8b5cf6',
                    created_at: 0,
                    updated_at: 0,
                    deleted_at: null,
                  }
                  return (
                    <TagBadge
                      key={`inherited-${item.source.entityType}-${item.source.entityId}-${item.tagId}::${item.instanceId}`}
                      tag={tagDef}
                      presetId={item.presetId}
                      properties={ctx.tagProperties[item.tagId] || []}
                      values={item.values}
                      presets={ctx.presets}
                      allTags={ctx.allTags}
                      inherited
                      inheritedSourceLabel={formatSpatialSourceLabel(item.inheritedFrom ?? item.source)}
                      onOverride={
                        item.instanceId !== '' && ctx.onOverrideInheritedTag && blockId
                          ? () => ctx.onOverrideInheritedTag!(blockId, item)
                          : undefined
                      }
                    />
                  )
                })}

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
          data-resizing={isResizing ? 'true' : 'false'}
          onPointerDown={handleResizePointerDown}
          onDoubleClick={(e) => {
            e.stopPropagation()
            updateAttributes({ width: 100 })
          }}
          onDragStart={(e) => e.stopPropagation()}
          title="左右拖动调整宽度（按住 Alt 取消吸附，双击恢复 100%）"
          className={`box-resize-handle absolute top-1 bottom-1 right-0 w-2 cursor-col-resize flex items-center justify-center rounded-r transition-colors z-10 ${isResizing
            ? 'bg-primary/25'
            : 'hover:bg-primary/15'
            }`}
        >
          <div
            className={`box-resize-bar w-0.5 h-6 rounded-full ${isResizing ? 'bg-primary' : 'bg-border'
              }`}
          />
        </div>
      </div>
    </NodeViewWrapper>
  )
}
