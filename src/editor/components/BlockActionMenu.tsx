import React, { useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import { Box, Copy, Download, Image as ImageIcon, Scissors, Sigma } from 'lucide-react'
import { copyNodeToClipboard, cutNodeAtPosToClipboard } from '../box-clipboard'
import { exportRawHtmlBlock } from '../raw-html-export'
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
import { uploadImageFile } from '../../services/asset-storage'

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
    if (targetPos == null || targetPos < 0 || targetPos >= editor.state.doc.content.size) return
    const targetNode = editor.state.doc.nodeAt(targetPos)
    if (!targetNode) return

    const { doc } = editor.state
    const startSel = TextSelection.near(
      doc.resolve(Math.min(targetPos + 1, doc.content.size)),
      1
    )
    const isMultiBlockquote =
      targetNode.type.name === 'blockquote' && targetNode.childCount > 1

    if (isMultiBlockquote) {
      const endSel = TextSelection.near(
        doc.resolve(Math.max(0, targetPos + targetNode.nodeSize - 1)),
        -1
      )
      editor
        .chain()
        .focus()
        .command(({ tr }) => {
          tr.setSelection(TextSelection.create(tr.doc, startSel.from, endSel.to))
          return true
        })
        .run()
    } else {
      editor.chain().focus().setTextSelection(startSel.from).run()
    }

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

    if (isMultiBlockquote && !editor.state.selection.empty) {
      editor.commands.setTextSelection(editor.state.selection.from)
    }
    editor.commands.setMeta('lockDragHandle', false)
  }

  const currentTargetPos = lockedPos ?? pos
  const currentTargetNode =
    currentTargetPos != null &&
    currentTargetPos >= 0 &&
    currentTargetPos < editor.state.doc.content.size
      ? editor.state.doc.nodeAt(currentTargetPos)
      : null
  const isRawHtmlBlock = currentTargetNode?.type.name === 'rawHtmlBlock'
  const hasRawHtmlSource = Boolean(
    isRawHtmlBlock && String(currentTargetNode?.attrs?.rawHtml ?? '').trim()
  )

  const canWrapInNestedBox = (() => {
    if (
      !currentTargetNode ||
      currentTargetPos == null ||
      currentTargetNode.type.name === 'boxBlock' ||
      currentTargetNode.type.name === 'dateDivider'
    ) {
      return false
    }
    return editor.state.doc.resolve(currentTargetPos).parent.type.name === 'boxBlock'
  })()

  const handleWrapInNestedBox = () => {
    const targetPos = lockedPos ?? pos
    if (targetPos == null || targetPos < 0) return
    editor.chain().focus().wrapBlockAtPosInNestedBox(targetPos).run()
    editor.commands.setMeta('lockDragHandle', false)
  }

  const handleCopyBlock = () => {
    const targetPos = lockedPos ?? pos
    if (targetPos == null || targetPos < 0 || targetPos >= editor.state.doc.content.size) return
    const targetNode = editor.state.doc.nodeAt(targetPos)
    if (!targetNode) return
    void copyNodeToClipboard(editor, targetNode, 'block')
    editor.commands.setMeta('lockDragHandle', false)
  }

  const handleCutBlock = () => {
    const targetPos = lockedPos ?? pos
    if (targetPos == null || targetPos < 0 || targetPos >= editor.state.doc.content.size) return
    const targetNode = editor.state.doc.nodeAt(targetPos)
    if (!targetNode) return
    const kind = targetNode.type.name === 'boxBlock' ? 'boxBlock' : 'block'
    void cutNodeAtPosToClipboard(editor, targetPos, kind)
    editor.commands.setMeta('lockDragHandle', false)
  }

  const handleExportRawHtml = (mode: 'sanitized' | 'raw') => {
    const targetPos = lockedPos ?? pos
    if (targetPos == null || targetPos < 0 || targetPos >= editor.state.doc.content.size) return
    const targetNode = editor.state.doc.nodeAt(targetPos)
    if (!targetNode || targetNode.type.name !== 'rawHtmlBlock') return
    exportRawHtmlBlock(targetNode.attrs, mode)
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

  const handleInsertImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const { src, mediaId } = await uploadImageFile(file, file.name)
    if (src) {
      insertAfterTargetBlock({ type: 'image', attrs: { src, alt: file.name, mediaId } })
    }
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

          {canWrapInNestedBox && (
            <DropdownMenuItem onSelect={handleWrapInNestedBox}>
              <Box className="w-3.5 h-3.5 mr-2 text-violet-500" />
              <span>转为子盒</span>
            </DropdownMenuItem>
          )}

          <DropdownMenuItem onSelect={handleCopyBlock}>
            <Copy className="w-3.5 h-3.5 mr-2 text-muted-foreground" />
            <span>复制模块</span>
          </DropdownMenuItem>

          <DropdownMenuItem onSelect={handleCutBlock}>
            <Scissors className="w-3.5 h-3.5 mr-2 text-muted-foreground" />
            <span>剪切模块</span>
          </DropdownMenuItem>

          {isRawHtmlBlock && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <Download className="w-3.5 h-3.5 mr-2 text-emerald-500" />
                <span>导出 HTML</span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuItem onSelect={() => handleExportRawHtml('sanitized')}>
                  导出清洗后 HTML
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={!hasRawHtmlSource}
                  onSelect={() => handleExportRawHtml('raw')}
                >
                  <span>导出原始 HTML</span>
                  {!hasRawHtmlSource && (
                    <span className="ml-1.5 text-[10px] text-muted-foreground">(旧块无源码)</span>
                  )}
                </DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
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
