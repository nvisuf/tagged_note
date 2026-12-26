import React, { useState, useRef, useEffect } from 'react'
import { Plus, Minus, GripVertical, Check, AlertCircle, Tag as TagIcon, Zap, ArrowUp, ArrowDown } from 'lucide-react'
import { Badge, Button, Input, Label, Select } from '@/components/ui'
import type { PropertyOptionsConfig, PropertySelectOption, Tag, TagPreset } from '../../types/domain'
import { matchesPresetQuery, matchesTagQuery } from '../../utils/tag-search'

interface PropertyOptionsEditorProps {
  config: PropertyOptionsConfig
  onChange: (newConfig: PropertyOptionsConfig) => void
  tags?: Tag[]
  presets?: TagPreset[]
}

const PRESET_COLORS = [
  '#3b82f6', // blue
  '#10b981', // green
  '#ef4444', // red
  '#f59e0b', // amber
  '#8b5cf6', // purple
  '#ec4899', // pink
  '#06b6d4', // cyan
  '#64748b', // slate
]

export const PropertyOptionsEditor: React.FC<PropertyOptionsEditorProps> = ({
  config,
  onChange,
  tags = [],
  presets = [],
}) => {
  const [newOptionInput, setNewOptionInput] = useState('')
  const [showTagSuggestions, setShowTagSuggestions] = useState(false)
  const [activeColorOptionId, setActiveColorOptionId] = useState<string | null>(null)
  const [validationError, setValidationError] = useState<string | null>(null)
  const [draggedIdx, setDraggedIdx] = useState<number | null>(null)
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const suggestionRef = useRef<HTMLDivElement>(null)

  const options = config.options || []

  // Reconcile and heal existing tag & preset options
  useEffect(() => {
    let changed = false
    const reconciled = (config.options || []).map((opt) => {
      if (opt.type === 'tag' && !opt.tag_id) {
        const found = tags.find(
          (t) =>
            t.name.toLowerCase() === opt.value.toLowerCase() ||
            t.id.toLowerCase() === opt.value.toLowerCase()
        )
        if (found) {
          changed = true
          return {
            ...opt,
            tag_id: found.id,
            icon: opt.icon || found.icon,
            color: opt.color || found.color,
          }
        }
      } else if (opt.type === 'preset' && !opt.preset_id) {
        const found = presets.find(
          (p) =>
            p.name.toLowerCase() === opt.value.toLowerCase() ||
            p.id.toLowerCase() === opt.value.toLowerCase()
        )
        if (found) {
          changed = true
          return {
            ...opt,
            tag_id: found.tag_id,
            preset_id: found.id,
            icon: opt.icon || found.icon,
            color: opt.color || found.color,
          }
        }
      }
      return opt
    })
    if (changed) {
      onChange({ ...config, options: reconciled })
    }
  }, [tags, presets])

  // Check if current input triggers tag/preset suggestion
  useEffect(() => {
    if (newOptionInput.includes('#')) {
      setShowTagSuggestions(true)
      setValidationError(null)
    } else {
      setShowTagSuggestions(false)
    }
  }, [newOptionInput])

  // Filter tags & presets based on #query
  const hashIndex = newOptionInput.lastIndexOf('#')
  const tagQuery = hashIndex !== -1 ? newOptionInput.slice(hashIndex + 1).trim().toLowerCase() : ''
  const matchingTags = tags.filter((t) => matchesTagQuery(t, tagQuery))
  const matchingPresets = presets.filter((p) => {
    const hostTag = tags.find((t) => t.id === p.tag_id)
    return matchesPresetQuery(p, tagQuery, hostTag)
  })

  const handleAddTextOption = (text: string) => {
    const trimmed = text.trim()
    if (!trimmed) return

    // If starts with #, treat as tag/preset option and require matching
    if (trimmed.startsWith('#')) {
      const targetName = trimmed.slice(1).trim()
      const targetLower = targetName.toLowerCase()
      const matchedPreset = presets.find(
        (p) =>
          p.name.toLowerCase() === targetLower ||
          p.id.toLowerCase() === targetLower ||
          Boolean(p.aliases?.some((a) => a.toLowerCase() === targetLower))
      )
      if (matchedPreset) {
        handleAddPresetOption(matchedPreset)
        return
      }

      const matchedTag = tags.find(
        (t) =>
          t.name.toLowerCase() === targetLower ||
          t.id.toLowerCase() === targetLower ||
          Boolean(t.aliases?.some((a) => a.toLowerCase() === targetLower))
      )
      if (matchedTag) {
        handleAddTagOption(matchedTag)
        return
      }

      setValidationError(`未找到标签或快捷标签 "${trimmed}"，必须从现有列表中选择绑定`)
      return
    }

    const newOpt: PropertySelectOption = {
      id: `opt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type: 'text',
      value: trimmed,
      color: PRESET_COLORS[options.length % PRESET_COLORS.length],
    }

    setValidationError(null)
    onChange({
      ...config,
      options: [...options, newOpt],
    })
    setNewOptionInput('')
    setShowTagSuggestions(false)
  }

  const handleAddTagOption = (tag: Partial<Tag> & { name: string; id: string }) => {
    // Prevent duplicate tag options for the same tag_id
    if (options.some((o) => o.type === 'tag' && o.tag_id === tag.id)) {
      setValidationError(`标签 "${tag.name}" 选项已存在`)
      return
    }

    const newOpt: PropertySelectOption = {
      id: `opt_tag_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type: 'tag',
      value: tag.name,
      tag_id: tag.id,
      color: tag.color || PRESET_COLORS[options.length % PRESET_COLORS.length],
      icon: tag.icon || '🏷️',
    }

    setValidationError(null)
    onChange({
      ...config,
      options: [...options, newOpt],
    })
    setNewOptionInput('')
    setShowTagSuggestions(false)
    inputRef.current?.focus()
  }

  const handleAddPresetOption = (preset: TagPreset) => {
    if (options.some((o) => o.type === 'preset' && o.preset_id === preset.id)) {
      setValidationError(`快捷标签 "${preset.name}" 选项已存在`)
      return
    }

    const newOpt: PropertySelectOption = {
      id: `opt_preset_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type: 'preset',
      value: preset.name,
      tag_id: preset.tag_id,
      preset_id: preset.id,
      color: preset.color || '#f59e0b',
      icon: preset.icon || '⚡',
    }

    setValidationError(null)
    onChange({
      ...config,
      options: [...options, newOpt],
    })
    setNewOptionInput('')
    setShowTagSuggestions(false)
    inputRef.current?.focus()
  }

  const handleRemoveOption = (optId: string) => {
    const updated = options.filter((o) => o.id !== optId)
    let newDefault = config.defaultValue
    if (typeof newDefault === 'string' && newDefault === optId) {
      newDefault = undefined
    } else if (Array.isArray(newDefault)) {
      newDefault = newDefault.filter((id) => id !== optId)
    }
    onChange({
      ...config,
      options: updated,
      defaultValue: newDefault,
    })
  }

  const handleUpdateOptionValue = (optId: string, val: string) => {
    onChange({
      ...config,
      options: options.map((o) => (o.id === optId ? { ...o, value: val } : o)),
    })
  }

  const handleUpdateOptionColor = (optId: string, color: string) => {
    onChange({
      ...config,
      options: options.map((o) => (o.id === optId ? { ...o, color } : o)),
    })
    setActiveColorOptionId(null)
  }

  const handleToggleDefault = (enabled: boolean) => {
    onChange({
      ...config,
      useDefaultValue: enabled,
      defaultValue: enabled ? (options.length > 0 ? options[0].value : undefined) : undefined,
    })
  }

  const handleSelectDefault = (val: string) => {
    onChange({
      ...config,
      defaultValue: val,
    })
  }

  const handleMoveOption = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= options.length || toIdx >= options.length) {
      return
    }
    const next = [...options]
    const [moved] = next.splice(fromIdx, 1)
    next.splice(toIdx, 0, moved)
    onChange({
      ...config,
      options: next,
    })
  }

  return (
    <div className="bg-popover/90 text-popover-foreground border border-border/80 rounded-xl p-3.5 space-y-3.5 shadow-md text-xs">
      {/* 1. Header & Add option */}
      <div className="space-y-1.5">
        <Label variant="muted" className="flex items-center justify-between">
          <span>选项配置 (文字 / 关联 Tag)</span>
          <span className="text-[10px] text-muted-foreground/80">输入 # 关联已有标签</span>
        </Label>

        <div className="relative">
          <div className="flex items-center gap-1.5">
            <Input
              ref={inputRef}
              type="text"
              inputSize="sm"
              value={newOptionInput}
              onChange={(e) => setNewOptionInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  handleAddTextOption(newOptionInput)
                }
              }}
              placeholder="添加选项... (输入 # 自动联想 Tag)"
              className="flex-1"
              data-testid="new-option-input"
            />
            <Button
              type="button"
              size="sm"
              onClick={() => handleAddTextOption(newOptionInput)}
              className="h-8 px-2.5 text-xs gap-1"
              data-testid="add-option-btn"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>添加</span>
            </Button>
          </div>

          {validationError && (
            <div
              className="text-[11px] text-destructive flex items-center gap-1 mt-1"
              data-testid="option-validation-error"
            >
              <AlertCircle className="w-3 h-3 shrink-0" />
              <span>{validationError}</span>
            </div>
          )}

          {/* Tag & Preset Autocomplete Popover */}
          {showTagSuggestions && (
            <div
              ref={suggestionRef}
              className="absolute top-9 left-0 z-50 w-full max-h-56 overflow-y-auto bg-popover border border-border rounded-lg shadow-xl p-1 space-y-1 animate-in fade-in duration-100"
            >
              <div className="px-2 py-1 text-[10px] text-muted-foreground font-semibold">
                选择关联的 Tag / Preset (#):
              </div>
              {matchingTags.length === 0 && matchingPresets.length === 0 ? (
                <div className="px-2 py-1.5 text-muted-foreground text-[11px]">
                  未匹配到标签或快捷预设
                </div>
              ) : (
                <>
                  {matchingPresets.length > 0 && (
                    <div>
                      <div className="px-2 py-1 text-[10px] text-amber-500 font-semibold uppercase tracking-wider flex items-center gap-1">
                        <Zap className="w-3 h-3" />
                        <span>快捷预设 Presets ({matchingPresets.length})</span>
                      </div>
                      {matchingPresets.map((p) => {
                        const hostTag = tags.find((t) => t.id === p.tag_id)
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => handleAddPresetOption(p)}
                            className="w-full flex items-center gap-2 px-2 py-1.5 rounded hover:bg-muted text-left text-xs transition-colors"
                            data-testid={`preset-suggestion-${p.id}`}
                          >
                            <span className="text-sm">{p.icon || '⚡'}</span>
                            <span className="font-medium text-amber-500">#{p.name}</span>
                            {hostTag && (
                              <span className="text-[10px] text-muted-foreground truncate">
                                ➔ {hostTag.name}
                              </span>
                            )}
                            <Badge variant="warning" size="sm" className="font-mono ml-auto shrink-0">
                              PRESET
                            </Badge>
                          </button>
                        )
                      })}
                    </div>
                  )}

                  {matchingTags.length > 0 && (
                    <div>
                      <div className="px-2 py-1 text-[10px] text-blue-500 font-semibold uppercase tracking-wider flex items-center gap-1">
                        <TagIcon className="w-3 h-3" />
                        <span>标签 Tags ({matchingTags.length})</span>
                      </div>
                      {matchingTags.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => handleAddTagOption(t)}
                          className="w-full flex items-center gap-2 px-2 py-1.5 rounded hover:bg-muted text-left text-xs transition-colors"
                          data-testid={`tag-suggestion-${t.id}`}
                        >
                          <span className="text-sm">{t.icon || '🏷️'}</span>
                          <span className="font-medium text-foreground">#{t.name}</span>
                          <span className="text-[10px] text-muted-foreground font-mono ml-auto">
                            {t.id}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 2. Options List */}
      <div className="space-y-1.5">
        {options.length === 0 ? (
          <div className="text-center py-2 text-muted-foreground text-[11px] border border-dashed border-border/60 rounded-md">
            暂无选项，请在上方输入添加选项
          </div>
        ) : (
          options.map((opt, idx) => {
            const isTag = opt.type === 'tag'
            const isColorOpen = activeColorOptionId === opt.id
            const isDragged = draggedIdx === idx
            const isDragOver = dragOverIdx === idx && draggedIdx !== idx

            return (
              <div
                key={opt.id}
                onDragOver={(e) => {
                  e.preventDefault()
                  if (dragOverIdx !== idx) {
                    setDragOverIdx(idx)
                  }
                }}
                onDrop={(e) => {
                  e.preventDefault()
                  const rawFrom = e.dataTransfer?.getData('text/plain')
                  const fromIdx =
                    draggedIdx !== null
                      ? draggedIdx
                      : rawFrom !== undefined && rawFrom !== '' && !Number.isNaN(Number(rawFrom))
                        ? Number(rawFrom)
                        : -1
                  if (fromIdx >= 0) {
                    handleMoveOption(fromIdx, idx)
                  }
                  setDraggedIdx(null)
                  setDragOverIdx(null)
                }}
                className={`group relative flex items-center gap-1.5 p-1.5 bg-background border rounded-lg transition-all ${isDragOver
                    ? 'border-primary ring-1 ring-primary/40 bg-primary/5'
                    : 'border-border hover:border-muted-foreground/30'
                  } ${isDragged ? 'opacity-50' : ''}`}
                data-testid={`option-item-${opt.id}`}
              >
                {/* Drag handle icon (only this handle initiates dragging) */}
                <span
                  draggable
                  data-testid={`drag-option-handle-${opt.id}`}
                  onDragStart={(e) => {
                    e.stopPropagation()
                    setDraggedIdx(idx)
                    if (e.dataTransfer) {
                      e.dataTransfer.effectAllowed = 'move'
                      try {
                        e.dataTransfer.setData('text/plain', String(idx))
                      } catch { }
                      const rowEl = e.currentTarget.closest(`[data-testid="option-item-${opt.id}"]`)
                      if (rowEl && typeof e.dataTransfer.setDragImage === 'function') {
                        e.dataTransfer.setDragImage(rowEl, 12, 16)
                      }
                    }
                  }}
                  onDragEnd={() => {
                    setDraggedIdx(null)
                    setDragOverIdx(null)
                  }}
                  title="拖动调整选项顺序"
                  className="cursor-grab active:cursor-grabbing flex items-center p-0.5 rounded hover:bg-muted"
                >
                  <GripVertical className="w-3.5 h-3.5 text-muted-foreground/60 shrink-0" />
                </span>

                {/* Color Dot Button */}
                <button
                  type="button"
                  onClick={() =>
                    setActiveColorOptionId(isColorOpen ? null : opt.id)
                  }
                  className="w-4 h-4 rounded-full border border-black/20 shrink-0 flex items-center justify-center transition-transform hover:scale-110"
                  style={{ backgroundColor: opt.color || '#3b82f6' }}
                  title="修改选项颜色"
                />

                {/* Option Value or Tag/Preset display */}
                {opt.type === 'preset' ? (
                  <div className="flex-1 flex items-center gap-1.5 px-2 py-1 bg-amber-500/10 border border-amber-500/20 text-amber-600 dark:text-amber-400 rounded text-xs font-medium">
                    <span>{opt.icon || '⚡'}</span>
                    <span>#{opt.value}</span>
                    <span className="text-[9px] px-1 bg-amber-500/20 rounded font-mono ml-auto">
                      {opt.preset_id ? `PRESET: ${opt.preset_id}` : 'PRESET'}
                    </span>
                  </div>
                ) : isTag ? (
                  <div className="flex-1 flex items-center gap-1.5 px-2 py-1 bg-blue-500/10 border border-blue-500/20 text-blue-500 rounded text-xs font-medium">
                    <span>{opt.icon || '🏷️'}</span>
                    <span>#{opt.value}</span>
                    <span className="text-[9px] px-1 bg-blue-500/20 rounded font-mono ml-auto">
                      {opt.tag_id || 'TAG'}
                    </span>
                  </div>
                ) : (
                  <Input
                    type="text"
                    variant="ghost"
                    inputSize="xs"
                    value={opt.value}
                    onChange={(e) => handleUpdateOptionValue(opt.id, e.target.value)}
                    className="flex-1 focus-visible:bg-muted/40"
                    placeholder="选项内容"
                  />
                )}

                {/* Reorder Up/Down + Delete option buttons */}
                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => handleMoveOption(idx, idx - 1)}
                    className="p-1 text-muted-foreground hover:text-foreground hover:bg-muted rounded transition-colors disabled:opacity-30 disabled:pointer-events-none"
                    title="上移选项"
                    data-testid={`move-option-up-${opt.id}`}
                  >
                    <ArrowUp className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === options.length - 1}
                    onClick={() => handleMoveOption(idx, idx + 1)}
                    className="p-1 text-muted-foreground hover:text-foreground hover:bg-muted rounded transition-colors disabled:opacity-30 disabled:pointer-events-none"
                    title="下移选项"
                    data-testid={`move-option-down-${opt.id}`}
                  >
                    <ArrowDown className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRemoveOption(opt.id)}
                    className="p-1 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded transition-colors"
                    title="删除选项"
                    data-testid={`remove-option-${opt.id}`}
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Color picker popup */}
                {isColorOpen && (
                  <div className="absolute top-8 left-6 z-50 p-2 bg-popover border border-border rounded-lg shadow-xl flex items-center gap-1.5 animate-in fade-in duration-100">
                    {PRESET_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => handleUpdateOptionColor(opt.id, c)}
                        className="w-5 h-5 rounded-full border border-white/20 hover:scale-110 transition-transform flex items-center justify-center"
                        style={{ backgroundColor: c }}
                      >
                        {opt.color === c && <Check className="w-3 h-3 text-white" />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>

      {/* 3. Default value section */}
      <div className="pt-2 border-t border-border/60 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-medium text-foreground">使用默认值</span>
          <label className="relative inline-flex items-center cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(config.useDefaultValue)}
              onChange={(e) => handleToggleDefault(e.target.checked)}
              className="sr-only peer"
              data-testid="toggle-use-default"
            />
            <div className="w-8 h-4 bg-muted peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-primary"></div>
          </label>
        </div>

        {config.useDefaultValue && (
          <Select
            selectSize="sm"
            value={typeof config.defaultValue === 'string' ? config.defaultValue : ''}
            onChange={(e) => handleSelectDefault(e.target.value)}
            data-testid="default-value-select"
          >
            <option value="">-- 请选择默认选项 --</option>
            {options.map((opt) => (
              <option key={opt.id} value={opt.value}>
                {opt.type === 'tag' ? `#${opt.value}` : opt.value}
              </option>
            ))}
          </Select>
        )}
      </div>
    </div>
  )
}
