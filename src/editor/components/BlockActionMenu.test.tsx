import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createSqliteAdapter } from '../../db/sqlite-adapter'
import { BlockRepository } from '../../db/repositories/block-repo'
import { DocumentRepository } from '../../db/repositories/document-repo'
import { TagRepository } from '../../db/repositories/tag-repo'
import { TiptapEditorView } from '../../views/tiptap-editor/TiptapEditorView'
import { getRegisteredEditor } from '../editor-registry'

function makeRect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    x: left,
    y: top,
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    toJSON: () => ({}),
  } as DOMRect
}

describe('BlockActionMenu & InnerBlockDragHandle positioning regression', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('keeps inner drag handle and menu anchor at the target block when changing backgroundColor and portals the color submenu', async () => {
    const db = await createSqliteAdapter({ inMemory: true })
    const docRepo = new DocumentRepository(db)
    const blockRepo = new BlockRepository(db)
    const tagRepo = new TagRepository(db)

    docRepo.createDocument({ id: 'doc_bg_anchor', title: '调色板锚点测试' })
    blockRepo.createBlock({
      id: 'b_bg_1',
      document_id: 'doc_bg_anchor',
      type: 'boxBlock',
      content_json: JSON.stringify({
        type: 'boxBlock',
        attrs: { width: 100, collapsed: false },
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: '第一段' }] },
          { type: 'paragraph', content: [{ type: 'text', text: '第二段' }] },
        ],
      }),
      content_text: '第一段\n第二段',
      sort_order: 'a0',
    })

    const { container } = render(
      <TiptapEditorView
        documentId="doc_bg_anchor"
        documentTitle="调色板锚点测试"
        docRepo={docRepo}
        blockRepo={blockRepo}
        tagRepo={tagRepo}
      />
    )

    await waitFor(() => {
      expect(screen.getByText('第二段')).toBeInTheDocument()
    })

    const editorDom = container.querySelector('.ProseMirror') as HTMLElement
    const innerHandleWrapper = container.querySelector('.box-inner-drag-handle') as HTMLElement
    const customHandle = container.querySelector('.custom-drag-handle') as HTMLElement
    const paragraphs = Array.from(editorDom.querySelectorAll('p'))
    expect(paragraphs.find((p) => p.textContent === '第二段')).toBeTruthy()
    expect(innerHandleWrapper).toBeTruthy()
    expect(customHandle).toBeTruthy()

    // Mock geometry by element semantics so recreated <p> nodes after setNodeMarkup keep their rect
    const origGetBoundingClientRect = HTMLElement.prototype.getBoundingClientRect
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement
    ) {
      if (this === editorDom.firstElementChild || this.classList.contains('box-block-shell')) {
        return makeRect(10, 80, 500, 300)
      }
      if (this.tagName === 'P' && this.textContent === '第一段') {
        return makeRect(40, 100, 420, 28)
      }
      if (this.tagName === 'P' && this.textContent === '第二段') {
        return makeRect(40, 260, 420, 28)
      }
      if (this.classList.contains('custom-drag-handle')) {
        return makeRect(24, 260, 14, 14)
      }
      return origGetBoundingClientRect.call(this)
    })

    const editorId = editorDom.getAttribute('data-editor-id')!
    const entry = getRegisteredEditor(editorId)
    expect(entry).toBeDefined()
    const editor = entry!.editor

    let secondParaPos = -1
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'paragraph' && node.textContent === '第二段') {
        secondParaPos = pos
        return false
      }
      return true
    })
    expect(secondParaPos).toBeGreaterThan(0)

    // Seed DragHandlePlugin's internal currentNodePos by simulating a mousemove over secondP
    const origPosAtCoords = editor.view.posAtCoords.bind(editor.view)
    vi.spyOn(editor.view, 'posAtCoords').mockImplementation((coords) => {
      if (coords.top >= 250) {
        return { pos: secondParaPos + 1, inside: secondParaPos }
      }
      return origPosAtCoords(coords)
    })
    const origRaf = window.requestAnimationFrame
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(performance.now())
      return 1
    })

    act(() => {
      fireEvent.mouseMove(editorDom, { clientX: 60, clientY: 270 })
    })

    // Restore rAF after mousemove seed
    window.requestAnimationFrame = origRaf

    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
      await new Promise((r) => setTimeout(r, 20))
    })

    // Before opening menu, inner drag handle should be positioned near secondP (260px)
    expect(parseFloat(innerHandleWrapper.style.top || '0')).toBeGreaterThan(200)

    // Spy on transactions to verify hideDragHandle fires on menu close after doc change
    const hideMetaEvents: boolean[] = []
    editor.on('transaction', ({ transaction }) => {
      if (transaction.getMeta('hideDragHandle')) {
        hideMetaEvents.push(true)
      }
    })

    // Open menu via real pointer click on .custom-drag-handle (freezes menuAnchor from its rect)
    // jsdom lacks PointerEvent, so use MouseEvent with pointerdown/pointerup types to preserve button/coords.
    act(() => {
      customHandle.dispatchEvent(
        new MouseEvent('pointerdown', {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: 30,
          clientY: 266,
        })
      )
      customHandle.dispatchEvent(
        new MouseEvent('pointerup', {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: 30,
          clientY: 266,
        })
      )
    })

    await waitFor(() => {
      expect(screen.getByText('背景颜色')).toBeInTheDocument()
    })

    // Trigger anchor should be frozen with position: fixed matching .custom-drag-handle rect
    const triggerSpan = customHandle.parentElement?.querySelector(
      '[data-slot="dropdown-menu-trigger"]'
    ) as HTMLElement
    expect(triggerSpan).toBeTruthy()
    expect(triggerSpan.style.position).toBe('fixed')
    expect(triggerSpan.style.left).toBe('24px')
    expect(triggerSpan.style.top).toBe('260px')
    expect(triggerSpan.style.width).toBe('14px')
    expect(triggerSpan.style.height).toBe('14px')

    // Open the 背景颜色 submenu
    const bgSubTrigger = screen.getByText('背景颜色').closest('[role="menuitem"]') as HTMLElement
    fireEvent.pointerMove(bgSubTrigger)
    fireEvent.click(bgSubTrigger)

    const subContent = await waitFor(() => {
      const el = document.querySelector('[data-slot="dropdown-menu-sub-content"]') as HTMLElement | null
      expect(el).not.toBeNull()
      return el!
    })
    const mainContent = document.querySelector('[data-slot="dropdown-menu-content"]') as HTMLElement
    expect(mainContent).toBeTruthy()

    // DropdownMenuSubContent must be portaled to document.body, NOT nested inside DropdownMenuContent
    expect(mainContent.contains(subContent)).toBe(false)
    expect(document.body.contains(subContent)).toBe(true)

    // Change background color twice (mimicking dragging the color picker slider / repeated setNodeMarkup)
    act(() => {
      editor.commands.setNodeBackgroundColorAtPos(secondParaPos, 'rgba(59, 130, 246, 0.22)')
    })
    act(() => {
      editor.commands.setNodeBackgroundColorAtPos(secondParaPos, 'rgba(239, 68, 68, 0.22)')
    })

    // Wait for floating-ui computePosition promise to settle
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
      await new Promise((r) => setTimeout(r, 20))
    })

    // Inner drag handle must NOT have jumped to the outer box top (80px); it stays near secondP (260px)
    const updatedTop = parseFloat(innerHandleWrapper.style.top || '0')
    expect(updatedTop).toBe(260)

    // Trigger anchor must still be frozen at (24, 260)
    expect(triggerSpan.style.position).toBe('fixed')
    expect(triggerSpan.style.left).toBe('24px')
    expect(triggerSpan.style.top).toBe('260px')

    // Closing the menu after a doc change while locked must emit hideDragHandle
    fireEvent.keyDown(subContent, { key: 'Escape' })
    await waitFor(() => {
      expect(hideMetaEvents.length).toBeGreaterThan(0)
    })
  })
})
