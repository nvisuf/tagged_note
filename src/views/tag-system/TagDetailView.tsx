import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Columns2, MoreHorizontal, Plus, Rows2, Trash2 } from 'lucide-react'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui'
import { useContextMenu } from '../../components/ui/context-menu'
import { useAppStore } from '../../store/useAppStore'
import type {
  EntityTagInstance,
  EntityTagValue,
  Property,
  PropertyOptionsConfig,
  PropertyType,
  Tag,
  TagPreset,
  TagProperty,
  TagPropertyVisibility,
} from '../../types/domain'
import type { AppRepositories } from '../../db/database-service'
import type { TagRepository } from '../../db/repositories/tag-repo'
import type { QueryRepository } from '../../db/repositories/query-repo'
import type { AssetRepository } from '../../db/repositories/asset-repo'
import type { FolderRepository } from '../../db/repositories/folder-repo'
import type { MaybeAsyncRepo } from '../../db/rpc-client'
import type { EffectiveTagProperty, TagSchemaCacheReader } from '../../services/tag-schema-cache'
import {
  parseBadgeStyleConfig,
  parseInstanceUiConfig,
  resolveEffectiveAppearance,
} from '../../utils/tag-appearance'
import {
  createTempEntityUid,
  generateUniqueEntityUid,
  isAutoTempUid,
} from '../../utils/tag-uid'
import { TagPropertiesSection } from '../tag-manager/TagPropertiesSection'
import { MergeTagModal } from '../tag-manager/MergeTagModal'
import { DemoteTagModal } from '../tag-manager/DemoteTagModal'
import { EntityDetailHeader, type EntityAppearancePatch } from './EntityDetailHeader'
import {
  EntityProfilePropertiesPanel,
  type ProfilePropertyGroup,
} from './EntityProfilePropertiesPanel'
import { EntityQueryTab } from './EntityQueryTab'
import {
  EntityAvatar,
  EntityEmptyTabPlaceholder,
} from './TagSystemPrimitives'

export type TagDetailTab = 'props' | 'presets' | 'graph' | 'calendar' | 'query'

export interface TagDetailViewProps {
  paneId: string
  tabId: string
  tagId: string | null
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

export const TagDetailView: React.FC<TagDetailViewProps> = ({
  paneId,
  tabId,
  tagId,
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
  const splitPane = useAppStore((s) => s.splitPane)
  const updateTabState = useAppStore((s) => s.updateTabState)
  const tagDataVersion = useAppStore((s) => s.tagDataVersion)
  const { openContextMenu } = useContextMenu()

  const [activeTab, setActiveTab] = useState<TagDetailTab>('props')
  const [tag, setTag] = useState<Tag | null>(null)
  const [allTags, setAllTags] = useState<Tag[]>([])
  const [ownProps, setOwnProps] = useState<TagProperty[]>([])
  const [inheritedProps, setInheritedProps] = useState<EffectiveTagProperty[]>([])
  const [allProperties, setAllProperties] = useState<Property[]>([])
  const [presets, setPresets] = useState<TagPreset[]>([])
  const [allPresets, setAllPresets] = useState<TagPreset[]>([])
  const [parentTags, setParentTags] = useState<Tag[]>([])
  const [typeTagInstances, setTypeTagInstances] = useState<EntityTagInstance[]>([])
  const [typeTagValues, setTypeTagValues] = useState<EntityTagValue[]>([])
  const [profileGroups, setProfileGroups] = useState<ProfilePropertyGroup[]>([])
  const [presetPrimaryTypes, setPresetPrimaryTypes] = useState<Record<string, string>>({})

  const [isMergeModalOpen, setIsMergeModalOpen] = useState(false)
  const [isDemoteModalOpen, setIsDemoteModalOpen] = useState(false)

  const syncTabMetaIfChanged = useCallback(
    (label: string, icon: string | null) => {
      const pane = useAppStore.getState().panes[paneId]
      const curTab = pane?.tabs.find((t) => t.id === tabId)
      if (!curTab) return
      if (curTab.tabLabel !== label || (curTab.tabIcon ?? null) !== (icon ?? null)) {
        updateTabState(paneId, tabId, { tabLabel: label, tabIcon: icon ?? null })
      }
    },
    [paneId, tabId, updateTabState]
  )

  const reload = useCallback(async () => {
    if (!tagId) {
      setTag(null)
      return
    }
    const [
      curTag,
      tagsList,
      propsList,
      allPropsList,
      tagPresets,
      allPresetsList,
      pTags,
      etInstances,
      etValues,
      pPrimary,
    ] = await Promise.all([
      Promise.resolve(tagRepo.getTag(tagId)),
      Promise.resolve(tagRepo.listTags()),
      Promise.resolve(tagRepo.getTagProperties(tagId)),
      Promise.resolve(tagRepo.listAllProperties()),
      Promise.resolve(tagRepo.getTagPresets(tagId)),
      Promise.resolve(tagRepo.listAllPresets()),
      Promise.resolve(tagRepo.getParentTags(tagId)),
      Promise.resolve(tagRepo.getEntityTagInstances('tag', tagId)),
      Promise.resolve(tagRepo.getEntityTagValues('tag', tagId)),
      Promise.resolve(tagRepo.listEntityPrimaryTypes('preset')),
    ])

    setTag(curTag)
    setAllTags(tagsList)
    useAppStore.getState().setTags(tagsList)
    setOwnProps(propsList)
    setAllProperties(allPropsList)
    setPresets(tagPresets)
    setAllPresets(allPresetsList)
    setParentTags(pTags)
    setTypeTagInstances(etInstances)
    setTypeTagValues(etValues)
    setPresetPrimaryTypes(pPrimary)

    if (curTag) {
      const primaryInst = etInstances.find((i) => i.is_primary === 1)
      const pTypeTag = primaryInst ? tagsList.find((x) => x.id === primaryInst.tag_id) ?? null : null
      const resolved = resolveEffectiveAppearance(curTag, pTypeTag, { isPreset: false })
      syncTabMetaIfChanged(curTag.name, resolved.ownIcon || resolved.inheritedIcon ? resolved.icon : null)
    }

    // Inherited block template properties (via parent_category DAG)
    if (tagSchemaCache) {
      setInheritedProps(
        tagSchemaCache.getEffectiveProperties(tagId).filter((p) => p.inheritedFromTagId !== null)
      )
    } else {
      const seen = new Set(propsList.map((p) => p.id))
      const ancIds = await Promise.resolve(tagRepo.getAncestorTagIds(tagId))
      const tagMap = new Map(tagsList.map((t) => [t.id, t.name]))
      const inh: EffectiveTagProperty[] = []
      for (const ancId of ancIds) {
        const ancProps = await Promise.resolve(tagRepo.getTagProperties(ancId))
        for (const ap of ancProps) {
          if ((ap.inheritable ?? 1) === 0) continue
          if (!seen.has(ap.id)) {
            seen.add(ap.id)
            inh.push({
              ...ap,
              tag_id: tagId,
              inheritedFromTagId: ancId,
              inheritedFromTagName: tagMap.get(ancId) ?? ancId,
            })
          }
        }
      }
      setInheritedProps(inh)
    }

    // Profile property groups (from attached TypeTags)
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
  }, [tagId, tagRepo, tagSchemaCache, syncTabMetaIfChanged])

  useEffect(() => {
    void reload()
  }, [reload, tagDataVersion])

  const allTagsMap = useMemo(() => new Map(allTags.map((t) => [t.id, t])), [allTags])

  const primaryTypeTag = useMemo(() => {
    const primaryInst = typeTagInstances.find((i) => i.is_primary === 1)
    return primaryInst ? allTagsMap.get(primaryInst.tag_id) ?? null : null
  }, [typeTagInstances, allTagsMap])

  const effectiveAppearance = useMemo(
    () => (tag ? resolveEffectiveAppearance(tag, primaryTypeTag, { isPreset: false }) : null),
    [tag, primaryTypeTag]
  )

  if (!tagId || !tag) {
    return (
      <div className="py-16 text-center space-y-3">
        <p className="text-sm text-muted-foreground">找不到该标签（可能已被删除）</p>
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

  const updateTagAndSync = async (patch: Parameters<TagRepository['updateTag']>[1]) => {
    await tagRepo.updateTag(tag.id, patch)
    await notifyChanged()
  }

  const handleUpdateName = async (name: string) => {
    const trimmed = name.trim()
    if (!trimmed) return
    const wasTempBlank = tag.name === '未命名标签' && isAutoTempUid(tag.id, 'tag_')
    await tagRepo.updateTag(tag.id, { name: trimmed })
    if (wasTempBlank) {
      const [liveTags, trashedTags] = await Promise.all([
        Promise.resolve(tagRepo.listTags()),
        Promise.resolve(tagRepo.listTrashedTags()),
      ])
      const existingIds = new Set<string>(
        [...liveTags, ...trashedTags].filter((t) => t.id !== tag.id).map((t) => t.id)
      )
      const nextUid = generateUniqueEntityUid('tag_', trimmed, existingIds)
      if (nextUid !== tag.id) {
        const renamed = await tagRepo.renameTagId(tag.id, nextUid)
        updateTabState(paneId, tabId, {
          view: 'tag_detail',
          tagId: renamed.id,
          tabLabel: renamed.name,
          tabIcon: effectiveAppearance?.ownIcon || effectiveAppearance?.inheritedIcon ? effectiveAppearance.icon : null,
        })
        useAppStore.getState().bumpTagDataVersion()
        await onTagsChanged?.()
        return
      }
    }
    await notifyChanged()
  }

  const handleRenameUid = async (newUid: string) => {
    const renamed = await tagRepo.renameTagId(tag.id, newUid)
    updateTabState(paneId, tabId, {
      view: 'tag_detail',
      tagId: renamed.id,
      tabLabel: renamed.name,
      tabIcon: effectiveAppearance?.ownIcon || effectiveAppearance?.inheritedIcon ? effectiveAppearance.icon : null,
    })
    useAppStore.getState().bumpTagDataVersion()
    await onTagsChanged?.()
  }

  const handleUpdateAppearance = async (patch: EntityAppearancePatch) => {
    const updates: Parameters<TagRepository['updateTag']>[1] = {}
    if (patch.icon !== undefined) updates.icon = patch.icon
    if (patch.avatar_asset_id !== undefined) updates.avatar_asset_id = patch.avatar_asset_id
    if (patch.banner_asset_id !== undefined) updates.banner_asset_id = patch.banner_asset_id
    if (patch.badge_color !== undefined) {
      const cur = parseBadgeStyleConfig(tag.badge_style_json)
      updates.badge_style_json = JSON.stringify({ ...cur, color: patch.badge_color })
      updates.color = patch.badge_color ?? null
    }
    if (
      patch.shape !== undefined ||
      patch.size !== undefined ||
      patch.avatar_crop !== undefined ||
      patch.banner_crop !== undefined
    ) {
      const curUi = parseInstanceUiConfig(tag.instance_ui_json)
      const nextUi = { ...curUi }
      if (patch.shape === null) delete nextUi.shape
      else if (patch.shape !== undefined) nextUi.shape = patch.shape
      if (patch.size === null) delete nextUi.size
      else if (patch.size !== undefined) nextUi.size = patch.size
      if (patch.avatar_crop === null) delete nextUi.avatarCrop
      else if (patch.avatar_crop !== undefined) nextUi.avatarCrop = patch.avatar_crop
      if (patch.banner_crop === null) delete nextUi.bannerCrop
      else if (patch.banner_crop !== undefined) nextUi.bannerCrop = patch.banner_crop
      updates.instance_ui_json = Object.keys(nextUi).length > 0 ? JSON.stringify(nextUi) : null
    }
    await updateTagAndSync(updates)
  }

  const handleAddTypeTag = async (typeTagId: string) => {
    const hasPrimary = typeTagInstances.some((i) => i.is_primary === 1)
    const nextInstances: EntityTagInstance[] = [
      ...typeTagInstances,
      {
        entity_type: 'tag',
        entity_id: tag.id,
        tag_id: typeTagId,
        instance_id: '',
        is_primary: hasPrimary ? 0 : 1,
      },
    ]
    await tagRepo.setEntityTagInstances('tag', tag.id, nextInstances)
    await notifyChanged()
  }

  const handleRemoveTypeTag = async (typeTagId: string) => {
    const nextInstances = typeTagInstances.filter((i) => i.tag_id !== typeTagId)
    await tagRepo.setEntityTagInstances('tag', tag.id, nextInstances)
    await notifyChanged()
  }

  const handleSetPrimaryTypeTag = async (typeTagId: string) => {
    await tagRepo.setPrimaryEntityTag('tag', tag.id, typeTagId, '')
    await notifyChanged()
  }

  const handleCreatePresetAndOpen = async () => {
    const id = createTempEntityUid('preset_')
    const created = await tagRepo.createTagPreset({
      id,
      tag_id: tag.id,
      name: '未命名预设',
      preset_values: {},
    })
    const inheritedIcon =
      effectiveAppearance?.ownIcon || effectiveAppearance?.inheritedIcon
        ? effectiveAppearance.icon
        : null
    useAppStore.getState().bumpTagDataVersion()
    await onTagsChanged?.()
    updateTabState(paneId, tabId, {
      view: 'preset_detail',
      presetId: created.id,
      tagId: tag.id,
      tabLabel: created.name,
      tabIcon: inheritedIcon,
    })
  }

  const handleTrashTag = async () => {
    await tagRepo.trashTag(tag.id)
    useAppStore.getState().bumpTagDataVersion()
    await onTagsChanged?.()
    openTab({ view: 'tags' }, { paneId, replaceActiveTab: true })
  }

  return (
    <div className="space-y-4" data-testid="tag-detail-view">
      <EntityDetailHeader
        entityType="tag"
        entity={tag}
        allTags={allTags}
        typeTagInstances={typeTagInstances}
        parentCategoryTags={parentTags}
        repos={repos}
        assetRepo={assetRepo}
        folderRepo={folderRepo}
        autoFocusName={tag.name === '未命名标签'}
        onBackToLibrary={() => {
          const hasTagsTab = Boolean(
            useAppStore.getState().panes[paneId]?.tabs.some((t) => t.view === 'tags')
          )
          openTab({ view: 'tags' }, { paneId, replaceActiveTab: !hasTagsTab })
        }}
        onOpenTag={(id) =>
          updateTabState(paneId, tabId, {
            view: 'tag_detail',
            tagId: id,
            tabLabel: allTagsMap.get(id)?.name ?? null,
            tabIcon: allTagsMap.get(id)?.icon ?? null,
          })
        }
        onUpdateName={handleUpdateName}
        onRenameUid={handleRenameUid}
        onUpdateDescription={(description) => updateTagAndSync({ description })}
        onUpdateAliases={(aliases) => updateTagAndSync({ aliases })}
        onUpdateAppearance={handleUpdateAppearance}
        onAddTypeTag={handleAddTypeTag}
        onRemoveTypeTag={handleRemoveTypeTag}
        onSetPrimaryTypeTag={handleSetPrimaryTypeTag}
        onAddParentTag={async (pid) => {
          await tagRepo.addParentTag(tag.id, pid)
          await notifyChanged()
        }}
        onRemoveParentTag={async (pid) => {
          await tagRepo.removeParentTag(tag.id, pid)
          await notifyChanged()
        }}
        headerExtraActions={
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                void handleTrashTag()
              }}
              data-testid="trash-tag-btn"
              title="删除标签（移入回收站）"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-border bg-card/85 backdrop-blur-sm text-[11px] text-destructive hover:border-destructive cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
              <span>删除</span>
            </button>
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label="更多操作"
                  data-testid="tag-detail-more-btn"
                  onClick={(e) => e.stopPropagation()}
                  className="inline-flex items-center justify-center w-6 h-6 rounded-full border border-border bg-card/85 backdrop-blur-sm text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <MoreHorizontal className="w-3.5 h-3.5" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className="w-40"
                onClick={(e) => e.stopPropagation()}
              >
                <DropdownMenuItem
                  data-testid="tag-detail-merge-item"
                  onSelect={() => setIsMergeModalOpen(true)}
                >
                  合并到其他标签
                </DropdownMenuItem>
                <DropdownMenuItem
                  data-testid="tag-detail-demote-item"
                  onSelect={() => setIsDemoteModalOpen(true)}
                >
                  降级为预设
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="text-destructive focus:text-destructive"
                  onSelect={() => void handleTrashTag()}
                >
                  <Trash2 className="w-3.5 h-3.5 mr-2" />
                  移入回收站
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        }
      />

      {/* 5 Sub-tabs directly under Banner & Identity */}
      <div className="border-b border-border flex items-center gap-1 overflow-x-auto whitespace-nowrap">
        {(
          [
            ['props', '属性'],
            ['presets', `预设 (${presets.length})`],
            ['graph', '关系图'],
            ['calendar', '日历'],
            ['query', 'Query'],
          ] as const
        ).map(([tabKey, label]) => (
          <button
            key={tabKey}
            type="button"
            data-testid={`tag-detail-tab-${tabKey}`}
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

      {/* Tab Body */}
      {activeTab === 'props' && (
        <div className="space-y-4">
          {/* Profile Properties inherited from TypeTag(s) */}
          <EntityProfilePropertiesPanel
            entityType="tag"
            entityId={tag.id}
            groups={profileGroups}
            values={typeTagValues}
            allTags={allTags}
            onOpenTypeTag={(tid) =>
              updateTabState(paneId, tabId, {
                view: 'tag_detail',
                tagId: tid,
                tabLabel: allTagsMap.get(tid)?.name ?? null,
                tabIcon: allTagsMap.get(tid)?.icon ?? null,
              })
            }
            onSaveValue={async (typeTagId, prop, rawValue) => {
              await tagRepo.setEntityTagValue({
                entity_type: 'tag',
                entity_id: tag.id,
                tag_id: typeTagId,
                instance_id: '',
                property_id: prop.id,
                val_json: JSON.stringify(rawValue),
              })
              await notifyChanged()
            }}
            onDeleteValue={async (typeTagId, propId) => {
              await tagRepo.deleteEntityTagValue('tag', tag.id, typeTagId, propId, '')
              await notifyChanged()
            }}
          />

          {/* Block Template Properties (own + inherited from parent_category) */}
          <TagPropertiesSection
            tagId={tag.id}
            properties={ownProps}
            inheritedProperties={inheritedProps}
            allProperties={allProperties}
            tags={allTags}
            allPresets={allPresets}
            onSelectTag={(tid) =>
              updateTabState(paneId, tabId, {
                view: 'tag_detail',
                tagId: tid,
                tabLabel: allTagsMap.get(tid)?.name ?? null,
                tabIcon: allTagsMap.get(tid)?.icon ?? null,
              })
            }
            onAttachProperty={async (propId) => {
              await tagRepo.attachPropertyToTag(tag.id, propId)
              await notifyChanged()
            }}
            onDetachProperty={async (propId) => {
              await tagRepo.detachPropertyFromTag(tag.id, propId)
              await notifyChanged()
            }}
            onDeleteUnattachedProperty={async (propId) => {
              await tagRepo.trashProperty(propId)
              await notifyChanged()
            }}
            onAddProperty={async (name: string, type: PropertyType, optionsConfig?: PropertyOptionsConfig) => {
              await tagRepo.addTagProperty({
                tag_id: tag.id,
                name,
                type,
                options_json: optionsConfig ? JSON.stringify(optionsConfig) : undefined,
              })
              await notifyChanged()
            }}
            onUpdateProperty={async (propId, name, type, optionsConfig) => {
              await tagRepo.updateTagProperty(propId, {
                name,
                type,
                options_json: optionsConfig ? JSON.stringify(optionsConfig) : undefined,
              })
              await notifyChanged()
            }}
            onUpdateBinding={async (propId, updates: { inheritable?: number; visibility?: TagPropertyVisibility }) => {
              await tagRepo.updateTagPropertyBinding(tag.id, propId, updates)
              await notifyChanged()
            }}
            onDeleteProperty={async (propId) => {
              await tagRepo.trashProperty(propId)
              await notifyChanged()
            }}
          />
        </div>
      )}

      {activeTab === 'presets' && (
        <div className="space-y-3" data-testid="tag-presets-tab">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">
              点击预设卡片进入该 Preset 的独立详情页（Ctrl/⌘+点击可在新标签页打开）
            </span>
            <Button
              size="sm"
              className="h-7 text-xs gap-1"
              onClick={() => void handleCreatePresetAndOpen()}
              data-testid="create-preset-btn"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>新建预设</span>
            </Button>
          </div>

          {presets.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted-foreground border border-dashed border-border rounded-lg">
              此标签暂无预设，点击右上角「新建预设」创建。
            </div>
          ) : (
            <div className="flex flex-wrap gap-3 items-stretch">
              {presets.map((preset) => {
                const pTypeId = presetPrimaryTypes[preset.id]
                const pTypeTag = pTypeId ? allTagsMap.get(pTypeId) ?? null : null
                const appearance = resolveEffectiveAppearance(preset, pTypeTag, {
                  isPreset: true,
                  parentTag: tag,
                  parentPrimaryTypeTag: primaryTypeTag,
                })
                const entries = Object.entries(preset.preset_values || {}).filter(
                  ([, v]) => v !== undefined && v !== null && v !== ''
                )
                const target = {
                  view: 'preset_detail' as const,
                  presetId: preset.id,
                  tagId: tag.id,
                  tabLabel: preset.name,
                  tabIcon: appearance.icon,
                }
                return (
                  <button
                    key={preset.id}
                    type="button"
                    data-testid={`preset-card-${preset.id}`}
                    onClick={(e) => {
                      if (e.ctrlKey || e.metaKey) {
                        openTab(target, { paneId, forceNewTab: true })
                      } else {
                        updateTabState(paneId, tabId, target)
                      }
                    }}
                    onMouseDown={(e) => {
                      if (e.button === 1) e.preventDefault()
                    }}
                    onAuxClick={(e) => {
                      if (e.button === 1) {
                        e.preventDefault()
                        openTab(target, { paneId, forceNewTab: true })
                      }
                    }}
                    onContextMenu={(e) =>
                      openContextMenu(e, [
                        {
                          id: 'open-new-tab',
                          label: '在新标签页打开',
                          icon: <Plus />,
                          onSelect: () => openTab(target, { paneId, forceNewTab: true }),
                        },
                        {
                          id: 'split-right',
                          label: '向右分屏打开',
                          icon: <Columns2 />,
                          onSelect: () => splitPane(paneId, 'horizontal', target),
                        },
                        {
                          id: 'split-down',
                          label: '向下分屏打开',
                          icon: <Rows2 />,
                          onSelect: () => splitPane(paneId, 'vertical', target),
                        },
                      ])
                    }
                    className="w-full sm:w-[260px] text-left p-3 rounded-lg border border-border bg-card hover:border-primary transition cursor-pointer flex items-start gap-3"
                  >
                    <EntityAvatar
                      variant="card"
                      avatarAssetId={appearance.avatarAssetId}
                      crop={appearance.avatarCrop}
                      icon={appearance.icon}
                      shape={appearance.shape}
                      alt={preset.name}
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="text-xs font-semibold text-foreground truncate">
                          {appearance.icon} {preset.name}
                        </span>
                      </div>
                      <div className="text-[10px] font-mono text-muted-foreground truncate">
                        {preset.id}
                      </div>
                      {preset.description && (
                        <p className="text-[11px] text-muted-foreground line-clamp-2 leading-snug">
                          {preset.description}
                        </p>
                      )}
                      {entries.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {entries.slice(0, 3).map(([propId, val]) => {
                            const propName =
                              allProperties.find((p) => p.id === propId)?.name ?? propId
                            return (
                              <span
                                key={propId}
                                className="text-[10px] px-1.5 py-0 rounded bg-secondary text-foreground truncate max-w-[140px]"
                              >
                                {propName}: {typeof val === 'object' ? JSON.stringify(val) : String(val)}
                              </span>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      )}

      {activeTab === 'graph' && <EntityEmptyTabPlaceholder kind="graph" />}
      {activeTab === 'calendar' && <EntityEmptyTabPlaceholder kind="calendar" />}
      {activeTab === 'query' && (
        <EntityQueryTab
          mode="tag"
          tagId={tag.id}
          queryRepo={queryRepo}
          onNavigateToDocument={onNavigateToDocument}
          onOpenAssetById={onOpenAssetById}
        />
      )}

      <MergeTagModal
        isOpen={isMergeModalOpen}
        sourceTag={tag}
        tags={allTags}
        onClose={() => setIsMergeModalOpen(false)}
        onConfirm={async (targetTagId) => {
          await tagRepo.mergeTags(tag.id, targetTagId)
          setIsMergeModalOpen(false)
          updateTabState(paneId, tabId, {
            view: 'tag_detail',
            tagId: targetTagId,
            tabLabel: allTagsMap.get(targetTagId)?.name ?? null,
            tabIcon: allTagsMap.get(targetTagId)?.icon ?? null,
          })
          useAppStore.getState().bumpTagDataVersion()
          await onTagsChanged?.()
        }}
      />

      <DemoteTagModal
        isOpen={isDemoteModalOpen}
        sourceTag={tag}
        tags={allTags}
        onClose={() => setIsDemoteModalOpen(false)}
        onConfirm={async (targetTagId, presetName) => {
          const preset = await tagRepo.demoteTagToPreset(tag.id, targetTagId, { preset_name: presetName })
          setIsDemoteModalOpen(false)
          updateTabState(paneId, tabId, {
            view: 'preset_detail',
            presetId: preset.id,
            tagId: targetTagId,
            tabLabel: preset.name,
            tabIcon: preset.icon ?? allTagsMap.get(targetTagId)?.icon ?? null,
          })
          useAppStore.getState().bumpTagDataVersion()
          await onTagsChanged?.()
        }}
      />
    </div>
  )
}
