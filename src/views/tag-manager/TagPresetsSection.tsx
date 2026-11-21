import React, { useState, useEffect } from 'react'
import { Zap, Sparkles, Edit2, Trash2 } from 'lucide-react'
import { Button } from '../../components/ui/button'
import type { Tag, TagProperty, Property, TagPreset } from '../../types/domain'
import { parseOptionsConfig } from '../../types/domain'

export interface TagPresetsSectionProps {
  selectedTag: Tag
  properties: TagProperty[]
  allProperties: Property[]
  presets: TagPreset[]
  tags: Tag[]
  searchQuery?: string
  onSavePreset: (data: {
    id?: string
    name: string
    icon: string
    color: string
    preset_values: Record<string, any>
  }) => void
  onDeletePreset: (presetId: string) => void
  onPromotePreset: (presetId: string) => void
}

export const TagPresetsSection: React.FC<TagPresetsSectionProps> = ({
  selectedTag,
  properties,
  allProperties,
  presets,
  tags,
  searchQuery,
  onSavePreset,
  onDeletePreset,
  onPromotePreset,
}) => {
  const [editingPresetId, setEditingPresetId] = useState<string | null>(null)
  const [presetName, setPresetName] = useState('')
  const [presetIcon, setPresetIcon] = useState('⚡')
  const [presetColor, setPresetColor] = useState('#f59e0b')
  const [presetValues, setPresetValues] = useState<Record<string, any>>({})

  useEffect(() => {
    setEditingPresetId(null)
    setPresetName('')
    setPresetIcon('⚡')
    setPresetColor('#f59e0b')
    setPresetValues({})
  }, [selectedTag.id])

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
    setPresetIcon('⚡')
    setPresetColor('#f59e0b')
    setPresetValues({})
  }

  const handleSave = () => {
    if (!presetName.trim()) return

    const cleanedValues: Record<string, any> = {}
    for (const [key, val] of Object.entries(presetValues)) {
      if (val !== undefined && val !== null && val !== '') {
        cleanedValues[key] = val
      }
    }

    onSavePreset({
      id: editingPresetId || undefined,
      name: presetName.trim(),
      icon: presetIcon,
      color: presetColor,
      preset_values: cleanedValues,
    })

    setEditingPresetId(null)
    setPresetName('')
    setPresetValues({})
  }

  const q = searchQuery?.toLowerCase().trim().replace(/^#/, '') || ''

  return (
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
                        <span className="text-[10px] text-muted-foreground italic">
                          (无固定预设属性)
                        </span>
                      ) : (
                        Object.entries(preset.preset_values).map(([propId, val]) => {
                          const prop =
                            properties.find((p) => p.id === propId) ||
                            allProperties.find((p) => p.id === propId)
                          return (
                            <span
                              key={propId}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-muted text-[11px] font-mono text-muted-foreground"
                            >
                              <span className="font-sans font-medium text-foreground">
                                {prop?.name || propId}:
                              </span>
                              <span>{typeof val === 'object' ? JSON.stringify(val) : String(val)}</span>
                            </span>
                          )
                        })
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                    <button
                      onClick={() => onPromotePreset(preset.id)}
                      className="p-1 rounded text-muted-foreground hover:text-amber-500 hover:bg-amber-500/10 transition-colors"
                      title="提拔为独立顶级实体标签 (Promote to Tag)"
                      data-testid={`promote-preset-${preset.id}`}
                    >
                      <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                    </button>
                    <button
                      onClick={() => handleStartEditPreset(preset)}
                      className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted"
                      title="编辑快捷标签"
                      data-testid={`edit-preset-${preset.id}`}
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => onDeletePreset(preset.id)}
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
              onClick={handleSave}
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
  )
}

