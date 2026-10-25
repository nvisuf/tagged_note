import React, { useState, useEffect } from 'react'
import { Tag as TagIcon, Plus, Trash2, ArrowRight, Share2, Layers, Edit2, Check, X } from 'lucide-react'
import { Button } from '../components/ui/button'
import { useAppStore } from '../store/useAppStore'
import type { Tag, TagProperty, TagRelation, PropertyType } from '../types/domain'
import type { TagRepository } from '../db/repositories/tag-repo'

interface TagManagerViewProps {
  tagRepo: TagRepository
  onSelectTagForQuery?: (tagId: string) => void
}

export const TagManagerView: React.FC<TagManagerViewProps> = ({ tagRepo, onSelectTagForQuery }) => {
  const [tags, setTags] = useState<Tag[]>([])
  const [selectedTagId, setSelectedTagId] = useState<string | null>(null)
  const [properties, setProperties] = useState<TagProperty[]>([])
  const [relations, setRelations] = useState<TagRelation[]>([])
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false)

  // Property editing states
  const [editingPropId, setEditingPropId] = useState<string | null>(null)
  const [editingPropName, setEditingPropName] = useState('')
  const [editingPropType, setEditingPropType] = useState<PropertyType>('text')

  // Form states
  const [newTagName, setNewTagName] = useState('')
  const [newTagIcon, setNewTagIcon] = useState('🏷️')
  const [newPropName, setNewPropName] = useState('')
  const [newPropType, setNewPropType] = useState<PropertyType>('text')
  const [newRelName, setNewRelName] = useState('')
  const [newRelInverse, setNewRelInverse] = useState('')
  const [newRelTargetId, setNewRelTargetId] = useState<string>('')
  const [isBidi, setIsBidi] = useState(false)

  const reloadTags = () => {
    const list = tagRepo.listTags()
    setTags(list)
    useAppStore.getState().setTags(list)
    if (!selectedTagId && list.length > 0) {
      setSelectedTagId(list[0].id)
    }
  }

  const reloadSelectedTagDetails = (tagId: string) => {
    setProperties(tagRepo.getTagProperties(tagId))
    setRelations(tagRepo.getTagRelations(tagId))
  }

  useEffect(() => {
    reloadTags()
  }, [])

  useEffect(() => {
    if (selectedTagId) {
      setIsConfirmingDelete(false)
      setEditingPropId(null)
      reloadSelectedTagDetails(selectedTagId)
      // Set initial relation target to another tag if available
      const otherTag = tags.find((t) => t.id !== selectedTagId)
      if (otherTag && !newRelTargetId) {
        setNewRelTargetId(otherTag.id)
      }
    }
  }, [selectedTagId, tags])

  const selectedTag = tags.find((t) => t.id === selectedTagId)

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
    tagRepo.deleteTag(id)
    const remaining = tagRepo.listTags()
    setTags(remaining)
    useAppStore.getState().setTags(remaining)
    setIsConfirmingDelete(false)
    if (selectedTagId === id) {
      setSelectedTagId(remaining.length > 0 ? remaining[0].id : null)
    }
  }

  const handleAddProperty = () => {
    if (!selectedTagId || !newPropName.trim()) return
    const id = `prop_${Date.now().toString(36)}`
    tagRepo.addTagProperty({
      id,
      tag_id: selectedTagId,
      name: newPropName.trim(),
      type: newPropType,
    })
    setNewPropName('')
    reloadSelectedTagDetails(selectedTagId)
  }

  const startEditProperty = (p: TagProperty) => {
    setEditingPropId(p.id)
    setEditingPropName(p.name)
    setEditingPropType(p.type)
  }

  const handleSavePropertySchema = (propId: string) => {
    if (!editingPropName.trim()) return
    tagRepo.updateTagProperty(propId, {
      name: editingPropName.trim(),
      type: editingPropType,
    })
    setEditingPropId(null)
    if (selectedTagId) reloadSelectedTagDetails(selectedTagId)
  }

  const handleDeleteProperty = (propId: string) => {
    tagRepo.deleteTagProperty(propId)
    if (selectedTagId) reloadSelectedTagDetails(selectedTagId)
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

  return (
    <div className="h-full flex gap-6">
      {/* Left Column: Tag List */}
      <div className="w-72 bg-card border border-border rounded-xl p-4 flex flex-col shrink-0">
        <div className="flex items-center gap-2 font-semibold text-sm mb-4">
          <TagIcon className="w-4 h-4 text-blue-500" />
          <span>标签库 ({tags.length})</span>
        </div>

        {/* Create tag row */}
        <div className="flex items-center gap-1.5 mb-4">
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
          {tags.map((t) => {
            const isSelected = t.id === selectedTagId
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
              >
                <div className="flex items-center gap-2 truncate">
                  <span>{t.icon || '🏷️'}</span>
                  <span className="truncate">{t.name}</span>
                </div>
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    handleDeleteTag(t.id)
                  }}
                  className={`opacity-0 group-hover:opacity-100 p-1 rounded transition-opacity ${
                    isSelected ? 'hover:text-destructive-foreground' : 'hover:text-destructive'
                  }`}
                  title="删除标签"
                  data-testid={`delete-tag-${t.id}`}
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            )
          })}
        </div>
      </div>

      {/* Right Column: Selected Tag Schema & Relations */}
      <div className="flex-1 bg-card border border-border rounded-xl p-6 overflow-y-auto space-y-6">
        {selectedTag ? (
          <>
            {/* Header info */}
            <div className="flex items-center justify-between border-b border-border pb-4">
              <div className="flex items-center gap-3">
                <span className="text-3xl">{selectedTag.icon || '🏷️'}</span>
                <div>
                  <h2 className="text-xl font-bold text-foreground">{selectedTag.name}</h2>
                  <p className="text-xs text-muted-foreground font-mono mt-0.5">UID: {selectedTag.id}</p>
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
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
                  <span>属性模板 (Supertag Schema)</span>
                  <span className="text-xs font-normal text-muted-foreground">({properties.length})</span>
                </h3>
              </div>

              <div className="p-3 bg-muted/30 border border-border rounded-lg space-y-3">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newPropName}
                    onChange={(e) => setNewPropName(e.target.value)}
                    placeholder="属性名称 (如: 武器, 年龄, 产地)..."
                    className="flex-1 h-8 px-2.5 bg-background border border-input rounded text-xs focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                  <select
                    value={newPropType}
                    onChange={(e) => setNewPropType(e.target.value as PropertyType)}
                    className="h-8 px-2 bg-background border border-input rounded text-xs focus:outline-none"
                  >
                    <option value="text">文本 (Text)</option>
                    <option value="number">数字 (Number)</option>
                    <option value="range">范围/区间 (Range)</option>
                    <option value="select">下拉单选 (Select)</option>
                    <option value="tag_ref">引用 Tag (Relation)</option>
                  </select>
                  <Button size="sm" onClick={handleAddProperty} className="h-8 text-xs">
                    添加属性
                  </Button>
                </div>

                {/* Existing properties list */}
                <div className="space-y-1.5 pt-1">
                  {properties.length === 0 ? (
                    <div className="text-xs text-muted-foreground py-2 text-center">
                      暂未添加属性，打上此标签的 Block 将仅有标签无字段
                    </div>
                  ) : (
                    properties.map((p) => {
                      const isEditing = editingPropId === p.id

                      if (isEditing) {
                        return (
                          <div
                            key={p.id}
                            className="flex items-center gap-2 px-3 py-2 bg-background border border-primary/50 rounded-lg text-xs animate-in fade-in duration-100"
                          >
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
                              <option value="tag_ref">引用 Tag (Relation)</option>
                            </select>
                            <Button
                              size="sm"
                              onClick={() => handleSavePropertySchema(p.id)}
                              className="h-7 px-2 text-xs gap-1"
                              data-testid={`save-prop-${p.id}`}
                            >
                              <Check className="w-3 h-3" />
                              保存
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
                        )
                      }

                      return (
                        <div
                          key={p.id}
                          className="group flex items-center justify-between px-3 py-2 bg-background border border-border rounded-lg text-xs hover:border-muted-foreground/30 transition-colors"
                        >
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-foreground">{p.name}</span>
                            <span className="px-1.5 py-0.5 rounded bg-muted text-[10px] text-muted-foreground font-mono">
                              {p.type}
                            </span>
                          </div>

                          <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                            <button
                              onClick={() => startEditProperty(p)}
                              className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted"
                              title="修改属性名称与 Schema 类型"
                              data-testid={`edit-prop-${p.id}`}
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => handleDeleteProperty(p.id)}
                              className="p-1 rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                              title="删除此属性"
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
                  {relations.length === 0 ? (
                    <div className="text-xs text-muted-foreground py-2 text-center">
                      暂无与其它标签建立关系连线
                    </div>
                  ) : (
                    relations.map((r, idx) => {
                      const targetTag = tags.find((t) => t.id === r.target_tag_id)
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
