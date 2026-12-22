import { describe, it, expect, vi } from 'vitest'
import { render, fireEvent, act } from '@testing-library/react'
import { Editor } from '@tiptap/core'
import { EditorContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { BoxBlock, BoxDocument } from '../extensions/BoxBlock'
import { EditorOutline } from './EditorOutline'

function createOutlineTestEditor(content: string) {
  return new Editor({
    extensions: [BoxDocument, BoxBlock, StarterKit.configure({ document: false })],
    content,
  })
}

describe('EditorOutline pane scoping', () => {
  it('portals each outline into its own [data-pane-body] container with absolute positioning', () => {
    const edLeft = createOutlineTestEditor(
      '<div data-type="box-block" data-block-id="b_l"><h1>左屏标题</h1></div>'
    )
    const edRight = createOutlineTestEditor(
      '<div data-type="box-block" data-block-id="b_r"><h1>右屏标题</h1></div>'
    )

    try {
      const { getByTestId } = render(
        <div>
          <div data-testid="pane-left" data-pane-body="true" className="relative">
            <EditorContent editor={edLeft} />
            <EditorOutline
              editor={edLeft}
              showDates={true}
              showHeadings={true}
              onToggleDates={() => {}}
              onToggleHeadings={() => {}}
            />
          </div>
          <div data-testid="pane-right" data-pane-body="true" className="relative">
            <EditorContent editor={edRight} />
            <EditorOutline
              editor={edRight}
              showDates={true}
              showHeadings={true}
              onToggleDates={() => {}}
              onToggleHeadings={() => {}}
            />
          </div>
        </div>
      )

      const paneLeft = getByTestId('pane-left')
      const paneRight = getByTestId('pane-right')

      const outlineLeft = paneLeft.querySelector('[data-testid="editor-outline-root"]') as HTMLElement
      const outlineRight = paneRight.querySelector('[data-testid="editor-outline-root"]') as HTMLElement

      expect(outlineLeft).not.toBeNull()
      expect(outlineRight).not.toBeNull()
      expect(outlineLeft.className).toContain('absolute')
      expect(outlineRight.className).toContain('absolute')
      expect(outlineLeft.className).not.toContain('fixed')
      expect(outlineRight.className).not.toContain('fixed')

      // Hovering left outline only displays left document heading inside left pane
      fireEvent.mouseEnter(outlineLeft)
      expect(paneLeft.textContent).toContain('左屏标题')
      expect(paneLeft.textContent).not.toContain('右屏标题')

      // Hovering right outline only displays right document heading inside right pane
      fireEvent.mouseEnter(outlineRight)
      expect(paneRight.textContent).toContain('右屏标题')
      expect(paneRight.textContent).not.toContain('左屏标题')
    } finally {
      edLeft.destroy()
      edRight.destroy()
    }
  })

  it('ignores selection-only transactions and updates when document headings change', () => {
    const ed = createOutlineTestEditor(
      '<div data-type="box-block" data-block-id="b_1"><h1>初始标题</h1><p>正文</p></div>'
    )

    try {
      const descendantsSpy = vi.spyOn(ed.state.doc, 'descendants')
      const { getByTestId } = render(
        <div data-pane-body="true" className="relative">
          <EditorContent editor={ed} />
          <EditorOutline
            editor={ed}
            showDates={true}
            showHeadings={true}
            onToggleDates={() => {}}
            onToggleHeadings={() => {}}
          />
        </div>
      )

      const callsAfterMount = descendantsSpy.mock.calls.length

      // Selection-only transaction must NOT re-extract outline items
      act(() => {
        ed.commands.setTextSelection(3)
      })
      expect(descendantsSpy.mock.calls.length).toBe(callsAfterMount)

      // Doc-changing transaction (adding a heading) MUST update the outline
      act(() => {
        ed.commands.insertContentAt(ed.state.doc.content.size - 2, '<h2>新增标题</h2>')
      })

      const outlineRoot = getByTestId('editor-outline-root')
      fireEvent.mouseEnter(outlineRoot)
      expect(outlineRoot.textContent).toContain('初始标题')
      expect(outlineRoot.textContent).toContain('新增标题')
    } finally {
      ed.destroy()
    }
  })
})
