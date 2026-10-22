import type { DatabaseAdapter } from '../adapter'
import type { Document } from '../../types/domain'

export class DocumentRepository {
  constructor(private db: DatabaseAdapter) {}

  createDocument(params: { id: string; title: string }): Document {
    const now = Date.now()
    const doc: Document = {
      id: params.id,
      title: params.title,
      created_at: now,
      updated_at: now,
    }

    this.db.execute(
      `INSERT INTO documents (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)`,
      [doc.id, doc.title, doc.created_at, doc.updated_at]
    )

    return doc
  }

  getDocument(id: string): Document | null {
    return this.db.queryOne<Document>(
      `SELECT id, title, created_at, updated_at FROM documents WHERE id = ?`,
      [id]
    )
  }

  listDocuments(): Document[] {
    return this.db.query<Document>(
      `SELECT id, title, created_at, updated_at FROM documents ORDER BY updated_at DESC`
    )
  }

  updateDocument(id: string, updates: Partial<Pick<Document, 'title'>>): Document | null {
    const existing = this.getDocument(id)
    if (!existing) return null

    const now = Date.now()
    const newTitle = updates.title ?? existing.title

    this.db.execute(
      `UPDATE documents SET title = ?, updated_at = ? WHERE id = ?`,
      [newTitle, now, id]
    )

    return { ...existing, title: newTitle, updated_at: now }
  }

  deleteDocument(id: string): void {
    this.db.execute(`DELETE FROM documents WHERE id = ?`, [id])
  }
}
