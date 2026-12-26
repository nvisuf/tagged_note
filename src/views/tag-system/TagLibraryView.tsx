import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowDown,
  ArrowDownToDot,
  ArrowUp,
  ArrowUpRight,
  Columns2,
  GitMerge,
  Plus,
  Rows2,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { Button, Input, Select } from '@/components/ui'
import { useContextMenu, type ContextMenuItem } from '../../components/ui/context-menu'
import { TagAutocompleteModal } from '../../components/tags/TagAutocompleteModal'
import { useAppStore } from '../../store/useAppStore'
import type { Tag, TagPreset, TagUsageStats } from '../../types/domain'
import type { TagRepository } from '../../db/repositories/tag-repo'
import type { MaybeAsyncRepo } from '../../db/rpc-client'
import { resolveEffectiveAppearance } from '../../utils/tag-appearance'
import { createTempEntityUid } from '../../utils/tag-uid'
import { MergeTagModal } from '../tag-manager/MergeTagModal'
import { DemoteTagModal } from '../tag-manager/DemoteTagModal'
import {
  EntityAvatar,
  EntityColorBadge,
  EntityEmptyTabPlaceholder,
} from './TagSystemPrimitives'

export type TagLibraryViewMode = 'badges' | 'cards' | 'list' | 'details'
export type TagLibrarySortField = 'last_used' | 'updated_at' | 'created_at' | 'usage_count' | 'name'

interface LibraryItem {
  id: string
  kind: 'tag' | 'preset'
  name: string
  description: string
  aliases: string[]
  primaryTypeId: string | null
  parentIds: string[]
  parentTagId: string | null
  createdAt: number
  updatedAt: number
  lastUsedAt: number | null
  usageCount: number
  raw: Tag | TagPreset
}

export interface TagLibraryViewProps {
  paneId: string
  tagRepo: MaybeAsyncRepo<TagRepository>
  onTagsChanged?: () => Promise<void> | void
}

function formatShortDate(ts?: number | null): string {
  if (!ts) return '-'
  return new Date(ts).toISOString().slice(0, 10)
}

export const TagLibraryView: React.FC<TagLibraryViewProps> = ({
  paneId,
  tagRepo,
  onTagsChanged,
}) => {
  const pinnedFilters = useAppStore((s) => s.tagLibraryPinnedFilters)
  const setPinnedFilters = useAppStore((s) => s.setTagLibraryPinnedFilters)
  const openTab = useAppStore((s) => s.openTab)
  const splitPane = useAppStore((s) => s.splitPane)
  const tagDataVersion = useAppStore((s) => s.tagDataVersion)
  const { openContextMenu } = useContextMenu()

  const [tags, setTags] = useState<Tag[]>([])
  const [presets, setPresets] = useState<TagPreset[]>([])
  const [usageStats, setUsageStats] = useState<TagUsageStats[]>([])
  const [presetUsageStats, setPresetUsageStats] = useState<TagUsageStats[]>([])
  const [tagPrimaryTypes, setTagPrimaryTypes] = useState<Record<string, string>>({})
  const [presetPrimaryTypes, setPresetPrimaryTypes] = useState<Record<string, string>>({})
  const [parentLinksByTag, setParentLinksByTag] = useState<Record<string, string[]>>({})

  const [subTab, setSubTab] = useState<'search' | 'graph'>('search')
  const [viewMode, setViewMode] = useState<TagLibraryViewMode>('cards')
  const [searchQuery, setSearchQuery] = useState('')
  const [activeFilter, setActiveFilter] = useState<string>('all') // 'all' | 'tag' | 'preset' | <tagId>
  const [sortBy, setSortBy] = useState<TagLibrarySortField>('last_used')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')
  const [multiSelect, setMultiSelect] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [filterPickerAnchor, setFilterPickerAnchor] = useState<{ x: number; y: number } | null>(null)
  const [mergeSourceTags, setMergeSourceTags] = useState<Tag[]>([])
  const [demoteSourceTags, setDemoteSourceTags] = useState<Tag[]>([])

  const reload = useCallback(async () => {
    const [tagList, presetList, stats, pStats, tPrimary, pPrimary] = await Promise.all([
      Promise.resolve(tagRepo.listTags()),
      Promise.resolve(tagRepo.listAllPresets()),
      Promise.resolve(tagRepo.listTagUsageStats()),
      typeof tagRepo.listPresetUsageStats === 'function'
        ? Promise.resolve(tagRepo.listPresetUsageStats())
        : Promise.resolve([]),
      Promise.resolve(tagRepo.listEntityPrimaryTypes('tag')),
      Promise.resolve(tagRepo.listEntityPrimaryTypes('preset')),
    ])
    setTags(tagList)
    useAppStore.getState().setTags(tagList)
    setPresets(presetList)
    setUsageStats(stats)
    setPresetUsageStats(pStats)
    setTagPrimaryTypes(tPrimary)
    setPresetPrimaryTypes(pPrimary)

    const parentMap: Record<string, string[]> = {}
    const parentArrays = await Promise.all(
      tagList.map((t) => Promise.resolve(tagRepo.getParentTags(t.id)))
    )
    tagList.forEach((t, idx) => {
      parentMap[t.id] = parentArrays[idx].map((p) => p.id)
    })
    setParentLinksByTag(parentMap)
  }, [tagRepo])

  useEffect(() => {
    void reload()
  }, [reload, tagDataVersion])

  const tagById = useMemo(() => new Map(tags.map((t) => [t.id, t])), [tags])
  const statsById = useMemo(() => new Map(usageStats.map((s) => [s.id, s])), [usageStats])
  const presetStatsById = useMemo(
    () => new Map(presetUsageStats.map((s) => [s.id, s])),
    [presetUsageStats]
  )

  const allItems = useMemo<LibraryItem[]>(() => {
    const tagItems: LibraryItem[] = tags.map((t) => {
      const st = statsById.get(t.id)
      return {
        id: t.id,
        kind: 'tag',
        name: t.name,
        description: t.description ?? '',
        aliases: t.aliases ?? [],
        primaryTypeId: tagPrimaryTypes[t.id] ?? null,
        parentIds: parentLinksByTag[t.id] ?? [],
        parentTagId: null,
        createdAt: t.created_at,
        updatedAt: t.updated_at ?? t.created_at,
        lastUsedAt: st?.last_tagged_at ?? null,
        usageCount: st?.usage_count ?? 0,
        raw: t,
      }
    })
    const presetItems: LibraryItem[] = presets.map((p) => {
      const st = presetStatsById.get(p.id)
      return {
        id: p.id,
        kind: 'preset',
        name: p.name,
        description: p.description ?? '',
        aliases: p.aliases ?? [],
        primaryTypeId: presetPrimaryTypes[p.id] ?? null,
        parentIds: [p.tag_id],
        parentTagId: p.tag_id,
        createdAt: p.created_at,
        updatedAt: p.updated_at ?? p.created_at,
        lastUsedAt: st?.last_tagged_at ?? null,
        usageCount: st?.usage_count ?? 0,
        raw: p,
      }
    })
    return [...tagItems, ...presetItems]
  }, [tags, presets, statsById, presetStatsById, tagPrimaryTypes, presetPrimaryTypes, parentLinksByTag])

  const resolveItemAppearance = useCallback(
    (item: LibraryItem) => {
      const pTag = item.primaryTypeId ? tagById.get(item.primaryTypeId) ?? null : null
      const parentTag = item.parentTagId ? tagById.get(item.parentTagId) ?? null : null
      const parentPrimaryId = item.parentTagId ? tagPrimaryTypes[item.parentTagId] : null
      const parentPrimaryTypeTag = parentPrimaryId ? tagById.get(parentPrimaryId) ?? null : null
      return {
        pTag,
        parentTag,
        parentPrimaryTypeTag,
        appearance: resolveEffectiveAppearance(item.raw, pTag, {
          isPreset: item.kind === 'preset',
          parentTag,
          parentPrimaryTypeTag,
        }),
      }
    },
    [tagById, tagPrimaryTypes]
  )

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const list = allItems.filter((item) => {
      if (activeFilter === 'tag' && item.kind !== 'tag') return false
      if (activeFilter === 'preset' && item.kind !== 'preset') return false
      if (!['all', 'tag', 'preset'].includes(activeFilter)) {
        const fid = activeFilter
        const parentPrimaryId = item.parentTagId ? tagPrimaryTypes[item.parentTagId] : null
        const matches =
          item.id === fid ||
          item.primaryTypeId === fid ||
          parentPrimaryId === fid ||
          item.parentTagId === fid ||
          item.parentIds.includes(fid)
        if (!matches) return false
      }
      if (q) {
        const hay = [item.name, item.id, item.description, ...item.aliases].join(' ').toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })

    const dir = sortDir === 'asc' ? 1 : -1
    list.sort((a, b) => {
      if (sortBy === 'usage_count') return (a.usageCount - b.usageCount) * dir
      if (sortBy === 'name') return a.name.localeCompare(b.name, 'zh-CN') * dir
      if (sortBy === 'created_at') return (a.createdAt - b.createdAt) * dir
      if (sortBy === 'updated_at') return (a.updatedAt - b.updatedAt) * dir
      // last_used: unused items (null) always stay after used items
      const aUsed = a.lastUsedAt !== null
      const bUsed = b.lastUsedAt !== null
      if (aUsed !== bUsed) return aUsed ? -1 : 1
      if (!aUsed && !bUsed) return (b.updatedAt - a.updatedAt)
      return ((a.lastUsedAt as number) - (b.lastUsedAt as number)) * dir
    })
    return list
  }, [allItems, activeFilter, searchQuery, sortBy, sortDir, tagPrimaryTypes])

  const buildEntityTarget = (item: LibraryItem) => {
    const { appearance } = resolveItemAppearance(item)
    if (item.kind === 'preset') {
      return {
        view: 'preset_detail' as const,
        presetId: item.id,
        tagId: item.parentTagId,
        tabLabel: item.name,
        tabIcon: appearance.icon,
      }
    }
    return {
      view: 'tag_detail' as const,
      tagId: item.id,
      tabLabel: item.name,
      tabIcon: appearance.icon,
    }
  }

  const handleCreateBlankTag = async () => {
    const id = createTempEntityUid('tag_')
    const created = await tagRepo.createTag({
      id,
      name: '未命名标签',
    })
    await reload()
    useAppStore.getState().bumpTagDataVersion()
    await onTagsChanged?.()
    openTab(
      {
        view: 'tag_detail',
        tagId: created.id,
        tabLabel: created.name,
        tabIcon: created.icon ?? null,
      },
      { paneId, replaceActiveTab: true }
    )
  }

  const handleOpenItem = (item: LibraryItem, forceNewTab = false) => {
    if (multiSelect) {
      setSelectedIds((prev) => {
        const next = new Set(prev)
        if (next.has(item.id)) next.delete(item.id)
        else next.add(item.id)
        return next
      })
      return
    }
    const target = buildEntityTarget(item)
    if (forceNewTab) {
      openTab(target, { paneId, forceNewTab: true })
    } else {
      openTab(target, { paneId, replaceActiveTab: true })
    }
  }

  const handleItemMiddleDown = (e: React.MouseEvent) => {
    if (e.button === 1) e.preventDefault()
  }

  const handleItemAuxClick = (e: React.MouseEvent, item: LibraryItem) => {
    if (e.button === 1) {
      e.preventDefault()
      openTab(buildEntityTarget(item), { paneId, forceNewTab: true })
    }
  }

  const handleTrashItems = async (targets: LibraryItem[]) => {
    for (const item of targets) {
      if (item.kind === 'preset') await tagRepo.trashTagPreset(item.id)
      else await tagRepo.trashTag(item.id)
    }
    setSelectedIds(new Set())
    await reload()
    useAppStore.getState().bumpTagDataVersion()
    await onTagsChanged?.()
  }

  const handleBatchTrash = async () => {
    const targets = allItems.filter((i) => selectedIds.has(i.id))
    await handleTrashItems(targets)
  }

  const handleItemContextMenu = (e: React.MouseEvent, item: LibraryItem) => {
    const isInSelection = selectedIds.size > 0 && selectedIds.has(item.id)
    const targetItems = isInSelection ? allItems.filter((i) => selectedIds.has(i.id)) : [item]
    const targetTagList = targetItems
      .filter((i) => i.kind === 'tag')
      .map((i) => i.raw as Tag)
    const targetTagIdSet = new Set(targetTagList.map((t) => t.id))
    const hasCandidateTarget = tags.some((t) => !targetTagIdSet.has(t.id))

    const items: ContextMenuItem[] = []
    if (targetItems.length === 1) {
      const target = buildEntityTarget(item)
      items.push(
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
        { type: 'separator' }
      )
      if (item.kind === 'tag') {
        items.push(
          {
            id: 'merge-tags',
            label: '合并到其他标签',
            icon: <GitMerge />,
            disabled: !hasCandidateTarget,
            onSelect: () => setMergeSourceTags([item.raw as Tag]),
          },
          {
            id: 'demote-tags',
            label: '降级为预设',
            icon: <ArrowDownToDot />,
            disabled: !hasCandidateTarget,
            onSelect: () => setDemoteSourceTags([item.raw as Tag]),
          }
        )
      } else {
        items.push({
          id: 'promote-preset',
          label: '升级为标签',
          icon: <ArrowUpRight />,
          onSelect: () => {
            void (async () => {
              await tagRepo.promotePresetToTag(item.id)
              await reload()
              useAppStore.getState().bumpTagDataVersion()
              await onTagsChanged?.()
            })()
          },
        })
      }
      items.push(
        { type: 'separator' },
        {
          id: 'trash-items',
          label: '移入回收站',
          icon: <Trash2 />,
          variant: 'destructive',
          onSelect: () => void handleTrashItems([item]),
        }
      )
    } else {
      if (targetTagList.length > 0) {
        items.push(
          {
            id: 'merge-tags',
            label: `合并到其他标签 (${targetTagList.length} 个标签)`,
            icon: <GitMerge />,
            disabled: !hasCandidateTarget,
            onSelect: () => setMergeSourceTags(targetTagList),
          },
          {
            id: 'demote-tags',
            label: `降级为预设 (${targetTagList.length} 个标签)`,
            icon: <ArrowDownToDot />,
            disabled: !hasCandidateTarget,
            onSelect: () => setDemoteSourceTags(targetTagList),
          },
          { type: 'separator' }
        )
      }
      items.push({
        id: 'trash-items',
        label: `移入回收站 (${targetItems.length} 项)`,
        icon: <Trash2 />,
        variant: 'destructive',
        onSelect: () => void handleTrashItems(targetItems),
      })
    }

    openContextMenu(e, items)
  }

  const selectedTagList = useMemo(
    () =>
      allItems
        .filter((i) => selectedIds.has(i.id) && i.kind === 'tag')
        .map((i) => i.raw as Tag),
    [allItems, selectedIds]
  )
  const selectedTagsHaveCandidate = useMemo(() => {
    const idSet = new Set(selectedTagList.map((t) => t.id))
    return tags.some((t) => !idSet.has(t.id))
  }, [tags, selectedTagList])

  const pinnedTagIds = pinnedFilters.filter((id) => tagById.has(id))

  return (
    <div className="space-y-4" data-testid="tag-library-view">
      {/* Unified Top Toolbar (ABOVE the 2 sub-tabs) */}
      <div className="space-y-2.5 pb-3 border-b border-border">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 mr-1">
            <h1 className="text-base font-semibold text-foreground whitespace-nowrap">标签库</h1>
            <span className="text-xs px-1.5 py-0.5 rounded bg-secondary text-muted-foreground tabular-nums">
              {filteredItems.length}
            </span>
          </div>

          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜名称 / 别名 / UID / 简介..."
              className="pl-8 h-8 text-xs"
              data-testid="tag-library-search-input"
            />
          </div>

          <Select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as TagLibrarySortField)}
            selectSize="xs"
            className="w-auto h-8"
            data-testid="tag-library-sort-select"
          >
            <option value="last_used">最后使用</option>
            <option value="updated_at">最后编辑</option>
            <option value="created_at">创建时间</option>
            <option value="usage_count">使用次数</option>
            <option value="name">名称</option>
          </Select>

          <Button
            variant="outline"
            size="sm"
            className="h-8 px-2.5 text-xs gap-1"
            onClick={() => setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))}
            data-testid="tag-library-sort-dir-btn"
          >
            {sortDir === 'desc' ? <ArrowDown className="w-3.5 h-3.5" /> : <ArrowUp className="w-3.5 h-3.5" />}
            <span>{sortDir === 'desc' ? '倒序' : '正序'}</span>
          </Button>

          <Button
            variant={multiSelect ? 'secondary' : 'outline'}
            size="sm"
            className="h-8 px-2.5 text-xs"
            onClick={() => {
              setMultiSelect((m) => !m)
              setSelectedIds(new Set())
            }}
            data-testid="tag-library-multiselect-toggle"
          >
            {multiSelect ? '完成' : '多选'}
          </Button>

          <Button
            size="sm"
            className="h-8 px-3 text-xs gap-1"
            onClick={() => void handleCreateBlankTag()}
            data-testid="tag-library-create-btn"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>新建标签</span>
          </Button>
        </div>

        {/* Addable / Removable Filter Tags Bar */}
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'all', label: '全部' },
            { id: 'tag', label: '仅标签' },
            { id: 'preset', label: '仅预设' },
          ].map((fp) => (
            <button
              key={fp.id}
              type="button"
              onClick={() => setActiveFilter(fp.id)}
              className={`px-2.5 py-1 rounded-full border text-xs cursor-pointer transition ${
                activeFilter === fp.id
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'bg-background text-muted-foreground border-border hover:text-foreground'
              }`}
            >
              {fp.label}
            </button>
          ))}

          {pinnedTagIds.map((fid) => {
            const ft = tagById.get(fid)
            if (!ft) return null
            const active = activeFilter === fid
            return (
              <span
                key={fid}
                data-testid={`pinned-filter-${fid}`}
                className={`inline-flex items-center rounded-full border text-xs transition ${
                  active
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'bg-background text-foreground border-border'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setActiveFilter(fid)}
                  className="pl-2.5 pr-1 py-1 cursor-pointer"
                >
                  {ft.icon || '🏷️'} {ft.name}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPinnedFilters(pinnedTagIds.filter((id) => id !== fid))
                    if (activeFilter === fid) setActiveFilter('all')
                  }}
                  data-testid={`remove-pinned-filter-${fid}`}
                  className="pr-2 pl-0.5 py-1 opacity-75 hover:opacity-100 cursor-pointer"
                  title="移除此筛选标签"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )
          })}

          <button
            type="button"
            data-testid="add-filter-tag-btn"
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect()
              setFilterPickerAnchor({ x: rect.left, y: rect.bottom + 6 })
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-dashed border-border text-xs text-muted-foreground hover:border-primary hover:text-foreground cursor-pointer"
          >
            <Plus className="w-3 h-3" />
            <span>添加筛选标签</span>
          </button>
        </div>
      </div>

      {/* 2 Sub-tabs BELOW Search Bar + 4-way View Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-lg bg-secondary p-0.5 border border-border">
          <button
            type="button"
            onClick={() => setSubTab('search')}
            className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer transition ${
              subTab === 'search' ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground'
            }`}
          >
            检索
          </button>
          <button
            type="button"
            onClick={() => setSubTab('graph')}
            className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer transition ${
              subTab === 'graph' ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground'
            }`}
          >
            关系图
          </button>
        </div>

        {subTab === 'search' && (
          <div className="inline-flex rounded-lg bg-secondary p-0.5 border border-border">
            {(
              [
                ['badges', 'TagBadge'],
                ['cards', '平铺卡片'],
                ['list', '列表'],
                ['details', '详细信息'],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                data-testid={`library-view-${mode}`}
                onClick={() => setViewMode(mode)}
                className={`px-2.5 py-1 rounded-md text-xs cursor-pointer transition ${
                  viewMode === mode
                    ? 'bg-card text-foreground font-medium shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>

      {multiSelect && selectedIds.size > 0 && subTab === 'search' && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-primary/50 bg-primary/10 text-xs">
          <span>
            已选中 <strong>{selectedIds.size}</strong> 项
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {selectedTagList.length > 0 && (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs gap-1"
                  disabled={!selectedTagsHaveCandidate}
                  onClick={() => setMergeSourceTags(selectedTagList)}
                  data-testid="batch-merge-tags-btn"
                >
                  <GitMerge className="w-3.5 h-3.5" />
                  合并到其他标签
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs gap-1"
                  disabled={!selectedTagsHaveCandidate}
                  onClick={() => setDemoteSourceTags(selectedTagList)}
                  data-testid="batch-demote-tags-btn"
                >
                  <ArrowDownToDot className="w-3.5 h-3.5" />
                  降级为预设
                </Button>
              </>
            )}
            <Button
              variant="destructive"
              size="sm"
              className="h-7 text-xs gap-1"
              onClick={() => void handleBatchTrash()}
            >
              <Trash2 className="w-3.5 h-3.5" />
              批量移入回收站
            </Button>
          </div>
        </div>
      )}

      {/* Body */}
      {subTab === 'graph' ? (
        <EntityEmptyTabPlaceholder kind="graph" title="标签关系图（预留空位）" />
      ) : filteredItems.length === 0 ? (
        <div className="py-12 text-center text-xs text-muted-foreground border border-dashed border-border rounded-lg">
          没有匹配的标签或预设，点击右上角「新建标签」快速创建。
        </div>
      ) : viewMode === 'badges' ? (
        <div
          data-testid="library-mode-badges"
          className="p-4 rounded-lg border border-border bg-card flex flex-wrap gap-2 items-start min-h-[180px]"
        >
          {filteredItems.map((item) => {
            const { pTag, parentTag, parentPrimaryTypeTag } = resolveItemAppearance(item)
            const isSel = selectedIds.has(item.id)
            return (
              <button
                key={`${item.kind}:${item.id}`}
                type="button"
                data-testid={`library-badge-${item.id}`}
                onClick={(e) => handleOpenItem(item, e.ctrlKey || e.metaKey)}
                onMouseDown={handleItemMiddleDown}
                onAuxClick={(e) => handleItemAuxClick(e, item)}
                onContextMenu={(e) => handleItemContextMenu(e, item)}
                className={`rounded-full cursor-pointer transition ${isSel ? 'ring-2 ring-primary' : ''}`}
              >
                <EntityColorBadge
                  entity={item.raw}
                  primaryTypeTag={pTag}
                  parentTag={parentTag}
                  parentPrimaryTypeTag={parentPrimaryTypeTag}
                  isPreset={item.kind === 'preset'}
                  count={item.usageCount}
                />
              </button>
            )
          })}
        </div>
      ) : viewMode === 'cards' ? (
        /* Fixed-width cards WITH avatars */
        <div
          data-testid="library-mode-cards"
          className="flex flex-wrap gap-3 items-stretch"
        >
          {filteredItems.map((item) => {
            const { pTag, parentTag, appearance } = resolveItemAppearance(item)
            const isSel = selectedIds.has(item.id)
            return (
              <button
                key={`${item.kind}:${item.id}`}
                type="button"
                data-testid={`library-card-${item.id}`}
                onClick={(e) => handleOpenItem(item, e.ctrlKey || e.metaKey)}
                onMouseDown={handleItemMiddleDown}
                onAuxClick={(e) => handleItemAuxClick(e, item)}
                onContextMenu={(e) => handleItemContextMenu(e, item)}
                className={`w-full sm:w-[260px] text-left p-3 rounded-lg border bg-card hover:border-primary transition cursor-pointer flex items-start gap-3 ${
                  isSel ? 'ring-2 ring-primary border-primary' : 'border-border'
                }`}
              >
                <EntityAvatar
                  variant="card"
                  avatarAssetId={appearance.avatarAssetId}
                  crop={appearance.avatarCrop}
                  icon={appearance.icon}
                  shape={appearance.shape}
                  alt={item.name}
                />
                <div className="min-w-0 flex-1 flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-xs font-semibold text-foreground truncate">{item.name}</span>
                    <span className="text-[11px] px-1.5 py-0 rounded-full bg-secondary text-muted-foreground tabular-nums shrink-0">
                      {item.usageCount}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground line-clamp-2 leading-snug min-h-[2rem]">
                    {item.description || '暂无简介'}
                  </p>
                  <div className="flex flex-wrap items-center gap-1 pt-0.5 text-[10px] text-muted-foreground">
                    {item.kind === 'preset' && (
                      <span className="px-1.5 py-0 rounded border border-warning/50 bg-warning/15 text-foreground">
                        预设
                      </span>
                    )}
                    {parentTag && (
                      <span className="px-1.5 py-0 rounded bg-secondary">
                        母: {parentTag.name}
                      </span>
                    )}
                    {pTag && (
                      <span className="px-1.5 py-0 rounded border border-border">
                        ✦ {pTag.name}
                      </span>
                    )}
                  </div>
                </div>
              </button>
            )
          })}
        </div>
      ) : viewMode === 'list' ? (
        <div
          data-testid="library-mode-list"
          className="rounded-lg border border-border bg-card divide-y divide-border overflow-hidden"
        >
          {filteredItems.map((item) => {
            const { pTag, parentTag, parentPrimaryTypeTag } = resolveItemAppearance(item)
            const isSel = selectedIds.has(item.id)
            return (
              <button
                key={`${item.kind}:${item.id}`}
                type="button"
                data-testid={`library-list-${item.id}`}
                onClick={(e) => handleOpenItem(item, e.ctrlKey || e.metaKey)}
                onMouseDown={handleItemMiddleDown}
                onAuxClick={(e) => handleItemAuxClick(e, item)}
                onContextMenu={(e) => handleItemContextMenu(e, item)}
                className={`w-full px-3 py-2 flex items-center gap-2.5 text-left text-xs cursor-pointer transition ${
                  isSel ? 'bg-primary/10' : 'hover:bg-muted/40'
                }`}
              >
                <EntityColorBadge
                  entity={item.raw}
                  primaryTypeTag={pTag}
                  parentTag={parentTag}
                  parentPrimaryTypeTag={parentPrimaryTypeTag}
                  isPreset={item.kind === 'preset'}
                />
                <span className="font-mono text-[11px] text-muted-foreground hidden sm:inline truncate">
                  {item.id}
                </span>
                {parentTag && (
                  <span className="text-[11px] px-1.5 py-0 rounded bg-secondary text-muted-foreground shrink-0">
                    母: {parentTag.name}
                  </span>
                )}
                {pTag && (
                  <span className="text-[11px] px-1.5 py-0 rounded border border-border text-muted-foreground shrink-0">
                    ✦ {pTag.name}
                  </span>
                )}
                <span className="ml-auto flex items-center gap-3 text-[11px] text-muted-foreground tabular-nums shrink-0">
                  <span>{item.usageCount} 次</span>
                  <span className="hidden sm:inline font-mono">
                    {sortBy === 'updated_at'
                      ? formatShortDate(item.updatedAt)
                      : sortBy === 'created_at'
                        ? formatShortDate(item.createdAt)
                        : formatShortDate(item.lastUsedAt)}
                  </span>
                </span>
              </button>
            )
          })}
        </div>
      ) : (
        <div
          data-testid="library-mode-details"
          className="rounded-lg border border-border bg-card overflow-x-auto"
        >
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-muted-foreground bg-muted/40 border-b border-border whitespace-nowrap">
                <th className="py-2 px-3 font-medium">标签 / 预设</th>
                <th className="py-2 px-2 font-medium">UID</th>
                <th className="py-2 px-2 font-medium">类型</th>
                <th className="py-2 px-2 font-medium">上级</th>
                <th className="py-2 px-2 font-medium">别名</th>
                <th className="py-2 px-2 font-medium text-right">次数</th>
                <th className="py-2 px-2 font-medium">最后使用</th>
                <th className="py-2 px-2 font-medium">最后编辑</th>
                <th className="py-2 px-2 font-medium">创建时间</th>
                <th className="py-2 px-3 font-medium min-w-[160px]">简介</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {filteredItems.map((item) => {
                const { pTag, parentTag, parentPrimaryTypeTag } = resolveItemAppearance(item)
                const isSel = selectedIds.has(item.id)
                const parents = item.parentIds
                  .map((pid) => tagById.get(pid)?.name)
                  .filter(Boolean)
                  .join('、')
                return (
                  <tr
                    key={`${item.kind}:${item.id}`}
                    data-testid={`library-row-${item.id}`}
                    onClick={(e) => handleOpenItem(item, e.ctrlKey || e.metaKey)}
                    onMouseDown={handleItemMiddleDown}
                    onAuxClick={(e) => handleItemAuxClick(e, item)}
                    onContextMenu={(e) => handleItemContextMenu(e, item)}
                    className={`cursor-pointer transition ${
                      isSel ? 'bg-primary/10' : 'hover:bg-muted/40'
                    }`}
                  >
                    <td className="py-2 px-3 whitespace-nowrap">
                      <EntityColorBadge
                        entity={item.raw}
                        primaryTypeTag={pTag}
                        parentTag={parentTag}
                        parentPrimaryTypeTag={parentPrimaryTypeTag}
                        isPreset={item.kind === 'preset'}
                      />
                    </td>
                    <td className="py-2 px-2 font-mono text-muted-foreground whitespace-nowrap">
                      {item.id}
                    </td>
                    <td className="py-2 px-2 whitespace-nowrap">
                      {pTag ? `✦ ${pTag.name}` : <span className="text-muted-foreground">-</span>}
                    </td>
                    <td className="py-2 px-2 whitespace-nowrap">
                      {parents || <span className="text-muted-foreground">-</span>}
                    </td>
                    <td className="py-2 px-2 text-muted-foreground max-w-[140px] truncate">
                      {item.aliases.join(', ') || '-'}
                    </td>
                    <td className="py-2 px-2 text-right tabular-nums">{item.usageCount}</td>
                    <td className="py-2 px-2 font-mono text-muted-foreground whitespace-nowrap">
                      {formatShortDate(item.lastUsedAt)}
                    </td>
                    <td className="py-2 px-2 font-mono text-muted-foreground whitespace-nowrap">
                      {formatShortDate(item.updatedAt)}
                    </td>
                    <td className="py-2 px-2 font-mono text-muted-foreground whitespace-nowrap">
                      {formatShortDate(item.createdAt)}
                    </td>
                    <td className="py-2 px-3 text-muted-foreground max-w-[220px] truncate">
                      {item.description || '-'}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {filterPickerAnchor && (
        <TagAutocompleteModal
          existingTags={tags}
          currentTagIds={[]}
          excludeTagIds={pinnedTagIds}
          anchorPosition={filterPickerAnchor}
          allowCreate={false}
          title="添加筛选标签"
          placeholder="搜索标签..."
          onSelectTag={(t) => {
            setPinnedFilters([...pinnedTagIds, t.id])
            setActiveFilter(t.id)
          }}
          onClose={() => setFilterPickerAnchor(null)}
        />
      )}

      <MergeTagModal
        isOpen={mergeSourceTags.length > 0}
        sourceTags={mergeSourceTags}
        tags={tags}
        onClose={() => setMergeSourceTags([])}
        onConfirm={async (targetTagId) => {
          const sources = mergeSourceTags
          setMergeSourceTags([])
          for (const src of sources) {
            await tagRepo.mergeTags(src.id, targetTagId)
          }
          setSelectedIds(new Set())
          await reload()
          useAppStore.getState().bumpTagDataVersion()
          await onTagsChanged?.()
        }}
      />

      <DemoteTagModal
        isOpen={demoteSourceTags.length > 0}
        sourceTags={demoteSourceTags}
        tags={tags}
        onClose={() => setDemoteSourceTags([])}
        onConfirm={async (parentTagId, presetName) => {
          const sources = demoteSourceTags
          setDemoteSourceTags([])
          for (const src of sources) {
            await tagRepo.demoteTagToPreset(src.id, parentTagId, {
              preset_name: sources.length === 1 ? presetName : src.name,
            })
          }
          setSelectedIds(new Set())
          await reload()
          useAppStore.getState().bumpTagDataVersion()
          await onTagsChanged?.()
        }}
      />
    </div>
  )
}
