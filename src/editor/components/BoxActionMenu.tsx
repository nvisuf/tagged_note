import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { TextSelection } from '@tiptap/pm/state'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Box,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  Copy,
  Link2,
  Scissors,
  Tag as TagIcon,
  Trash2,
  Unlink,
  X,
} from 'lucide-react'
import { generateSyncGroupId } from '../sync-box'
import { broadcastSyncRefsInvalidated } from '../editor-registry'
import { unwrapNearestBlockquote } from '../extensions/BoxBlock'
import {
  copyMultiNodesToClipboard,
  copyNodeToClipboard,
  cutMultiNodesToClipboard,
  cutNodeAtPosToClipboard,
} from '../box-clipboard'
import {
  buildCrossEditorDragPayload,
  buildMultiCrossEditorDragPayload,
  clearActiveCrossEditorDrag,
  CROSS_EDITOR_DRAG_MIME,
  setActiveCrossEditorDrag,
  setMultiDragGhostImage,
} from '../editor-registry'
import {
  applyMultiSelectClick,
  batchRemoveSelectedNodes,
  batchSetBoxesCollapsed,
  batchSetNodesBackgroundColor,
  batchWrapSelectedInBox,
  clearMultiSelect,
  getMultiSelectState,
  getMultiSelectSummary,
  getSelectedBoxPositions,
  isPosCoveredByMultiSelect,
} from '../extensions/MultiSelect'
import { useBoxEditorContext, useBlockTagValuesVersion } from './BoxEditorContext'
import { ColorPickerPanel } from './ColorPickerPanel'
import {
  BoxInheritedTagBadges,
  BoxOwnTagBadges,
  collectBoxChainBlockIds,
  resolveBoxEffectiveTags,
} from './BoxTagList'
import {
  BlockConvertSubmenu,
  GradientPaintBucketIcon,
  InsertBlockSubmenu,
  liftOutOfLists,
  OPEN_BOX_MENU_EVENT,
  promptBlockMathLatex,
  type OpenBoxMenuDetail,
} from './menu-shared'
import { uploadImageFile } from '../../services/asset-storage'
import { useAppStore } from '../../store/useAppStore'
import { formatBoxTimestampDisplay, type TimestampSource } from '../../utils/box-timestamp'
import type { EffectiveTagInstance } from '../../services/tag-inheritance'

export interface BoxActionMenuProps {
  editor: Editor
  node: ProseMirrorNode
  getPos: () => number | undefined
  width: number
  collapsed: boolean
  onToggleCollapse: () => void
  onDelete: () => void
  onOpenChange: (open: boolean) => void
  onOpenTagPicker?: (anchor: { x: number; y: number }) => void
}

interface BoxActionMenuDropdownProps extends BoxActionMenuProps {
  handleRef: React.RefObject<HTMLDivElement | null>
  fileInputRef: React.RefObject<HTMLInputElement | null>
  handleOpenChange: (nextOpen: boolean) => void
}

const BoxActionMenuDropdown: React.FC<BoxActionMenuDropdownProps> = ({
  editor,
  node,
  getPos,
  width,
  collapsed,
  onToggleCollapse,
  onDelete,
  onOpenTagPicker,
  handleRef,
  fileInputRef,
  handleOpenChange,
}) => {
  const ctx = useBoxEditorContext()
  const pos = getPos()
  const ms = getMultiSelectState(editor.state)
  const isInMultiSelect =
    typeof pos === 'number' &&
    isPosCoveredByMultiSelect(editor.state.doc, ms, pos) &&
    (ms.selectedPositions.length > 1 || ms.excludedPositions.length > 0)
  const multiSummary = isInMultiSelect ? getMultiSelectSummary(editor.state.doc, ms) : null

  const runAtBoxFirstBlock = (fn: () => void, options?: { keepBlockquote?: boolean }) => {
    const pos = getPos()
    if (typeof pos !== 'number' || pos < 0 || pos >= editor.state.doc.content.size) return
    const firstTextPos = TextSelection.near(
      editor.state.doc.resolve(Math.min(pos + 1, editor.state.doc.content.size)),
      1
    ).from
    editor.chain().focus().setTextSelection(firstTextPos).run()

    liftOutOfLists(editor)

    if (!options?.keepBlockquote && editor.isActive('blockquote')) {
      unwrapNearestBlockquote(editor)
    }

    fn()
  }

  const insertNodeAtBoxEnd = (content: Record<string, unknown>) => {
    const pos = getPos()
    if (typeof pos !== 'number' || pos < 0) return
    const insertPos = pos + node.nodeSize - 1
    editor
      .chain()
      .focus()
      .insertContentAt(insertPos, content)
      .command(({ tr }) => {
        const nextCursor = Math.min(insertPos + 1, tr.doc.content.size)
        tr.setSelection(TextSelection.near(tr.doc.resolve(nextCursor), 1))
        return true
      })
      .run()
  }

  const handleInsertBlockMath = () => {
    const latex = promptBlockMathLatex()
    if (!latex) return
    insertNodeAtBoxEnd({ type: 'blockMath', attrs: { latex } })
  }

  const blockId = (node.attrs.blockId as string) || ''
  const timestampDisplay = formatBoxTimestampDisplay({
    createdAt: node.attrs.createdAt as number | undefined,
    updatedAt: node.attrs.updatedAt as number | undefined,
    customCreatedAt: node.attrs.customCreatedAt as number | null | undefined,
    customCreatedAtHasTime: node.attrs.customCreatedAtHasTime as boolean | undefined,
    timestampSource: node.attrs.timestampSource as TimestampSource | undefined,
  })

  const timestampLabel = (
    <>
      <span>{timestampDisplay.primary}</span>
      {timestampDisplay.secondary && (
        <span className="opacity-70 ml-1.5">({timestampDisplay.secondary})</span>
      )}
    </>
  )

  const relevantBlockIds = useMemo(
    () => collectBoxChainBlockIds(editor, getPos(), blockId),
    [editor, getPos, blockId, node]
  )
  const blockValuesVersion = useBlockTagValuesVersion(
    ctx.blockValuesStore,
    relevantBlockIds,
    true
  )

  const effectiveTags: EffectiveTagInstance[] = useMemo(() => {
    void blockValuesVersion
    return resolveBoxEffectiveTags({
      editor,
      node,
      pos: getPos(),
      blockId,
      ctx,
    })
  }, [editor, node, getPos, blockId, ctx, blockValuesVersion])

  const ownOrMergedTags = effectiveTags.filter(
    (item) => item.origin === 'own' || item.origin === 'merged'
  )
  const inheritedOnlyTags = effectiveTags.filter((item) => item.origin === 'inherited')

  return (
    <DropdownMenu modal={false} open={true} onOpenChange={handleOpenChange}>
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
          <span>{isInMultiSelect ? `批量操作 · 已选 ${multiSummary!.count} 项` : '盒子宽度'}</span>
          {!isInMultiSelect && (
            <span className="font-mono text-foreground">{Math.round(width)}%</span>
          )}
        </DropdownMenuLabel>

        {isInMultiSelect ? (
          <>
            {multiSummary!.excludedCount > 0 && (
              <div className="px-2 pb-1 text-[11px] text-muted-foreground">
                已排除 {multiSummary!.excludedCount} 个子盒
              </div>
            )}

            <DropdownMenuSeparator />

            {ctx.onOpenBatchTagPicker && (
              <DropdownMenuItem
                data-testid="box-menu-batch-tag"
                onSelect={() => {
                  const rect = handleRef.current?.getBoundingClientRect()
                  const anchor = rect ? { x: rect.right + 6, y: rect.top } : { x: 120, y: 120 }
                  const target = {
                    blockIds: multiSummary!.selectedBoxIds,
                    positions: getSelectedBoxPositions(editor.state.doc, ms),
                  }
                  window.setTimeout(() => {
                    ctx.onOpenBatchTagPicker?.(target, anchor)
                  }, 0)
                }}
              >
                <TagIcon className="w-3.5 h-3.5 mr-2 text-blue-500" />
                <span>批量添加标签 (Tag)</span>
              </DropdownMenuItem>
            )}

            <DropdownMenuItem
              data-testid="box-menu-batch-wrap"
              onSelect={() => {
                batchWrapSelectedInBox(editor, ms.selectedPositions, ms.excludedPositions)
              }}
            >
              <Box className="w-3.5 h-3.5 mr-2 text-violet-500" />
              <span>装盒（打包进新父盒）</span>
            </DropdownMenuItem>

            <DropdownMenuItem
              onSelect={() => {
                batchSetBoxesCollapsed(editor, ms.selectedPositions, true)
              }}
            >
              <ChevronRight className="w-3.5 h-3.5 mr-2" />
              <span>批量折叠</span>
            </DropdownMenuItem>

            <DropdownMenuItem
              onSelect={() => {
                batchSetBoxesCollapsed(editor, ms.selectedPositions, false)
              }}
            >
              <ChevronDown className="w-3.5 h-3.5 mr-2" />
              <span>批量展开</span>
            </DropdownMenuItem>

            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <GradientPaintBucketIcon className="w-3.5 h-3.5 mr-2 shrink-0" />
                <span>批量盒子背景色</span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="p-2.5 w-auto">
                <ColorPickerPanel
                  title="批量盒子背景"
                  presetVariant="surface"
                  value={null}
                  onChange={(color) => {
                    batchSetNodesBackgroundColor(
                      editor,
                      getSelectedBoxPositions(editor.state.doc, ms),
                      color,
                      'boxBlock'
                    )
                  }}
                  onCommit={(_c, meta) => {
                    if (meta?.source === 'swatch' || meta?.source === 'clear') {
                      handleOpenChange(false)
                    }
                  }}
                />
              </DropdownMenuSubContent>
            </DropdownMenuSub>

            <DropdownMenuSeparator />

            <DropdownMenuItem
              onSelect={() => {
                void copyMultiNodesToClipboard(
                  editor,
                  ms.selectedPositions,
                  ms.excludedPositions,
                  ctx.blockValuesStore.getMap()
                )
              }}
            >
              <Copy className="w-3.5 h-3.5 mr-2 text-muted-foreground" />
              <span>复制选中项 ({multiSummary!.count})</span>
              <DropdownMenuShortcut>Ctrl+C</DropdownMenuShortcut>
            </DropdownMenuItem>

            <DropdownMenuItem
              onSelect={() => {
                void cutMultiNodesToClipboard(
                  editor,
                  ms.selectedPositions,
                  ms.excludedPositions,
                  ctx.blockValuesStore.getMap(),
                  { sourceDocumentId: ctx.documentId }
                )
              }}
            >
              <Scissors className="w-3.5 h-3.5 mr-2 text-muted-foreground" />
              <span>剪切选中项 ({multiSummary!.count})</span>
              <DropdownMenuShortcut>Ctrl+X</DropdownMenuShortcut>
            </DropdownMenuItem>

            <DropdownMenuItem
              onSelect={() => {
                batchRemoveSelectedNodes(editor, ms.selectedPositions, ms.excludedPositions)
              }}
              className="text-destructive focus:text-destructive"
            >
              <Trash2 className="w-3.5 h-3.5 mr-2" />
              <span>删除选中项 ({multiSummary!.count})</span>
              <DropdownMenuShortcut>Del</DropdownMenuShortcut>
            </DropdownMenuItem>

            <DropdownMenuSeparator />

            <DropdownMenuItem
              onSelect={() => {
                clearMultiSelect(editor)
              }}
            >
              <X className="w-3.5 h-3.5 mr-2 text-muted-foreground" />
              <span>清除多选</span>
              <DropdownMenuShortcut>Esc</DropdownMenuShortcut>
            </DropdownMenuItem>
          </>
        ) : (
          <>
            <div className="px-2 pb-1.5 text-[11px] text-muted-foreground">
              {ctx.onEditBoxTimestamp ? (
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    const p = getPos()
                    if (typeof p === 'number' && p >= 0) {
                      ctx.onEditBoxTimestamp?.(p)
                      handleOpenChange(false)
                    }
                  }}
                  className="w-full text-left font-mono tracking-tight hover:text-foreground hover:underline transition-colors truncate"
                  title="点击修改创建时间"
                >
                  {timestampLabel}
                </button>
              ) : (
                <div className="font-mono tracking-tight truncate">{timestampLabel}</div>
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
                        <BoxOwnTagBadges items={ownOrMergedTags} blockId={blockId} ctx={ctx} />
                      </div>
                    </div>
                  )}

                  {inheritedOnlyTags.length > 0 && (
                    <div className="space-y-1">
                      <div className="text-[10px] font-medium text-muted-foreground">继承标签</div>
                      <div className="flex flex-wrap items-center gap-1">
                        <BoxInheritedTagBadges
                          items={inheritedOnlyTags}
                          blockId={blockId}
                          ctx={ctx}
                          keyPrefix="menu-inherited"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}

            <DropdownMenuSeparator />

            <BlockConvertSubmenu
              label="首块转换为"
              editor={editor}
              onRun={runAtBoxFirstBlock}
            />

            <InsertBlockSubmenu
              editor={editor}
              onInsertNode={insertNodeAtBoxEnd}
              onInsertImage={() => fileInputRef.current?.click()}
              onInsertImageFromUrl={
                ctx.onOpenImageDialog
                  ? () => {
                      const p = getPos()
                      if (typeof p !== 'number' || p < 0) return
                      ctx.onOpenImageDialog?.({
                        kind: 'url',
                        mode: 'insert',
                        targetPos: p + node.nodeSize - 1,
                      })
                    }
                  : undefined
              }
              onInsertBlockMath={handleInsertBlockMath}
              onInsertNestedBox={() =>
                insertNodeAtBoxEnd({
                  type: 'boxBlock',
                  attrs: { width: 100, collapsed: false },
                  content: [{ type: 'paragraph' }],
                })
              }
            />

            <DropdownMenuSeparator />

            {onOpenTagPicker && (
              <DropdownMenuItem
                onSelect={() => {
                  const rect = handleRef.current?.getBoundingClientRect()
                  const anchor = rect ? { x: rect.right + 6, y: rect.top } : { x: 120, y: 120 }
                  window.setTimeout(() => {
                    onOpenTagPicker(anchor)
                  }, 0)
                }}
              >
                <TagIcon className="w-3.5 h-3.5 mr-2 text-blue-500" />
                <span>添加标签 (Tag)</span>
                <DropdownMenuShortcut>#</DropdownMenuShortcut>
              </DropdownMenuItem>
            )}

            {ctx.onEditBoxTimestamp && (
              <DropdownMenuItem
                onSelect={() => {
                  const p = getPos()
                  if (typeof p === 'number' && p >= 0) {
                    ctx.onEditBoxTimestamp?.(p)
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
              <DropdownMenuSubTrigger>
                <GradientPaintBucketIcon className="w-3.5 h-3.5 mr-2 shrink-0" />
                <span className="flex-1">盒子背景色</span>
                {node.attrs.backgroundColor && (
                  <span className="color-checkerboard relative w-3.5 h-3.5 rounded-sm border border-border overflow-hidden mr-1 shrink-0">
                    <span
                      className="absolute inset-0"
                      style={{ backgroundColor: String(node.attrs.backgroundColor) }}
                    />
                  </span>
                )}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="p-2.5 w-auto">
                <ColorPickerPanel
                  title="盒子背景色"
                  presetVariant="surface"
                  value={(node.attrs.backgroundColor as string) || null}
                  onChange={(color) => {
                    const p = getPos()
                    if (typeof p === 'number' && p >= 0) {
                      editor.commands.setNodeBackgroundColorAtPos(p, color)
                    }
                  }}
                  onCommit={(_c, meta) => {
                    if (meta?.source === 'swatch' || meta?.source === 'clear') {
                      handleOpenChange(false)
                    }
                  }}
                />
              </DropdownMenuSubContent>
            </DropdownMenuSub>

            <DropdownMenuSeparator />

            <DropdownMenuItem
              onSelect={() => {
                void copyNodeToClipboard(editor, node, 'boxBlock', ctx.blockValuesStore.getMap())
              }}
            >
              <Copy className="w-3.5 h-3.5 mr-2 text-muted-foreground" />
              <span>复制盒子</span>
              <DropdownMenuShortcut>Ctrl+C</DropdownMenuShortcut>
            </DropdownMenuItem>

            <DropdownMenuItem
              data-testid="box-menu-copy-synced"
              onSelect={() => {
                const p = getPos()
                if (typeof p !== 'number' || p < 0) return
                const liveNode = editor.state.doc.nodeAt(p)
                if (!liveNode || liveNode.type.name !== 'boxBlock') return
                let sgId =
                  typeof liveNode.attrs.syncGroupId === 'string' && liveNode.attrs.syncGroupId
                    ? liveNode.attrs.syncGroupId
                    : ''
                let nodeForCopy = liveNode
                if (!sgId) {
                  sgId = generateSyncGroupId()
                  const tr = editor.state.tr.setNodeMarkup(p, undefined, {
                    ...liveNode.attrs,
                    syncGroupId: sgId,
                    updatedAt: Date.now(),
                  })
                  tr.setMeta('skipAutoDateDivider', true)
                  editor.view.dispatch(tr)
                  nodeForCopy = editor.state.doc.nodeAt(p) ?? liveNode
                }
                void copyNodeToClipboard(
                  editor,
                  nodeForCopy,
                  'boxBlock',
                  ctx.blockValuesStore.getMap(),
                  { syncMode: 'synced' }
                )
                ctx.onNotifyHint?.('已复制同步盒，粘贴到任意文档即可双向同步')
                ctx.onSyncBoxChanged?.()
                broadcastSyncRefsInvalidated()
              }}
            >
              <Link2 className="w-3.5 h-3.5 mr-2 text-cyan-500" />
              <span>复制为同步盒</span>
            </DropdownMenuItem>

            {(() => {
              const sgId =
                typeof node.attrs.syncGroupId === 'string' ? node.attrs.syncGroupId : ''
              const isActivelySynced = Boolean(
                sgId && (ctx.syncGroupRefs?.[sgId]?.length ?? 0) > 1
              )
              if (!isActivelySynced) return null
              return (
                <DropdownMenuItem
                  data-testid="box-menu-unlink-synced"
                  onSelect={() => {
                    const p = getPos()
                    if (typeof p !== 'number' || p < 0) return
                    const liveNode = editor.state.doc.nodeAt(p)
                    if (!liveNode || liveNode.type.name !== 'boxBlock') return
                    const tr = editor.state.tr.setNodeMarkup(p, undefined, {
                      ...liveNode.attrs,
                      syncGroupId: null,
                      updatedAt: Date.now(),
                    })
                    tr.setMeta('skipAutoDateDivider', true)
                    editor.view.dispatch(tr)
                    ctx.onNotifyHint?.('已解除同步（当前盒子变为独立盒子）')
                    ctx.onSyncBoxChanged?.()
                    broadcastSyncRefsInvalidated()
                  }}
                >
                  <Unlink className="w-3.5 h-3.5 mr-2 text-amber-500" />
                  <span>解除同步</span>
                </DropdownMenuItem>
              )
            })()}

            <DropdownMenuItem
              onSelect={() => {
                const p = getPos()
                if (typeof p === 'number' && p >= 0) {
                  void cutNodeAtPosToClipboard(
                    editor,
                    p,
                    'boxBlock',
                    ctx.blockValuesStore.getMap(),
                    { sourceDocumentId: ctx.documentId }
                  )
                }
              }}
            >
              <Scissors className="w-3.5 h-3.5 mr-2 text-muted-foreground" />
              <span>剪切盒子</span>
              <DropdownMenuShortcut>Ctrl+X</DropdownMenuShortcut>
            </DropdownMenuItem>

            <DropdownMenuItem
              onSelect={() => {
                onDelete()
              }}
              className="text-destructive focus:text-destructive"
            >
              <Trash2 className="w-3.5 h-3.5 mr-2" />
              <span>删除盒子</span>
              <DropdownMenuShortcut>Del</DropdownMenuShortcut>
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const BoxActionMenuImpl: React.FC<BoxActionMenuProps> = (props) => {
  const { editor, node, getPos, onOpenChange } = props
  const ctx = useBoxEditorContext()
  const [open, setOpen] = useState(false)
  const handleRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const didDragRef = useRef(false)

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen)
    onOpenChange(nextOpen)
  }

  useEffect(() => {
    const dom = editor?.view?.dom
    if (!dom) return
    const onOpenBoxMenu = (event: Event) => {
      const detail = (event as CustomEvent<OpenBoxMenuDetail>).detail
      if (!detail || typeof detail.boxPos !== 'number') return
      const myPos = getPos()
      if (typeof myPos === 'number' && myPos === detail.boxPos) {
        setOpen(true)
        onOpenChange(true)
      }
    }
    dom.addEventListener(OPEN_BOX_MENU_EVENT, onOpenBoxMenu)
    return () => {
      dom.removeEventListener(OPEN_BOX_MENU_EVENT, onOpenBoxMenu)
    }
  }, [editor, getPos, onOpenChange])

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.stopPropagation()
    // 不调用 e.preventDefault()，否则浏览器会阻止 HTML5 dragstart
    didDragRef.current = false
  }

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    const pos = getPos()
    if (typeof pos !== 'number' || pos < 0) return
    const ms = getMultiSelectState(editor.state)
    const isInMulti =
      isPosCoveredByMultiSelect(editor.state.doc, ms, pos) &&
      (ms.selectedPositions.length > 1 || ms.excludedPositions.length > 0)
    // Only stop mousedown propagation during multi-select so single-box drag
    // continues to let ProseMirror establish NodeSelection normally.
    if (isInMulti) {
      e.stopPropagation()
    }
  }

  const handleDragStart = (e: React.DragEvent<HTMLDivElement>) => {
    didDragRef.current = true
    if (open) {
      handleOpenChange(false)
    }
    const pos = getPos()
    if (ctx.editorId && ctx.documentId && typeof pos === 'number' && pos >= 0) {
      const ms = getMultiSelectState(editor.state)
      const isMultiDrag =
        isPosCoveredByMultiSelect(editor.state.doc, ms, pos) &&
        (ms.selectedPositions.length > 1 || ms.excludedPositions.length > 0)
      const payload = isMultiDrag
        ? buildMultiCrossEditorDragPayload({
            sourceEditorId: ctx.editorId,
            sourceDocumentId: ctx.documentId,
            editor,
            selectedPositions: ms.selectedPositions,
            excludedPositions: ms.excludedPositions,
            blockValuesMap: ctx.blockValuesStore.getMap(),
          })
        : buildCrossEditorDragPayload({
            sourceEditorId: ctx.editorId,
            sourceDocumentId: ctx.documentId,
            sourcePos: pos,
            node,
            blockValuesMap: ctx.blockValuesStore.getMap(),
          })
      if (payload) {
        setActiveCrossEditorDrag(payload)
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'copyMove'
          try {
            e.dataTransfer.setData(CROSS_EDITOR_DRAG_MIME, JSON.stringify(payload))
          } catch {
            // Ignore dataTransfer errors in headless environments
          }
          if (isMultiDrag && payload.multiItems) {
            setMultiDragGhostImage(
              e.dataTransfer,
              payload.multiItems.length,
              payload.excludedBlockIds?.length ?? 0
            )
          }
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
    if (e.ctrlKey || e.metaKey || e.shiftKey) {
      const pos = getPos()
      if (typeof pos === 'number' && pos >= 0) {
        applyMultiSelectClick(editor, pos, {
          ctrl: e.ctrlKey || e.metaKey,
          shift: e.shiftKey,
          alt: e.altKey,
        })
      }
      return
    }
    handleOpenChange(!open)
  }

  const handleInsertImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const targetFolderId = useAppStore.getState().editorImageUploadFolderId
    const { src, mediaId, matched } = await uploadImageFile(file, file.name, { targetFolderId })
    if (matched) {
      ctx.onNotifyHint?.('已识别素材库原图（直接引用，未重复拷贝）')
    }
    if (src) {
      const pos = getPos()
      if (typeof pos === 'number' && pos >= 0) {
        const insertPos = pos + node.nodeSize - 1
        editor
          .chain()
          .focus()
          .insertContentAt(insertPos, {
            type: 'image',
            attrs: { src, alt: file.name, mediaId },
          })
          .run()
      }
    }
  }

  return (
    <div
      ref={handleRef}
      className="relative flex flex-1 items-stretch justify-center self-stretch"
      contentEditable={false}
    >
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
        title={
          ctx.isDateSorted && (() => {
            const p = getPos()
            return typeof p === 'number' && p >= 0 && editor.state.doc.resolve(p).depth === 0
          })()
            ? '按日期排序模式下已锁定拖动排序，点击打开菜单'
            : '拖动排序，点击打开菜单'
        }
        onPointerDown={handlePointerDown}
        onMouseDown={handleMouseDown}
        onClick={handleClick}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      />
      {open && (
        <BoxActionMenuDropdown
          {...props}
          handleRef={handleRef}
          fileInputRef={fileInputRef}
          handleOpenChange={handleOpenChange}
        />
      )}
    </div>
  )
}

export const BoxActionMenu = React.memo(BoxActionMenuImpl)
