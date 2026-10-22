import type { DatabaseAdapter } from '../adapter'
import type { Block } from '../../types/domain'

export interface QueryPropertyParams {
  tag_id: string
  property_id: string
  num_min?: number
  num_max?: number
  text_match?: string
}

export class QueryRepository {
  constructor(private db: DatabaseAdapter) {}

  queryBlocksByTag(tagId: string): Block[] {
    return this.db.query<Block>(
      `SELECT b.id, b.document_id, b.parent_block_id, b.type, b.content_json, b.content_text, b.sort_order, b.created_at, b.updated_at
       FROM blocks b
       JOIN block_tags bt ON b.id = bt.block_id
       WHERE bt.tag_id = ?
       ORDER BY b.updated_at DESC`,
      [tagId]
    )
  }

  queryBlocksByTagAndProperty(params: QueryPropertyParams): Block[] {
    let sql = `
      SELECT DISTINCT b.id, b.document_id, b.parent_block_id, b.type, b.content_json, b.content_text, b.sort_order, b.created_at, b.updated_at
      FROM blocks b
      JOIN block_tag_values btv ON b.id = btv.block_id
      WHERE btv.tag_id = ? AND btv.property_id = ?
    `
    const args: any[] = [params.tag_id, params.property_id]

    if (params.num_min !== undefined && params.num_max !== undefined) {
      // Overlapping range logic:
      // A block with [val_num_min, val_num_max] overlaps with query [num_min, num_max] if:
      // btv.val_num_min <= query.num_max AND btv.val_num_max >= query.num_min
      sql += ` AND btv.val_num_min <= ? AND btv.val_num_max >= ?`
      args.push(params.num_max, params.num_min)
    } else if (params.num_min !== undefined) {
      sql += ` AND btv.val_num_max >= ?`
      args.push(params.num_min)
    } else if (params.num_max !== undefined) {
      sql += ` AND btv.val_num_min <= ?`
      args.push(params.num_max)
    }

    if (params.text_match) {
      sql += ` AND btv.val_json LIKE ?`
      args.push(`%${params.text_match}%`)
    }

    sql += ` ORDER BY b.updated_at DESC`
    return this.db.query<Block>(sql, args)
  }

  searchFTS(keyword: string): Block[] {
    const trimmed = keyword.trim()
    if (!trimmed) return []

    // Search across content_text
    return this.db.query<Block>(
      `SELECT id, document_id, parent_block_id, type, content_json, content_text, sort_order, created_at, updated_at
       FROM blocks
       WHERE content_text LIKE ?
       ORDER BY updated_at DESC LIMIT 50`,
      [`%${trimmed}%`]
    )
  }

  findBacklinks(targetKey: string): Block[] {
    const trimmed = targetKey.trim()
    if (!trimmed) return []

    // Matches [[targetKey]] inside content_text
    return this.db.query<Block>(
      `SELECT id, document_id, parent_block_id, type, content_json, content_text, sort_order, created_at, updated_at
       FROM blocks
       WHERE content_text LIKE ?
       ORDER BY updated_at DESC`,
      [`%[[${trimmed}]]%`]
    )
  }
}
