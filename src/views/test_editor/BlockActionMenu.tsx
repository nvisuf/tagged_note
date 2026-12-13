import React, { useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import { Image as ImageIcon, Sigma } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

export function BlockActionMenu({
  editor,
  pos,
}: {
  editor: Editor
  pos: number | null
}) {
  const [open, setOpen] = useState(false)
  const [lockedPos, setLockedPos] = useState<number | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null)
  const wasOpenOnPointerDownRef = useRef(false)

  const DRAG_THRESHOLD_PX = 5

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen)
    editor.commands.setMeta('lockDragHandle', nextOpen)
    if (nextOpen && pos != null && pos >= 0) {
      setLockedPos(pos)
    }
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    // 不调用 e.preventDefault()，否则浏览器会阻止 mousedown / HTML5 dragstart
    pointerStartRef.current = { x: e.clientX, y: e.clientY }
    wasOpenOnPointerDownRef.current = open
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointerStartRef.current) return
    const { x, y } = pointerStartRef.current
    pointerStartRef.current = null
    if (Math.hypot(e.clientX - x, e.clientY - y) <= DRAG_THRESHOLD_PX) {
      if (!wasOpenOnPointerDownRef.current) {
        handleOpenChange(true)
      }
    }
  }

  const handlePointerCancel = () => {
    pointerStartRef.current = null
  }

  const handleDragStart = () => {
    pointerStartRef.current = null
    if (open) {
      handleOpenChange(false)
    }
  }

  const runAtBlock = (fn: () => void, options?: { keepBlockquote?: boolean }) => {
    const targetPos = lockedPos ?? pos
    if (targetPos == null || targetPos < 0) return
    editor.chain().focus().setTextSelection(targetPos + 1).run()

    // 如果是列表项，使用专用的 liftListItem 将其逐层脱离列表
    let maxDepth = 10
    while (
      maxDepth-- > 0 &&
      (editor.commands.liftListItem('listItem') || editor.commands.liftListItem('taskItem'))
    ) {
      // 循环直到完全脱离列表
    }

    if (!options?.keepBlockquote && editor.isActive('blockquote')) {
      editor.commands.lift('blockquote')
    }

    fn()
    editor.commands.setMeta('lockDragHandle', false)
  }

  const insertAfterTargetBlock = (content: { type: string; attrs: Record<string, unknown> }) => {
    const targetPos = lockedPos ?? pos
    if (targetPos == null || targetPos < 0) return
    const targetNode = editor.state.doc.nodeAt(targetPos)
    const insertPos = targetNode ? targetPos + targetNode.nodeSize : targetPos
    editor.chain().focus().insertContentAt(insertPos, content).run()
    editor.commands.setMeta('lockDragHandle', false)
  }

  const handleInsertImageFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      const src = typeof reader.result === 'string' ? reader.result : ''
      if (src) {
        insertAfterTargetBlock({ type: 'image', attrs: { src, alt: file.name } })
      }
    }
    reader.readAsDataURL(file)
    e.target.value = ''
  }

  const handleInsertBlockMath = () => {
    const latex = window.prompt('输入块级 LaTeX 公式', '\\sum_{i=1}^{n} x_i = X')
    if (!latex || !latex.trim()) return
    insertAfterTargetBlock({ type: 'blockMath', attrs: { latex: latex.trim() } })
  }

  const hasBlockMath = Boolean(editor.schema.nodes.blockMath)

  return (
    <div className="relative">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleInsertImageFile}
      />
      <div
        className="custom-drag-handle"
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onDragStart={handleDragStart}
      />
      <DropdownMenu modal={false} open={open} onOpenChange={handleOpenChange}>
        <DropdownMenuTrigger asChild>
          <span className="pointer-events-none absolute inset-0" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" side="right" contentEditable={false}>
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

          <DropdownMenuSub>
            <DropdownMenuSubTrigger>转换为</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuItem onSelect={() => runAtBlock(() => editor.chain().focus().setParagraph().run())}>
                正文 (Text)
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => runAtBlock(() => editor.chain().focus().setHeading({ level: 1 }).run())}>
                标题 1 (H1)
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => runAtBlock(() => editor.chain().focus().setHeading({ level: 2 }).run())}>
                标题 2 (H2)
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => runAtBlock(() => editor.chain().focus().toggleBulletList().run())}>
                无序列表
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => runAtBlock(() => editor.chain().focus().toggleOrderedList().run())}>
                有序列表
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => runAtBlock(() => editor.chain().focus().toggleTaskList().run())}>
                待办清单 (Check list)
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => runAtBlock(() => editor.chain().focus().toggleBlockquote().run(), { keepBlockquote: true })}>
                引用块
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => runAtBlock(() => editor.chain().focus().toggleCodeBlock().run())}>
                代码块
              </DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
