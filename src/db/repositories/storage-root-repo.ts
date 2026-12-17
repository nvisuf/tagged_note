import type { DatabaseAdapter } from '../adapter'
import type { StorageRoot, StorageRootType } from '../../types/domain'

export interface CreateStorageRootParams {
  id?: string
  name: string
  root_type?: StorageRootType
  volume_marker: string
  last_mount_path?: string | null
  is_online?: number
  last_seen_at?: number
}

export class StorageRootRepository {
  constructor(private db: DatabaseAdapter) {}

  createStorageRoot(params: CreateStorageRootParams): StorageRoot {
    const id =
      params.id || `root_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
    const now = Date.now()
    const root: StorageRoot = {
      id,
      name: params.name,
      root_type: params.root_type ?? 'local',
      volume_marker: params.volume_marker,
      last_mount_path: params.last_mount_path ?? null,
      is_online: params.is_online ?? 1,
      last_seen_at: params.last_seen_at ?? now,
    }

    this.db.execute(
      `INSERT INTO storage_roots (id, name, root_type, volume_marker, last_mount_path, is_online, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        root.id,
        root.name,
        root.root_type,
        root.volume_marker,
        root.last_mount_path ?? null,
        root.is_online,
        root.last_seen_at,
      ]
    )

    return root
  }

  getStorageRoot(id: string): StorageRoot | null {
    return this.db.queryOne<StorageRoot>(
      `SELECT id, name, root_type, volume_marker, last_mount_path, is_online, last_seen_at
       FROM storage_roots WHERE id = ?`,
      [id]
    )
  }

  getStorageRootByVolumeMarker(volumeMarker: string): StorageRoot | null {
    return this.db.queryOne<StorageRoot>(
      `SELECT id, name, root_type, volume_marker, last_mount_path, is_online, last_seen_at
       FROM storage_roots WHERE volume_marker = ?`,
      [volumeMarker]
    )
  }

  getStorageRootByMountPath(mountPath: string): StorageRoot | null {
    return this.db.queryOne<StorageRoot>(
      `SELECT id, name, root_type, volume_marker, last_mount_path, is_online, last_seen_at
       FROM storage_roots WHERE LOWER(last_mount_path) = LOWER(?)`,
      [mountPath]
    )
  }

  listStorageRoots(includeManaged = true): StorageRoot[] {
    const sql = includeManaged
      ? `SELECT id, name, root_type, volume_marker, last_mount_path, is_online, last_seen_at
         FROM storage_roots ORDER BY last_seen_at DESC`
      : `SELECT id, name, root_type, volume_marker, last_mount_path, is_online, last_seen_at
         FROM storage_roots WHERE root_type != 'local_managed' ORDER BY last_seen_at DESC`
    return this.db.query<StorageRoot>(sql)
  }

  updateStorageRoot(
    id: string,
    updates: Partial<
      Pick<StorageRoot, 'name' | 'root_type' | 'volume_marker' | 'last_mount_path' | 'is_online' | 'last_seen_at'>
    >
  ): StorageRoot | null {
    const existing = this.getStorageRoot(id)
    if (!existing) return null

    const next: StorageRoot = {
      ...existing,
      ...updates,
    }

    this.db.execute(
      `UPDATE storage_roots
       SET name = ?, root_type = ?, volume_marker = ?, last_mount_path = ?, is_online = ?, last_seen_at = ?
       WHERE id = ?`,
      [
        next.name,
        next.root_type,
        next.volume_marker,
        next.last_mount_path ?? null,
        next.is_online,
        next.last_seen_at,
        id,
      ]
    )

    return next
  }

  deleteStorageRootAndIndexedData(id: string): void {
    const run = () => {
      this.db.execute(`DELETE FROM assets WHERE root_id = ?`, [id])
      this.db.execute(`DELETE FROM folders WHERE root_id = ?`, [id])
      this.db.execute(`DELETE FROM storage_roots WHERE id = ?`, [id])
    }
    if (this.db.transaction) {
      this.db.transaction(run)
    } else {
      run()
    }
  }
}
