import type { DatabaseAdapter } from '../adapter'
import type { Block, BlockType } from '../../types/domain'

export interface CreateBlockParams {
  id: string
  document_id: string
  parent_block_id?: string | null
  type?: BlockType | string
  content_json: string
  content_text: string
  sort_order: string
}

export class BlockRepository {
  constructor(private db: DatabaseAdapter) {}

  createBlock(params: CreateBlockParams): Block {
    const now = Date.now()
    const block: Block = {
      id: params.id,
      document_id: params.document_id,
      parent_block_id: params.parent_block_id ?? null,
      type: params.type ?? 'paragraph',
      content_json: params.content_json,
      content_text: params.content_text,
      sort_order: params.sort_order,
      created_at: now,
      updated_at: now,
    }

    this.db.execute(
      `INSERT INTO blocks (id, document_id, parent_block_id, type, content_json, content_text, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        block.id,
        block.document_id,
        block.parent_block_id,
        block.type,
        block.content_json,
        block.content_text,
        block.sort_order,
        block.created_at,
        block.updated_at,
      ]
    )

    return block
  }

  getBlock(id: string): Block | null {
    return this.db.queryOne<Block>(
      `SELECT id, document_id, parent_block_id, type, content_json, content_text, sort_order, created_at, updated_at
       FROM blocks WHERE id = ?`,
      [id]
    )
  }

  getBlocksByDocument(documentId: string): Block[] {
    return this.db.query<Block>(
      `SELECT id, document_id, parent_block_id, type, content_json, content_text, sort_order, created_at, updated_at
       FROM blocks WHERE document_id = ? ORDER BY sort_order ASC`,
      [documentId]
    )
  }

  updateBlock(id: string, updates: Partial<Omit<Block, 'id' | 'document_id' | 'created_at'>>): Block | null {
    const existing = this.getBlock(id)
    if (!existing) return null

    const now = Date.now()
    const updated: Block = {
      ...existing,
      ...updates,
      updated_at: now,
    }

    this.db.execute(
      `UPDATE blocks SET parent_block_id = ?, type = ?, content_json = ?, content_text = ?, sort_order = ?, updated_at = ?
       WHERE id = ?`,
      [
        updated.parent_block_id,
        updated.type,
        updated.content_json,
        updated.content_text,
        updated.sort_order,
        now,
        id,
      ]
    )

    return updated
  }

  deleteBlock(id: string): void {
    this.db.execute(`DELETE FROM blocks WHERE id = ?`, [id])
  }
}
