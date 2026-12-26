import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Table2 } from 'lucide-react'
import type { AppRepositories } from '../../db/database-service'
import { DEFAULT_STORAGE_ROOT_ID } from '../../types/domain'
import type { EffectiveTagProperty } from '../../services/tag-schema-cache'
import {
  DATABASE_ZOOM_MAX,
  DATABASE_ZOOM_MIN,
  useAppStore,
  type DatabaseEntityScope,
  type DatabaseSortField,
  type DatabaseViewMode,
} from '../../store/useAppStore'
import type {
  Asset,
  AssetKind,
  Document,
  EntityTagValue,
  Folder,
  Property,
  StorageRoot,
  Tag,
  TagPreset,
} from '../../types/domain'
import { BROWSER_IMAGE_EXTS } from '../../services/asset-media-url'
import { clearActiveCrossEditorDrag } from '../../editor/editor-registry'
import { AssetInspector } from './AssetInspector'
import {
  buildDatabaseTableRows,
  computeNextSelection,
  filterAndSortDocuments,
  getAssetDimensions,
  LIST_THRESHOLD_PX,
  NATURAL_COLLATOR,
  sortAssetsLocally,
  type LiveDimensionsMap,
} from './database-utils'
import { DatabaseCanvas } from './DatabaseCanvas'
import { DatabaseDialogs } from './DatabaseDialogs'
import { DatabaseTableView } from './DatabaseTableView'
import {
  DatabaseParentNavBar,
  DatabaseToolbar,
  type ParentNavInfo,
} from './DatabaseToolbar'
import { DocumentInspector } from './DocumentInspector'
import { useDatabaseActions } from './useDatabaseActions'

export interface DatabaseTabViewPatch {
  databaseViewMode?: DatabaseViewMode
  databaseEntityScope?: DatabaseEntityScope
  databaseSortBy?: DatabaseSortField
  databaseSortOrder?: 'asc' | 'desc'
  databaseZoomSize?: number
  databaseIncludeSubfolders?: boolean
}

export interface DatabaseViewProps {
  repos: AppRepositories | null
  externalTagVersion?: number
  paneTabState?: {
    folderId: string | null
    rootId: string | null
    showMissingOnly: boolean
    viewMode?: DatabaseViewMode
    entityScope?: DatabaseEntityScope
    sortBy?: DatabaseSortField
    sortOrder?: 'asc' | 'desc'
    zoomSize?: number
    includeSubfolders?: boolean
  }
  onSelectFolder?: (folderId: string | null, rootId?: string | null) => void
  onSetShowMissingOnly?: (showMissingOnly: boolean) => void
  onUpdateTabViewState?: (patch: DatabaseTabViewPatch) => void
  onFoldersChanged?: () => void | Promise<void>
  onDocumentsChanged?: () => void | Promise<void>
  onEntityTagsChanged?: () => void
  onNavigateToDocument?: (documentId: string) => void
  pickerMode?: boolean
  initialSelectedAssetId?: string | null
  onSelectedAssetChange?: (asset: Asset | null) => void
  onPickAsset?: (asset: Asset) => void
}

export const DatabaseView: React.FC<DatabaseViewProps> = ({
  repos,
  externalTagVersion = 0,
  paneTabState,
  onSelectFolder,
  onSetShowMissingOnly,
  onUpdateTabViewState,
  onFoldersChanged,
  onDocumentsChanged,
  onEntityTagsChanged,
  onNavigateToDocument,
  pickerMode = false,
  initialSelectedAssetId = null,
  onSelectedAssetChange,
  onPickAsset,
}) => {
  const {
    folders,
    selectedDatabaseFolderId: storeDatabaseFolderId,
    selectedDatabaseRootId: storeDatabaseRootId,
    databaseShowMissingOnly: storeDatabaseShowMissingOnly,
    databaseIncludeSubfolders: storeDatabaseIncludeSubfolders,
    databaseEntityScope: storeDatabaseEntityScope,
    databaseViewMode: storeDatabaseViewMode,
    databaseTableVisibleColumns,
    databaseZoomSize: storeDatabaseZoomSize,
    databaseSortBy: storeDatabaseSortBy,
    databaseSortOrder: storeDatabaseSortOrder,
    databaseInspectorOpen,
    databaseInspectorWidth,
    databaseCardDisplayOptions,
    copiedAssetTags,
    editorImageUploadFolderId,
    focusedDatabaseAssetId,
    tagDataVersion,
    selectDatabaseFolder: storeSelectDatabaseFolder,
    setDatabaseShowMissingOnly: storeSetDatabaseShowMissingOnly,
    setDatabaseIncludeSubfolders: storeSetDatabaseIncludeSubfolders,
    setDatabaseEntityScope: storeSetDatabaseEntityScope,
    setDatabaseViewMode: storeSetDatabaseViewMode,
    toggleDatabaseTableColumn,
    setDatabaseZoomSize: storeSetDatabaseZoomSize,
    setDatabaseSort: storeSetDatabaseSort,
    toggleDatabaseInspector,
    setDatabaseInspectorOpen,
    setDatabaseInspectorWidth,
    toggleDatabaseCardDisplayOption,
    setCopiedAssetTags,
    setEditorImageUploadFolderId,
    setFocusedDatabaseAssetId,
  } = useAppStore()

  const selectedDatabaseFolderId = paneTabState ? paneTabState.folderId : storeDatabaseFolderId
  const selectedDatabaseRootId = paneTabState ? paneTabState.rootId : storeDatabaseRootId
  const databaseShowMissingOnly = paneTabState
    ? paneTabState.showMissingOnly
    : storeDatabaseShowMissingOnly
  const databaseViewMode = paneTabState?.viewMode ?? storeDatabaseViewMode
  const databaseEntityScope: DatabaseEntityScope = pickerMode
    ? 'assets'
    : paneTabState?.entityScope ?? storeDatabaseEntityScope
  const databaseSortBy = paneTabState?.sortBy ?? storeDatabaseSortBy
  const databaseSortOrder = paneTabState?.sortOrder ?? storeDatabaseSortOrder
  const databaseZoomSize = paneTabState?.zoomSize ?? storeDatabaseZoomSize
  const databaseIncludeSubfolders =
    paneTabState?.includeSubfolders ?? storeDatabaseIncludeSubfolders
  const selectDatabaseFolder = onSelectFolder ?? storeSelectDatabaseFolder
  const setDatabaseShowMissingOnly = onSetShowMissingOnly ?? storeSetDatabaseShowMissingOnly
  const setDatabaseViewMode = useCallback(
    (mode: DatabaseViewMode) => {
      if (onUpdateTabViewState) onUpdateTabViewState({ databaseViewMode: mode })
      else storeSetDatabaseViewMode(mode)
    },
    [onUpdateTabViewState, storeSetDatabaseViewMode]
  )
  const setDatabaseEntityScope = useCallback(
    (scope: DatabaseEntityScope) => {
      if (onUpdateTabViewState) onUpdateTabViewState({ databaseEntityScope: scope })
      else storeSetDatabaseEntityScope(scope)
    },
    [onUpdateTabViewState, storeSetDatabaseEntityScope]
  )
  const setDatabaseIncludeSubfolders = useCallback(
    (includeSubfolders: boolean) => {
      if (onUpdateTabViewState)
        onUpdateTabViewState({ databaseIncludeSubfolders: includeSubfolders })
      else storeSetDatabaseIncludeSubfolders(includeSubfolders)
    },
    [onUpdateTabViewState, storeSetDatabaseIncludeSubfolders]
  )
  const setDatabaseZoomSize = useCallback(
    (size: number) => {
      if (onUpdateTabViewState) onUpdateTabViewState({ databaseZoomSize: size })
      else storeSetDatabaseZoomSize(size)
    },
    [onUpdateTabViewState, storeSetDatabaseZoomSize]
  )
  const setDatabaseSort = useCallback(
    (sortBy: DatabaseSortField, sortOrder?: 'asc' | 'desc') => {
      if (onUpdateTabViewState) {
        onUpdateTabViewState({
          databaseSortBy: sortBy,
          databaseSortOrder: sortOrder ?? databaseSortOrder,
        })
      } else {
        storeSetDatabaseSort(sortBy, sortOrder)
      }
    },
    [onUpdateTabViewState, databaseSortOrder, storeSetDatabaseSort]
  )

  const [roots, setRoots] = useState<StorageRoot[]>([])
  const [assets, setAssets] = useState<Asset[]>([])
  const [dbDocuments, setDbDocuments] = useState<Document[]>([])
  const [docEffectiveTagIdsMap, setDocEffectiveTagIdsMap] = useState<Record<string, Set<string>>>({})
  const [missingCount, setMissingCount] = useState(0)
  const [tagCacheEpoch, setTagCacheEpoch] = useState(0)
  const [selectedDocFolderId, setSelectedDocFolderId] = useState<string | null>(null)

  // Search & Filter states
  const [searchText, setSearchText] = useState('')
  const [showFilterBar, setShowFilterBar] = useState(false)
  const [filterTagIds, setFilterTagIds] = useState<string[]>([])
  const [filterTagMode, setFilterTagMode] = useState<'and' | 'or' | 'exclude'>('and')
  const [filterUntaggedOnly, setFilterUntaggedOnly] = useState(false)
  const [tagFilterAnchor, setTagFilterAnchor] = useState<{ x: number; y: number } | null>(null)
  const [filterMinRating, setFilterMinRating] = useState<number | 'unrated' | null>(null)
  const [filterKinds, setFilterKinds] = useState<AssetKind[]>([])

  // Tags & dimensions caches
  const [allTags, setAllTags] = useState<Tag[]>([])
  const [allProperties, setAllProperties] = useState<Property[]>([])
  const [presets, setPresets] = useState<TagPreset[]>([])
  const [tagPropertiesMap, setTagPropertiesMap] = useState<Record<string, EffectiveTagProperty[]>>({})
  const [assetTagsMap, setAssetTagsMap] = useState<Record<string, Tag[]>>({})
  const [docTagsMap, setDocTagsMap] = useState<Record<string, Tag[]>>({})
  const [entityValuesMap, setEntityValuesMap] = useState<Record<string, EntityTagValue[]>>({})
  const [visibleTableRowKeys, setVisibleTableRowKeys] = useState<string[]>([])
  const [visibleAssetIds, setVisibleAssetIds] = useState<string[]>([])
  const [liveDimensionsMap, setLiveDimensionsMap] = useState<LiveDimensionsMap>({})

  // Selection states
  const [selectedAssetIds, setSelectedAssetIds] = useState<string[]>(() =>
    initialSelectedAssetId ? [initialSelectedAssetId] : []
  )
  const [selectedDocumentIds, setSelectedDocumentIds] = useState<string[]>([])
  const [selectedFolderIds, setSelectedFolderIds] = useState<string[]>([])
  const [lastSelectedAssetId, setLastSelectedAssetId] = useState<string | null>(null)
  const [lastSelectedFolderId, setLastSelectedFolderId] = useState<string | null>(null)

  // Modal states owned here (mount + lightbox)
  const [mountDialogOpen, setMountDialogOpen] = useState(false)
  const [lightboxAsset, setLightboxAsset] = useState<Asset | null>(null)

  const loadedTagAssetIdsRef = useRef<Set<string>>(new Set())
  const lastVisualModeRef = useRef<'masonry' | 'grid'>(
    databaseViewMode === 'list' || databaseViewMode === 'table' ? 'masonry' : databaseViewMode
  )
  useEffect(() => {
    if (databaseViewMode === 'masonry' || databaseViewMode === 'grid') {
      lastVisualModeRef.current = databaseViewMode
    }
  }, [databaseViewMode])

  const loadTagSchema = useCallback(async () => {
    if (!repos) return
    const [tagsList, presetsList, propsList] = await Promise.all([
      repos.tagRepo.listTags(),
      repos.tagRepo.listAllPresets(),
      repos.tagRepo.listAllProperties(),
    ])
    setAllTags(tagsList)
    setPresets(presetsList)
    setAllProperties(propsList)
    const propMap: Record<string, EffectiveTagProperty[]> = {}
    for (const t of tagsList) {
      propMap[t.id] = repos.tagSchemaCache.getEffectiveProperties(t.id)
    }
    setTagPropertiesMap(propMap)
  }, [repos])

  useEffect(() => {
    void loadTagSchema()
  }, [loadTagSchema, tagDataVersion])

  const refreshRoots = useCallback(async () => {
    if (!repos) return
    const [nextRoots, nextMissing] = await Promise.all([
      repos.storageRootRepo.listStorageRoots(false),
      repos.assetRepo.countMissingAssets(),
    ])
    setRoots(nextRoots)
    setMissingCount(nextMissing)
  }, [repos])

  const refreshData = useCallback(async () => {
    if (!repos) return

    let folderIdsFilter: string[] | undefined = undefined
    if (!databaseShowMissingOnly && selectedDatabaseFolderId) {
      if (databaseIncludeSubfolders) {
        const descIds = await repos.folderRepo.getDescendantFolderIds(selectedDatabaseFolderId)
        folderIdsFilter = [selectedDatabaseFolderId, ...descIds]
      } else {
        folderIdsFilter = [selectedDatabaseFolderId]
      }
    }

    const filterArgs = {
      rootId:
        !databaseShowMissingOnly && !selectedDatabaseFolderId
          ? selectedDatabaseRootId || undefined
          : undefined,
      folderIds: folderIdsFilter,
      includeMissing: databaseShowMissingOnly,
      missingOnly: databaseShowMissingOnly,
      search: searchText || undefined,
      tagIds: !filterUntaggedOnly && filterTagIds.length > 0 ? filterTagIds : undefined,
      tagMatchMode: filterTagMode,
      untaggedOnly: filterUntaggedOnly,
      assetKinds: pickerMode
        ? (['image'] as AssetKind[])
        : filterKinds.length > 0
        ? filterKinds
        : undefined,
      unratedOnly: filterMinRating === 'unrated',
      minRating: typeof filterMinRating === 'number' ? filterMinRating : undefined,
      sortBy: databaseSortBy,
      sortOrder: databaseSortOrder,
    }

    if (databaseEntityScope === 'documents') {
      setAssets([])
    } else {
      const nextAssets = await repos.assetRepo.listAssets(filterArgs)
      setAssets(nextAssets)
    }

    if (databaseEntityScope !== 'assets') {
      const allDocs = await repos.docRepo.listDocuments()
      setDbDocuments(allDocs)
      const virtualDocFolders = folders.filter((f) => !f.root_id)
      const docFolderMap = new Map(virtualDocFolders.map((f) => [f.id, f]))
      const entities: Array<{ entityType: 'document' | 'folder'; entityId: string }> = [
        ...allDocs.map((d) => ({ entityType: 'document' as const, entityId: d.id })),
        ...virtualDocFolders.map((f) => ({ entityType: 'folder' as const, entityId: f.id })),
      ]
      if (entities.length > 0) {
        const batch = await repos.tagRepo.getBatchEntityTagsAndValues(entities)
        const effMap: Record<string, Set<string>> = {}
        for (const doc of allDocs) {
          const set = new Set<string>()
          for (const b of batch.tagsByKey[`document:${doc.id}`] || []) {
            set.add(b.tag_id)
          }
          let curFolderId = doc.folder_id ?? null
          const visited = new Set<string>()
          while (curFolderId && !visited.has(curFolderId)) {
            visited.add(curFolderId)
            for (const b of batch.tagsByKey[`folder:${curFolderId}`] || []) {
              set.add(b.tag_id)
            }
            curFolderId = docFolderMap.get(curFolderId)?.parent_id ?? null
          }
          effMap[doc.id] = set
        }
        setDocEffectiveTagIdsMap(effMap)
      } else {
        setDocEffectiveTagIdsMap({})
      }
    } else {
      setDbDocuments([])
      setDocEffectiveTagIdsMap({})
    }

    loadedTagAssetIdsRef.current.clear()
    setAssetTagsMap({})
    setDocTagsMap({})
    setEntityValuesMap({})
    setTagCacheEpoch((v) => v + 1)
  }, [
    repos,
    databaseEntityScope,
    folders,
    selectedDatabaseFolderId,
    selectedDatabaseRootId,
    databaseShowMissingOnly,
    databaseIncludeSubfolders,
    searchText,
    filterTagIds,
    filterTagMode,
    filterUntaggedOnly,
    filterKinds,
    filterMinRating,
    pickerMode,
  ])

  useEffect(() => {
    void refreshRoots()
  }, [refreshRoots])

  useEffect(() => {
    void refreshData()
  }, [refreshData])

  useEffect(() => {
    if (externalTagVersion <= 0) return
    void loadTagSchema().then(() => refreshData())
  }, [externalTagVersion, loadTagSchema, refreshData])

  const syncedFolders = useMemo(() => folders.filter((f) => Boolean(f.root_id)), [folders])
  const docFolders = useMemo(() => folders.filter((f) => !f.root_id), [folders])

  const folderById = useMemo(
    () => new Map<string, Folder>(syncedFolders.map((f) => [f.id, f])),
    [syncedFolders]
  )
  const docFolderById = useMemo(
    () => new Map<string, Folder>(docFolders.map((f) => [f.id, f])),
    [docFolders]
  )

  const activeFolder = selectedDatabaseFolderId ? folderById.get(selectedDatabaseFolderId) ?? null : null
  const activeDocFolder = selectedDocFolderId ? docFolderById.get(selectedDocFolderId) ?? null : null

  // Instant 0ms local sort across all matching assets held in memory
  const displayAssets = useMemo(
    () => sortAssetsLocally(assets, databaseSortBy, databaseSortOrder, liveDimensionsMap),
    [assets, databaseSortBy, databaseSortOrder, liveDimensionsMap]
  )

  const filteredDocuments = useMemo(
    () =>
      filterAndSortDocuments({
        documents: dbDocuments,
        scope: databaseEntityScope,
        selectedDocFolderId,
        includeSubfolders: databaseIncludeSubfolders,
        docFolders,
        searchText,
        allTags,
        docEffectiveTagIdsMap,
        filterUntaggedOnly,
        filterTagIds,
        filterTagMode,
        sortBy: databaseSortBy,
        sortOrder: databaseSortOrder,
      }),
    [
      databaseEntityScope,
      dbDocuments,
      selectedDocFolderId,
      databaseIncludeSubfolders,
      docFolders,
      searchText,
      allTags,
      docEffectiveTagIdsMap,
      filterUntaggedOnly,
      filterTagIds,
      filterTagMode,
      databaseSortBy,
      databaseSortOrder,
    ]
  )

  const visibleChildDocFolders = useMemo(() => {
    if (databaseEntityScope !== 'documents') return []
    let candidates = docFolders.filter((f) =>
      selectedDocFolderId ? f.parent_id === selectedDocFolderId : !f.parent_id
    )
    if (searchText.trim()) {
      const q = searchText.trim().toLowerCase()
      candidates = candidates.filter((f) => f.name.toLowerCase().includes(q))
    }
    return [...candidates].sort((a, b) => NATURAL_COLLATOR.compare(a.name, b.name))
  }, [databaseEntityScope, docFolders, selectedDocFolderId, searchText])

  const visibleChildFolders = useMemo(() => {
    if (
      databaseShowMissingOnly ||
      (!selectedDatabaseFolderId && selectedDatabaseRootId === DEFAULT_STORAGE_ROOT_ID)
    ) {
      return []
    }
    let candidates = syncedFolders.filter((f) => {
      if (selectedDatabaseFolderId) return f.parent_id === selectedDatabaseFolderId
      if (selectedDatabaseRootId) return f.root_id === selectedDatabaseRootId && !f.parent_id
      return !f.parent_id
    })
    if (searchText.trim()) {
      const q = searchText.trim().toLowerCase()
      candidates = candidates.filter((f) => f.name.toLowerCase().includes(q))
    }
    return [...candidates].sort((a, b) => NATURAL_COLLATOR.compare(a.name, b.name))
  }, [syncedFolders, selectedDatabaseFolderId, selectedDatabaseRootId, databaseShowMissingOnly, searchText])

  useEffect(() => {
    setSelectedFolderIds([])
    setLastSelectedFolderId(null)
  }, [
    selectedDatabaseFolderId,
    selectedDatabaseRootId,
    databaseShowMissingOnly,
    databaseEntityScope,
    selectedDocFolderId,
  ])

  const selectedIdSet = useMemo(() => new Set(selectedAssetIds), [selectedAssetIds])
  const selectedDocIdSet = useMemo(() => new Set(selectedDocumentIds), [selectedDocumentIds])
  const selectedFolderIdSet = useMemo(() => new Set(selectedFolderIds), [selectedFolderIds])

  const selectedAssets = useMemo(() => {
    if (selectedAssetIds.length === 0) return []
    const byId = new Map(displayAssets.map((a) => [a.id, a]))
    return selectedAssetIds.map((id) => byId.get(id)).filter((a): a is Asset => Boolean(a))
  }, [displayAssets, selectedAssetIds])

  useEffect(() => {
    if (!pickerMode) return
    onSelectedAssetChange?.(selectedAssets[0] ?? null)
  }, [pickerMode, selectedAssets, onSelectedAssetChange])

  const selectedDocuments = useMemo(() => {
    if (selectedDocumentIds.length === 0) return []
    const byId = new Map(filteredDocuments.map((d) => [d.id, d]))
    return selectedDocumentIds.map((id) => byId.get(id)).filter((d): d is Document => Boolean(d))
  }, [filteredDocuments, selectedDocumentIds])

  const selectedFolders = useMemo(() => {
    if (selectedFolderIds.length === 0) return []
    const source = databaseEntityScope === 'documents' ? visibleChildDocFolders : visibleChildFolders
    const byId = new Map(source.map((f) => [f.id, f]))
    return selectedFolderIds.map((id) => byId.get(id)).filter((f): f is Folder => Boolean(f))
  }, [databaseEntityScope, visibleChildDocFolders, visibleChildFolders, selectedFolderIds])

  const tableRows = useMemo(
    () =>
      buildDatabaseTableRows({
        scope: databaseEntityScope,
        displayAssets,
        filteredDocuments,
        liveDimensionsMap,
        folderById,
        docFolderById,
        sortBy: databaseSortBy,
        sortOrder: databaseSortOrder,
      }),
    [
      databaseEntityScope,
      displayAssets,
      filteredDocuments,
      liveDimensionsMap,
      folderById,
      docFolderById,
      databaseSortBy,
      databaseSortOrder,
    ]
  )

  const tableEntityTagsMap = useMemo(() => {
    const merged: Record<string, Tag[]> = {}
    for (const [id, tags] of Object.entries(assetTagsMap)) merged[`asset:${id}`] = tags
    for (const [id, tags] of Object.entries(docTagsMap)) merged[`document:${id}`] = tags
    return merged
  }, [assetTagsMap, docTagsMap])

  const selectedTableRowKeys = useMemo(() => {
    const set = new Set<string>()
    for (const id of selectedAssetIds) set.add(`asset:${id}`)
    for (const id of selectedDocumentIds) set.add(`document:${id}`)
    return set
  }, [selectedAssetIds, selectedDocumentIds])

  // Lazy visible-range tag & property fetching
  useEffect(() => {
    if (!repos) return
    const needTags =
      databaseCardDisplayOptions.showTags ||
      databaseViewMode === 'list' ||
      databaseViewMode === 'table'
    if (!needTags) return

    const sourceKeys =
      databaseViewMode === 'table'
        ? visibleTableRowKeys
        : visibleAssetIds.map((id) => `asset:${id}`)

    const candidateKeys: Array<{ entityType: 'asset' | 'document'; entityId: string; key: string }> = []
    for (const rowKey of sourceKeys) {
      if (loadedTagAssetIdsRef.current.has(rowKey)) continue
      const colonIdx = rowKey.indexOf(':')
      if (colonIdx === -1) continue
      const entityType = rowKey.slice(0, colonIdx) as 'asset' | 'document'
      const entityId = rowKey.slice(colonIdx + 1)
      if ((entityType === 'asset' || entityType === 'document') && entityId) {
        candidateKeys.push({ entityType, entityId, key: rowKey })
      }
    }
    if (candidateKeys.length === 0) return

    for (const c of candidateKeys) loadedTagAssetIdsRef.current.add(c.key)

    let cancelled = false
    void (async () => {
      try {
        const [batch, currentTags] = await Promise.all([
          repos.tagRepo.getBatchEntityTagsAndValues(
            candidateKeys.map((c) => ({ entityType: c.entityType, entityId: c.entityId }))
          ),
          allTags.length > 0 ? Promise.resolve(allTags) : repos.tagRepo.listTags(),
        ])
        if (cancelled) return
        const tagById = new Map<string, Tag>(currentTags.map((t) => [t.id, t]))
        const resolveTags = (key: string) =>
          (batch.tagsByKey[key] || [])
            .map((b) => tagById.get(b.tag_id))
            .filter((t): t is Tag => Boolean(t))

        setAssetTagsMap((prev) => {
          const next = { ...prev }
          for (const c of candidateKeys) {
            if (c.entityType === 'asset') next[c.entityId] = resolveTags(c.key)
          }
          return next
        })
        setDocTagsMap((prev) => {
          const next = { ...prev }
          for (const c of candidateKeys) {
            if (c.entityType === 'document') next[c.entityId] = resolveTags(c.key)
          }
          return next
        })
        setEntityValuesMap((prev) => {
          const next = { ...prev }
          for (const c of candidateKeys) next[c.key] = batch.valuesByKey[c.key] || []
          return next
        })
      } catch {
        for (const c of candidateKeys) loadedTagAssetIdsRef.current.delete(c.key)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [
    repos,
    visibleAssetIds,
    visibleTableRowKeys,
    databaseCardDisplayOptions.showTags,
    databaseViewMode,
    allTags,
    tagCacheEpoch,
  ])

  const actions = useDatabaseActions({
    repos,
    assets,
    setAssets,
    displayAssets,
    filteredDocuments,
    selectedDocFolderId,
    databaseEntityScope,
    selectedAssetIds,
    setSelectedAssetIds,
    selectedIdSet,
    setLastSelectedAssetId,
    selectedDocumentIds,
    setSelectedDocumentIds,
    selectedDocIdSet,
    selectedFolderIds,
    setSelectedFolderIds,
    selectedFolderIdSet,
    setLastSelectedFolderId,
    selectedAssets,
    selectedDocuments,
    selectedFolders,
    copiedAssetTags,
    setCopiedAssetTags,
    setDatabaseInspectorOpen,
    selectDatabaseFolder,
    setSelectedDocFolderId,
    refreshRoots,
    refreshData,
    onFoldersChanged,
    onDocumentsChanged,
    onNavigateToDocument,
    lightboxAsset,
    disableShortcuts: pickerMode,
  })

  useEffect(() => {
    if (!repos) return
    return repos.subscribeEvents((ev) => {
      if (ev.type === 'fs_synced') {
        const s = ev.summary
        actions.setStatusMessage(
          !s.online
            ? '根目录离线，已保留索引记录'
            : `已同步：${s.scannedFiles} 文件（新增 ${s.addedAssets}，移动 ${s.movedAssets}，丢失 ${s.missingAssets}）`
        )
        void refreshRoots()
        void refreshData()
      } else if (ev.type === 'roots_changed' || ev.type === 'db_mutated') {
        void loadTagSchema()
        void refreshRoots()
        void refreshData()
      }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repos, loadTagSchema, refreshRoots, refreshData])

  const handleImageLoaded = (asset: Asset, img: HTMLImageElement) => {
    const w = img.naturalWidth
    const h = img.naturalHeight
    if (!w || !h) return
    const existingDims = getAssetDimensions(asset, liveDimensionsMap)
    if (existingDims && existingDims.width === w && existingDims.height === h) return

    setLiveDimensionsMap((prev) => ({ ...prev, [asset.id]: { width: w, height: h } }))
    if (repos) {
      let meta: Record<string, any> = {}
      try {
        meta = JSON.parse(asset.meta_json || '{}') || {}
      } catch {
        meta = {}
      }
      if (meta.width !== w || meta.height !== h) {
        const nextMetaJson = JSON.stringify({ ...meta, width: w, height: h })
        void repos.assetRepo.updateAsset(asset.id, { meta_json: nextMetaJson })
        setAssets((prev) =>
          prev.map((a) => (a.id === asset.id ? { ...a, meta_json: nextMetaJson } : a))
        )
      }
    }
  }

  const handleFolderClick = (e: React.MouseEvent, folder: Folder, list: Folder[]) => {
    e.stopPropagation()
    setSelectedAssetIds([])
    setSelectedDocumentIds([])
    const { nextIds, nextAnchorId } = computeNextSelection(
      selectedFolderIds,
      list.map((f) => f.id),
      folder.id,
      lastSelectedFolderId,
      { shiftKey: e.shiftKey, ctrlOrMetaKey: e.ctrlKey || e.metaKey }
    )
    setSelectedFolderIds(nextIds)
    setLastSelectedFolderId(nextAnchorId)
  }

  const handleAssetClick = (e: React.MouseEvent, asset: Asset) => {
    e.stopPropagation()
    setSelectedFolderIds([])
    if (pickerMode) {
      setSelectedDocumentIds([])
      setSelectedAssetIds([asset.id])
      setLastSelectedAssetId(asset.id)
      return
    }
    const { nextIds, nextAnchorId } = computeNextSelection(
      selectedAssetIds,
      displayAssets.map((a) => a.id),
      asset.id,
      lastSelectedAssetId,
      { shiftKey: e.shiftKey, ctrlOrMetaKey: e.ctrlKey || e.metaKey }
    )
    if (!e.shiftKey && !(e.ctrlKey || e.metaKey)) {
      setSelectedDocumentIds([])
    }
    setSelectedAssetIds(nextIds)
    setLastSelectedAssetId(nextAnchorId)
  }

  const handleDocumentClick = (e: React.MouseEvent, doc: Document, allowMulti: boolean) => {
    e.stopPropagation()
    setSelectedAssetIds([])
    if (allowMulti && (e.ctrlKey || e.metaKey)) {
      setSelectedDocumentIds((prev) =>
        prev.includes(doc.id) ? prev.filter((id) => id !== doc.id) : [...prev, doc.id]
      )
    } else {
      if (!allowMulti) setSelectedFolderIds([])
      setSelectedDocumentIds([doc.id])
    }
  }

  const handleAssetDragStart = (e: React.DragEvent, asset: Asset) => {
    clearActiveCrossEditorDrag()
    const dragIds = selectedIdSet.has(asset.id) ? selectedAssetIds : [asset.id]
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'copyMove'
      try {
        e.dataTransfer.setData(
          'application/x-tagged-note-tree',
          JSON.stringify({ type: 'asset', assetIds: dragIds, rootId: asset.root_id })
        )
        e.dataTransfer.setData('text/plain', dragIds.join(','))
      } catch {
        // Ignore drag dataTransfer errors in headless environments
      }
    }
  }

  const handleZoomChange = (nextSize: number) => {
    const clamped = Math.min(DATABASE_ZOOM_MAX, Math.max(DATABASE_ZOOM_MIN, Math.round(nextSize)))
    let nextMode: DatabaseViewMode | undefined
    if (databaseViewMode !== 'table') {
      if (clamped < LIST_THRESHOLD_PX && databaseViewMode !== 'list') {
        nextMode = 'list'
      } else if (clamped >= LIST_THRESHOLD_PX && databaseViewMode === 'list') {
        nextMode = lastVisualModeRef.current
      }
    }
    if (onUpdateTabViewState) {
      onUpdateTabViewState({
        databaseZoomSize: clamped,
        ...(nextMode !== undefined ? { databaseViewMode: nextMode } : {}),
      })
      return
    }
    setDatabaseZoomSize(clamped)
    if (nextMode !== undefined) {
      setDatabaseViewMode(nextMode)
    }
  }

  const handleFocusAssetFound = useCallback(
    (assetId: string) => {
      setSelectedAssetIds([assetId])
      setLastSelectedAssetId(assetId)
      setDatabaseInspectorOpen(true)
      setFocusedDatabaseAssetId(null)
    },
    [setDatabaseInspectorOpen, setFocusedDatabaseAssetId]
  )

  const handleClearSelection = useCallback(() => {
    setSelectedAssetIds([])
    setSelectedDocumentIds([])
    setSelectedFolderIds([])
  }, [])

  if (!repos) {
    return <div className="p-8 text-sm text-muted-foreground">正在连接本地 Node SQLite 服务...</div>
  }

  const activeFilterCount =
    (filterUntaggedOnly ? 1 : filterTagIds.length) +
    filterKinds.length +
    (filterMinRating !== null ? 1 : 0)

  const scopeTitle =
    databaseEntityScope === 'documents'
      ? activeDocFolder
        ? activeDocFolder.name
        : '全部文档'
      : databaseEntityScope === 'all'
      ? '素材与文档'
      : databaseShowMissingOnly
      ? '文件丢失'
      : activeFolder
      ? activeFolder.name
      : selectedDatabaseRootId === DEFAULT_STORAGE_ROOT_ID
      ? '文档附件'
      : '全部素材'

  const scopeDisplayCount =
    databaseEntityScope === 'documents'
      ? filteredDocuments.length
      : databaseEntityScope === 'all'
      ? assets.length + filteredDocuments.length
      : assets.length

  const showDocumentInspector =
    databaseInspectorOpen &&
    (selectedDocuments.length > 0 ||
      (databaseEntityScope === 'documents' && selectedAssets.length === 0))

  let parentNavInfo: ParentNavInfo | null = null
  if (databaseEntityScope === 'documents' && selectedDocFolderId) {
    const parentFolder = activeDocFolder?.parent_id ? docFolderById.get(activeDocFolder.parent_id) : null
    parentNavInfo = {
      label: parentFolder ? `返回上级 (${parentFolder.name})` : '返回全部文档',
      currentName: activeDocFolder?.name,
      onClick: () => setSelectedDocFolderId(activeDocFolder?.parent_id ?? null),
    }
  } else if (databaseShowMissingOnly) {
    parentNavInfo = {
      label: '返回全部素材',
      currentName: '文件丢失',
      onClick: () => setDatabaseShowMissingOnly(false),
    }
  } else if (activeFolder) {
    const parentFolder = activeFolder.parent_id ? folderById.get(activeFolder.parent_id) : null
    parentNavInfo = {
      label: parentFolder ? `返回上级 (${parentFolder.name})` : '返回全部素材',
      currentName: activeFolder.name,
      onClick: () => {
        if (parentFolder) {
          selectDatabaseFolder(parentFolder.id, parentFolder.root_id ?? activeFolder.root_id ?? null)
        } else {
          selectDatabaseFolder(null, null)
        }
      },
    }
  } else if (selectedDatabaseRootId) {
    parentNavInfo = {
      label: '返回全部素材',
      currentName: selectedDatabaseRootId === DEFAULT_STORAGE_ROOT_ID ? '文档附件' : undefined,
      onClick: () => selectDatabaseFolder(null, null),
    }
  }

  const resetScrollKey = JSON.stringify([
    selectedDatabaseFolderId,
    selectedDatabaseRootId,
    databaseShowMissingOnly,
    databaseIncludeSubfolders,
    searchText,
    filterTagIds,
    filterTagMode,
    filterUntaggedOnly,
    filterMinRating,
    filterKinds,
  ])

  return (
    <div className="flex flex-col h-full w-full overflow-hidden bg-background">
      <DatabaseToolbar
        pickerMode={pickerMode}
        entityScope={databaseEntityScope}
        onChangeEntityScope={setDatabaseEntityScope}
        scopeTitle={scopeTitle}
        scopeTitleTooltip={activeFolder?.relative_path || scopeTitle}
        scopeDisplayCount={scopeDisplayCount}
        showIncludeSubfoldersToggle={Boolean(
          (databaseEntityScope === 'assets' && activeFolder && !databaseShowMissingOnly) ||
            (databaseEntityScope === 'documents' && activeDocFolder)
        )}
        includeSubfolders={databaseIncludeSubfolders}
        onChangeIncludeSubfolders={setDatabaseIncludeSubfolders}
        searchText={searchText}
        onChangeSearchText={setSearchText}
        showFilterBar={showFilterBar}
        onToggleFilterBar={() => setShowFilterBar((v) => !v)}
        activeFilterCount={activeFilterCount}
        viewMode={databaseViewMode}
        onChangeViewMode={setDatabaseViewMode}
        zoomSize={databaseZoomSize}
        onZoomChange={handleZoomChange}
        sortBy={databaseSortBy}
        sortOrder={databaseSortOrder}
        onSortChange={setDatabaseSort}
        cardDisplayOptions={databaseCardDisplayOptions}
        onToggleCardDisplayOption={toggleDatabaseCardDisplayOption}
        canUndo={actions.canUndo}
        canRedo={actions.canRedo}
        undoLabel={actions.undoLabel}
        redoLabel={actions.redoLabel}
        isBusy={actions.isBusy}
        onUndo={() => void actions.handleUndo()}
        onRedo={() => void actions.handleRedo()}
        onCreateDocument={() => void actions.handleCreateDocument()}
        missingCount={missingCount}
        showMissingOnly={databaseShowMissingOnly}
        onToggleShowMissingOnly={() => setDatabaseShowMissingOnly(!databaseShowMissingOnly)}
        onOpenMountDialog={() => setMountDialogOpen(true)}
        onScanAllRoots={() =>
          void actions.runAction(async () => {
            await repos.fileSync.scanAllRoots()
          })
        }
        inspectorOpen={databaseInspectorOpen}
        onToggleInspector={toggleDatabaseInspector}
        allTags={allTags}
        filterTagIds={filterTagIds}
        setFilterTagIds={setFilterTagIds}
        filterTagMode={filterTagMode}
        setFilterTagMode={setFilterTagMode}
        filterUntaggedOnly={filterUntaggedOnly}
        setFilterUntaggedOnly={setFilterUntaggedOnly}
        tagFilterAnchor={tagFilterAnchor}
        setTagFilterAnchor={setTagFilterAnchor}
        filterMinRating={filterMinRating}
        setFilterMinRating={setFilterMinRating}
        filterKinds={filterKinds}
        setFilterKinds={setFilterKinds}
        errorMessage={actions.errorMessage}
        statusMessage={actions.statusMessage}
        onDismissBanner={() => {
          actions.setErrorMessage(null)
          actions.setStatusMessage(null)
        }}
      />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        <div className="relative flex-1 flex flex-col min-w-0 overflow-hidden">
          <DatabaseParentNavBar info={parentNavInfo} />

          {databaseViewMode === 'table' ? (
            tableRows.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center text-muted-foreground gap-2 p-8">
                <Table2 className="w-10 h-10 opacity-25" />
                <p className="text-sm font-medium">当前条件下暂无表格数据</p>
              </div>
            ) : (
              <DatabaseTableView
                rows={tableRows}
                entityTagsMap={tableEntityTagsMap}
                entityValuesMap={entityValuesMap}
                allTags={allTags}
                allProperties={allProperties}
                visibleColumns={databaseTableVisibleColumns}
                onToggleColumn={toggleDatabaseTableColumn}
                sortBy={databaseSortBy}
                sortOrder={databaseSortOrder}
                onSortChange={(field) =>
                  setDatabaseSort(
                    field,
                    databaseSortBy === field
                      ? databaseSortOrder === 'asc'
                        ? 'desc'
                        : 'asc'
                      : 'asc'
                  )
                }
                selectedRowKeys={selectedTableRowKeys}
                showEntityTypeColumnByDefault={databaseEntityScope === 'all'}
                onRowClick={(e, row) => {
                  e.stopPropagation()
                  if (row.entityType === 'asset') {
                    handleAssetClick(e, row.asset)
                  } else {
                    handleDocumentClick(e, row.document, true)
                  }
                }}
                onRowDoubleClick={(row) => {
                  if (pickerMode) {
                    if (row.entityType === 'asset') onPickAsset?.(row.asset)
                    return
                  }
                  if (row.entityType === 'document') {
                    onNavigateToDocument?.(row.entityId)
                  } else if (
                    !row.asset.missing_at &&
                    BROWSER_IMAGE_EXTS.has(row.asset.ext.toLowerCase())
                  ) {
                    setLightboxAsset(row.asset)
                  }
                }}
                onRowContextMenu={(e, row) => {
                  if (pickerMode) return
                  if (row.entityType === 'asset') {
                    actions.openAssetContextMenu(e, row.asset)
                  } else {
                    actions.openDocumentContextMenu(e, row.document)
                  }
                }}
                onUpdateAssetMeta={actions.handleUpdateAssetMeta}
                onVisibleRowsChange={(vis) => setVisibleTableRowKeys(vis.map((v) => v.rowKey))}
              />
            )
          ) : (
            <DatabaseCanvas
              viewMode={databaseViewMode}
              entityScope={databaseEntityScope}
              zoomSize={databaseZoomSize}
              onZoomChange={handleZoomChange}
              cardDisplayOptions={databaseCardDisplayOptions}
              rootsCount={roots.length}
              resetScrollKey={resetScrollKey}
              displayAssets={displayAssets}
              filteredDocuments={filteredDocuments}
              visibleChildFolders={visibleChildFolders}
              visibleChildDocFolders={visibleChildDocFolders}
              docFolderById={docFolderById}
              assetTagsMap={assetTagsMap}
              liveDimensionsMap={liveDimensionsMap}
              selectedAssetIds={selectedAssetIds}
              setSelectedAssetIds={setSelectedAssetIds}
              selectedIdSet={selectedIdSet}
              selectedDocIdSet={selectedDocIdSet}
              selectedFolderIds={selectedFolderIds}
              setSelectedFolderIds={setSelectedFolderIds}
              selectedFolderIdSet={selectedFolderIdSet}
              focusedDatabaseAssetId={focusedDatabaseAssetId}
              onFocusAssetFound={handleFocusAssetFound}
              onVisibleAssetIdsChange={setVisibleAssetIds}
              onAssetClick={handleAssetClick}
              onAssetDragStart={handleAssetDragStart}
              onAssetContextMenu={(e, asset) => {
                if (pickerMode) return
                actions.openAssetContextMenu(e, asset)
              }}
              onOpenLightbox={(asset) => {
                if (pickerMode) {
                  onPickAsset?.(asset)
                  return
                }
                setLightboxAsset(asset)
              }}
              onImageLoaded={handleImageLoaded}
              onFolderClick={handleFolderClick}
              onFolderContextMenu={(e, folder) => {
                if (pickerMode) return
                actions.openFolderContextMenu(e, folder)
              }}
              onOpenSyncedFolder={(folder) => selectDatabaseFolder(folder.id, folder.root_id ?? null)}
              onOpenDocFolder={(folderId) => setSelectedDocFolderId(folderId)}
              onDropAssetsOnFolder={(assetIds, targetFolder) =>
                void actions.handleMoveAssetsToFolderId(assetIds, targetFolder.id)
              }
              onDocumentClick={handleDocumentClick}
              onDocumentContextMenu={actions.openDocumentContextMenu}
              onNavigateToDocument={onNavigateToDocument}
              onClearSelection={handleClearSelection}
              onOpenMountDialog={() => setMountDialogOpen(true)}
            />
          )}
        </div>

        {pickerMode ? null : showDocumentInspector ? (
          <DocumentInspector
            selectedDocuments={selectedDocuments}
            repos={repos}
            width={databaseInspectorWidth}
            onWidthChange={setDatabaseInspectorWidth}
            onClose={() => setDatabaseInspectorOpen(false)}
            allTags={allTags}
            presets={presets}
            tagPropertiesMap={tagPropertiesMap}
            docFolders={docFolders}
            onOpenDocument={onNavigateToDocument}
            onRenameDocument={actions.handleRenameDocument}
            onMoveDocument={(doc) => {
              actions.setMovingDocuments([doc])
              actions.setMoveDocTargetFolderId(doc.folder_id ?? '')
            }}
            onTrashDocuments={actions.handleTrashDocuments}
            externalTagVersion={externalTagVersion}
            onTagsChanged={() => {
              void loadTagSchema()
              void refreshData()
              onEntityTagsChanged?.()
            }}
          />
        ) : databaseInspectorOpen ? (
          <AssetInspector
            selectedAssets={selectedAssets}
            repos={repos}
            width={databaseInspectorWidth}
            onWidthChange={setDatabaseInspectorWidth}
            onClose={() => setDatabaseInspectorOpen(false)}
            allTags={allTags}
            presets={presets}
            tagPropertiesMap={tagPropertiesMap}
            liveDimensionsMap={liveDimensionsMap}
            copiedTagCount={copiedAssetTags.length}
            onPasteTags={actions.handlePasteTags}
            onRenameAsset={actions.handleRenameAsset}
            onUpdateAssetMeta={actions.handleUpdateAssetMeta}
            onBatchUpdateMeta={actions.handleBatchUpdateMeta}
            onRevealAsset={actions.handleRevealAsset}
            onMoveAsset={(asset) => {
              actions.setMovingAssets([asset])
              actions.setMoveTargetFolderId(asset.folder_id ?? '')
            }}
            onBatchMove={(targets) => {
              actions.setMovingAssets(targets)
              actions.setMoveTargetFolderId(targets[0]?.folder_id ?? '')
            }}
            onTrashAsset={(asset) => actions.handleTrashAssets([asset])}
            onBatchTrash={actions.handleTrashAssets}
            onOpenPreview={setLightboxAsset}
            onNavigateToDocument={onNavigateToDocument}
            externalTagVersion={externalTagVersion}
            onTagsChanged={() => {
              void loadTagSchema()
              void refreshData()
              onEntityTagsChanged?.()
            }}
          />
        ) : null}
      </div>

      {!pickerMode && (
        <DatabaseDialogs
          repos={repos}
          mountDialogOpen={mountDialogOpen}
          onMountDialogOpenChange={setMountDialogOpen}
          roots={roots}
          isBusy={actions.isBusy}
          syncedFolders={syncedFolders}
          docFolders={docFolders}
          editorImageUploadFolderId={editorImageUploadFolderId}
          onChangeEditorUploadFolderId={setEditorImageUploadFolderId}
          runAction={actions.runAction}
          setStatusMessage={actions.setStatusMessage}
          movingAssets={actions.movingAssets}
          moveTargetFolderId={actions.moveTargetFolderId}
          onChangeMoveTargetFolderId={actions.setMoveTargetFolderId}
          onCloseMoveAssets={() => actions.setMovingAssets([])}
          onConfirmMoveAssets={() => void actions.handleConfirmMoveAssets()}
          movingDocuments={actions.movingDocuments}
          moveDocTargetFolderId={actions.moveDocTargetFolderId}
          onChangeMoveDocTargetFolderId={actions.setMoveDocTargetFolderId}
          onCloseMoveDocuments={() => actions.setMovingDocuments([])}
          onConfirmMoveDocuments={() => void actions.handleConfirmMoveDocuments()}
          lightboxAsset={lightboxAsset}
          onCloseLightbox={() => setLightboxAsset(null)}
        />
      )}
    </div>
  )
}
