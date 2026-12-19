import {
  Box,
  File as FileIcon,
  FileText,
  Film,
  Image as ImageIcon,
  Music,
} from 'lucide-react'
import { DEFAULT_STORAGE_ROOT_ID } from '../../db/migrations'
import type {
  DatabaseCardDisplayOptions,
  DatabaseEntityScope,
  DatabaseSortField,
} from '../../store/useAppStore'
import type { Asset, AssetKind, Document, Folder, Tag } from '../../types/domain'
import type { DatabaseTableRowItem } from './DatabaseTableView'

export const LIST_THRESHOLD_PX = 96
export const MASONRY_GAP = 10
export const NATURAL_COLLATOR = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })

export const ASSET_KIND_OPTIONS: { value: AssetKind; label: string }[] = [
  { value: 'image', label: '图片' },
  { value: 'video', label: '视频' },
  { value: 'audio', label: '音频' },
  { value: 'document', label: '文档' },
  { value: 'model_3d', label: '3D 模型' },
  { value: 'other', label: '其他' },
]

export const SORT_FIELD_OPTIONS: { value: DatabaseSortField; label: string }[] = [
  { value: 'updated_at', label: '修改时间' },
  { value: 'created_at', label: '创建时间' },
  { value: 'original_name', label: '名称' },
  { value: 'dimensions', label: '尺寸' },
  { value: 'size_bytes', label: '大小' },
  { value: 'rating', label: '评分' },
  { value: 'ext', label: '格式' },
]

export const CARD_DISPLAY_LABELS: { key: keyof DatabaseCardDisplayOptions; label: string }[] = [
  { key: 'showName', label: '文件名' },
  { key: 'showDimensions', label: '尺寸 / 大小' },
  { key: 'showTags', label: '标签' },
  { key: 'showRating', label: '星级评分' },
  { key: 'showAnnotation', label: '备注' },
]

export const RATING_FILTER_OPTIONS: { value: number | 'unrated' | null; label: string }[] = [
  { value: null, label: '全部评分' },
  { value: 'unrated', label: '仅未评分' },
  { value: 10, label: '10 分' },
  { value: 9, label: '≥ 9 分' },
  { value: 8.5, label: '≥ 8.5 分' },
  { value: 8, label: '≥ 8 分' },
  { value: 7, label: '≥ 7 分' },
  { value: 6, label: '≥ 6 分' },
  { value: 5, label: '≥ 5 分' },
  { value: 3, label: '≥ 3 分' },
  { value: 1, label: '≥ 1 分' },
]

export type LiveDimensionsMap = Record<string, { width: number; height: number }>

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

export function getAssetDimensions(
  asset: Asset,
  liveMap?: LiveDimensionsMap
): { width: number; height: number } | null {
  try {
    const parsed = JSON.parse(asset.meta_json || '{}')
    if (
      typeof parsed?.width === 'number' &&
      parsed.width > 0 &&
      typeof parsed?.height === 'number' &&
      parsed.height > 0
    ) {
      return { width: parsed.width, height: parsed.height }
    }
  } catch {
    // Ignore malformed meta_json
  }
  return liveMap?.[asset.id] ?? null
}

export function getAssetKindIcon(kind: Asset['asset_kind'], className = 'w-4 h-4') {
  switch (kind) {
    case 'image':
      return <ImageIcon className={`${className} text-pink-500 shrink-0`} />
    case 'video':
      return <Film className={`${className} text-violet-500 shrink-0`} />
    case 'audio':
      return <Music className={`${className} text-emerald-500 shrink-0`} />
    case 'document':
      return <FileText className={`${className} text-blue-500 shrink-0`} />
    case 'model_3d':
      return <Box className={`${className} text-amber-500 shrink-0`} />
    default:
      return <FileIcon className={`${className} text-muted-foreground shrink-0`} />
  }
}

export function collectDescendantFolderIds(rootFolderId: string, folders: Folder[]): Set<string> {
  const descIds = new Set<string>([rootFolderId])
  let changed = true
  while (changed) {
    changed = false
    for (const f of folders) {
      if (f.parent_id && descIds.has(f.parent_id) && !descIds.has(f.id)) {
        descIds.add(f.id)
        changed = true
      }
    }
  }
  return descIds
}

export function sortAssetsLocally(
  list: Asset[],
  sortBy: DatabaseSortField,
  sortOrder: 'asc' | 'desc',
  liveDimensionsMap?: LiveDimensionsMap
): Asset[] {
  const dir = sortOrder === 'asc' ? 1 : -1
  return [...list].sort((a, b) => {
    let cmp = 0
    switch (sortBy) {
      case 'original_name':
        cmp = NATURAL_COLLATOR.compare(a.original_name || '', b.original_name || '')
        break
      case 'dimensions': {
        const da = getAssetDimensions(a, liveDimensionsMap)
        const db = getAssetDimensions(b, liveDimensionsMap)
        const areaA = da ? da.width * da.height : 0
        const areaB = db ? db.width * db.height : 0
        cmp = areaA - areaB || (da?.width ?? 0) - (db?.width ?? 0)
        break
      }
      case 'ext':
        cmp =
          NATURAL_COLLATOR.compare(a.ext || '', b.ext || '') ||
          NATURAL_COLLATOR.compare(a.original_name || '', b.original_name || '')
        break
      case 'size_bytes':
        cmp = (a.size_bytes || 0) - (b.size_bytes || 0)
        break
      case 'rating':
        cmp = (a.rating || 0) - (b.rating || 0)
        break
      case 'created_at':
        cmp = (a.created_at || 0) - (b.created_at || 0)
        break
      case 'updated_at':
      default:
        cmp = (a.updated_at || 0) - (b.updated_at || 0)
        break
    }
    if (cmp !== 0) return cmp * dir
    return b.updated_at - a.updated_at || a.id.localeCompare(b.id)
  })
}

export interface FilterAndSortDocumentsParams {
  documents: Document[]
  scope: DatabaseEntityScope
  selectedDocFolderId: string | null
  includeSubfolders: boolean
  docFolders: Folder[]
  searchText: string
  allTags: Tag[]
  docEffectiveTagIdsMap: Record<string, Set<string>>
  filterUntaggedOnly: boolean
  filterTagIds: string[]
  filterTagMode: 'and' | 'or' | 'exclude'
  sortBy: DatabaseSortField
  sortOrder: 'asc' | 'desc'
}

export function filterAndSortDocuments(params: FilterAndSortDocumentsParams): Document[] {
  const {
    documents,
    scope,
    selectedDocFolderId,
    includeSubfolders,
    docFolders,
    searchText,
    allTags,
    docEffectiveTagIdsMap,
    filterUntaggedOnly,
    filterTagIds,
    filterTagMode,
    sortBy,
    sortOrder,
  } = params

  if (scope === 'assets') return []
  let candidates = documents

  if (scope === 'documents' && selectedDocFolderId) {
    if (includeSubfolders) {
      const descIds = collectDescendantFolderIds(selectedDocFolderId, docFolders)
      candidates = candidates.filter((d) => d.folder_id && descIds.has(d.folder_id))
    } else {
      candidates = candidates.filter((d) => d.folder_id === selectedDocFolderId)
    }
  }

  if (searchText.trim()) {
    const q = searchText.trim().toLowerCase()
    const tagNameById = new Map(allTags.map((t) => [t.id, t.name.toLowerCase()]))
    candidates = candidates.filter((doc) => {
      if (doc.title.toLowerCase().includes(q)) return true
      const tagSet = docEffectiveTagIdsMap[doc.id]
      if (tagSet) {
        for (const tid of tagSet) {
          if ((tagNameById.get(tid) || '').includes(q)) return true
        }
      }
      return false
    })
  }

  if (filterUntaggedOnly) {
    candidates = candidates.filter((doc) => (docEffectiveTagIdsMap[doc.id]?.size ?? 0) === 0)
  } else if (filterTagIds.length > 0) {
    candidates = candidates.filter((doc) => {
      const tagSet = docEffectiveTagIdsMap[doc.id] ?? new Set<string>()
      if (filterTagMode === 'or') {
        return filterTagIds.some((id) => tagSet.has(id))
      }
      if (filterTagMode === 'exclude') {
        return !filterTagIds.some((id) => tagSet.has(id))
      }
      return filterTagIds.every((id) => tagSet.has(id))
    })
  }

  const dir = sortOrder === 'asc' ? 1 : -1
  return [...candidates].sort((a, b) => {
    let cmp = 0
    if (sortBy === 'original_name') {
      cmp = NATURAL_COLLATOR.compare(a.title || '', b.title || '')
    } else if (sortBy === 'created_at') {
      cmp = (a.created_at || 0) - (b.created_at || 0)
    } else {
      cmp = (a.updated_at || 0) - (b.updated_at || 0)
    }
    if (cmp !== 0) return cmp * dir
    return b.updated_at - a.updated_at || a.id.localeCompare(b.id)
  })
}

export interface BuildDatabaseTableRowsParams {
  scope: DatabaseEntityScope
  displayAssets: Asset[]
  filteredDocuments: Document[]
  liveDimensionsMap: LiveDimensionsMap
  folderById: Map<string, Folder>
  docFolderById: Map<string, Folder>
  sortBy: DatabaseSortField
  sortOrder: 'asc' | 'desc'
}

export function buildDatabaseTableRows(
  params: BuildDatabaseTableRowsParams
): DatabaseTableRowItem[] {
  const {
    scope,
    displayAssets,
    filteredDocuments,
    liveDimensionsMap,
    folderById,
    docFolderById,
    sortBy,
    sortOrder,
  } = params

  const rows: DatabaseTableRowItem[] = []
  if (scope === 'assets' || scope === 'all') {
    for (const asset of displayAssets) {
      const dims = getAssetDimensions(asset, liveDimensionsMap)
      const folderName = asset.folder_id
        ? folderById.get(asset.folder_id)?.relative_path ||
          folderById.get(asset.folder_id)?.name ||
          '已挂载目录'
        : asset.root_id === DEFAULT_STORAGE_ROOT_ID
        ? '文档附件'
        : '根目录'
      rows.push({
        rowKey: `asset:${asset.id}`,
        entityType: 'asset',
        entityId: asset.id,
        asset,
        name: asset.original_name,
        folderName,
        extLabel: (asset.ext || 'file').toUpperCase(),
        sizeBytes: asset.size_bytes,
        dimensionsText: dims ? `${dims.width}×${dims.height}` : '',
        rating: asset.rating || 0,
        annotation: asset.annotation || '',
        updatedAt: asset.updated_at,
        createdAt: asset.created_at,
      })
    }
  }
  if (scope === 'documents' || scope === 'all') {
    for (const doc of filteredDocuments) {
      const folderName = doc.folder_id
        ? docFolderById.get(doc.folder_id)?.name || '笔记目录'
        : '文档根目录'
      rows.push({
        rowKey: `document:${doc.id}`,
        entityType: 'document',
        entityId: doc.id,
        document: doc,
        name: doc.title || '无标题文档',
        folderName,
        extLabel: 'DOC',
        sizeBytes: 0,
        dimensionsText: '',
        rating: 0,
        annotation: '',
        updatedAt: doc.updated_at,
        createdAt: doc.created_at,
      })
    }
  }
  if (scope === 'all') {
    const dir = sortOrder === 'asc' ? 1 : -1
    rows.sort((a, b) => {
      let cmp = 0
      switch (sortBy) {
        case 'original_name':
          cmp = NATURAL_COLLATOR.compare(a.name, b.name)
          break
        case 'rating':
          cmp = a.rating - b.rating
          break
        case 'size_bytes':
          cmp = a.sizeBytes - b.sizeBytes
          break
        case 'created_at':
          cmp = a.createdAt - b.createdAt
          break
        case 'ext':
          cmp = NATURAL_COLLATOR.compare(a.extLabel, b.extLabel)
          break
        case 'updated_at':
        default:
          cmp = a.updatedAt - b.updatedAt
          break
      }
      if (cmp !== 0) return cmp * dir
      return b.updatedAt - a.updatedAt || a.rowKey.localeCompare(b.rowKey)
    })
  }
  return rows
}

export function computeNextSelection(
  prevSelectedIds: string[],
  orderedIds: string[],
  clickedId: string,
  anchorId: string | null,
  modifiers: { shiftKey: boolean; ctrlOrMetaKey: boolean }
): { nextIds: string[]; nextAnchorId: string | null } {
  if (modifiers.shiftKey && anchorId) {
    const idxA = orderedIds.indexOf(anchorId)
    const idxB = orderedIds.indexOf(clickedId)
    if (idxA !== -1 && idxB !== -1) {
      const start = Math.min(idxA, idxB)
      const end = Math.max(idxA, idxB)
      const rangeIds = orderedIds.slice(start, end + 1)
      return {
        nextIds: modifiers.ctrlOrMetaKey
          ? Array.from(new Set([...prevSelectedIds, ...rangeIds]))
          : rangeIds,
        nextAnchorId: anchorId,
      }
    }
  }

  if (modifiers.ctrlOrMetaKey) {
    return {
      nextIds: prevSelectedIds.includes(clickedId)
        ? prevSelectedIds.filter((id) => id !== clickedId)
        : [...prevSelectedIds, clickedId],
      nextAnchorId: clickedId,
    }
  }

  return {
    nextIds: [clickedId],
    nextAnchorId: clickedId,
  }
}
