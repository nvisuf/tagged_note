import { describe, it, expect } from 'vitest'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import {
  applyLinkToEditor,
  extractSingleUrlFromText,
  getActiveLinkRange,
  normalizeLinkHref,
} from './link-utils'

function createLinkTestEditor(content: any) {
  return new Editor({
    extensions: [
      StarterKit.configure({
        link: {
          openOnClick: false,
          autolink: true,
          linkOnPaste: true,
          markdownLinks: true,
          defaultProtocol: 'https',
        },
      }),
    ],
    content,
  })
}

describe('link-utils', () => {
  it('normalizes valid URLs, bare domains, and emails while blocking dangerous schemes', () => {
    expect(normalizeLinkHref('https://tiptap.dev')).toBe('https://tiptap.dev')
    expect(normalizeLinkHref('http://example.com/a?b=1')).toBe('http://example.com/a?b=1')
    expect(normalizeLinkHref('  example.com/docs  ')).toBe('https://example.com/docs')
    expect(normalizeLinkHref('user@example.com')).toBe('mailto:user@example.com')
    expect(normalizeLinkHref('mailto:a@b.com')).toBe('mailto:a@b.com')
    expect(normalizeLinkHref('tel:+8613800138000')).toBe('tel:+8613800138000')
    expect(normalizeLinkHref('localhost:5173/path')).toBe('https://localhost:5173/path')

    expect(normalizeLinkHref('')).toBeNull()
    expect(normalizeLinkHref('   ')).toBeNull()
    expect(normalizeLinkHref('javascript:alert(1)')).toBeNull()
    expect(normalizeLinkHref('  JaVaScRiPt:alert(1)')).toBeNull()
    expect(normalizeLinkHref('vbscript:msgbox(1)')).toBeNull()
    expect(normalizeLinkHref('data:text/html,<script>alert(1)</script>')).toBeNull()
    expect(normalizeLinkHref('not a url')).toBeNull()
    expect(normalizeLinkHref('ftp')).toBeNull()
  })

  it('extractSingleUrlFromText accepts padded URLs and rejects sentences', () => {
    expect(extractSingleUrlFromText('  https://example.com/foo  ')).toBe('https://example.com/foo')
    expect(extractSingleUrlFromText('example.com')).toBe('https://example.com')
    expect(extractSingleUrlFromText('hello world')).toBeNull()
    expect(extractSingleUrlFromText('visit https://example.com now')).toBeNull()
    expect(extractSingleUrlFromText('plainword')).toBeNull()
  })

  it('inserts a link at collapsed cursor without leaving sticky stored link mark', () => {
    const editor = createLinkTestEditor('<p>你好</p>')
    editor.commands.setTextSelection(3)

    const result = applyLinkToEditor(editor, {
      href: 'tiptap.dev',
      text: '官方文档',
    })
    expect(result).toEqual({ ok: true, href: 'https://tiptap.dev' })
    expect(editor.getHTML()).toContain('<a ')
    expect(editor.getHTML()).toContain('href="https://tiptap.dev"')
    expect(editor.getHTML()).toContain('>官方文档</a>')

    // Stored marks should NOT keep link mark so subsequent typing is plain text
    const storedMarks = editor.state.storedMarks ?? []
    expect(storedMarks.some((m) => m.type.name === 'link')).toBe(false)

    // Inserting plain text after should not be linked
    editor.commands.insertContent('后续文字')
    expect(editor.getHTML()).toContain('</a>后续文字')

    editor.destroy()
  })

  it('inserts raw URL as text when display text is omitted', () => {
    const editor = createLinkTestEditor('<p></p>')
    const result = applyLinkToEditor(editor, { href: 'https://example.com' })
    expect(result.ok).toBe(true)
    expect(editor.getHTML()).toContain('>https://example.com</a>')
    editor.destroy()
  })

  it('converts selected text to hyperlink and supports editing href and text', () => {
    const editor = createLinkTestEditor('<p>点击这里查看</p>')
    // "这里" is at pos 3..5
    editor.commands.setTextSelection({ from: 3, to: 5 })
    const res1 = applyLinkToEditor(editor, { href: 'https://example.com', text: '这里' })
    expect(res1.ok).toBe(true)
    expect(editor.getHTML()).toContain('>这里</a>')

    // Cursor inside link -> getActiveLinkRange finds it
    editor.commands.setTextSelection(4)
    const active = getActiveLinkRange(editor)
    expect(active).not.toBeNull()
    expect(active?.href).toBe('https://example.com')
    expect(active?.text).toBe('这里')

    // Update both href and text
    const res2 = applyLinkToEditor(editor, {
      href: 'https://tiptap.dev',
      text: '新链接',
      range: active,
    })
    expect(res2.ok).toBe(true)
    expect(editor.getHTML()).toContain('href="https://tiptap.dev"')
    expect(editor.getHTML()).toContain('>新链接</a>')
    expect(editor.getHTML()).not.toContain('example.com')

    // Invalid href returns error
    const res3 = applyLinkToEditor(editor, { href: 'javascript:alert(1)' })
    expect(res3.ok).toBe(false)

    editor.destroy()
  })
})
