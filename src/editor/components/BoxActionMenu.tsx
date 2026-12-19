import React, { useMemo, useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { TextSelection } from '@tiptap/pm/state'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { CalendarClock, ChevronDown, ChevronRight, Copy, Image as ImageIcon, Scissors, Sigma, Tag as TagIcon, Trash2 } from 'lucide-react'
import { unwrapNearestBlockquote } from '../extensions/BoxBlock'
import { copyNodeToClipboard, cutNodeAtPosToClipboard } from '../box-clipboard'
import {
  buildCrossEditorDragPayload,
  clearActiveCrossEditorDrag,
  CROSS_EDITOR_DRAG_MIME,
  setActiveCrossEditorDrag,
} from '../editor-registry'
import { useBoxEditorContext } from './BoxEditorContext'
import { uploadImageFile } from '../../services/asset-storage'
import { TagBadge } from '../../components/tags/TagBadge'
import type { Tag } from '../../types/domain'
import { formatBoxTimestampDisplay, type TimestampSource } from '../../utils/box-timestamp'
import { getBoxTagBindings } from '../../utils/tag-instance'
import {
  formatSpatialSourceLabel,
  resolveEffectiveTags,
  type EffectiveTagInstance,
} from '../../services/tag-inheritance'

export interface BoxActionMenuProps {
  editor: Editor
  node: ProseMirrorNode
  getPos: () => number | undefined
  width: number
  collapsed: boolean
  onUpdateWidth?: (width: number) => void
  onToggleCollapse: () => void
  onDelete: () => void
  onOpenChange: (open: boolean) => void
  onOpenTagPicker?: (anchor: { x: number; y: number }) => void
}

export function BoxActionMenu({
  editor,
  node,
  getPos,
  width,
  collapsed,
  onToggleCollapse,
  onDelete,
  onOpenChange,
  onOpenTagPicker,
}: BoxActionMenuProps) {
  const ctx = useBoxEditorContext()
  const [open, setOpen] = useState(false)
  const handleRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const didDragRef = useRef(false)

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen)
    onOpenChange(nextOpen)
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.stopPropagation()
    // 不调用 e.preventDefault()，否则浏览器会阻止 HTML5 dragstart
    didDragRef.current = false
  }

  const handleDragStart = (e: React.DragEvent<HTMLDivElement>) => {
    didDragRef.current = true
    if (open) {
      handleOpenChange(false)
    }
    const pos = getPos()
    if (ctx.editorId && ctx.documentId && typeof pos === 'number' && pos >= 0) {
      const payload = buildCrossEditorDragPayload({
        sourceEditorId: ctx.editorId,
        sourceDocumentId: ctx.documentId,
        sourcePos: pos,
        node,
        blockValuesMap: ctx.blockValuesMap,
      })
      setActiveCrossEditorDrag(payload)
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'copyMove'
        try {
          e.dataTransfer.setData(CROSS_EDITOR_DRAG_MIME, JSON.stringify(payload))
        } catch {
          // Ignore dataTransfer errors in headless environments
        }
      }
    }
  }

  const handleDragEnd = () => {
    didDragRef.current = false
    clearActiveCrossEditorDrag()
  }

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation()
    if (didDragRef.current) {
      didDragRef.current = false
      return
    }
    handleOpenChange(!open)
  }

  const runAtBoxFirstBlock = (fn: () => void, options?: { keepBlockquote?: boolean }) => {
    const pos = getPos()
    if (typeof pos !== 'number' || pos < 0 || pos >= editor.state.doc.content.size) return
    const firstTextPos = TextSelection.near(
      editor.state.doc.resolve(Math.min(pos + 1, editor.state.doc.content.size)),
      1
    ).from
    editor.chain().focus().setTextSelection(firstTextPos).run()

    let maxDepth = 10
    while (
      maxDepth-- > 0 &&
      (editor.commands.liftListItem('listItem') || editor.commands.liftListItem('taskItem'))
    ) {
      // 脱离嵌套列表
    }

    if (!options?.keepBlockquote && editor.isActive('blockquote')) {
      unwrapNearestBlockquote(editor)
    }

    fn()
  }

  const insertNodeAtBoxEnd = (content: { type: string; attrs: Record<string, unknown> }) => {
    const pos = getPos()
    if (typeof pos !== 'number' || pos < 0) return
    const insertPos = pos + node.nodeSize - 1
    editor.chain().focus().insertContentAt(insertPos, content).run()
  }

  const handleInsertImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const { src, mediaId } = await uploadImageFile(file, file.name)
    if (src) {
      insertNodeAtBoxEnd({ type: 'image', attrs: { src, alt: file.name, mediaId } })
    }
  }

  const handleInsertBlockMath = () => {
    const latex = window.prompt('输入块级 LaTeX 公式', '\\sum_{i=1}^{n} x_i = X')
    if (!latex || !latex.trim()) return
    insertNodeAtBoxEnd({ type: 'blockMath', attrs: { latex: latex.trim() } })
  }

  const hasBlockMath = Boolean(editor.schema.nodes.blockMath)

  const blockId = (node.attrs.blockId as string) || ''
  const timestampDisplay = formatBoxTimestampDisplay({
    createdAt: node.attrs.createdAt as number | undefined,
    updatedAt: node.attrs.updatedAt as number | undefined,
    customCreatedAt: node.attrs.customCreatedAt as number | null | undefined,
    customCreatedAtHasTime: node.attrs.customCreatedAtHasTime as boolean | undefined,
    timestampSource: node.attrs.timestampSource as TimestampSource | undefined,
  })

  const effectiveTags: EffectiveTagInstance[] = useMemo(() => {
    if (!open) return []
    const tagBindings = getBoxTagBindings(node.attrs)
    const blockValues = blockId ? ctx.blockValuesMap[blockId] || [] : []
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
    open,
    node.attrs,
    blockId,
    ctx.blockValuesMap,
    ctx.docInheritedTags,
    ctx.tagProperties,
    editor.state.doc,
    getPos,
  ])

  const ownOrMergedTags = effectiveTags.filter(
    (item) => item.origin === 'own' || item.origin === 'merged'
  )
  const inheritedOnlyTags = effectiveTags.filter((item) => item.origin === 'inherited')

  return (
    <div ref={handleRef} className="relative flex items-stretch self-stretch" contentEditable={false}>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleInsertImageFile}
      />
      <div
        data-drag-handle=""
        draggable={true}
        className="box-drag-handle"
        title="拖动排序，点击打开菜单"
        onPointerDown={handlePointerDown}
        onClick={handleClick}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      />
      <DropdownMenu modal={false} open={open} onOpenChange={handleOpenChange}>
        <DropdownMenuTrigger asChild>
          <span className="pointer-events-none absolute inset-0" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          side="right"
          contentEditable={false}
          className="w-60"
          onPointerDownOutside={(e) => {
            if (handleRef.current?.contains(e.target as Node)) {
              e.preventDefault()
            }
          }}
          onInteractOutside={(e) => {
            if (handleRef.current?.contains(e.target as Node)) {
              e.preventDefault()
            }
          }}
        >
          <DropdownMenuLabel className="flex items-center justify-between text-[11px]">
            <span>盒子宽度</span>
            <span className="font-mono text-foreground">{Math.round(width)}%</span>
          </DropdownMenuLabel>

          <div className="px-2 pb-1.5 text-[11px] text-muted-foreground">
            {ctx.onEditBoxTimestamp ? (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  const pos = getPos()
                  if (typeof pos === 'number' && pos >= 0) {
                    ctx.onEditBoxTimestamp?.(pos)
                    handleOpenChange(false)
                  }
                }}
                className="w-full text-left font-mono tracking-tight hover:text-foreground hover:underline transition-colors truncate"
                title="点击修改创建时间"
              >
                <span>{timestampDisplay.primary}</span>
                {timestampDisplay.secondary && (
                  <span className="opacity-70 ml-1.5">({timestampDisplay.secondary})</span>
                )}
              </button>
            ) : (
              <div className="font-mono tracking-tight truncate">
                <span>{timestampDisplay.primary}</span>
                {timestampDisplay.secondary && (
                  <span className="opacity-70 ml-1.5">({timestampDisplay.secondary})</span>
                )}
              </div>
            )}
          </div>

          {(ownOrMergedTags.length > 0 || inheritedOnlyTags.length > 0) && (
            <>
              <DropdownMenuSeparator />
              <div className="px-2 py-1.5 space-y-1.5">
                {ownOrMergedTags.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[10px] font-medium text-muted-foreground">标签</div>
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
                    </div>
                  </div>
                )}

                {inheritedOnlyTags.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[10px] font-medium text-muted-foreground">继承标签</div>
                    <div className="flex flex-wrap items-center gap-1">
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
                            key={`menu-inherited-${item.source.entityType}-${item.source.entityId}-${item.tagId}::${item.instanceId}`}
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
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          <DropdownMenuSeparator />

          {onOpenTagPicker && (
            <DropdownMenuItem
              onSelect={() => {
                const rect = handleRef.current?.getBoundingClientRect()
                onOpenTagPicker(
                  rect ? { x: rect.right + 6, y: rect.top } : { x: 120, y: 120 }
                )
              }}
            >
              <TagIcon className="w-3.5 h-3.5 mr-2 text-blue-500" />
              <span>添加标签 (Tag)</span>
            </DropdownMenuItem>
          )}

          <DropdownMenuItem
            onSelect={() => {
              fileInputRef.current?.click()
            }}
          >
            <ImageIcon className="w-3.5 h-3.5 mr-2 text-sky-500" />
            <span>插入图片</span>
          </DropdownMenuItem>

          {hasBlockMath && (
            <DropdownMenuItem
              onSelect={() => {
                handleInsertBlockMath()
              }}
            >
              <Sigma className="w-3.5 h-3.5 mr-2 text-fuchsia-500" />
              <span>插入块公式</span>
            </DropdownMenuItem>
          )}

          <DropdownMenuSeparator />

          {ctx.onEditBoxTimestamp && (
            <DropdownMenuItem
              onSelect={() => {
                const pos = getPos()
                if (typeof pos === 'number' && pos >= 0) {
                  ctx.onEditBoxTimestamp?.(pos)
                }
              }}
            >
              <CalendarClock className="w-3.5 h-3.5 mr-2 text-violet-500" />
              <span>修改时间</span>
            </DropdownMenuItem>
          )}

          <DropdownMenuItem
            onSelect={() => {
              onToggleCollapse()
            }}
          >
            {collapsed ? (
              <ChevronDown className="w-3.5 h-3.5 mr-2" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 mr-2" />
            )}
            <span>{collapsed ? '展开盒子' : '折叠为一行摘要'}</span>
          </DropdownMenuItem>

          <DropdownMenuSub>
            <DropdownMenuSubTrigger>首块转换为</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuItem
                onSelect={() =>
                  runAtBoxFirstBlock(() => editor.chain().focus().setParagraph().run())
                }
              >
                正文 (Text)
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() =>
                  runAtBoxFirstBlock(() =>
                    editor.chain().focus().setHeading({ level: 1 }).run()
                  )
                }
              >
                标题 1 (H1)
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() =>
                  runAtBoxFirstBlock(() =>
                    editor.chain().focus().setHeading({ level: 2 }).run()
                  )
                }
              >
                标题 2 (H2)
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() =>
                  runAtBoxFirstBlock(() =>
                    editor.chain().focus().toggleBulletList().run()
                  )
                }
              >
                无序列表
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() =>
                  runAtBoxFirstBlock(() =>
                    editor.chain().focus().toggleOrderedList().run()
                  )
                }
              >
                有序列表
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() =>
                  runAtBoxFirstBlock(() =>
                    editor.chain().focus().toggleTaskList().run()
                  )
                }
              >
                待办清单 (Check list)
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() =>
                  runAtBoxFirstBlock(
                    () => editor.chain().focus().toggleBlockquote().run(),
                    { keepBlockquote: true }
                  )
                }
              >
                引用块
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() =>
                  runAtBoxFirstBlock(() =>
                    editor.chain().focus().toggleCodeBlock().run()
                  )
                }
              >
                代码块
              </DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>

          <DropdownMenuSeparator />

          <DropdownMenuItem
            onSelect={() => {
              void copyNodeToClipboard(editor, node, 'boxBlock', ctx.blockValuesMap)
            }}
          >
            <Copy className="w-3.5 h-3.5 mr-2 text-muted-foreground" />
            <span>复制盒子</span>
          </DropdownMenuItem>

          <DropdownMenuItem
            onSelect={() => {
              const pos = getPos()
              if (typeof pos === 'number' && pos >= 0) {
                void cutNodeAtPosToClipboard(editor, pos, 'boxBlock', ctx.blockValuesMap, {
                  sourceDocumentId: ctx.documentId,
                })
              }
            }}
          >
            <Scissors className="w-3.5 h-3.5 mr-2 text-muted-foreground" />
            <span>剪切盒子</span>
          </DropdownMenuItem>

          <DropdownMenuItem
            onSelect={() => {
              onDelete()
            }}
            className="text-destructive focus:text-destructive"
          >
            <Trash2 className="w-3.5 h-3.5 mr-2" />
            <span>删除盒子</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
