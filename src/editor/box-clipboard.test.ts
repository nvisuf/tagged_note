import { describe, it, expect, beforeEach, vi } from 'vitest'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { BlockMetadata } from './extensions/block-metadata'
import { BoxBlock, BoxDocument } from './extensions/BoxBlock'
import {
  buildNodeClipboardData,
  collectDocBlockIds,
  collectJsonBlockIds,
  cutNodeAtPosToClipboard,
  insertPastedNode,
  isCutTokenConsumed,
  markCutTokenConsumed,
  parseClipboardPayloadFromHtml,
  prepareBoxJsonForPaste,
  removeNodeAtPos,
  resetConsumedCutTokensForTest,
} from './box-clipboard'
import type { BlockTagValue } from '../types/domain'

function createBoxTestEditor(content: string) {
  return new Editor({
    extensions: [
      BoxDocument,
      BoxBlock,
      StarterKit.configure({ document: false }),
      BlockMetadata.configure({ types: ['boxBlock'] }),
    ],
    content,
  })
}

describe('box-clipboard', () => {
  it('round-trips boxBlock with nested boxBlock, tags, and property values through clipboard HTML', () => {
    const editor = createBoxTestEditor(`
      <div
        data-type="box-block"
        data-block-id="b_outer"
        data-width="50"
        data-tags='["tag_a"]'
        data-tag-instances='[{"instanceId":"","tagId":"tag_a"}]'
      >
        <p>外层文本</p>
        <div
          data-type="box-block"
          data-block-id="b_inner"
          data-width="75"
          data-tags='["tag_b"]'
          data-tag-instances='[{"instanceId":"inst_1","tagId":"tag_b","presetId":"preset_1"}]'
        >
          <p>内层文本</p>
        </div>
      </div>
    `)

    try {
      const outerNode = editor.state.doc.child(0)
      const blockValuesMap: Record<string, BlockTagValue[]> = {
        b_outer: [
          {
            block_id: 'b_outer',
            tag_id: 'tag_a',
            instance_id: '',
            property_id: 'prop_1',
            val_json: JSON.stringify('高'),
          },
        ],
        b_inner: [
          {
            block_id: 'b_inner',
            tag_id: 'tag_b',
            instance_id: 'inst_1',
            property_id: 'prop_2',
            val_json: JSON.stringify(42),
            val_num_min: 42,
            val_num_max: 42,
          },
        ],
      }

      const { html, text } = buildNodeClipboardData(editor, outerNode, 'boxBlock', blockValuesMap)
      expect(text).toContain('外层文本')
      expect(text).toContain('内层文本')

      const parsed = parseClipboardPayloadFromHtml(html)
      expect(parsed).not.toBeNull()
      expect(parsed?.version).toBe(1)
      expect(parsed?.kind).toBe('boxBlock')
      expect(parsed?.tagValuesByBlockId?.b_outer).toHaveLength(1)
      expect(parsed?.tagValuesByBlockId?.b_inner).toHaveLength(1)

      const now = 1770000000000
      const { nodeJSON, newTagValues } = prepareBoxJsonForPaste(
        parsed!.nodeJSON,
        parsed!.tagValuesByBlockId,
        now
      )

      expect(nodeJSON.attrs.blockId).toBeTruthy()
      expect(nodeJSON.attrs.blockId).not.toBe('b_outer')
      expect(nodeJSON.attrs.createdAt).toBe(now)
      expect(nodeJSON.attrs.updatedAt).toBe(now)
      expect(nodeJSON.attrs.width).toBe(50)
      expect(nodeJSON.attrs.tags).toEqual(['tag_a'])
      expect(nodeJSON.attrs.tagInstances).toEqual([{ instanceId: '', tagId: 'tag_a' }])

      const nestedJson = nodeJSON.content[1]
      expect(nestedJson.type).toBe('boxBlock')
      expect(nestedJson.attrs.blockId).toBeTruthy()
      expect(nestedJson.attrs.blockId).not.toBe('b_inner')
      expect(nestedJson.attrs.blockId).not.toBe(nodeJSON.attrs.blockId)
      expect(nestedJson.attrs.width).toBe(75)
      expect(nestedJson.attrs.tags).toEqual(['tag_b'])
      expect(nestedJson.attrs.tagInstances).toEqual([
        { instanceId: 'inst_1', tagId: 'tag_b', presetId: 'preset_1' },
      ])

      expect(newTagValues).toHaveLength(2)
      const outerVal = newTagValues.find((v) => v.property_id === 'prop_1')!
      const innerVal = newTagValues.find((v) => v.property_id === 'prop_2')!
      expect(outerVal.block_id).toBe(nodeJSON.attrs.blockId)
      expect(innerVal.block_id).toBe(nestedJson.attrs.blockId)
      expect(innerVal.val_num_min).toBe(42)
    } finally {
      editor.destroy()
    }
  })

  it('inserts pasted boxBlock cleanly and preserves fresh blockId and tags past BlockMetadata', () => {
    const editor = createBoxTestEditor(`
      <div
        data-type="box-block"
        data-block-id="b_src"
        data-tags='["tag_keep"]'
        data-tag-instances='[{"instanceId":"","tagId":"tag_keep"}]'
      >
        <p>原始盒子</p>
      </div>
      <div data-type="box-block" data-block-id="b_target">
        <p></p>
      </div>
    `)

    try {
      const srcNode = editor.state.doc.child(0)
      const { html } = buildNodeClipboardData(editor, srcNode, 'boxBlock', {})
      const parsed = parseClipboardPayloadFromHtml(html)!
      const { nodeJSON } = prepareBoxJsonForPaste(parsed.nodeJSON, parsed.tagValuesByBlockId, 1771111111111)
      const newId = nodeJSON.attrs.blockId

      // Place cursor inside empty paragraph of second box -> should replace empty <p>
      let emptyParaPos = -1
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === 'paragraph' && node.content.size === 0) {
          emptyParaPos = pos + 1
          return false
        }
        return true
      })
      editor.commands.setTextSelection(emptyParaPos)

      const pastedNode = editor.state.schema.nodeFromJSON(nodeJSON)
      expect(insertPastedNode(editor.view, pastedNode)).toBe(true)

      const targetBox = editor.state.doc.child(1)
      expect(targetBox.childCount).toBe(1)
      const pastedChild = targetBox.firstChild!
      expect(pastedChild.type.name).toBe('boxBlock')
      expect(pastedChild.attrs.blockId).toBe(newId)
      expect(pastedChild.attrs.blockId).not.toBe('b_src')
      expect(pastedChild.attrs.tags).toEqual(['tag_keep'])
      expect(pastedChild.textContent).toBe('原始盒子')

      // Insert a non-box block after non-empty paragraph
      const paraNode = editor.state.schema.nodeFromJSON({
        type: 'paragraph',
        content: [{ type: 'text', text: '粘贴的段落' }],
      })
      expect(insertPastedNode(editor.view, paraNode)).toBe(true)
      expect(editor.state.doc.child(1).firstChild?.childCount).toBe(2)
      expect(editor.state.doc.child(1).firstChild?.child(1).textContent).toBe('粘贴的段落')
    } finally {
      editor.destroy()
    }
  })

  it('returns null for unrelated clipboard HTML', () => {
    expect(parseClipboardPayloadFromHtml('<p>plain html</p>')).toBeNull()
    expect(
      parseClipboardPayloadFromHtml('<div data-tagged-note-clipboard="not-valid-json"></div>')
    ).toBeNull()
  })

  describe('cut semantics and safe removal', () => {
    beforeEach(() => {
      resetConsumedCutTokensForTest()
    })

    it('round-trips cut payload metadata (mode, cutToken, sourceDocumentId)', () => {
      const editor = createBoxTestEditor(`
        <div
          data-type="box-block"
          data-block-id="b_cut_src"
          data-created-at="1700000000000"
          data-custom-created-at="1699999000000"
          data-custom-created-at-has-time="false"
          data-timestamp-source="manual"
        >
          <p>剪切测试</p>
        </div>
      `)

      try {
        const node = editor.state.doc.child(0)
        const { html, payload } = buildNodeClipboardData(editor, node, 'boxBlock', {}, {
          mode: 'cut',
          cutToken: 'cut_fixed_token',
          sourceDocumentId: 'doc_source_1',
        })
        expect(payload.mode).toBe('cut')
        expect(payload.cutToken).toBe('cut_fixed_token')
        expect(payload.sourceDocumentId).toBe('doc_source_1')

        const parsed = parseClipboardPayloadFromHtml(html)
        expect(parsed?.mode).toBe('cut')
        expect(parsed?.cutToken).toBe('cut_fixed_token')
        expect(parsed?.sourceDocumentId).toBe('doc_source_1')
      } finally {
        editor.destroy()
      }
    })

    it('preserves blockIds and timestamps when preserveBlockIds and preserveTimestamps are true', () => {
      const editor = createBoxTestEditor(`
        <div
          data-type="box-block"
          data-block-id="b_outer_cut"
          data-created-at="1700000001000"
          data-custom-created-at="1699990000000"
          data-custom-created-at-has-time="false"
          data-timestamp-source="manual"
        >
          <p>外层</p>
          <div
            data-type="box-block"
            data-block-id="b_inner_cut"
            data-created-at="1700000002000"
            data-timestamp-source="imported"
          >
            <p>内层</p>
          </div>
        </div>
      `)

      try {
        const outerNode = editor.state.doc.child(0)
        const blockValuesMap: Record<string, BlockTagValue[]> = {
          b_outer_cut: [
            {
              block_id: 'b_outer_cut',
              tag_id: 'tag_x',
              instance_id: '',
              property_id: 'prop_x',
              val_json: JSON.stringify('ok'),
            },
          ],
          b_inner_cut: [
            {
              block_id: 'b_inner_cut',
              tag_id: 'tag_y',
              instance_id: 'inst_y',
              property_id: 'prop_y',
              val_json: JSON.stringify(7),
            },
          ],
        }
        const { html } = buildNodeClipboardData(editor, outerNode, 'boxBlock', blockValuesMap, {
          mode: 'cut',
          sourceDocumentId: 'doc_1',
        })
        const parsed = parseClipboardPayloadFromHtml(html)!
        const pasteNow = 1780000000000

        const { nodeJSON, newTagValues } = prepareBoxJsonForPaste(
          parsed.nodeJSON,
          parsed.tagValuesByBlockId,
          pasteNow,
          { preserveBlockIds: true, preserveTimestamps: true }
        )

        expect(nodeJSON.attrs.blockId).toBe('b_outer_cut')
        expect(nodeJSON.attrs.createdAt).toBe(1700000001000)
        expect(nodeJSON.attrs.updatedAt).toBe(pasteNow)
        expect(nodeJSON.attrs.customCreatedAt).toBe(1699990000000)
        expect(nodeJSON.attrs.customCreatedAtHasTime).toBe(false)
        expect(nodeJSON.attrs.timestampSource).toBe('manual')

        const innerJson = nodeJSON.content[1]
        expect(innerJson.attrs.blockId).toBe('b_inner_cut')
        expect(innerJson.attrs.createdAt).toBe(1700000002000)
        expect(innerJson.attrs.timestampSource).toBe('imported')

        expect(newTagValues.find((v) => v.property_id === 'prop_x')?.block_id).toBe('b_outer_cut')
        expect(newTagValues.find((v) => v.property_id === 'prop_y')?.block_id).toBe('b_inner_cut')
      } finally {
        editor.destroy()
      }
    })

    it('generates fresh blockIds while preserving timestamps on cross-document cut paste', () => {
      const editor = createBoxTestEditor(`
        <div
          data-type="box-block"
          data-block-id="b_cross_src"
          data-created-at="1700000005000"
          data-custom-created-at="1699980000000"
          data-custom-created-at-has-time="true"
          data-timestamp-source="manual"
        >
          <p>跨文档移动</p>
        </div>
      `)

      try {
        const node = editor.state.doc.child(0)
        const blockValuesMap: Record<string, BlockTagValue[]> = {
          b_cross_src: [
            {
              block_id: 'b_cross_src',
              tag_id: 'tag_c',
              property_id: 'prop_c',
              val_json: JSON.stringify('v'),
            },
          ],
        }
        const { html } = buildNodeClipboardData(editor, node, 'boxBlock', blockValuesMap, {
          mode: 'cut',
          sourceDocumentId: 'doc_a',
        })
        const parsed = parseClipboardPayloadFromHtml(html)!
        const pasteNow = 1780000005000

        const { nodeJSON, newTagValues } = prepareBoxJsonForPaste(
          parsed.nodeJSON,
          parsed.tagValuesByBlockId,
          pasteNow,
          { preserveBlockIds: false, preserveTimestamps: true }
        )

        expect(nodeJSON.attrs.blockId).toBeTruthy()
        expect(nodeJSON.attrs.blockId).not.toBe('b_cross_src')
        expect(nodeJSON.attrs.createdAt).toBe(1700000005000)
        expect(nodeJSON.attrs.updatedAt).toBe(pasteNow)
        expect(nodeJSON.attrs.customCreatedAt).toBe(1699980000000)
        expect(nodeJSON.attrs.timestampSource).toBe('manual')
        expect(newTagValues[0].block_id).toBe(nodeJSON.attrs.blockId)
      } finally {
        editor.destroy()
      }
    })

    it('removes a tagged 2nd top-level boxBlock without leaking tags to the 1st boxBlock', () => {
      const editor = createBoxTestEditor(`
        <div data-type="box-block" data-block-id="b_first">
          <p>第一个盒子</p>
        </div>
        <div
          data-type="box-block"
          data-block-id="b_second"
          data-tags='["tag_secret"]'
          data-tag-instances='[{"instanceId":"","tagId":"tag_secret"}]'
        >
          <p>带标签的第二个盒子</p>
        </div>
      `)

      try {
        const secondPos = editor.state.doc.child(0).nodeSize
        expect(removeNodeAtPos(editor, secondPos, 'boxBlock')).toBe(true)

        expect(editor.state.doc.childCount).toBe(1)
        const remaining = editor.state.doc.child(0)
        expect(remaining.attrs.blockId).toBe('b_first')
        expect(remaining.attrs.tags).toEqual([])
        expect(remaining.attrs.tagInstances).toEqual([])
      } finally {
        editor.destroy()
      }
    })

    it('replaces sole top-level boxBlock with an empty boxBlock', () => {
      const editor = createBoxTestEditor(`
        <div data-type="box-block" data-block-id="b_only" data-tags='["tag_a"]'>
          <p>唯一顶层盒</p>
        </div>
      `)

      try {
        expect(removeNodeAtPos(editor, 0, 'boxBlock')).toBe(true)
        expect(editor.state.doc.childCount).toBe(1)
        const replaced = editor.state.doc.child(0)
        expect(replaced.type.name).toBe('boxBlock')
        expect(replaced.textContent).toBe('')
        expect(replaced.attrs.tags).toEqual([])
        expect(replaced.attrs.blockId).not.toBe('b_only')
      } finally {
        editor.destroy()
      }
    })

    it('replaces sole child block or sole nested boxBlock with an empty paragraph without deleting parent box', () => {
      const editorNested = createBoxTestEditor(`
        <div data-type="box-block" data-block-id="b_parent_nested">
          <div data-type="box-block" data-block-id="b_sole_nested">
            <p>唯一子盒</p>
          </div>
        </div>
      `)

      try {
        expect(removeNodeAtPos(editorNested, 1, 'boxBlock')).toBe(true)
        const parent = editorNested.state.doc.child(0)
        expect(parent.attrs.blockId).toBe('b_parent_nested')
        expect(parent.childCount).toBe(1)
        expect(parent.firstChild?.type.name).toBe('paragraph')
        expect(parent.firstChild?.textContent).toBe('')
      } finally {
        editorNested.destroy()
      }

      const editorBlock = createBoxTestEditor(`
        <div data-type="box-block" data-block-id="b_parent_para">
          <p>唯一段落</p>
        </div>
      `)

      try {
        expect(removeNodeAtPos(editorBlock, 1, 'block')).toBe(true)
        const parent = editorBlock.state.doc.child(0)
        expect(parent.attrs.blockId).toBe('b_parent_para')
        expect(parent.childCount).toBe(1)
        expect(parent.firstChild?.type.name).toBe('paragraph')
        expect(parent.firstChild?.textContent).toBe('')
      } finally {
        editorBlock.destroy()
      }
    })

    it('deletes one of multiple inner blocks and restores it on undo', () => {
      const editor = createBoxTestEditor(`
        <div data-type="box-block" data-block-id="b_multi">
          <p>第一段</p>
          <p>第二段</p>
        </div>
      `)

      try {
        const secondParaPos = 1 + editor.state.doc.child(0).child(0).nodeSize
        expect(removeNodeAtPos(editor, secondParaPos, 'block')).toBe(true)
        expect(editor.state.doc.child(0).childCount).toBe(1)
        expect(editor.state.doc.child(0).firstChild?.textContent).toBe('第一段')

        expect(editor.commands.undo()).toBe(true)
        expect(editor.state.doc.child(0).childCount).toBe(2)
        expect(editor.state.doc.child(0).child(1).textContent).toBe('第二段')
      } finally {
        editor.destroy()
      }
    })

    it('cutNodeAtPosToClipboard removes node only when clipboard write succeeds', async () => {
      const origClipboardDesc = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
      const origClipboardItemDesc = Object.getOwnPropertyDescriptor(globalThis, 'ClipboardItem')
      const origExecCommand = document.execCommand

      class MockClipboardItem {
        constructor(public items: Record<string, Blob>) {}
      }

      const writeFail = vi.fn().mockRejectedValue(new Error('denied'))
      const writeOk = vi.fn().mockResolvedValue(undefined)

      Object.defineProperty(globalThis, 'ClipboardItem', {
        configurable: true,
        writable: true,
        value: MockClipboardItem,
      })

      const editor = createBoxTestEditor(`
        <div data-type="box-block" data-block-id="b_keep">
          <p>保留</p>
        </div>
        <div data-type="box-block" data-block-id="b_target">
          <p>待剪切</p>
        </div>
      `)

      try {
        const targetPos = editor.state.doc.child(0).nodeSize

        // Failure case: clipboard rejects and execCommand unavailable/false
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: { write: writeFail },
        })
        document.execCommand = vi.fn().mockReturnValue(false)

        const failed = await cutNodeAtPosToClipboard(editor, targetPos, 'boxBlock', {}, {
          sourceDocumentId: 'doc_1',
        })
        expect(failed).toBe(false)
        expect(editor.state.doc.childCount).toBe(2)

        // Success case: clipboard write succeeds
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: { write: writeOk },
        })

        const succeeded = await cutNodeAtPosToClipboard(editor, targetPos, 'boxBlock', {}, {
          sourceDocumentId: 'doc_1',
        })
        expect(succeeded).toBe(true)
        expect(writeOk).toHaveBeenCalledTimes(1)
        expect(editor.state.doc.childCount).toBe(1)
        expect(editor.state.doc.child(0).attrs.blockId).toBe('b_keep')
      } finally {
        editor.destroy()
        document.execCommand = origExecCommand
        if (origClipboardDesc) {
          Object.defineProperty(navigator, 'clipboard', origClipboardDesc)
        } else {
          delete (navigator as any).clipboard
        }
        if (origClipboardItemDesc) {
          Object.defineProperty(globalThis, 'ClipboardItem', origClipboardItemDesc)
        } else {
          delete (globalThis as any).ClipboardItem
        }
      }
    })

    it('tracks consumed cut tokens and collects blockIds from doc and JSON', () => {
      expect(isCutTokenConsumed('tok_1')).toBe(false)
      markCutTokenConsumed('tok_1')
      expect(isCutTokenConsumed('tok_1')).toBe(true)
      expect(isCutTokenConsumed('tok_2')).toBe(false)

      const editor = createBoxTestEditor(`
        <div data-type="box-block" data-block-id="b_1">
          <p>a</p>
          <div data-type="box-block" data-block-id="b_2">
            <p>b</p>
          </div>
        </div>
      `)

      try {
        const docIds = collectDocBlockIds(editor.state.doc)
        expect(docIds.has('b_1')).toBe(true)
        expect(docIds.has('b_2')).toBe(true)
        expect(docIds.size).toBe(2)

        const jsonIds = collectJsonBlockIds(editor.state.doc.child(0).toJSON())
        expect(jsonIds).toEqual(['b_1', 'b_2'])
      } finally {
        editor.destroy()
      }
    })
  })
})
