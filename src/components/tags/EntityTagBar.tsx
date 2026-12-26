import React, { useEffect, useMemo, useState } from 'react'
import { Plus } from 'lucide-react'
import { TagBadge } from './TagBadge'
import { TagAutocompleteModal } from './TagAutocompleteModal'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog'
import { Button } from '../ui/button'
import type { TagRepository } from '../../db/repositories/tag-repo'
import type { MaybeAsyncRepo } from '../../db/rpc-client'
import {
  formatSpatialSourceLabel,
  resolveEffectiveTags,
  type EffectiveTagInstance,
} from '../../services/tag-inheritance'
import type { EntityTagInstance, EntityTagValue, Tag, TagPreset, TagProperty } from '../../types/domain'
import { generateTagInstanceId, areTagPropertiesEqual } from '../../utils/tag-instance'
import { generateUniqueEntityUid } from '../../utils/tag-uid'

type TagPropertyWithSource = TagProperty & {
  inheritedFromTagId?: string | null
  inheritedFromTagName?: string
}

interface EntityTagBarProps {
  entityType: 'document' | 'folder' | 'asset'
  entityId: string
  entityLabel?: string
  tagRepo: MaybeAsyncRepo<TagRepository>
  allTags: Tag[]
  presets: TagPreset[]
  tagPropertiesMap: Record<string, TagPropertyWithSource[]>
  parentEffectiveTags?: EffectiveTagInstance[]
  extraInheritedTags?: EffectiveTagInstance[]
  allowOverrideInherited?: boolean
  externalVersion?: number
  showInherited?: boolean
  onChanged?: () => void
  onNavigateToTag?: (tagId: string) => void
  compact?: boolean
}

interface PendingOverrideConfirm {
  tagId: string
  tagName: string
  propertyId: string
  propertyName: string
  affectedCount: number
}

export const EntityTagBar: React.FC<EntityTagBarProps> = ({
  entityType,
  entityId,
  entityLabel,
  tagRepo,
  allTags,
  presets,
  tagPropertiesMap,
  parentEffectiveTags = [],
  extraInheritedTags = [],
  allowOverrideInherited = true,
  externalVersion = 0,
  showInherited = true,
  onChanged,
  onNavigateToTag,
  compact = false,
}) => {
  const [localVersion, setLocalVersion] = useState(0)
  const [pickerAnchor, setPickerAnchor] = useState<{ x: number; y: number } | null>(null)
  const [overrideConfirm, setOverrideConfirm] = useState<PendingOverrideConfirm | null>(null)
  const [createdTagsMap, setCreatedTagsMap] = useState<Record<string, Tag>>({})

  const tagDefinitions = useMemo(() => {
    const map: Record<string, Tag> = { ...createdTagsMap }
    for (const t of allTags) map[t.id] = t
    return map
  }, [allTags, createdTagsMap])

  const [ownInstances, setOwnInstances] = useState<EntityTagInstance[]>([])
  const [ownValues, setOwnValues] = useState<EntityTagValue[]>([])

  useEffect(() => {
    let cancelled = false
    Promise.all([
      Promise.resolve(tagRepo.getEntityTagInstances(entityType, entityId)),
      Promise.resolve(tagRepo.getEntityTagValues(entityType, entityId)),
    ])
      .then(([insts, vals]) => {
        if (cancelled) return
        setOwnInstances(insts)
        setOwnValues(vals)
      })
      .catch((err) => console.error('Failed to load entity tags:', err))
    return () => {
      cancelled = true
    }
  }, [tagRepo, entityType, entityId, localVersion, externalVersion])

  const effectiveTags = useMemo(
    () =>
      resolveEffectiveTags(
        parentEffectiveTags,
        ownInstances,
        ownValues,
        { entityType, entityId, label: entityLabel },
        tagPropertiesMap
      ),
    [parentEffectiveTags, ownInstances, ownValues, entityType, entityId, entityLabel, tagPropertiesMap]
  )

  const ownOrMerged = effectiveTags.filter((t) => t.origin === 'own' || t.origin === 'merged')
  const inheritedOnly = showInherited ? effectiveTags.filter((t) => t.origin === 'inherited') : []
  const dedupedExtraInherited = useMemo(() => {
    if (!showInherited || extraInheritedTags.length === 0) return []
    return extraInheritedTags.filter((extra) => {
      const props = tagPropertiesMap[extra.tagId] || []
      const duplicated = effectiveTags.some(
        (existing) =>
          existing.tagId === extra.tagId &&
          (existing.instanceId === extra.instanceId ||
            ((existing.presetId ?? '') === (extra.presetId ?? '') &&
              areTagPropertiesEqual(existing.values, extra.values, props)))
      )
      return !duplicated
    })
  }, [showInherited, extraInheritedTags, effectiveTags, tagPropertiesMap])

  const bump = () => {
    setLocalVersion((v) => v + 1)
    onChanged?.()
  }

  const handleAddTag = async (tag: Tag) => {
    const hasPrimary = ownInstances.some((i) => i.tag_id === tag.id && (i.instance_id ?? '') === '')
    const nextInstanceId = hasPrimary ? generateTagInstanceId() : ''
    const next: EntityTagInstance[] = [
      ...ownInstances,
      { entity_type: entityType, entity_id: entityId, tag_id: tag.id, instance_id: nextInstanceId },
    ]
    await tagRepo.setEntityTagInstances(entityType, entityId, next)
    bump()
  }

  const handleAddPreset = async (preset: TagPreset) => {
    const hasPrimary = ownInstances.some(
      (i) => i.tag_id === preset.tag_id && (i.instance_id ?? '') === ''
    )
    const nextInstanceId = hasPrimary ? generateTagInstanceId() : ''
    const next: EntityTagInstance[] = [
      ...ownInstances,
      {
        entity_type: entityType,
        entity_id: entityId,
        tag_id: preset.tag_id,
        instance_id: nextInstanceId,
        preset_id: preset.id,
      },
    ]
    await tagRepo.setEntityTagInstances(entityType, entityId, next)
    for (const [propId, val] of Object.entries(preset.preset_values || {})) {
      if (val === undefined || val === null || val === '') continue
      await tagRepo.setEntityTagValue({
        entity_type: entityType,
        entity_id: entityId,
        tag_id: preset.tag_id,
        instance_id: nextInstanceId,
        property_id: propId,
        val_json: JSON.stringify(val),
        val_num_min: typeof val === 'number' ? val : (val as any)?.min ?? undefined,
        val_num_max: typeof val === 'number' ? val : (val as any)?.max ?? undefined,
      })
    }
    bump()
  }

  const handleCreateTag = async (name: string) => {
    const [liveTags, trashedTags] = await Promise.all([
      Promise.resolve(tagRepo.listTags()),
      Promise.resolve(tagRepo.listTrashedTags()),
    ])
    const existingIds = new Set<string>([...liveTags, ...trashedTags].map((t) => t.id))
    const newTag = await tagRepo.createTag({
      id: generateUniqueEntityUid('tag_', name, existingIds),
      name,
      color: '#8b5cf6',
    })
    setCreatedTagsMap((prev) => ({ ...prev, [newTag.id]: newTag }))
    await handleAddTag(newTag)
  }

  const handleRemoveTag = async (tagId: string, instanceId: string) => {
    const next = ownInstances.filter(
      (i) => !(i.tag_id === tagId && (i.instance_id ?? '') === instanceId)
    )
    await tagRepo.setEntityTagInstances(entityType, entityId, next)
    await tagRepo.deleteEntityTagInstanceValues(entityType, entityId, tagId, instanceId)
    bump()
  }

  const handleUpdatePropertyValue = async (
    tagId: string,
    instanceId: string,
    propertyId: string,
    rawVal: any,
    numMin?: number,
    numMax?: number
  ) => {
    const isEmpty =
      rawVal === undefined ||
      rawVal === null ||
      rawVal === '' ||
      (Array.isArray(rawVal) && rawVal.length === 0)

    if (isEmpty) {
      await tagRepo.deleteEntityTagValue(entityType, entityId, tagId, propertyId, instanceId)
    } else {
      const record: EntityTagValue = {
        entity_type: entityType,
        entity_id: entityId,
        tag_id: tagId,
        instance_id: instanceId,
        property_id: propertyId,
        val_json: JSON.stringify(rawVal),
        val_num_min: numMin,
        val_num_max: numMax,
      }
      await tagRepo.setEntityTagValue(record)
    }

    bump()

    if (!isEmpty && instanceId === '' && (entityType === 'document' || entityType === 'folder')) {
      const affectedCount = await tagRepo.countDescendantPropertyOverrides(
        entityType,
        entityId,
        tagId,
        propertyId
      )
      if (affectedCount > 0) {
        const tagDef = tagDefinitions[tagId]
        const propDef = (tagPropertiesMap[tagId] || []).find((p) => p.id === propertyId)
        setOverrideConfirm({
          tagId,
          tagName: tagDef?.name || tagId,
          propertyId,
          propertyName: propDef?.name || propertyId,
          affectedCount,
        })
      }
    }
  }

  const handleOverrideInherited = async (item: EffectiveTagInstance) => {
    const alreadyExists = ownInstances.some(
      (i) => i.tag_id === item.tagId && (i.instance_id ?? '') === item.instanceId
    )
    if (alreadyExists) return
    const next: EntityTagInstance[] = [
      ...ownInstances,
      {
        entity_type: entityType,
        entity_id: entityId,
        tag_id: item.tagId,
        instance_id: item.instanceId,
        preset_id: item.presetId ?? null,
      },
    ]
    await tagRepo.setEntityTagInstances(entityType, entityId, next)
    bump()
  }

  return (
    <div
      data-testid={`entity-tag-bar-${entityType}-${entityId}`}
      className={`flex flex-wrap items-center gap-1.5 ${compact ? 'text-[11px]' : 'text-xs'}`}
    >
      {ownOrMerged.map((item) => {
        const tagDef: Tag = tagDefinitions[item.tagId] || {
          id: item.tagId,
          name: item.tagId,
          color: '#8b5cf6',
          created_at: 0,
          updated_at: 0,
        }
        return (
          <TagBadge
            key={`${item.tagId}::${item.instanceId}`}
            tag={tagDef}
            presetId={item.presetId}
            properties={tagPropertiesMap[item.tagId] || []}
            values={item.values}
            propertySources={item.propertySources}
            presets={presets}
            allTags={allTags}
            onNavigateToTag={onNavigateToTag}
            onUpdateValue={(propId, rawVal, numMin, numMax) =>
              handleUpdatePropertyValue(item.tagId, item.instanceId, propId, rawVal, numMin, numMax)
            }
            onRemove={() => handleRemoveTag(item.tagId, item.instanceId)}
          />
        )
      })}

      {inheritedOnly.map((item) => {
        const tagDef: Tag = tagDefinitions[item.tagId] || {
          id: item.tagId,
          name: item.tagId,
          color: '#8b5cf6',
          created_at: 0,
          updated_at: 0,
        }
        return (
          <TagBadge
            key={`inherited-${item.source.entityType}-${item.source.entityId}-${item.tagId}::${item.instanceId}`}
            tag={tagDef}
            presetId={item.presetId}
            properties={tagPropertiesMap[item.tagId] || []}
            values={item.values}
            presets={presets}
            allTags={allTags}
            inherited
            inheritedSourceLabel={formatSpatialSourceLabel(item.inheritedFrom ?? item.source)}
            onOverride={
              allowOverrideInherited && item.instanceId !== ''
                ? () => handleOverrideInherited(item)
                : undefined
            }
          />
        )
      })}

      {dedupedExtraInherited.map((item) => {
        const tagDef: Tag = tagDefinitions[item.tagId] || {
          id: item.tagId,
          name: item.tagId,
          color: '#8b5cf6',
          created_at: 0,
          updated_at: 0,
        }
        return (
          <TagBadge
            key={`extra-inherited-${item.source.entityType}-${item.source.entityId}-${item.tagId}::${item.instanceId}`}
            tag={tagDef}
            presetId={item.presetId}
            properties={tagPropertiesMap[item.tagId] || []}
            values={item.values}
            presets={presets}
            allTags={allTags}
            onNavigateToTag={onNavigateToTag}
            inherited
            inheritedSourceLabel={formatSpatialSourceLabel(item.inheritedFrom ?? item.source)}
          />
        )
      })}

      <button
        type="button"
        onMouseDown={(e) => {
          e.preventDefault()
          e.stopPropagation()
        }}
        onClick={(e) => {
          e.stopPropagation()
          const rect = e.currentTarget.getBoundingClientRect()
          setPickerAnchor({ x: rect.left, y: rect.bottom + 4 })
        }}
        data-testid={`add-entity-tag-btn-${entityType}-${entityId}`}
        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-dashed border-border/70 text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
      >
        <Plus className="w-2.5 h-2.5" />
        <span>标签</span>
      </button>

      {pickerAnchor && (
        <TagAutocompleteModal
          existingTags={allTags}
          presets={presets}
          currentTagIds={ownInstances.map((i) => i.tag_id)}
          anchorPosition={pickerAnchor}
          onSelectTag={handleAddTag}
          onSelectPreset={handleAddPreset}
          onCreateTag={handleCreateTag}
          onClose={() => setPickerAnchor(null)}
        />
      )}

      <Dialog open={Boolean(overrideConfirm)} onOpenChange={(open) => !open && setOverrideConfirm(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>覆盖下属已设置的同名属性？</DialogTitle>
            <DialogDescription>
              {overrideConfirm && (
                <>
                  检测到下属有{' '}
                  <strong className="text-foreground">{overrideConfirm.affectedCount}</strong>{' '}
                  处记录单独设置了 #{overrideConfirm.tagName} 的「{overrideConfirm.propertyName}」属性。
                  是否清除这些下属独立覆写值，使其统一继承当前设置？
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setOverrideConfirm(null)}
              data-testid="keep-descendant-overrides-btn"
            >
              仅更新当前层
            </Button>
            <Button
              type="button"
              onClick={async () => {
                if (overrideConfirm && (entityType === 'document' || entityType === 'folder')) {
                  await tagRepo.clearDescendantPropertyOverrides(
                    entityType,
                    entityId,
                    overrideConfirm.tagId,
                    overrideConfirm.propertyId
                  )
                  setOverrideConfirm(null)
                  bump()
                }
              }}
              data-testid="confirm-clear-descendant-overrides-btn"
            >
              覆盖下属 {overrideConfirm?.affectedCount ?? 0} 项
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
