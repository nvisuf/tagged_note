import type { DatabaseAdapter } from '../adapter'
import { DEFAULT_STORAGE_ROOT_ID } from '../../types/domain'
import type { Asset, AssetKind, AssetPreviewStatus, BlockAssetRole } from '../../types/domain'

const NATURAL_COLLATOR = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
const APP_META_ONLY_KEYS = new Set([
  'rating',
  'annotation',
  'meta_json',
  'thumb_path',
  'preview_status',
  'source_url',
])

export interface CreateAssetParams {
  id?: string
  root_id?: string
  folder_id?: string | null
  relative_path: string
  fs_file_id?: string | null
  quick_hash?: string | null
  sha256?: string | null
  original_name: string
  ext: string
  mime_type: string
  asset_kind: AssetKind
  size_bytes?: number
  thumb_path?: string | null
  preview_status?: AssetPreviewStatus
  rating?: number
  annotation?: string
  source_url?: string | null
  meta_json?: string
  created_at?: number
  updated_at?: number
}

export type AssetSortField = 'updated_at' | 'created_at' | 'original_name' | 'size_bytes' | 'rating' | 'ext' | 'dimensions'

function getAssetPixelArea(metaJson?: string): { area: number; width: number } {
  if (!metaJson) return { area: 0, width: 0 }
  try {
    const parsed = JSON.parse(metaJson)
    const w = typeof parsed?.width === 'number' && parsed.width > 0 ? parsed.width : 0
    const h = typeof parsed?.height === 'number' && parsed.height > 0 ? parsed.height : 0
    return { area: w * h, width: w }
  } catch {
    return { area: 0, width: 0 }
  }
}
export type SortOrder = 'asc' | 'desc'
export type TagMatchMode = 'and' | 'or' | 'exclude'

export interface ListAssetsFilters {
  folderId?: string | null
  folderIds?: string[]
  assetKind?: AssetKind
  assetKinds?: AssetKind[]
  rootId?: string
  includeTrashed?: boolean
  includeMissing?: boolean
  missingOnly?: boolean
  search?: string
  tagIds?: string[]
  tagMatchMode?: TagMatchMode
  untaggedOnly?: boolean
  minRating?: number
  unratedOnly?: boolean
  sortBy?: AssetSortField
  sortOrder?: SortOrder
  limit?: number
  offset?: number
}

export interface SyncBlockAssetRef {
  assetId: string
  role?: BlockAssetRole
}

export interface AssetDocumentBacklink {
  document_id: string
  document_title: string
  block_id: string
  snippet: string
  role: BlockAssetRole
  updated_at: number
}

export class AssetRepository {
  constructor(private db: DatabaseAdapter) {}

  createAsset(params: CreateAssetParams): Asset {
    const id = params.id || `asset_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
    const now = Date.now()
    const asset: Asset = {
      id,
      root_id: params.root_id || DEFAULT_STORAGE_ROOT_ID,
      folder_id: params.folder_id ?? null,
      relative_path: params.relative_path,
      fs_file_id: params.fs_file_id ?? null,
      quick_hash: params.quick_hash ?? null,
      sha256: params.sha256 ?? null,
      original_name: params.original_name,
      ext: params.ext,
      mime_type: params.mime_type,
      asset_kind: params.asset_kind,
      size_bytes: params.size_bytes ?? 0,
      thumb_path: params.thumb_path ?? null,
      preview_status: params.preview_status ?? 'pending',
      rating: params.rating ?? 0,
      annotation: params.annotation ?? '',
      source_url: params.source_url ?? null,
      meta_json: params.meta_json ?? '{}',
      created_at: params.created_at ?? now,
      updated_at: params.updated_at ?? now,
      missing_at: null,
      deleted_at: null,
    }

    this.db.execute(
      `INSERT INTO assets (
         id, root_id, folder_id, relative_path, fs_file_id, quick_hash, sha256,
         original_name, ext, mime_type, asset_kind, size_bytes, thumb_path,
         preview_status, rating, annotation, source_url, meta_json, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        asset.id,
        asset.root_id,
        asset.folder_id ?? null,
        asset.relative_path,
        asset.fs_file_id ?? null,
        asset.quick_hash ?? null,
        asset.sha256 ?? null,
        asset.original_name,
        asset.ext,
        asset.mime_type,
        asset.asset_kind,
        asset.size_bytes,
        asset.thumb_path ?? null,
        asset.preview_status,
        asset.rating,
        asset.annotation,
        asset.source_url ?? null,
        asset.meta_json,
        asset.created_at,
        asset.updated_at,
      ]
    )

    return asset
  }

  getAsset(id: string, includeTrashed = false): Asset | null {
    const sql = includeTrashed
      ? `SELECT * FROM assets WHERE id = ?`
      : `SELECT * FROM assets WHERE id = ? AND deleted_at IS NULL`
    return this.db.queryOne<Asset>(sql, [id])
  }

  getAssetByRootPath(rootId: string, relativePath: string): Asset | null {
    return this.db.queryOne<Asset>(
      `SELECT * FROM assets WHERE root_id = ? AND relative_path = ? AND deleted_at IS NULL`,
      [rootId, relativePath]
    )
  }

  getAssetByFsId(rootId: string, fsFileId: string): Asset | null {
    return this.db.queryOne<Asset>(
      `SELECT * FROM assets WHERE root_id = ? AND fs_file_id = ? AND deleted_at IS NULL`,
      [rootId, fsFileId]
    )
  }

  findAssetsByQuickHash(quickHash: string, sizeBytes: number, rootId?: string): Asset[] {
    if (rootId) {
      return this.db.query<Asset>(
        `SELECT * FROM assets
         WHERE root_id = ? AND quick_hash = ? AND size_bytes = ? AND deleted_at IS NULL
         ORDER BY CASE WHEN missing_at IS NOT NULL THEN 0 ELSE 1 END, updated_at DESC`,
        [rootId, quickHash, sizeBytes]
      )
    }
    return this.db.query<Asset>(
      `SELECT * FROM assets
       WHERE quick_hash = ? AND size_bytes = ? AND deleted_at IS NULL
       ORDER BY CASE WHEN missing_at IS NOT NULL THEN 0 ELSE 1 END, updated_at DESC`,
      [quickHash, sizeBytes]
    )
  }

  findAssetsBySha256(sha256: string): Asset[] {
    return this.db.query<Asset>(
      `SELECT * FROM assets
       WHERE sha256 = ? AND deleted_at IS NULL
       ORDER BY CASE WHEN root_id != 'root_local_managed' THEN 0 ELSE 1 END,
                CASE WHEN missing_at IS NULL THEN 0 ELSE 1 END,
                updated_at DESC`,
      [sha256]
    )
  }

  listAssetsByRoot(rootId: string, includeMissing = true, includeTrashed = false): Asset[] {
    const conditions = ['root_id = ?']
    if (!includeTrashed) conditions.push('deleted_at IS NULL')
    if (!includeMissing) conditions.push('missing_at IS NULL')
    return this.db.query<Asset>(
      `SELECT * FROM assets WHERE ${conditions.join(' AND ')} ORDER BY relative_path ASC`,
      [rootId]
    )
  }

  listMissingAssets(rootId?: string): Asset[] {
    if (rootId) {
      return this.db.query<Asset>(
        `SELECT * FROM assets WHERE root_id = ? AND missing_at IS NOT NULL AND deleted_at IS NULL ORDER BY missing_at DESC`,
        [rootId]
      )
    }
    return this.db.query<Asset>(
      `SELECT * FROM assets WHERE missing_at IS NOT NULL AND deleted_at IS NULL ORDER BY missing_at DESC`
    )
  }

  countMissingAssets(rootId?: string): number {
    const row = rootId
      ? this.db.queryOne<{ c: number }>(
          `SELECT COUNT(*) AS c FROM assets WHERE root_id = ? AND missing_at IS NOT NULL AND deleted_at IS NULL`,
          [rootId]
        )
      : this.db.queryOne<{ c: number }>(
          `SELECT COUNT(*) AS c FROM assets WHERE missing_at IS NOT NULL AND deleted_at IS NULL`
        )
    return row?.c ?? 0
  }

  upsertAssetByPath(params: CreateAssetParams): { asset: Asset; created: boolean } {
    const rootId = params.root_id || DEFAULT_STORAGE_ROOT_ID
    const existing = this.getAssetByRootPath(rootId, params.relative_path)
    if (existing) {
      return { asset: existing, created: false }
    }
    const asset = this.createAsset({ ...params, root_id: rootId })
    return { asset, created: true }
  }

  private expandFolderIdsWithDescendants(seedFolderIds: string[]): string[] {
    if (seedFolderIds.length === 0) return []
    const allFolders = this.db.query<{ id: string; parent_id: string | null }>(
      `SELECT id, parent_id FROM folders WHERE deleted_at IS NULL`
    )
    const childrenByParent = new Map<string, string[]>()
    for (const f of allFolders) {
      if (!f.parent_id) continue
      const list = childrenByParent.get(f.parent_id) ?? []
      list.push(f.id)
      childrenByParent.set(f.parent_id, list)
    }
    const visited = new Set<string>(seedFolderIds)
    const queue = [...seedFolderIds]
    while (queue.length > 0) {
      const curr = queue.shift()!
      const kids = childrenByParent.get(curr) || []
      for (const kid of kids) {
        if (!visited.has(kid)) {
          visited.add(kid)
          queue.push(kid)
        }
      }
    }
    return Array.from(visited)
  }

  private buildTagMatchCondition(tagId: string): { sql: string; args: any[] } {
    const taggedFolders = this.db.query<{ entity_id: string }>(
      `SELECT entity_id FROM entity_tags WHERE entity_type = 'folder' AND tag_id = ?`,
      [tagId]
    )
    const inheritedFolderIds = this.expandFolderIdsWithDescendants(
      taggedFolders.map((r) => r.entity_id)
    )
    if (inheritedFolderIds.length > 0) {
      const ph = inheritedFolderIds.map(() => '?').join(', ')
      return {
        sql: `(EXISTS (SELECT 1 FROM entity_tags et WHERE et.entity_type = 'asset' AND et.entity_id = assets.id AND et.tag_id = ?) OR folder_id IN (${ph}))`,
        args: [tagId, ...inheritedFolderIds],
      }
    }
    return {
      sql: `EXISTS (SELECT 1 FROM entity_tags et WHERE et.entity_type = 'asset' AND et.entity_id = assets.id AND et.tag_id = ?)`,
      args: [tagId],
    }
  }

  private buildAssetWhereClause(filters?: ListAssetsFilters): { whereSql: string; args: any[] } {
    const conditions: string[] = []
    const args: any[] = []

    if (!filters?.includeTrashed) {
      conditions.push('deleted_at IS NULL')
    }
    if (filters?.missingOnly) {
      conditions.push('missing_at IS NOT NULL')
    } else if (!filters?.includeMissing) {
      conditions.push('missing_at IS NULL')
    }
    if (filters?.folderIds && filters.folderIds.length > 0) {
      const placeholders = filters.folderIds.map(() => '?').join(', ')
      conditions.push(`folder_id IN (${placeholders})`)
      args.push(...filters.folderIds)
    } else if (filters?.folderId !== undefined) {
      if (filters.folderId === null) {
        conditions.push('folder_id IS NULL')
      } else {
        conditions.push('folder_id = ?')
        args.push(filters.folderId)
      }
    }
    if (filters?.assetKinds && filters.assetKinds.length > 0) {
      const placeholders = filters.assetKinds.map(() => '?').join(', ')
      conditions.push(`asset_kind IN (${placeholders})`)
      args.push(...filters.assetKinds)
    } else if (filters?.assetKind) {
      conditions.push('asset_kind = ?')
      args.push(filters.assetKind)
    }
    if (filters?.rootId) {
      conditions.push('root_id = ?')
      args.push(filters.rootId)
    }
    if (filters?.unratedOnly) {
      conditions.push('rating = 0')
    } else if (typeof filters?.minRating === 'number' && filters.minRating > 0) {
      conditions.push('rating >= ?')
      args.push(filters.minRating)
    }
    if (filters?.untaggedOnly) {
      conditions.push(
        `NOT EXISTS (SELECT 1 FROM entity_tags et WHERE et.entity_type = 'asset' AND et.entity_id = assets.id)`
      )
      const allTaggedFolders = this.db.query<{ entity_id: string }>(
        `SELECT DISTINCT entity_id FROM entity_tags WHERE entity_type = 'folder'`
      )
      const inheritedFolderIds = this.expandFolderIdsWithDescendants(
        allTaggedFolders.map((r) => r.entity_id)
      )
      if (inheritedFolderIds.length > 0) {
        const ph = inheritedFolderIds.map(() => '?').join(', ')
        conditions.push(`(folder_id IS NULL OR folder_id NOT IN (${ph}))`)
        args.push(...inheritedFolderIds)
      }
    } else if (filters?.tagIds && filters.tagIds.length > 0) {
      const parts = filters.tagIds.map((tagId) => this.buildTagMatchCondition(tagId))
      const mode: TagMatchMode = filters.tagMatchMode ?? 'and'
      if (mode === 'or') {
        conditions.push(`(${parts.map((p) => p.sql).join(' OR ')})`)
        for (const p of parts) args.push(...p.args)
      } else if (mode === 'exclude') {
        conditions.push(`NOT (${parts.map((p) => p.sql).join(' OR ')})`)
        for (const p of parts) args.push(...p.args)
      } else {
        for (const p of parts) {
          conditions.push(p.sql)
          args.push(...p.args)
        }
      }
    }
    if (filters?.search && filters.search.trim()) {
      const q = `%${filters.search.trim().toLowerCase()}%`
      const matchingTaggedFolders = this.db.query<{ entity_id: string }>(
        `SELECT DISTINCT et.entity_id
         FROM entity_tags et
         JOIN tags t ON t.id = et.tag_id
         WHERE et.entity_type = 'folder' AND (LOWER(t.name) LIKE ? OR LOWER(COALESCE(t.aliases, '')) LIKE ?)`,
        [q, q]
      )
      const inheritedFolderIds = this.expandFolderIdsWithDescendants(
        matchingTaggedFolders.map((r) => r.entity_id)
      )
      if (inheritedFolderIds.length > 0) {
        const ph = inheritedFolderIds.map(() => '?').join(', ')
        conditions.push(
          `(LOWER(original_name) LIKE ? OR LOWER(relative_path) LIKE ? OR LOWER(annotation) LIKE ? OR EXISTS (SELECT 1 FROM entity_tags et JOIN tags t ON t.id = et.tag_id WHERE et.entity_type = 'asset' AND et.entity_id = assets.id AND (LOWER(t.name) LIKE ? OR LOWER(COALESCE(t.aliases, '')) LIKE ?)) OR folder_id IN (${ph}))`
        )
        args.push(q, q, q, q, q, ...inheritedFolderIds)
      } else {
        conditions.push(
          `(LOWER(original_name) LIKE ? OR LOWER(relative_path) LIKE ? OR LOWER(annotation) LIKE ? OR EXISTS (SELECT 1 FROM entity_tags et JOIN tags t ON t.id = et.tag_id WHERE et.entity_type = 'asset' AND et.entity_id = assets.id AND (LOWER(t.name) LIKE ? OR LOWER(COALESCE(t.aliases, '')) LIKE ?)))`
        )
        args.push(q, q, q, q, q)
      }
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
    return { whereSql, args }
  }

  listAssets(filters?: ListAssetsFilters): Asset[] {
    const { whereSql, args } = this.buildAssetWhereClause(filters)
    const sortBy = filters?.sortBy ?? 'updated_at'
    const sortDirNum = filters?.sortOrder === 'asc' ? 1 : -1

    if (sortBy === 'original_name' || sortBy === 'ext' || sortBy === 'dimensions') {
      const rows = this.db.query<Asset>(`SELECT * FROM assets ${whereSql}`, args)
      rows.sort((a, b) => {
        if (sortBy === 'dimensions') {
          const da = getAssetPixelArea(a.meta_json)
          const db = getAssetPixelArea(b.meta_json)
          if (da.area !== db.area) return (da.area - db.area) * sortDirNum
          if (da.width !== db.width) return (da.width - db.width) * sortDirNum
        } else if (sortBy === 'ext') {
          const extCmp = NATURAL_COLLATOR.compare(a.ext || '', b.ext || '')
          if (extCmp !== 0) return extCmp * sortDirNum
        }
        const nameCmp = NATURAL_COLLATOR.compare(a.original_name || '', b.original_name || '')
        if (nameCmp !== 0) return nameCmp * sortDirNum
        return (b.updated_at - a.updated_at) || a.id.localeCompare(b.id)
      })
      if (typeof filters?.limit === 'number' && filters.limit > 0) {
        const offset = typeof filters.offset === 'number' && filters.offset >= 0 ? Math.floor(filters.offset) : 0
        return rows.slice(offset, offset + Math.floor(filters.limit))
      }
      return rows
    }

    const sortColumnMap: Record<AssetSortField, string> = {
      updated_at: 'updated_at',
      created_at: 'created_at',
      original_name: 'LOWER(original_name)',
      size_bytes: 'size_bytes',
      rating: 'rating',
      ext: 'LOWER(ext)',
      dimensions: 'updated_at',
    }
    const sortCol = sortColumnMap[sortBy] ?? 'updated_at'
    const sortDir = filters?.sortOrder === 'asc' ? 'ASC' : 'DESC'
    const limitSql =
      typeof filters?.limit === 'number' && filters.limit > 0
        ? ` LIMIT ${Math.floor(filters.limit)}${
            typeof filters.offset === 'number' && filters.offset >= 0
              ? ` OFFSET ${Math.floor(filters.offset)}`
              : ''
          }`
        : ''
    return this.db.query<Asset>(
      `SELECT * FROM assets ${whereSql} ORDER BY ${sortCol} ${sortDir}, updated_at DESC${limitSql}`,
      args
    )
  }

  countAssets(filters?: ListAssetsFilters): number {
    const { whereSql, args } = this.buildAssetWhereClause(filters)
    const row = this.db.queryOne<{ c: number }>(`SELECT COUNT(*) AS c FROM assets ${whereSql}`, args)
    return row?.c ?? 0
  }

  updateAsset(
    id: string,
    updates: Partial<
      Pick<
        Asset,
        | 'root_id'
        | 'folder_id'
        | 'relative_path'
        | 'fs_file_id'
        | 'quick_hash'
        | 'sha256'
        | 'original_name'
        | 'ext'
        | 'mime_type'
        | 'asset_kind'
        | 'size_bytes'
        | 'thumb_path'
        | 'preview_status'
        | 'rating'
        | 'annotation'
        | 'source_url'
        | 'meta_json'
        | 'missing_at'
        | 'deleted_at'
        | 'created_at'
        | 'updated_at'
      >
    >
  ): Asset | null {
    const existing = this.getAsset(id, true)
    if (!existing) return null

    const updateKeys = Object.keys(updates).filter((k) => (updates as any)[k] !== undefined)
    const onlyAppMeta =
      updateKeys.length > 0 && updateKeys.every((k) => APP_META_ONLY_KEYS.has(k))
    const resolvedUpdatedAt =
      updates.updated_at !== undefined
        ? updates.updated_at
        : onlyAppMeta
        ? existing.updated_at
        : Date.now()
    const resolvedCreatedAt =
      updates.created_at !== undefined ? updates.created_at : existing.created_at

    const next: Asset = {
      ...existing,
      ...updates,
      created_at: resolvedCreatedAt,
      updated_at: resolvedUpdatedAt,
    }

    this.db.execute(
      `UPDATE assets SET
         root_id = ?, folder_id = ?, relative_path = ?, fs_file_id = ?, quick_hash = ?, sha256 = ?,
         original_name = ?, ext = ?, mime_type = ?, asset_kind = ?, size_bytes = ?, thumb_path = ?,
         preview_status = ?, rating = ?, annotation = ?, source_url = ?,
         meta_json = ?, missing_at = ?, deleted_at = ?, created_at = ?, updated_at = ?
       WHERE id = ?`,
      [
        next.root_id,
        next.folder_id ?? null,
        next.relative_path,
        next.fs_file_id ?? null,
        next.quick_hash ?? null,
        next.sha256 ?? null,
        next.original_name,
        next.ext,
        next.mime_type,
        next.asset_kind,
        next.size_bytes,
        next.thumb_path ?? null,
        next.preview_status,
        next.rating,
        next.annotation,
        next.source_url ?? null,
        next.meta_json,
        next.missing_at ?? null,
        next.deleted_at ?? null,
        resolvedCreatedAt,
        resolvedUpdatedAt,
        id,
      ]
    )

    return next
  }

  trashAsset(id: string): void {
    this.db.execute(`UPDATE assets SET deleted_at = ? WHERE id = ?`, [Date.now(), id])
  }

  restoreAsset(id: string): void {
    this.db.execute(`UPDATE assets SET deleted_at = NULL, missing_at = NULL WHERE id = ?`, [id])
  }

  listTrashedAssets(): Asset[] {
    return this.db.query<Asset>(
      `SELECT * FROM assets WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC`
    )
  }

  clearTrashAssets(): void {
    this.db.execute(`DELETE FROM assets WHERE deleted_at IS NOT NULL`)
  }

  deleteAsset(id: string): void {
    this.db.execute(`DELETE FROM assets WHERE id = ?`, [id])
  }

  syncBlockAssets(blockId: string, refs: Array<string | SyncBlockAssetRef>): void {
    const normalized: Array<{ assetId: string; role: BlockAssetRole }> = []
    const seen = new Set<string>()
    for (const item of refs) {
      const assetId = typeof item === 'string' ? item : item.assetId
      const role: BlockAssetRole = typeof item === 'string' ? 'embed' : (item.role ?? 'embed')
      if (!assetId) continue
      const key = `${assetId}::${role}`
      if (!seen.has(key)) {
        seen.add(key)
        normalized.push({ assetId, role })
      }
    }

    this.db.execute(`DELETE FROM block_assets WHERE block_id = ?`, [blockId])
    const now = Date.now()
    for (const ref of normalized) {
      this.db.execute(
        `INSERT OR IGNORE INTO block_assets (block_id, asset_id, role, created_at) VALUES (?, ?, ?, ?)`,
        [blockId, ref.assetId, ref.role, now]
      )
    }
  }

  getBlockAssets(blockId: string): Array<Asset & { role: BlockAssetRole }> {
    return this.db.query<Asset & { role: BlockAssetRole }>(
      `SELECT a.*, ba.role
       FROM block_assets ba
       JOIN assets a ON ba.asset_id = a.id
       WHERE ba.block_id = ? AND a.deleted_at IS NULL
       ORDER BY ba.created_at ASC`,
      [blockId]
    )
  }

  getAssetBlocks(assetId: string): Array<{ block_id: string; role: BlockAssetRole; created_at: number }> {
    return this.db.query<{ block_id: string; role: BlockAssetRole; created_at: number }>(
      `SELECT block_id, role, created_at FROM block_assets WHERE asset_id = ? ORDER BY created_at ASC`,
      [assetId]
    )
  }

  getAssetDocumentBacklinks(assetId: string): AssetDocumentBacklink[] {
    return this.db.query<AssetDocumentBacklink>(
      `SELECT
         b.document_id AS document_id,
         d.title AS document_title,
         b.id AS block_id,
         b.content_text AS snippet,
         ba.role AS role,
         d.updated_at AS updated_at
       FROM block_assets ba
       JOIN blocks b ON ba.block_id = b.id
       JOIN documents d ON b.document_id = d.id
       WHERE ba.asset_id = ? AND d.deleted_at IS NULL AND b.deleted_at IS NULL
       ORDER BY d.updated_at DESC, ba.created_at ASC`,
      [assetId]
    )
  }
}
