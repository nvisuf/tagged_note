import React, { useState, useEffect } from 'react'
import { Tag as TagIcon, Plus, Trash2, ArrowRight, Share2, Layers, Edit2, Check, X, Link2, Unlink, Zap, Search } from 'lucide-react'
import { Button } from '../components/ui/button'
import { useAppStore } from '../store/useAppStore'
import type { Tag, TagProperty, Property, TagRelation, TagPreset, PropertyType, PropertyOptionsConfig } from '../types/domain'
import { parseOptionsConfig } from '../types/domain'
import { PropertyOptionsEditor } from '../components/schema/PropertyOptionsEditor'
import type { TagRepository } from '../db/repositories/tag-repo'

interface TagManagerViewProps {
  tagRepo: TagRepository
  onSelectTagForQuery?: (tagId: string) => void
}

export const TagManagerView: React.FC<TagManagerViewProps> = ({ tagRepo, onSelectTagForQuery }) => {
  const storeSelectedTagId = useAppStore((s) => s.selectedTagId)
  const [tags, setTags] = useState<Tag[]>([])
  const [selectedTagId, setSelectedTagId] = useState<string | null>(storeSelectedTagId || null)
  const [properties, setProperties] = useState<TagProperty[]>([])
  const [allProperties, setAllProperties] = useState<Property[]>([])
  const [selectedReusePropId, setSelectedReusePropId] = useState<string>('')
  const [relations, setRelations] = useState<TagRelation[]>([])
  const [parentTags, setParentTags] = useState<Tag[]>([])
  const [childTags, setChildTags] = useState<Tag[]>([])
  const [isAddingParent, setIsAddingParent] = useState(false)
  const [parentSearchText, setParentSearchText] = useState('')
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')

  // Preset (Shortcut tag) states
  const [presets, setPresets] = useState<TagPreset[]>([])
  const [allPresets, setAllPresets] = useState<TagPreset[]>([])
  const [editingPresetId, setEditingPresetId] = useState<string | null>(null)
  const [presetName, setPresetName] = useState('')
  const [presetIcon, setPresetIcon] = useState('⚡')
  const [presetColor, setPresetColor] = useState('#f59e0b')
  const [presetValues, setPresetValues] = useState<Record<string, any>>({})

  // Property editing states
  const [editingPropId, setEditingPropId] = useState<string | null>(null)
  const [editingPropName, setEditingPropName] = useState('')
  const [editingPropType, setEditingPropType] = useState<PropertyType>('text')
  const [editingPropOptions, setEditingPropOptions] = useState<PropertyOptionsConfig>({ options: [] })

  // Form states
  const [newTagName, setNewTagName] = useState('')
  const [newTagIcon, setNewTagIcon] = useState('🏷️')
  const [newPropName, setNewPropName] = useState('')
  const [newPropType, setNewPropType] = useState<PropertyType>('text')
  const [newPropOptions, setNewPropOptions] = useState<PropertyOptionsConfig>({ options: [] })
  const [newRelName, setNewRelName] = useState('')
  const [newRelInverse, setNewRelInverse] = useState('')
  const [newRelTargetId, setNewRelTargetId] = useState<string>('')
  const [isBidi, setIsBidi] = useState(false)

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

  const reloadSelectedTagDetails = (tagId: string) => {
    setProperties(tagRepo.getTagProperties(tagId))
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
      setIsConfirmingDelete(false)
      setIsAddingParent(false)
      setParentSearchText('')
      setEditingPropId(null)
      setEditingPresetId(null)
      setPresetName('')
      setPresetValues({})
      reloadSelectedTagDetails(selectedTagId)
      // Set initial relation target to another tag if available
      const otherTag = tags.find((t) => t.id !== selectedTagId)
      if (otherTag && !newRelTargetId) {
        setNewRelTargetId(otherTag.id)
      }
    }
  }, [selectedTagId, tags])

  const selectedTag = tags.find((t) => t.id === selectedTagId)

  const candidateParents = selectedTag
    ? tagRepo
        .getCandidateParentTags(selectedTag.id)
        .filter((t) => t.name.toLowerCase().includes(parentSearchText.toLowerCase()))
    : []

  const handleCreateTag = () => {
    if (!newTagName.trim()) return
    const id = `tag_${Date.now().toString(36)}`
    tagRepo.createTag({
      id,
      name: newTagName.trim(),
      icon: newTagIcon,
    })
    setNewTagName('')
    reloadTags()
    setSelectedTagId(id)
  }

  const handleDeleteTag = (id: string) => {
    tagRepo.trashTag(id)
    const remaining = tagRepo.listTags()
    setTags(remaining)
    useAppStore.getState().setTags(remaining)
    setIsConfirmingDelete(false)
    if (selectedTagId === id) {
      setSelectedTagId(remaining.length > 0 ? remaining[0].id : null)
    }
  }

  const handleAddParentTag = (parentId: string) => {
    if (!selectedTagId) return
    try {
      tagRepo.addParentTag(selectedTagId, parentId)
      reloadSelectedTagDetails(selectedTagId)
      setIsAddingParent(false)
      setParentSearchText('')
    } catch (err: any) {
      alert(err.message || '添加父标签失败')
    }
  }

  const handleRemoveParentTag = (parentId: string) => {
    if (!selectedTagId) return
    tagRepo.removeParentTag(selectedTagId, parentId)
    reloadSelectedTagDetails(selectedTagId)
  }

  const unattachedProps = allProperties.filter((p) => !properties.some((ep) => ep.id === p.id))

  const handleAttachExistingProperty = () => {
    if (!selectedTagId || !selectedReusePropId) return
    tagRepo.attachPropertyToTag(selectedTagId, selectedReusePropId)
    setSelectedReusePropId('')
    reloadSelectedTagDetails(selectedTagId)
    reloadAllProperties()
  }

  const handleUnlinkProperty = (propId: string) => {
    if (!selectedTagId) return
    tagRepo.detachPropertyFromTag(selectedTagId, propId)
    reloadSelectedTagDetails(selectedTagId)
    reloadAllProperties()
  }

  const handleDeleteUnattachedProperty = () => {
    if (!selectedReusePropId) return
    tagRepo.trashProperty(selectedReusePropId)
    setSelectedReusePropId('')
    if (selectedTagId) reloadSelectedTagDetails(selectedTagId)
    reloadAllProperties()
  }

  const handleAddProperty = () => {
    if (!selectedTagId || !newPropName.trim()) return
    const id = `prop_${Date.now().toString(36)}`
    const isOptionsType = newPropType === 'select' || newPropType === 'multi_select'
    tagRepo.addTagProperty({
      id,
      tag_id: selectedTagId,
      name: newPropName.trim(),
      type: newPropType,
      options_json: isOptionsType ? JSON.stringify(newPropOptions) : undefined,
    })
    setNewPropName('')
    setNewPropOptions({ options: [] })
    reloadSelectedTagDetails(selectedTagId)
    reloadAllProperties()
  }

  const startEditProperty = (p: TagProperty) => {
    setEditingPropId(p.id)
    setEditingPropName(p.name)
    setEditingPropType(p.type)
    setEditingPropOptions(parseOptionsConfig(p.options_json))
  }

  const handleSavePropertySchema = (propId: string) => {
    if (!editingPropName.trim()) return
    const isOptionsType = editingPropType === 'select' || editingPropType === 'multi_select'
    tagRepo.updateTagProperty(propId, {
      name: editingPropName.trim(),
      type: editingPropType,
      options_json: isOptionsType ? JSON.stringify(editingPropOptions) : undefined,
    })
    setEditingPropId(null)
    if (selectedTagId) reloadSelectedTagDetails(selectedTagId)
    reloadAllProperties()
  }

  const handleDeleteProperty = (propId: string) => {
    tagRepo.trashProperty(propId)
    if (selectedTagId) reloadSelectedTagDetails(selectedTagId)
    reloadAllProperties()
  }

  const handleAddRelation = () => {
    if (!selectedTagId || !newRelName.trim()) return
    const targetId = newRelTargetId || (tags.find((t) => t.id !== selectedTagId)?.id)
    if (!targetId) return

    const id = `rel_${Date.now().toString(36)}`
    tagRepo.createTagRelation({
      id,
      source_tag_id: selectedTagId,
      relation_name: newRelName.trim(),
      target_tag_id: targetId,
      inverse_name: newRelInverse.trim() || undefined,
      is_bidirectional: isBidi,
    })

    setNewRelName('')
    setNewRelInverse('')
    reloadSelectedTagDetails(selectedTagId)
  }

  const handleDeleteRelation = (relId: string) => {
    tagRepo.deleteTagRelation(relId)
    if (selectedTagId) reloadSelectedTagDetails(selectedTagId)
  }

  // Preset (Shortcut tag) Handlers
  const handleSavePreset = () => {
    if (!selectedTagId || !presetName.trim()) return

    const cleanedValues: Record<string, any> = {}
    for (const [key, val] of Object.entries(presetValues)) {
      if (val !== undefined && val !== null && val !== '') {
        cleanedValues[key] = val
      }
    }

    if (editingPresetId) {
      tagRepo.updateTagPreset(editingPresetId, {
        name: presetName.trim(),
        icon: presetIcon,
        color: presetColor,
        preset_values: cleanedValues,
      })
    } else {
      tagRepo.createTagPreset({
        tag_id: selectedTagId,
        name: presetName.trim(),
        icon: presetIcon,
        color: presetColor,
        preset_values: cleanedValues,
      })
    }

    setEditingPresetId(null)
    setPresetName('')
    setPresetValues({})
    reloadSelectedTagDetails(selectedTagId)
  }

  const handleStartEditPreset = (preset: TagPreset) => {
    setEditingPresetId(preset.id)
    setPresetName(preset.name)
    setPresetIcon(preset.icon || '⚡')
    setPresetColor(preset.color || '#f59e0b')
    setPresetValues({ ...preset.preset_values })
  }

  const handleCancelEditPreset = () => {
    setEditingPresetId(null)
    setPresetName('')
    setPresetValues({})
  }

  const handleDeletePreset = (presetId: string) => {
    tagRepo.trashTagPreset(presetId)
    if (selectedTagId) reloadSelectedTagDetails(selectedTagId)
  }

  const q = searchQuery.toLowerCase().trim().replace(/^#/, '')

  const filteredTags = tags.filter((t) => {
    if (!q) return true
    // 1. Match tag name or UID
    if (t.name.toLowerCase().includes(q) || t.id.toLowerCase().includes(q)) {
      return true
    }
    // 2. Match any preset belonging to this tag (by name, id, or preset value)
    const tagPresets = allPresets.filter((p) => p.tag_id === t.id)
    return tagPresets.some((p) => {
      if (p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q)) {
        return true
      }
      return Object.values(p.preset_values).some((v) =>
        String(v).toLowerCase().includes(q)
      )
    })
  })

  return (
    <div className="h-full flex gap-6">
      {/* Left Column: Tag List */}
      <div className="w-72 bg-card border border-border rounded-xl p-4 flex flex-col shrink-0">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2 font-semibold text-sm">
            <TagIcon className="w-4 h-4 text-blue-500" />
            <span>标签库 ({tags.length})</span>
          </div>
          {searchQuery && (
            <span className="text-[10px] text-muted-foreground bg-muted px-1.5 py-0.5 rounded">
              匹配 {filteredTags.length} 项
            </span>
          )}
        </div>

        {/* Search tag input */}
        <div className="relative mb-3">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜索标签或快捷预设 (如: 3v, 维吉尔)..."
            className="w-full h-8 pl-8 pr-7 bg-muted/50 border border-input rounded text-xs text-foreground placeholder:text-muted-foreground/70 focus:outline-none focus:ring-1 focus:ring-primary"
            data-testid="tag-search-input"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground p-0.5"
              title="清除搜索"
              data-testid="clear-tag-search-btn"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        {/* Create tag row */}
        <div className="flex items-center gap-1.5 mb-3">
          <input
            type="text"
            value={newTagIcon}
            onChange={(e) => setNewTagIcon(e.target.value)}
            className="w-9 h-8 text-center bg-muted/60 border border-input rounded text-sm focus:outline-none"
            title="图标表情"
          />
          <input
            type="text"
            value={newTagName}
            onChange={(e) => setNewTagName(e.target.value)}
            placeholder="新标签名称..."
            className="flex-1 h-8 px-2.5 bg-muted/60 border border-input rounded text-xs focus:outline-none focus:ring-1 focus:ring-primary"
          />
          <Button size="sm" onClick={handleCreateTag} className="h-8 px-2.5 text-xs">
            <Plus className="w-3.5 h-3.5" />
            <span className="sr-only">新建标签</span>
          </Button>
        </div>

        {/* List of tags */}
        <div className="flex-1 overflow-y-auto space-y-1">
          {filteredTags.length === 0 ? (
            <div className="py-8 text-center text-xs text-muted-foreground">
              {searchQuery ? `未找到匹配 "${searchQuery}" 的标签或预设` : '暂无标签'}
            </div>
          ) : (
            filteredTags.map((t) => {
              const isSelected = t.id === selectedTagId
              const matchingPresetsForTag = allPresets.filter((p) => {
                if (p.tag_id !== t.id) return false
                if (!q) return false
                if (p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q)) return true
                return Object.values(p.preset_values).some((v) =>
                  String(v).toLowerCase().includes(q)
                )
              })

              return (
                <div
                  key={t.id}
                  onClick={() => {
                    setSelectedTagId(t.id)
                    setIsConfirmingDelete(false)
                  }}
                  className={`group flex items-center justify-between px-3 py-2 rounded-lg text-xs cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
                      : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                  }`}
                  data-testid={`tag-item-${t.id}`}
                >
                  <div className="flex flex-col min-w-0 pr-1 truncate">
                    <div className="flex items-center gap-2 truncate">
                      <span>{t.icon || '🏷️'}</span>
                      <span className="truncate">{t.name}</span>
                    </div>

                    {/* Matching presets preview if search query matches preset */}
                    {searchQuery && matchingPresetsForTag.length > 0 && (
                      <div className="flex items-center gap-1 mt-1 flex-wrap">
                        {matchingPresetsForTag.map((p) => (
                          <span
                            key={p.id}
                            className={`inline-flex items-center gap-0.5 text-[10px] px-1 py-0.5 rounded font-mono font-medium ${
                              isSelected
                                ? 'bg-primary-foreground/25 text-primary-foreground'
                                : 'bg-amber-500/15 text-amber-500 border border-amber-500/30'
                            }`}
                            data-testid={`matched-preset-${t.id}-${p.name}`}
                          >
                            <span>{p.icon || '⚡'}</span>
                            <span>#{p.name}</span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <button
                    onClick={(e) => {
                      e.stopPropagation()
                      handleDeleteTag(t.id)
                    }}
                    className={`opacity-0 group-hover:opacity-100 p-1 rounded transition-opacity shrink-0 ${
                      isSelected ? 'hover:text-destructive-foreground' : 'hover:text-destructive'
                    }`}
                    title="删除标签"
                    data-testid={`delete-tag-${t.id}`}
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              )
            })
          )}
        </div>
      </div>

      {/* Right Column: Selected Tag Schema & Relations */}
      <div className="flex-1 bg-card border border-border rounded-xl p-6 overflow-y-auto space-y-6">
        {selectedTag ? (
          <>
            {/* Header info */}
            <div className="flex items-start justify-between border-b border-border pb-4">
              <div className="flex items-start gap-3">
                <span className="text-3xl mt-0.5">{selectedTag.icon || '🏷️'}</span>
                <div>
                  <h2 className="text-xl font-bold text-foreground">{selectedTag.name}</h2>
                  <p className="text-xs text-muted-foreground font-mono mt-0.5">UID: {selectedTag.id}</p>

                  {/* 所属标签: [ 🏷️ DMC × ] [ 🏷️ 游戏角色 × ] [+ 添加标签] */}
                  <div className="flex items-center flex-wrap gap-1.5 mt-2 text-xs" data-testid="parent-tags-container">
                    <span className="text-muted-foreground font-medium mr-0.5 text-xs">所属标签:</span>
                    {parentTags.length === 0 && !isAddingParent && (
                      <span className="text-muted-foreground/60 italic mr-1 text-xs">无</span>
                    )}

                    {parentTags.map((pTag) => (
                      <span
                        key={pTag.id}
                        data-testid={`parent-tag-pill-${pTag.id}`}
                        onClick={() => setSelectedTagId(pTag.id)}
                        className="group/pill inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium border cursor-pointer transition-all hover:scale-[1.02]"
                        style={{
                          backgroundColor: pTag.color ? `${pTag.color}15` : 'rgba(59, 130, 246, 0.1)',
                          borderColor: pTag.color ? `${pTag.color}30` : 'rgba(59, 130, 246, 0.3)',
                          color: pTag.color || '#3b82f6',
                        }}
                        title={`点击查看父级标签：${pTag.name}`}
                      >
                        <span>{pTag.icon || '🏷️'}</span>
                        <span className="font-semibold">{pTag.name}</span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            handleRemoveParentTag(pTag.id)
                          }}
                          data-testid={`remove-parent-tag-${pTag.id}`}
                          className="opacity-0 group-hover/pill:opacity-100 hover:text-destructive p-0.5 -mr-1 rounded transition-opacity"
                          title="解除父级归属"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}

                    {/* [+ 添加标签] */}
                    <div className="relative inline-block">
                      <button
                        type="button"
                        onClick={() => {
                          setIsAddingParent(!isAddingParent)
                          setParentSearchText('')
                        }}
                        data-testid="add-parent-tag-btn"
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium text-primary hover:bg-primary/10 border border-primary/20 hover:border-primary/40 transition-colors cursor-pointer"
                        title="为当前标签添加父级分类标签"
                      >
                        <Plus className="w-3 h-3" />
                        <span>添加标签</span>
                      </button>

                      {isAddingParent && (
                        <div
                          className="absolute left-0 top-full mt-1.5 z-50 w-56 bg-popover text-popover-foreground rounded-lg shadow-xl border border-border p-2 space-y-1.5 animate-in fade-in zoom-in-95 duration-100"
                          data-testid="parent-tag-popover"
                        >
                          <div className="flex items-center justify-between pb-1 border-b border-border text-[10px] text-muted-foreground font-semibold uppercase tracking-wider">
                            <span>选择所属父标签</span>
                            <button
                              type="button"
                              onClick={() => setIsAddingParent(false)}
                              className="hover:text-foreground"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>

                          <div className="relative">
                            <input
                              type="text"
                              autoFocus
                              value={parentSearchText}
                              onChange={(e) => setParentSearchText(e.target.value)}
                              placeholder="搜索父标签..."
                              data-testid="parent-tag-search-input"
                              className="w-full text-xs px-2 py-1 pl-6 bg-background border border-border rounded focus:outline-none focus:ring-1 focus:ring-primary"
                            />
                            <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-1.5 top-1.5" />
                          </div>

                          <div className="max-h-40 overflow-y-auto space-y-0.5 pt-0.5">
                            {candidateParents.length === 0 ? (
                              <div className="text-[11px] text-muted-foreground py-2 text-center">
                                {parentSearchText ? '未找到匹配标签' : '无可选父标签（已全部添加或会导致闭环）'}
                              </div>
                            ) : (
                              candidateParents.map((cand) => (
                                <button
                                  key={cand.id}
                                  type="button"
                                  onClick={() => handleAddParentTag(cand.id)}
                                  data-testid={`candidate-parent-${cand.id}`}
                                  className="w-full flex items-center justify-between px-2 py-1 rounded hover:bg-accent text-left text-xs transition-colors cursor-pointer"
                                >
                                  <div className="flex items-center gap-1.5 truncate">
                                    <span>{cand.icon || '🏷️'}</span>
                                    <span className="font-medium truncate">{cand.name}</span>
                                  </div>
                                  <span className="text-[10px] text-muted-foreground font-mono shrink-0">
                                    {cand.id}
                                  </span>
                                </button>
                              ))
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* 包含子标签 (Sub-tags) */}
                  {childTags.length > 0 && (
                    <div className="flex items-center flex-wrap gap-1.5 mt-1 text-xs" data-testid="child-tags-container">
                      <span className="text-muted-foreground font-medium text-xs mr-0.5">下级标签:</span>
                      {childTags.map((cTag) => (
                        <span
                          key={cTag.id}
                          onClick={() => setSelectedTagId(cTag.id)}
                          data-testid={`child-tag-pill-${cTag.id}`}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-normal bg-muted/60 hover:bg-muted text-foreground border border-border cursor-pointer transition-colors"
                          title={`点击查看下级标签：${cTag.name}`}
                        >
                          <span>{cTag.icon || '🏷️'}</span>
                          <span>{cTag.name}</span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2">
                {onSelectTagForQuery && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => onSelectTagForQuery(selectedTag.id)}
                    className="gap-1.5 text-xs"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    查看打标的 Blocks
                  </Button>
                )}

                {isConfirmingDelete ? (
                  <div className="flex items-center gap-1.5 bg-destructive/10 border border-destructive/30 px-2 py-1 rounded-md animate-in fade-in duration-150">
                    <span className="text-xs text-destructive font-medium">确认删除?</span>
                    <Button
                      variant="destructive"
                      size="sm"
                      onClick={() => handleDeleteTag(selectedTag.id)}
                      className="h-7 px-2 text-xs"
                      data-testid="confirm-delete-tag-btn"
                    >
                      确定
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setIsConfirmingDelete(false)}
                      className="h-7 px-2 text-xs"
                    >
                      取消
                    </Button>
                  </div>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setIsConfirmingDelete(true)}
                    className="gap-1.5 text-xs text-destructive hover:text-destructive hover:bg-destructive/10 border-destructive/30"
                    data-testid="delete-tag-btn"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    删除标签
                  </Button>
                )}
              </div>
            </div>

            {/* Properties Management */}
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
                    <span>属性模板 (Supertag Schema)</span>
                    <span className="text-xs font-normal text-muted-foreground">({properties.length})</span>
                  </h3>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    属性在全局库中定义并可跨标签复用，修改定义将全局同步。
                  </p>
                </div>
              </div>

              {/* Action Box: Reuse or Create */}
              <div className="p-3 bg-muted/30 border border-border rounded-lg space-y-3">
                {/* 1. Reuse existing property from library */}
                <div className="space-y-1.5 pb-2 border-b border-border/60">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                    <Link2 className="w-3.5 h-3.5 text-blue-500" />
                    <span>复用已有属性</span>
                  </div>
                  {unattachedProps.length > 0 ? (
                    <div className="flex items-center gap-2">
                      <select
                        value={selectedReusePropId}
                        onChange={(e) => setSelectedReusePropId(e.target.value)}
                        className="flex-1 h-8 px-2 bg-background border border-input rounded text-xs focus:outline-none focus:ring-1 focus:ring-primary"
                        data-testid="reuse-property-select"
                      >
                        <option value="">-- 选择要复用的已有属性 --</option>
                        {unattachedProps.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.type})
                          </option>
                        ))}
                      </select>
                      <Button
                        size="sm"
                        onClick={handleAttachExistingProperty}
                        disabled={!selectedReusePropId}
                        className="h-8 text-xs gap-1"
                        data-testid="attach-existing-prop-btn"
                      >
                        <Link2 className="w-3.5 h-3.5" />
                        挂载到此标签
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={handleDeleteUnattachedProperty}
                        disabled={!selectedReusePropId}
                        className="h-8 text-xs gap-1 text-destructive hover:text-destructive hover:bg-destructive/10 border-destructive/30"
                        title="从全局属性库彻底删除所选未挂载属性"
                        data-testid="delete-unattached-prop-btn"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        彻底删除
                      </Button>
                    </div>
                  ) : (
                    <div className="text-[11px] text-muted-foreground py-0.5">
                      {allProperties.length === 0
                        ? '全局属性库暂无属性，请在下方创建第一个属性'
                        : '所有全局属性已全部挂载至当前标签，可在下方创建新属性'}
                    </div>
                  )}
                </div>

                {/* 2. Create new property */}
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                    <Plus className="w-3.5 h-3.5 text-emerald-500" />
                    <span>新建属性并挂载</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={newPropName}
                      onChange={(e) => setNewPropName(e.target.value)}
                      placeholder="新属性名称 (如: 武器, 阵营, 阶段)..."
                      className="flex-1 h-8 px-2.5 bg-background border border-input rounded text-xs focus:outline-none focus:ring-1 focus:ring-primary"
                    />
                    <select
                      value={newPropType}
                      onChange={(e) => setNewPropType(e.target.value as PropertyType)}
                      className="h-8 px-2 bg-background border border-input rounded text-xs focus:outline-none"
                      data-testid="new-prop-type-select"
                    >
                      <option value="text">文本 (Text)</option>
                      <option value="number">数字 (Number)</option>
                      <option value="range">范围/区间 (Range)</option>
                      <option value="select">下拉单选 (Select)</option>
                      <option value="multi_select">下拉多选 (Multi-Select)</option>
                      <option value="tag_ref">引用 Tag (Relation)</option>
                    </select>
                    <Button size="sm" onClick={handleAddProperty} className="h-8 text-xs">
                      添加属性
                    </Button>
                  </div>

                  {/* Options Editor when select/multi_select is chosen */}
                  {(newPropType === 'select' || newPropType === 'multi_select') && (
                    <div className="pt-1">
                      <PropertyOptionsEditor
                        config={newPropOptions}
                        onChange={setNewPropOptions}
                        tags={tags}
                        presets={allPresets}
                      />
                    </div>
                  )}
                </div>

                {/* 3. Attached properties list */}
                <div className="space-y-1.5 pt-2 border-t border-border/60">
                  <div className="text-xs font-medium text-foreground pb-0.5">
                    已挂载的属性列表:
                  </div>
                  {properties.length === 0 ? (
                    <div className="text-xs text-muted-foreground py-2 text-center">
                      暂未挂载属性，打上此标签的 Block 将仅有标签无字段
                    </div>
                  ) : (
                    properties.map((p) => {
                      const isEditing = editingPropId === p.id
                      const isOptionsType = p.type === 'select' || p.type === 'multi_select'
                      const parsedConfig = isOptionsType ? parseOptionsConfig(p.options_json) : null

                      if (isEditing) {
                        return (
                          <div
                            key={p.id}
                            className="space-y-2.5 p-3 bg-background border border-primary/50 rounded-lg text-xs animate-in fade-in duration-100"
                          >
                            <div className="flex items-center gap-2">
                              <input
                                type="text"
                                value={editingPropName}
                                onChange={(e) => setEditingPropName(e.target.value)}
                                className="flex-1 h-7 px-2 bg-muted/40 border border-input rounded text-xs focus:outline-none focus:ring-1 focus:ring-primary"
                                placeholder="属性名称"
                                autoFocus
                                data-testid={`edit-prop-name-${p.id}`}
                              />
                              <select
                                value={editingPropType}
                                onChange={(e) => setEditingPropType(e.target.value as PropertyType)}
                                className="h-7 px-2 bg-muted/40 border border-input rounded text-xs focus:outline-none"
                                data-testid={`edit-prop-type-${p.id}`}
                              >
                                <option value="text">文本 (Text)</option>
                                <option value="number">数字 (Number)</option>
                                <option value="range">范围/区间 (Range)</option>
                                <option value="select">下拉单选 (Select)</option>
                                <option value="multi_select">下拉多选 (Multi-Select)</option>
                                <option value="tag_ref">引用 Tag (Relation)</option>
                              </select>
                              <Button
                                size="sm"
                                onClick={() => handleSavePropertySchema(p.id)}
                                className="h-7 px-2 text-xs gap-1"
                                data-testid={`save-prop-${p.id}`}
                              >
                                <Check className="w-3 h-3" />
                                保存全局定义
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => setEditingPropId(null)}
                                className="h-7 px-2 text-xs"
                              >
                                <X className="w-3 h-3" />
                                取消
                              </Button>
                            </div>

                            {(editingPropType === 'select' || editingPropType === 'multi_select') && (
                              <PropertyOptionsEditor
                                config={editingPropOptions}
                                onChange={setEditingPropOptions}
                                tags={tags}
                                presets={allPresets}
                              />
                            )}
                          </div>
                        )
                      }

                      return (
                        <div
                          key={p.id}
                          className="group flex items-center justify-between px-3 py-2 bg-background border border-border rounded-lg text-xs hover:border-muted-foreground/30 transition-colors"
                        >
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-medium text-foreground">{p.name}</span>
                            <span className="px-1.5 py-0.5 rounded bg-muted text-[10px] text-muted-foreground font-mono">
                              {p.type}
                            </span>
                            {parsedConfig && parsedConfig.options.length > 0 && (
                              <div className="flex items-center gap-1 flex-wrap">
                                {parsedConfig.options.slice(0, 4).map((opt) => (
                                  <span
                                    key={opt.id}
                                    className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded text-[10px] border"
                                    style={{
                                      borderColor: `${opt.color || '#3b82f6'}40`,
                                      backgroundColor: `${opt.color || '#3b82f6'}15`,
                                      color: opt.color || '#3b82f6',
                                    }}
                                  >
                                    {opt.type === 'tag' ? `#${opt.value}` : opt.value}
                                  </span>
                                ))}
                                {parsedConfig.options.length > 4 && (
                                  <span className="text-[10px] text-muted-foreground">
                                    +{parsedConfig.options.length - 4}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>

                          <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                            <button
                              onClick={() => startEditProperty(p)}
                              className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted"
                              title="全局修改属性名称与 Schema 类型"
                              data-testid={`edit-prop-${p.id}`}
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => handleUnlinkProperty(p.id)}
                              className="p-1 rounded text-muted-foreground hover:text-amber-500 hover:bg-amber-500/10"
                              title="从当前标签解除挂载 (保留在属性库中)"
                              data-testid={`unlink-prop-${p.id}`}
                            >
                              <Unlink className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => handleDeleteProperty(p.id)}
                              className="p-1 rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                              title="移入回收站 (可在回收站中恢复或彻底删除)"
                              data-testid={`delete-prop-${p.id}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      )
                    })
                  )}
                </div>
              </div>
            </div>

            {/* Tag Presets / Shortcuts (快捷标签与预设组合) */}
            <div className="space-y-3 pt-2">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
                    <Zap className="w-4 h-4 text-amber-500" />
                    <span>快捷标签 / 预设组合 (Tag Shortcuts & Presets)</span>
                    <span className="text-xs font-normal text-muted-foreground">({presets.length})</span>
                  </h3>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    为特定属性组合创建快捷别名（如 <code>3v ➔ 维吉尔 [代数=dmc3]</code>），打标时一键完成属性填充。
                  </p>
                </div>
              </div>

              <div className="p-3.5 bg-muted/30 border border-border rounded-lg space-y-3.5">
                {/* 1. Existing presets list */}
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-foreground pb-0.5">已配置的快捷标签:</div>
                  {presets.length === 0 ? (
                    <div className="text-xs text-muted-foreground py-2 text-center border border-dashed border-border/60 rounded-md">
                      暂无快捷标签，在下方表单为属性设定预设值并保存即可创建
                    </div>
                  ) : (
                    presets.map((preset) => {
                      const isPresetMatched = Boolean(
                        q &&
                        (preset.name.toLowerCase().includes(q) ||
                         preset.id.toLowerCase().includes(q) ||
                         Object.values(preset.preset_values).some((v) =>
                           String(v).toLowerCase().includes(q)
                         ))
                      )

                      return (
                        <div
                          key={preset.id}
                          className={`group flex items-center justify-between p-2.5 bg-background border rounded-lg transition-all text-xs ${
                            isPresetMatched
                              ? 'border-amber-500/60 bg-amber-500/5 ring-1 ring-amber-500/30'
                              : 'border-border hover:border-muted-foreground/30'
                          }`}
                          data-testid={`preset-item-${preset.id}`}
                        >
                          <div className="flex items-center gap-2 flex-wrap min-w-0">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-semibold text-amber-500 bg-amber-500/10 border border-amber-500/20">
                            <span>{preset.icon || '⚡'}</span>
                            <span>#{preset.name}</span>
                          </span>
                          <span className="text-muted-foreground text-[11px]">➔</span>
                          <span className="font-medium text-foreground">{selectedTag.name}</span>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {Object.entries(preset.preset_values).length === 0 ? (
                              <span className="text-[10px] text-muted-foreground italic">(无固定预设属性)</span>
                            ) : (
                              Object.entries(preset.preset_values).map(([propId, val]) => {
                                const prop = properties.find((p) => p.id === propId) || allProperties.find((p) => p.id === propId)
                                return (
                                  <span
                                    key={propId}
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-muted text-[11px] font-mono text-muted-foreground"
                                  >
                                    <span className="font-sans font-medium text-foreground">{prop?.name || propId}:</span>
                                    <span>{typeof val === 'object' ? JSON.stringify(val) : String(val)}</span>
                                  </span>
                                )
                              })
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                          <button
                            onClick={() => handleStartEditPreset(preset)}
                            className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted"
                            title="编辑快捷标签"
                            data-testid={`edit-preset-${preset.id}`}
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => handleDeletePreset(preset.id)}
                            className="p-1 rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                            title="移入回收站 (可在回收站中恢复或彻底删除)"
                            data-testid={`delete-preset-${preset.id}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )
                  })
                )}
                </div>

                {/* 2. Create / Edit preset form */}
                <div className="space-y-2.5 pt-2 border-t border-border/60">
                  <div className="flex items-center justify-between text-xs font-medium text-foreground">
                    <span className="flex items-center gap-1.5">
                      <Zap className="w-3.5 h-3.5 text-amber-500" />
                      <span>{editingPresetId ? '编辑快捷标签' : '新建快捷标签'}</span>
                    </span>
                    {editingPresetId && (
                      <button
                        onClick={handleCancelEditPreset}
                        className="text-[11px] text-muted-foreground hover:text-foreground"
                      >
                        取消编辑
                      </button>
                    )}
                  </div>

                  {/* Name and Icon Inputs */}
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={presetIcon}
                      onChange={(e) => setPresetIcon(e.target.value)}
                      className="w-9 h-8 text-center bg-background border border-input rounded text-sm focus:outline-none"
                      title="快捷图标 (默认 ⚡)"
                    />
                    <input
                      type="text"
                      value={presetName}
                      onChange={(e) => setPresetName(e.target.value)}
                      placeholder="快捷名称 (例如: 3v, 4v-dt, 维吉尔3代)..."
                      className="flex-1 h-8 px-2.5 bg-background border border-input rounded text-xs focus:outline-none focus:ring-1 focus:ring-primary"
                      data-testid="preset-name-input"
                    />
                    <Button
                      size="sm"
                      onClick={handleSavePreset}
                      disabled={!presetName.trim()}
                      className="h-8 text-xs gap-1"
                      data-testid="save-preset-btn"
                    >
                      <Zap className="w-3.5 h-3.5" />
                      <span>{editingPresetId ? '更新快捷标签' : '保存快捷标签'}</span>
                    </Button>
                  </div>

                  {/* Preset Values Configuration Grid */}
                  <div className="space-y-1.5 pt-1">
                    <label className="text-[11px] text-muted-foreground block">
                      设置预设属性值 (选填，留空表示该属性在快捷打标时不预填):
                    </label>

                    {properties.length === 0 ? (
                      <div className="text-[11px] text-muted-foreground py-1.5 px-2 bg-background border border-input rounded">
                        当前标签暂未挂载属性。您可先在上方【属性模板】中挂载属性，再在此处配置预设组合。
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        {properties.map((prop) => {
                          const isOptionsType = prop.type === 'select' || prop.type === 'multi_select'
                          const optConfig = isOptionsType ? parseOptionsConfig(prop.options_json) : null
                          const currentVal = presetValues[prop.id] ?? ''

                          return (
                            <div
                              key={prop.id}
                              className="p-2 bg-background border border-border/80 rounded-md space-y-1 text-xs"
                            >
                              <div className="flex items-center justify-between">
                                <span className="font-medium text-foreground">{prop.name}</span>
                                <span className="text-[10px] text-muted-foreground font-mono">{prop.type}</span>
                              </div>

                              {isOptionsType && optConfig ? (
                                <select
                                  value={currentVal}
                                  onChange={(e) =>
                                    setPresetValues((prev) => ({
                                      ...prev,
                                      [prop.id]: e.target.value,
                                    }))
                                  }
                                  className="w-full h-7 px-2 bg-muted/30 border border-input rounded text-xs focus:outline-none"
                                  data-testid={`preset-val-select-${prop.id}`}
                                >
                                  <option value="">-- 不预设 (留空) --</option>
                                  {optConfig.options.map((opt) => (
                                    <option key={opt.id} value={opt.value}>
                                      {opt.type === 'tag' ? `#${opt.value}` : opt.value}
                                    </option>
                                  ))}
                                </select>
                              ) : prop.type === 'number' ? (
                                <input
                                  type="number"
                                  value={currentVal}
                                  onChange={(e) =>
                                    setPresetValues((prev) => ({
                                      ...prev,
                                      [prop.id]: e.target.value === '' ? '' : Number(e.target.value),
                                    }))
                                  }
                                  placeholder="数值预设..."
                                  className="w-full h-7 px-2 bg-muted/30 border border-input rounded text-xs focus:outline-none"
                                  data-testid={`preset-val-input-${prop.id}`}
                                />
                              ) : prop.type === 'tag_ref' ? (
                                <select
                                  value={currentVal}
                                  onChange={(e) =>
                                    setPresetValues((prev) => ({
                                      ...prev,
                                      [prop.id]: e.target.value,
                                    }))
                                  }
                                  className="w-full h-7 px-2 bg-muted/30 border border-input rounded text-xs focus:outline-none"
                                  data-testid={`preset-val-tag-ref-${prop.id}`}
                                >
                                  <option value="">-- 不预设 (留空) --</option>
                                  {tags.map((t) => (
                                    <option key={t.id} value={t.id}>
                                      {t.icon || '🏷️'} {t.name} ({t.id})
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <input
                                  type="text"
                                  value={currentVal}
                                  onChange={(e) =>
                                    setPresetValues((prev) => ({
                                      ...prev,
                                      [prop.id]: e.target.value,
                                    }))
                                  }
                                  placeholder="文本预设 (如: dmc3, 魔人态)..."
                                  className="w-full h-7 px-2 bg-muted/30 border border-input rounded text-xs focus:outline-none"
                                  data-testid={`preset-val-input-${prop.id}`}
                                />
                              )}
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Semantic Relations (Knowledge Graph Edges) */}
            <div className="space-y-3 pt-2">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
                  <Share2 className="w-4 h-4 text-emerald-500" />
                  <span>标签语义连线 (Knowledge Graph Relations)</span>
                </h3>
              </div>

              <div className="p-3 bg-muted/30 border border-border rounded-lg space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
                  <input
                    type="text"
                    value={newRelName}
                    onChange={(e) => setNewRelName(e.target.value)}
                    placeholder="关系名称 (如: 弟弟, 宿敌)..."
                    className="h-8 px-2.5 bg-background border border-input rounded text-xs focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                  <input
                    type="text"
                    value={newRelInverse}
                    onChange={(e) => setNewRelInverse(e.target.value)}
                    placeholder="反向关系 (如: 哥哥)..."
                    className="h-8 px-2.5 bg-background border border-input rounded text-xs focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                  <select
                    value={newRelTargetId}
                    onChange={(e) => setNewRelTargetId(e.target.value)}
                    className="h-8 px-2 bg-background border border-input rounded text-xs focus:outline-none"
                  >
                    {tags
                      .filter((t) => t.id !== selectedTagId)
                      .map((t) => (
                        <option key={t.id} value={t.id}>
                          ➔ 目标标签: {t.name}
                        </option>
                      ))}
                  </select>
                  <Button size="sm" onClick={handleAddRelation} className="h-8 text-xs">
                    添加关系连线
                  </Button>
                </div>

                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isBidi}
                      onChange={(e) => setIsBidi(e.target.checked)}
                      className="rounded border-border text-primary"
                    />
                    <span>双向对称关系（如：好友、宿敌、双胞胎）</span>
                  </label>
                </div>

                {/* Existing relations list */}
                <div className="space-y-1.5 pt-1">
                  {relations.filter((r) => r.relation_name !== 'parent_category').length === 0 ? (
                    <div className="text-xs text-muted-foreground py-2 text-center">
                      暂无与其它标签建立关系连线
                    </div>
                  ) : (
                    relations
                      .filter((r) => r.relation_name !== 'parent_category')
                      .map((r, idx) => {
                      const targetTag = tags.find((t) => t.id === r.target_tag_id)
                      if (!targetTag) return null
                      return (
                        <div
                          key={`${r.id}-${r.relation_name}-${r.target_tag_id}-${idx}`}
                          className="group flex items-center justify-between px-3 py-2 bg-background border border-border rounded-lg text-xs hover:border-muted-foreground/30 transition-colors"
                        >
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-emerald-500">{selectedTag.name}</span>
                            <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-500 font-medium text-[11px] border border-emerald-500/20">
                              {r.relation_name}
                            </span>
                            <ArrowRight className="w-3.5 h-3.5 text-muted-foreground" />
                            <span className="font-semibold text-foreground">
                              {targetTag?.name || r.target_tag_id}
                            </span>
                            {r.inverse_name && (
                              <span className="text-[10px] text-muted-foreground">
                                (反向: {r.inverse_name})
                              </span>
                            )}
                          </div>

                          <button
                            onClick={() => handleDeleteRelation(r.id)}
                            className="opacity-0 group-hover:opacity-100 p-1 rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-opacity"
                            title="删除此关系连线"
                            data-testid={`delete-rel-${r.id}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )
                    })
                  )}
                </div>
              </div>
            </div>
          </>
        ) : (
          <div className="py-20 text-center text-sm text-muted-foreground">
            请选择或创建一个标签以管理属性和关系
          </div>
        )}
      </div>
    </div>
  )
}
