import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import Mathematics from '@tiptap/extension-mathematics'
import { BoxBlock, BoxDocument } from './BoxBlock'
import { ImeInputRuleFix } from './ImeInputRuleFix'
import { MarkdownMathInputRules } from './MarkdownMathInputRules'

function createImeEditor() {
  return new Editor({
    extensions: [
      BoxDocument,
      BoxBlock,
      StarterKit.configure({ document: false }),
      ImeInputRuleFix,
      MarkdownMathInputRules,
      Mathematics.configure({ katexOptions: { throwOnError: false } }),
    ],
    content: '<div data-type="box-block"><p></p></div>',
  })
}

describe('ImeInputRuleFix', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('triggers Heading input rule when IME text flushes 20ms after compositionend', () => {
    const editor = createImeEditor()
    try {
      editor.commands.setTextSelection(2)
      editor.view.dom.dispatchEvent(new Event('compositionstart', { bubbles: true }))
      editor.view.dom.dispatchEvent(new Event('compositionend', { bubbles: true }))

      // Simulate prosemirror-view's 20ms DOMObserver flush arriving after Tiptap's 0ms check
      vi.advanceTimersByTime(20)
      editor.view.dispatch(editor.state.tr.insertText('# '))

      vi.advanceTimersByTime(40)
      let headingLevel: number | null = null
      editor.state.doc.descendants((node) => {
        if (node.type.name === 'heading') headingLevel = node.attrs.level
        return true
      })
      expect(headingLevel).toBe(1)
    } finally {
      editor.destroy()
    }
  })

  it('triggers blockMath input rule when $$...$$ flushes after compositionend', () => {
    const editor = createImeEditor()
    try {
      editor.commands.setTextSelection(2)
      editor.view.dom.dispatchEvent(new Event('compositionstart', { bubbles: true }))
      editor.view.dom.dispatchEvent(new Event('compositionend', { bubbles: true }))

      vi.advanceTimersByTime(20)
      editor.view.dispatch(editor.state.tr.insertText('$$x^2$$'))

      vi.advanceTimersByTime(40)
      const blockMaths: string[] = []
      editor.state.doc.descendants((node) => {
        if (node.type.name === 'blockMath') blockMaths.push(node.attrs.latex)
        return true
      })
      expect(blockMaths).toEqual(['x^2'])
    } finally {
      editor.destroy()
    }
  })

  it('does not spuriously trigger input rules outside the IME window', () => {
    const editor = createImeEditor()
    try {
      editor.commands.setTextSelection(2)
      editor.view.dispatch(editor.state.tr.insertText('# '))
      vi.advanceTimersByTime(100)

      let foundHeading = false
      editor.state.doc.descendants((node) => {
        if (node.type.name === 'heading') foundHeading = true
        return true
      })
      expect(foundHeading).toBe(false)
      expect(editor.state.doc.textContent).toBe('# ')
    } finally {
      editor.destroy()
    }
  })
})
