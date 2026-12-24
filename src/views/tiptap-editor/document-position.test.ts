import { describe, it, expect, beforeEach } from 'vitest'
import {
  captureViewportAnchor,
  clearDocumentPosition,
  computeRestoredScrollTop,
  DOCUMENT_POSITIONS_STORAGE_KEY,
  findEditorScrollContainer,
  loadSavedDocumentPosition,
  MAX_DOC_POSITIONS,
  MAX_TAB_POSITIONS,
  saveDocumentPosition,
} from './document-position'

describe('document-position storage & viewport anchors', () => {
  beforeEach(() => {
    localStorage.clear()
    document.body.innerHTML = ''
  })

  it('saves, loads, and clears document positions', () => {
    saveDocumentPosition('doc_1', {
      scrollTop: 320.6,
      anchorBlockId: 'b_10',
      anchorOffsetTop: -12.4,
      selection: { anchor: 5, head: 9 },
      updatedAt: 1000,
    })

    expect(loadSavedDocumentPosition('doc_1')).toEqual({
      scrollTop: 321,
      anchorBlockId: 'b_10',
      anchorOffsetTop: -12,
      selection: { anchor: 5, head: 9 },
      updatedAt: 1000,
    })

    clearDocumentPosition('doc_1')
    expect(loadSavedDocumentPosition('doc_1')).toBeNull()
  })

  it('normalizes block-relative selection offsets while keeping legacy { anchor, head } compatible', () => {
    saveDocumentPosition('doc_rel', {
      scrollTop: 200,
      anchorBlockId: 'b_2',
      anchorOffsetTop: 4,
      selection: {
        anchor: 24,
        head: 28,
        blockId: 'b_2',
        anchorOffsetInBlock: 3.6,
        headOffsetInBlock: 7.2,
      },
      updatedAt: 1000,
    })

    expect(loadSavedDocumentPosition('doc_rel')?.selection).toEqual({
      anchor: 24,
      head: 28,
      blockId: 'b_2',
      anchorOffsetInBlock: 4,
      headOffsetInBlock: 7,
    })

    // Cross-block head offset (null) and invalid numeric offsets normalize cleanly to null
    saveDocumentPosition('doc_cross', {
      scrollTop: 200,
      anchorBlockId: 'b_2',
      anchorOffsetTop: 0,
      selection: {
        anchor: 24,
        head: 60,
        blockId: 'b_2',
        anchorOffsetInBlock: -5,
        headOffsetInBlock: Number.NaN,
      },
      updatedAt: 1001,
    })

    expect(loadSavedDocumentPosition('doc_cross')?.selection).toEqual({
      anchor: 24,
      head: 60,
      blockId: 'b_2',
      anchorOffsetInBlock: 0,
      headOffsetInBlock: null,
    })

    // Legacy { anchor, head } without blockId stays valid
    localStorage.setItem(
      DOCUMENT_POSITIONS_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        byDoc: {
          doc_legacy: {
            scrollTop: 80,
            anchorBlockId: null,
            anchorOffsetTop: 0,
            selection: { anchor: 3, head: 3 },
            updatedAt: 500,
          },
        },
        byTab: {},
      })
    )
    expect(loadSavedDocumentPosition('doc_legacy')?.selection).toEqual({
      anchor: 3,
      head: 3,
    })
  })

  it('prefers matching tabId record and falls back to byDoc when tabId is missing or mismatched', () => {
    saveDocumentPosition(
      'doc_shared',
      {
        scrollTop: 150,
        anchorBlockId: 'b_1',
        anchorOffsetTop: 10,
        selection: { anchor: 2, head: 2 },
        updatedAt: 1000,
      },
      'tab_a'
    )
    saveDocumentPosition(
      'doc_shared',
      {
        scrollTop: 640,
        anchorBlockId: 'b_9',
        anchorOffsetTop: -8,
        selection: { anchor: 40, head: 40 },
        updatedAt: 2000,
      },
      'tab_b'
    )

    // Each tab keeps its own position for the same document
    expect(loadSavedDocumentPosition('doc_shared', 'tab_a')?.scrollTop).toBe(150)
    expect(loadSavedDocumentPosition('doc_shared', 'tab_b')?.scrollTop).toBe(640)

    // Opening in a new tab falls back to the latest document position (tab_b)
    expect(loadSavedDocumentPosition('doc_shared', 'tab_new')?.scrollTop).toBe(640)
    expect(loadSavedDocumentPosition('doc_shared')?.scrollTop).toBe(640)

    // If tab_a was later used for another doc, asking for doc_shared falls back to byDoc
    saveDocumentPosition(
      'doc_other',
      {
        scrollTop: 50,
        anchorBlockId: null,
        anchorOffsetTop: 0,
        selection: null,
        updatedAt: 3000,
      },
      'tab_a'
    )
    expect(loadSavedDocumentPosition('doc_shared', 'tab_a')?.scrollTop).toBe(640)
    expect(loadSavedDocumentPosition('doc_other', 'tab_a')?.scrollTop).toBe(50)

    // Clearing a document also clears its matching tab entries
    clearDocumentPosition('doc_shared')
    expect(loadSavedDocumentPosition('doc_shared', 'tab_b')).toBeNull()
    expect(loadSavedDocumentPosition('doc_other', 'tab_a')?.scrollTop).toBe(50)
  })

  it('handles corrupted localStorage JSON gracefully', () => {
    localStorage.setItem(DOCUMENT_POSITIONS_STORAGE_KEY, '{not valid json')
    expect(loadSavedDocumentPosition('doc_1')).toBeNull()

    saveDocumentPosition('doc_1', {
      scrollTop: 100,
      anchorBlockId: null,
      anchorOffsetTop: 0,
      selection: null,
      updatedAt: 123,
    })
    expect(loadSavedDocumentPosition('doc_1')?.scrollTop).toBe(100)

    localStorage.setItem(DOCUMENT_POSITIONS_STORAGE_KEY, JSON.stringify({ version: 99, byDoc: {} }))
    expect(loadSavedDocumentPosition('doc_1')).toBeNull()
  })

  it('prunes old doc and tab records by updatedAt LRU limits', () => {
    for (let i = 0; i < MAX_DOC_POSITIONS + 5; i++) {
      saveDocumentPosition(`doc_${i}`, {
        scrollTop: i + 10,
        anchorBlockId: null,
        anchorOffsetTop: 0,
        selection: null,
        updatedAt: i + 1,
      })
    }
    expect(loadSavedDocumentPosition('doc_0')).toBeNull()
    expect(loadSavedDocumentPosition('doc_4')).toBeNull()
    expect(loadSavedDocumentPosition('doc_5')?.scrollTop).toBe(15)
    expect(loadSavedDocumentPosition(`doc_${MAX_DOC_POSITIONS + 4}`)).not.toBeNull()

    for (let i = 0; i < MAX_TAB_POSITIONS + 5; i++) {
      saveDocumentPosition(
        'doc_shared',
        {
          scrollTop: i + 100,
          anchorBlockId: null,
          anchorOffsetTop: 0,
          selection: null,
          updatedAt: 10000 + i,
        },
        `tab_${i}`
      )
    }
    const raw = JSON.parse(localStorage.getItem(DOCUMENT_POSITIONS_STORAGE_KEY) || '{}')
    expect(Object.keys(raw.byTab)).toHaveLength(MAX_TAB_POSITIONS)
    expect(raw.byTab['tab_0']).toBeUndefined()
    expect(raw.byTab[`tab_${MAX_TAB_POSITIONS + 4}`]).toBeDefined()
  })

  it('finds [data-pane-scroll="true"] first and falls back to overflow-y auto without requiring overflow', () => {
    const paneScroller = document.createElement('main')
    paneScroller.setAttribute('data-pane-scroll', 'true')
    const inner = document.createElement('div')
    inner.style.overflowY = 'auto'
    const surface = document.createElement('div')
    inner.appendChild(surface)
    paneScroller.appendChild(inner)
    document.body.appendChild(paneScroller)

    expect(findEditorScrollContainer(surface)).toBe(paneScroller)

    // Without data-pane-scroll, falls back to overflow-y: auto even when scrollHeight <= clientHeight
    paneScroller.removeAttribute('data-pane-scroll')
    Object.defineProperty(inner, 'scrollHeight', { value: 100, configurable: true })
    Object.defineProperty(inner, 'clientHeight', { value: 500, configurable: true })
    expect(findEditorScrollContainer(surface)).toBe(inner)
  })

  it('captures viewport anchor, resets to 0 near top, aligns block after layout shift, and falls back when anchor is missing', () => {
    const container = document.createElement('div')
    container.setAttribute('data-pane-scroll', 'true')
    container.style.overflowY = 'auto'
    const surface = document.createElement('div')
    container.appendChild(surface)
    document.body.appendChild(container)

    let scrollTopVal = 0
    Object.defineProperty(container, 'scrollTop', {
      configurable: true,
      get: () => scrollTopVal,
      set: (v: number) => {
        scrollTopVal = v
      },
    })
    container.getBoundingClientRect = () =>
      ({ top: 40, bottom: 540, left: 0, right: 800, width: 800, height: 500 }) as DOMRect

    const b1 = document.createElement('div')
    b1.setAttribute('data-type', 'box-block')
    b1.setAttribute('data-block-id', 'block_1')
    b1.getBoundingClientRect = () =>
      ({ top: -100, bottom: 20, left: 0, right: 800, width: 800, height: 120 }) as DOMRect

    const b2 = document.createElement('div')
    b2.setAttribute('data-type', 'box-block')
    b2.setAttribute('data-block-id', 'block_2')
    let b2Top = 32
    b2.getBoundingClientRect = () =>
      ({ top: b2Top, bottom: b2Top + 150, left: 0, right: 800, width: 800, height: 150 }) as DOMRect

    const b3 = document.createElement('div')
    b3.setAttribute('data-type', 'box-block')
    b3.setAttribute('data-block-id', 'block_3')
    b3.getBoundingClientRect = () =>
      ({ top: 190, bottom: 350, left: 0, right: 800, width: 800, height: 160 }) as DOMRect

    surface.appendChild(b1)
    surface.appendChild(b2)
    surface.appendChild(b3)

    // Near top (<= 2) snaps to zero
    scrollTopVal = 2
    expect(captureViewportAnchor(container, surface)).toEqual({
      scrollTop: 0,
      anchorBlockId: null,
      anchorOffsetTop: 0,
    })

    // Scrolled down picks block closest to container top (40)
    scrollTopVal = 300
    const captured = captureViewportAnchor(container, surface)
    expect(captured).toEqual({
      scrollTop: 300,
      anchorBlockId: 'block_2',
      anchorOffsetTop: -8,
    })

    // Simulate image above block_2 expanding by +140px
    b2Top = 32 + 140
    const restored = computeRestoredScrollTop(container, surface, {
      ...captured,
      selection: null,
      updatedAt: 1,
    })
    // elTopInScroll = (172 - 40) + 300 = 432; minus anchorOffsetTop (-8) => 440
    expect(restored).toBe(440)

    // If anchor block was deleted, fall back to saved scrollTop
    expect(
      computeRestoredScrollTop(container, surface, {
        scrollTop: 300,
        anchorBlockId: 'deleted_block',
        anchorOffsetTop: -8,
        selection: null,
        updatedAt: 1,
      })
    ).toBe(300)

    // Saved scrollTop <= 0 always returns 0
    expect(
      computeRestoredScrollTop(container, surface, {
        scrollTop: 0,
        anchorBlockId: 'block_2',
        anchorOffsetTop: -8,
        selection: null,
        updatedAt: 1,
      })
    ).toBe(0)
  })
})
