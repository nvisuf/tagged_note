import type { DatabaseAdapter } from '../adapter'
import type { Folder } from '../../types/domain'

export interface FolderTreeNode {
  folder: Folder
  children: FolderTreeNode[]
}

export interface CreateFolderParams {
  id?: string
  parent_id?: string | null
  root_id?: string | null
  relative_path?: string | null
  fs_file_id?: string | null
  name: string
  icon?: string | null
  color?: string | null
  sort_order?: string
}

export class FolderRepository {
  constructor(private db: DatabaseAdapter) {}

  createFolder(params: CreateFolderParams): Folder {
    const id = params.id || `folder_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
    const now = Date.now()
    const folder: Folder = {
      id,
      parent_id: params.parent_id ?? null,
      root_id: params.root_id ?? null,
      relative_path: params.relative_path ?? null,
      fs_file_id: params.fs_file_id ?? null,
      name: params.name,
      icon: params.icon ?? null,
      color: params.color ?? null,
      sort_order: params.sort_order ?? 'a0',
      created_at: now,
      updated_at: now,
      deleted_at: null,
    }

    this.db.execute(
      `INSERT INTO folders (id, parent_id, root_id, relative_path, fs_file_id, name, icon, color, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        folder.id,
        folder.parent_id ?? null,
        folder.root_id ?? null,
        folder.relative_path ?? null,
        folder.fs_file_id ?? null,
        folder.name,
        folder.icon ?? null,
        folder.color ?? null,
        folder.sort_order,
        folder.created_at,
        folder.updated_at,
      ]
    )

    return folder
  }

  getFolder(id: string, includeTrashed = false): Folder | null {
    const sql = includeTrashed
      ? `SELECT id, parent_id, root_id, relative_path, fs_file_id, name, icon, color, sort_order, created_at, updated_at, deleted_at
         FROM folders WHERE id = ?`
      : `SELECT id, parent_id, root_id, relative_path, fs_file_id, name, icon, color, sort_order, created_at, updated_at, deleted_at
         FROM folders WHERE id = ? AND deleted_at IS NULL`
    return this.db.queryOne<Folder>(sql, [id])
  }

  getFolderByRootPath(rootId: string, relativePath: string, includeTrashed = false): Folder | null {
    const sql = includeTrashed
      ? `SELECT id, parent_id, root_id, relative_path, fs_file_id, name, icon, color, sort_order, created_at, updated_at, deleted_at
         FROM folders WHERE root_id = ? AND relative_path = ?`
      : `SELECT id, parent_id, root_id, relative_path, fs_file_id, name, icon, color, sort_order, created_at, updated_at, deleted_at
         FROM folders WHERE root_id = ? AND relative_path = ? AND deleted_at IS NULL`
    return this.db.queryOne<Folder>(sql, [rootId, relativePath])
  }

  getFolderByFsId(rootId: string, fsFileId: string, includeTrashed = false): Folder | null {
    const sql = includeTrashed
      ? `SELECT id, parent_id, root_id, relative_path, fs_file_id, name, icon, color, sort_order, created_at, updated_at, deleted_at
         FROM folders WHERE root_id = ? AND fs_file_id = ?`
      : `SELECT id, parent_id, root_id, relative_path, fs_file_id, name, icon, color, sort_order, created_at, updated_at, deleted_at
         FROM folders WHERE root_id = ? AND fs_file_id = ? AND deleted_at IS NULL`
    return this.db.queryOne<Folder>(sql, [rootId, fsFileId])
  }

  listFoldersByRoot(rootId: string, includeTrashed = false): Folder[] {
    const sql = includeTrashed
      ? `SELECT id, parent_id, root_id, relative_path, fs_file_id, name, icon, color, sort_order, created_at, updated_at, deleted_at
         FROM folders WHERE root_id = ? ORDER BY sort_order ASC, name ASC`
      : `SELECT id, parent_id, root_id, relative_path, fs_file_id, name, icon, color, sort_order, created_at, updated_at, deleted_at
         FROM folders WHERE root_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC, name ASC`
    return this.db.query<Folder>(sql, [rootId])
  }

  listFolders(includeTrashed = false): Folder[] {
    const sql = includeTrashed
      ? `SELECT id, parent_id, root_id, relative_path, fs_file_id, name, icon, color, sort_order, created_at, updated_at, deleted_at
         FROM folders ORDER BY sort_order ASC, name ASC`
      : `SELECT id, parent_id, root_id, relative_path, fs_file_id, name, icon, color, sort_order, created_at, updated_at, deleted_at
         FROM folders WHERE deleted_at IS NULL ORDER BY sort_order ASC, name ASC`
    return this.db.query<Folder>(sql)
  }

  listTrashedFolders(): Folder[] {
    return this.db.query<Folder>(
      `SELECT id, parent_id, root_id, relative_path, fs_file_id, name, icon, color, sort_order, created_at, updated_at, deleted_at
       FROM folders WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC`
    )
  }

  getFolderTree(): FolderTreeNode[] {
    const all = this.listFolders(false)
    const nodeMap = new Map<string, FolderTreeNode>()
    for (const folder of all) {
      nodeMap.set(folder.id, { folder, children: [] })
    }

    const roots: FolderTreeNode[] = []
    for (const folder of all) {
      const node = nodeMap.get(folder.id)!
      if (folder.parent_id && nodeMap.has(folder.parent_id)) {
        nodeMap.get(folder.parent_id)!.children.push(node)
      } else {
        roots.push(node)
      }
    }
    return roots
  }

  /**
   * Returns ancestor folder IDs ordered from root-most ancestor down to nearest parent.
   * Includes cycle detection so corrupted/cyclic parent_id chains cannot loop infinitely.
   */
  getAncestorFolderIds(folderId: string, options?: { includeSelf?: boolean }): string[] {
    const visited = new Set<string>()
    const chain: string[] = []
    let currentId: string | null = folderId

    while (currentId) {
      if (visited.has(currentId)) break
      visited.add(currentId)

      const row: { id: string; parent_id: string | null } | null = this.db.queryOne<{
        id: string
        parent_id: string | null
      }>(
        `SELECT id, parent_id FROM folders WHERE id = ? AND deleted_at IS NULL`,
        [currentId]
      )
      if (!row) break

      if (currentId !== folderId || options?.includeSelf) {
        chain.push(row.id)
      }
      currentId = row.parent_id ?? null
    }

    return chain.reverse()
  }

  getDescendantFolderIds(folderId: string): string[] {
    const rows = this.db.query<{ id: string }>(
      `WITH RECURSIVE descendants(id) AS (
         SELECT id FROM folders WHERE parent_id = ? AND deleted_at IS NULL
         UNION
         SELECT f.id FROM folders f
         JOIN descendants d ON f.parent_id = d.id
         WHERE f.deleted_at IS NULL
       )
       SELECT id FROM descendants`,
      [folderId]
    )
    return rows.map((r) => r.id)
  }

  updateFolder(
    id: string,
    updates: Partial<
      Pick<Folder, 'name' | 'icon' | 'color' | 'sort_order' | 'parent_id' | 'relative_path' | 'fs_file_id' | 'deleted_at'>
    >
  ): Folder | null {
    const existing = this.getFolder(id, true)
    if (!existing) return null

    if (updates.parent_id !== undefined && updates.parent_id !== null) {
      if (updates.parent_id === id) {
        throw new Error('不能将文件夹设为自身的父文件夹')
      }
      const descendants = new Set(this.getDescendantFolderIds(id))
      if (descendants.has(updates.parent_id)) {
        throw new Error('不能将文件夹移动到其子文件夹下')
      }
    }

    const now = Date.now()
    const next: Folder = {
      ...existing,
      name: updates.name ?? existing.name,
      icon: updates.icon !== undefined ? updates.icon : existing.icon,
      color: updates.color !== undefined ? updates.color : existing.color,
      sort_order: updates.sort_order ?? existing.sort_order,
      parent_id: updates.parent_id !== undefined ? updates.parent_id : existing.parent_id,
      relative_path: updates.relative_path !== undefined ? updates.relative_path : existing.relative_path,
      fs_file_id: updates.fs_file_id !== undefined ? updates.fs_file_id : existing.fs_file_id,
      deleted_at: updates.deleted_at !== undefined ? updates.deleted_at : existing.deleted_at,
      updated_at: now,
    }

    this.db.execute(
      `UPDATE folders SET name = ?, icon = ?, color = ?, sort_order = ?, parent_id = ?, relative_path = ?, fs_file_id = ?, deleted_at = ?, updated_at = ?
       WHERE id = ?`,
      [
        next.name,
        next.icon ?? null,
        next.color ?? null,
        next.sort_order,
        next.parent_id ?? null,
        next.relative_path ?? null,
        next.fs_file_id ?? null,
        next.deleted_at ?? null,
        now,
        id,
      ]
    )

    return next
  }

  moveFolder(id: string, newParentId: string | null, sortOrder?: string): Folder | null {
    return this.updateFolder(id, {
      parent_id: newParentId,
      ...(sortOrder !== undefined ? { sort_order: sortOrder } : {}),
    })
  }

  trashFolder(id: string): void {
    this.db.execute(`UPDATE folders SET deleted_at = ? WHERE id = ?`, [Date.now(), id])
  }

  restoreFolder(id: string): void {
    this.db.execute(`UPDATE folders SET deleted_at = NULL WHERE id = ?`, [id])
  }

  deleteFolder(id: string): void {
    this.db.execute(`DELETE FROM folders WHERE id = ?`, [id])
  }

  clearTrashFolders(): void {
    this.db.execute(`DELETE FROM folders WHERE deleted_at IS NOT NULL`)
  }
}
