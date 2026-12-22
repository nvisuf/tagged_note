import { describe, it, expect } from 'vitest'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import Mathematics from '@tiptap/extension-mathematics'
import { BoxBlock, BoxDocument } from './BoxBlock'
import { MarkdownMathInputRules } from './MarkdownMathInputRules'

function createMathEditor() {
  return new Editor({
    extensions: [
      BoxDocument,
      BoxBlock,
      StarterKit.configure({ document: false }),
      MarkdownMathInputRules,
      Mathematics.configure({ katexOptions: { throwOnError: false } }),
    ],
    content: '<div data-type="box-block"><p></p></div>',
  })
}

function typeTextViaInputRules(editor: Editor, text: string) {
  for (const ch of text) {
    const { from, to } = editor.state.selection
    let handled = false
    editor.view.someProp('handleTextInput', (f) => {
      if (f(editor.view, from, to, ch, () => editor.state.tr.insertText(ch, from, to))) {
        handled = true
        return true
      }
      return false
    })
    if (!handled) {
      editor.view.dispatch(editor.state.tr.insertText(ch, from, to))
    }
  }
}

describe('MarkdownMathInputRules', () => {
  it('converts $$...$$ to blockMath node', () => {
    const editor = createMathEditor()
    try {
      editor.commands.setTextSelection(2)
      typeTextViaInputRules(editor, '$$a^2 + b^2 = c^2$$')

      const types: Array<{ type: string; latex?: string }> = []
      editor.state.doc.descendants((node) => {
        if (node.type.name === 'blockMath') {
          types.push({ type: 'blockMath', latex: node.attrs.latex })
        }
        return true
      })
      expect(types).toEqual([{ type: 'blockMath', latex: 'a^2 + b^2 = c^2' }])
    } finally {
      editor.destroy()
    }
  })

  it('converts $...$ to inlineMath node', () => {
    const editor = createMathEditor()
    try {
      editor.commands.setTextSelection(2)
      typeTextViaInputRules(editor, 'hello $x^2$')

      const inlineMaths: string[] = []
      editor.state.doc.descendants((node) => {
        if (node.type.name === 'inlineMath') {
          inlineMaths.push(node.attrs.latex)
        }
        return true
      })
      expect(inlineMaths).toEqual(['x^2'])
      expect(editor.state.doc.textContent).toContain('hello ')
    } finally {
      editor.destroy()
    }
  })

  it('does not falsely convert spaced currency like $100 and $200', () => {
    const editor = createMathEditor()
    try {
      editor.commands.setTextSelection(2)
      typeTextViaInputRules(editor, 'price $100 and $200')

      const inlineMaths: string[] = []
      editor.state.doc.descendants((node) => {
        if (node.type.name === 'inlineMath') {
          inlineMaths.push(node.attrs.latex)
        }
        return true
      })
      expect(inlineMaths).toEqual([])
      expect(editor.state.doc.textContent).toBe('price $100 and $200')
    } finally {
      editor.destroy()
    }
  })
})
