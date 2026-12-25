import React, { useEffect, useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import {
  Box,
  Code,
  Columns2,
  Copy,
  Download,
  FileCode2,
  Globe,
  ImagePlus,
  Rows2,
  Scissors,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import {
  copyMultiNodesToClipboard,
  copyNodeToClipboard,
  cutMultiNodesToClipboard,
  cutNodeAtPosToClipboard,
} from '../box-clipboard'
import { supportsBlockBackgroundColor } from '../extensions/BlockBackgroundColor'
import { findEnclosingColumnLayout } from '../extensions/column-layout-ops'
import {
  applyMultiSelectClick,
  batchConvertInnerBlocks,
  batchRemoveSelectedNodes,
  batchSetNodesBackgroundColor,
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
import { useAppStore } from '../../store/useAppStore'
import { useBoxEditorContext } from './BoxEditorContext'
import { ColorPickerPanel } from './ColorPickerPanel'
import {
  BatchConvertSubmenu,
  BlockConvertSubmenu,
  GradientPaintBucketIcon,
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
  onMenuLockChange,
}: {
  editor: Editor
  pos: number | null
  documentId?: string
  blockValuesMapRef?: React.MutableRefObject<Record<string, BlockTagValue[]>>
  onMenuLockChange?: (lockedPos: number | null) => void
}) {
  const ctx = useBoxEditorContext()
  const [open, setOpen] = useState(false)
  const [lockedPos, setLockedPos] = useState<number | null>(null)
  const [menuAnchor, setMenuAnchor] = useState<{
    x: number
    y: number
    width: number
    height: number
  } | null>(null)
  const handleElRef = useRef<HTMLDivElement>(null)
  const onMenuLockChangeRef = useRef(onMenuLockChange)
  onMenuLockChangeRef.current = onMenuLockChange
  const fileInputRef = useRef<HTMLInputElement>(null)
  const replaceFileInputRef = useRef<HTMLInputElement>(null)
  const pendingInsertPosRef = useRef<number | null>(null)
  const pendingReplacePosRef = useRef<number | null>(null)
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null)
  const wasOpenOnPointerDownRef = useRef(false)

  const DRAG_THRESHOLD_PX = 5

  const handleOpenChange = (
    nextOpen: boolean,
    explicitPos?: number | null,
    explicitAnchor?: { x: number; y: number; width: number; height: number } | null
  ) => {
    setOpen(nextOpen)
    if (nextOpen) {
      const nextPos = explicitPos !== undefined ? explicitPos : (lockedPos ?? pos)
      const validPos = nextPos != null && nextPos >= 0 ? nextPos : null
      if (validPos != null) {
        setLockedPos(validPos)
      }
      if (explicitAnchor !== undefined) {
        setMenuAnchor(explicitAnchor)
      }
      onMenuLockChangeRef.current?.(validPos)
      editor.commands.setMeta('lockDragHandle', true)
    } else {
      setMenuAnchor(null)
      setLockedPos(null)
      onMenuLockChangeRef.current?.(null)
      editor.commands.setMeta('lockDragHandle', false)
    }
  }

  useEffect(() => {
    return () => {
      onMenuLockChangeRef.current?.(null)
    }
  }, [])

  useEffect(() => {
    const dom = editor?.view?.dom
    if (!dom) return
    const onOpenBlockMenu = (event: Event) => {
      const detail = (event as CustomEvent<OpenBlockMenuDetail>).detail
      if (!detail || typeof detail.pos !== 'number' || detail.pos < 0) return
      setLockedPos(detail.pos)
      setMenuAnchor({
        x: detail.anchor.x,
        y: detail.anchor.y,
        width: 1,
        height: 1,
      })
      setOpen(true)
      onMenuLockChangeRef.current?.(detail.pos)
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
        const nextPos = pos != null && pos >= 0 ? pos : null
        const rect = handleElRef.current?.getBoundingClientRect()
        const nextAnchor =
          rect && (rect.width > 0 || rect.height > 0)
            ? {
                x: rect.left,
                y: rect.top,
                width: rect.width,
                height: rect.height,
              }
            : null
        handleOpenChange(true, nextPos, nextAnchor)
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
  const isImageBlock = currentTargetNode?.type.name === 'image'
  const enclosingColumn =
    currentTargetPos != null &&
    currentTargetPos >= 0 &&
    currentTargetPos < editor.state.doc.content.size
      ? findEnclosingColumnLayout(editor.state.doc.resolve(currentTargetPos))
      : null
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

  const insertAfterTargetBlock = (content: Record<string, unknown>, explicitTargetPos?: number | null) => {
    const targetPos = explicitTargetPos ?? lockedPos ?? pos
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

  const getInsertAfterPos = (): number | null => {
    const targetPos = lockedPos ?? pos
    if (targetPos == null || targetPos < 0) return null
    const targetNode = editor.state.doc.nodeAt(targetPos)
    return targetNode ? targetPos + targetNode.nodeSize : targetPos
  }

  const replaceImageAtPos = (
    targetPos: number,
    attrs: { src: string; alt: string; mediaId: string | null }
  ) => {
    if (targetPos < 0 || targetPos >= editor.state.doc.content.size) return
    const liveNode = editor.state.doc.nodeAt(targetPos)
    if (!liveNode || liveNode.type.name !== 'image') return
    const tr = editor.state.tr.setNodeMarkup(targetPos, undefined, {
      ...liveNode.attrs,
      src: attrs.src,
      alt: attrs.alt,
      mediaId: attrs.mediaId,
      width: null,
      height: null,
    })
    editor.view.dispatch(tr)
    editor.commands.focus()
    editor.commands.setMeta('lockDragHandle', false)
  }

  const handleInsertImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    const savedTargetPos = pendingInsertPosRef.current
    pendingInsertPosRef.current = null
    if (!file) return
    const targetFolderId = useAppStore.getState().editorImageUploadFolderId
    const { src, mediaId, matched } = await uploadImageFile(file, file.name, { targetFolderId })
    if (matched) {
      ctx.onNotifyHint?.('已识别素材库原图（直接引用，未重复拷贝）')
    }
    if (src) {
      insertAfterTargetBlock(
        { type: 'image', attrs: { src, alt: file.name, mediaId } },
        savedTargetPos
      )
    }
  }

  const handleReplaceImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    const savedTargetPos = pendingReplacePosRef.current
    pendingReplacePosRef.current = null
    if (!file || savedTargetPos == null) return
    const targetFolderId = useAppStore.getState().editorImageUploadFolderId
    const { src, mediaId, matched } = await uploadImageFile(file, file.name, { targetFolderId })
    if (matched) {
      ctx.onNotifyHint?.('已识别素材库原图（直接引用，未重复拷贝）')
    }
    if (src) {
      replaceImageAtPos(savedTargetPos, { src, alt: file.name, mediaId })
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
      <input
        ref={replaceFileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleReplaceImageFile}
      />
      <div
        ref={handleElRef}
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
              menuAnchor
                ? {
                    position: 'fixed',
                    left: menuAnchor.x,
                    top: menuAnchor.y,
                    width: menuAnchor.width,
                    height: menuAnchor.height,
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
                <>
                  <BatchConvertSubmenu
                    label="批量转换为"
                    onSelectTarget={(target) => {
                      batchConvertInnerBlocks(editor, ms.selectedPositions, target)
                      editor.commands.setMeta('lockDragHandle', false)
                    }}
                  />
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger>
                      <GradientPaintBucketIcon className="w-3.5 h-3.5 mr-2 shrink-0" />
                      <span>批量背景颜色</span>
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent className="p-2.5 w-auto">
                      <ColorPickerPanel
                        title="批量块背景"
                        presetVariant="surface"
                        value={null}
                        onChange={(color) => {
                          batchSetNodesBackgroundColor(
                            editor,
                            ms.selectedPositions,
                            color,
                            'innerBlock'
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
                </>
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
              {isImageBlock && currentTargetPos != null && (
                <>
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger>
                      <ImagePlus className="w-3.5 h-3.5 mr-2 text-sky-500" />
                      <span>替换图片</span>
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent className="w-44">
                      <DropdownMenuItem
                        onSelect={() => {
                          pendingReplacePosRef.current = currentTargetPos
                          replaceFileInputRef.current?.click()
                        }}
                      >
                        <Upload className="w-3.5 h-3.5 mr-2 text-muted-foreground" />
                        <span>从本机替换</span>
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() => {
                          const rawSrc =
                            typeof currentTargetNode?.attrs?.src === 'string'
                              ? currentTargetNode.attrs.src
                              : ''
                          const initialUrl =
                            rawSrc.startsWith('http://') || rawSrc.startsWith('https://')
                              ? rawSrc
                              : ''
                          ctx.onOpenImageDialog?.({
                            kind: 'url',
                            mode: 'replace',
                            targetPos: currentTargetPos,
                            initialUrl,
                          })
                          editor.commands.setMeta('lockDragHandle', false)
                        }}
                      >
                        <Globe className="w-3.5 h-3.5 mr-2 text-sky-500" />
                        <span>从 URL 替换</span>
                      </DropdownMenuItem>
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                  <DropdownMenuSeparator />
                </>
              )}

              <BlockConvertSubmenu label="转换为" editor={editor} onRun={runAtBlock} />

              {currentTargetNode &&
                currentTargetPos != null &&
                supportsBlockBackgroundColor(currentTargetNode.type.name) && (
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger>
                      <GradientPaintBucketIcon className="w-3.5 h-3.5 mr-2 shrink-0" />
                      <span className="flex-1">背景颜色</span>
                      {currentTargetNode.attrs.backgroundColor && (
                        <span
                          className="color-checkerboard relative w-3.5 h-3.5 rounded-sm border border-border overflow-hidden mr-1 shrink-0"
                        >
                          <span
                            className="absolute inset-0"
                            style={{ backgroundColor: String(currentTargetNode.attrs.backgroundColor) }}
                          />
                        </span>
                      )}
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent className="p-2.5 w-auto">
                      <ColorPickerPanel
                        title="块背景色"
                        presetVariant="surface"
                        value={(currentTargetNode.attrs.backgroundColor as string) || null}
                        onChange={(color) => {
                          editor.commands.setNodeBackgroundColorAtPos(currentTargetPos, color)
                        }}
                        onCommit={(_c, meta) => {
                          if (meta?.source === 'swatch' || meta?.source === 'clear') {
                            handleOpenChange(false)
                          }
                        }}
                      />
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                )}

              <InsertBlockSubmenu
                editor={editor}
                onInsertNode={insertAfterTargetBlock}
                onInsertImage={() => {
                  pendingInsertPosRef.current = lockedPos ?? pos ?? null
                  fileInputRef.current?.click()
                }}
                onInsertImageFromUrl={
                  ctx.onOpenImageDialog
                    ? () => {
                        const insertPos = getInsertAfterPos()
                        if (insertPos === null) return
                        ctx.onOpenImageDialog?.({
                          kind: 'url',
                          mode: 'insert',
                          targetPos: insertPos,
                        })
                        editor.commands.setMeta('lockDragHandle', false)
                      }
                    : undefined
                }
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

              {enclosingColumn && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onSelect={() => {
                      editor.commands.equalizeColumnsAtPos(enclosingColumn.layoutPos)
                      editor.commands.setMeta('lockDragHandle', false)
                    }}
                  >
                    <Columns2 className="w-3.5 h-3.5 mr-2 text-muted-foreground" />
                    <span>平分栏宽</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => {
                      editor.commands.dissolveColumnsAtPos(enclosingColumn.layoutPos)
                      editor.commands.setMeta('lockDragHandle', false)
                    }}
                  >
                    <Rows2 className="w-3.5 h-3.5 mr-2 text-muted-foreground" />
                    <span>取消分栏</span>
                  </DropdownMenuItem>
                </>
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
