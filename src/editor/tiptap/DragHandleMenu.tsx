import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react'
import type { Editor } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import DragHandle from '@tiptap/extension-drag-handle-react'
import { GripVertical, Plus, Split, ListTree, Trash2, ArrowUpLeft } from 'lucide-react'
import { TagBadge } from '../../components/tags/TagBadge'
import { useTiptapEditorContext } from './TiptapContext'
import { formatFullTimestamp } from './BlockNodeView'
import {
  findNearestBlockContainer,
  getBlockTypeLabel,
  splitBlockContainerAtSelection,
  splitListItemsIntoBlocks,
  outdentBlockContainer,
} from './commands'
import type { Tag } from '../../types/domain'

export interface HoveredBlockInfo {
  blockId: string
  typeLabel: string
  pos: number
  depth: number
  createdAt?: number
  updatedAt?: number
  tags: string[]
  hasMultiList: boolean
}

export interface BlockDragHandleProps {
  editor: Editor
}

export const BlockDragHandle: React.FC<BlockDragHandleProps> = ({ editor }) => {
  const ctx = useTiptapEditorContext()
  const [hoveredBlock, setHoveredBlock] = useState<HoveredBlockInfo | null>(null)
  const [isOpen, setIsOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!isOpen) return
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setIsOpen(false)
      }
    }
    document.addEventListener('mousedown', onDocClick)
    return () => document.removeEventListener('mousedown', onDocClick)
  }, [isOpen])

  const inspectContainer = useCallback((container: ProseMirrorNode, pos: number, depth: number): HoveredBlockInfo => {
    let hasMultiList = false
    const body = container.firstChild
    if (body && body.type.name === 'blockBody') {
      body.forEach((child) => {
        if ((child.type.name === 'bulletList' || child.type.name === 'orderedList') && child.childCount > 1) {
          hasMultiList = true
        }
      })
    }

    return {
      blockId: (container.attrs.blockId as string) || '',
      typeLabel: getBlockTypeLabel(container),
      pos,
      depth,
      createdAt: container.attrs.createdAt as number | undefined,
      updatedAt: container.attrs.updatedAt as number | undefined,
      tags: Array.isArray(container.attrs.tags) ? container.attrs.tags : [],
      hasMultiList,
    }
  }, [])

  const handleNodeHover = useCallback(
    ({ node, pos }: { node: ProseMirrorNode | null; pos: number }) => {
      if (!editor || !node || pos < 0) return
      try {
        const resolved = editor.state.doc.resolve(Math.min(pos + 1, editor.state.doc.content.size))
        const nearest = findNearestBlockContainer(resolved)
        if (!nearest) return
        setHoveredBlock(inspectContainer(nearest.node, nearest.pos, nearest.depth))
      } catch {
        // ignore invalid pos during rapid edits
      }
    },
    [editor, inspectContainer]
  )

  const liveHoveredBlock = useMemo(() => {
    if (!hoveredBlock || !editor) return hoveredBlock
    let found: HoveredBlockInfo | null = null
    editor.state.doc.descendants((node, pos) => {
      if (found) return false
      if (node.type.name === 'blockContainer' && node.attrs.blockId === hoveredBlock.blockId) {
        const resolved = editor.state.doc.resolve(Math.min(pos + 1, editor.state.doc.content.size))
        found = inspectContainer(node, pos, resolved.depth)
        return false
      }
      return true
    })
    return found || hoveredBlock
  }, [hoveredBlock, editor, editor.state.doc, inspectContainer])

  return (
    <DragHandle editor={editor} onNodeChange={handleNodeHover}>
      <div ref={menuRef} className="relative flex items-center">
        <button
          type="button"
          onClick={() => setIsOpen((v) => !v)}
          className="flex items-center justify-center w-6 h-6 rounded hover:bg-accent text-muted-foreground hover:text-foreground cursor-grab active:cursor-grabbing transition-colors"
          title="拖拽排序 / 点击查看 Block 信息与打标"
        >
          <GripVertical className="w-4 h-4" />
        </button>

        {isOpen && liveHoveredBlock && (
          <div
            contentEditable={false}
            style={{ userSelect: 'none' }}
            className="select-none absolute left-7 top-0 z-50 w-72 bg-popover text-popover-foreground border border-border rounded-xl shadow-xl p-3 space-y-2.5 text-xs"
          >
            {/* Type, UID & Timestamps */}
            <div className="space-y-1 border-b border-border/60 pb-2 font-mono text-[11px] text-muted-foreground">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-foreground/90 font-semibold">
                  UID: {liveHoveredBlock.blockId || '未分配'}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-muted text-foreground/80 text-[10px] shrink-0">
                  {liveHoveredBlock.typeLabel}
                </span>
              </div>
              <div>创建: {formatFullTimestamp(liveHoveredBlock.createdAt)}</div>
              <div>编辑: {formatFullTimestamp(liveHoveredBlock.updatedAt)}</div>
            </div>

            {/* Block Tags + Property Editor Popover */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-muted-foreground">块标签</span>
                <button
                  type="button"
                  onClick={() => {
                    if (liveHoveredBlock.blockId) {
                      ctx.onOpenTagPicker(liveHoveredBlock.blockId)
                      setIsOpen(false)
                    }
                  }}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-400 hover:bg-violet-500/25 transition-colors"
                >
                  <Plus className="w-3 h-3" />
                  <span>打标</span>
                </button>
              </div>

              {liveHoveredBlock.tags.length > 0 ? (
                <div className="flex flex-wrap gap-1">
                  {liveHoveredBlock.tags.map((tagId) => {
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
                        values={(ctx.blockValuesMap[liveHoveredBlock.blockId] || []).filter(
                          (v) => v.tag_id === tagId
                        )}
                        presets={ctx.presets}
                        allTags={ctx.allTags}
                        onNavigateToTag={ctx.onNavigateToTag}
                        onUpdateValue={(propId, rawVal, numMin, numMax) =>
                          ctx.onUpdatePropertyValue(
                            liveHoveredBlock.blockId,
                            tagId,
                            propId,
                            rawVal,
                            numMin,
                            numMax
                          )
                        }
                        onRemove={() => ctx.onRemoveTag(liveHoveredBlock.blockId, tagId)}
                      />
                    )
                  })}
                </div>
              ) : (
                <div className="text-[11px] text-muted-foreground/60 italic">暂无标签</div>
              )}
            </div>

            {/* Block Actions */}
            <div className="border-t border-border/60 pt-2 flex flex-col gap-1">
              <button
                type="button"
                onClick={() => {
                  splitBlockContainerAtSelection(editor)
                  setIsOpen(false)
                }}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded hover:bg-accent text-left"
              >
                <Split className="w-3.5 h-3.5 text-violet-400" />
                <span>在光标处拆出新 Block (Ctrl+Enter)</span>
              </button>

              {liveHoveredBlock.depth > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    editor.commands.setTextSelection(liveHoveredBlock.pos + 3)
                    outdentBlockContainer(editor)
                    setIsOpen(false)
                  }}
                  className="w-full flex items-center gap-2 px-2 py-1.5 rounded hover:bg-accent text-left"
                >
                  <ArrowUpLeft className="w-3.5 h-3.5 text-emerald-400" />
                  <span>移出父块 (Shift+Tab)</span>
                </button>
              )}

              {liveHoveredBlock.hasMultiList && (
                <button
                  type="button"
                  onClick={() => {
                    splitListItemsIntoBlocks(editor, liveHoveredBlock.pos)
                    setIsOpen(false)
                  }}
                  className="w-full flex items-center gap-2 px-2 py-1.5 rounded hover:bg-accent text-left"
                >
                  <ListTree className="w-3.5 h-3.5 text-blue-400" />
                  <span>将列表按每行拆分为独立 Block</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  const targetNode = editor.state.doc.nodeAt(liveHoveredBlock.pos)
                  if (targetNode) {
                    const tr = editor.state.tr.delete(
                      liveHoveredBlock.pos,
                      liveHoveredBlock.pos + targetNode.nodeSize
                    )
                    editor.view.dispatch(tr)
                  }
                  setIsOpen(false)
                }}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded hover:bg-destructive/15 text-destructive text-left"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>删除此 Block</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </DragHandle>
  )
}
