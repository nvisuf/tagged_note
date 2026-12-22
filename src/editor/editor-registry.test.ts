import { describe, it, expect, beforeEach } from 'vitest'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { BlockMetadata } from './extensions/block-metadata'
import { BoxBlock, BoxDocument } from './extensions/BoxBlock'
import { AssetFileBlock } from './extensions/AssetFileBlock'
import {
  broadcastDocumentTransaction,
  buildCrossEditorDragPayload,
  cleanupAfterCrossEditorDrop,
  clearActiveCrossEditorDrag,
  clearCrossEditorTransfersForTest,
  getActiveCrossEditorDrag,
  getRegisteredEditor,
  parseCrossEditorDragPayload,
  registerEditor,
  setActiveCrossEditorDrag,
  transferCrossEditorDrop,
  transferSameDocumentDrop,
  tryLinkedRedo,
  tryLinkedUndo,
  unregisterEditor,
} from './editor-registry'
import { extractAssetRefsFromContentJson } from '../db/backfill-assets'
import type { BlockTagValue } from '../types/domain'

function createTestEditor(content: string) {
  return new Editor({
    extensions: [
      BoxDocument,
      BoxBlock,
      AssetFileBlock,
      StarterKit.configure({ document: false }),
      BlockMetadata.configure({ types: ['boxBlock'] }),
    ],
    content,
  })
}

describe('editor-registry & cross-pane drag and drop', () => {
  beforeEach(() => {
    clearActiveCrossEditorDrag()
    clearCrossEditorTransfersForTest()
    unregisterEditor('ed_src')
    unregisterEditor('ed_dst')
  })

  it('registers, retrieves, and unregisters editor entries and active drag state', () => {
    const ed = createTestEditor('<div data-type="box-block" data-block-id="b_1"><p>hi</p></div>')
    try {
      registerEditor('ed_src', {
        editor: ed,
        documentId: 'doc_1',
        getBlockValuesMap: () => ({}),
      })
      expect(getRegisteredEditor('ed_src')?.documentId).toBe('doc_1')

      const payload = buildCrossEditorDragPayload({
        sourceEditorId: 'ed_src',
        sourceDocumentId: 'doc_1',
        sourcePos: 0,
        node: ed.state.doc.child(0),
      })
      setActiveCrossEditorDrag(payload)
      expect(getActiveCrossEditorDrag()?.sourceBlockId).toBe('b_1')

      const parsed = parseCrossEditorDragPayload(JSON.stringify(payload))
      expect(parsed?.kind).toBe('boxBlock')
      expect(parsed?.sourceDocumentId).toBe('doc_1')
      expect(parseCrossEditorDragPayload('not-json')).toBeNull()

      clearActiveCrossEditorDrag()
      expect(getActiveCrossEditorDrag()).toBeNull()
      unregisterEditor('ed_src')
      expect(getRegisteredEditor('ed_src')).toBeUndefined()
    } finally {
      ed.destroy()
    }
  })

  it('moves a tagged boxBlock across editors preserving timestamps and values without leaking tags', () => {
    const src = createTestEditor(`
      <div data-type="box-block" data-block-id="b_stay"><p>留在源文档</p></div>
      <div
        data-type="box-block"
        data-block-id="b_move"
        data-created-at="1700000010000"
        data-custom-created-at="1699990000000"
        data-custom-created-at-has-time="false"
        data-timestamp-source="manual"
        data-tags='["tag_move"]'
        data-tag-instances='[{"instanceId":"","tagId":"tag_move"}]'
      >
        <p>跨屏移动盒子</p>
      </div>
    `)
    const dst = createTestEditor(`
      <div data-type="box-block" data-block-id="b_dst_1"><p>目标盒</p></div>
    `)

    try {
      const srcPos = src.state.doc.child(0).nodeSize
      const srcValues: Record<string, BlockTagValue[]> = {
        b_move: [
          {
            block_id: 'b_move',
            tag_id: 'tag_move',
            property_id: 'prop_1',
            val_json: JSON.stringify('重要'),
          },
        ],
      }

      const payload = buildCrossEditorDragPayload({
        sourceEditorId: 'ed_src',
        sourceDocumentId: 'doc_src',
        sourcePos: srcPos,
        node: src.state.doc.child(1),
        blockValuesMap: srcValues,
      })

      const res = transferCrossEditorDrop({
        sourceEditor: src,
        targetEditor: dst,
        payload,
        isCopy: false,
        boxPlacement: { targetPos: 0, placement: 'before' },
        now: 1780000000000,
      })

      expect(res.inserted).toBe(true)
      expect(res.removedSource).toBe(true)

      // Source box removed, no tag leak to b_stay
      expect(src.state.doc.childCount).toBe(1)
      expect(src.state.doc.child(0).attrs.blockId).toBe('b_stay')
      expect(src.state.doc.child(0).attrs.tags).toEqual([])

      // Target box placed before b_dst_1 with fresh ID and preserved timestamps/tags
      expect(dst.state.doc.childCount).toBe(2)
      const movedBox = dst.state.doc.child(0)
      expect(movedBox.textContent).toBe('跨屏移动盒子')
      expect(movedBox.attrs.blockId).not.toBe('b_move')
      expect(movedBox.attrs.createdAt).toBe(1700000010000)
      expect(movedBox.attrs.customCreatedAt).toBe(1699990000000)
      expect(movedBox.attrs.customCreatedAtHasTime).toBe(false)
      expect(movedBox.attrs.timestampSource).toBe('manual')
      expect(movedBox.attrs.tags).toEqual(['tag_move'])
      expect(res.newTagValues[0].block_id).toBe(movedBox.attrs.blockId)

      // Both editors can independently undo
      expect(src.commands.undo()).toBe(true)
      expect(src.state.doc.childCount).toBe(2)
      expect(dst.commands.undo()).toBe(true)
      expect(dst.state.doc.childCount).toBe(1)
    } finally {
      src.destroy()
      dst.destroy()
    }
  })

  it('copies a boxBlock across editors when isCopy is true without touching source', () => {
    const src = createTestEditor(`
      <div
        data-type="box-block"
        data-block-id="b_copy"
        data-created-at="1700000000000"
      >
        <p>复制内容</p>
      </div>
    `)
    const dst = createTestEditor(`
      <div data-type="box-block" data-block-id="b_dst"><p>目标</p></div>
    `)

    try {
      const payload = buildCrossEditorDragPayload({
        sourceEditorId: 'ed_src',
        sourceDocumentId: 'doc_src',
        sourcePos: 0,
        node: src.state.doc.child(0),
      })

      const copyNow = 1790000000000
      const res = transferCrossEditorDrop({
        sourceEditor: src,
        targetEditor: dst,
        payload,
        isCopy: true,
        boxPlacement: { targetPos: 0, placement: 'after' },
        now: copyNow,
      })

      expect(res.inserted).toBe(true)
      expect(res.removedSource).toBe(false)
      expect(src.state.doc.childCount).toBe(1)
      expect(src.state.doc.child(0).attrs.blockId).toBe('b_copy')

      expect(dst.state.doc.childCount).toBe(2)
      const copiedBox = dst.state.doc.child(1)
      expect(copiedBox.attrs.blockId).not.toBe('b_copy')
      expect(copiedBox.attrs.createdAt).toBe(copyNow)
    } finally {
      src.destroy()
      dst.destroy()
    }
  })

  it('moves an inner block across editors and leaves an empty paragraph if it was the sole child', () => {
    const src = createTestEditor(`
      <div data-type="box-block" data-block-id="b_src_only">
        <p>唯一内层段落</p>
      </div>
    `)
    const dst = createTestEditor(`
      <div data-type="box-block" data-block-id="b_dst_box">
        <p>已有段落</p>
      </div>
    `)

    try {
      const payload = buildCrossEditorDragPayload({
        sourceEditorId: 'ed_src',
        sourceDocumentId: 'doc_src',
        sourcePos: 1,
        node: src.state.doc.child(0).child(0),
      })
      expect(payload.kind).toBe('block')

      const res = transferCrossEditorDrop({
        sourceEditor: src,
        targetEditor: dst,
        payload,
        isCopy: false,
        dropPos: 2,
      })

      expect(res.inserted).toBe(true)
      expect(res.removedSource).toBe(true)

      // Source box remains valid with an empty placeholder paragraph
      expect(src.state.doc.child(0).childCount).toBe(1)
      expect(src.state.doc.child(0).firstChild?.type.name).toBe('paragraph')
      expect(src.state.doc.child(0).firstChild?.textContent).toBe('')

      // Target box now holds both paragraphs (dropPos: 2 is start of '已有段落', so dropPoint inserts before it)
      expect(dst.state.doc.child(0).childCount).toBe(2)
      expect(dst.state.doc.child(0).child(0).textContent).toBe('唯一内层段落')
      expect(dst.state.doc.child(0).child(1).textContent).toBe('已有段落')
    } finally {
      src.destroy()
      dst.destroy()
    }
  })

  it('serializes AssetFileBlock and extracts attachment asset refs for SQLite tracking', () => {
    const ed = createTestEditor(`
      <div data-type="box-block" data-block-id="b_file">
        <div
          data-asset-file="true"
          data-asset-id="asset_pdf_1"
          data-name="design-spec.pdf"
          data-ext="pdf"
          data-mime-type="application/pdf"
          data-size-bytes="2048"
          data-asset-kind="document"
          data-src="/api/fs-file?assetId=asset_pdf_1"
        >design-spec.pdf</div>
      </div>
    `)

    try {
      const fileNode = ed.state.doc.child(0).firstChild!
      expect(fileNode.type.name).toBe('assetFile')
      expect(fileNode.attrs.assetId).toBe('asset_pdf_1')
      expect(fileNode.attrs.name).toBe('design-spec.pdf')
      expect(fileNode.attrs.sizeBytes).toBe(2048)

      const contentJson = JSON.stringify(ed.state.doc.child(0).toJSON())
      const refs = extractAssetRefsFromContentJson(contentJson)
      expect(refs).toEqual([
        {
          kind: 'assetId',
          assetId: 'asset_pdf_1',
          src: '/api/fs-file?assetId=asset_pdf_1',
          role: 'attachment',
        },
      ])
    } finally {
      ed.destroy()
    }
  })

  it('undoes and redoes a cross-editor boxBlock move across BOTH editors in one step', () => {
    const src = createTestEditor(`
      <div data-type="box-block" data-block-id="b_keep"><p>保留</p></div>
      <div data-type="box-block" data-block-id="b_moved" data-tags='["tag_a"]'><p>待移动盒子</p></div>
    `)
    const dst = createTestEditor(`
      <div data-type="box-block" data-block-id="b_dst"><p>目标盒</p></div>
    `)

    try {
      registerEditor('ed_src', { editor: src, documentId: 'doc_src', getBlockValuesMap: () => ({}) })
      registerEditor('ed_dst', { editor: dst, documentId: 'doc_dst', getBlockValuesMap: () => ({}) })

      const srcPos = src.state.doc.child(0).nodeSize
      const payload = buildCrossEditorDragPayload({
        sourceEditorId: 'ed_src',
        sourceDocumentId: 'doc_src',
        sourcePos: srcPos,
        node: src.state.doc.child(1),
      })

      const res = transferCrossEditorDrop({
        sourceEditor: src,
        targetEditor: dst,
        targetEditorId: 'ed_dst',
        payload,
        isCopy: false,
        boxPlacement: { targetPos: 0, placement: 'after' },
      })
      expect(res.inserted).toBe(true)
      expect(res.removedSource).toBe(true)
      expect(src.state.doc.childCount).toBe(1)
      expect(dst.state.doc.childCount).toBe(2)

      // One linked undo from target restores BOTH editors
      expect(tryLinkedUndo('ed_dst')).toBe(true)
      expect(src.state.doc.childCount).toBe(2)
      expect(src.state.doc.child(1).textContent).toBe('待移动盒子')
      expect(dst.state.doc.childCount).toBe(1)

      // One linked redo from target re-applies to BOTH editors
      expect(tryLinkedRedo('ed_dst')).toBe(true)
      expect(src.state.doc.childCount).toBe(1)
      expect(dst.state.doc.childCount).toBe(2)
      expect(dst.state.doc.child(1).textContent).toBe('待移动盒子')
    } finally {
      src.destroy()
      dst.destroy()
    }
  })

  it('undoes a cross-editor inner block move from source side, and refuses when histories diverge', () => {
    const src = createTestEditor(`
      <div data-type="box-block" data-block-id="b_s">
        <p>第一段</p>
        <p>跨屏段落</p>
      </div>
    `)
    const dst = createTestEditor(`
      <div data-type="box-block" data-block-id="b_d">
        <p>目标段落</p>
      </div>
    `)

    try {
      registerEditor('ed_src', { editor: src, documentId: 'doc_s', getBlockValuesMap: () => ({}) })
      registerEditor('ed_dst', { editor: dst, documentId: 'doc_d', getBlockValuesMap: () => ({}) })

      const secondParaPos = 1 + src.state.doc.child(0).child(0).nodeSize
      const payload = buildCrossEditorDragPayload({
        sourceEditorId: 'ed_src',
        sourceDocumentId: 'doc_s',
        sourcePos: secondParaPos,
        node: src.state.doc.child(0).child(1),
      })

      transferCrossEditorDrop({
        sourceEditor: src,
        targetEditor: dst,
        targetEditorId: 'ed_dst',
        payload,
        isCopy: false,
        dropPos: 2,
      })

      expect(src.state.doc.child(0).childCount).toBe(1)
      expect(dst.state.doc.child(0).childCount).toBe(2)

      // Linked undo triggered from source side restores both
      expect(tryLinkedUndo('ed_src')).toBe(true)
      expect(src.state.doc.child(0).childCount).toBe(2)
      expect(dst.state.doc.child(0).childCount).toBe(1)

      // Redo and then diverge source editor -> linked undo refuses safely
      expect(tryLinkedRedo('ed_src')).toBe(true)
      src.commands.insertContentAt(2, '新输入')
      expect(tryLinkedUndo('ed_dst')).toBe(false)
    } finally {
      src.destroy()
      dst.destroy()
    }
  })

  it('cleans up leftover dropcursor elements, dragging state, and data-drop-position across editors', () => {
    const src = createTestEditor('<div data-type="box-block" data-block-id="b_c1"><p>A</p></div>')
    const dst = createTestEditor('<div data-type="box-block" data-block-id="b_c2"><p>B</p></div>')
    const host = document.createElement('div')
    host.appendChild(src.view.dom)
    host.appendChild(dst.view.dom)
    document.body.appendChild(host)
    Object.defineProperty(src.view.dom, 'offsetParent', { value: host, configurable: true })
    Object.defineProperty(dst.view.dom, 'offsetParent', { value: host, configurable: true })

    try {
      registerEditor('ed_src', { editor: src, documentId: 'doc_1', getBlockValuesMap: () => ({}) })
      registerEditor('ed_dst', { editor: dst, documentId: 'doc_2', getBlockValuesMap: () => ({}) })

      const cursor = document.createElement('div')
      cursor.className = 'prosemirror-dropcursor-block'
      host.appendChild(cursor)

      ;(src.view as unknown as { dragging?: unknown }).dragging = { move: true }
      dst.view.dom.firstElementChild?.setAttribute('data-drop-position', 'after')

      let dragLeaveFired = false
      src.view.dom.addEventListener('dragleave', () => {
        dragLeaveFired = true
      })

      cleanupAfterCrossEditorDrop(src, dst)

      expect((src.view as unknown as { dragging?: unknown }).dragging).toBeNull()
      expect(dst.view.dom.querySelectorAll('[data-drop-position]')).toHaveLength(0)
      expect(host.querySelectorAll('.prosemirror-dropcursor-block')).toHaveLength(0)
      expect(dragLeaveFired).toBe(true)
    } finally {
      src.destroy()
      dst.destroy()
      host.remove()
    }
  })

  it('routes same-document dual-open cross-pane box and inner-block drags atomically preserving blockId and exact drop position', () => {
    const html = `
      <div data-type="box-block" data-block-id="b_1"><p>Box1-P1</p><p>Box1-P2</p></div>
      <div data-type="box-block" data-block-id="b_2"><p>Box2-P1</p></div>
    `
    const paneL = createTestEditor(html)
    const paneR = createTestEditor(html)

    try {
      // Wire peer sync like TiptapEditorView
      paneL.on('transaction', ({ transaction }) =>
        broadcastDocumentTransaction('ed_src', 'doc_same', transaction)
      )
      paneR.on('transaction', ({ transaction }) =>
        broadcastDocumentTransaction('ed_dst', 'doc_same', transaction)
      )
      registerEditor('ed_src', { editor: paneL, documentId: 'doc_same', getBlockValuesMap: () => ({}) })
      registerEditor('ed_dst', { editor: paneR, documentId: 'doc_same', getBlockValuesMap: () => ({}) })

      // Drag box b_1 from left pane AFTER box b_2 on right pane
      const box1Payload = buildCrossEditorDragPayload({
        sourceEditorId: 'ed_src',
        sourceDocumentId: 'doc_same',
        sourcePos: 0,
        node: paneL.state.doc.child(0),
      })
      const box2Pos = paneR.state.doc.child(0).nodeSize
      const boxMove = transferSameDocumentDrop({
        editor: paneR,
        sourceEditor: paneL,
        payload: box1Payload,
        isCopy: false,
        boxPlacement: { targetPos: box2Pos, placement: 'after' },
      })
      expect(boxMove.moved).toBe(true)
      expect(paneR.state.doc.child(0).attrs.blockId).toBe('b_2')
      expect(paneR.state.doc.child(1).attrs.blockId).toBe('b_1')
      expect(paneL.state.doc.child(0).attrs.blockId).toBe('b_2')
      expect(paneL.state.doc.child(1).attrs.blockId).toBe('b_1')

      // Drag inner block Box1-P2 from left pane to before Box2-P1 on right pane
      const b1Start = paneL.state.doc.child(0).nodeSize
      const b1p1Size = paneL.state.doc.child(1).child(0).nodeSize
      const p2Pos = b1Start + 1 + b1p1Size
      const p2Payload = buildCrossEditorDragPayload({
        sourceEditorId: 'ed_src',
        sourceDocumentId: 'doc_same',
        sourcePos: p2Pos,
        node: paneL.state.doc.child(1).child(1),
      })
      const blockMove = transferSameDocumentDrop({
        editor: paneR,
        sourceEditor: paneL,
        payload: p2Payload,
        isCopy: false,
        dropPos: 2, // Inside Box2-P1 near start -> dropPoint places before Box2-P1
      })
      expect(blockMove.moved).toBe(true)
      expect(paneR.state.doc.child(0).childCount).toBe(2)
      expect(paneR.state.doc.child(0).child(0).textContent).toBe('Box1-P2')
      expect(paneR.state.doc.child(0).child(1).textContent).toBe('Box2-P1')
      expect(paneL.state.doc.child(0).child(0).textContent).toBe('Box1-P2')
      expect(paneL.state.doc.child(0).child(1).textContent).toBe('Box2-P1')
    } finally {
      paneL.destroy()
      paneR.destroy()
    }
  })

  it('supports mode: "sync" for cross-document box drop without removing source and stamps syncGroupId on source', () => {
    const src = createTestEditor(`
      <div
        data-type="box-block"
        data-block-id="b_sync_src"
        data-tags='["tag_s"]'
      ><p>Sync me</p></div>
    `)
    const dst = createTestEditor(`
      <div data-type="box-block" data-block-id="b_sync_dst"><p>Target</p></div>
    `)

    try {
      const payload = buildCrossEditorDragPayload({
        sourceEditorId: 'ed_src',
        sourceDocumentId: 'doc_src',
        sourcePos: 0,
        node: src.state.doc.child(0),
        blockValuesMap: {
          b_sync_src: [
            {
              block_id: 'b_sync_src',
              tag_id: 'tag_s',
              property_id: 'p_1',
              val_json: JSON.stringify('val'),
            },
          ],
        },
      })
      const res = transferCrossEditorDrop({
        sourceEditor: src,
        targetEditor: dst,
        targetEditorId: 'ed_dst',
        payload,
        isCopy: false,
        mode: 'sync',
        boxPlacement: { targetPos: 0, placement: 'after' },
      })

      expect(res.inserted).toBe(true)
      expect(res.removedSource).toBe(false)
      expect(src.state.doc.childCount).toBe(1)
      expect(dst.state.doc.childCount).toBe(2)

      const srcSg = src.state.doc.child(0).attrs.syncGroupId
      const dstSg = dst.state.doc.child(1).attrs.syncGroupId
      expect(typeof srcSg).toBe('string')
      expect(srcSg.length).toBeGreaterThan(0)
      expect(dstSg).toBe(srcSg)
      expect(dst.state.doc.child(1).attrs.blockId).not.toBe('b_sync_src')
      expect(res.newTagValues).toHaveLength(1)
      expect(res.newTagValues[0].block_id).toBe(dst.state.doc.child(1).attrs.blockId)
    } finally {
      src.destroy()
      dst.destroy()
    }
  })

  it('moves a single listItem out of its list into another box via transferSameDocumentDrop and prunes empty list', () => {
    const ed = createTestEditor(`
      <div data-type="box-block" data-block-id="b_src">
        <ol><li><p>Only item</p></li></ol>
      </div>
      <div data-type="box-block" data-block-id="b_dst">
        <p>Destination</p>
      </div>
    `)
    try {
      let liPos = -1
      let liNode: any = null
      ed.state.doc.descendants((node, pos) => {
        if (node.type.name === 'listItem') {
          liPos = pos
          liNode = node
          return false
        }
        return true
      })
      const dstBoxPos = ed.state.doc.child(0).nodeSize
      const payload = buildCrossEditorDragPayload({
        sourceEditorId: 'ed_src',
        sourceDocumentId: 'doc_1',
        sourcePos: liPos,
        node: liNode,
        sourceListType: 'orderedList',
      })
      const res = transferSameDocumentDrop({
        editor: ed,
        payload,
        isCopy: false,
        dropPos: dstBoxPos + 2,
      })
      expect(res.moved).toBe(true)
      // Source box empty list was pruned cleanly to an empty paragraph
      expect(ed.state.doc.child(0).child(0).type.name).toBe('paragraph')
      expect(ed.state.doc.child(0).child(0).textContent).toBe('')
      // Destination box wrapped single listItem in its original orderedList type
      expect(ed.state.doc.child(1).child(0).type.name).toBe('orderedList')
      expect(ed.state.doc.child(1).child(0).textContent).toBe('Only item')
    } finally {
      ed.destroy()
    }
  })
})
