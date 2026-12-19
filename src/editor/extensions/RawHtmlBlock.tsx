import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Node, mergeAttributes, type Editor } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { GapCursor } from '@tiptap/pm/gapcursor'
import {
  NodeSelection,
  TextSelection,
  type EditorState,
  type Selection,
} from '@tiptap/pm/state'
import { ReactNodeViewRenderer, NodeViewWrapper, type NodeViewProps } from '@tiptap/react'
import DOMPurify from 'dompurify'
import { Check, ChevronDown, ChevronRight, Download, ExternalLink, Link2, Pencil, Trash2, X } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { snapBoxWidth } from './BoxBlock'
import { exportRawHtmlBlock } from '../raw-html-export'

const MIN_RAW_HTML_WIDTH = 20
const MAX_RAW_HTML_WIDTH = 100

function parseRawHtmlWidth(raw: string | null): number {
  if (!raw) return MAX_RAW_HTML_WIDTH
  const parsed = Number(raw)
  return Number.isFinite(parsed)
    ? Math.min(MAX_RAW_HTML_WIDTH, Math.max(MIN_RAW_HTML_WIDTH, Math.round(parsed)))
    : MAX_RAW_HTML_WIDTH
}

function resolveRawHtmlBlockPos(
  state: EditorState,
  pos?: number
): { pos: number; node: ProseMirrorNode } | null {
  let targetPos: number | null = typeof pos === 'number' ? pos : null
  if (
    targetPos === null &&
    state.selection instanceof NodeSelection &&
    state.selection.node.type.name === 'rawHtmlBlock'
  ) {
    targetPos = state.selection.from
  }
  if (targetPos === null || targetPos < 0 || targetPos >= state.doc.content.size) {
    return null
  }
  const node = state.doc.nodeAt(targetPos)
  if (!node || node.type.name !== 'rawHtmlBlock') {
    return null
  }
  return { pos: targetPos, node }
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    rawHtmlBlock: {
      insertRawHtmlBlock: (html: string, sourceUrl?: string) => ReturnType
      exitRawHtmlBlockToParent: (pos?: number) => ReturnType
      insertSiblingBoxAfterRawHtml: (pos?: number) => ReturnType
      deleteRawHtmlBlockAt: (pos?: number) => ReturnType
    }
  }
}

let sanitizeHooksRegistered = false

function ensureSanitizeHooks(): void {
  if (sanitizeHooksRegistered) return
  sanitizeHooksRegistered = true

  DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
    if (
      'tagName' in node &&
      typeof node.tagName === 'string' &&
      node.tagName.toLowerCase() === 'use' &&
      (data.attrName === 'href' || data.attrName === 'xlink:href')
    ) {
      if (!data.attrValue.startsWith('#')) {
        data.keepAttr = false
      }
    }
  })

  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (
      'tagName' in node &&
      typeof node.tagName === 'string' &&
      node.tagName.toLowerCase() === 'a'
    ) {
      const href = (node as Element).getAttribute('href')?.trim() || ''
      if (/^https?:\/\//i.test(href)) {
        ; (node as Element).setAttribute('target', '_blank')
          ; (node as Element).setAttribute('rel', 'noopener noreferrer')
      }
    }
  })
}

export function sanitizeRawHtml(html: string): string {
  ensureSanitizeHooks()
  const withoutAnnotations = html.replace(
    /<annotation(?:-xml)?\b[^>]*>[\s\S]*?<\/annotation(?:-xml)?>/gi,
    ''
  )
  return DOMPurify.sanitize(withoutAnnotations, {
    USE_PROFILES: { html: true, svg: true, svgFilters: true, mathMl: true },
    ADD_TAGS: ['use'],
    ADD_ATTR: ['xlink:href', 'href', 'target', 'rel', 'title'],
    FORCE_BODY: true,
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed'],
  })
}

export function getRawHtmlSummaryText(html: string): string {
  const plain = html
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!plain) return '（空白 HTML 块）'
  return plain.length > 80 ? `${plain.slice(0, 80)}...` : plain
}

/** 从原始剪贴板 HTML（CF_HTML 头、注释、base/canonical 元数据）中尽力提取来源 URL。 */
export function extractSourceUrlFromRawHtml(rawHtml: string): string {
  if (!rawHtml) return ''

  const cfMatch = rawHtml.match(/^\s*SourceURL:(https?:\/\/[^\s\r\n<>"']+)/im)
  if (cfMatch?.[1]) return cfMatch[1].trim()

  const commentMatch = rawHtml.match(/<!--\s*SourceURL:\s*(https?:\/\/[^\s>]+)\s*-->/i)
  if (commentMatch?.[1]) return commentMatch[1].trim()

  const baseMatch = rawHtml.match(/<base\b[^>]*\bhref=["'](https?:\/\/[^"']+)["'][^>]*>/i)
  if (baseMatch?.[1]) return baseMatch[1].trim()

  const canonicalHrefFirst = rawHtml.match(
    /<link\b[^>]*\bhref=["'](https?:\/\/[^"']+)["'][^>]*\brel=["']canonical["'][^>]*>/i
  )
  if (canonicalHrefFirst?.[1]) return canonicalHrefFirst[1].trim()

  const canonicalRelFirst = rawHtml.match(
    /<link\b[^>]*\brel=["']canonical["'][^>]*\bhref=["'](https?:\/\/[^"']+)["'][^>]*>/i
  )
  if (canonicalRelFirst?.[1]) return canonicalRelFirst[1].trim()

  return ''
}

export function formatSourceDisplay(source: string): string {
  const trimmed = source.trim()
  if (!trimmed) return ''
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed)
      const path = url.pathname && url.pathname !== '/' ? url.pathname : ''
      const shortPath = path.length > 24 ? `${path.slice(0, 24)}...` : path
      return `${url.hostname}${shortPath}`
    } catch {
      return trimmed
    }
  }
  return trimmed
}

async function readBlobText(blob: Blob): Promise<string> {
  if (typeof blob.text === 'function') {
    return blob.text()
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
    reader.onerror = () => reject(reader.error)
    reader.readAsText(blob)
  })
}

export async function pasteHtmlBlockFromClipboard(
  editor: Editor
): Promise<{ ok: boolean; reason?: string }> {
  if (typeof navigator === 'undefined' || !navigator.clipboard) {
    return { ok: false, reason: '无法读取剪贴板，请允许浏览器剪贴板权限' }
  }

  let content = ''

  try {
    if (typeof navigator.clipboard.read === 'function') {
      const items = await navigator.clipboard.read()
      for (const item of items) {
        if (item.types.includes('text/html')) {
          const blob = await item.getType('text/html')
          content = await readBlobText(blob)
          if (content.trim()) break
        }
      }

      if (!content.trim()) {
        for (const item of items) {
          if (item.types.includes('text/plain')) {
            const blob = await item.getType('text/plain')
            content = await readBlobText(blob)
            if (content.trim()) break
          }
        }
      }
    } else if (typeof navigator.clipboard.readText === 'function') {
      content = await navigator.clipboard.readText()
    } else {
      return { ok: false, reason: '无法读取剪贴板，请允许浏览器剪贴板权限' }
    }
  } catch {
    return { ok: false, reason: '无法读取剪贴板，请允许浏览器剪贴板权限' }
  }

  if (!content.trim()) {
    return { ok: false, reason: '剪贴板为空' }
  }

  editor.chain().focus().insertRawHtmlBlock(content).run()
  return { ok: true }
}

const SHADOW_RESET_CSS =
  ':host { all: initial; display: block; font-family: inherit; color: inherit; } .raw-html-editable { outline: none; min-height: 1.5em; cursor: text; } a[href] { color: #3b82f6; text-decoration: underline; cursor: pointer; } a[href]:hover { opacity: 0.85; } img { max-width: 100%; height: auto; vertical-align: middle; } math { font-size: 1.05em; }'

const RawHtmlNodeView: React.FC<NodeViewProps> = ({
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
  const cleanupResizeRef = useRef<(() => void) | null>(null)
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
  const [previewWidth, setPreviewWidth] = useState<number | null>(null)
  const [isResizing, setIsResizing] = useState(false)
  const activeWidth = previewWidth ?? attrWidth

  const [isEditingSource, setIsEditingSource] = useState(false)
  const [sourceDraft, setSourceDraft] = useState(sourceUrlAttr)

  useLayoutEffect(() => {
    const wrapper = wrapperRef.current
    if (!wrapper) return
    const outer = wrapper.parentElement
    if (outer && outer.classList.contains('react-renderer')) {
      outer.style.width = `${activeWidth}%`
      outer.style.flex = `0 0 ${activeWidth}%`
      outer.style.boxSizing = 'border-box'
      outer.style.minWidth = '0'
    }
  }, [activeWidth])

  useEffect(() => {
    return () => {
      cleanupResizeRef.current?.()
    }
  }, [])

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

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()

    const wrapper = wrapperRef.current
    if (!wrapper) return
    const outer = wrapper.parentElement
    const rowContainer = outer?.classList.contains('react-renderer')
      ? outer.parentElement
      : outer
    const containerWidth = rowContainer?.getBoundingClientRect().width ?? 0
    if (containerWidth <= 0) return

    cleanupResizeRef.current?.()

    const startX = e.clientX
    const startWidth = attrWidth
    let latestWidth = startWidth

    setIsResizing(true)
    setPreviewWidth(startWidth)

    const onPointerMove = (moveEvent: PointerEvent) => {
      const deltaPercent = ((moveEvent.clientX - startX) / containerWidth) * 100
      const nextWidth = snapBoxWidth(startWidth + deltaPercent, moveEvent.altKey)
      latestWidth = nextWidth
      setPreviewWidth(nextWidth)
    }

    const finish = () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
      cleanupResizeRef.current = null
      setIsResizing(false)
      setPreviewWidth(null)
      if (latestWidth !== attrWidth) {
        updateAttributes({ width: latestWidth })
      }
    }

    cleanupResizeRef.current = () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
    }

    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
  }

  return (
    <NodeViewWrapper
      ref={wrapperRef}
      className={`group/html relative my-2 w-full box-border rounded-lg border bg-background/60 overflow-hidden transition-colors ${isResizing || selected ? 'border-primary ring-2 ring-primary/20' : 'border-border'
        }`}
      contentEditable={false}
      data-testid="raw-html-block"
      data-width={String(activeWidth)}
    >
      <div
        className={`flex items-center justify-between gap-2 px-2.5 py-1 bg-muted/50 text-xs text-muted-foreground select-none ${collapsed ? '' : 'border-b border-border'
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
        className={`absolute top-1 bottom-1 right-0 w-2 cursor-col-resize flex items-center justify-center rounded-r transition-colors z-10 ${isResizing
            ? 'bg-primary/25'
            : 'opacity-0 group-hover/html:opacity-100 hover:bg-primary/15'
          }`}
      >
        <div
          className={`w-0.5 h-6 rounded-full ${isResizing ? 'bg-primary' : 'bg-border group-hover/html:bg-primary/60'
            }`}
        />
      </div>
    </NodeViewWrapper>
  )
}

export const RawHtmlBlock = Node.create({
  name: 'rawHtmlBlock',
  group: 'block',
  atom: true,
  draggable: false,

  addAttributes() {
    return {
      html: { default: '' },
      rawHtml: { default: '' },
      collapsed: { default: false },
      sourceUrl: { default: '' },
      width: {
        default: MAX_RAW_HTML_WIDTH,
        parseHTML: (element) => parseRawHtmlWidth(element.getAttribute('data-width')),
      },
    }
  },

  parseHTML() {
    return [
      {
        tag: 'div[data-type="raw-html-block"]',
        getAttrs: (el) => ({
          html: (el as HTMLElement).getAttribute('data-html') || '',
          rawHtml: (el as HTMLElement).getAttribute('data-raw-html') || '',
          collapsed: (el as HTMLElement).getAttribute('data-collapsed') === 'true',
          sourceUrl: (el as HTMLElement).getAttribute('data-source-url') || '',
          width: parseRawHtmlWidth((el as HTMLElement).getAttribute('data-width')),
        }),
      },
    ]
  },

  renderHTML({ HTMLAttributes }) {
    const sourceUrl = String(HTMLAttributes.sourceUrl ?? '').trim()
    const rawHtml = String(HTMLAttributes.rawHtml ?? '')
    const width =
      typeof HTMLAttributes.width === 'number'
        ? HTMLAttributes.width
        : Number(HTMLAttributes.width) || MAX_RAW_HTML_WIDTH
    return [
      'div',
      mergeAttributes({
        'data-type': 'raw-html-block',
        'data-html': HTMLAttributes.html,
        ...(rawHtml ? { 'data-raw-html': rawHtml } : {}),
        ...(HTMLAttributes.collapsed ? { 'data-collapsed': 'true' } : {}),
        ...(sourceUrl ? { 'data-source-url': sourceUrl } : {}),
        ...(width !== MAX_RAW_HTML_WIDTH ? { 'data-width': String(width) } : {}),
      }),
    ]
  },

  addNodeView() {
    return ReactNodeViewRenderer(RawHtmlNodeView, {
      stopEvent: ({ event }) => {
        const target = event.target as HTMLElement | null
        return Boolean(
          target?.closest?.('[data-raw-html-host="true"], [data-raw-html-interactive="true"]')
        )
      },
    })
  },

  addCommands() {
    return {
      insertRawHtmlBlock:
        (html: string, sourceUrl?: string) =>
          ({ commands }) => {
            const resolvedSource = (sourceUrl ?? extractSourceUrlFromRawHtml(html)).trim()
            return commands.insertContent({
              type: this.name,
              attrs: {
                html: sanitizeRawHtml(html),
                rawHtml: html,
                collapsed: false,
                sourceUrl: resolvedSource,
              },
            })
          },

      exitRawHtmlBlockToParent:
        (pos?: number) =>
          ({ state, tr, dispatch }) => {
            const resolved = resolveRawHtmlBlockPos(state, pos)
            if (!resolved) return false

            const paragraphType = state.schema.nodes.paragraph
            if (!paragraphType) return false

            const afterPos = resolved.pos + resolved.node.nodeSize
            const $after = state.doc.resolve(afterPos)
            const nextNode = $after.nodeAfter

            if (dispatch) {
              if (nextNode && nextNode.type.name === 'paragraph' && nextNode.content.size === 0) {
                tr.setSelection(TextSelection.create(tr.doc, afterPos + 1))
              } else {
                tr.insert(afterPos, paragraphType.create())
                tr.setSelection(TextSelection.create(tr.doc, afterPos + 1))
              }
              dispatch(tr.scrollIntoView())
            }
            return true
          },

      insertSiblingBoxAfterRawHtml:
        (pos?: number) =>
          ({ state, tr, commands }) => {
            const resolved = resolveRawHtmlBlockPos(state, pos)
            if (!resolved) return false

            if (!state.schema.nodes.boxBlock) {
              return commands.exitRawHtmlBlockToParent(resolved.pos)
            }

            const afterPos = resolved.pos + resolved.node.nodeSize
            const $after = tr.doc.resolve(afterPos)
            const nextSelection = $after.nodeAfter?.isTextblock
              ? TextSelection.create(tr.doc, afterPos + 1)
              : new GapCursor($after)
            tr.setSelection(nextSelection)
            return commands.insertSiblingBox()
          },

      deleteRawHtmlBlockAt:
        (pos?: number) =>
          ({ state, tr, dispatch }) => {
            const resolved = resolveRawHtmlBlockPos(state, pos)
            if (!resolved) return false

            const { pos: targetPos, node } = resolved
            const paragraphType = state.schema.nodes.paragraph
            const $pos = state.doc.resolve(targetPos)
            const parentDepth = $pos.depth
            const parentNode = $pos.node(parentDepth)

            if (parentNode.childCount === 1) {
              if (!paragraphType) return false
              if (dispatch) {
                tr.replaceWith(targetPos, targetPos + node.nodeSize, paragraphType.create())
                tr.setSelection(TextSelection.create(tr.doc, targetPos + 1))
                dispatch(tr.scrollIntoView())
              }
              return true
            }

            if (dispatch) {
              const parentStart = parentDepth === 0 ? 0 : $pos.start(parentDepth)
              const parentEndAfterDelete =
                (parentDepth === 0 ? state.doc.content.size : $pos.end(parentDepth)) -
                node.nodeSize

              tr.delete(targetPos, targetPos + node.nodeSize)

              const clampedPos = Math.min(Math.max(targetPos, parentStart), parentEndAfterDelete)
              const $clamped = tr.doc.resolve(clampedPos)

              let nextSelection: Selection
              const nearBack = TextSelection.near($clamped, -1)
              if (
                nearBack.$from.pos >= parentStart &&
                nearBack.$from.pos <= parentEndAfterDelete
              ) {
                nextSelection = nearBack
              } else {
                const nearForward = TextSelection.near($clamped, 1)
                if (
                  nearForward.$from.pos >= parentStart &&
                  nearForward.$from.pos <= parentEndAfterDelete
                ) {
                  nextSelection = nearForward
                } else if (
                  (GapCursor as unknown as { valid?: ($pos: typeof $clamped) => boolean }).valid?.(
                    $clamped
                  )
                ) {
                  nextSelection = new GapCursor($clamped)
                } else {
                  nextSelection = nearBack
                }
              }

              tr.setSelection(nextSelection)
              dispatch(tr.scrollIntoView())
            }
            return true
          },
    }
  },

  addKeyboardShortcuts() {
    return {
      'Mod-Shift-h': () => {
        void pasteHtmlBlockFromClipboard(this.editor)
        return true
      },
      'Alt-Enter': () => this.editor.commands.exitRawHtmlBlockToParent(),
      'Mod-Enter': () => {
        const { selection } = this.editor.state
        if (selection instanceof NodeSelection && selection.node.type.name === 'rawHtmlBlock') {
          return this.editor.commands.insertSiblingBoxAfterRawHtml(selection.from)
        }
        return false
      },
      Backspace: () => {
        const { selection } = this.editor.state
        if (selection instanceof NodeSelection && selection.node.type.name === 'rawHtmlBlock') {
          return this.editor.commands.deleteRawHtmlBlockAt(selection.from)
        }
        if (
          selection instanceof GapCursor &&
          selection.$from.nodeBefore?.type.name === 'rawHtmlBlock'
        ) {
          return this.editor.commands.deleteRawHtmlBlockAt(
            selection.$from.pos - selection.$from.nodeBefore.nodeSize
          )
        }
        return false
      },
      Delete: () => {
        const { selection } = this.editor.state
        if (selection instanceof NodeSelection && selection.node.type.name === 'rawHtmlBlock') {
          return this.editor.commands.deleteRawHtmlBlockAt(selection.from)
        }
        if (
          selection instanceof GapCursor &&
          selection.$from.nodeAfter?.type.name === 'rawHtmlBlock'
        ) {
          return this.editor.commands.deleteRawHtmlBlockAt(selection.$from.pos)
        }
        return false
      },
    }
  },
})
