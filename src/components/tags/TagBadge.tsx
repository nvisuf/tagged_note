import React, { useRef, useState } from 'react'
import { TagPropertyPopover } from './TagPropertyPopover'
import type { Tag, TagProperty, BlockTagValue, EntityTagValue, TagPreset } from '../../types/domain'
import { parseOptionsConfig } from '../../types/domain'
import { doesValuesMatchPreset } from '../../utils/tag-instance'
import type { EffectivePropertySource } from '../../services/tag-inheritance'

export type TagBadgeProperty = TagProperty & {
  inheritedFromTagId?: string | null
  inheritedFromTagName?: string
}

interface TagBadgeProps {
  tag: Tag
  presetId?: string
  properties?: TagBadgeProperty[]
  values?: Array<BlockTagValue | EntityTagValue>
  presets?: TagPreset[]
  allTags?: Tag[]
  onNavigateToTag?: (tagId: string) => void
  onUpdateValue?: (propertyId: string, rawVal: any, numMin?: number, numMax?: number) => void
  onRemove?: () => void
  inherited?: boolean
  inheritedSourceLabel?: string
  propertySources?: Record<string, EffectivePropertySource>
  onOverride?: () => void
}

function formatPropertyValue(val: any): string {
  if (val === null || val === undefined || val === '') {
    return ''
  }
  if (typeof val === 'string' || typeof val === 'number') {
    return String(val)
  }
  if (Array.isArray(val)) {
    return val.map(formatPropertyValue).filter(Boolean).join(', ')
  }
  if (typeof val === 'object') {
    // Range object format
    if ('min' in val || 'max' in val) {
      if (val.min !== undefined && val.max !== undefined) {
        return val.min === val.max ? String(val.min) : `${val.min}-${val.max}`
      }
      if (val.min !== undefined) return `>=${val.min}`
      if (val.max !== undefined) return `<=${val.max}`
    }
    // Select option object format
    if ('value' in val) {
      return formatPropertyValue(val.value)
    }
    try {
      return JSON.stringify(val)
    } catch {
      return String(val)
    }
  }
  return String(val)
}

export const TagBadge: React.FC<TagBadgeProps> = ({
  tag,
  presetId,
  properties = [],
  values = [],
  presets = [],
  allTags = [],
  onNavigateToTag,
  onUpdateValue,
  onRemove,
  inherited = false,
  inheritedSourceLabel,
  propertySources,
  onOverride,
}) => {
  const [isOpen, setIsOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)

  // Check explicit presetId binding first, then fall back to attribute matching
  const explicitPreset = presetId
    ? presets.find((p) => p.id === presetId && p.tag_id === tag.id)
    : undefined

  let matchedPreset: TagPreset | undefined
  if (explicitPreset && doesValuesMatchPreset(values, explicitPreset, properties)) {
    matchedPreset = explicitPreset
  } else {
    const matchingPresets = presets.filter((p) => {
      if (p.tag_id !== tag.id) return false
      const presetEntries = Object.entries(p.preset_values || {}).filter(
        ([, val]) => val !== undefined && val !== null && val !== ''
      )
      if (presetEntries.length === 0) return false
      return doesValuesMatchPreset(values, p, properties)
    })

    // Pick the most specific matching preset (with greatest number of configured values)
    matchedPreset = matchingPresets.sort(
      (a, b) => Object.keys(b.preset_values).length - Object.keys(a.preset_values).length
    )[0]
  }

  // Determine modified values to display
  // 1. Defaults: from matchedPreset if matched, otherwise from property definition
  const defaultValues: Record<string, any> = {}
  for (const prop of properties) {
    if (matchedPreset && matchedPreset.preset_values && prop.id in matchedPreset.preset_values) {
      defaultValues[prop.id] = matchedPreset.preset_values[prop.id]
    } else {
      const optConfig = parseOptionsConfig(prop.options_json)
      if (optConfig.useDefaultValue && optConfig.defaultValue !== undefined && optConfig.defaultValue !== '') {
        defaultValues[prop.id] = optConfig.defaultValue
      }
    }
  }

  // 2. Identify properties whose block value is set and differs from the default
  const modifiedValueStrings: string[] = []

  const checkAndAddValue = (prop: TagProperty, valJson?: string) => {
    if (!valJson) return
    let parsedVal: any
    try {
      parsedVal = JSON.parse(valJson)
    } catch {
      parsedVal = valJson
    }

    if (parsedVal === null || parsedVal === undefined || parsedVal === '') return

    const actualVal =
      typeof parsedVal === 'object' && parsedVal !== null && 'value' in parsedVal && !('min' in parsedVal)
        ? parsedVal.value
        : parsedVal

    if (actualVal === null || actualVal === undefined || actualVal === '') return

    // If property has predefined options (select/multi_select), verify that the value is still in the options!
    if (prop.type === 'select' || prop.type === 'multi_select') {
      const optConfig = parseOptionsConfig(prop.options_json)
      if (optConfig.options.length > 0) {
        if (Array.isArray(actualVal)) {
          const validSelected = actualVal.filter((v) => optConfig.options.some((o) => o.value === v))
          if (validSelected.length === 0) return
        } else {
          const isValid = optConfig.options.some((o) => o.value === actualVal)
          if (!isValid) return
        }
      }
    }

    const defVal = defaultValues[prop.id]

    const isSameAsDefault =
      defVal !== undefined &&
      (JSON.stringify(actualVal) === JSON.stringify(defVal) || String(actualVal) === String(defVal))

    if (!isSameAsDefault) {
      if (prop.type === 'tag_ref') {
        if (typeof actualVal === 'object' && actualVal !== null && actualVal.preset_id) {
          const refPreset = presets.find((p) => p.id === actualVal.preset_id)
          const formatted = refPreset ? refPreset.name : (actualVal.name || actualVal.preset_id)
          if (formatted) {
            modifiedValueStrings.push(`⚡${formatted}`)
          }
        } else {
          const rawTagId =
            typeof actualVal === 'object' && actualVal !== null
              ? actualVal.tag_id || actualVal.value
              : actualVal
          const refTag = allTags.find((t) => t.id === rawTagId || t.name === rawTagId)
          const formatted = refTag ? refTag.name : formatPropertyValue(rawTagId)
          if (formatted) {
            modifiedValueStrings.push(formatted)
          }
        }
      } else {
        const formatted = formatPropertyValue(actualVal)
        if (formatted) {
          modifiedValueStrings.push(formatted)
        }
      }
    }
  }

  for (const prop of properties) {
    const valObj = values.find((v) => v.property_id === prop.id)
    checkAndAddValue(prop, valObj?.val_json)
  }

  if (inherited) {
    const displayLabel = matchedPreset ? matchedPreset.name : tag.name
    const sourcePrefix = inheritedSourceLabel ? `继承自 ${inheritedSourceLabel}` : '继承自父盒'
    return (
      <span
        data-testid={`inherited-tag-badge-${tag.id}`}
        title={`${sourcePrefix}: ${displayLabel}`}
        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border border-dashed border-border/80 text-[10px] text-muted-foreground opacity-75 select-none"
        style={
          matchedPreset?.color
            ? { color: matchedPreset.color, borderColor: `${matchedPreset.color}60`, backgroundColor: `${matchedPreset.color}10` }
            : tag.color
            ? { color: tag.color, borderColor: `${tag.color}60`, backgroundColor: `${tag.color}10` }
            : undefined
        }
      >
        {matchedPreset ? (
          <span className="inline-flex items-center gap-0.5 font-medium text-amber-500">
            <span>{matchedPreset.icon || tag.icon || '⚡'}</span>
            <span>{matchedPreset.name}</span>
            <span className="text-[9px] opacity-75 font-normal text-muted-foreground">({tag.name})</span>
          </span>
        ) : (
          <>
            {tag.icon ? (
              <span>{tag.icon}</span>
            ) : (
              <span
                className="w-1.5 h-1.5 rounded-full shrink-0"
                style={{ backgroundColor: tag.color || '#8b5cf6' }}
              />
            )}
            <span>{tag.name}</span>
          </>
        )}

        {modifiedValueStrings.map((valStr, idx) => (
          <React.Fragment key={idx}>
            <span className="opacity-40 font-normal">|</span>
            <span className="font-normal opacity-90">{valStr}</span>
          </React.Fragment>
        ))}

        {onOverride && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onOverride()
            }}
            className="ml-0.5 px-1 py-0 rounded bg-background/80 hover:bg-primary/15 text-[9px] text-primary border border-border/60 cursor-pointer"
            title="在此处覆写该继承标签"
            data-testid={`override-inherited-tag-${tag.id}`}
          >
            覆写
          </button>
        )}
      </span>
    )
  }

  return (
    <div className="relative inline-block select-none">
      <button
        ref={triggerRef}
        data-testid={`tag-badge-${tag.id}`}
        onClick={() => setIsOpen(!isOpen)}
        className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-medium bg-blue-500/10 text-blue-500 hover:bg-blue-500/20 border border-blue-500/30 transition-all cursor-pointer"
        style={
          matchedPreset?.color
            ? { color: matchedPreset.color, borderColor: `${matchedPreset.color}40`, backgroundColor: `${matchedPreset.color}15` }
            : tag.color
            ? { color: tag.color, borderColor: `${tag.color}40`, backgroundColor: `${tag.color}15` }
            : undefined
        }
      >
        {matchedPreset ? (
          <span className="inline-flex items-center gap-1 font-semibold text-amber-500">
            <span>{matchedPreset.icon || tag.icon || '⚡'}</span>
            <span>{matchedPreset.name}</span>
            <span className="text-[10px] opacity-75 font-normal text-muted-foreground">({tag.name})</span>
          </span>
        ) : (
          <>
            {tag.icon && <span>{tag.icon}</span>}
            <span>{tag.name}</span>
          </>
        )}

        {modifiedValueStrings.map((valStr, idx) => (
          <React.Fragment key={idx}>
            <span className="opacity-40 font-normal">|</span>
            <span className="font-normal opacity-90">{valStr}</span>
          </React.Fragment>
        ))}
      </button>

      {isOpen && (
        <TagPropertyPopover
          tag={tag}
          properties={properties}
          values={values}
          propertySources={propertySources}
          allTags={allTags}
          presets={presets}
          onNavigateToTag={onNavigateToTag}
          anchorRef={triggerRef}
          onUpdateValue={(propId, val, numMin, numMax) => {
            onUpdateValue?.(propId, val, numMin, numMax)
          }}
          onClose={() => setIsOpen(false)}
          onRemoveTag={onRemove}
        />
      )}
    </div>
  )
}
