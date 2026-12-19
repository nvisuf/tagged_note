import { describe, it, expect } from 'vitest'
import {
  computeSnapshotDiff,
  diffTextSegments,
  buildClipboardPayloadFromSnapshotBlock,
} from './snapshot-diff'
import type { Block, DocumentSnapshotPayload } from '../types/domain'

function makeBlock(id: string, text: string, sortOrder: string, parentId: string | null = null): Block {
  return {
    id,
    document_id: 'd1',
    parent_block_id: parentId,
    type: 'boxBlock',
    content_json: JSON.stringify({
      type: 'boxBlock',
      attrs: { width: 100, collapsed: false },
      content: [{ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] }],
    }),
    content_text: text,
    sort_order: sortOrder,
    created_at: 1000,
    updated_at: 1000,
  }
}

describe('snapshot-diff', () => {
  it('computes inline text diff segments accurately', () => {
    const segs = diffTextSegments('hello world foo', 'hello bright foo')
    expect(segs.some((s) => s.kind === 'del' && s.text.includes('world'))).toBe(true)
    expect(segs.some((s) => s.kind === 'add' && s.text.includes('bright'))).toBe(true)
    expect(segs.some((s) => s.kind === 'equal' && s.text.includes('hello'))).toBe(true)
  })

  it('summarizes deleted/added/modified blocks and tag changes', () => {
    const prev: DocumentSnapshotPayload = {
      version: 1,
      documentId: 'd1',
      title: '笔记',
      blocks: [
        makeBlock('b1', '保持不变', 'a00000'),
        makeBlock('b2', '将被删除的内容', 'a00001'),
        makeBlock('b3', '旧文字', 'a00002'),
      ],
      entityTags: [],
      entityTagValues: [],
      blockAssets: [],
    }
    const next: DocumentSnapshotPayload = {
      version: 1,
      documentId: 'd1',
      title: '笔记',
      blocks: [
        makeBlock('b1', '保持不变', 'a00000'),
        makeBlock('b3', '新文字', 'a00002'),
        makeBlock('b4', '新增内容', 'a00003'),
      ],
      entityTags: [
        { entity_type: 'block', entity_id: 'b3', tag_id: 't1', instance_id: '', preset_id: null, created_at: 1 },
      ],
      entityTagValues: [],
      blockAssets: [],
    }

    const diff = computeSnapshotDiff(prev, next, { t1: '重点' })
    expect(diff.stats).toEqual({ added: 1, deleted: 1, modified: 1, unchanged: 1, blockCount: 3 })
    expect(diff.summary).toContain('删了 1 个 box')
    expect(diff.summary).toContain('新增 1 个 box')
    expect(diff.summary).toContain('改了 1 处文字')
    expect(diff.summary).toContain('+标签 #重点')
  })

  it('builds a clipboard payload preserving nested blocks, tags, and property values', () => {
    const parent = makeBlock('b_p', '父内容', 'a00000')
    parent.content_json = JSON.stringify({
      type: 'boxBlock',
      attrs: { width: 100, collapsed: false },
      content: [{ type: 'paragraph', content: [{ type: 'text', text: '父内容' }] }, { type: 'boxRef', blockId: 'b_c' }],
    })
    const child = makeBlock('b_c', '子内容', 'a00001', 'b_p')

    const snapshot: DocumentSnapshotPayload = {
      version: 1,
      documentId: 'd1',
      title: '笔记',
      blocks: [parent, child],
      entityTags: [
        { entity_type: 'block', entity_id: 'b_p', tag_id: 't1', instance_id: '', preset_id: null, created_at: 1 },
      ],
      entityTagValues: [
        {
          entity_type: 'block',
          entity_id: 'b_p',
          tag_id: 't1',
          instance_id: '',
          property_id: 'prop1',
          val_json: JSON.stringify('值1'),
          val_num_min: null,
          val_num_max: null,
        },
      ],
      blockAssets: [],
    }

    const payload = buildClipboardPayloadFromSnapshotBlock(snapshot, 'b_p')
    expect(payload).not.toBeNull()
    expect(payload?.kind).toBe('boxBlock')
    expect(payload?.nodeJSON.attrs.tags).toEqual(['t1'])
    expect(payload?.nodeJSON.content.some((c: any) => c.type === 'boxBlock' && c.attrs.blockId === 'b_c')).toBe(true)
    expect(payload?.tagValuesByBlockId?.b_p).toHaveLength(1)
  })
})
