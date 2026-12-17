import React, { useState, useEffect } from 'react'
import { useAppStore } from '../store/useAppStore'
import { Card } from '@/components/ui'
import type { Tag, TagProperty, Property, TagRelation, TagPreset, PropertyType, PropertyOptionsConfig } from '../types/domain'
import type { TagRepository } from '../db/repositories/tag-repo'
import type { EffectiveTagProperty, TagSchemaCache } from '../services/tag-schema-cache'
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
  tagRepo: TagRepository
  tagSchemaCache?: TagSchemaCache
  onSelectTagForQuery?: (tagId: string) => void
}

export const TagManagerView: React.FC<TagManagerViewProps> = ({ tagRepo, tagSchemaCache, onSelectTagForQuery }) => {
  const storeSelectedTagId = useAppStore((s) => s.selectedTagId)
  const [tags, setTags] = useState<Tag[]>([])
  const [selectedTagId, setSelectedTagId] = useState<string | null>(storeSelectedTagId || null)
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

  const reloadAllProperties = () => {
    setAllProperties(tagRepo.listAllProperties())
  }

  const reloadTags = () => {
    const list = tagRepo.listTags()
    setTags(list)
    useAppStore.getState().setTags(list)
    const storeSelected = useAppStore.getState().selectedTagId
    if (storeSelected && list.some((t) => t.id === storeSelected)) {
      setSelectedTagId(storeSelected)
    } else if (!selectedTagId && list.length > 0) {
      setSelectedTagId(list[0].id)
    }
    reloadAllProperties()
    setAllPresets(tagRepo.listAllPresets())
  }

  const computeInheritedProperties = (tagId: string, ownProps: TagProperty[]): EffectiveTagProperty[] => {
    if (tagSchemaCache) {
      return tagSchemaCache.getEffectiveProperties(tagId).filter((p) => p.inheritedFromTagId !== null)
    }
    const seenIds = new Set(ownProps.map((p) => p.id))
    const currentTags = tagRepo.listTags()
    const tagNameMap = new Map(currentTags.map((t) => [t.id, t.name]))
    const result: EffectiveTagProperty[] = []
    for (const ancId of tagRepo.getAncestorTagIds(tagId)) {
      for (const prop of tagRepo.getTagProperties(ancId)) {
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
    }
    return result
  }

  const reloadSelectedTagDetails = (tagId: string) => {
    const ownProps = tagRepo.getTagProperties(tagId)
    setProperties(ownProps)
    setInheritedProperties(computeInheritedProperties(tagId, ownProps))
    setRelations(tagRepo.getTagRelations(tagId))
    setPresets(tagRepo.getTagPresets(tagId))
    setAllPresets(tagRepo.listAllPresets())
    setParentTags(tagRepo.getParentTags(tagId))
    setChildTags(tagRepo.getChildTags(tagId))
    reloadAllProperties()
  }

  useEffect(() => {
    reloadTags()
  }, [])

  useEffect(() => {
    if (storeSelectedTagId && tags.some((t) => t.id === storeSelectedTagId)) {
      setSelectedTagId(storeSelectedTagId)
    }
  }, [storeSelectedTagId, tags])

  useEffect(() => {
    if (selectedTagId) {
      reloadSelectedTagDetails(selectedTagId)
    }
  }, [selectedTagId])

  const selectedTag = tags.find((t) => t.id === selectedTagId)

  // Handlers: Tag Creation & Deletion
  const handleCreateTag = (name: string, icon: string) => {
    const id = `tag_${Date.now().toString(36)}`
    tagRepo.createTag({
      id,
      name,
      icon,
    })
    reloadTags()
    setSelectedTagId(id)
  }

  const handleDeleteTag = (id: string) => {
    tagRepo.trashTag(id)
    const remaining = tagRepo.listTags()
    setTags(remaining)
    useAppStore.getState().setTags(remaining)
    if (selectedTagId === id) {
      setSelectedTagId(remaining.length > 0 ? remaining[0].id : null)
    }
  }

  // Handlers: Hierarchy (Parent & Child tags)
  const handleAddParentTag = (parentId: string) => {
    if (!selectedTagId) return
    try {
      tagRepo.addParentTag(selectedTagId, parentId)
      reloadSelectedTagDetails(selectedTagId)
    } catch (err: any) {
      alert(err.message || '添加父标签失败')
    }
  }

  const handleRemoveParentTag = (parentId: string) => {
    if (!selectedTagId) return
    tagRepo.removeParentTag(selectedTagId, parentId)
    reloadSelectedTagDetails(selectedTagId)
  }

  // Handlers: Dynamic Evolution (Merge & Demote & Promote)
  const handleConfirmMerge = (targetTagId: string) => {
    if (!selectedTagId || !targetTagId) return
    try {
      tagRepo.mergeTags(selectedTagId, targetTagId)
      setIsMergeModalOpen(false)
      reloadTags()
      setSelectedTagId(targetTagId)
    } catch (err: any) {
      alert(err.message || '合并标签失败')
    }
  }

  const handleConfirmDemote = (parentTagId: string, presetName: string) => {
    if (!selectedTagId || !parentTagId) return
    try {
      tagRepo.demoteTagToPreset(selectedTagId, parentTagId, {
        preset_name: presetName.trim() || undefined,
      })
      setIsDemoteModalOpen(false)
      reloadTags()
      setSelectedTagId(parentTagId)
    } catch (err: any) {
      alert(err.message || '降级收编失败')
    }
  }

  const handlePromotePreset = (presetId: string) => {
    try {
      const p = presets.find((x) => x.id === presetId)
      const confirmed = window.confirm(
        `确定将快捷预设【${p?.name || presetId}】提拔为独立的顶级实体标签吗？\n\n提拔后将：\n1. 创建独立标签并继承当前属性配置；\n2. 批量将命中此预设特征的段落标签升级为新标签；\n3. 销毁当前预设并在两标签间建立【形态】关联网络。`
      )
      if (!confirmed) return
      const newTag = tagRepo.promotePresetToTag(presetId)
      reloadTags()
      setSelectedTagId(newTag.id)
    } catch (err: any) {
      alert(err.message || '提拔预设失败')
    }
  }

  // Handlers: Property Management
  const handleAttachProperty = (propertyId: string) => {
    if (!selectedTagId || !propertyId) return
    tagRepo.attachPropertyToTag(selectedTagId, propertyId)
    reloadSelectedTagDetails(selectedTagId)
    reloadAllProperties()
  }

  const handleDetachProperty = (propertyId: string) => {
    if (!selectedTagId) return
    tagRepo.detachPropertyFromTag(selectedTagId, propertyId)
    reloadSelectedTagDetails(selectedTagId)
    reloadAllProperties()
  }

  const handleDeleteUnattachedProperty = (propertyId: string) => {
    if (!propertyId) return
    tagRepo.trashProperty(propertyId)
    if (selectedTagId) reloadSelectedTagDetails(selectedTagId)
    reloadAllProperties()
  }

  const handleAddProperty = (name: string, type: PropertyType, optionsConfig?: PropertyOptionsConfig) => {
    if (!selectedTagId) return
    const id = `prop_${Date.now().toString(36)}`
    tagRepo.addTagProperty({
      id,
      tag_id: selectedTagId,
      name,
      type,
      options_json: optionsConfig ? JSON.stringify(optionsConfig) : undefined,
    })
    reloadSelectedTagDetails(selectedTagId)
    reloadAllProperties()
  }

  const handleUpdateProperty = (
    propertyId: string,
    name: string,
    type: PropertyType,
    optionsConfig?: PropertyOptionsConfig
  ) => {
    tagRepo.updateTagProperty(propertyId, {
      name,
      type,
      options_json: optionsConfig ? JSON.stringify(optionsConfig) : undefined,
    })
    if (selectedTagId) reloadSelectedTagDetails(selectedTagId)
    reloadAllProperties()
  }

  const handleDeleteProperty = (propertyId: string) => {
    tagRepo.trashProperty(propertyId)
    if (selectedTagId) reloadSelectedTagDetails(selectedTagId)
    reloadAllProperties()
  }

  // Handlers: Presets (Shortcuts)
  const handleSavePreset = (data: {
    id?: string
    name: string
    icon: string
    color: string
    preset_values: Record<string, any>
  }) => {
    if (!selectedTagId) return
    if (data.id) {
      tagRepo.updateTagPreset(data.id, {
        name: data.name,
        icon: data.icon,
        color: data.color,
        preset_values: data.preset_values,
      })
    } else {
      tagRepo.createTagPreset({
        tag_id: selectedTagId,
        name: data.name,
        icon: data.icon,
        color: data.color,
        preset_values: data.preset_values,
      })
    }
    reloadSelectedTagDetails(selectedTagId)
  }

  const handleDeletePreset = (presetId: string) => {
    tagRepo.trashTagPreset(presetId)
    if (selectedTagId) reloadSelectedTagDetails(selectedTagId)
  }

  // Handlers: Relations
  const handleAddRelation = (data: {
    name: string
    inverseName?: string
    targetTagId: string
    isBidirectional: boolean
  }) => {
    if (!selectedTagId) return
    const id = `rel_${Date.now().toString(36)}`
    tagRepo.createTagRelation({
      id,
      source_tag_id: selectedTagId,
      relation_name: data.name,
      target_tag_id: data.targetTagId,
      inverse_name: data.inverseName,
      is_bidirectional: data.isBidirectional,
    })
    reloadSelectedTagDetails(selectedTagId)
  }

  const handleDeleteRelation = (relationId: string) => {
    tagRepo.deleteTagRelation(relationId)
    if (selectedTagId) reloadSelectedTagDetails(selectedTagId)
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
        onSelectTag={setSelectedTagId}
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
              onSelectTag={setSelectedTagId}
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
              onSelectTag={setSelectedTagId}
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
