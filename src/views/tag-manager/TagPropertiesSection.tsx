import React, { useState, useEffect } from 'react'
import { Link2, Plus, Edit2, Unlink, Trash2, Check, X } from 'lucide-react'
import { Badge, Button, Input, Select } from '@/components/ui'
import type { Tag, TagProperty, TagPropertyVisibility, Property, TagPreset, PropertyType, PropertyOptionsConfig } from '../../types/domain'
import { parseOptionsConfig } from '../../types/domain'
import type { EffectiveTagProperty } from '../../services/tag-schema-cache'
import { PropertyOptionsEditor } from '../../components/schema/PropertyOptionsEditor'

export interface TagPropertiesSectionProps {
  tagId: string
  properties: TagProperty[]
  inheritedProperties?: EffectiveTagProperty[]
  allProperties: Property[]
  tags: Tag[]
  allPresets: TagPreset[]
  onSelectTag?: (tagId: string) => void
  onAttachProperty: (propertyId: string) => void
  onDetachProperty: (propertyId: string) => void
  onDeleteUnattachedProperty: (propertyId: string) => void
  onAddProperty: (name: string, type: PropertyType, optionsConfig?: PropertyOptionsConfig) => void
  onUpdateProperty: (propertyId: string, name: string, type: PropertyType, optionsConfig?: PropertyOptionsConfig) => void
  onUpdateBinding?: (propertyId: string, updates: { inheritable?: number; visibility?: TagPropertyVisibility }) => void
  onDeleteProperty: (propertyId: string) => void
}

export const TagPropertiesSection: React.FC<TagPropertiesSectionProps> = ({
  tagId,
  properties,
  inheritedProperties = [],
  allProperties,
  tags,
  allPresets,
  onSelectTag,
  onAttachProperty,
  onDetachProperty,
  onDeleteUnattachedProperty,
  onAddProperty,
  onUpdateProperty,
  onUpdateBinding,
  onDeleteProperty,
}) => {
  const [selectedReusePropId, setSelectedReusePropId] = useState<string>('')
  const [editingPropId, setEditingPropId] = useState<string | null>(null)
  const [editingPropName, setEditingPropName] = useState('')
  const [editingPropType, setEditingPropType] = useState<PropertyType>('text')
  const [editingPropOptions, setEditingPropOptions] = useState<PropertyOptionsConfig>({ options: [] })

  const [newPropName, setNewPropName] = useState('')
  const [newPropType, setNewPropType] = useState<PropertyType>('text')
  const [newPropOptions, setNewPropOptions] = useState<PropertyOptionsConfig>({ options: [] })

  useEffect(() => {
    setEditingPropId(null)
    setSelectedReusePropId('')
  }, [tagId])

  const unattachedProps = allProperties.filter((p) => !properties.some((ep) => ep.id === p.id))

  const handleAttach = () => {
    if (!selectedReusePropId) return
    onAttachProperty(selectedReusePropId)
    setSelectedReusePropId('')
  }

  const handleDeleteUnattached = () => {
    if (!selectedReusePropId) return
    onDeleteUnattachedProperty(selectedReusePropId)
    setSelectedReusePropId('')
  }

  const handleAdd = () => {
    if (!newPropName.trim()) return
    const isOptionsType = newPropType === 'select' || newPropType === 'multi_select'
    onAddProperty(newPropName.trim(), newPropType, isOptionsType ? newPropOptions : undefined)
    setNewPropName('')
    setNewPropOptions({ options: [] })
  }

  const startEditProperty = (p: TagProperty) => {
    setEditingPropId(p.id)
    setEditingPropName(p.name)
    setEditingPropType(p.type)
    setEditingPropOptions(parseOptionsConfig(p.options_json))
  }

  const handleSaveEdit = (propId: string) => {
    if (!editingPropName.trim()) return
    const isOptionsType = editingPropType === 'select' || editingPropType === 'multi_select'
    onUpdateProperty(
      propId,
      editingPropName.trim(),
      editingPropType,
      isOptionsType ? editingPropOptions : undefined
    )
    setEditingPropId(null)
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
            <span>属性模板 (Supertag Schema)</span>
            <span className="text-xs font-normal text-muted-foreground">
              {inheritedProperties.length > 0
                ? `(${properties.length} 自有 + ${inheritedProperties.length} 继承)`
                : `(${properties.length})`}
            </span>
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
              <Select
                selectSize="sm"
                value={selectedReusePropId}
                onChange={(e) => setSelectedReusePropId(e.target.value)}
                className="flex-1"
                data-testid="reuse-property-select"
              >
                <option value="">-- 选择要复用的已有属性 --</option>
                {unattachedProps.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.type})
                  </option>
                ))}
              </Select>
              <Button
                size="sm"
                onClick={handleAttach}
                disabled={!selectedReusePropId}
                className="h-8 text-xs gap-1"
                data-testid="attach-existing-prop-btn"
              >
                <Link2 className="w-3.5 h-3.5" />
                挂载
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={handleDeleteUnattached}
                disabled={!selectedReusePropId}
                className="h-8 text-xs gap-1 text-destructive hover:text-destructive hover:bg-destructive/10 border-destructive/30"
                title="从全局属性库彻底删除所选未挂载属性"
                data-testid="delete-unattached-prop-btn"
              >
                <Trash2 className="w-3.5 h-3.5" />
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
            <Input
              type="text"
              inputSize="sm"
              value={newPropName}
              onChange={(e) => setNewPropName(e.target.value)}
              placeholder="新属性名称 (如: 武器, 阵营, 阶段)..."
              className="flex-1"
            />
            <Select
              selectSize="sm"
              value={newPropType}
              onChange={(e) => setNewPropType(e.target.value as PropertyType)}
              className="w-auto px-2"
              data-testid="new-prop-type-select"
            >
              <option value="text">文本 (Text)</option>
              <option value="number">数字 (Number)</option>
              <option value="range">范围/区间 (Range)</option>
              <option value="select">下拉单选 (Select)</option>
              <option value="multi_select">下拉多选 (Multi-Select)</option>
              <option value="tag_ref">引用 Tag (Relation)</option>
            </Select>
            <Button size="sm" onClick={handleAdd} className="h-8 text-xs">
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
                      <Input
                        type="text"
                        variant="muted"
                        inputSize="xs"
                        value={editingPropName}
                        onChange={(e) => setEditingPropName(e.target.value)}
                        className="flex-1"
                        placeholder="属性名称"
                        autoFocus
                        data-testid={`edit-prop-name-${p.id}`}
                      />
                      <Select
                        variant="muted"
                        selectSize="xs"
                        value={editingPropType}
                        onChange={(e) => setEditingPropType(e.target.value as PropertyType)}
                        className="w-auto"
                        data-testid={`edit-prop-type-${p.id}`}
                      >
                        <option value="text">文本 (Text)</option>
                        <option value="number">数字 (Number)</option>
                        <option value="range">范围/区间 (Range)</option>
                        <option value="select">下拉单选 (Select)</option>
                        <option value="multi_select">下拉多选 (Multi-Select)</option>
                        <option value="tag_ref">引用 Tag (Relation)</option>
                        <option value="date">日期 (Date)</option>
                        <option value="date_range">日期区间 (Date Range)</option>
                        <option value="checkbox">复选框 (Checkbox)</option>
                      </Select>
                      <Button
                        size="sm"
                        onClick={() => handleSaveEdit(p.id)}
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
                    <Badge variant="muted" size="sm" className="font-mono">
                      {p.type}
                    </Badge>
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
                    {onUpdateBinding && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateBinding(p.id, {
                              inheritable: (p.inheritable ?? 1) === 0 ? 1 : 0,
                            })
                          }
                          data-testid={`toggle-inheritable-${p.id}`}
                          className={`px-1.5 py-0.5 rounded border text-[10px] cursor-pointer transition ${
                            (p.inheritable ?? 1) === 0
                              ? 'border-border text-muted-foreground bg-muted/40'
                              : 'border-success/50 text-success bg-success/10'
                          }`}
                          title="控制是否向下继承给子标签"
                        >
                          {(p.inheritable ?? 1) === 0 ? '仅自身' : '可继承'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const order: TagPropertyVisibility[] = ['always', 'popover_only', 'hidden']
                            const cur = p.visibility ?? 'always'
                            const next = order[(order.indexOf(cur) + 1) % order.length]
                            onUpdateBinding(p.id, { visibility: next })
                          }}
                          data-testid={`cycle-visibility-${p.id}`}
                          className="px-1.5 py-0.5 rounded border border-border text-[10px] text-muted-foreground hover:text-foreground bg-secondary/40 cursor-pointer"
                          title="切换非编辑态可见性"
                        >
                          {(p.visibility ?? 'always') === 'always'
                            ? '常驻'
                            : p.visibility === 'popover_only'
                              ? '仅弹窗'
                              : '隐藏'}
                        </button>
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
                      onClick={() => onDetachProperty(p.id)}
                      className="p-1 rounded text-muted-foreground hover:text-amber-500 hover:bg-amber-500/10"
                      title="从当前标签解除挂载 (保留在属性库中)"
                      data-testid={`unlink-prop-${p.id}`}
                    >
                      <Unlink className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => onDeleteProperty(p.id)}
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

        {/* 4. Inherited properties from ancestor tags (read-only) */}
        {inheritedProperties.length > 0 && (
          <div className="space-y-1.5 pt-2 border-t border-border/60" data-testid="inherited-properties-section">
            <div className="text-xs font-medium text-muted-foreground pb-0.5">
              从父级标签继承的属性 ({inheritedProperties.length}):
            </div>
            {inheritedProperties.map((p) => {
              const isOptionsType = p.type === 'select' || p.type === 'multi_select'
              const parsedConfig = isOptionsType ? parseOptionsConfig(p.options_json) : null
              const sourceTagName = p.inheritedFromTagName || p.inheritedFromTagId || ''

              return (
                <div
                  key={`inherited-${p.id}`}
                  data-testid={`inherited-prop-${p.id}`}
                  className="flex items-center justify-between px-3 py-2 bg-muted/25 border border-dashed border-border rounded-lg text-xs"
                >
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-medium text-foreground/90">{p.name}</span>
                    <Badge variant="muted" size="sm" className="font-mono">
                      {p.type}
                    </Badge>
                    {parsedConfig && parsedConfig.options.length > 0 && (
                      <div className="flex items-center gap-1 flex-wrap">
                        {parsedConfig.options.slice(0, 4).map((opt) => (
                          <span
                            key={opt.id}
                            className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded text-[10px] border opacity-85"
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

                  {p.inheritedFromTagId && (
                    <button
                      type="button"
                      onClick={() => onSelectTag?.(p.inheritedFromTagId!)}
                      className="px-2 py-0.5 rounded bg-muted hover:bg-accent text-[10px] text-muted-foreground hover:text-foreground transition-colors shrink-0"
                      title={`点击跳转到父标签 #${sourceTagName} 编辑此属性`}
                    >
                      继承自 #{sourceTagName}
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

