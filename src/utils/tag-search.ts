import type { Tag, TagPreset } from '../types/domain'

export function normalizeTagSearchQuery(raw: string): string {
  return raw.trim().toLowerCase().replace(/^#/, '').trim()
}

export function getMatchedAlias(
  aliases: string[] | undefined,
  normalizedQuery: string
): string | null {
  if (!normalizedQuery || !Array.isArray(aliases) || aliases.length === 0) return null
  for (const alias of aliases) {
    if (typeof alias === 'string' && alias.toLowerCase().includes(normalizedQuery)) {
      return alias
    }
  }
  return null
}

export function matchesTagQuery(tag: Tag, rawQuery: string): boolean {
  const q = normalizeTagSearchQuery(rawQuery)
  if (!q) return true
  if (tag.name.toLowerCase().includes(q)) return true
  if (tag.id.toLowerCase().includes(q)) return true
  return getMatchedAlias(tag.aliases, q) !== null
}

export function matchesPresetQuery(
  preset: TagPreset,
  rawQuery: string,
  hostTag?: Tag | null
): boolean {
  const q = normalizeTagSearchQuery(rawQuery)
  if (!q) return true
  if (preset.name.toLowerCase().includes(q)) return true
  if (preset.id.toLowerCase().includes(q)) return true
  if (getMatchedAlias(preset.aliases, q) !== null) return true
  if (hostTag && matchesTagQuery(hostTag, q)) return true
  if (preset.preset_values) {
    for (const [k, v] of Object.entries(preset.preset_values)) {
      if (k.toLowerCase().includes(q)) return true
      if (v !== undefined && v !== null && String(v).toLowerCase().includes(q)) return true
    }
  }
  return false
}
