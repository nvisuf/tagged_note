import React, { useState } from 'react'
import { Check, Search, X } from 'lucide-react'
import { Button, Input, Select } from '@/components/ui'
import { TagAutocompleteModal } from '../../components/tags/TagAutocompleteModal'
import type { EntityTagValue, Tag, TagProperty } from '../../types/domain'
import { parseOptionsConfig } from '../../types/domain'

export interface ProfilePropertyGroup {
  typeTag: Tag
  properties: TagProperty[]
}

export interface EntityProfilePropertiesPanelProps {
  entityType: 'tag' | 'preset'
  entityId: string
  groups: ProfilePropertyGroup[]
  values: EntityTagValue[]
  allTags: Tag[]
  onSaveValue: (typeTagId: string, property: TagProperty, rawValue: unknown) => Promise<void> | void
  onDeleteValue: (typeTagId: string, propertyId: string) => Promise<void> | void
  onOpenTypeTag?: (tagId: string) => void
}

function parseJsonValue(raw?: string): any {
  if (raw === undefined || raw === null || raw === '') return undefined
  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}

function formatProfileDisplay(prop: TagProperty, val: any, allTags: Tag[]): string {
  if (val === undefined || val === null || val === '') return ''
  if (prop.type === 'checkbox') return val ? '是' : '否'
  if (prop.type === 'date' && typeof val === 'object' && typeof val.start === 'number') {
    return new Date(val.start).toISOString().slice(0, 10)
  }
  if (prop.type === 'date_range' && typeof val === 'object' && typeof val.start === 'number') {
    const startStr = new Date(val.start).toISOString().slice(0, 10)
    const endStr = typeof val.end === 'number' ? new Date(val.end).toISOString().slice(0, 10) : ''
    return endStr ? `${startStr} ~ ${endStr}` : startStr
  }
  if (prop.type === 'range' && typeof val === 'object') {
    const min = val.min ?? ''
    const max = val.max ?? ''
    return min !== '' && max !== '' ? `${min} - ${max}` : String(min || max)
  }
  if (prop.type === 'tag_ref') {
    const refId = typeof val === 'object' ? val.tag_id || val.value : val
    const t = allTags.find((x) => x.id === refId)
    return t ? `${t.icon || ''} ${t.name}`.trim() : String(refId)
  }
  if (Array.isArray(val)) return val.map(String).join('、')
  return String(val)
}

function toDateInputValue(ms?: number): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return ''
  return new Date(ms).toISOString().slice(0, 10)
}

function fromDateInputValue(str: string): number | null {
  if (!str) return null
  const ms = Date.parse(`${str}T00:00:00.000Z`)
  return Number.isFinite(ms) ? ms : null
}

export const EntityProfilePropertiesPanel: React.FC<EntityProfilePropertiesPanelProps> = ({
  groups,
  values,
  allTags,
  onSaveValue,
  onDeleteValue,
  onOpenTypeTag,
}) => {
  const [editingKey, setEditingKey] = useState<string | null>(null)
  const [draft, setDraft] = useState<any>('')
  const [tagRefPickerAnchor, setTagRefPickerAnchor] = useState<{ x: number; y: number } | null>(null)

  const activeGroups = groups.filter((g) => g.properties.length > 0)
  if (activeGroups.length === 0) return null

  const getValObj = (typeTagId: string, propId: string) =>
    values.find((v) => v.tag_id === typeTagId && v.property_id === propId)

  const startEdit = (typeTagId: string, prop: TagProperty) => {
    const key = `${typeTagId}:${prop.id}`
    const parsed = parseJsonValue(getValObj(typeTagId, prop.id)?.val_json)
    setEditingKey(key)
    if (prop.type === 'date') {
      setDraft(toDateInputValue(parsed?.start))
    } else if (prop.type === 'date_range') {
      setDraft({ start: toDateInputValue(parsed?.start), end: toDateInputValue(parsed?.end) })
    } else if (prop.type === 'range') {
      setDraft({ min: parsed?.min ?? '', max: parsed?.max ?? '' })
    } else if (prop.type === 'multi_select') {
      setDraft(Array.isArray(parsed) ? parsed : [])
    } else if (prop.type === 'checkbox') {
      setDraft(Boolean(parsed))
    } else if (prop.type === 'tag_ref') {
      setDraft(typeof parsed === 'object' ? parsed?.tag_id ?? '' : parsed ?? '')
    } else {
      setDraft(parsed ?? '')
    }
  }

  const commitEdit = async (typeTagId: string, prop: TagProperty) => {
    if (prop.type === 'date') {
      const start = fromDateInputValue(String(draft))
      if (start === null) await onDeleteValue(typeTagId, prop.id)
      else await onSaveValue(typeTagId, prop, { start, hasTime: false })
    } else if (prop.type === 'date_range') {
      const start = fromDateInputValue(draft?.start)
      const end = fromDateInputValue(draft?.end) ?? start
      if (start === null) await onDeleteValue(typeTagId, prop.id)
      else await onSaveValue(typeTagId, prop, { start, end, hasTime: false })
    } else if (prop.type === 'number') {
      const num = draft === '' ? null : Number(draft)
      if (num === null || !Number.isFinite(num)) await onDeleteValue(typeTagId, prop.id)
      else await onSaveValue(typeTagId, prop, num)
    } else if (prop.type === 'range') {
      const min = draft?.min === '' ? undefined : Number(draft.min)
      const max = draft?.max === '' ? undefined : Number(draft.max)
      if (min === undefined && max === undefined) await onDeleteValue(typeTagId, prop.id)
      else await onSaveValue(typeTagId, prop, { min, max })
    } else if (prop.type === 'multi_select') {
      const arr = Array.isArray(draft) ? draft.filter(Boolean) : []
      if (arr.length === 0) await onDeleteValue(typeTagId, prop.id)
      else await onSaveValue(typeTagId, prop, arr)
    } else if (prop.type === 'checkbox') {
      await onSaveValue(typeTagId, prop, Boolean(draft))
    } else {
      const str = String(draft ?? '').trim()
      if (!str) await onDeleteValue(typeTagId, prop.id)
      else await onSaveValue(typeTagId, prop, str)
    }
    setEditingKey(null)
  }

  return (
    <div
      data-testid="entity-profile-properties"
      className="rounded-lg border border-border bg-card overflow-hidden"
    >
      <div className="px-3 py-2 bg-muted/40 border-b border-border flex items-center justify-between">
        <span className="text-xs font-semibold text-foreground">本实体档案属性（继承自类型标签）</span>
        <span className="text-[11px] text-muted-foreground">点击值直接编辑</span>
      </div>

      {activeGroups.map((group) => (
        <div key={group.typeTag.id} className="border-b border-border last:border-b-0">
          <div className="px-3 py-1.5 bg-muted/20 border-b border-border/60 flex items-center gap-1.5 text-[11px]">
            <button
              type="button"
              onClick={() => onOpenTypeTag?.(group.typeTag.id)}
              className="inline-flex items-center gap-1 font-medium text-foreground hover:text-primary cursor-pointer"
            >
              <span>✦</span>
              <span>{group.typeTag.icon || '🏷️'}</span>
              <span>{group.typeTag.name}</span>
            </button>
          </div>
          <div className="divide-y divide-border/60">
            {group.properties.map((prop) => {
              const rowKey = `${group.typeTag.id}:${prop.id}`
              const isEditing = editingKey === rowKey
              const valObj = getValObj(group.typeTag.id, prop.id)
              const parsed = parseJsonValue(valObj?.val_json)
              const display = formatProfileDisplay(prop, parsed, allTags)
              const opts =
                prop.type === 'select' || prop.type === 'multi_select'
                  ? parseOptionsConfig(prop.options_json).options
                  : []

              return (
                <div
                  key={rowKey}
                  className="grid grid-cols-[120px_1fr] sm:grid-cols-[150px_1fr] items-center text-xs hover:bg-muted/20"
                >
                  <div className="px-3 py-2 text-muted-foreground border-r border-border/60 flex items-center gap-1.5 min-w-0">
                    <span className="truncate">{prop.name}</span>
                  </div>

                  {!isEditing ? (
                    prop.type === 'checkbox' ? (
                      <div className="px-3 py-1.5">
                        <button
                          type="button"
                          onClick={() => void onSaveValue(group.typeTag.id, prop, !parsed)}
                          data-testid={`profile-checkbox-${group.typeTag.id}-${prop.id}`}
                          className={`px-2 py-0.5 rounded border text-xs cursor-pointer transition ${
                            parsed
                              ? 'border-success/50 bg-success/10 text-success'
                              : 'border-border bg-background text-muted-foreground'
                          }`}
                        >
                          {parsed ? '✓ 已勾选' : '未勾选'}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => startEdit(group.typeTag.id, prop)}
                        data-testid={`profile-value-${group.typeTag.id}-${prop.id}`}
                        className={`px-3 py-2 text-left min-w-0 truncate cursor-pointer hover:text-primary ${
                          display ? 'text-foreground' : 'text-muted-foreground/60 italic'
                        }`}
                      >
                        {display || '点击填写...'}
                      </button>
                    )
                  ) : (
                    <div className="px-2 py-1.5 flex items-center gap-1.5 flex-wrap">
                      {prop.type === 'select' ? (
                        <Select
                          selectSize="xs"
                          value={String(draft ?? '')}
                          onChange={(e) => setDraft(e.target.value)}
                          className="flex-1 min-w-[120px]"
                        >
                          <option value="">（留空清除）</option>
                          {opts.map((o) => (
                            <option key={o.id} value={o.value}>
                              {o.value}
                            </option>
                          ))}
                        </Select>
                      ) : prop.type === 'multi_select' ? (
                        <div className="flex flex-wrap gap-1 flex-1">
                          {opts.map((o) => {
                            const selected = Array.isArray(draft) && draft.includes(o.value)
                            return (
                              <button
                                key={o.id}
                                type="button"
                                onClick={() => {
                                  const arr = Array.isArray(draft) ? [...draft] : []
                                  const idx = arr.indexOf(o.value)
                                  if (idx >= 0) arr.splice(idx, 1)
                                  else arr.push(o.value)
                                  setDraft(arr)
                                }}
                                className={`px-2 py-0.5 rounded-full border text-[11px] cursor-pointer ${
                                  selected
                                    ? 'border-primary bg-primary/15 text-foreground'
                                    : 'border-border text-muted-foreground'
                                }`}
                              >
                                {o.value}
                              </button>
                            )
                          })}
                        </div>
                      ) : prop.type === 'tag_ref' ? (
                        <div className="flex items-center gap-1 flex-1 min-w-[120px]">
                          <button
                            type="button"
                            onClick={(e) => {
                              const rect = e.currentTarget.getBoundingClientRect()
                              setTagRefPickerAnchor({ x: rect.left, y: rect.bottom + 4 })
                            }}
                            className="flex-1 h-7 px-2 rounded-md border border-input bg-background text-left text-xs flex items-center gap-1.5 hover:border-primary cursor-pointer truncate"
                          >
                            <Search className="w-3 h-3 text-muted-foreground shrink-0" />
                            <span className="truncate">
                              {(() => {
                                const sel = allTags.find((t) => t.id === String(draft ?? ''))
                                return sel ? `${sel.icon || '🏷️'} ${sel.name}` : '选择关联标签...'
                              })()}
                            </span>
                          </button>
                          {draft && (
                            <Button
                              size="icon"
                              variant="ghost"
                              className="h-6 w-6 shrink-0"
                              title="清除关联"
                              onClick={() => setDraft('')}
                            >
                              <X className="w-3 h-3" />
                            </Button>
                          )}
                          {tagRefPickerAnchor && (
                            <TagAutocompleteModal
                              existingTags={allTags}
                              currentTagIds={draft ? [String(draft)] : []}
                              anchorPosition={tagRefPickerAnchor}
                              allowCreate={false}
                              title={`选择关联标签 (${prop.name})`}
                              onSelectTag={(t) => setDraft(t.id)}
                              onClose={() => setTagRefPickerAnchor(null)}
                            />
                          )}
                        </div>
                      ) : prop.type === 'date' ? (
                        <Input
                          type="date"
                          inputSize="xs"
                          value={String(draft ?? '')}
                          onChange={(e) => setDraft(e.target.value)}
                          className="flex-1 min-w-[130px]"
                        />
                      ) : prop.type === 'date_range' ? (
                        <div className="flex items-center gap-1 flex-1 flex-wrap">
                          <Input
                            type="date"
                            inputSize="xs"
                            value={draft?.start ?? ''}
                            onChange={(e) => setDraft({ ...draft, start: e.target.value })}
                            className="w-32"
                          />
                          <span className="text-muted-foreground">~</span>
                          <Input
                            type="date"
                            inputSize="xs"
                            value={draft?.end ?? ''}
                            onChange={(e) => setDraft({ ...draft, end: e.target.value })}
                            className="w-32"
                          />
                        </div>
                      ) : prop.type === 'range' ? (
                        <div className="flex items-center gap-1 flex-1">
                          <Input
                            type="number"
                            inputSize="xs"
                            placeholder="最小"
                            value={draft?.min ?? ''}
                            onChange={(e) => setDraft({ ...draft, min: e.target.value })}
                            className="w-20"
                          />
                          <span className="text-muted-foreground">-</span>
                          <Input
                            type="number"
                            inputSize="xs"
                            placeholder="最大"
                            value={draft?.max ?? ''}
                            onChange={(e) => setDraft({ ...draft, max: e.target.value })}
                            className="w-20"
                          />
                        </div>
                      ) : (
                        <Input
                          type={prop.type === 'number' ? 'number' : 'text'}
                          inputSize="xs"
                          value={String(draft ?? '')}
                          onChange={(e) => setDraft(e.target.value)}
                          autoFocus
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void commitEdit(group.typeTag.id, prop)
                            if (e.key === 'Escape') setEditingKey(null)
                          }}
                          className="flex-1 min-w-[120px]"
                          data-testid={`profile-input-${group.typeTag.id}-${prop.id}`}
                        />
                      )}
                      <Button
                        size="icon"
                        variant="default"
                        className="h-6 w-6 shrink-0"
                        onClick={() => void commitEdit(group.typeTag.id, prop)}
                        data-testid={`profile-save-${group.typeTag.id}-${prop.id}`}
                      >
                        <Check className="w-3 h-3" />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-6 w-6 shrink-0"
                        onClick={() => {
                          setTagRefPickerAnchor(null)
                          setEditingKey(null)
                        }}
                      >
                        <X className="w-3 h-3" />
                      </Button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}
