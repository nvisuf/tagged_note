import React, { useRef, useState } from 'react'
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
import { CalendarClock, ChevronDown, ChevronRight, Copy, Image as ImageIcon, Sigma, Tag as TagIcon, Trash2 } from 'lucide-react'
import { SNAP_WIDTHS, unwrapNearestBlockquote } from '../extensions/BoxBlock'
import { copyNodeToClipboard } from '../box-clipboard'
import { useBoxEditorContext } from './BoxEditorContext'
import { uploadImageFile } from '../../services/asset-storage'

export interface BoxActionMenuProps {
  editor: Editor
  node: ProseMirrorNode
  getPos: () => number | undefined
  width: number
  collapsed: boolean
  onUpdateWidth: (width: number) => void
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
  onUpdateWidth,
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

  const handleDragStart = () => {
    didDragRef.current = true
    if (open) {
      handleOpenChange(false)
    }
  }

  const handleDragEnd = () => {
    didDragRef.current = false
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
          className="w-48"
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
          <div className="grid grid-cols-3 gap-1 px-1.5 pb-1.5">
            {SNAP_WIDTHS.map((w) => {
              const isActive = Math.round(width) === w
              return (
                <button
                  key={w}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    onUpdateWidth(w)
                    handleOpenChange(false)
                  }}
                  className={`px-1.5 py-1 rounded text-[11px] font-mono transition-colors ${isActive
                    ? 'bg-primary text-primary-foreground font-semibold'
                    : 'bg-muted/60 hover:bg-accent text-foreground'
                    }`}
                >
                  {w}%
                </button>
              )
            })}
          </div>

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
