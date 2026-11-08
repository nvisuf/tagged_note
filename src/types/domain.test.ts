import { describe, it, expect } from 'vitest'
import {
  isDocument,
  isBlock,
  isTag,
  isTagProperty,
  isBlockTagValue,
  isTagRelation,
  isTagPreset,
  isTagPresetValue,
  type Document,
  type Block,
  type Tag,
  type TagProperty,
  type BlockTagValue,
  type TagRelation,
  type TagPreset,
  type TagPresetValue,
} from './domain'

describe('Domain Models and Type Guards', () => {
  it('validates a Document entity', () => {
    const doc: Document = {
      id: 'doc_1',
      title: 'DMC3 Guide',
      created_at: 1000,
      updated_at: 1000,
    }
    expect(isDocument(doc)).toBe(true)
    expect(isDocument({ id: 'bad' })).toBe(false)
  })

  it('validates a Block entity with atomic properties', () => {
    const block: Block = {
      id: 'block_101',
      document_id: 'doc_1',
      parent_block_id: null,
      type: 'paragraph',
      content_json: JSON.stringify({ type: 'doc', content: [] }),
      content_text: 'Vergil yamato test',
      sort_order: 'a0',
      created_at: 1000,
      updated_at: 1000,
    }
    expect(isBlock(block)).toBe(true)
  })

  it('validates Tag and TagProperty schemas', () => {
    const tag: Tag = {
      id: 'tag_vergil',
      name: '维吉尔',
      icon: '🗡️',
      created_at: 1000,
      updated_at: 1000,
    }
    expect(isTag(tag)).toBe(true)

    const prop: TagProperty = {
      id: 'prop_weapon',
      tag_id: 'tag_vergil',
      name: '武器',
      type: 'tag_ref',
    }
    expect(isTagProperty(prop)).toBe(true)
  })

  it('validates BlockTagValue with numerical range', () => {
    const val: BlockTagValue = {
      block_id: 'block_101',
      tag_id: 'tag_vergil',
      property_id: 'prop_age',
      val_json: JSON.stringify({ type: 'range', min: 25, max: 45 }),
      val_num_min: 25,
      val_num_max: 45,
    }
    expect(isBlockTagValue(val)).toBe(true)
  })

  it('validates TagRelation graph link', () => {
    const rel: TagRelation = {
      id: 'rel_1',
      source_tag_id: 'tag_vergil',
      relation_name: '弟弟',
      target_tag_id: 'tag_dante',
      inverse_name: '哥哥',
      is_bidirectional: false,
    }
    expect(isTagRelation(rel)).toBe(true)
  })

  it('validates a TagPreset entity', () => {
    const preset: TagPreset = {
      id: 'preset_3v',
      tag_id: 'tag_vergil',
      name: '3v',
      icon: '⚡',
      preset_values: { prop_franchise: 'dmc3' },
      created_at: 1000,
      updated_at: 1000,
    }
    expect(isTagPreset(preset)).toBe(true)
    expect(isTagPreset({ id: 'bad' })).toBe(false)
  })

  it('validates a TagPresetValue entity', () => {
    const val: TagPresetValue = {
      preset_id: 'preset_3v',
      property_id: 'prop_franchise',
      val_json: '"dmc3"',
    }
    expect(isTagPresetValue(val)).toBe(true)
    expect(isTagPresetValue({ preset_id: 'preset_3v' })).toBe(false)
  })
})
