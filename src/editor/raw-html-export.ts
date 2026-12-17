import { getRawHtmlSummaryText, sanitizeRawHtml } from './extensions/RawHtmlBlock'

export type RawHtmlExportMode = 'sanitized' | 'raw'

export interface BuildStandaloneHtmlOptions {
  title?: string
  sourceUrl?: string
  mode?: RawHtmlExportMode
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function stripLeadingCfHtmlHeader(raw: string): string {
  const docMatch = raw.match(/<!doctype\s+html\b|<html\b/i)
  if (!docMatch || docMatch.index === undefined) return raw
  if (docMatch.index === 0) return raw

  const prefix = raw.slice(0, docMatch.index)
  const nonEmptyLines = prefix
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

  if (
    nonEmptyLines.length > 0 &&
    nonEmptyLines.every((line) => /^(Version|StartHTML|EndHTML|StartFragment|EndFragment|StartSelection|EndSelection|SourceURL):/i.test(line))
  ) {
    return raw.slice(docMatch.index)
  }

  return raw
}

export function buildStandaloneHtmlDocument(
  html: string,
  options: BuildStandaloneHtmlOptions = {}
): string {
  const mode: RawHtmlExportMode = options.mode ?? 'sanitized'
  const sourceUrl = (options.sourceUrl ?? '').trim()
  const hasHttpSource = /^https?:\/\//i.test(sourceUrl)
  const safeTitle = escapeHtmlAttr((options.title ?? '').trim() || 'HTML 块导出')
  const baseTag = hasHttpSource ? `\n  <base href="${escapeHtmlAttr(sourceUrl)}">` : ''

  if (mode === 'raw') {
    if (/<!doctype\s+html\b|<html\b/i.test(html)) {
      return stripLeadingCfHtmlHeader(html)
    }

    return [
      '<!DOCTYPE html>',
      '<html lang="zh-CN">',
      '<head>',
      '  <meta charset="UTF-8">',
      '  <meta name="viewport" content="width=device-width, initial-scale=1.0">',
      `  <title>${safeTitle}</title>${baseTag}`,
      '</head>',
      '<body>',
      html,
      '</body>',
      '</html>',
      '',
    ].join('\n')
  }

  const sanitizedBody = sanitizeRawHtml(html)

  return [
    '<!DOCTYPE html>',
    '<html lang="zh-CN">',
    '<head>',
    '  <meta charset="UTF-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1.0">',
    `  <title>${safeTitle}</title>${baseTag}`,
    '  <style>',
    '    body { max-width: 960px; margin: 24px auto; padding: 0 20px; font-family: system-ui, -apple-system, sans-serif; line-height: 1.6; color: #18181b; }',
    '    img { max-width: 100%; height: auto; }',
    '    a[href] { color: #2563eb; }',
    '    math { font-size: 1.05em; }',
    '  </style>',
    '</head>',
    '<body>',
    sanitizedBody,
    '</body>',
    '</html>',
    '',
  ].join('\n')
}

export function buildRawHtmlExportFilename(html: string, mode: RawHtmlExportMode): string {
  const summary = getRawHtmlSummaryText(html)
  const cleaned =
    summary === '（空白 HTML 块）'
      ? ''
      : summary
          .replace(/[\\/:*?"<>|\r\n]+/g, ' ')
          .trim()
          .replace(/\s+/g, '-')
          .replace(/-+/g, '-')
          .replace(/^-|-$/g, '')
          .slice(0, 32)
          .replace(/-$/g, '')

  const slug = cleaned || 'html-block'
  return `${slug}${mode === 'raw' ? '-raw' : ''}.html`
}

export function downloadHtmlFile(content: string, filename: string): void {
  const blob = new Blob([content], { type: 'text/html;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.style.display = 'none'
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}

export function exportRawHtmlBlock(
  attrs: { html?: unknown; rawHtml?: unknown; sourceUrl?: unknown },
  mode: RawHtmlExportMode
): boolean {
  const html = String(attrs.html ?? '')
  const rawHtml = String(attrs.rawHtml ?? '')
  const sourceUrl = String(attrs.sourceUrl ?? '').trim()

  if (mode === 'raw' && !rawHtml.trim()) {
    return false
  }

  const targetHtml = mode === 'raw' ? rawHtml : html
  const titleSource = html || rawHtml
  const doc = buildStandaloneHtmlDocument(targetHtml, {
    title: getRawHtmlSummaryText(titleSource),
    sourceUrl,
    mode,
  })
  const filename = buildRawHtmlExportFilename(titleSource, mode)
  downloadHtmlFile(doc, filename)
  return true
}
