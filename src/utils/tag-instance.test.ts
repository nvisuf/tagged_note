import { describe, it, expect } from 'vitest'
import {
  areTagPropertiesEqual,
  getBoxTagBindings,
  getTagIdsFromBindings,
  mergeBoxTagBindings,
} from './tag-instance'
import type { BlockTagValue, TagProperty } from '../types/domain'

describe('tag-instance helpers', () => {
  it('compares BlockTagValue arrays and preset maps accurately', () => {
    const valA: BlockTagValue[] = [
      {
        block_id: 'b1',
        tag_id: 'tag_weapon',
        instance_id: 'ti_1',
        property_id: 'prop_name',
        val_json: JSON.stringify('阎魔刀'),
      },
      {
        block_id: 'b1',
        tag_id: 'tag_weapon',
        instance_id: 'ti_1',
        property_id: 'prop_range',
        val_json: JSON.stringify({ min: 10, max: 20 }),
      },
    ]

    expect(
      areTagPropertiesEqual(valA, {
        prop_range: { max: 20, min: 10 },
        prop_name: '阎魔刀',
      })
    ).toBe(true)

    expect(
      areTagPropertiesEqual(valA, {
        prop_name: '叛逆之刃',
        prop_range: { min: 10, max: 20 },
      })
    ).toBe(false)
  })

  it('normalizes empty values and default property values', () => {
    const props: TagProperty[] = [
      {
        id: 'prop_durability',
        tag_id: 'tag_weapon',
        name: '耐久',
        type: 'number',
        options_json: JSON.stringify({
          options: [],
          useDefaultValue: true,
          defaultValue: 100,
        }),
      },
    ]

    expect(areTagPropertiesEqual([], { prop_durability: 100 }, props)).toBe(true)
    expect(areTagPropertiesEqual([], { prop_durability: '' }, props)).toBe(true)
    expect(areTagPropertiesEqual([], { prop_durability: 50 }, props)).toBe(false)
  })

  it('derives bindings from legacy tags when tagInstances is absent', () => {
    const bindings = getBoxTagBindings({ tags: ['t1', 't2'] })
    expect(bindings).toEqual([
      { instanceId: '', tagId: 't1' },
      { instanceId: '', tagId: 't2' },
    ])
    expect(getTagIdsFromBindings(bindings)).toEqual(['t1', 't2'])
  })

  it('merges tag bindings preserving distinct instances of the same tag', () => {
    const merged = mergeBoxTagBindings(
      [{ instanceId: 'ti_1', tagId: 'tag_weapon' }],
      [{ instanceId: 'ti_2', tagId: 'tag_weapon' }]
    )
    expect(merged).toEqual([
      { instanceId: 'ti_1', tagId: 'tag_weapon' },
      { instanceId: 'ti_2', tagId: 'tag_weapon' },
    ])
    expect(getTagIdsFromBindings(merged)).toEqual(['tag_weapon'])
  })
})
