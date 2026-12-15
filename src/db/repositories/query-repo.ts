import type { DatabaseAdapter } from '../adapter'
import type { Block, TagPreset } from '../../types/domain'

export interface QueryPropertyParams {
  tag_id?: string
  include_descendants?: boolean
  property_id: string
  num_min?: number
  num_max?: number
  text_match?: string
  exact_val?: string
}

export class QueryRepository {
  constructor(private db: DatabaseAdapter) {}

  /**
   * Traverse descendant tags recursively (children, grandchildren, etc.)
   */
  getDescendantTagIds(tagId: string): string[] {
    const visited = new Set<string>()
    const queue = [tagId]

    while (queue.length > 0) {
      const current = queue.shift()!
      const rows = this.db.query<{ target_tag_id: string }>(
        `SELECT r.target_tag_id
         FROM tag_relations r
         JOIN tags t ON r.target_tag_id = t.id
         WHERE r.source_tag_id = ? AND r.relation_name = 'parent_category' AND t.deleted_at IS NULL`,
        [current]
      )
      for (const row of rows) {
        if (!visited.has(row.target_tag_id)) {
          visited.add(row.target_tag_id)
          queue.push(row.target_tag_id)
        }
      }
    }

    return Array.from(visited)
  }

  queryBlocksByTag(tagId: string, textMatch?: string, includeDescendants: boolean = true): Block[] {
    const targetTagIds = [tagId]
    if (includeDescendants) {
      targetTagIds.push(...this.getDescendantTagIds(tagId))
    }

    const placeholders = targetTagIds.map(() => '?').join(',')
    let sql = `
      SELECT DISTINCT b.id, b.document_id, b.parent_block_id, b.type, b.content_json, b.content_text, b.sort_order, b.created_at, b.updated_at
      FROM blocks b
      JOIN documents d ON b.document_id = d.id
      JOIN block_tags bt ON b.id = bt.block_id
      JOIN tags t ON bt.tag_id = t.id
      WHERE bt.tag_id IN (${placeholders}) AND d.deleted_at IS NULL AND t.deleted_at IS NULL
    `
    const args: any[] = [...targetTagIds]
    if (textMatch) {
      sql += ` AND b.content_text LIKE ?`
      args.push(`%${textMatch}%`)
    }
    sql += ` ORDER BY b.updated_at DESC`
    return this.db.query<Block>(sql, args)
  }

  queryBlocksByPreset(
    preset: TagPreset,
    extraParams?: { property_id?: string; num_min?: number; num_max?: number; text_match?: string; exact_val?: string }
  ): Block[] {
    let sql = `
      SELECT DISTINCT b.id, b.document_id, b.parent_block_id, b.type, b.content_json, b.content_text, b.sort_order, b.created_at, b.updated_at
      FROM blocks b
      JOIN documents d ON b.document_id = d.id
      JOIN block_tags bt ON b.id = bt.block_id
      JOIN tags t ON bt.tag_id = t.id
      WHERE bt.tag_id = ? AND d.deleted_at IS NULL AND t.deleted_at IS NULL
    `
    const args: any[] = [preset.tag_id]

    const activeEntries = Object.entries(preset.preset_values || {}).filter(
      ([, val]) => val !== undefined && val !== null && val !== ''
    )

    if (activeEntries.length === 0) {
      sql += ` AND bt.preset_id = ?`
      args.push(preset.id)
    } else {
      const attrConditions: string[] = []
      const attrArgs: any[] = []
      for (const [propId, val] of activeEntries) {
        const valStr = JSON.stringify(val)
        const rawStr = String(val)
        attrConditions.push(`EXISTS (
          SELECT 1 FROM block_tag_values btv
          WHERE btv.block_id = b.id AND btv.tag_id = ? AND btv.instance_id = bt.instance_id AND btv.property_id = ?
          AND (btv.val_json = ? OR btv.val_json LIKE ?)
        )`)
        attrArgs.push(preset.tag_id, propId, valStr, `%${rawStr}%`)
      }
      sql += ` AND (bt.preset_id = ? OR (${attrConditions.join(' AND ')}))`
      args.push(preset.id, ...attrArgs)
    }

    if (extraParams?.property_id) {
      sql += ` AND EXISTS (
        SELECT 1 FROM block_tag_values btv_extra
        WHERE btv_extra.block_id = b.id AND btv_extra.property_id = ?
      `
      args.push(extraParams.property_id)
      if (extraParams.num_min !== undefined && extraParams.num_max !== undefined) {
        sql += ` AND btv_extra.val_num_min <= ? AND btv_extra.val_num_max >= ?`
        args.push(extraParams.num_max, extraParams.num_min)
      } else if (extraParams.num_min !== undefined) {
        sql += ` AND btv_extra.val_num_max >= ?`
        args.push(extraParams.num_min)
      } else if (extraParams.num_max !== undefined) {
        sql += ` AND btv_extra.val_num_min <= ?`
        args.push(extraParams.num_max)
      }
      if (extraParams.text_match) {
        sql += ` AND btv_extra.val_json LIKE ?`
        args.push(`%${extraParams.text_match}%`)
      }
      if (extraParams.exact_val !== undefined && extraParams.exact_val !== '') {
        const exactStr = JSON.stringify(extraParams.exact_val)
        const rawStr = String(extraParams.exact_val)
        sql += ` AND (
          btv_extra.val_json = ? OR
          btv_extra.val_json = ? OR
          btv_extra.val_json LIKE ? OR
          btv_extra.val_json LIKE ?
        )`
        args.push(exactStr, rawStr, `%"${rawStr}"%`, `%"value":"${rawStr}"%`)
      }
      sql += ` )`
    }

    sql += ` ORDER BY b.updated_at DESC`
    return this.db.query<Block>(sql, args)
  }

  queryBlocksByTagAndProperty(params: QueryPropertyParams): Block[] {
    let sql = `
      SELECT DISTINCT b.id, b.document_id, b.parent_block_id, b.type, b.content_json, b.content_text, b.sort_order, b.created_at, b.updated_at
      FROM blocks b
      JOIN documents d ON b.document_id = d.id
      JOIN block_tag_values btv ON b.id = btv.block_id
      JOIN properties p ON btv.property_id = p.id
      LEFT JOIN tags t ON btv.tag_id = t.id
      WHERE btv.property_id = ? AND d.deleted_at IS NULL AND (t.deleted_at IS NULL OR btv.tag_id IS NULL)
    `
    const args: any[] = [params.property_id]
    if (params.tag_id) {
      const targetTagIds = [params.tag_id]
      if (params.include_descendants ?? true) {
        targetTagIds.push(...this.getDescendantTagIds(params.tag_id))
      }
      const placeholders = targetTagIds.map(() => '?').join(',')
      sql += ` AND btv.tag_id IN (${placeholders})`
      args.push(...targetTagIds)
    }

    if (params.num_min !== undefined && params.num_max !== undefined) {
      // Overlapping range logic:
      sql += ` AND btv.val_num_min <= ? AND btv.val_num_max >= ?`
      args.push(params.num_max, params.num_min)
    } else if (params.num_min !== undefined) {
      sql += ` AND btv.val_num_max >= ?`
      args.push(params.num_min)
    } else if (params.num_max !== undefined) {
      sql += ` AND btv.val_num_min <= ?`
      args.push(params.num_max)
    }

    if (params.exact_val !== undefined && params.exact_val !== '') {
      const exactStr = JSON.stringify(params.exact_val)
      const rawStr = String(params.exact_val)
      sql += ` AND (
        btv.val_json = ? OR
        btv.val_json = ? OR
        btv.val_json LIKE ? OR
        btv.val_json LIKE ?
      )`
      args.push(exactStr, rawStr, `%"${rawStr}"%`, `%"value":"${rawStr}"%`)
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

    // Search across content_text of non-deleted documents
    return this.db.query<Block>(
      `SELECT b.id, b.document_id, b.parent_block_id, b.type, b.content_json, b.content_text, b.sort_order, b.created_at, b.updated_at
       FROM blocks b
       JOIN documents d ON b.document_id = d.id
       WHERE b.content_text LIKE ? AND d.deleted_at IS NULL
       ORDER BY b.updated_at DESC LIMIT 50`,
      [`%${trimmed}%`]
    )
  }

  findTagReferences(
    tagId: string,
    tagName?: string
  ): (Block & {
    refType?: 'wikilink' | 'tag_ref' | 'preset_ref'
    refPropertyName?: string
    refTagName?: string
    refPresetName?: string
  })[] {
    const rawTagId = tagId.trim()
    if (!rawTagId && !tagName) return []

    const exactTagStr = JSON.stringify(rawTagId)
    const exactTagRaw = rawTagId
    const nameExactStr = tagName ? JSON.stringify(tagName.trim()) : ''
    const nameExactRaw = tagName ? tagName.trim() : ''

    const sql = `
      SELECT DISTINCT b.id, b.document_id, b.parent_block_id, b.type, b.content_json, b.content_text, b.sort_order, b.created_at, b.updated_at,
             p.name as refPropertyName,
             t.name as refTagName,
             btv.val_json
      FROM blocks b
      JOIN documents d ON b.document_id = d.id
      JOIN block_tag_values btv ON b.id = btv.block_id
      JOIN properties p ON btv.property_id = p.id
      LEFT JOIN tags t ON btv.tag_id = t.id
      WHERE d.deleted_at IS NULL
        AND (
          btv.val_json = ? OR
          btv.val_json = ? OR
          btv.val_json LIKE ? OR
          btv.val_json LIKE ? OR
          (? != '' AND (btv.val_json = ? OR btv.val_json = ? OR btv.val_json LIKE ?))
        )
      ORDER BY b.updated_at DESC
    `

    const rows = this.db.query<Block & { refPropertyName?: string; refTagName?: string; val_json?: string }>(sql, [
      exactTagStr,
      exactTagRaw,
      `%"tag_id":"${exactTagRaw}"%`,
      `%"${exactTagRaw}"%`,
      nameExactRaw,
      nameExactStr,
      nameExactRaw,
      `%"value":"${nameExactRaw}"%`,
    ])

    return rows.map((r) => {
      let refPresetName: string | undefined = undefined
      if (r.val_json) {
        try {
          const parsed = JSON.parse(r.val_json)
          if (typeof parsed === 'object' && parsed !== null) {
            if (parsed.preset_id || parsed.name) {
              refPresetName = parsed.name || parsed.preset_id
            }
          }
        } catch {}
      }
      return {
        id: r.id,
        document_id: r.document_id,
        parent_block_id: r.parent_block_id,
        type: r.type,
        content_json: r.content_json,
        content_text: r.content_text,
        sort_order: r.sort_order,
        created_at: r.created_at,
        updated_at: r.updated_at,
        refPropertyName: r.refPropertyName,
        refTagName: r.refTagName,
        refPresetName,
        refType: refPresetName ? ('preset_ref' as const) : ('tag_ref' as const),
      }
    })
  }

  findPresetReferences(
    presetId: string,
    presetName?: string
  ): (Block & {
    refType?: 'wikilink' | 'tag_ref' | 'preset_ref'
    refPropertyName?: string
    refTagName?: string
    refPresetName?: string
  })[] {
    const rawId = presetId.trim()
    if (!rawId && !presetName) return []

    const exactIdStr = JSON.stringify(rawId)
    const exactIdRaw = rawId
    const nameExactStr = presetName ? JSON.stringify(presetName.trim()) : ''
    const nameExactRaw = presetName ? presetName.trim() : ''

    const sql = `
      SELECT DISTINCT b.id, b.document_id, b.parent_block_id, b.type, b.content_json, b.content_text, b.sort_order, b.created_at, b.updated_at,
             p.name as refPropertyName,
             t.name as refTagName,
             btv.val_json
      FROM blocks b
      JOIN documents d ON b.document_id = d.id
      JOIN block_tag_values btv ON b.id = btv.block_id
      JOIN properties p ON btv.property_id = p.id
      LEFT JOIN tags t ON btv.tag_id = t.id
      WHERE d.deleted_at IS NULL
        AND (
          btv.val_json LIKE ? OR
          btv.val_json LIKE ? OR
          btv.val_json = ? OR
          btv.val_json = ? OR
          (? != '' AND (btv.val_json LIKE ? OR btv.val_json LIKE ? OR btv.val_json = ? OR btv.val_json = ?))
        )
      ORDER BY b.updated_at DESC
    `

    const rows = this.db.query<Block & { refPropertyName?: string; refTagName?: string; val_json?: string }>(sql, [
      `%"preset_id":"${exactIdRaw}"%`,
      `%"${exactIdRaw}"%`,
      exactIdStr,
      exactIdRaw,
      nameExactRaw,
      `%"name":"${nameExactRaw}"%`,
      `%"${nameExactRaw}"%`,
      nameExactStr,
      nameExactRaw,
    ])

    return rows.map((r) => {
      let refPresetName: string | undefined = presetName || rawId
      if (r.val_json) {
        try {
          const parsed = JSON.parse(r.val_json)
          if (typeof parsed === 'object' && parsed !== null && parsed.name) {
            refPresetName = parsed.name
          }
        } catch {}
      }
      return {
        id: r.id,
        document_id: r.document_id,
        parent_block_id: r.parent_block_id,
        type: r.type,
        content_json: r.content_json,
        content_text: r.content_text,
        sort_order: r.sort_order,
        created_at: r.created_at,
        updated_at: r.updated_at,
        refPropertyName: r.refPropertyName,
        refTagName: r.refTagName,
        refPresetName,
        refType: 'preset_ref' as const,
      }
    })
  }

  findBacklinks(
    targetKey: string,
    tagId?: string,
    presetId?: string
  ): (Block & {
    refType?: 'wikilink' | 'tag_ref' | 'preset_ref'
    refPropertyName?: string
    refTagName?: string
    refPresetName?: string
  })[] {
    const trimmed = targetKey.trim()
    if (!trimmed && !tagId && !presetId) return []

    // 1. Text wikilinks: [[targetKey]]
    const wikilinkBlocks = trimmed
      ? this.db.query<Block>(
          `SELECT b.id, b.document_id, b.parent_block_id, b.type, b.content_json, b.content_text, b.sort_order, b.created_at, b.updated_at
           FROM blocks b
           JOIN documents d ON b.document_id = d.id
           WHERE b.content_text LIKE ? AND d.deleted_at IS NULL
           ORDER BY b.updated_at DESC`,
          [`%[[${trimmed}]]%`]
        ).map((b) => ({ ...b, refType: 'wikilink' as const }))
      : []

    // 2. Preset references
    const presetRefBlocks = presetId ? this.findPresetReferences(presetId, trimmed) : []

    // 3. Property-level tag references
    const effectiveTagId = tagId || trimmed
    const tagRefBlocks = this.findTagReferences(effectiveTagId, trimmed)

    // Deduplicate blocks
    const seenIds = new Set<string>()
    const combined: (Block & {
      refType?: 'wikilink' | 'tag_ref' | 'preset_ref'
      refPropertyName?: string
      refTagName?: string
      refPresetName?: string
    })[] = []

    for (const b of [...presetRefBlocks, ...tagRefBlocks, ...wikilinkBlocks]) {
      if (!seenIds.has(b.id)) {
        seenIds.add(b.id)
        combined.push(b)
      }
    }

    return combined
  }
}
