import { describe, it, expect } from 'vitest'
import {
  createTempEntityUid,
  generateSlugFromName,
  generateUniqueEntityUid,
  isAutoTempUid,
} from './tag-uid'

describe('tag-uid generator', () => {
  it('generates clean ASCII slugs for English, Chinese pinyin, and Russian Cyrillic', () => {
    expect(generateSlugFromName('Devil May Cry 3!')).toBe('devilmaycry3')
    expect(generateSlugFromName('维吉尔')).toBe('weijier')
    expect(generateSlugFromName('Вергилий')).toBe('vergiliy')
    expect(generateSlugFromName(' #DMC_5-Boss@ ')).toBe('dmc_5-boss')
    expect(generateSlugFromName('🔥✨')).toBe('')
  })

  it('auto-increments duplicate UIDs cleanly', () => {
    expect(generateUniqueEntityUid('tag_', '维吉尔', [])).toBe('tag_weijier')
    expect(generateUniqueEntityUid('tag_', '维吉尔', ['tag_weijier'])).toBe('tag_weijier_1')
    expect(
      generateUniqueEntityUid('tag_', '维吉尔', ['tag_weijier', 'tag_weijier_1'])
    ).toBe('tag_weijier_2')
    expect(generateUniqueEntityUid('preset_', 'foo_1', ['preset_foo_1'])).toBe('preset_foo_2')
  })

  it('falls back to a random suffix when name contains only emoji/symbols', () => {
    const uid = generateUniqueEntityUid('tag_', '🔥✨', [])
    expect(uid.startsWith('tag_')).toBe(true)
    expect(uid.length).toBeGreaterThan(4)
  })

  it('detects auto-generated temporary blank UIDs', () => {
    const tmpTag = createTempEntityUid('tag_')
    const tmpPreset = createTempEntityUid('preset_')
    expect(isAutoTempUid(tmpTag, 'tag_')).toBe(true)
    expect(isAutoTempUid(tmpPreset, 'preset_')).toBe(true)
    expect(isAutoTempUid('tag_weijier', 'tag_')).toBe(false)
    expect(isAutoTempUid('preset_dmc1', 'preset_')).toBe(false)
  })
})
