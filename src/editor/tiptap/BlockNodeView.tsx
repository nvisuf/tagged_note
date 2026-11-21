import React from 'react'
import { NodeViewWrapper, NodeViewContent, type NodeViewProps } from '@tiptap/react'
import { TagBadge } from '../../components/tags/TagBadge'
import { useTiptapEditorContext } from './TiptapContext'
import { getBlockTypeLabel } from './commands'
import type { Tag } from '../../types/domain'
import { Plus, ChevronRight, ChevronDown } from 'lucide-react'

export function formatFullTimestamp(ts: number | undefined | null): string {
  if (!ts) return '----/--/-- --:--:--'
  const d = new Date(ts)
  const yyyy = d.getFullYear()
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  const ss = String(d.getSeconds()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss}`
}

export const BlockNodeView: React.FC<NodeViewProps> = ({ node, updateAttributes }) => {
  const ctx = useTiptapEditorContext()
  const blockId = (node.attrs.blockId as string) || ''
  const createdAt = node.attrs.createdAt as number | undefined
  const updatedAt = node.attrs.updatedAt as number | undefined
  const tags: string[] = Array.isArray(node.attrs.tags) ? node.attrs.tags : []
  const collapsed = Boolean(node.attrs.collapsed)
  const hasChildren = node.childCount > 1

  const hasDebugHeader = ctx.showTimestamps || ctx.showUid || ctx.showTags || ctx.showType
  const blockValues = ctx.blockValuesMap[blockId] || []
  const typeLabel = getBlockTypeLabel(node)

  return (
    <NodeViewWrapper
      data-testid={blockId ? `block-${blockId}` : undefined}
      data-type="block-container"
      data-block-id={blockId}
      data-collapsed={collapsed ? 'true' : 'false'}
      className={`group/block relative transition-colors ${hasDebugHeader
          ? 'my-1.5 py-1.5 px-2 rounded-md border border-border/30 bg-card/20'
          : 'my-0.5'
        }`}
    >
      {/* 调试/扩展信息栏：严格 contentEditable={false} + select-none，绝不进入正文选区或退格合并 */}
      {hasDebugHeader && (
        <div
          contentEditable={false}
          style={{ userSelect: 'none' }}
          className="select-none flex flex-wrap items-center gap-x-3 gap-y-1 mb-1 text-[11px] text-muted-foreground/75"
        >
          {(ctx.showTimestamps || ctx.showUid || ctx.showType) && (
            <span className="font-mono tracking-tight truncate">
              {ctx.showType && (
                <span className="inline-block px-1.5 py-0.2 mr-2 rounded bg-muted text-foreground/80 text-[10px]">
                  {typeLabel}
                </span>
              )}
              {ctx.showTimestamps && (
                <>
                  创建: {formatFullTimestamp(createdAt)} | 编辑: {formatFullTimestamp(updatedAt)}
                </>
              )}
              {ctx.showTimestamps && ctx.showUid && ' | '}
              {ctx.showUid && <>UID: {blockId || '未分配'}</>}
            </span>
          )}

          {ctx.showTags && (
            <div className="flex flex-wrap items-center gap-1">
              {tags.map((tagId) => {
                const tagDef: Tag = ctx.tagDefinitions[tagId] || {
                  id: tagId,
                  name: tagId,
                  color: '#8b5cf6',
                  created_at: 0,
                  updated_at: 0,
                  deleted_at: null,
                }
                return (
                  <TagBadge
                    key={tagId}
                    tag={tagDef}
                    properties={ctx.tagProperties[tagId] || []}
                    values={blockValues.filter((v) => v.tag_id === tagId)}
                    presets={ctx.presets}
                    allTags={ctx.allTags}
                    onNavigateToTag={ctx.onNavigateToTag}
                    onUpdateValue={(propId, rawVal, numMin, numMax) =>
                      ctx.onUpdatePropertyValue(blockId, tagId, propId, rawVal, numMin, numMax)
                    }
                    onRemove={() => ctx.onRemoveTag(blockId, tagId)}
                  />
                )
              })}

              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                }}
                onClick={(e) => {
                  e.stopPropagation()
                  if (blockId) ctx.onOpenTagPicker(blockId)
                }}
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[11px] text-muted-foreground hover:text-foreground hover:bg-accent/60 transition-colors"
                title="添加标签"
              >
                <Plus className="w-3 h-3" />
                <span>打标</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* 主体行：若存在子块，左侧显示折叠三角开关 */}
      <div className="relative flex items-start">
        {hasChildren && (
          <button
            type="button"
            contentEditable={false}
            style={{ userSelect: 'none' }}
            onMouseDown={(e) => {
              e.preventDefault()
              e.stopPropagation()
            }}
            onClick={(e) => {
              e.stopPropagation()
              updateAttributes({ collapsed: !collapsed })
            }}
            className="select-none shrink-0 mt-1 mr-1 -ml-4 w-4 h-4 flex items-center justify-center rounded hover:bg-accent text-muted-foreground hover:text-foreground transition-colors"
            title={collapsed ? `展开子块 (${node.childCount - 1})` : '折叠子块'}
          >
            {collapsed ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        )}

        <NodeViewContent className="flex-1 min-w-0 outline-none focus:outline-none space-y-0.5" />
      </div>

      {hasChildren && collapsed && (
        <div
          contentEditable={false}
          style={{ userSelect: 'none' }}
          onClick={() => updateAttributes({ collapsed: false })}
          className="select-none ml-4 mt-0.5 text-[11px] text-muted-foreground/70 hover:text-foreground cursor-pointer inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-muted/40"
        >
          已折叠 {node.childCount - 1} 个子块，点击展开
        </div>
      )}
    </NodeViewWrapper>
  )
}
