import type { DatabaseAdapter } from '../adapter'
import type {
  Asset,
  Block,
  Document,
  EntityType,
  Folder,
  SyncGroupReference,
  TagPreset,
} from '../../types/domain'
import type { TagSchemaCache } from '../../services/tag-schema-cache'

export interface QueryPropertyParams {
  tag_id?: string
  include_descendants?: boolean
  property_id: string
  num_min?: number
  num_max?: number
  text_match?: string
  exact_val?: string
}

export type QueryMatchType = 'direct' | 'inherited'

export interface QueryEntitiesParams {
  tagId?: string
  includeTagDescendants?: boolean
  propertyId?: string
  numMin?: number
  numMax?: number
  textMatch?: string
  exactVal?: string
  entityTypes?: EntityType[]
  includeInherited?: boolean
}

export interface EntityQueryResult {
  entityType: EntityType
  entityId: string
  matchType: QueryMatchType
  title: string
  subtitle?: string
  documentId?: string
  folderId?: string | null
  updatedAt: number
  syncGroupId?: string | null
  syncReferences?: SyncGroupReference[]
  block?: Block
  document?: Document
  folder?: Folder
  asset?: Asset
}

export class QueryRepository {
  constructor(private db: DatabaseAdapter, private schemaCache?: TagSchemaCache) {}

  /**
   * Traverse descendant tags recursively (children, grandchildren, etc.)
   * Uses TagSchemaCache when available.
   */
  getDescendantTagIds(tagId: string): string[] {
    if (this.schemaCache) {
      return this.schemaCache.getDescendantTagIds(tagId)
    }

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

  /**
   * Polymorphic entity query supporting `entityTypes` (`folder | document | block | asset`),
   * Tag taxonomy expansion (`TagSchemaCache`), and spatial inheritance (`WITH RECURSIVE` CTEs).
   */
  queryEntities(params: QueryEntitiesParams): EntityQueryResult[] {
    const requestedTypes: EntityType[] =
      params.entityTypes && params.entityTypes.length > 0
        ? Array.from(new Set(params.entityTypes))
        : ['block']

    const includeTagDescendants = params.includeTagDescendants ?? true
    const includeInherited = params.includeInherited ?? false

    let targetTagIds: string[] | null = null
    if (params.tagId) {
      targetTagIds = [
        params.tagId,
        ...(includeTagDescendants ? this.getDescendantTagIds(params.tagId) : []),
      ]
    }

    if (!targetTagIds && !params.propertyId) {
      return []
    }

    const typePlaceholders = requestedTypes.map(() => '?').join(',')

    const ctes = `
      WITH RECURSIVE
      folder_ancestors(folder_id, ancestor_id, depth, path) AS (
        SELECT id, id, 0, ',' || id || ','
        FROM folders
        WHERE deleted_at IS NULL
        UNION ALL
        SELECT fa.folder_id, p.id, fa.depth + 1, fa.path || p.id || ','
        FROM folder_ancestors fa
        JOIN folders cur ON fa.ancestor_id = cur.id
        JOIN folders p ON cur.parent_id = p.id
        WHERE p.deleted_at IS NULL
          AND fa.depth < 32
          AND instr(fa.path, ',' || p.id || ',') = 0
      ),
      block_ancestors(block_id, document_id, ancestor_block_id, depth, path) AS (
        SELECT b.id, b.document_id, b.id, 0, ',' || b.id || ','
        FROM blocks b
        JOIN documents d ON b.document_id = d.id
        WHERE d.deleted_at IS NULL AND b.deleted_at IS NULL
        UNION ALL
        SELECT ba.block_id, ba.document_id, p.id, ba.depth + 1, ba.path || p.id || ','
        FROM block_ancestors ba
        JOIN blocks cur ON ba.ancestor_block_id = cur.id
        JOIN blocks p ON cur.parent_block_id = p.id
        WHERE p.deleted_at IS NULL
          AND ba.depth < 32
          AND instr(ba.path, ',' || p.id || ',') = 0
      ),
      target_entities(target_type, target_id, updated_at) AS (
        SELECT 'folder', id, updated_at FROM folders WHERE deleted_at IS NULL
        UNION ALL
        SELECT 'document', id, updated_at FROM documents WHERE deleted_at IS NULL
        UNION ALL
        SELECT 'block', b.id, b.updated_at FROM blocks b JOIN documents d ON b.document_id = d.id WHERE d.deleted_at IS NULL AND b.deleted_at IS NULL
        UNION ALL
        SELECT 'asset', id, updated_at FROM assets WHERE deleted_at IS NULL
      ),
      entity_sources(target_type, target_id, source_type, source_id, depth_rank) AS (
        SELECT target_type, target_id, target_type, target_id, 0
        FROM target_entities
        ${
          includeInherited
            ? `
        UNION ALL
        SELECT 'folder', fa.folder_id, 'folder', fa.ancestor_id, fa.depth
        FROM folder_ancestors fa
        WHERE fa.depth > 0
        UNION ALL
        SELECT 'document', d.id, 'folder', fa.ancestor_id, fa.depth + 1
        FROM documents d
        JOIN folder_ancestors fa ON d.folder_id = fa.folder_id
        WHERE d.deleted_at IS NULL
        UNION ALL
        SELECT 'asset', a.id, 'folder', fa.ancestor_id, fa.depth + 1
        FROM assets a
        JOIN folder_ancestors fa ON a.folder_id = fa.folder_id
        WHERE a.deleted_at IS NULL
        UNION ALL
        SELECT 'block', ba.block_id, 'block', ba.ancestor_block_id, ba.depth
        FROM block_ancestors ba
        WHERE ba.depth > 0
        UNION ALL
        SELECT 'block', ba.block_id, 'document', ba.document_id, ba.depth + 100
        FROM block_ancestors ba
        WHERE ba.depth = 0
        UNION ALL
        SELECT 'block', ba.block_id, 'folder', fa.ancestor_id, fa.depth + 101
        FROM block_ancestors ba
        JOIN documents d ON ba.document_id = d.id
        JOIN folder_ancestors fa ON d.folder_id = fa.folder_id
        WHERE ba.depth = 0 AND d.deleted_at IS NULL
        `
            : ''
        }
      )
    `

    let matchedRows: Array<{ entity_type: EntityType; entity_id: string; min_rank: number }> = []

    if (params.propertyId) {
      const tagFilterSql = targetTagIds
        ? `AND etv.tag_id IN (${targetTagIds.map(() => '?').join(',')})`
        : ''
      const tagFilterArgs = targetTagIds ? [...targetTagIds] : []

      const valueConditions: string[] = []
      const valueArgs: any[] = []

      if (params.numMin !== undefined && params.numMax !== undefined) {
        valueConditions.push(`eff.val_num_min <= ? AND eff.val_num_max >= ?`)
        valueArgs.push(params.numMax, params.numMin)
      } else if (params.numMin !== undefined) {
        valueConditions.push(`eff.val_num_max >= ?`)
        valueArgs.push(params.numMin)
      } else if (params.numMax !== undefined) {
        valueConditions.push(`eff.val_num_min <= ?`)
        valueArgs.push(params.numMax)
      }

      if (params.exactVal !== undefined && params.exactVal !== '') {
        const exactStr = JSON.stringify(params.exactVal)
        const rawStr = String(params.exactVal)
        valueConditions.push(`(
          eff.val_json = ? OR
          eff.val_json = ? OR
          eff.val_json LIKE ? OR
          eff.val_json LIKE ?
        )`)
        valueArgs.push(exactStr, rawStr, `%"${rawStr}"%`, `%"value":"${rawStr}"%`)
      }

      if (params.textMatch) {
        valueConditions.push(`eff.val_json LIKE ?`)
        valueArgs.push(`%${params.textMatch}%`)
      }

      const valueWhereSql = valueConditions.length > 0 ? `AND ${valueConditions.join(' AND ')}` : ''

      const sql = `
        ${ctes},
        effective_prop_values AS (
          SELECT
            es.target_type AS entity_type,
            es.target_id AS entity_id,
            es.depth_rank,
            etv.val_json,
            etv.val_num_min,
            etv.val_num_max,
            ROW_NUMBER() OVER (
              PARTITION BY es.target_type, es.target_id, etv.tag_id, etv.instance_id, etv.property_id
              ORDER BY es.depth_rank ASC
            ) AS rn
          FROM entity_sources es
          JOIN entity_tag_values etv
            ON etv.entity_type = es.source_type AND etv.entity_id = es.source_id
          JOIN properties p ON etv.property_id = p.id
          LEFT JOIN tags t ON etv.tag_id = t.id
          WHERE es.target_type IN (${typePlaceholders})
            AND etv.property_id = ?
            AND p.deleted_at IS NULL
            AND (t.deleted_at IS NULL OR etv.tag_id IS NULL)
            ${tagFilterSql}
        )
        SELECT
          eff.entity_type,
          eff.entity_id,
          MIN(eff.depth_rank) AS min_rank
        FROM effective_prop_values eff
        JOIN target_entities te ON te.target_type = eff.entity_type AND te.target_id = eff.entity_id
        WHERE eff.rn = 1
          ${valueWhereSql}
        GROUP BY eff.entity_type, eff.entity_id
        ORDER BY MAX(te.updated_at) DESC
      `

      matchedRows = this.db.query<{ entity_type: EntityType; entity_id: string; min_rank: number }>(sql, [
        ...requestedTypes,
        params.propertyId,
        ...tagFilterArgs,
        ...valueArgs,
      ])
    } else if (targetTagIds) {
      const tagPlaceholders = targetTagIds.map(() => '?').join(',')
      const sql = `
        ${ctes}
        SELECT
          es.target_type AS entity_type,
          es.target_id AS entity_id,
          MIN(es.depth_rank) AS min_rank
        FROM entity_sources es
        JOIN target_entities te ON te.target_type = es.target_type AND te.target_id = es.target_id
        JOIN entity_tags et ON et.entity_type = es.source_type AND et.entity_id = es.source_id
        JOIN tags t ON et.tag_id = t.id
        WHERE es.target_type IN (${typePlaceholders})
          AND et.tag_id IN (${tagPlaceholders})
          AND t.deleted_at IS NULL
        GROUP BY es.target_type, es.target_id
        ORDER BY MAX(te.updated_at) DESC
      `
      matchedRows = this.db.query<{ entity_type: EntityType; entity_id: string; min_rank: number }>(sql, [
        ...requestedTypes,
        ...targetTagIds,
      ])
    }

    if (matchedRows.length === 0) return []

    const idsByType: Record<EntityType, string[]> = {
      folder: [],
      document: [],
      block: [],
      asset: [],
      tag: [],
      preset: [],
    }
    for (const r of matchedRows) {
      idsByType[r.entity_type].push(r.entity_id)
    }

    const folderMap = new Map<string, Folder>()
    if (idsByType.folder.length > 0) {
      const ph = idsByType.folder.map(() => '?').join(',')
      for (const f of this.db.query<Folder>(
        `SELECT * FROM folders WHERE id IN (${ph}) AND deleted_at IS NULL`,
        idsByType.folder
      )) {
        folderMap.set(f.id, f)
      }
    }

    const docMap = new Map<string, Document>()
    if (idsByType.document.length > 0) {
      const ph = idsByType.document.map(() => '?').join(',')
      for (const d of this.db.query<Document>(
        `SELECT id, title, folder_id, sort_order, created_at, updated_at, deleted_at FROM documents WHERE id IN (${ph}) AND deleted_at IS NULL`,
        idsByType.document
      )) {
        docMap.set(d.id, d)
      }
    }

    const blockMap = new Map<string, Block>()
    if (idsByType.block.length > 0) {
      const ph = idsByType.block.map(() => '?').join(',')
      for (const b of this.db.query<Block>(
        `SELECT id, document_id, parent_block_id, sync_group_id, type, content_json, content_text, sort_order, created_at, updated_at
         FROM blocks WHERE id IN (${ph}) AND deleted_at IS NULL`,
        idsByType.block
      )) {
        blockMap.set(b.id, b)
      }
    }

    const assetMap = new Map<string, Asset>()
    if (idsByType.asset.length > 0) {
      const ph = idsByType.asset.map(() => '?').join(',')
      for (const a of this.db.query<Asset>(
        `SELECT * FROM assets WHERE id IN (${ph}) AND deleted_at IS NULL`,
        idsByType.asset
      )) {
        assetMap.set(a.id, a)
      }
    }

    const trimmedText = !params.propertyId && params.textMatch ? params.textMatch.trim().toLowerCase() : ''
    const results: EntityQueryResult[] = []
    const syncGroupResultIndex = new Map<string, number>()

    for (const row of matchedRows) {
      const matchType: QueryMatchType = row.min_rank === 0 ? 'direct' : 'inherited'

      if (row.entity_type === 'folder') {
        const folder = folderMap.get(row.entity_id)
        if (!folder) continue
        if (trimmedText && !folder.name.toLowerCase().includes(trimmedText)) continue
        results.push({
          entityType: 'folder',
          entityId: folder.id,
          matchType,
          title: folder.name,
          subtitle: folder.relative_path ?? undefined,
          folderId: folder.parent_id ?? null,
          updatedAt: folder.updated_at,
          folder,
        })
      } else if (row.entity_type === 'document') {
        const doc = docMap.get(row.entity_id)
        if (!doc) continue
        if (trimmedText && !doc.title.toLowerCase().includes(trimmedText)) continue
        results.push({
          entityType: 'document',
          entityId: doc.id,
          matchType,
          title: doc.title,
          documentId: doc.id,
          folderId: doc.folder_id ?? null,
          updatedAt: doc.updated_at,
          document: doc,
        })
      } else if (row.entity_type === 'block') {
        const block = blockMap.get(row.entity_id)
        if (!block) continue
        if (trimmedText && !block.content_text.toLowerCase().includes(trimmedText)) continue
        const syncGroupId = block.sync_group_id ?? null
        if (syncGroupId && syncGroupResultIndex.has(syncGroupId)) {
          const existingIdx = syncGroupResultIndex.get(syncGroupId)!
          if (results[existingIdx].matchType === 'inherited' && matchType === 'direct') {
            results[existingIdx].matchType = 'direct'
          }
          continue
        }
        const entry: EntityQueryResult = {
          entityType: 'block',
          entityId: block.id,
          matchType,
          title: block.content_text || '(空内容块)',
          documentId: block.document_id,
          updatedAt: block.updated_at,
          ...(syncGroupId ? { syncGroupId } : {}),
          block,
        }
        if (syncGroupId) {
          syncGroupResultIndex.set(syncGroupId, results.length)
        }
        results.push(entry)
      } else if (row.entity_type === 'asset') {
        const asset = assetMap.get(row.entity_id)
        if (!asset) continue
        if (
          trimmedText &&
          !asset.original_name.toLowerCase().includes(trimmedText) &&
          !asset.annotation.toLowerCase().includes(trimmedText)
        ) {
          continue
        }
        results.push({
          entityType: 'asset',
          entityId: asset.id,
          matchType,
          title: asset.original_name,
          subtitle: asset.relative_path,
          folderId: asset.folder_id ?? null,
          updatedAt: asset.updated_at,
          asset,
        })
      }
    }

    // Batch-attach all referencing documents for deduplicated synced box results
    const syncIds = Array.from(syncGroupResultIndex.keys())
    if (syncIds.length > 0) {
      const ph = syncIds.map(() => '?').join(',')
      const refRows = this.db.query<{
        sync_group_id: string
        block_id: string
        document_id: string
        document_title: string
      }>(
        `SELECT b.sync_group_id, b.id AS block_id, b.document_id, d.title AS document_title
         FROM blocks b
         JOIN documents d ON b.document_id = d.id
         WHERE b.sync_group_id IN (${ph}) AND b.deleted_at IS NULL AND d.deleted_at IS NULL
         ORDER BY d.updated_at DESC, b.sort_order ASC`,
        syncIds
      )
      const refMap = new Map<string, SyncGroupReference[]>()
      for (const r of refRows) {
        const list = refMap.get(r.sync_group_id) || []
        list.push({
          blockId: r.block_id,
          documentId: r.document_id,
          documentTitle: r.document_title,
        })
        refMap.set(r.sync_group_id, list)
      }
      for (const [sgId, idx] of syncGroupResultIndex.entries()) {
        results[idx].syncReferences = refMap.get(sgId) || []
      }
    }

    return results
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
      JOIN entity_tags et ON et.entity_type = 'block' AND b.id = et.entity_id
      JOIN tags t ON et.tag_id = t.id
      WHERE et.tag_id IN (${placeholders}) AND d.deleted_at IS NULL AND b.deleted_at IS NULL AND t.deleted_at IS NULL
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
    extraParams?: { property_id?: string; num_min?: number; num_max?: number; text_match?: string; exact_val?: string },
    options?: { includeDescendants?: boolean }
  ): Block[] {
    const includeDescendants = options?.includeDescendants ?? true
    const targetTagIds = includeDescendants
      ? [preset.tag_id, ...this.getDescendantTagIds(preset.tag_id)]
      : [preset.tag_id]
    const tagPlaceholders = targetTagIds.map(() => '?').join(',')

    let sql = `
      SELECT DISTINCT b.id, b.document_id, b.parent_block_id, b.type, b.content_json, b.content_text, b.sort_order, b.effective_at, b.effective_at_has_time, b.created_at, b.updated_at
      FROM blocks b
      JOIN documents d ON b.document_id = d.id
      JOIN entity_tags et ON et.entity_type = 'block' AND b.id = et.entity_id
      JOIN tags t ON et.tag_id = t.id
      WHERE et.tag_id IN (${tagPlaceholders}) AND d.deleted_at IS NULL AND b.deleted_at IS NULL AND t.deleted_at IS NULL
    `
    const args: any[] = [...targetTagIds]

    const activeEntries = Object.entries(preset.preset_values || {}).filter(
      ([, val]) => val !== undefined && val !== null && val !== ''
    )

    const buildExactValueClause = (col: string, val: unknown): { clause: string; params: any[] } => {
      const jsonVal = JSON.stringify(val)
      const strVal = String(val)
      const strJson = JSON.stringify(strVal)
      const clauses = [`${col} = ?`]
      const params: any[] = [jsonVal]
      if (strJson !== jsonVal) {
        clauses.push(`${col} = ?`)
        params.push(strJson)
      }
      if (typeof val === 'string' && val.trim() !== '' && Number.isFinite(Number(val))) {
        const numJson = JSON.stringify(Number(val))
        if (numJson !== jsonVal && numJson !== strJson) {
          clauses.push(`${col} = ?`)
          params.push(numJson)
        }
      }
      if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
        const sqliteScalar = typeof val === 'boolean' ? (val ? 1 : 0) : val
        clauses.push(
          `(json_valid(${col}) AND json_type(${col}) = 'array' AND EXISTS (SELECT 1 FROM json_each(${col}) WHERE json_each.value = ? OR CAST(json_each.value AS TEXT) = ?))`
        )
        params.push(sqliteScalar, strVal)
      }
      return { clause: `(${clauses.join(' OR ')})`, params }
    }

    if (activeEntries.length === 0) {
      sql += ` AND et.preset_id = ?`
      args.push(preset.id)
    } else {
      const attrConditions: string[] = []
      const attrArgs: any[] = []
      for (const [propId, val] of activeEntries) {
        const etvMatch = buildExactValueClause('etv.val_json', val)
        const tpvMatch = buildExactValueClause('tpv.val_json', val)
        attrConditions.push(`(
          EXISTS (
            SELECT 1 FROM entity_tag_values etv
            WHERE etv.entity_type = 'block' AND etv.entity_id = b.id
              AND etv.tag_id = et.tag_id AND etv.instance_id = et.instance_id AND etv.property_id = ?
              AND ${etvMatch.clause}
          )
          OR (
            et.preset_id IS NOT NULL AND EXISTS (
              SELECT 1 FROM tag_preset_values tpv
              WHERE tpv.preset_id = et.preset_id AND tpv.property_id = ?
                AND ${tpvMatch.clause}
            )
          )
        )`)
        attrArgs.push(propId, ...etvMatch.params, propId, ...tpvMatch.params)
      }
      sql += ` AND (et.preset_id = ? OR (${attrConditions.join(' AND ')}))`
      args.push(preset.id, ...attrArgs)
    }

    if (extraParams?.property_id) {
      sql += ` AND EXISTS (
        SELECT 1 FROM entity_tag_values etv_extra
        WHERE etv_extra.entity_type = 'block' AND etv_extra.entity_id = b.id AND etv_extra.property_id = ?
      `
      args.push(extraParams.property_id)
      if (extraParams.num_min !== undefined && extraParams.num_max !== undefined) {
        sql += ` AND etv_extra.val_num_min <= ? AND etv_extra.val_num_max >= ?`
        args.push(extraParams.num_max, extraParams.num_min)
      } else if (extraParams.num_min !== undefined) {
        sql += ` AND etv_extra.val_num_max >= ?`
        args.push(extraParams.num_min)
      } else if (extraParams.num_max !== undefined) {
        sql += ` AND etv_extra.val_num_min <= ?`
        args.push(extraParams.num_max)
      }
      if (extraParams.text_match) {
        sql += ` AND etv_extra.val_json LIKE ?`
        args.push(`%${extraParams.text_match}%`)
      }
      if (extraParams.exact_val !== undefined && extraParams.exact_val !== '') {
        const exactStr = JSON.stringify(extraParams.exact_val)
        const rawStr = String(extraParams.exact_val)
        sql += ` AND (
          etv_extra.val_json = ? OR
          etv_extra.val_json = ? OR
          etv_extra.val_json LIKE ? OR
          etv_extra.val_json LIKE ?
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
      JOIN entity_tag_values etv ON etv.entity_type = 'block' AND b.id = etv.entity_id
      JOIN properties p ON etv.property_id = p.id
      LEFT JOIN tags t ON etv.tag_id = t.id
      WHERE etv.property_id = ? AND d.deleted_at IS NULL AND b.deleted_at IS NULL AND (t.deleted_at IS NULL OR etv.tag_id IS NULL)
    `
    const args: any[] = [params.property_id]
    if (params.tag_id) {
      const targetTagIds = [params.tag_id]
      if (params.include_descendants ?? true) {
        targetTagIds.push(...this.getDescendantTagIds(params.tag_id))
      }
      const placeholders = targetTagIds.map(() => '?').join(',')
      sql += ` AND etv.tag_id IN (${placeholders})`
      args.push(...targetTagIds)
    }

    if (params.num_min !== undefined && params.num_max !== undefined) {
      sql += ` AND etv.val_num_min <= ? AND etv.val_num_max >= ?`
      args.push(params.num_max, params.num_min)
    } else if (params.num_min !== undefined) {
      sql += ` AND etv.val_num_max >= ?`
      args.push(params.num_min)
    } else if (params.num_max !== undefined) {
      sql += ` AND etv.val_num_min <= ?`
      args.push(params.num_max)
    }

    if (params.exact_val !== undefined && params.exact_val !== '') {
      const exactStr = JSON.stringify(params.exact_val)
      const rawStr = String(params.exact_val)
      sql += ` AND (
        etv.val_json = ? OR
        etv.val_json = ? OR
        etv.val_json LIKE ? OR
        etv.val_json LIKE ?
      )`
      args.push(exactStr, rawStr, `%"${rawStr}"%`, `%"value":"${rawStr}"%`)
    }

    if (params.text_match) {
      sql += ` AND etv.val_json LIKE ?`
      args.push(`%${params.text_match}%`)
    }

    sql += ` ORDER BY b.updated_at DESC`
    return this.db.query<Block>(sql, args)
  }

  searchFTS(keyword: string): Block[] {
    const trimmed = keyword.trim()
    if (!trimmed) return []

    return this.db.query<Block>(
      `SELECT b.id, b.document_id, b.parent_block_id, b.type, b.content_json, b.content_text, b.sort_order, b.created_at, b.updated_at
       FROM blocks b
       JOIN documents d ON b.document_id = d.id
       WHERE b.content_text LIKE ? AND d.deleted_at IS NULL AND b.deleted_at IS NULL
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
             etv.val_json
      FROM blocks b
      JOIN documents d ON b.document_id = d.id
      JOIN entity_tag_values etv ON etv.entity_type = 'block' AND b.id = etv.entity_id
      JOIN properties p ON etv.property_id = p.id
      LEFT JOIN tags t ON etv.tag_id = t.id
      WHERE d.deleted_at IS NULL AND b.deleted_at IS NULL
        AND (
          etv.val_json = ? OR
          etv.val_json = ? OR
          etv.val_json LIKE ? OR
          etv.val_json LIKE ? OR
          (? != '' AND (etv.val_json = ? OR etv.val_json = ? OR etv.val_json LIKE ?))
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
             etv.val_json
      FROM blocks b
      JOIN documents d ON b.document_id = d.id
      JOIN entity_tag_values etv ON etv.entity_type = 'block' AND b.id = etv.entity_id
      JOIN properties p ON etv.property_id = p.id
      LEFT JOIN tags t ON etv.tag_id = t.id
      WHERE d.deleted_at IS NULL AND b.deleted_at IS NULL
        AND (
          etv.val_json LIKE ? OR
          etv.val_json LIKE ? OR
          etv.val_json = ? OR
          etv.val_json = ? OR
          (? != '' AND (etv.val_json LIKE ? OR etv.val_json LIKE ? OR etv.val_json = ? OR etv.val_json = ?))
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

    const wikilinkBlocks = trimmed
      ? this.db.query<Block>(
          `SELECT b.id, b.document_id, b.parent_block_id, b.type, b.content_json, b.content_text, b.sort_order, b.created_at, b.updated_at
           FROM blocks b
           JOIN documents d ON b.document_id = d.id
           WHERE b.content_text LIKE ? AND d.deleted_at IS NULL AND b.deleted_at IS NULL
           ORDER BY b.updated_at DESC`,
          [`%[[${trimmed}]]%`]
        ).map((b) => ({ ...b, refType: 'wikilink' as const }))
      : []

    const presetRefBlocks = presetId ? this.findPresetReferences(presetId, trimmed) : []

    const effectiveTagId = tagId || trimmed
    const tagRefBlocks = this.findTagReferences(effectiveTagId, trimmed)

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
