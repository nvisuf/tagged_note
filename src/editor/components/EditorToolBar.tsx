import React, { useEffect, useRef, useState } from 'react'
import { Editor } from '@tiptap/react'
import {
  Bold,
  Code,
  FileCode2,
  Image as ImageIcon,
  Italic,
  List,
  Sigma,
  Strikethrough,
  Underline,
} from 'lucide-react'
import { uploadImageFile } from '../../services/asset-storage'
import { useAppStore } from '../../store/useAppStore'
import {
  batchApplyInlineMark,
  batchConvertInnerBlocks,
  getMultiSelectSummary,
  isMarkActiveInMultiSelection,
  type MultiSelectState,
} from '../extensions/MultiSelect'
import { pasteHtmlBlockFromClipboard } from '../extensions/RawHtmlBlock'

interface EditorToolbarProps {
  editor: Editor | null
  leadingActions?: React.ReactNode
  extraActions?: React.ReactNode
  className?: string
  multiSelectState?: MultiSelectState
}

const FONT_FAMILY_OPTIONS = [
  { value: '', label: '默认字体' },
  { value: 'Microsoft YaHei, sans-serif', label: '微软雅黑' },
  { value: 'SimSun, serif', label: '宋体' },
  { value: 'KaiTi, serif', label: '楷体' },
  { value: 'SimHei, sans-serif', label: '黑体' },
  { value: 'sans-serif', label: '无衬线' },
  { value: 'serif', label: '衬线' },
  { value: 'monospace', label: '等宽' },
]

const FONT_SIZE_OPTIONS = [
  { value: '', label: '默认' },
  { value: '12px', label: '12px' },
  { value: '14px', label: '14px' },
  { value: '16px', label: '16px' },
  { value: '18px', label: '18px' },
  { value: '20px', label: '20px' },
  { value: '24px', label: '24px' },
  { value: '28px', label: '28px' },
  { value: '32px', label: '32px' },
]

const FORMAT_BUTTONS: Array<{
  name: string
  title: string
  icon: React.ComponentType<{ className?: string }>
  iconClassName?: string
  toggle: (editor: Editor) => void
}> = [
  { name: 'bold', title: '加粗 (Ctrl+B)', icon: Bold, toggle: (ed) => ed.chain().focus().toggleBold().run() },
  { name: 'italic', title: '斜体 (Ctrl+I)', icon: Italic, toggle: (ed) => ed.chain().focus().toggleItalic().run() },
  { name: 'strike', title: '删除线', icon: Strikethrough, toggle: (ed) => ed.chain().focus().toggleStrike().run() },
  { name: 'underline', title: '下划线', icon: Underline, toggle: (ed) => ed.chain().focus().toggleUnderline().run() },
  {
    name: 'code',
    title: '行内代码',
    icon: Code,
    iconClassName: 'text-amber-500',
    toggle: (ed) => ed.chain().focus().toggleCode().run(),
  },
  {
    name: 'bulletList',
    title: '无序列表 (- )',
    icon: List,
    toggle: (ed) => ed.chain().focus().toggleBulletList().run(),
  },
]

const SELECT_CLASS =
  'h-7 px-1.5 rounded border border-border bg-background text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring'

export const Toolbar = ({
  editor,
  leadingActions,
  extraActions,
  className,
  multiSelectState,
}: EditorToolbarProps) => {
  const [pasteError, setPasteError] = useState<string | null>(null)
  const errorTimerRef = useRef<number | null>(null)
  const inlineFileInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    return () => {
      if (errorTimerRef.current !== null) {
        window.clearTimeout(errorTimerRef.current)
      }
    }
  }, [])

  if (!editor) {
    return null
  }

  const handleInsertInlineImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const targetFolderId = useAppStore.getState().editorImageUploadFolderId
    const { src, mediaId } = await uploadImageFile(file, file.name, { targetFolderId })
    if (src) {
      editor
        .chain()
        .focus()
        .insertContent({ type: 'inlineImage', attrs: { src, alt: file.name, height: 32, mediaId } })
        .run()
    }
  }

  const hasInlineImage = Boolean(editor.schema.nodes.inlineImage)
  const hasInlineMath = Boolean(editor.schema.nodes.inlineMath)
  const hasTextStyle = Boolean(editor.schema.marks.textStyle)
  const currentFontFamily = (editor.getAttributes('textStyle').fontFamily as string) || ''
  const currentFontSize = (editor.getAttributes('textStyle').fontSize as string) || ''
  const hasMultiSelect = Boolean(multiSelectState && multiSelectState.selectedPositions.length > 0)
  const multiSummary =
    hasMultiSelect && multiSelectState
      ? getMultiSelectSummary(editor.state.doc, multiSelectState)
      : null

  const handleInsertInlineMath = () => {
    const latex = window.prompt('输入行内 LaTeX 公式', 'x^2 + y^2 = z^2')
    if (!latex || !latex.trim()) return
    editor.chain().focus().insertInlineMath({ latex: latex.trim() }).run()
  }

  const handlePasteHtml = async () => {
    const result = await pasteHtmlBlockFromClipboard(editor)
    if (!result.ok && result.reason) {
      setPasteError(result.reason)
      if (errorTimerRef.current !== null) {
        window.clearTimeout(errorTimerRef.current)
      }
      errorTimerRef.current = window.setTimeout(() => {
        setPasteError(null)
        errorTimerRef.current = null
      }, 2500)
    } else {
      setPasteError(null)
    }
  }

  return (
    <div
      className={
        className ??
        'sticky top-0 z-10 flex flex-wrap items-center gap-1 p-1.5 bg-card border border-border rounded-lg shadow-sm'
      }
    >
      {leadingActions}

      {hasTextStyle && (
        <>
          <select
            title="字体"
            aria-label="字体"
            value={hasMultiSelect ? '' : currentFontFamily}
            onChange={(e) => {
              const value = e.target.value
              if (hasMultiSelect && multiSelectState) {
                batchApplyInlineMark(
                  editor,
                  multiSelectState.selectedPositions,
                  multiSelectState.excludedPositions,
                  { type: 'fontFamily', value: value || null }
                )
              } else if (!value) {
                editor.chain().focus().unsetFontFamily().run()
              } else {
                editor.chain().focus().setFontFamily(value).run()
              }
            }}
            className={SELECT_CLASS}
          >
            {FONT_FAMILY_OPTIONS.map((opt) => (
              <option key={opt.value || '__default__'} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <select
            title="字号"
            aria-label="字号"
            value={hasMultiSelect ? '' : currentFontSize}
            onChange={(e) => {
              const value = e.target.value
              if (hasMultiSelect && multiSelectState) {
                batchApplyInlineMark(
                  editor,
                  multiSelectState.selectedPositions,
                  multiSelectState.excludedPositions,
                  { type: 'fontSize', value: value || null }
                )
              } else if (!value) {
                editor.chain().focus().unsetFontSize().run()
              } else {
                editor.chain().focus().setFontSize(value).run()
              }
            }}
            className={SELECT_CLASS}
          >
            {FONT_SIZE_OPTIONS.map((opt) => (
              <option key={opt.value || '__default__'} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </>
      )}

      <div className="w-px h-4 bg-border mx-1" />

      {FORMAT_BUTTONS.map(({ name, title, icon: Icon, iconClassName, toggle }) => {
        const isBullet = name === 'bulletList'
        const disabledInMulti = Boolean(hasMultiSelect && isBullet && !multiSummary?.allInnerBlocks)
        const isActive =
          hasMultiSelect && multiSelectState && !isBullet
            ? isMarkActiveInMultiSelection(
                editor.state,
                multiSelectState.selectedPositions,
                multiSelectState.excludedPositions,
                name
              )
            : editor.isActive(name)

        const handleFormatClick = () => {
          if (hasMultiSelect && multiSelectState) {
            if (isBullet) {
              if (multiSummary?.allInnerBlocks) {
                batchConvertInnerBlocks(editor, multiSelectState.selectedPositions, 'bulletList')
              }
              return
            }
            if (
              name === 'bold' ||
              name === 'italic' ||
              name === 'strike' ||
              name === 'underline' ||
              name === 'code'
            ) {
              batchApplyInlineMark(
                editor,
                multiSelectState.selectedPositions,
                multiSelectState.excludedPositions,
                { type: 'toggleMark', mark: name }
              )
              return
            }
          }
          toggle(editor)
        }

        return (
          <button
            key={name}
            type="button"
            disabled={disabledInMulti}
            onMouseDown={(e) => {
              if (hasMultiSelect) e.preventDefault()
            }}
            onClick={handleFormatClick}
            className={`p-1.5 rounded hover:bg-accent text-xs disabled:opacity-40 disabled:pointer-events-none ${
              isActive ? 'bg-accent text-accent-foreground' : 'text-muted-foreground'
            }`}
            title={disabledInMulti ? '选中盒子时不批量转换列表结构' : title}
          >
            <Icon className={`w-4 h-4${iconClassName ? ` ${iconClassName}` : ''}`} />
          </button>
        )
      })}

      <div className="w-px h-4 bg-border mx-1" />

      {hasInlineImage && (
        <>
          <input
            ref={inlineFileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={handleInsertInlineImageFile}
          />
          <button
            type="button"
            onClick={() => inlineFileInputRef.current?.click()}
            className="flex items-center gap-1 px-2 py-1 rounded hover:bg-accent text-xs text-muted-foreground hover:text-foreground"
            title="在当前光标行内插入图片"
          >
            <ImageIcon className="w-4 h-4 text-emerald-500" />
            <span>行内图</span>
          </button>
        </>
      )}

      {hasInlineMath && (
        <button
          type="button"
          onClick={handleInsertInlineMath}
          className="flex items-center gap-1 px-2 py-1 rounded hover:bg-accent text-xs text-muted-foreground hover:text-foreground"
          title="插入行内公式 (或输入 $$公式$$)"
        >
          <Sigma className="w-4 h-4 text-violet-500" />
          <span>行内公式</span>
        </button>
      )}

      <button
        type="button"
        onClick={() => void handlePasteHtml()}
        className="flex items-center gap-1 px-2 py-1 rounded hover:bg-accent text-xs text-muted-foreground hover:text-foreground"
        title="粘贴为独立 HTML 块 (Ctrl+Shift+H)"
      >
        <FileCode2 className="w-4 h-4" />
        <span>粘贴 HTML</span>
      </button>

      {extraActions}

      {pasteError && <span className="ml-2 text-xs text-destructive">{pasteError}</span>}
    </div>
  )
}
