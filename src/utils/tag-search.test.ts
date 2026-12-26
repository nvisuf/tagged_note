import { describe, it, expect } from 'vitest'
import type { Tag, TagPreset } from '../types/domain'
import {
  getMatchedAlias,
  matchesPresetQuery,
  matchesTagQuery,
  normalizeTagSearchQuery,
} from './tag-search'

describe('tag-search helpers', () => {
  const tag: Tag = {
    id: 'tag_vergil',
    name: '维吉尔',
    aliases: ['V哥', 'Vergil'],
    created_at: 1000,
    updated_at: 1000,
  }

  const preset: TagPreset = {
    id: 'preset_3v',
    tag_id: 'tag_vergil',
    name: '3V',
    aliases: ['三代维吉尔', 'DMC3V'],
    preset_values: { franchise: 'dmc3' },
    created_at: 1000,
    updated_at: 1000,
  }

  it('normalizes query by trimming, lowercasing, and stripping leading #', () => {
    expect(normalizeTagSearchQuery('  #VerGil  ')).toBe('vergil')
    expect(normalizeTagSearchQuery(' #V哥')).toBe('v哥')
  })

  it('matches tags by name, id, or alias (case-insensitive)', () => {
    expect(matchesTagQuery(tag, '维吉')).toBe(true)
    expect(matchesTagQuery(tag, 'tag_vergil')).toBe(true)
    expect(matchesTagQuery(tag, '#v哥')).toBe(true)
    expect(matchesTagQuery(tag, 'vergil')).toBe(true)
    expect(matchesTagQuery(tag, '但丁')).toBe(false)
    expect(getMatchedAlias(tag.aliases, 'v哥')).toBe('V哥')
    expect(getMatchedAlias(tag.aliases, 'missing')).toBeNull()
  })

  it('matches presets by own alias, host tag alias, or preset values', () => {
    expect(matchesPresetQuery(preset, '三代', tag)).toBe(true)
    expect(matchesPresetQuery(preset, '#dmc3v', tag)).toBe(true)
    expect(matchesPresetQuery(preset, 'v哥', tag)).toBe(true)
    expect(matchesPresetQuery(preset, 'dmc3', tag)).toBe(true)
    expect(matchesPresetQuery(preset, '但丁', tag)).toBe(false)
  })
})
