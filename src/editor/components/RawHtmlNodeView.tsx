import React, { useEffect, useRef, useState } from 'react'
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react'
import {
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  Link2,
  Pencil,
  Trash2,
  X,
} from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  formatSourceDisplay,
  getRawHtmlSummaryText,
  MAX_RAW_HTML_WIDTH,
  sanitizeRawHtml,
} from '../extensions/raw-html-utils'
import { exportRawHtmlBlock } from '../raw-html-export'
import { useResizableNodeWidth } from './useResizableNodeWidth'

const SHADOW_RESET_CSS =
  ':host { all: initial; display: block; font-family: inherit; color: inherit; } .raw-html-editable { outline: none; min-height: 1.5em; cursor: text; } a[href] { color: #3b82f6; text-decoration: underline; cursor: pointer; } a[href]:hover { opacity: 0.85; } img { max-width: 100%; height: auto; vertical-align: middle; } math { font-size: 1.05em; }'

export const RawHtmlNodeView: React.FC<NodeViewProps> = ({
  editor,
  node,
  getPos,
  selected,
  deleteNode,
  updateAttributes,
}) => {
  const wrapperRef = useRef<HTMLDivElement>(null)
  const hostRef = useRef<HTMLDivElement>(null)
  const lastSavedHtmlRef = useRef<string | null>(null)
  const commitChangesRef = useRef<(() => void) | null>(null)
  const editorRef = useRef(editor)
  editorRef.current = editor
  const getPosRef = useRef(getPos)
  getPosRef.current = getPos
  const updateAttributesRef = useRef(updateAttributes)
  updateAttributesRef.current = updateAttributes

  const collapsed = Boolean(node.attrs.collapsed)
  const htmlAttr = String(node.attrs.html ?? '')
  const rawHtmlAttr = String(node.attrs.rawHtml ?? '')
  const hasRawHtml = rawHtmlAttr.trim().length > 0
  const sourceUrlAttr = String(node.attrs.sourceUrl ?? '').trim()
  const summaryText = collapsed ? getRawHtmlSummaryText(htmlAttr) : ''

  const attrWidth =
    typeof node.attrs.width === 'number'
      ? node.attrs.width
      : Number(node.attrs.width) || MAX_RAW_HTML_WIDTH

  const { activeWidth, isResizing, handleResizePointerDown } = useResizableNodeWidth({
    wrapperRef,
    attrWidth,
    onCommitWidth: (width) => updateAttributes({ width }),
  })

  const [isEditingSource, setIsEditingSource] = useState(false)
  const [sourceDraft, setSourceDraft] = useState(sourceUrlAttr)

  useEffect(() => {
    if (!isEditingSource) {
      setSourceDraft(sourceUrlAttr)
    }
  }, [sourceUrlAttr, isEditingSource])

  const commitSourceDraft = () => {
    updateAttributes({ sourceUrl: sourceDraft.trim() })
    setIsEditingSource(false)
  }

  const cancelSourceEdit = () => {
    setSourceDraft(sourceUrlAttr)
    setIsEditingSource(false)
  }

  useEffect(() => {
    const host = hostRef.current
    if (!host) return

    const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' })
    let editableEl = shadow.querySelector<HTMLDivElement>('.raw-html-editable')

    if (!editableEl) {
      shadow.innerHTML = ''
      const styleEl = document.createElement('style')
      styleEl.textContent = SHADOW_RESET_CSS

      editableEl = document.createElement('div')
      editableEl.className = 'raw-html-editable'
      editableEl.setAttribute('contenteditable', 'true')

      shadow.append(styleEl, editableEl)
    }

    if (htmlAttr !== lastSavedHtmlRef.current) {
      editableEl.innerHTML = sanitizeRawHtml(htmlAttr)
      lastSavedHtmlRef.current = htmlAttr
    }

    let debounceTimer: number | null = null

    const commitChanges = () => {
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer)
        debounceTimer = null
      }
      const cleaned = sanitizeRawHtml(editableEl.innerHTML)
      if (cleaned !== lastSavedHtmlRef.current) {
        lastSavedHtmlRef.current = cleaned
        updateAttributesRef.current({ html: cleaned })
      }
    }
    commitChangesRef.current = commitChanges

    const handleInput = () => {
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer)
      }
      debounceTimer = window.setTimeout(commitChanges, 300)
    }

    const handleBlur = () => {
      commitChanges()
    }

    const handleLinkClick = (e: MouseEvent) => {
      const anchor = (e.target as HTMLElement | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!anchor) return
      const href = anchor.getAttribute('href')?.trim() || ''
      if (!href || !/^(https?:|mailto:)/i.test(href)) return
      const selectedText = window.getSelection?.()?.toString() || ''
      if (selectedText.length > 0) return
      e.preventDefault()
      window.open(href, '_blank', 'noopener,noreferrer')
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        e.preventDefault()
        e.stopPropagation()
        commitChanges()
        const pos = getPosRef.current()
        if (typeof pos === 'number') {
          editorRef.current.chain().exitRawHtmlBlockToParent(pos).focus().run()
        }
        return
      }

      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
        e.preventDefault()
        e.stopPropagation()
        commitChanges()
        const pos = getPosRef.current()
        if (typeof pos === 'number') {
          editorRef.current.chain().insertSiblingBoxAfterRawHtml(pos).focus().run()
        }
      }
    }

    editableEl.addEventListener('input', handleInput)
    editableEl.addEventListener('blur', handleBlur)
    editableEl.addEventListener('click', handleLinkClick)
    editableEl.addEventListener('keydown', handleKeyDown)

    return () => {
      commitChangesRef.current = null
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer)
      }
      editableEl.removeEventListener('input', handleInput)
      editableEl.removeEventListener('blur', handleBlur)
      editableEl.removeEventListener('click', handleLinkClick)
      editableEl.removeEventListener('keydown', handleKeyDown)
    }
  }, [htmlAttr])

  const handleExport = (mode: 'sanitized' | 'raw') => {
    let latestHtml = htmlAttr
    if (mode === 'sanitized') {
      commitChangesRef.current?.()
      latestHtml = lastSavedHtmlRef.current ?? htmlAttr
    }
    exportRawHtmlBlock(
      { html: latestHtml, rawHtml: rawHtmlAttr, sourceUrl: sourceUrlAttr },
      mode
    )
  }

  const handleDelete = () => {
    const pos = getPos()
    if (typeof pos === 'number') {
      editor.chain().deleteRawHtmlBlockAt(pos).focus().run()
      return
    }
    deleteNode()
  }

  return (
    <NodeViewWrapper
      ref={wrapperRef}
      className={`group/html relative my-2 w-full box-border rounded-lg border bg-background/60 overflow-hidden transition-colors ${
        isResizing || selected ? 'border-primary ring-2 ring-primary/20' : 'border-border'
      }`}
      contentEditable={false}
      data-testid="raw-html-block"
      data-width={String(activeWidth)}
    >
      <div
        className={`flex items-center justify-between gap-2 px-2.5 py-1 bg-muted/50 text-xs text-muted-foreground select-none ${
          collapsed ? '' : 'border-b border-border'
        }`}
      >
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <button
            type="button"
            data-testid="raw-html-collapse-btn"
            data-collapsed={collapsed ? 'true' : 'false'}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => updateAttributes({ collapsed: !collapsed })}
            className="p-0.5 rounded text-muted-foreground hover:bg-accent hover:text-foreground transition-colors shrink-0"
            title={collapsed ? '展开 HTML 块' : '折叠 HTML 块'}
            aria-label={collapsed ? '展开 HTML 块' : '折叠 HTML 块'}
          >
            {collapsed ? (
              <ChevronRight className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
          {collapsed ? (
            <button
              type="button"
              onClick={() => updateAttributes({ collapsed: false })}
              className="truncate text-left text-foreground/85 hover:text-foreground cursor-pointer flex-1"
              title="点击展开 HTML 块"
            >
              <span className="text-[10px] font-mono text-muted-foreground mr-1.5">[HTML]</span>
              <span>{summaryText}</span>
            </button>
          ) : (
            <span className="truncate shrink-0">HTML 块</span>
          )}
        </div>

        <div
          className="flex items-center gap-1 shrink-0 max-w-[48%]"
          data-raw-html-interactive="true"
        >
          {isEditingSource ? (
            <div className="flex items-center gap-1">
              <input
                type="text"
                data-testid="raw-html-source-input"
                value={sourceDraft}
                onChange={(e) => setSourceDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    commitSourceDraft()
                  } else if (e.key === 'Escape') {
                    e.preventDefault()
                    cancelSourceEdit()
                  }
                }}
                placeholder="输入 URL 或来源说明..."
                autoFocus
                className="h-5 w-44 px-1.5 rounded border border-border bg-background text-[11px] text-foreground outline-none focus:border-primary"
              />
              <button
                type="button"
                data-testid="raw-html-save-source-btn"
                onMouseDown={(e) => e.preventDefault()}
                onClick={commitSourceDraft}
                className="p-0.5 rounded hover:bg-accent text-foreground transition-colors"
                title="保存来源"
                aria-label="保存来源"
              >
                <Check className="w-3 h-3" />
              </button>
              <button
                type="button"
                data-testid="raw-html-cancel-source-btn"
                onMouseDown={(e) => e.preventDefault()}
                onClick={cancelSourceEdit}
                className="p-0.5 rounded hover:bg-accent text-muted-foreground hover:text-foreground transition-colors"
                title="取消"
                aria-label="取消"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ) : sourceUrlAttr ? (
            <div className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-background/70 border border-border/70 max-w-full">
              {/^https?:\/\//i.test(sourceUrlAttr) ? (
                <a
                  href={sourceUrlAttr}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="raw-html-source-link"
                  className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline truncate max-w-[180px]"
                  title={sourceUrlAttr}
                  onClick={(e) => e.stopPropagation()}
                >
                  <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                  <span className="truncate">{formatSourceDisplay(sourceUrlAttr)}</span>
                </a>
              ) : (
                <span
                  data-testid="raw-html-source-text"
                  className="inline-flex items-center gap-1 text-[11px] text-foreground/80 truncate max-w-[180px]"
                  title={sourceUrlAttr}
                >
                  <Link2 className="w-2.5 h-2.5 shrink-0" />
                  <span className="truncate">{sourceUrlAttr}</span>
                </span>
              )}
              <button
                type="button"
                data-testid="raw-html-edit-source-btn"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setSourceDraft(sourceUrlAttr)
                  setIsEditingSource(true)
                }}
                className="p-0.5 rounded hover:bg-accent text-muted-foreground hover:text-foreground transition-colors shrink-0"
                title="编辑来源"
                aria-label="编辑来源"
              >
                <Pencil className="w-2.5 h-2.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              data-testid="raw-html-add-source-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setSourceDraft('')
                setIsEditingSource(true)
              }}
              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
              title="添加内容来源"
            >
              <Link2 className="w-2.5 h-2.5" />
              <span>+ 来源</span>
            </button>
          )}
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                data-testid="raw-html-export-btn"
                className="p-0.5 rounded hover:bg-accent hover:text-foreground transition-colors shrink-0"
                title="导出 HTML"
                aria-label="导出 HTML"
              >
                <Download className="w-3.5 h-3.5" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" contentEditable={false}>
              <DropdownMenuItem
                data-testid="raw-html-export-sanitized"
                onSelect={() => handleExport('sanitized')}
              >
                导出清洗后 HTML
              </DropdownMenuItem>
              <DropdownMenuItem
                data-testid="raw-html-export-raw"
                disabled={!hasRawHtml}
                onSelect={() => handleExport('raw')}
              >
                <span>导出原始 HTML</span>
                {!hasRawHtml && (
                  <span className="ml-1.5 text-[10px] text-muted-foreground">(旧块无源码)</span>
                )}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <button
            type="button"
            data-testid="raw-html-delete-btn"
            onClick={handleDelete}
            className="p-0.5 rounded hover:bg-accent hover:text-foreground transition-colors shrink-0"
            title="删除 HTML 块"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
      <div
        ref={hostRef}
        className={collapsed ? 'hidden' : 'p-3'}
        data-raw-html-host="true"
        draggable={false}
        onDragStart={(e) => e.stopPropagation()}
      />
      {isResizing && (
        <div
          contentEditable={false}
          className="pointer-events-none absolute top-1 right-2.5 z-20 px-1.5 py-0.5 rounded bg-primary text-primary-foreground font-mono text-[10px] font-semibold shadow-sm"
        >
          {Math.round(activeWidth)}%
        </div>
      )}
      <div
        contentEditable={false}
        draggable={false}
        data-raw-html-interactive="true"
        data-testid="raw-html-resize-handle"
        onPointerDown={handleResizePointerDown}
        onDoubleClick={(e) => {
          e.stopPropagation()
          updateAttributes({ width: MAX_RAW_HTML_WIDTH })
        }}
        onDragStart={(e) => e.stopPropagation()}
        title="左右拖动调整宽度（按住 Alt 取消吸附，双击恢复 100%）"
        className={`absolute top-1 bottom-1 right-0 w-2 cursor-col-resize flex items-center justify-center rounded-r transition-colors z-10 ${
          isResizing
            ? 'bg-primary/25'
            : 'opacity-0 group-hover/html:opacity-100 hover:bg-primary/15'
        }`}
      >
        <div
          className={`w-0.5 h-6 rounded-full ${
            isResizing ? 'bg-primary' : 'bg-border group-hover/html:bg-primary/60'
          }`}
        />
      </div>
    </NodeViewWrapper>
  )
}
