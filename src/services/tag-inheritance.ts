import type {
  BlockTagValue,
  EntityTagInstance,
  EntityTagValue,
  EntityType,
  TagProperty,
} from '../types/domain'
import { areTagPropertiesEqual } from '../utils/tag-instance'

export interface SpatialSource {
  entityType: EntityType
  entityId: string
  label?: string
}

export interface EffectivePropertySource {
  isInherited: boolean
  source: SpatialSource
}

export interface EffectiveTagInstance {
  tagId: string
  instanceId: string
  presetId?: string
  origin: 'own' | 'inherited' | 'merged'
  source: SpatialSource
  inheritedFrom?: SpatialSource
  values: EntityTagValue[]
  propertySources: Record<string, EffectivePropertySource>
}

export interface OwnTagBindingInput {
  instanceId: string
  tagId: string
  presetId?: string | null
}

type BindingInput = OwnTagBindingInput | EntityTagInstance
type ValueInput = EntityTagValue | BlockTagValue

function normalizeBinding(item: BindingInput): {
  tagId: string
  instanceId: string
  presetId?: string
} {
  const anyItem = item as any
  const tagId = typeof anyItem.tagId === 'string' ? anyItem.tagId : String(anyItem.tag_id ?? '')
  const instanceId =
    typeof anyItem.instanceId === 'string'
      ? anyItem.instanceId
      : String(anyItem.instance_id ?? '')
  const rawPreset = anyItem.presetId !== undefined ? anyItem.presetId : anyItem.preset_id
  const presetId = typeof rawPreset === 'string' && rawPreset.length > 0 ? rawPreset : undefined
  return { tagId, instanceId, presetId }
}

function normalizeValue(val: ValueInput, fallbackSource: SpatialSource): EntityTagValue {
  const anyVal = val as any
  return {
    entity_type: anyVal.entity_type ?? fallbackSource.entityType,
    entity_id: anyVal.entity_id ?? fallbackSource.entityId,
    tag_id: val.tag_id,
    instance_id: val.instance_id ?? '',
    property_id: val.property_id,
    val_json: val.val_json,
    val_num_min: val.val_num_min,
    val_num_max: val.val_num_max,
  }
}

export function formatSpatialSourceLabel(source?: SpatialSource): string {
  if (!source) return ''
  const typeLabel =
    source.entityType === 'folder'
      ? '文件夹'
      : source.entityType === 'document'
      ? '文档'
      : source.entityType === 'block'
      ? '父盒'
      : '素材'
  return source.label ? `${typeLabel}: ${source.label}` : typeLabel
}

/**
 * Pure virtual spatial tag inheritance resolver:
 * - Matches strictly by exact `tagId` (never collapses child tag with parent taxonomy tag).
 * - Primary instance (`instanceId === ''`): merges via property-level prototype chain (child overrides win, unset fields inherit).
 * - Multi-instance (`instanceId !== ''`): passes parent instances down as read-only unless child explicitly binds the same `instanceId` to override, or has an identical instance (deduped).
 */
export function resolveEffectiveTags(
  parentEffectiveTags: EffectiveTagInstance[],
  ownBindings: BindingInput[],
  ownValues: ValueInput[],
  currentSource: SpatialSource,
  effectivePropertiesByTag?: Record<string, TagProperty[]>
): EffectiveTagInstance[] {
  const normalizedBindings = ownBindings.map(normalizeBinding).filter((b) => b.tagId.length > 0)
  const valuesByBindingKey = new Map<string, EntityTagValue[]>()
  for (const rawVal of ownValues) {
    const val = normalizeValue(rawVal, currentSource)
    const key = `${val.tag_id}::${val.instance_id ?? ''}`
    const list = valuesByBindingKey.get(key) || []
    list.push(val)
    valuesByBindingKey.set(key, list)
  }

  const matchedParentKeys = new Set<string>()
  const ownAndMerged: EffectiveTagInstance[] = []

  for (const binding of normalizedBindings) {
    const key = `${binding.tagId}::${binding.instanceId}`
    const childVals = valuesByBindingKey.get(key) || []

    const parentMatch = parentEffectiveTags.find(
      (p) => p.tagId === binding.tagId && p.instanceId === binding.instanceId
    )

    if (parentMatch) {
      matchedParentKeys.add(key)
      const mergedMap = new Map<string, EntityTagValue>()
      const propertySources: Record<string, EffectivePropertySource> = {}

      for (const pv of parentMatch.values) {
        mergedMap.set(pv.property_id, { ...pv })
        propertySources[pv.property_id] = {
          isInherited: true,
          source: parentMatch.propertySources[pv.property_id]?.source ?? parentMatch.source,
        }
      }

      for (const cv of childVals) {
        mergedMap.set(cv.property_id, { ...cv })
        propertySources[cv.property_id] = {
          isInherited: false,
          source: currentSource,
        }
      }

      ownAndMerged.push({
        tagId: binding.tagId,
        instanceId: binding.instanceId,
        presetId: binding.presetId ?? parentMatch.presetId,
        origin: 'merged',
        source: currentSource,
        inheritedFrom: parentMatch.inheritedFrom ?? parentMatch.source,
        values: Array.from(mergedMap.values()),
        propertySources,
      })
    } else {
      const propertySources: Record<string, EffectivePropertySource> = {}
      for (const cv of childVals) {
        propertySources[cv.property_id] = {
          isInherited: false,
          source: currentSource,
        }
      }

      ownAndMerged.push({
        tagId: binding.tagId,
        instanceId: binding.instanceId,
        presetId: binding.presetId,
        origin: 'own',
        source: currentSource,
        values: childVals.map((v) => ({ ...v })),
        propertySources,
      })
    }
  }

  const inheritedList: EffectiveTagInstance[] = []
  for (const parentItem of parentEffectiveTags) {
    const pKey = `${parentItem.tagId}::${parentItem.instanceId}`
    if (matchedParentKeys.has(pKey)) {
      continue
    }

    const props = effectivePropertiesByTag?.[parentItem.tagId] || []
    const isDuplicateOfOwn = ownAndMerged.some(
      (item) =>
        item.tagId === parentItem.tagId &&
        (item.presetId ?? '') === (parentItem.presetId ?? '') &&
        areTagPropertiesEqual(item.values, parentItem.values, props)
    )
    if (isDuplicateOfOwn) {
      continue
    }

    const inheritedSources: Record<string, EffectivePropertySource> = {}
    for (const pv of parentItem.values) {
      inheritedSources[pv.property_id] = {
        isInherited: true,
        source: parentItem.propertySources[pv.property_id]?.source ?? parentItem.source,
      }
    }

    inheritedList.push({
      tagId: parentItem.tagId,
      instanceId: parentItem.instanceId,
      presetId: parentItem.presetId,
      origin: 'inherited',
      source: parentItem.source,
      inheritedFrom: parentItem.inheritedFrom ?? parentItem.source,
      values: parentItem.values.map((v) => ({ ...v })),
      propertySources: inheritedSources,
    })
  }

  return [...ownAndMerged, ...inheritedList]
}

export function resolveAncestorChainEffectiveTags(
  chain: Array<{
    source: SpatialSource
    bindings: BindingInput[]
    values: ValueInput[]
  }>,
  effectivePropertiesByTag?: Record<string, TagProperty[]>
): EffectiveTagInstance[] {
  let current: EffectiveTagInstance[] = []
  for (const layer of chain) {
    current = resolveEffectiveTags(
      current,
      layer.bindings,
      layer.values,
      layer.source,
      effectivePropertiesByTag
    )
  }
  return current
}
