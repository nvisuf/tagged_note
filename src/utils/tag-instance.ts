import type { BlockTagValue, EntityTagValue, TagPreset, TagProperty } from '../types/domain'
import { parseOptionsConfig } from '../types/domain'

export interface BoxTagBinding {
  instanceId: string
  tagId: string
  presetId?: string
}

export function generateTagInstanceId(): string {
  return `ti_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
}

export function getBoxTagBindings(attrs?: {
  tags?: unknown
  tagInstances?: unknown
} | null): BoxTagBinding[] {
  if (!attrs) return []
  if (Array.isArray(attrs.tagInstances) && attrs.tagInstances.length > 0) {
    return attrs.tagInstances
      .filter(
        (item): item is BoxTagBinding =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as any).tagId === 'string' &&
          typeof (item as any).instanceId === 'string'
      )
      .map((item) => ({
        instanceId: item.instanceId,
        tagId: item.tagId,
        ...(typeof (item as any).presetId === 'string' && (item as any).presetId.length > 0
          ? { presetId: (item as any).presetId }
          : {}),
      }))
  }
  if (Array.isArray(attrs.tags) && attrs.tags.length > 0) {
    return attrs.tags
      .filter((t): t is string => typeof t === 'string' && t.length > 0)
      .map((tagId) => ({ instanceId: '', tagId }))
  }
  return []
}

export function getTagIdsFromBindings(bindings: BoxTagBinding[]): string[] {
  return Array.from(new Set(bindings.map((b) => b.tagId)))
}

export function mergeBoxTagBindings(
  primary: BoxTagBinding[],
  secondary: BoxTagBinding[]
): BoxTagBinding[] {
  const result: BoxTagBinding[] = []
  const seen = new Set<string>()
  for (const b of [...primary, ...secondary]) {
    const key = `${b.tagId}::${b.instanceId}`
    if (!seen.has(key)) {
      seen.add(key)
      result.push(b)
    }
  }
  return result
}

function normalizePropertyValue(val: unknown): unknown {
  if (val === undefined || val === null || val === '') {
    return undefined
  }
  if (Array.isArray(val)) {
    const normalized = val.map(normalizePropertyValue).filter((v) => v !== undefined)
    return normalized.length > 0 ? normalized : undefined
  }
  if (typeof val === 'object') {
    const entries = Object.entries(val as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => [k, normalizePropertyValue(v)] as const)
      .filter(([, v]) => v !== undefined)
    if (entries.length === 0) return undefined
    return Object.fromEntries(entries)
  }
  return val
}

type TagValueLike = BlockTagValue | EntityTagValue

function isTagValueArray(
  input: TagValueLike[] | Record<string, unknown>
): input is TagValueLike[] {
  return Array.isArray(input)
}

export function buildNormalizedPropertyMap(
  input: TagValueLike[] | Record<string, unknown>,
  properties?: TagProperty[]
): Record<string, unknown> {
  const rawMap: Record<string, unknown> = {}

  if (isTagValueArray(input)) {
    for (const item of input) {
      let parsed: unknown
      try {
        parsed = JSON.parse(item.val_json)
      } catch {
        parsed = item.val_json
      }
      const normalized = normalizePropertyValue(parsed)
      if (normalized !== undefined) {
        rawMap[item.property_id] = normalized
      }
    }
  } else if (input && typeof input === 'object') {
    for (const [propId, val] of Object.entries(input)) {
      const normalized = normalizePropertyValue(val)
      if (normalized !== undefined) {
        rawMap[propId] = normalized
      }
    }
  }

  if (properties) {
    for (const prop of properties) {
      if (prop.id in rawMap) continue
      const optConfig = parseOptionsConfig(prop.options_json)
      if (
        optConfig.useDefaultValue &&
        optConfig.defaultValue !== undefined &&
        optConfig.defaultValue !== ''
      ) {
        const normalizedDefault = normalizePropertyValue(optConfig.defaultValue)
        if (normalizedDefault !== undefined) {
          rawMap[prop.id] = normalizedDefault
        }
      }
    }
  }

  const sortedEntries = Object.entries(rawMap).sort(([a], [b]) => a.localeCompare(b))
  return Object.fromEntries(sortedEntries)
}

export function areTagPropertiesEqual(
  a: TagValueLike[] | Record<string, unknown>,
  b: TagValueLike[] | Record<string, unknown>,
  properties?: TagProperty[]
): boolean {
  const mapA = buildNormalizedPropertyMap(a, properties)
  const mapB = buildNormalizedPropertyMap(b, properties)
  return JSON.stringify(mapA) === JSON.stringify(mapB)
}

export function doesValuesMatchPreset(
  values: TagValueLike[],
  preset: TagPreset,
  properties: TagProperty[]
): boolean {
  const activeEntries = Object.entries(preset.preset_values || {}).filter(
    ([, val]) => val !== undefined && val !== null && val !== ''
  )
  if (activeEntries.length === 0) return true

  return activeEntries.every(([propId, val]) => {
    if (!properties.some((prop) => prop.id === propId)) return false
    const v = values.find((item) => item.property_id === propId)
    if (!v) return false
    try {
      const parsed = JSON.parse(v.val_json)
      return JSON.stringify(parsed) === JSON.stringify(val)
    } catch {
      return v.val_json === String(val)
    }
  })
}
