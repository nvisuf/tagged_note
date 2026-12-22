import React, { useEffect, useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import { Box, Code, Copy, Download, FileCode2, Scissors, Trash2, X } from 'lucide-react'
import {
  copyMultiNodesToClipboard,
  copyNodeToClipboard,
  cutMultiNodesToClipboard,
  cutNodeAtPosToClipboard,
} from '../box-clipboard'
import {
  applyMultiSelectClick,
  batchConvertInnerBlocks,
  batchRemoveSelectedNodes,
  batchWrapSelectedInBox,
  clearMultiSelect,
  getMultiSelectState,
  getMultiSelectSummary,
  isPosCoveredByMultiSelect,
} from '../extensions/MultiSelect'
import { getParentListTypeName } from '../list-helpers'
import type { BlockTagValue } from '../../types/domain'
import { exportRawHtmlBlock } from '../raw-html-export'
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
import { uploadImageFile } from '../../services/asset-storage'
import {
  BatchConvertSubmenu,
  BlockConvertSubmenu,
  InsertBlockSubmenu,
  liftOutOfLists,
  OPEN_BLOCK_MENU_EVENT,
  promptBlockMathLatex,
  type OpenBlockMenuDetail,
} from './menu-shared'

export function BlockActionMenu({
  editor,
  pos,
  documentId,
  blockValuesMapRef,
}: {
  editor: Editor
  pos: number | null
  documentId?: string
  blockValuesMapRef?: React.MutableRefObject<Record<string, BlockTagValue[]>>
}) {
  const [open, setOpen] = useState(false)
  const [lockedPos, setLockedPos] = useState<number | null>(null)
  const [keyboardAnchor, setKeyboardAnchor] = useState<{ x: number; y: number } | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null)
  const wasOpenOnPointerDownRef = useRef(false)

  const DRAG_THRESHOLD_PX = 5

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen)
    editor.commands.setMeta('lockDragHandle', nextOpen)
    if (nextOpen && pos != null && pos >= 0 && !keyboardAnchor) {
      setLockedPos(pos)
    }
    if (!nextOpen) {
      setKeyboardAnchor(null)
    }
  }

  useEffect(() => {
    const dom = editor?.view?.dom
    if (!dom) return
    const onOpenBlockMenu = (event: Event) => {
      const detail = (event as CustomEvent<OpenBlockMenuDetail>).detail
      if (!detail || typeof detail.pos !== 'number' || detail.pos < 0) return
      setLockedPos(detail.pos)
      setKeyboardAnchor(detail.anchor)
      setOpen(true)
      editor.commands.setMeta('lockDragHandle', true)
    }
    dom.addEventListener(OPEN_BLOCK_MENU_EVENT, onOpenBlockMenu)
    return () => {
      dom.removeEventListener(OPEN_BLOCK_MENU_EVENT, onOpenBlockMenu)
    }
  }, [editor])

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
      if (e.ctrlKey || e.metaKey || e.shiftKey) {
        if (pos != null && pos >= 0) {
          applyMultiSelectClick(editor, pos, {
            ctrl: e.ctrlKey || e.metaKey,
            shift: e.shiftKey,
            alt: e.altKey,
          })
        }
        return
      }
      if (!wasOpenOnPointerDownRef.current) {
        setKeyboardAnchor(null)
        if (pos != null && pos >= 0) {
          setLockedPos(pos)
        }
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
    liftOutOfLists(editor)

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
    const sourceListType = getParentListTypeName(editor.state.doc, targetPos) ?? undefined
    void copyNodeToClipboard(editor, targetNode, 'block', undefined, {
      ...(sourceListType ? { sourceListType } : {}),
    })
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

  const insertAfterTargetBlock = (content: Record<string, unknown>) => {
    const targetPos = lockedPos ?? pos
    if (targetPos == null || targetPos < 0) return
    const targetNode = editor.state.doc.nodeAt(targetPos)
    const insertPos = targetNode ? targetPos + targetNode.nodeSize : targetPos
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
    const latex = promptBlockMathLatex()
    if (!latex) return
    insertAfterTargetBlock({ type: 'blockMath', attrs: { latex } })
  }

  const ms = getMultiSelectState(editor.state)
  const isInMultiSelect =
    currentTargetPos != null &&
    isPosCoveredByMultiSelect(editor.state.doc, ms, currentTargetPos) &&
    ms.selectedPositions.length > 1
  const multiSummary = isInMultiSelect ? getMultiSelectSummary(editor.state.doc, ms) : null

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
          <span
            className="pointer-events-none"
            style={
              keyboardAnchor
                ? {
                    position: 'fixed',
                    left: keyboardAnchor.x,
                    top: keyboardAnchor.y,
                    width: 1,
                    height: 1,
                  }
                : { position: 'absolute', inset: 0 }
            }
            aria-hidden="true"
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" side="right" contentEditable={false} className="w-56">
          {isInMultiSelect ? (
            <>
              <DropdownMenuLabel className="text-[11px]">
                批量操作 · 已选 {multiSummary!.count} 项
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() => {
                  batchWrapSelectedInBox(editor, ms.selectedPositions, ms.excludedPositions)
                  editor.commands.setMeta('lockDragHandle', false)
                }}
              >
                <Box className="w-3.5 h-3.5 mr-2 text-violet-500" />
                <span>装盒（打包进新盒）</span>
              </DropdownMenuItem>

              {multiSummary!.allInnerBlocks && (
                <BatchConvertSubmenu
                  label="批量转换为"
                  onSelectTarget={(target) => {
                    batchConvertInnerBlocks(editor, ms.selectedPositions, target)
                    editor.commands.setMeta('lockDragHandle', false)
                  }}
                />
              )}

              <DropdownMenuSeparator />

              <DropdownMenuItem
                onSelect={() => {
                  void copyMultiNodesToClipboard(
                    editor,
                    ms.selectedPositions,
                    ms.excludedPositions,
                    blockValuesMapRef?.current
                  )
                  editor.commands.setMeta('lockDragHandle', false)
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
                    blockValuesMapRef?.current,
                    { sourceDocumentId: documentId }
                  )
                  editor.commands.setMeta('lockDragHandle', false)
                }}
              >
                <Scissors className="w-3.5 h-3.5 mr-2 text-muted-foreground" />
                <span>剪切选中项 ({multiSummary!.count})</span>
                <DropdownMenuShortcut>Ctrl+X</DropdownMenuShortcut>
              </DropdownMenuItem>

              <DropdownMenuItem
                onSelect={() => {
                  batchRemoveSelectedNodes(editor, ms.selectedPositions, ms.excludedPositions)
                  editor.commands.setMeta('lockDragHandle', false)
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
                  editor.commands.setMeta('lockDragHandle', false)
                }}
              >
                <X className="w-3.5 h-3.5 mr-2 text-muted-foreground" />
                <span>清除多选</span>
                <DropdownMenuShortcut>Esc</DropdownMenuShortcut>
              </DropdownMenuItem>
            </>
          ) : (
            <>
              <BlockConvertSubmenu label="转换为" editor={editor} onRun={runAtBlock} />

              <InsertBlockSubmenu
                editor={editor}
                onInsertNode={insertAfterTargetBlock}
                onInsertImage={() => fileInputRef.current?.click()}
                onInsertBlockMath={handleInsertBlockMath}
                onInsertNestedBox={() =>
                  insertAfterTargetBlock({
                    type: 'boxBlock',
                    attrs: { width: 100, collapsed: false },
                    content: [{ type: 'paragraph' }],
                  })
                }
              />

              <DropdownMenuSeparator />

              {canWrapInNestedBox && (
                <DropdownMenuItem onSelect={handleWrapInNestedBox}>
                  <Box className="w-3.5 h-3.5 mr-2 text-violet-500" />
                  <span>转为子盒</span>
                  <DropdownMenuShortcut>Tab</DropdownMenuShortcut>
                </DropdownMenuItem>
              )}

              <DropdownMenuItem onSelect={handleCopyBlock}>
                <Copy className="w-3.5 h-3.5 mr-2 text-muted-foreground" />
                <span>复制模块</span>
                <DropdownMenuShortcut>Ctrl+C</DropdownMenuShortcut>
              </DropdownMenuItem>

              <DropdownMenuItem onSelect={handleCutBlock}>
                <Scissors className="w-3.5 h-3.5 mr-2 text-muted-foreground" />
                <span>剪切模块</span>
                <DropdownMenuShortcut>Ctrl+X</DropdownMenuShortcut>
              </DropdownMenuItem>

              {isRawHtmlBlock && (
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>
                    <Download className="w-3.5 h-3.5 mr-2 text-emerald-500" />
                    <span>导出 HTML</span>
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    <DropdownMenuItem onSelect={() => handleExportRawHtml('sanitized')}>
                      <FileCode2 className="w-3.5 h-3.5 mr-2 text-muted-foreground" />
                      <span>导出清洗后 HTML</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={!hasRawHtmlSource}
                      onSelect={() => handleExportRawHtml('raw')}
                    >
                      <Code className="w-3.5 h-3.5 mr-2 text-muted-foreground" />
                      <span>导出原始 HTML</span>
                      {!hasRawHtmlSource && (
                        <span className="ml-1.5 text-[10px] text-muted-foreground">(旧块无源码)</span>
                      )}
                    </DropdownMenuItem>
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              )}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
