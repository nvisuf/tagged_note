import type { Editor } from '@tiptap/core'
import DOMPurify from 'dompurify'

export const MIN_RAW_HTML_WIDTH = 20
export const MAX_RAW_HTML_WIDTH = 100

export function parseRawHtmlWidth(raw: string | null): number {
  if (!raw) return MAX_RAW_HTML_WIDTH
  const parsed = Number(raw)
  return Number.isFinite(parsed)
    ? Math.min(MAX_RAW_HTML_WIDTH, Math.max(MIN_RAW_HTML_WIDTH, Math.round(parsed)))
    : MAX_RAW_HTML_WIDTH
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
        ;(node as Element).setAttribute('target', '_blank')
        ;(node as Element).setAttribute('rel', 'noopener noreferrer')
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
