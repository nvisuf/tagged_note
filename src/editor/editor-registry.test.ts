import { describe, it, expect, beforeEach } from 'vitest'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { BlockMetadata } from './extensions/block-metadata'
import { BoxBlock, BoxDocument } from './extensions/BoxBlock'
import { AssetFileBlock } from './extensions/AssetFileBlock'
import {
  buildCrossEditorDragPayload,
  clearActiveCrossEditorDrag,
  clearCrossEditorTransfersForTest,
  getActiveCrossEditorDrag,
  getRegisteredEditor,
  parseCrossEditorDragPayload,
  registerEditor,
  setActiveCrossEditorDrag,
  transferCrossEditorDrop,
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

      // Target box now holds both paragraphs
      expect(dst.state.doc.child(0).childCount).toBe(2)
      expect(dst.state.doc.child(0).child(1).textContent).toBe('唯一内层段落')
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
})
