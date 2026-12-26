import React, { useState, useEffect } from 'react'
import { useAppStore } from '../store/useAppStore'
import { Card } from '@/components/ui'
import type { Tag, TagProperty, Property, TagRelation, TagPreset, PropertyType, PropertyOptionsConfig } from '../types/domain'
import type { TagRepository } from '../db/repositories/tag-repo'
import type { MaybeAsyncRepo } from '../db/rpc-client'
import type { EffectiveTagProperty, TagSchemaCacheReader } from '../services/tag-schema-cache'
import { generateUniqueEntityUid } from '../utils/tag-uid'
import {
  TagSidebarList,
  TagDetailHeader,
  TagPropertiesSection,
  TagPresetsSection,
  TagRelationsSection,
  MergeTagModal,
  DemoteTagModal,
} from './tag-manager'

interface TagManagerViewProps {
  tagRepo: MaybeAsyncRepo<TagRepository>
  tagSchemaCache?: TagSchemaCacheReader
  initialTagId?: string | null
  onSelectedTagChange?: (tagId: string | null) => void
  onSelectTagForQuery?: (tagId: string) => void
}

export const TagManagerView: React.FC<TagManagerViewProps> = ({
  tagRepo,
  tagSchemaCache,
  initialTagId,
  onSelectedTagChange,
  onSelectTagForQuery,
}) => {
  const storeSelectedTagId = useAppStore((s) => s.selectedTagId)
  const effectiveInitialTagId = initialTagId !== undefined ? initialTagId : storeSelectedTagId
  const [tags, setTags] = useState<Tag[]>([])
  const [selectedTagId, setSelectedTagId] = useState<string | null>(effectiveInitialTagId || null)

  const handleSelectTag = (nextId: string | null) => {
    setSelectedTagId(nextId)
    onSelectedTagChange?.(nextId)
  }
  const [properties, setProperties] = useState<TagProperty[]>([])
  const [inheritedProperties, setInheritedProperties] = useState<EffectiveTagProperty[]>([])
  const [allProperties, setAllProperties] = useState<Property[]>([])
  const [relations, setRelations] = useState<TagRelation[]>([])
  const [parentTags, setParentTags] = useState<Tag[]>([])
  const [childTags, setChildTags] = useState<Tag[]>([])
  const [presets, setPresets] = useState<TagPreset[]>([])
  const [allPresets, setAllPresets] = useState<TagPreset[]>([])
  const [searchQuery, setSearchQuery] = useState('')

  // Tag Evolution Modals
  const [isMergeModalOpen, setIsMergeModalOpen] = useState(false)
  const [isDemoteModalOpen, setIsDemoteModalOpen] = useState(false)

  const reloadAllProperties = async () => {
    setAllProperties(await tagRepo.listAllProperties())
  }

  const reloadTags = async () => {
    const [list, allProps, allPresetsList] = await Promise.all([
      Promise.resolve(tagRepo.listTags()),
      Promise.resolve(tagRepo.listAllProperties()),
      Promise.resolve(tagRepo.listAllPresets()),
    ])
    setTags(list)
    useAppStore.getState().setTags(list)
    const preferredSelected = initialTagId !== undefined ? initialTagId : useAppStore.getState().selectedTagId
    if (preferredSelected && list.some((t) => t.id === preferredSelected)) {
      setSelectedTagId(preferredSelected)
    } else if (!selectedTagId && list.length > 0) {
      setSelectedTagId(list[0].id)
    }
    setAllProperties(allProps)
    setAllPresets(allPresetsList)
  }

  const computeInheritedProperties = async (
    tagId: string,
    ownProps: TagProperty[]
  ): Promise<EffectiveTagProperty[]> => {
    if (tagSchemaCache) {
      return tagSchemaCache.getEffectiveProperties(tagId).filter((p) => p.inheritedFromTagId !== null)
    }
    const seenIds = new Set(ownProps.map((p) => p.id))
    const [currentTags, ancIds] = await Promise.all([
      Promise.resolve(tagRepo.listTags()),
      Promise.resolve(tagRepo.getAncestorTagIds(tagId)),
    ])
    const tagNameMap = new Map(currentTags.map((t) => [t.id, t.name]))
    const ancPropsList = await Promise.all(
      ancIds.map((ancId) => Promise.resolve(tagRepo.getTagProperties(ancId)))
    )
    const result: EffectiveTagProperty[] = []
    ancIds.forEach((ancId, idx) => {
      for (const prop of ancPropsList[idx]) {
        if (!seenIds.has(prop.id)) {
          seenIds.add(prop.id)
          result.push({
            ...prop,
            tag_id: tagId,
            inheritedFromTagId: ancId,
            inheritedFromTagName: tagNameMap.get(ancId) ?? ancId,
          })
        }
      }
    })
    return result
  }

  const reloadSelectedTagDetails = async (tagId: string) => {
    const [ownProps, rels, tagPresets, allPresetsList, pTags, cTags] = await Promise.all([
      Promise.resolve(tagRepo.getTagProperties(tagId)),
      Promise.resolve(tagRepo.getTagRelations(tagId)),
      Promise.resolve(tagRepo.getTagPresets(tagId)),
      Promise.resolve(tagRepo.listAllPresets()),
      Promise.resolve(tagRepo.getParentTags(tagId)),
      Promise.resolve(tagRepo.getChildTags(tagId)),
    ])
    setProperties(ownProps)
    setInheritedProperties(await computeInheritedProperties(tagId, ownProps))
    setRelations(rels)
    setPresets(tagPresets)
    setAllPresets(allPresetsList)
    setParentTags(pTags)
    setChildTags(cTags)
    await reloadAllProperties()
  }

  useEffect(() => {
    void reloadTags()
  }, [])

  useEffect(() => {
    const preferred = initialTagId !== undefined ? initialTagId : storeSelectedTagId
    if (preferred && tags.some((t) => t.id === preferred)) {
      setSelectedTagId(preferred)
    }
  }, [initialTagId, storeSelectedTagId, tags])

  useEffect(() => {
    if (selectedTagId) {
      void reloadSelectedTagDetails(selectedTagId)
    }
  }, [selectedTagId])

  const selectedTag = tags.find((t) => t.id === selectedTagId)

  // Handlers: Tag Creation & Deletion
  const handleCreateTag = async (name: string, icon: string) => {
    const [liveTags, trashedTags] = await Promise.all([
      Promise.resolve(tagRepo.listTags()),
      Promise.resolve(tagRepo.listTrashedTags()),
    ])
    const existingIds = new Set<string>([...liveTags, ...trashedTags].map((t) => t.id))
    const id = generateUniqueEntityUid('tag_', name, existingIds)
    await tagRepo.createTag({
      id,
      name,
      icon: icon || undefined,
    })
    await reloadTags()
    setSelectedTagId(id)
  }

  const handleDeleteTag = async (id: string) => {
    await tagRepo.trashTag(id)
    const remaining = await tagRepo.listTags()
    setTags(remaining)
    useAppStore.getState().setTags(remaining)
    if (selectedTagId === id) {
      setSelectedTagId(remaining.length > 0 ? remaining[0].id : null)
    }
  }

  // Handlers: Hierarchy (Parent & Child tags)
  const handleAddParentTag = async (parentId: string) => {
    if (!selectedTagId) return
    try {
      await tagRepo.addParentTag(selectedTagId, parentId)
      await reloadSelectedTagDetails(selectedTagId)
    } catch (err: any) {
      alert(err.message || '添加父标签失败')
    }
  }

  const handleRemoveParentTag = async (parentId: string) => {
    if (!selectedTagId) return
    await tagRepo.removeParentTag(selectedTagId, parentId)
    await reloadSelectedTagDetails(selectedTagId)
  }

  // Handlers: Dynamic Evolution (Merge & Demote & Promote)
  const handleConfirmMerge = async (targetTagId: string) => {
    if (!selectedTagId || !targetTagId) return
    try {
      await tagRepo.mergeTags(selectedTagId, targetTagId)
      setIsMergeModalOpen(false)
      await reloadTags()
      setSelectedTagId(targetTagId)
    } catch (err: any) {
      alert(err.message || '合并标签失败')
    }
  }

  const handleConfirmDemote = async (parentTagId: string, presetName: string) => {
    if (!selectedTagId || !parentTagId) return
    try {
      await tagRepo.demoteTagToPreset(selectedTagId, parentTagId, {
        preset_name: presetName.trim() || undefined,
      })
      setIsDemoteModalOpen(false)
      await reloadTags()
      setSelectedTagId(parentTagId)
    } catch (err: any) {
      alert(err.message || '降级收编失败')
    }
  }

  const handlePromotePreset = async (presetId: string) => {
    try {
      const p = presets.find((x) => x.id === presetId)
      const confirmed = window.confirm(
        `确定将快捷预设【${p?.name || presetId}】提拔为独立的顶级实体标签吗？\n\n提拔后将：\n1. 创建独立标签并继承当前属性配置；\n2. 批量将命中此预设特征的段落标签升级为新标签；\n3. 销毁当前预设并在两标签间建立【形态】关联网络。`
      )
      if (!confirmed) return
      const newTag = await tagRepo.promotePresetToTag(presetId)
      await reloadTags()
      setSelectedTagId(newTag.id)
    } catch (err: any) {
      alert(err.message || '提拔预设失败')
    }
  }

  // Handlers: Property Management
  const handleAttachProperty = async (propertyId: string) => {
    if (!selectedTagId || !propertyId) return
    await tagRepo.attachPropertyToTag(selectedTagId, propertyId)
    await reloadSelectedTagDetails(selectedTagId)
    await reloadAllProperties()
  }

  const handleDetachProperty = async (propertyId: string) => {
    if (!selectedTagId) return
    await tagRepo.detachPropertyFromTag(selectedTagId, propertyId)
    await reloadSelectedTagDetails(selectedTagId)
    await reloadAllProperties()
  }

  const handleDeleteUnattachedProperty = async (propertyId: string) => {
    if (!propertyId) return
    await tagRepo.trashProperty(propertyId)
    if (selectedTagId) await reloadSelectedTagDetails(selectedTagId)
    await reloadAllProperties()
  }

  const handleAddProperty = async (name: string, type: PropertyType, optionsConfig?: PropertyOptionsConfig) => {
    if (!selectedTagId) return
    const id = `prop_${Date.now().toString(36)}`
    await tagRepo.addTagProperty({
      id,
      tag_id: selectedTagId,
      name,
      type,
      options_json: optionsConfig ? JSON.stringify(optionsConfig) : undefined,
    })
    await reloadSelectedTagDetails(selectedTagId)
    await reloadAllProperties()
  }

  const handleUpdateProperty = async (
    propertyId: string,
    name: string,
    type: PropertyType,
    optionsConfig?: PropertyOptionsConfig
  ) => {
    await tagRepo.updateTagProperty(propertyId, {
      name,
      type,
      options_json: optionsConfig ? JSON.stringify(optionsConfig) : undefined,
    })
    if (selectedTagId) await reloadSelectedTagDetails(selectedTagId)
    await reloadAllProperties()
  }

  const handleDeleteProperty = async (propertyId: string) => {
    await tagRepo.trashProperty(propertyId)
    if (selectedTagId) await reloadSelectedTagDetails(selectedTagId)
    await reloadAllProperties()
  }

  // Handlers: Presets (Shortcuts)
  const handleSavePreset = async (data: {
    id?: string
    name: string
    icon: string
    color: string
    preset_values: Record<string, any>
  }) => {
    if (!selectedTagId) return
    if (data.id) {
      await tagRepo.updateTagPreset(data.id, {
        name: data.name,
        icon: data.icon,
        color: data.color,
        preset_values: data.preset_values,
      })
    } else {
      await tagRepo.createTagPreset({
        tag_id: selectedTagId,
        name: data.name,
        icon: data.icon,
        color: data.color,
        preset_values: data.preset_values,
      })
    }
    await reloadSelectedTagDetails(selectedTagId)
  }

  const handleDeletePreset = async (presetId: string) => {
    await tagRepo.trashTagPreset(presetId)
    if (selectedTagId) await reloadSelectedTagDetails(selectedTagId)
  }

  // Handlers: Relations
  const handleAddRelation = async (data: {
    name: string
    inverseName?: string
    targetTagId: string
    isBidirectional: boolean
  }) => {
    if (!selectedTagId) return
    const id = `rel_${Date.now().toString(36)}`
    await tagRepo.createTagRelation({
      id,
      source_tag_id: selectedTagId,
      relation_name: data.name,
      target_tag_id: data.targetTagId,
      inverse_name: data.inverseName,
      is_bidirectional: data.isBidirectional,
    })
    await reloadSelectedTagDetails(selectedTagId)
  }

  const handleDeleteRelation = async (relationId: string) => {
    await tagRepo.deleteTagRelation(relationId)
    if (selectedTagId) await reloadSelectedTagDetails(selectedTagId)
  }

  return (
    <div className="h-full flex gap-6">
      {/* Left Column: Tag List Panel */}
      <TagSidebarList
        tags={tags}
        allPresets={allPresets}
        selectedTagId={selectedTagId}
        searchQuery={searchQuery}
        onSearchQueryChange={setSearchQuery}
        onSelectTag={handleSelectTag}
        onCreateTag={handleCreateTag}
        onDeleteTag={handleDeleteTag}
      />

      {/* Right Column: Selected Tag Schema & Relations */}
      <Card className="flex-1 p-6 overflow-y-auto space-y-6 shadow-none">
        {selectedTag ? (
          <>
            <TagDetailHeader
              selectedTag={selectedTag}
              tags={tags}
              tagRepo={tagRepo}
              parentTags={parentTags}
              childTags={childTags}
              onSelectTag={handleSelectTag}
              onSelectTagForQuery={onSelectTagForQuery}
              onDeleteTag={handleDeleteTag}
              onAddParentTag={handleAddParentTag}
              onRemoveParentTag={handleRemoveParentTag}
              onOpenMergeModal={() => setIsMergeModalOpen(true)}
              onOpenDemoteModal={() => setIsDemoteModalOpen(true)}
            />

            <TagPropertiesSection
              tagId={selectedTag.id}
              properties={properties}
              inheritedProperties={inheritedProperties}
              allProperties={allProperties}
              tags={tags}
              allPresets={allPresets}
              onSelectTag={handleSelectTag}
              onAttachProperty={handleAttachProperty}
              onDetachProperty={handleDetachProperty}
              onDeleteUnattachedProperty={handleDeleteUnattachedProperty}
              onAddProperty={handleAddProperty}
              onUpdateProperty={handleUpdateProperty}
              onDeleteProperty={handleDeleteProperty}
            />

            <TagPresetsSection
              selectedTag={selectedTag}
              properties={properties}
              allProperties={allProperties}
              presets={presets}
              tags={tags}
              searchQuery={searchQuery}
              onSavePreset={handleSavePreset}
              onDeletePreset={handleDeletePreset}
              onPromotePreset={handlePromotePreset}
            />

            <TagRelationsSection
              selectedTag={selectedTag}
              tags={tags}
              relations={relations}
              onAddRelation={handleAddRelation}
              onDeleteRelation={handleDeleteRelation}
            />
          </>
        ) : (
          <div className="py-20 text-center text-sm text-muted-foreground">
            请选择或创建一个标签以管理属性和关系
          </div>
        )}
      </Card>

      {/* Merge Tag Modal */}
      <MergeTagModal
        isOpen={isMergeModalOpen}
        sourceTag={selectedTag || null}
        tags={tags}
        onConfirm={handleConfirmMerge}
        onClose={() => setIsMergeModalOpen(false)}
      />

      {/* Demote Tag to Preset Modal */}
      <DemoteTagModal
        isOpen={isDemoteModalOpen}
        sourceTag={selectedTag || null}
        tags={tags}
        onConfirm={handleConfirmDemote}
        onClose={() => setIsDemoteModalOpen(false)}
      />
    </div>
  )
}
