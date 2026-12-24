import { describe, it, expect } from 'vitest'
import { render, fireEvent, act } from '@testing-library/react'
import { Editor } from '@tiptap/core'
import { CharacterCount } from '@tiptap/extensions'
import { EditorContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { BoxBlock } from '../extensions/BoxBlock'
import { BoxTimelineDocument, DateDivider } from '../extensions/DateDivider'
import { countCharsNoSpaces, countWords } from '../word-count'
import { EditorWordCount } from './EditorWordCount'

function createTestEditor(content: any) {
  return new Editor({
    extensions: [
      BoxTimelineDocument,
      BoxBlock,
      DateDivider,
      StarterKit.configure({ document: false, trailingNode: false }),
      CharacterCount.configure({
        textCounter: countCharsNoSpaces,
        wordCounter: countWords,
      }),
    ],
    content,
  })
}

describe('EditorWordCount', () => {
  it('renders live word count, updates on doc change, shows selection ratio, and opens detail popover', () => {
    const editor = createTestEditor({
      type: 'doc',
      content: [
        {
          type: 'boxBlock',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: '你好 world' }] }],
        },
      ],
    })

    const { getByTestId, queryByTestId } = render(
      <div data-pane-body="true" className="relative">
        <EditorContent editor={editor} />
        <EditorWordCount editor={editor} />
      </div>
    )

    const pill = getByTestId('editor-word-count-pill')
    expect(pill.textContent).toBe('共 3 字')
    expect(queryByTestId('editor-word-count-popover')).not.toBeInTheDocument()

    // Update doc content live
    act(() => {
      editor.commands.insertContentAt(4, '测试')
    })
    expect(pill.textContent).toBe('共 5 字')

    // Select a slice ("你好")
    act(() => {
      editor.commands.setTextSelection({ from: 2, to: 4 })
    })
    expect(pill.textContent).toBe('已选 2 / 共 5 字')

    // Click to open detail popover
    fireEvent.click(pill)
    const popover = getByTestId('editor-word-count-popover')
    expect(popover.textContent).toContain('选中统计')
    expect(popover.textContent).toContain('全文统计')
    expect(popover.textContent).toContain('盒子数')
    expect(popover.textContent).toContain('预计阅读')

    // Escape closes pinned popover
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(queryByTestId('editor-word-count-popover')).not.toBeInTheDocument()

    editor.destroy()
  })

  it('portals each EditorWordCount into its own [data-pane-body] container', () => {
    const edLeft = createTestEditor({
      type: 'doc',
      content: [{ type: 'boxBlock', content: [{ type: 'paragraph', content: [{ type: 'text', text: '左侧' }] }] }],
    })
    const edRight = createTestEditor({
      type: 'doc',
      content: [{ type: 'boxBlock', content: [{ type: 'paragraph', content: [{ type: 'text', text: '右侧四字内容' }] }] }],
    })

    const { getByTestId } = render(
      <div>
        <div data-testid="pane-left" data-pane-body="true" className="relative">
          <EditorContent editor={edLeft} />
          <EditorWordCount editor={edLeft} />
        </div>
        <div data-testid="pane-right" data-pane-body="true" className="relative">
          <EditorContent editor={edRight} />
          <EditorWordCount editor={edRight} />
        </div>
      </div>
    )

    const leftPill = getByTestId('pane-left').querySelector('[data-testid="editor-word-count-pill"]')
    const rightPill = getByTestId('pane-right').querySelector('[data-testid="editor-word-count-pill"]')
    expect(leftPill?.textContent).toBe('共 2 字')
    expect(rightPill?.textContent).toBe('共 6 字')

    edLeft.destroy()
    edRight.destroy()
  })
})
