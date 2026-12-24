import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, fireEvent, act } from '@testing-library/react'
import { Editor } from '@tiptap/core'
import { EditorContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { normalizeLinkHref, OPEN_LINK_EDITOR_EVENT } from '../link-utils'
import { Toolbar } from './EditorToolBar'
import { LinkBubbleBar } from './LinkBubbleBar'

function createLinkEditor(content: string) {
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
    editorProps: {
      handleDOMEvents: {
        click(view, event) {
          const anchor = (event.target as HTMLElement | null)?.closest('a[href]')
          if (!anchor || !view.dom.contains(anchor)) return false
          if (event.ctrlKey || event.metaKey) {
            event.preventDefault()
            const href = anchor.getAttribute('href')
            const normalized = href ? normalizeLinkHref(href) : null
            if (normalized) {
              window.open(normalized, '_blank', 'noopener,noreferrer')
            }
            return true
          }
          event.preventDefault()
          return false
        },
      },
    },
    content,
  })
}

describe('LinkBubbleBar and Toolbar link integration', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('opens preview bar on click, supports edit and unlink, and opens on Ctrl+Click', () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
    const editor = createLinkEditor('<p>访问 <a href="https://example.com">示例网站</a> 吧</p>')

    const { getByTestId, queryByTestId } = render(
      <div>
        <EditorContent editor={editor} />
        <LinkBubbleBar editor={editor} />
      </div>
    )

    const anchor = editor.view.dom.querySelector('a[href]') as HTMLAnchorElement
    expect(anchor).not.toBeNull()

    // Normal click opens preview bubble bar without window.open
    fireEvent.click(anchor)
    expect(openSpy).not.toHaveBeenCalled()
    expect(getByTestId('link-bubble-bar')).toBeInTheDocument()
    expect(getByTestId('link-bubble-bar').textContent).toContain('https://example.com')

    // Ctrl+Click opens in new tab directly
    fireEvent.click(anchor, { ctrlKey: true })
    expect(openSpy).toHaveBeenCalledWith('https://example.com', '_blank', 'noopener,noreferrer')

    // Switch to edit mode and change href + text
    fireEvent.click(getByTestId('link-bubble-edit'))
    const urlInput = getByTestId('link-url-input') as HTMLInputElement
    const textInput = getByTestId('link-text-input') as HTMLInputElement
    fireEvent.change(urlInput, { target: { value: 'tiptap.dev' } })
    fireEvent.change(textInput, { target: { value: 'TipTap 官网' } })
    fireEvent.click(getByTestId('link-submit-btn'))

    expect(queryByTestId('link-bubble-bar')).not.toBeInTheDocument()
    expect(editor.getHTML()).toContain('href="https://tiptap.dev"')
    expect(editor.getHTML()).toContain('>TipTap 官网</a>')

    // Re-click updated anchor and unlink it
    const updatedAnchor = editor.view.dom.querySelector('a[href]') as HTMLAnchorElement
    fireEvent.click(updatedAnchor)
    fireEvent.click(getByTestId('link-bubble-unlink'))

    expect(editor.view.dom.querySelector('a[href]')).toBeNull()
    expect(editor.getText()).toContain('TipTap 官网')

    editor.destroy()
  })

  it('opens edit form via OPEN_LINK_EDITOR_EVENT (Ctrl+K) and converts selected text to link', () => {
    const editor = createLinkEditor('<p>查看官方文档</p>')
    const { getByTestId } = render(
      <div>
        <EditorContent editor={editor} />
        <LinkBubbleBar editor={editor} />
      </div>
    )

    // Select "官方文档" (pos 3..7)
    act(() => {
      editor.commands.setTextSelection({ from: 3, to: 7 })
      editor.view.dom.dispatchEvent(new CustomEvent(OPEN_LINK_EDITOR_EVENT))
    })

    const urlInput = getByTestId('link-url-input') as HTMLInputElement
    const textInput = getByTestId('link-text-input') as HTMLInputElement
    expect(textInput.value).toBe('官方文档')

    fireEvent.change(urlInput, { target: { value: 'https://tiptap.dev/docs' } })
    fireEvent.click(getByTestId('link-submit-btn'))

    expect(editor.getHTML()).toContain('href="https://tiptap.dev/docs"')
    expect(editor.getHTML()).toContain('>官方文档</a>')

    editor.destroy()
  })

  it('supports inserting and converting links from the toolbar button', () => {
    const editor = createLinkEditor('<p>文字</p>')
    const { getByTestId } = render(
      <div>
        <Toolbar editor={editor} />
        <EditorContent editor={editor} />
      </div>
    )

    // Convert selected text
    act(() => {
      editor.commands.setTextSelection({ from: 1, to: 3 })
    })
    fireEvent.click(getByTestId('toolbar-link-btn'))
    fireEvent.change(getByTestId('link-url-input'), {
      target: { value: 'https://example.org' },
    })
    fireEvent.click(getByTestId('link-submit-btn'))

    expect(editor.getHTML()).toContain('href="https://example.org"')
    expect(editor.getHTML()).toContain('>文字</a>')

    // Insert new link at collapsed cursor
    act(() => {
      editor.commands.setTextSelection(3)
    })
    fireEvent.click(getByTestId('toolbar-link-btn'))
    fireEvent.change(getByTestId('link-url-input'), {
      target: { value: 'example.net' },
    })
    fireEvent.change(getByTestId('link-text-input'), {
      target: { value: '新站点' },
    })
    fireEvent.click(getByTestId('link-submit-btn'))

    expect(editor.getHTML()).toContain('href="https://example.net"')
    expect(editor.getHTML()).toContain('>新站点</a>')

    editor.destroy()
  })
})
