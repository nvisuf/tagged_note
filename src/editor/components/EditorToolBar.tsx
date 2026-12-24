import React, { useEffect, useRef, useState } from 'react'
import { Editor } from '@tiptap/react'
import {
  Baseline,
  Bold,
  Code,
  FileCode2,
  Highlighter,
  Image as ImageIcon,
  Italic,
  Link2,
  List,
  Sigma,
  Strikethrough,
  Underline,
} from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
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
import { applyLinkToEditor, getActiveLinkRange, type ActiveLinkRange } from '../link-utils'
import { ColorPickerPanel } from './ColorPickerPanel'
import { LinkForm } from './LinkForm'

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
  const [textColorOpen, setTextColorOpen] = useState(false)
  const [highlightColorOpen, setHighlightColorOpen] = useState(false)
  const [linkPopoverOpen, setLinkPopoverOpen] = useState(false)
  const [linkSnapshot, setLinkSnapshot] = useState<{
    from: number
    to: number
    initialHref: string
    initialText: string
    linkRange: ActiveLinkRange | null
  }>({ from: 0, to: 0, initialHref: '', initialText: '', linkRange: null })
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
  const hasLink = Boolean(editor.schema.marks.link)
  const isLinkActive = hasLink && editor.isActive('link')
  const textStyleAttrs = editor.getAttributes('textStyle')
  const currentFontFamily = (textStyleAttrs.fontFamily as string) || ''
  const currentFontSize = (textStyleAttrs.fontSize as string) || ''
  const hasMultiSelect = Boolean(multiSelectState && multiSelectState.selectedPositions.length > 0)
  const currentTextColor = hasMultiSelect ? null : ((textStyleAttrs.color as string) || null)
  const currentHighlightColor = hasMultiSelect
    ? null
    : ((textStyleAttrs.backgroundColor as string) || null)
  const multiSummary =
    hasMultiSelect && multiSelectState
      ? getMultiSelectSummary(editor.state.doc, multiSelectState)
      : null

  const applyTextColor = (color: string | null) => {
    if (hasMultiSelect && multiSelectState) {
      batchApplyInlineMark(
        editor,
        multiSelectState.selectedPositions,
        multiSelectState.excludedPositions,
        { type: 'color', value: color }
      )
    } else if (color) {
      editor.commands.setColor(color)
    } else {
      editor.commands.unsetColor()
    }
  }

  const applyHighlightColor = (color: string | null) => {
    if (hasMultiSelect && multiSelectState) {
      batchApplyInlineMark(
        editor,
        multiSelectState.selectedPositions,
        multiSelectState.excludedPositions,
        { type: 'backgroundColor', value: color }
      )
    } else if (color) {
      editor.commands.setBackgroundColor(color)
    } else {
      editor.commands.unsetBackgroundColor()
    }
  }

  const handleInsertInlineMath = () => {
    const latex = window.prompt('输入行内 LaTeX 公式', 'x^2 + y^2 = z^2')
    if (!latex || !latex.trim()) return
    editor.chain().focus().insertInlineMath({ latex: latex.trim() }).run()
  }

  const handleLinkPopoverOpenChange = (open: boolean) => {
    if (open) {
      const linkRange = getActiveLinkRange(editor)
      const { from, to } = editor.state.selection
      const selectedText =
        !linkRange && from < to ? editor.state.doc.textBetween(from, to, ' ', '') : ''
      setLinkSnapshot({
        from,
        to,
        initialHref: linkRange?.href ?? '',
        initialText: linkRange?.text ?? selectedText,
        linkRange,
      })
    }
    setLinkPopoverOpen(open)
  }

  const handleSubmitLink = ({ href, text }: { href: string; text: string }) => {
    const result = applyLinkToEditor(editor, {
      href,
      text,
      range: linkSnapshot.linkRange,
      selectionRange: linkSnapshot.linkRange
        ? null
        : { from: linkSnapshot.from, to: linkSnapshot.to },
    })
    if (result.ok) {
      setLinkPopoverOpen(false)
    }
  }

  const handleRemoveLink = () => {
    if (linkSnapshot.linkRange) {
      editor
        .chain()
        .focus()
        .setTextSelection({ from: linkSnapshot.linkRange.from, to: linkSnapshot.linkRange.to })
        .unsetLink()
        .setTextSelection(linkSnapshot.linkRange.to)
        .run()
    } else {
      editor.chain().focus().extendMarkRange('link').unsetLink().run()
    }
    setLinkPopoverOpen(false)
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

          <Popover open={textColorOpen} onOpenChange={setTextColorOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                data-testid="toolbar-text-color-btn"
                onMouseDown={(e) => e.preventDefault()}
                title="字体颜色"
                aria-label="字体颜色"
                className={`relative p-1.5 rounded hover:bg-accent text-xs ${
                  currentTextColor ? 'bg-accent/60 text-foreground' : 'text-muted-foreground'
                }`}
              >
                <Baseline className="w-4 h-4" />
                <span
                  className="pointer-events-none absolute left-1.5 right-1.5 bottom-1 h-[2.5px] rounded-full"
                  style={{ backgroundColor: currentTextColor ?? 'currentColor' }}
                />
              </button>
            </PopoverTrigger>
            <PopoverContent
              align="start"
              onOpenAutoFocus={(e) => e.preventDefault()}
              className="w-auto p-2.5"
            >
              <ColorPickerPanel
                title="字体颜色"
                presetVariant="text"
                value={currentTextColor}
                onChange={applyTextColor}
                onCommit={(_c, meta) => {
                  if (meta?.source === 'swatch' || meta?.source === 'clear') {
                    setTextColorOpen(false)
                    if (!hasMultiSelect) {
                      editor.commands.focus()
                    }
                  }
                }}
              />
            </PopoverContent>
          </Popover>

          <Popover open={highlightColorOpen} onOpenChange={setHighlightColorOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                data-testid="toolbar-highlight-color-btn"
                onMouseDown={(e) => e.preventDefault()}
                title="文字高亮"
                aria-label="文字高亮"
                className={`relative p-1.5 rounded hover:bg-accent text-xs ${
                  currentHighlightColor ? 'bg-accent/60 text-foreground' : 'text-muted-foreground'
                }`}
              >
                <Highlighter className="w-4 h-4" />
                <span
                  className="pointer-events-none absolute left-1.5 right-1.5 bottom-1 h-[2.5px] rounded-full border border-border/50"
                  style={{ backgroundColor: currentHighlightColor ?? 'transparent' }}
                />
              </button>
            </PopoverTrigger>
            <PopoverContent
              align="start"
              onOpenAutoFocus={(e) => e.preventDefault()}
              className="w-auto p-2.5"
            >
              <ColorPickerPanel
                title="文字高亮"
                presetVariant="surface"
                value={currentHighlightColor}
                onChange={applyHighlightColor}
                onCommit={(_c, meta) => {
                  if (meta?.source === 'swatch' || meta?.source === 'clear') {
                    setHighlightColorOpen(false)
                    if (!hasMultiSelect) {
                      editor.commands.focus()
                    }
                  }
                }}
              />
            </PopoverContent>
          </Popover>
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

      {hasLink && (
        <Popover open={linkPopoverOpen} onOpenChange={handleLinkPopoverOpenChange}>
          <PopoverTrigger asChild>
            <button
              type="button"
              data-testid="toolbar-link-btn"
              disabled={hasMultiSelect}
              onMouseDown={(e) => e.preventDefault()}
              title={hasMultiSelect ? '多选时不支持插入超链接' : '超链接 (Ctrl+K)'}
              aria-label="超链接"
              className={`p-1.5 rounded hover:bg-accent text-xs disabled:opacity-40 disabled:pointer-events-none ${
                isLinkActive ? 'bg-accent text-accent-foreground' : 'text-muted-foreground'
              }`}
            >
              <Link2 className="w-4 h-4" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            onOpenAutoFocus={(e) => e.preventDefault()}
            className="w-auto p-2.5"
          >
            <LinkForm
              initialHref={linkSnapshot.initialHref}
              initialText={linkSnapshot.initialText}
              isEditing={Boolean(linkSnapshot.linkRange)}
              onSubmit={handleSubmitLink}
              onCancel={() => {
                setLinkPopoverOpen(false)
                editor.commands.focus()
              }}
              onRemove={linkSnapshot.linkRange ? handleRemoveLink : undefined}
            />
          </PopoverContent>
        </Popover>
      )}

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
