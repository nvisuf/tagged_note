import { describe, it, expect } from 'vitest'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { BlockMetadata } from './extensions/block-metadata'
import { BoxBlock, BoxDocument } from './extensions/BoxBlock'
import {
  buildNodeClipboardData,
  insertPastedNode,
  parseClipboardPayloadFromHtml,
  prepareBoxJsonForPaste,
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
})
