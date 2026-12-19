import { describe, it, expect } from 'vitest'
import { render, fireEvent } from '@testing-library/react'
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
})
