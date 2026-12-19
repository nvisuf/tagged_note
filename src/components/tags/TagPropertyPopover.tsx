import React, { useRef, useEffect, useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { X, ExternalLink, Zap, Tag as TagIcon, Trash2 } from 'lucide-react'
import type { Tag, TagProperty, BlockTagValue, EntityTagValue, TagPreset } from '../../types/domain'
import { parseOptionsConfig } from '../../types/domain'
import { useAppStore } from '../../store/useAppStore'
import { Badge, Input, Select } from '@/components/ui'
import type { EffectivePropertySource } from '../../services/tag-inheritance'

export type PopoverProperty = TagProperty & {
  inheritedFromTagId?: string | null
  inheritedFromTagName?: string
}

interface TagPropertyPopoverProps {
  tag: Tag
  properties: PopoverProperty[]
  values: Array<BlockTagValue | EntityTagValue>
  propertySources?: Record<string, EffectivePropertySource>
  onUpdateValue: (propertyId: string, val: any, numMin?: number, numMax?: number) => void
  onClose: () => void
  onRemoveTag?: () => void
  allTags?: Tag[]
  presets?: TagPreset[]
  onNavigateToTag?: (tagId: string) => void
  anchorRef?: React.RefObject<HTMLElement | null>
}

interface UnifiedTagPickerProps {
  propertyId: string
  allTags: Tag[]
  presets: TagPreset[]
  onSelect: (val: any) => void
}

const UnifiedTagPicker: React.FC<UnifiedTagPickerProps> = ({
  propertyId,
  allTags,
  presets,
  onSelect,
}) => {
  const [query, setQuery] = useState('')
  const [isOpen, setIsOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false)
      }
    }
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside)
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [isOpen])

  const cleanQuery = query.startsWith('#')
    ? query.slice(1).trim().toLowerCase()
    : query.trim().toLowerCase()

  const matchingTags = cleanQuery
    ? allTags.filter(
        (t) =>
          t.name.toLowerCase().includes(cleanQuery) ||
          t.id.toLowerCase().includes(cleanQuery)
      )
    : allTags

  const matchingPresets = cleanQuery
    ? presets.filter(
        (p) =>
          p.name.toLowerCase().includes(cleanQuery) ||
          p.id.toLowerCase().includes(cleanQuery)
      )
    : presets

  return (
    <div ref={containerRef} className="relative">
      <div className="relative flex items-center">
        <Input
          type="text"
          variant="muted"
          inputSize="xs"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setIsOpen(true)
          }}
          onFocus={() => setIsOpen(true)}
          placeholder="输入 # 或搜索标签/快捷预设..."
          data-testid={`tag-ref-input-${propertyId}`}
        />
      </div>

      {isOpen && (
        <div
          className="absolute top-8 left-0 right-0 z-50 max-h-56 overflow-y-auto bg-popover border border-border rounded-md shadow-lg p-1 space-y-1 animate-in fade-in duration-100"
          data-testid={`tag-ref-dropdown-${propertyId}`}
        >
          {matchingTags.length === 0 && matchingPresets.length === 0 ? (
            <div className="text-[11px] text-muted-foreground p-2 text-center">
              未找到匹配的标签或快捷预设
            </div>
          ) : (
            <>
              {matchingPresets.length > 0 && (
                <div>
                  <div className="px-2 py-0.5 text-[10px] text-amber-500 font-semibold uppercase tracking-wider flex items-center gap-1">
                    <Zap className="w-3 h-3" />
                    <span>快捷预设 Presets ({matchingPresets.length})</span>
                  </div>
                  {matchingPresets.map((p) => {
                    const hostTag = allTags.find((t) => t.id === p.tag_id)
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          onSelect({ tag_id: p.tag_id, preset_id: p.id, name: p.name })
                          setIsOpen(false)
                          setQuery('')
                        }}
                        className="w-full flex items-center justify-between px-2 py-1.5 rounded text-left text-xs hover:bg-muted transition-colors"
                        data-testid={`tag-ref-preset-option-${p.id}`}
                      >
                        <span className="flex items-center gap-1.5 min-w-0">
                          <span className="text-amber-500">{p.icon || '⚡'}</span>
                          <span className="font-medium text-foreground truncate">{p.name}</span>
                          {hostTag && (
                            <span className="text-[10px] text-muted-foreground truncate">
                              ➔ {hostTag.name}
                            </span>
                          )}
                        </span>
                        <Badge variant="warning" size="sm" className="font-mono shrink-0">
                          PRESET
                        </Badge>
                      </button>
                    )
                  })}
                </div>
              )}

              {matchingTags.length > 0 && (
                <div>
                  <div className="px-2 py-0.5 text-[10px] text-blue-500 font-semibold uppercase tracking-wider flex items-center gap-1">
                    <TagIcon className="w-3 h-3" />
                    <span>标签 Tags ({matchingTags.length})</span>
                  </div>
                  {matchingTags.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        onSelect(t.id)
                        setIsOpen(false)
                        setQuery('')
                      }}
                      className="w-full flex items-center justify-between px-2 py-1.5 rounded text-left text-xs hover:bg-muted transition-colors"
                      data-testid={`tag-ref-option-${t.id}`}
                    >
                      <span className="flex items-center gap-1.5 min-w-0">
                        <span>{t.icon || '🏷️'}</span>
                        <span className="font-medium text-foreground truncate">{t.name}</span>
                      </span>
                      <span className="text-[10px] text-muted-foreground font-mono shrink-0">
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
  )
}

export const TagPropertyPopover: React.FC<TagPropertyPopoverProps> = ({
  tag,
  properties,
  values,
  propertySources,
  onUpdateValue,
  onClose,
  onRemoveTag,
  allTags = [],
  presets = [],
  onNavigateToTag,
  anchorRef,
}) => {
  const popoverRef = useRef<HTMLDivElement>(null)
  const [coords, setCoords] = useState<{ left: number; top: number }>(() => {
    const rect = anchorRef?.current?.getBoundingClientRect()
    return {
      left: rect ? rect.left : 16,
      top: rect ? rect.bottom + 6 : 64,
    }
  })

  useLayoutEffect(() => {
    if (typeof window === 'undefined' || !popoverRef.current) return
    const popRect = popoverRef.current.getBoundingClientRect()
    const anchorRect = anchorRef?.current?.getBoundingClientRect()
    const popW = popRect.width > 0 ? popRect.width : 288
    const popH = popRect.height > 0 ? popRect.height : 240
    const pad = 8

    let rawLeft = anchorRect ? anchorRect.left : 16
    let rawTop = anchorRect ? anchorRect.bottom + 6 : 64

    if (rawTop + popH > window.innerHeight - pad && anchorRect && anchorRect.top - popH - 6 >= pad) {
      rawTop = anchorRect.top - popH - 6
    }

    const maxLeft = Math.max(pad, window.innerWidth - popW - pad)
    const maxTop = Math.max(pad, window.innerHeight - popH - pad)
    setCoords({
      left: Math.min(Math.max(pad, rawLeft), maxLeft),
      top: Math.min(Math.max(pad, rawTop), maxTop),
    })
  }, [anchorRef, properties.length])

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      const target = e.target as Node | null
      if (!target) return
      if (popoverRef.current?.contains(target)) return
      if (anchorRef?.current?.contains(target)) return
      onClose()
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [onClose, anchorRef])

  const getValueForProp = (propId: string): BlockTagValue | EntityTagValue | undefined => {
    return values.find((v) => v.property_id === propId)
  }

  const parseValJson = (valJson?: string): any => {
    if (!valJson) return ''
    try {
      return JSON.parse(valJson)
    } catch {
      return valJson
    }
  }

  const content = (
    <div
      ref={popoverRef}
      data-tag-popover-portal="true"
      style={
        typeof document !== 'undefined'
          ? { left: `${coords.left}px`, top: `${coords.top}px` }
          : undefined
      }
      onMouseDown={(e) => e.stopPropagation()}
      className={`${
        typeof document !== 'undefined' ? 'fixed z-[75]' : 'absolute top-7 left-0 z-50'
      } w-72 max-w-[calc(100vw-16px)] max-h-[calc(100vh-16px)] overflow-y-auto bg-popover text-popover-foreground rounded-xl shadow-xl border border-border p-3.5 text-xs space-y-3 animate-in fade-in zoom-in-95 duration-150`}
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-border pb-2">
        <div className="flex items-center gap-1.5 font-semibold text-foreground">
          {tag.icon && <span>{tag.icon}</span>}
          <span>{tag.name}</span>
          <Badge variant="muted" size="sm" className="font-mono">
            {tag.id}
          </Badge>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              if (onNavigateToTag) {
                onNavigateToTag(tag.id)
              } else {
                useAppStore.getState().setSelectedTagId(tag.id)
                useAppStore.getState().setActiveView('tags')
              }
              onClose()
            }}
            className="p-1 rounded text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors cursor-pointer"
            title="前往此标签的编辑/管理页面"
            data-testid={`goto-tag-edit-btn-${tag.id}`}
          >
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
          {onRemoveTag && (
            <button
              type="button"
              onClick={onRemoveTag}
              className="p-1 rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors cursor-pointer"
              title="移除此标签"
              data-testid={`remove-tag-btn-${tag.id}`}
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Properties List */}
      <div className="space-y-2.5 max-h-60 overflow-y-auto">
        {properties.length === 0 ? (
          <div className="text-center py-3 text-muted-foreground text-[11px]">
            该标签暂无配置属性
          </div>
        ) : (
          properties.map((prop) => {
            const currentVal = getValueForProp(prop.id)
            const parsed = parseValJson(currentVal?.val_json)
            const propSource = propertySources?.[prop.id]
            const isValueInherited = Boolean(propSource?.isInherited)
            const hasValue =
              parsed !== null &&
              parsed !== undefined &&
              parsed !== '' &&
              !(typeof parsed === 'object' && 'min' in parsed && parsed.min === undefined && parsed.max === undefined)

            return (
              <div key={prop.id} className="space-y-1">
                <div className="flex items-center justify-between text-muted-foreground text-[11px] gap-1">
                  <div className="flex items-center gap-1 min-w-0">
                    <span className="truncate">{prop.name}</span>
                    {prop.inheritedFromTagId && (
                      <span
                        className="px-1 py-0 rounded bg-muted text-[9px] text-muted-foreground shrink-0"
                        title={`属性结构继承自 #${prop.inheritedFromTagName || prop.inheritedFromTagId}`}
                      >
                        继承自 #{prop.inheritedFromTagName || prop.inheritedFromTagId}
                      </span>
                    )}
                    {isValueInherited && (
                      <span
                        className="px-1 py-0 rounded bg-amber-500/10 text-amber-500 text-[9px] shrink-0"
                        title="当前值继承自上层实体，修改将在当前层覆盖"
                      >
                        继承
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {hasValue && !isValueInherited && (
                      <button
                        type="button"
                        onClick={() => onUpdateValue(prop.id, null)}
                        className="text-[10px] text-muted-foreground hover:text-destructive hover:underline"
                        title="清空此属性值"
                        data-testid={`clear-prop-val-${prop.id}`}
                      >
                        清空
                      </button>
                    )}
                    <span className="text-[9px] text-muted-foreground/70 uppercase">{prop.type}</span>
                  </div>
                </div>

                {prop.type === 'range' ? (
                  <div className="flex items-center gap-1.5">
                    <Input
                      type="number"
                      variant="muted"
                      inputSize="xs"
                      placeholder="Min"
                      defaultValue={currentVal?.val_num_min ?? ''}
                      onChange={(e) => {
                        const min = e.target.value ? parseFloat(e.target.value) : undefined
                        const max = currentVal?.val_num_max
                        if (min === undefined && max === undefined) {
                          onUpdateValue(prop.id, null)
                        } else {
                          onUpdateValue(
                            prop.id,
                            { type: 'range', min, max },
                            min,
                            max
                          )
                        }
                      }}
                      className="w-1/2"
                    />
                    <span className="text-muted-foreground">-</span>
                    <Input
                      type="number"
                      variant="muted"
                      inputSize="xs"
                      placeholder="Max"
                      defaultValue={currentVal?.val_num_max ?? ''}
                      onChange={(e) => {
                        const min = currentVal?.val_num_min
                        const max = e.target.value ? parseFloat(e.target.value) : undefined
                        if (min === undefined && max === undefined) {
                          onUpdateValue(prop.id, null)
                        } else {
                          onUpdateValue(
                            prop.id,
                            { type: 'range', min, max },
                            min,
                            max
                          )
                        }
                      }}
                      className="w-1/2"
                    />
                  </div>
                ) : prop.type === 'number' ? (
                  <Input
                    type="number"
                    variant="muted"
                    inputSize="xs"
                    defaultValue={parsed !== '' && parsed !== null ? parsed : ''}
                    onChange={(e) => {
                      if (!e.target.value.trim()) {
                        onUpdateValue(prop.id, null)
                        return
                      }
                      const num = parseFloat(e.target.value)
                      onUpdateValue(prop.id, num, num, num)
                    }}
                  />
                ) : (prop.type === 'select' || prop.type === 'multi_select') ? (
                  (() => {
                    const optConfig = parseOptionsConfig(prop.options_json)
                    const activeVal = typeof parsed === 'object' && parsed !== null && 'value' in parsed ? parsed.value : parsed
                    const selectedVal = (activeVal || (optConfig.useDefaultValue ? optConfig.defaultValue : '')) || ''

                    if (optConfig.options.length === 0) {
                      return (
                        <Input
                          type="text"
                          variant="muted"
                          inputSize="xs"
                          defaultValue={typeof parsed === 'string' ? parsed : ''}
                          onChange={(e) => {
                            const val = e.target.value.trim() ? e.target.value : null
                            onUpdateValue(prop.id, val, undefined, undefined)
                          }}
                          placeholder="暂未配置选项，可直接输入文本..."
                        />
                      )
                    }

                    return (
                      <Select
                        variant="muted"
                        selectSize="xs"
                        value={selectedVal}
                        onChange={(e) => {
                          const val = e.target.value.trim() ? e.target.value : null
                          onUpdateValue(prop.id, val, undefined, undefined)
                        }}
                        data-testid={`select-prop-${prop.id}`}
                      >
                        <option value="">-- 请选择 --</option>
                        {optConfig.options.map((opt) => (
                          <option key={opt.id} value={opt.value}>
                            {opt.type === 'preset'
                              ? `⚡${opt.value} (快捷)`
                              : opt.type === 'tag'
                              ? `#${opt.value}`
                              : opt.value}
                          </option>
                        ))}
                      </Select>
                    )
                  })()
                ) : prop.type === 'tag_ref' ? (
                  (() => {
                    const rawVal =
                      typeof parsed === 'string'
                        ? parsed
                        : typeof parsed === 'object' && parsed !== null
                        ? parsed.tag_id || parsed.value || ''
                        : ''
                    const presetId =
                      typeof parsed === 'object' && parsed !== null
                        ? parsed.preset_id
                        : undefined
                    const referencedPreset = presetId
                      ? (presets || []).find((p) => p.id === presetId)
                      : undefined
                    const referencedTag = (allTags || []).find(
                      (t) =>
                        t.id === (referencedPreset?.tag_id || rawVal) ||
                        t.name === (referencedPreset?.tag_id || rawVal)
                    )

                    if (referencedPreset || presetId) {
                      return (
                        <div
                          className="flex items-center justify-between p-1.5 bg-muted/50 border border-border rounded-lg"
                          data-testid={`tag-ref-selected-${prop.id}`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              if (referencedTag && onNavigateToTag) {
                                onNavigateToTag(referencedTag.id)
                                onClose()
                              }
                            }}
                            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-semibold border transition-all ${
                              referencedTag && onNavigateToTag
                                ? 'cursor-pointer hover:opacity-85'
                                : 'cursor-default'
                            }`}
                            style={
                              referencedPreset?.color
                                ? {
                                    borderColor: `${referencedPreset.color}40`,
                                    backgroundColor: `${referencedPreset.color}15`,
                                    color: referencedPreset.color,
                                  }
                                : {
                                    borderColor: 'rgba(245, 158, 11, 0.4)',
                                    backgroundColor: 'rgba(245, 158, 11, 0.1)',
                                    color: '#f59e0b',
                                  }
                            }
                            title={referencedTag && onNavigateToTag ? '点击前往此标签详情' : undefined}
                            data-testid={`tag-ref-selected-btn-${prop.id}`}
                          >
                            <span>{referencedPreset?.icon || '⚡'}</span>
                            <span>{referencedPreset?.name || parsed.name || presetId}</span>
                            {referencedTag && (
                              <span className="text-[10px] opacity-75 font-normal">
                                ({referencedTag.name})
                              </span>
                            )}
                            {referencedTag && onNavigateToTag && (
                              <ExternalLink className="w-3 h-3 ml-0.5 opacity-70" />
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => onUpdateValue(prop.id, null)}
                            className="p-1 text-muted-foreground hover:text-destructive rounded transition-colors"
                            title="清除引用"
                            data-testid={`clear-tag-ref-${prop.id}`}
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )
                    }

                    if (rawVal) {
                      return (
                        <div
                          className="flex items-center justify-between p-1.5 bg-muted/50 border border-border rounded-lg"
                          data-testid={`tag-ref-selected-${prop.id}`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              if (referencedTag && onNavigateToTag) {
                                onNavigateToTag(referencedTag.id)
                                onClose()
                              }
                            }}
                            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-medium border transition-all ${
                              referencedTag && onNavigateToTag
                                ? 'cursor-pointer hover:opacity-85'
                                : 'cursor-default'
                            }`}
                            style={
                              referencedTag?.color
                                ? {
                                    borderColor: `${referencedTag.color}40`,
                                    backgroundColor: `${referencedTag.color}15`,
                                    color: referencedTag.color,
                                  }
                                : {
                                    borderColor: 'rgba(59, 130, 246, 0.4)',
                                    backgroundColor: 'rgba(59, 130, 246, 0.1)',
                                    color: '#3b82f6',
                                  }
                            }
                            title={referencedTag && onNavigateToTag ? '点击前往此标签详情' : undefined}
                            data-testid={`tag-ref-selected-btn-${prop.id}`}
                          >
                            <span>{referencedTag?.icon || '🏷️'}</span>
                            <span className="font-semibold">{referencedTag?.name || rawVal}</span>
                            {referencedTag && onNavigateToTag && (
                              <ExternalLink className="w-3 h-3 ml-0.5 opacity-70" />
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => onUpdateValue(prop.id, null)}
                            className="p-1 text-muted-foreground hover:text-destructive rounded transition-colors"
                            title="清除引用"
                            data-testid={`clear-tag-ref-${prop.id}`}
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )
                    }

                    return (
                      <UnifiedTagPicker
                        propertyId={prop.id}
                        allTags={allTags || []}
                        presets={presets || []}
                        onSelect={(val) => onUpdateValue(prop.id, val, undefined, undefined)}
                      />
                    )
                  })()
                ) : (
                  <Input
                    type="text"
                    variant="muted"
                    inputSize="xs"
                    defaultValue={typeof parsed === 'string' ? parsed : ''}
                    onChange={(e) => {
                      const val = e.target.value.trim() ? e.target.value : null
                      onUpdateValue(prop.id, val, undefined, undefined)
                    }}
                    placeholder="输入属性值..."
                  />
                )}
              </div>
            )
          })
        )}
      </div>
    </div>
  )

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content
}
