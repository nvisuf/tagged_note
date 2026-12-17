import { useEffect, useRef } from 'react'
import { Node, mergeAttributes, type Editor } from '@tiptap/core'
import { ReactNodeViewRenderer, NodeViewWrapper, type NodeViewProps } from '@tiptap/react'
import DOMPurify from 'dompurify'
import { Trash2 } from 'lucide-react'

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    rawHtmlBlock: {
      insertRawHtmlBlock: (html: string) => ReturnType
    }
  }
}

let svgUseHookRegistered = false

function ensureSvgUseHook(): void {
  if (svgUseHookRegistered) return
  svgUseHookRegistered = true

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
}

export function sanitizeRawHtml(html: string): string {
  ensureSvgUseHook()
  const withoutAnnotations = html.replace(
    /<annotation(?:-xml)?\b[^>]*>[\s\S]*?<\/annotation(?:-xml)?>/gi,
    ''
  )
  return DOMPurify.sanitize(withoutAnnotations, {
    USE_PROFILES: { html: true, svg: true, svgFilters: true, mathMl: true },
    ADD_TAGS: ['use'],
    ADD_ATTR: ['xlink:href', 'href'],
    FORCE_BODY: true,
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed'],
  })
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
  ':host { all: initial; display: block; font-family: inherit; color: inherit; } .raw-html-editable { outline: none; min-height: 1.5em; cursor: text; } img { max-width: 100%; height: auto; vertical-align: middle; } math { font-size: 1.05em; }'

const RawHtmlNodeView: React.FC<NodeViewProps> = ({
  node,
  selected,
  deleteNode,
  updateAttributes,
}) => {
  const hostRef = useRef<HTMLDivElement>(null)
  const lastSavedHtmlRef = useRef<string | null>(null)
  const updateAttributesRef = useRef(updateAttributes)
  updateAttributesRef.current = updateAttributes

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

    const attrHtml = String(node.attrs.html ?? '')
    if (attrHtml !== lastSavedHtmlRef.current) {
      editableEl.innerHTML = sanitizeRawHtml(attrHtml)
      lastSavedHtmlRef.current = attrHtml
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

    const handleInput = () => {
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer)
      }
      debounceTimer = window.setTimeout(commitChanges, 300)
    }

    const handleBlur = () => {
      commitChanges()
    }

    editableEl.addEventListener('input', handleInput)
    editableEl.addEventListener('blur', handleBlur)

    return () => {
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer)
      }
      editableEl.removeEventListener('input', handleInput)
      editableEl.removeEventListener('blur', handleBlur)
    }
  }, [node.attrs.html])

  return (
    <NodeViewWrapper
      className={`my-2 rounded-lg border bg-background/60 overflow-hidden transition-colors ${selected ? 'border-primary ring-2 ring-primary/20' : 'border-border'
        }`}
      contentEditable={false}
      data-testid="raw-html-block"
    >
      <div className="flex items-center justify-between px-3 py-1 bg-muted/50 border-b border-border text-xs text-muted-foreground select-none">
        <span>HTML 块（点击可直接编辑）</span>
        <button
          type="button"
          onClick={() => deleteNode()}
          className="p-0.5 rounded hover:bg-accent hover:text-foreground transition-colors"
          title="删除 HTML 块"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>
      <div
        ref={hostRef}
        className="p-3"
        data-raw-html-host="true"
        draggable={false}
        onDragStart={(e) => e.stopPropagation()}
      />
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
    }
  },

  parseHTML() {
    return [
      {
        tag: 'div[data-type="raw-html-block"]',
        getAttrs: (el) => ({
          html: (el as HTMLElement).getAttribute('data-html') || '',
        }),
      },
    ]
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes({
        'data-type': 'raw-html-block',
        'data-html': HTMLAttributes.html,
      }),
    ]
  },

  addNodeView() {
    return ReactNodeViewRenderer(RawHtmlNodeView, {
      stopEvent: ({ event }) => {
        const target = event.target as HTMLElement | null
        return Boolean(target?.closest?.('[data-raw-html-host="true"]'))
      },
    })
  },

  addCommands() {
    return {
      insertRawHtmlBlock:
        (html: string) =>
          ({ commands }) => {
            return commands.insertContent({
              type: this.name,
              attrs: { html: sanitizeRawHtml(html) },
            })
          },
    }
  },

  addKeyboardShortcuts() {
    return {
      'Mod-Shift-h': () => {
        void pasteHtmlBlockFromClipboard(this.editor)
        return true
      },
    }
  },
})
