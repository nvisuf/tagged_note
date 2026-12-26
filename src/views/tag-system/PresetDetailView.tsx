import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowUpRight, Check, Trash2, X } from 'lucide-react'
import { Button, Input, Select } from '@/components/ui'
import { useAppStore } from '../../store/useAppStore'
import type {
  EntityTagInstance,
  EntityTagValue,
  Tag,
  TagPreset,
  TagProperty,
} from '../../types/domain'
import { parseOptionsConfig } from '../../types/domain'
import type { AppRepositories } from '../../db/database-service'
import type { TagRepository } from '../../db/repositories/tag-repo'
import type { QueryRepository } from '../../db/repositories/query-repo'
import type { AssetRepository } from '../../db/repositories/asset-repo'
import type { FolderRepository } from '../../db/repositories/folder-repo'
import type { MaybeAsyncRepo } from '../../db/rpc-client'
import type { TagSchemaCacheReader } from '../../services/tag-schema-cache'
import {
  parseBadgeStyleConfig,
  resolveEffectiveAppearance,
} from '../../utils/tag-appearance'
import { generateUniqueEntityUid, isAutoTempUid } from '../../utils/tag-uid'
import { EntityDetailHeader, type EntityAppearancePatch } from './EntityDetailHeader'
import {
  EntityProfilePropertiesPanel,
  type ProfilePropertyGroup,
} from './EntityProfilePropertiesPanel'
import { EntityQueryTab } from './EntityQueryTab'
import { EntityEmptyTabPlaceholder } from './TagSystemPrimitives'

export type PresetDetailTab = 'props' | 'graph' | 'calendar' | 'query'

export interface PresetDetailViewProps {
  paneId: string
  tabId: string
  presetId: string | null
  repos?: AppRepositories | null
  tagRepo: MaybeAsyncRepo<TagRepository>
  queryRepo?: MaybeAsyncRepo<QueryRepository>
  assetRepo?: MaybeAsyncRepo<AssetRepository>
  folderRepo?: MaybeAsyncRepo<FolderRepository>
  tagSchemaCache?: TagSchemaCacheReader
  onTagsChanged?: () => Promise<void> | void
  onNavigateToDocument?: (documentId: string, blockId?: string) => void
  onOpenAssetById?: (assetId: string) => void
}

export const PresetDetailView: React.FC<PresetDetailViewProps> = ({
  paneId,
  tabId,
  presetId,
  repos,
  tagRepo,
  queryRepo,
  assetRepo,
  folderRepo,
  tagSchemaCache,
  onTagsChanged,
  onNavigateToDocument,
  onOpenAssetById,
}) => {
  const openTab = useAppStore((s) => s.openTab)
  const updateTabState = useAppStore((s) => s.updateTabState)
  const tagDataVersion = useAppStore((s) => s.tagDataVersion)

  const [activeTab, setActiveTab] = useState<PresetDetailTab>('props')
  const [preset, setPreset] = useState<TagPreset | null>(null)
  const [parentTag, setParentTag] = useState<Tag | null>(null)
  const [parentPrimaryTypeTag, setParentPrimaryTypeTag] = useState<Tag | null>(null)
  const [allTags, setAllTags] = useState<Tag[]>([])
  const [parentEffectiveProps, setParentEffectiveProps] = useState<TagProperty[]>([])
  const [typeTagInstances, setTypeTagInstances] = useState<EntityTagInstance[]>([])
  const [typeTagValues, setTypeTagValues] = useState<EntityTagValue[]>([])
  const [profileGroups, setProfileGroups] = useState<ProfilePropertyGroup[]>([])

  const [editingPropId, setEditingPropId] = useState<string | null>(null)
  const [draftVal, setDraftVal] = useState<string>('')

  const syncTabMetaIfChanged = useCallback(
    (label: string, tagIdVal: string, icon: string | null) => {
      const pane = useAppStore.getState().panes[paneId]
      const curTab = pane?.tabs.find((t) => t.id === tabId)
      if (!curTab) return
      if (
        curTab.tabLabel !== label ||
        curTab.tagId !== tagIdVal ||
        (curTab.tabIcon ?? null) !== (icon ?? null)
      ) {
        updateTabState(paneId, tabId, {
          tabLabel: label,
          tagId: tagIdVal,
          tabIcon: icon ?? null,
        })
      }
    },
    [paneId, tabId, updateTabState]
  )

  const reload = useCallback(async () => {
    if (!presetId) {
      setPreset(null)
      return
    }
    const [curPreset, tagsList, etInstances, etValues, tagPrimaryTypes] = await Promise.all([
      Promise.resolve(tagRepo.getPreset(presetId)),
      Promise.resolve(tagRepo.listTags()),
      Promise.resolve(tagRepo.getEntityTagInstances('preset', presetId)),
      Promise.resolve(tagRepo.getEntityTagValues('preset', presetId)),
      Promise.resolve(tagRepo.listEntityPrimaryTypes('tag')),
    ])
    setPreset(curPreset)
    setAllTags(tagsList)
    setTypeTagInstances(etInstances)
    setTypeTagValues(etValues)

    if (curPreset) {
      const pTag = tagsList.find((t) => t.id === curPreset.tag_id) ?? null
      const pPrimaryId = tagPrimaryTypes[curPreset.tag_id]
      const pPrimaryTag = pPrimaryId ? tagsList.find((t) => t.id === pPrimaryId) ?? null : null
      setParentTag(pTag)
      setParentPrimaryTypeTag(pPrimaryTag)

      const ownPrimaryInst = etInstances.find((i) => i.is_primary === 1)
      const ownPrimaryTag = ownPrimaryInst
        ? tagsList.find((t) => t.id === ownPrimaryInst.tag_id) ?? null
        : null
      const resolved = resolveEffectiveAppearance(curPreset, ownPrimaryTag, {
        isPreset: true,
        parentTag: pTag,
        parentPrimaryTypeTag: pPrimaryTag,
      })
      syncTabMetaIfChanged(
        curPreset.name,
        curPreset.tag_id,
        resolved.ownIcon || resolved.inheritedIcon ? resolved.icon : null
      )

      // Parent Tag effective properties (own + ancestor)
      if (tagSchemaCache) {
        setParentEffectiveProps(tagSchemaCache.getEffectiveProperties(curPreset.tag_id))
      } else {
        const own = await Promise.resolve(tagRepo.getTagProperties(curPreset.tag_id))
        const seen = new Set(own.map((p) => p.id))
        const ancIds = await Promise.resolve(tagRepo.getAncestorTagIds(curPreset.tag_id))
        const merged = [...own]
        for (const ancId of ancIds) {
          const ancProps = await Promise.resolve(tagRepo.getTagProperties(ancId))
          for (const ap of ancProps) {
            if ((ap.inheritable ?? 1) === 0) continue
            if (!seen.has(ap.id)) {
              seen.add(ap.id)
              merged.push(ap)
            }
          }
        }
        setParentEffectiveProps(merged)
      }
    } else {
      setParentTag(null)
      setParentPrimaryTypeTag(null)
      setParentEffectiveProps([])
    }

    const groups: ProfilePropertyGroup[] = []
    for (const inst of etInstances) {
      const typeTag = tagsList.find((t) => t.id === inst.tag_id)
      if (!typeTag) continue
      const tProps = tagSchemaCache
        ? tagSchemaCache.getEffectiveProperties(typeTag.id)
        : await Promise.resolve(tagRepo.getTagProperties(typeTag.id))
      groups.push({ typeTag, properties: tProps })
    }
    setProfileGroups(groups)
  }, [presetId, tagRepo, tagSchemaCache, syncTabMetaIfChanged])

  useEffect(() => {
    void reload()
  }, [reload, tagDataVersion])

  const allTagsMap = useMemo(() => new Map(allTags.map((t) => [t.id, t])), [allTags])

  const primaryTypeTag = useMemo(() => {
    const primaryInst = typeTagInstances.find((i) => i.is_primary === 1)
    return primaryInst ? allTagsMap.get(primaryInst.tag_id) ?? null : null
  }, [typeTagInstances, allTagsMap])

  const effectiveAppearance = useMemo(
    () =>
      preset
        ? resolveEffectiveAppearance(preset, primaryTypeTag, {
            isPreset: true,
            parentTag,
            parentPrimaryTypeTag,
          })
        : null,
    [preset, primaryTypeTag, parentTag, parentPrimaryTypeTag]
  )

  if (!presetId || !preset) {
    return (
      <div className="py-16 text-center space-y-3">
        <p className="text-sm text-muted-foreground">找不到该预设（可能已被删除或升级为标签）</p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => openTab({ view: 'tags' }, { paneId, replaceActiveTab: true })}
        >
          返回标签库
        </Button>
      </div>
    )
  }

  const notifyChanged = async () => {
    await reload()
    useAppStore.getState().bumpTagDataVersion()
    await onTagsChanged?.()
  }

  const updatePresetAndSync = async (patch: Parameters<TagRepository['updateTagPreset']>[1]) => {
    await tagRepo.updateTagPreset(preset.id, patch)
    await notifyChanged()
  }

  const handleUpdateName = async (name: string) => {
    const trimmed = name.trim()
    if (!trimmed) return
    const wasTempBlank = preset.name === '未命名预设' && isAutoTempUid(preset.id, 'preset_')
    await tagRepo.updateTagPreset(preset.id, { name: trimmed })
    if (wasTempBlank) {
      const [livePresets, trashedPresets] = await Promise.all([
        Promise.resolve(tagRepo.listAllPresets()),
        Promise.resolve(tagRepo.listTrashedPresets()),
      ])
      const existingIds = new Set<string>(
        [...livePresets, ...trashedPresets].filter((p) => p.id !== preset.id).map((p) => p.id)
      )
      const nextUid = generateUniqueEntityUid('preset_', trimmed, existingIds)
      if (nextUid !== preset.id) {
        const renamed = await tagRepo.renamePresetId(preset.id, nextUid)
        updateTabState(paneId, tabId, {
          view: 'preset_detail',
          presetId: renamed.id,
          tagId: renamed.tag_id,
          tabLabel: renamed.name,
          tabIcon:
            effectiveAppearance?.ownIcon || effectiveAppearance?.inheritedIcon
              ? effectiveAppearance.icon
              : null,
        })
        useAppStore.getState().bumpTagDataVersion()
        await onTagsChanged?.()
        return
      }
    }
    await notifyChanged()
  }

  const handleRenameUid = async (newUid: string) => {
    const renamed = await tagRepo.renamePresetId(preset.id, newUid)
    updateTabState(paneId, tabId, {
      view: 'preset_detail',
      presetId: renamed.id,
      tagId: renamed.tag_id,
      tabLabel: renamed.name,
      tabIcon:
        effectiveAppearance?.ownIcon || effectiveAppearance?.inheritedIcon
          ? effectiveAppearance.icon
          : null,
    })
    useAppStore.getState().bumpTagDataVersion()
    await onTagsChanged?.()
  }

  const handleUpdateAppearance = async (patch: EntityAppearancePatch) => {
    const updates: Parameters<TagRepository['updateTagPreset']>[1] = {}
    if (patch.icon !== undefined) updates.icon = patch.icon
    if (patch.avatar_asset_id !== undefined) updates.avatar_asset_id = patch.avatar_asset_id
    if (patch.banner_asset_id !== undefined) updates.banner_asset_id = patch.banner_asset_id
    if (
      patch.badge_color !== undefined ||
      patch.shape !== undefined ||
      patch.size !== undefined ||
      patch.avatar_crop !== undefined ||
      patch.banner_crop !== undefined
    ) {
      const cur = parseBadgeStyleConfig(preset.badge_style_json)
      const next: Record<string, any> = { ...cur }
      if (patch.badge_color !== undefined) {
        next.color = patch.badge_color
        updates.color = patch.badge_color ?? null
      }
      if (patch.shape === null) delete next.shape
      else if (patch.shape !== undefined) next.shape = patch.shape
      if (patch.size === null) delete next.size
      else if (patch.size !== undefined) next.size = patch.size
      if (patch.avatar_crop === null) delete next.avatarCrop
      else if (patch.avatar_crop !== undefined) next.avatarCrop = patch.avatar_crop
      if (patch.banner_crop === null) delete next.bannerCrop
      else if (patch.banner_crop !== undefined) next.bannerCrop = patch.banner_crop
      updates.badge_style_json = JSON.stringify(next)
    }
    await updatePresetAndSync(updates)
  }

  const handleSavePresetValue = async (prop: TagProperty, raw: string) => {
    const nextValues = { ...(preset.preset_values || {}) }
    if (!raw.trim()) {
      delete nextValues[prop.id]
    } else if (prop.type === 'number') {
      const num = Number(raw)
      if (Number.isFinite(num)) nextValues[prop.id] = num
    } else if (prop.type === 'checkbox') {
      nextValues[prop.id] = raw === 'true'
    } else {
      nextValues[prop.id] = raw.trim()
    }
    setEditingPropId(null)
    await updatePresetAndSync({ preset_values: nextValues })
  }

  const handleAddTypeTag = async (typeTagId: string) => {
    const hasPrimary = typeTagInstances.some((i) => i.is_primary === 1)
    await tagRepo.setEntityTagInstances('preset', preset.id, [
      ...typeTagInstances,
      {
        entity_type: 'preset',
        entity_id: preset.id,
        tag_id: typeTagId,
        instance_id: '',
        is_primary: hasPrimary ? 0 : 1,
      },
    ])
    await notifyChanged()
  }

  const handleRemoveTypeTag = async (typeTagId: string) => {
    await tagRepo.setEntityTagInstances(
      'preset',
      preset.id,
      typeTagInstances.filter((i) => i.tag_id !== typeTagId)
    )
    await notifyChanged()
  }

  const handleSetPrimaryTypeTag = async (typeTagId: string) => {
    await tagRepo.setPrimaryEntityTag('preset', preset.id, typeTagId, '')
    await notifyChanged()
  }

  const handlePromote = async () => {
    const newTag = await tagRepo.promotePresetToTag(preset.id)
    useAppStore.getState().bumpTagDataVersion()
    await onTagsChanged?.()
    updateTabState(paneId, tabId, {
      view: 'tag_detail',
      tagId: newTag.id,
      presetId: null,
      tabLabel: newTag.name,
      tabIcon: newTag.icon ?? null,
    })
  }

  const handleTrash = async () => {
    await tagRepo.trashTagPreset(preset.id)
    useAppStore.getState().bumpTagDataVersion()
    await onTagsChanged?.()
    if (parentTag) {
      updateTabState(paneId, tabId, {
        view: 'tag_detail',
        tagId: parentTag.id,
        presetId: null,
        tabLabel: parentTag.name,
        tabIcon: parentTag.icon ?? null,
      })
    } else {
      openTab({ view: 'tags' }, { paneId, replaceActiveTab: true })
    }
  }

  return (
    <div className="space-y-4" data-testid="preset-detail-view">
      <EntityDetailHeader
        entityType="preset"
        entity={preset}
        parentTag={parentTag}
        parentPrimaryTypeTag={parentPrimaryTypeTag}
        allTags={allTags}
        typeTagInstances={typeTagInstances}
        repos={repos}
        assetRepo={assetRepo}
        folderRepo={folderRepo}
        autoFocusName={preset.name === '未命名预设'}
        onBackToLibrary={() => {
          const hasTagsTab = Boolean(
            useAppStore.getState().panes[paneId]?.tabs.some((t) => t.view === 'tags')
          )
          openTab({ view: 'tags' }, { paneId, replaceActiveTab: !hasTagsTab })
        }}
        onOpenTag={(tid) =>
          updateTabState(paneId, tabId, {
            view: 'tag_detail',
            tagId: tid,
            presetId: null,
            tabLabel: allTagsMap.get(tid)?.name ?? null,
            tabIcon: allTagsMap.get(tid)?.icon ?? null,
          })
        }
        onUpdateName={handleUpdateName}
        onRenameUid={handleRenameUid}
        onUpdateDescription={(description) => updatePresetAndSync({ description })}
        onUpdateAliases={(aliases) => updatePresetAndSync({ aliases })}
        onUpdateAppearance={handleUpdateAppearance}
        onAddTypeTag={handleAddTypeTag}
        onRemoveTypeTag={handleRemoveTypeTag}
        onSetPrimaryTypeTag={handleSetPrimaryTypeTag}
        headerExtraActions={
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                void handlePromote()
              }}
              data-testid="promote-preset-btn"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-border bg-card/85 backdrop-blur-sm text-[11px] text-foreground hover:border-primary cursor-pointer"
            >
              <ArrowUpRight className="w-3 h-3" />
              <span>升级为标签</span>
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                void handleTrash()
              }}
              data-testid="trash-preset-btn"
              title="移入回收站"
              className="inline-flex items-center justify-center w-6 h-6 rounded-full border border-border bg-card/85 backdrop-blur-sm text-destructive hover:border-destructive cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        }
      />

      {/* 4 Sub-tabs */}
      <div className="border-b border-border flex items-center gap-1 overflow-x-auto whitespace-nowrap">
        {(
          [
            ['props', '属性与预设值'],
            ['graph', '关系图'],
            ['calendar', '日历'],
            ['query', 'Query'],
          ] as const
        ).map(([tabKey, label]) => (
          <button
            key={tabKey}
            type="button"
            data-testid={`preset-detail-tab-${tabKey}`}
            onClick={() => setActiveTab(tabKey)}
            className={`px-3 py-2 text-xs font-medium border-b-2 transition cursor-pointer ${
              activeTab === tabKey
                ? 'border-primary text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {activeTab === 'props' && (
        <div className="space-y-4">
          <EntityProfilePropertiesPanel
            entityType="preset"
            entityId={preset.id}
            groups={profileGroups}
            values={typeTagValues}
            allTags={allTags}
            onOpenTypeTag={(tid) =>
              updateTabState(paneId, tabId, {
                view: 'tag_detail',
                tagId: tid,
                presetId: null,
                tabLabel: allTagsMap.get(tid)?.name ?? null,
                tabIcon: allTagsMap.get(tid)?.icon ?? null,
              })
            }
            onSaveValue={async (typeTagId, prop, rawValue) => {
              await tagRepo.setEntityTagValue({
                entity_type: 'preset',
                entity_id: preset.id,
                tag_id: typeTagId,
                instance_id: '',
                property_id: prop.id,
                val_json: JSON.stringify(rawValue),
              })
              await notifyChanged()
            }}
            onDeleteValue={async (typeTagId, propId) => {
              await tagRepo.deleteEntityTagValue('preset', preset.id, typeTagId, propId, '')
              await notifyChanged()
            }}
          />

          {/* Preset Fixed Property Values */}
          <div className="rounded-lg border border-border bg-card overflow-hidden">
            <div className="px-3 py-2 bg-warning/10 border-b border-border flex items-center justify-between">
              <span className="text-xs font-semibold text-foreground">
                ⚡ 此预设固定写入的母标签属性值
              </span>
              <span className="text-[11px] text-muted-foreground">点击值修改</span>
            </div>

            {parentEffectiveProps.length === 0 ? (
              <div className="py-8 text-center text-xs text-muted-foreground">
                母标签及其上级暂无可用属性
              </div>
            ) : (
              <div className="divide-y divide-border/70">
                {parentEffectiveProps.map((prop) => {
                  const curVal = preset.preset_values?.[prop.id]
                  const isEditing = editingPropId === prop.id
                  const opts =
                    prop.type === 'select' || prop.type === 'multi_select'
                      ? parseOptionsConfig(prop.options_json).options
                      : []
                  const display =
                    curVal === undefined || curVal === null || curVal === ''
                      ? ''
                      : typeof curVal === 'object'
                        ? JSON.stringify(curVal)
                        : String(curVal)

                  return (
                    <div
                      key={prop.id}
                      className="grid grid-cols-[120px_1fr] sm:grid-cols-[150px_1fr] items-center text-xs hover:bg-muted/20"
                    >
                      <div className="px-3 py-2 text-muted-foreground border-r border-border/60 truncate">
                        {prop.name}
                      </div>

                      {!isEditing ? (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingPropId(prop.id)
                            setDraftVal(display)
                          }}
                          data-testid={`preset-val-btn-${prop.id}`}
                          className={`px-3 py-2 text-left cursor-pointer hover:text-primary truncate ${
                            display ? 'text-foreground font-medium' : 'text-muted-foreground/60 italic'
                          }`}
                        >
                          {display || '未设置（点击填写）'}
                        </button>
                      ) : (
                        <div className="px-2 py-1.5 flex items-center gap-1.5">
                          {prop.type === 'select' ? (
                            <Select
                              selectSize="xs"
                              value={draftVal}
                              onChange={(e) => setDraftVal(e.target.value)}
                              className="flex-1"
                            >
                              <option value="">（留空清除）</option>
                              {opts.map((o) => (
                                <option key={o.id} value={o.value}>
                                  {o.value}
                                </option>
                              ))}
                            </Select>
                          ) : prop.type === 'checkbox' ? (
                            <Select
                              selectSize="xs"
                              value={draftVal || 'false'}
                              onChange={(e) => setDraftVal(e.target.value)}
                              className="flex-1"
                            >
                              <option value="true">是 (true)</option>
                              <option value="false">否 (false)</option>
                            </Select>
                          ) : (
                            <Input
                              inputSize="xs"
                              type={prop.type === 'number' ? 'number' : 'text'}
                              value={draftVal}
                              onChange={(e) => setDraftVal(e.target.value)}
                              autoFocus
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') void handleSavePresetValue(prop, draftVal)
                                if (e.key === 'Escape') setEditingPropId(null)
                              }}
                              data-testid={`preset-val-input-${prop.id}`}
                              className="flex-1"
                            />
                          )}
                          <Button
                            size="icon"
                            className="h-6 w-6"
                            onClick={() => void handleSavePresetValue(prop, draftVal)}
                            data-testid={`preset-val-save-${prop.id}`}
                          >
                            <Check className="w-3 h-3" />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-6 w-6"
                            onClick={() => setEditingPropId(null)}
                          >
                            <X className="w-3 h-3" />
                          </Button>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'graph' && <EntityEmptyTabPlaceholder kind="graph" />}
      {activeTab === 'calendar' && <EntityEmptyTabPlaceholder kind="calendar" />}
      {activeTab === 'query' && (
        <EntityQueryTab
          mode="preset"
          preset={preset}
          queryRepo={queryRepo}
          onNavigateToDocument={onNavigateToDocument}
          onOpenAssetById={onOpenAssetById}
        />
      )}
    </div>
  )
}
