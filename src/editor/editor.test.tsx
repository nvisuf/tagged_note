import { describe, it, expect, vi } from 'vitest'
import { splitBlockContent, mergeBlockContents } from './block-operations'
import type { Block } from '../types/domain'

describe('Block Split and Soft Merge Lifecycle', () => {
  it('splits block at offset: keeps original ID on head, generates new ID on tail', () => {
    const original: Block = {
      id: 'block_orig',
      document_id: 'doc_1',
      parent_block_id: null,
      type: 'paragraph',
      content_json: JSON.stringify({ type: 'doc', content: [{ type: 'text', text: 'Hello World' }] }),
      content_text: 'Hello World',
      sort_order: 'a0',
      created_at: 1000,
      updated_at: 1000,
    }

    const [head, tail] = splitBlockContent(original, 5) // split between "Hello" and " World"

    expect(head.id).toBe('block_orig')
    expect(head.content_text).toBe('Hello')

    expect(tail.id).not.toBe('block_orig')
    expect(tail.id.startsWith('block_')).toBe(true)
    expect(tail.content_text).toBe(' World')
    expect(tail.document_id).toBe('doc_1')
  })

  it('merges blocks with intra-block soft line breaks (Shift+Enter style)', () => {
    const b1: Block = {
      id: 'b1',
      document_id: 'doc_1',
      parent_block_id: null,
      type: 'paragraph',
      content_json: JSON.stringify({ type: 'doc', content: [{ type: 'text', text: 'Paragraph One' }] }),
      content_text: 'Paragraph One',
      sort_order: 'a0',
      created_at: 1000,
      updated_at: 1000,
    }

    const b2: Block = {
      id: 'b2',
      document_id: 'doc_1',
      parent_block_id: null,
      type: 'paragraph',
      content_json: JSON.stringify({ type: 'doc', content: [{ type: 'text', text: 'Paragraph Two' }] }),
      content_text: 'Paragraph Two',
      sort_order: 'a1',
      created_at: 1000,
      updated_at: 1000,
    }

    const merged = mergeBlockContents(b1, b2)

    expect(merged.id).toBe('b1')
    expect(merged.content_text).toBe('Paragraph One\nParagraph Two')
  })
})
