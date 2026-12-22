import type { DatabaseAdapter } from '../adapter'
import type { Document, DocumentSortMode } from '../../types/domain'

export class DocumentRepository {
  constructor(private db: DatabaseAdapter) {}

  createDocument(params: {
    id: string
    title: string
    folder_id?: string | null
    sort_order?: string
  }): Document {
    const now = Date.now()
    const doc: Document = {
      id: params.id,
      title: params.title,
      folder_id: params.folder_id ?? null,
      sort_order: params.sort_order ?? 'a0',
      created_at: now,
      updated_at: now,
    }

    this.db.execute(
      `INSERT INTO documents (id, title, folder_id, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
      [doc.id, doc.title, doc.folder_id ?? null, doc.sort_order, doc.created_at, doc.updated_at]
    )

    return doc
  }

  getDocument(id: string, includeTrashed = false): Document | null {
    const sql = includeTrashed
      ? `SELECT id, title, folder_id, sort_order, sort_mode, manual_order_json, created_at, updated_at, deleted_at FROM documents WHERE id = ?`
      : `SELECT id, title, folder_id, sort_order, sort_mode, manual_order_json, created_at, updated_at, deleted_at FROM documents WHERE id = ? AND deleted_at IS NULL`
    return this.db.queryOne<Document>(sql, [id])
  }

  listDocuments(): Document[] {
    return this.db.query<Document>(
      `SELECT id, title, folder_id, sort_order, sort_mode, manual_order_json, created_at, updated_at, deleted_at
       FROM documents
       WHERE deleted_at IS NULL
       ORDER BY updated_at DESC`
    )
  }

  listDocumentsByFolder(folderId: string | null): Document[] {
    if (folderId === null) {
      return this.db.query<Document>(
        `SELECT id, title, folder_id, sort_order, sort_mode, manual_order_json, created_at, updated_at, deleted_at
         FROM documents
         WHERE deleted_at IS NULL AND folder_id IS NULL
         ORDER BY sort_order ASC, updated_at DESC`
      )
    }
    return this.db.query<Document>(
      `SELECT id, title, folder_id, sort_order, sort_mode, manual_order_json, created_at, updated_at, deleted_at
       FROM documents
       WHERE deleted_at IS NULL AND folder_id = ?
       ORDER BY sort_order ASC, updated_at DESC`,
      [folderId]
    )
  }

  listTrashedDocuments(): Document[] {
    return this.db.query<Document>(
      `SELECT id, title, folder_id, sort_order, sort_mode, manual_order_json, created_at, updated_at, deleted_at
       FROM documents
       WHERE deleted_at IS NOT NULL
       ORDER BY deleted_at DESC`
    )
  }

  trashDocument(id: string): void {
    this.db.execute(`UPDATE documents SET deleted_at = ? WHERE id = ?`, [Date.now(), id])
  }

  restoreDocument(id: string): void {
    this.db.execute(`UPDATE documents SET deleted_at = NULL WHERE id = ?`, [id])
  }

  updateDocument(
    id: string,
    updates: Partial<Pick<Document, 'title' | 'folder_id' | 'sort_order'>>
  ): Document | null {
    const existing = this.getDocument(id)
    if (!existing) return null

    const now = Date.now()
    const newTitle = updates.title ?? existing.title
    const newFolderId = updates.folder_id !== undefined ? updates.folder_id : (existing.folder_id ?? null)
    const newSortOrder = updates.sort_order ?? existing.sort_order ?? 'a0'

    this.db.execute(
      `UPDATE documents SET title = ?, folder_id = ?, sort_order = ?, updated_at = ? WHERE id = ?`,
      [newTitle, newFolderId, newSortOrder, now, id]
    )

    return {
      ...existing,
      title: newTitle,
      folder_id: newFolderId,
      sort_order: newSortOrder,
      updated_at: now,
    }
  }

  updateDocumentSortMode(
    id: string,
    sortMode: DocumentSortMode,
    manualOrderJson?: string | null
  ): Document | null {
    const existing = this.getDocument(id)
    if (!existing) return null

    const nextManualOrder =
      manualOrderJson !== undefined ? manualOrderJson : (existing.manual_order_json ?? null)
    const now = Date.now()
    this.db.execute(
      `UPDATE documents SET sort_mode = ?, manual_order_json = ?, updated_at = ? WHERE id = ?`,
      [sortMode, nextManualOrder, now, id]
    )
    return {
      ...existing,
      sort_mode: sortMode,
      manual_order_json: nextManualOrder,
      updated_at: now,
    }
  }

  moveDocumentToFolder(id: string, folderId: string | null, sortOrder?: string): Document | null {
    return this.updateDocument(id, {
      folder_id: folderId,
      ...(sortOrder !== undefined ? { sort_order: sortOrder } : {}),
    })
  }

  deleteDocument(id: string): void {
    this.db.execute(`DELETE FROM documents WHERE id = ?`, [id])
  }

  clearTrashDocuments(): void {
    this.db.execute(`DELETE FROM documents WHERE deleted_at IS NOT NULL`)
  }
}
