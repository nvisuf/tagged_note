import { getMarkRange, type Editor } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'

export const OPEN_LINK_EDITOR_EVENT = 'tiptap:open-link-editor'

const DANGEROUS_SCHEME_REGEX = /^(?:javascript|vbscript|data):/i
const ALLOWED_SCHEME_REGEX = /^(?:https?:\/\/|mailto:|tel:|ftps?:\/\/)/i
const HAS_SCHEME_REGEX = /^[a-z][a-z0-9+.-]*:/i
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const HOST_LIKE_REGEX = /^(?:localhost(?::\d+)?|(?:[a-z0-9-]+\.)+[a-z]{2,}|(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?)(?:[/?#].*)?$/i

/**
 * Validates and normalizes a user-supplied link href.
 * Rejects dangerous protocols (javascript:, vbscript:, data:) and invalid strings.
 */
export function normalizeLinkHref(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null

  // Strip ASCII control chars and whitespace before scheme inspection
  const compactForScheme = trimmed.replace(/[\u0000-\u0020\u007F]+/g, '')
  if (!compactForScheme) return null

  if (DANGEROUS_SCHEME_REGEX.test(compactForScheme)) {
    return null
  }

  if (ALLOWED_SCHEME_REGEX.test(trimmed)) {
    if (/\s/.test(trimmed)) return null
    return trimmed
  }

  if (EMAIL_REGEX.test(trimmed)) {
    return `mailto:${trimmed}`
  }

  if (!/\s/.test(trimmed) && HOST_LIKE_REGEX.test(trimmed)) {
    return `https://${trimmed}`
  }

  if (!HAS_SCHEME_REGEX.test(trimmed)) {
    return null
  }

  // Unknown scheme
  return null
}

/**
 * Checks whether pasted plain text represents a single URL (allowing outer whitespace).
 * Stricter than normalizeLinkHref so plain words aren't misclassified as URLs on paste.
 */
export function extractSingleUrlFromText(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed || /\s/.test(trimmed)) return null

  if (/^(?:https?:\/\/|mailto:|tel:)/i.test(trimmed)) {
    return normalizeLinkHref(trimmed)
  }

  if (EMAIL_REGEX.test(trimmed)) {
    return `mailto:${trimmed}`
  }

  if (!HAS_SCHEME_REGEX.test(trimmed) && /^(?:[a-z0-9-]+\.)+[a-z]{2,}(?:[/?#].*)?$/i.test(trimmed)) {
    return normalizeLinkHref(trimmed)
  }

  return null
}

export interface ActiveLinkRange {
  from: number
  to: number
  href: string
  text: string
}

/**
 * Returns the active link mark range, href, and visible text at the current cursor/selection.
 */
export function getActiveLinkRange(editor: Editor): ActiveLinkRange | null {
  const linkType = editor.state.schema.marks.link
  if (!linkType || !editor.isActive('link')) return null

  const { state } = editor
  const { $from, from, to, empty } = state.selection

  let range = getMarkRange($from, linkType)
  if (!range && empty && $from.pos > 0) {
    const prevPos = state.doc.resolve(Math.max(0, $from.pos - 1))
    range = getMarkRange(prevPos, linkType)
  }
  if (!range && !empty) {
    // Check inside the selection start
    const innerPos = state.doc.resolve(Math.min(from + 1, to))
    range = getMarkRange(innerPos, linkType)
  }
  if (!range) return null

  let href = ''
  const attrsFromEditor = editor.getAttributes('link')
  if (typeof attrsFromEditor?.href === 'string' && attrsFromEditor.href) {
    href = attrsFromEditor.href
  } else {
    state.doc.nodesBetween(range.from, range.to, (node) => {
      if (href) return false
      const linkMark = node.marks.find((m) => m.type === linkType)
      if (linkMark && typeof linkMark.attrs?.href === 'string') {
        href = linkMark.attrs.href
        return false
      }
      return true
    })
  }

  const text = state.doc.textBetween(range.from, range.to, ' ', '')
  return { from: range.from, to: range.to, href, text }
}

export interface ApplyLinkParams {
  href: string
  text?: string
  range?: ActiveLinkRange | null
  selectionRange?: { from: number; to: number } | null
}

export type ApplyLinkResult = { ok: true; href: string } | { ok: false; error: string }

/**
 * Inserts a new link, converts selected text to a link, or updates an existing link.
 * Removes stored link mark after inserting/replacing so subsequent typing stays plain text.
 */
export function applyLinkToEditor(editor: Editor, params: ApplyLinkParams): ApplyLinkResult {
  const normalizedHref = normalizeLinkHref(params.href)
  if (!normalizedHref) {
    return { ok: false, error: '请输入有效的链接地址' }
  }

  const linkMarkType = editor.state.schema.marks.link
  if (!linkMarkType) {
    return { ok: false, error: '当前编辑器未启用超链接扩展' }
  }

  const trimmedText = (params.text ?? '').trim()

  // Branch 1: Editing an existing link
  if (params.range) {
    const { range } = params
    const nextText = trimmedText || normalizedHref
    if (nextText === range.text) {
      editor
        .chain()
        .focus()
        .setTextSelection({ from: range.from, to: range.to })
        .setLink({ href: normalizedHref })
        .setTextSelection(range.to)
        .run()
      return { ok: true, href: normalizedHref }
    }

    const { state } = editor
    const $pos = state.doc.resolve(Math.min(range.from + 1, state.doc.content.size))
    const preservedMarks = $pos.marks().filter((m) => m.type !== linkMarkType)
    const linkMark = linkMarkType.create({ href: normalizedHref })
    const textNode = state.schema.text(nextText, [...preservedMarks, linkMark])
    const tr = state.tr.replaceWith(range.from, range.to, textNode)
    const endPos = Math.min(range.from + nextText.length, tr.doc.content.size)
    tr.setSelection(TextSelection.create(tr.doc, endPos))
    tr.removeStoredMark(linkMarkType)
    editor.view.dispatch(tr)
    editor.commands.focus()
    return { ok: true, href: normalizedHref }
  }

  const selFrom = params.selectionRange?.from ?? editor.state.selection.from
  const selTo = params.selectionRange?.to ?? editor.state.selection.to

  // Branch 2: Converting selected text into a link
  if (selFrom < selTo) {
    const selectedText = editor.state.doc.textBetween(selFrom, selTo, ' ', '')
    if (!trimmedText || trimmedText === selectedText.trim()) {
      editor
        .chain()
        .focus()
        .setTextSelection({ from: selFrom, to: selTo })
        .setLink({ href: normalizedHref })
        .run()
      return { ok: true, href: normalizedHref }
    }

    const { state } = editor
    const $pos = state.doc.resolve(Math.min(selFrom + 1, state.doc.content.size))
    const preservedMarks = $pos.marks().filter((m) => m.type !== linkMarkType)
    const linkMark = linkMarkType.create({ href: normalizedHref })
    const textNode = state.schema.text(trimmedText, [...preservedMarks, linkMark])
    const tr = state.tr.replaceWith(selFrom, selTo, textNode)
    const endPos = Math.min(selFrom + trimmedText.length, tr.doc.content.size)
    tr.setSelection(TextSelection.create(tr.doc, endPos))
    tr.removeStoredMark(linkMarkType)
    editor.view.dispatch(tr)
    editor.commands.focus()
    return { ok: true, href: normalizedHref }
  }

  // Branch 3: Inserting a new link at collapsed cursor
  const insertPos = Math.max(0, Math.min(selFrom, editor.state.doc.content.size))
  const displayText = trimmedText || normalizedHref
  const { state } = editor
  const $pos = state.doc.resolve(insertPos)
  const baseMarks = (state.storedMarks ?? $pos.marks()).filter((m) => m.type !== linkMarkType)
  const linkMark = linkMarkType.create({ href: normalizedHref })
  const textNode = state.schema.text(displayText, [...baseMarks, linkMark])
  const tr = state.tr.insert(insertPos, textNode)
  const endPos = Math.min(insertPos + displayText.length, tr.doc.content.size)
  tr.setSelection(TextSelection.create(tr.doc, endPos))
  tr.removeStoredMark(linkMarkType)
  editor.view.dispatch(tr)
  editor.commands.focus()
  return { ok: true, href: normalizedHref }
}
