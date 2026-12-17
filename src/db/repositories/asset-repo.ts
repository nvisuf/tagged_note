import type { DatabaseAdapter } from '../adapter'
import { DEFAULT_STORAGE_ROOT_ID } from '../migrations'
import type { Asset, AssetKind, AssetPreviewStatus, BlockAssetRole } from '../../types/domain'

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
}

export interface ListAssetsFilters {
  folderId?: string | null
  assetKind?: AssetKind
  rootId?: string
  includeTrashed?: boolean
  includeMissing?: boolean
}

export interface SyncBlockAssetRef {
  assetId: string
  role?: BlockAssetRole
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
      created_at: now,
      updated_at: now,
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

  upsertAssetByPath(params: CreateAssetParams): { asset: Asset; created: boolean } {
    const rootId = params.root_id || DEFAULT_STORAGE_ROOT_ID
    const existing = this.getAssetByRootPath(rootId, params.relative_path)
    if (existing) {
      return { asset: existing, created: false }
    }
    const asset = this.createAsset({ ...params, root_id: rootId })
    return { asset, created: true }
  }

  listAssets(filters?: ListAssetsFilters): Asset[] {
    const conditions: string[] = []
    const args: any[] = []

    if (!filters?.includeTrashed) {
      conditions.push('deleted_at IS NULL')
    }
    if (!filters?.includeMissing) {
      conditions.push('missing_at IS NULL')
    }
    if (filters?.folderId !== undefined) {
      if (filters.folderId === null) {
        conditions.push('folder_id IS NULL')
      } else {
        conditions.push('folder_id = ?')
        args.push(filters.folderId)
      }
    }
    if (filters?.assetKind) {
      conditions.push('asset_kind = ?')
      args.push(filters.assetKind)
    }
    if (filters?.rootId) {
      conditions.push('root_id = ?')
      args.push(filters.rootId)
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
    return this.db.query<Asset>(`SELECT * FROM assets ${whereSql} ORDER BY updated_at DESC`, args)
  }

  updateAsset(
    id: string,
    updates: Partial<
      Pick<
        Asset,
        | 'folder_id'
        | 'relative_path'
        | 'original_name'
        | 'thumb_path'
        | 'preview_status'
        | 'rating'
        | 'annotation'
        | 'source_url'
        | 'meta_json'
        | 'missing_at'
      >
    >
  ): Asset | null {
    const existing = this.getAsset(id, true)
    if (!existing) return null

    const now = Date.now()
    const next: Asset = {
      ...existing,
      ...updates,
      updated_at: now,
    }

    this.db.execute(
      `UPDATE assets SET
         folder_id = ?, relative_path = ?, original_name = ?, thumb_path = ?,
         preview_status = ?, rating = ?, annotation = ?, source_url = ?,
         meta_json = ?, missing_at = ?, updated_at = ?
       WHERE id = ?`,
      [
        next.folder_id ?? null,
        next.relative_path,
        next.original_name,
        next.thumb_path ?? null,
        next.preview_status,
        next.rating,
        next.annotation,
        next.source_url ?? null,
        next.meta_json,
        next.missing_at ?? null,
        now,
        id,
      ]
    )

    return next
  }

  trashAsset(id: string): void {
    this.db.execute(`UPDATE assets SET deleted_at = ? WHERE id = ?`, [Date.now(), id])
  }

  restoreAsset(id: string): void {
    this.db.execute(`UPDATE assets SET deleted_at = NULL WHERE id = ?`, [id])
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
}
