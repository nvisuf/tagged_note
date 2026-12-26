import { runInTransaction, type DatabaseAdapter } from '../adapter'
import { extractBlockEffectiveTime } from '../migrations'
import type {
  Block,
  BlockType,
  RestoreBlockResult,
  SyncGroupReference,
  TrashedBlockGroup,
} from '../../types/domain'

export interface CreateBlockParams {
  id: string
  document_id: string
  parent_block_id?: string | null
  sync_group_id?: string | null
  type?: BlockType | string
  content_json: string
  content_text: string
  sort_order: string
  effective_at?: number
  effective_at_has_time?: number
  created_at?: number
  deleted_at?: number | null
}

function nextAppendSortOrder(existingMax: string | null): string {
  if (!existingMax) return 'a00000'
  const match = /^([a-z])(\d+)$/.exec(existingMax)
  if (match) {
    const nextNum = Number(match[2]) + 1
    return `${match[1]}${String(nextNum).padStart(match[2].length, '0')}`
  }
  return `${existingMax}_1`
}

export class BlockRepository {
  constructor(private db: DatabaseAdapter) {}

  createBlock(params: CreateBlockParams): Block {
    const now = Date.now()
    const createdAt =
      typeof params.created_at === 'number' && Number.isFinite(params.created_at)
        ? params.created_at
        : now
    const derivedEff = extractBlockEffectiveTime(params.content_json, createdAt)
    const effectiveAt =
      typeof params.effective_at === 'number' && Number.isFinite(params.effective_at)
        ? params.effective_at
        : derivedEff.effectiveAt
    const effectiveAtHasTime =
      typeof params.effective_at_has_time === 'number'
        ? params.effective_at_has_time
        : derivedEff.hasTime
    const block: Block = {
      id: params.id,
      document_id: params.document_id,
      parent_block_id: params.parent_block_id ?? null,
      sync_group_id: params.sync_group_id ?? null,
      type: params.type ?? 'paragraph',
      content_json: params.content_json,
      content_text: params.content_text,
      sort_order: params.sort_order,
      effective_at: effectiveAt,
      effective_at_has_time: effectiveAtHasTime,
      created_at: createdAt,
      updated_at: now,
      deleted_at: params.deleted_at ?? null,
    }

    if (block.sync_group_id) {
      this.ensureSyncGroup(block.sync_group_id, block.content_json, block.content_text)
    }

    this.db.execute(
      `INSERT INTO blocks (id, document_id, parent_block_id, sync_group_id, type, content_json, content_text, sort_order, effective_at, effective_at_has_time, created_at, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        block.id,
        block.document_id,
        block.parent_block_id,
        block.sync_group_id ?? null,
        block.type,
        block.content_json,
        block.content_text,
        block.sort_order,
        block.effective_at ?? createdAt,
        block.effective_at_has_time ?? 1,
        block.created_at,
        block.updated_at,
        block.deleted_at ?? null,
      ]
    )

    return block
  }

  getBlock(id: string, includeTrashed: boolean = false): Block | null {
    return this.db.queryOne<Block>(
      `SELECT id, document_id, parent_block_id, sync_group_id, type, content_json, content_text, sort_order, effective_at, effective_at_has_time, created_at, updated_at, deleted_at
       FROM blocks WHERE id = ?${includeTrashed ? '' : ' AND deleted_at IS NULL'}`,
      [id]
    )
  }

  getBlocksByDocument(documentId: string, includeTrashed: boolean = false): Block[] {
    return this.db.query<Block>(
      `SELECT id, document_id, parent_block_id, sync_group_id, type, content_json, content_text, sort_order, effective_at, effective_at_has_time, created_at, updated_at, deleted_at
       FROM blocks WHERE document_id = ?${includeTrashed ? '' : ' AND deleted_at IS NULL'} ORDER BY sort_order ASC`,
      [documentId]
    )
  }

  updateBlock(id: string, updates: Partial<Omit<Block, 'id' | 'document_id' | 'created_at'>>): Block | null {
    const existing = this.getBlock(id, true)
    if (!existing) return null

    const now = Date.now()
    const updated: Block = {
      ...existing,
      ...updates,
      updated_at: now,
    }

    if (updates.content_json !== undefined && updates.effective_at === undefined) {
      const derivedEff = extractBlockEffectiveTime(updated.content_json, existing.created_at)
      updated.effective_at = derivedEff.effectiveAt
      if (updates.effective_at_has_time === undefined) {
        updated.effective_at_has_time = derivedEff.hasTime
      }
    }

    if (updated.sync_group_id) {
      this.ensureSyncGroup(updated.sync_group_id, updated.content_json, updated.content_text)
    }

    this.db.execute(
      `UPDATE blocks SET parent_block_id = ?, sync_group_id = ?, type = ?, content_json = ?, content_text = ?, sort_order = ?, effective_at = ?, effective_at_has_time = ?, updated_at = ?, deleted_at = ?
       WHERE id = ?`,
      [
        updated.parent_block_id,
        updated.sync_group_id ?? null,
        updated.type,
        updated.content_json,
        updated.content_text,
        updated.sort_order,
        updated.effective_at ?? existing.created_at,
        updated.effective_at_has_time ?? 1,
        now,
        updated.deleted_at ?? null,
        id,
      ]
    )

    return updated
  }

  ensureSyncGroup(syncGroupId: string, contentJson: string, contentText = ''): void {
    const now = Date.now()
    this.db.execute(
      `INSERT OR IGNORE INTO sync_groups (id, content_json, content_text, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
      [syncGroupId, contentJson, contentText, now, now]
    )
  }

  upsertSyncGroup(syncGroupId: string, contentJson: string, contentText = ''): void {
    const now = Date.now()
    this.db.execute(
      `INSERT INTO sync_groups (id, content_json, content_text, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         content_json = excluded.content_json,
         content_text = excluded.content_text,
         updated_at = excluded.updated_at`,
      [syncGroupId, contentJson, contentText, now, now]
    )
  }

  getBlocksBySyncGroup(syncGroupId: string): Block[] {
    if (!syncGroupId) return []
    return this.db.query<Block>(
      `SELECT b.id, b.document_id, b.parent_block_id, b.sync_group_id, b.type, b.content_json, b.content_text, b.sort_order, b.effective_at, b.effective_at_has_time, b.created_at, b.updated_at, b.deleted_at
       FROM blocks b
       JOIN documents d ON b.document_id = d.id
       WHERE b.sync_group_id = ? AND b.deleted_at IS NULL AND d.deleted_at IS NULL
       ORDER BY d.updated_at DESC, b.sort_order ASC`,
      [syncGroupId]
    )
  }

  listSyncGroupReferences(syncGroupIds: string[]): Record<string, SyncGroupReference[]> {
    const unique = Array.from(new Set(syncGroupIds.filter(Boolean)))
    const map: Record<string, SyncGroupReference[]> = {}
    if (unique.length === 0) return map
    const ph = unique.map(() => '?').join(',')
    const rows = this.db.query<{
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
      unique
    )
    for (const r of rows) {
      if (!map[r.sync_group_id]) map[r.sync_group_id] = []
      map[r.sync_group_id].push({
        blockId: r.block_id,
        documentId: r.document_id,
        documentTitle: r.document_title,
      })
    }
    return map
  }

  propagateSyncGroupTagValue(
    syncGroupId: string,
    sourceBlockId: string,
    record: {
      tag_id: string
      instance_id: string
      property_id: string
      val_json: string | null
      val_num_min?: number | null
      val_num_max?: number | null
    }
  ): void {
    if (!syncGroupId) return
    runInTransaction(this.db, () => {
      const siblings = this.getBlocksBySyncGroup(syncGroupId).filter((b) => b.id !== sourceBlockId)
      for (const sib of siblings) {
        if (record.val_json === null) {
          this.db.execute(
            `DELETE FROM entity_tag_values
             WHERE entity_type = 'block' AND entity_id = ? AND tag_id = ? AND instance_id = ? AND property_id = ?`,
            [sib.id, record.tag_id, record.instance_id, record.property_id]
          )
        } else {
          this.db.execute(
            `INSERT OR REPLACE INTO entity_tag_values
               (entity_type, entity_id, tag_id, instance_id, property_id, val_json, val_num_min, val_num_max)
             VALUES ('block', ?, ?, ?, ?, ?, ?, ?)`,
            [
              sib.id,
              record.tag_id,
              record.instance_id,
              record.property_id,
              record.val_json,
              record.val_num_min ?? null,
              record.val_num_max ?? null,
            ]
          )
        }
      }
    })
  }

  propagateSyncGroupDeleteInstanceValues(
    syncGroupId: string,
    sourceBlockId: string,
    tagId: string,
    instanceId: string
  ): void {
    if (!syncGroupId) return
    runInTransaction(this.db, () => {
      const siblings = this.getBlocksBySyncGroup(syncGroupId).filter((b) => b.id !== sourceBlockId)
      for (const sib of siblings) {
        this.db.execute(
          `DELETE FROM entity_tag_values
           WHERE entity_type = 'block' AND entity_id = ? AND tag_id = ? AND instance_id = ?`,
          [sib.id, tagId, instanceId]
        )
      }
    })
  }

  deleteBlock(id: string): void {
    this.db.execute(`DELETE FROM blocks WHERE id = ?`, [id])
  }

  /**
   * Soft-deletes a single block without triggering `AFTER DELETE` cleanup,
   * preserving `entity_tags`, `entity_tag_values`, and `block_assets`.
   */
  trashBlock(id: string, deletedAt: number = Date.now()): void {
    this.db.execute(
      `UPDATE blocks SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL`,
      [deletedAt, id]
    )
  }

  /**
   * Soft-deletes a block and all its live descendants as one logical deletion batch.
   */
  trashBlockSubtree(rootId: string, deletedAt: number = Date.now()): string[] {
    return runInTransaction(this.db, () => {
      const root = this.getBlock(rootId, false)
      if (!root) return []

      const docBlocks = this.getBlocksByDocument(root.document_id, false)
      const childrenByParent = new Map<string, string[]>()
      for (const b of docBlocks) {
        if (!b.parent_block_id) continue
        const list = childrenByParent.get(b.parent_block_id) || []
        list.push(b.id)
        childrenByParent.set(b.parent_block_id, list)
      }

      const toTrash: string[] = []
      const visited = new Set<string>()
      const queue: string[] = [rootId]
      while (queue.length > 0) {
        const cur = queue.shift()!
        if (visited.has(cur)) continue
        visited.add(cur)
        toTrash.push(cur)
        for (const childId of childrenByParent.get(cur) || []) {
          if (!visited.has(childId)) queue.push(childId)
        }
      }

      const ph = toTrash.map(() => '?').join(',')
      this.db.execute(
        `UPDATE blocks SET deleted_at = ? WHERE id IN (${ph}) AND deleted_at IS NULL`,
        [deletedAt, ...toTrash]
      )
      return toTrash
    })
  }

  /**
   * Restores a soft-deleted block in place (e.g. when TipTap undo resurrects a recently trashed blockId).
   */
  restoreBlockInPlace(id: string): void {
    this.db.execute(
      `UPDATE blocks SET deleted_at = NULL, updated_at = ? WHERE id = ?`,
      [Date.now(), id]
    )
  }

  /**
   * Lists top-level soft-deleted block groups (a root trashed block whose parent is either null
   * or not itself in the trashed set), with descendant counts, source document info, and tag IDs.
   */
  listTrashedBlockGroups(): TrashedBlockGroup[] {
    const rows = this.db.query<
      Block & { document_title: string | null; document_deleted_at: number | null }
    >(
      `SELECT b.id, b.document_id, b.parent_block_id, b.type, b.content_json, b.content_text,
              b.sort_order, b.effective_at, b.effective_at_has_time, b.created_at, b.updated_at, b.deleted_at,
              d.title AS document_title, d.deleted_at AS document_deleted_at
       FROM blocks b
       LEFT JOIN documents d ON b.document_id = d.id
       WHERE b.deleted_at IS NOT NULL
       ORDER BY b.deleted_at DESC, b.sort_order ASC`
    )

    if (rows.length === 0) return []

    const trashedIds = new Set(rows.map((r) => r.id))
    const childrenByParent = new Map<string, string[]>()
    for (const r of rows) {
      if (r.parent_block_id && trashedIds.has(r.parent_block_id)) {
        const list = childrenByParent.get(r.parent_block_id) || []
        list.push(r.id)
        childrenByParent.set(r.parent_block_id, list)
      }
    }

    const roots = rows.filter((r) => !r.parent_block_id || !trashedIds.has(r.parent_block_id))

    const countDescendants = (rootId: string): number => {
      let count = 0
      const visited = new Set<string>([rootId])
      const stack = [...(childrenByParent.get(rootId) || [])]
      while (stack.length > 0) {
        const cur = stack.pop()!
        if (visited.has(cur)) continue
        visited.add(cur)
        count++
        for (const next of childrenByParent.get(cur) || []) {
          if (!visited.has(next)) stack.push(next)
        }
      }
      return count
    }

    const rootIds = roots.map((r) => r.id)
    const ph = rootIds.map(() => '?').join(',')
    const tagRows = this.db.query<{ entity_id: string; tag_id: string }>(
      `SELECT DISTINCT entity_id, tag_id
       FROM entity_tags
       WHERE entity_type = 'block' AND entity_id IN (${ph})`,
      rootIds
    )
    const tagsByBlock = new Map<string, string[]>()
    for (const tr of tagRows) {
      const list = tagsByBlock.get(tr.entity_id) || []
      list.push(tr.tag_id)
      tagsByBlock.set(tr.entity_id, list)
    }

    return roots.map((r) => ({
      rootBlock: {
        id: r.id,
        document_id: r.document_id,
        parent_block_id: r.parent_block_id,
        type: r.type,
        content_json: r.content_json,
        content_text: r.content_text,
        sort_order: r.sort_order,
        created_at: r.created_at,
        updated_at: r.updated_at,
        deleted_at: r.deleted_at,
      },
      descendantCount: countDescendants(r.id),
      documentTitle: r.document_title ?? null,
      documentDeletedAt: r.document_deleted_at ?? null,
      tagIds: tagsByBlock.get(r.id) || [],
    }))
  }

  private collectTrashedSubtreeIds(rootId: string): string[] {
    const root = this.getBlock(rootId, true)
    if (!root) return []
    const allTrashed = this.db.query<{ id: string; parent_block_id: string | null }>(
      `SELECT id, parent_block_id FROM blocks WHERE document_id = ? AND deleted_at IS NOT NULL`,
      [root.document_id]
    )
    const childrenByParent = new Map<string, string[]>()
    for (const b of allTrashed) {
      if (!b.parent_block_id) continue
      const list = childrenByParent.get(b.parent_block_id) || []
      list.push(b.id)
      childrenByParent.set(b.parent_block_id, list)
    }
    const result: string[] = []
    const visited = new Set<string>()
    const queue = [rootId]
    while (queue.length > 0) {
      const cur = queue.shift()!
      if (visited.has(cur)) continue
      visited.add(cur)
      result.push(cur)
      for (const childId of childrenByParent.get(cur) || []) {
        if (!visited.has(childId)) queue.push(childId)
      }
    }
    return result
  }

  restoreBlockSubtree(
    rootId: string,
    options?: { targetDocumentId?: string; restoreParentDocument?: boolean }
  ): RestoreBlockResult {
    return runInTransaction(this.db, (): RestoreBlockResult => {
      const root = this.getBlock(rootId, true)
      if (!root || root.deleted_at == null) {
        return { status: 'not_found' }
      }

      const subtreeIds = this.collectTrashedSubtreeIds(rootId)
      const now = Date.now()
      const ph = subtreeIds.map(() => '?').join(',')

      // Explicit cross-document target
      if (options?.targetDocumentId) {
        const targetDoc = this.db.queryOne<{ id: string; title: string; deleted_at: number | null }>(
          `SELECT id, title, deleted_at FROM documents WHERE id = ?`,
          [options.targetDocumentId]
        )
        if (!targetDoc) {
          return { status: 'parent_doc_missing' }
        }
        const maxOrderRow = this.db.queryOne<{ max_order: string | null }>(
          `SELECT MAX(sort_order) AS max_order FROM blocks WHERE document_id = ? AND deleted_at IS NULL`,
          [targetDoc.id]
        )
        const appendOrder = nextAppendSortOrder(maxOrderRow?.max_order ?? null)
        this.db.execute(
          `UPDATE blocks SET document_id = ?, deleted_at = NULL, updated_at = ? WHERE id IN (${ph})`,
          [targetDoc.id, now, ...subtreeIds]
        )
        this.db.execute(
          `UPDATE blocks SET parent_block_id = NULL, sort_order = ? WHERE id = ?`,
          [appendOrder, rootId]
        )
        this.db.execute(`UPDATE documents SET updated_at = ? WHERE id = ?`, [now, targetDoc.id])
        return {
          status: 'restored',
          restoredIds: subtreeIds,
          documentId: targetDoc.id,
          documentTitle: targetDoc.title,
          fallbackToEnd: true,
        }
      }

      const parentDoc = this.db.queryOne<{ id: string; title: string; deleted_at: number | null }>(
        `SELECT id, title, deleted_at FROM documents WHERE id = ?`,
        [root.document_id]
      )
      if (!parentDoc) {
        return { status: 'parent_doc_missing' }
      }
      if (parentDoc.deleted_at != null) {
        if (!options?.restoreParentDocument) {
          return {
            status: 'parent_doc_trashed',
            documentId: parentDoc.id,
            documentTitle: parentDoc.title,
          }
        }
        this.db.execute(
          `UPDATE documents SET deleted_at = NULL, updated_at = ? WHERE id = ?`,
          [now, parentDoc.id]
        )
      }

      // Check whether the original parent block is still live in this document
      let fallbackToEnd = false
      let newParentId = root.parent_block_id
      let newSortOrder = root.sort_order

      if (root.parent_block_id) {
        const parentBlock = this.db.queryOne<{ id: string; document_id: string; deleted_at: number | null }>(
          `SELECT id, document_id, deleted_at FROM blocks WHERE id = ?`,
          [root.parent_block_id]
        )
        if (!parentBlock || parentBlock.document_id !== parentDoc.id || parentBlock.deleted_at != null) {
          fallbackToEnd = true
          newParentId = null
          const maxOrderRow = this.db.queryOne<{ max_order: string | null }>(
            `SELECT MAX(sort_order) AS max_order FROM blocks WHERE document_id = ? AND deleted_at IS NULL`,
            [parentDoc.id]
          )
          newSortOrder = nextAppendSortOrder(maxOrderRow?.max_order ?? null)
        }
      }

      this.db.execute(
        `UPDATE blocks SET deleted_at = NULL, updated_at = ? WHERE id IN (${ph})`,
        [now, ...subtreeIds]
      )
      if (fallbackToEnd) {
        this.db.execute(
          `UPDATE blocks SET parent_block_id = ?, sort_order = ? WHERE id = ?`,
          [newParentId, newSortOrder, rootId]
        )
      }
      this.db.execute(`UPDATE documents SET updated_at = ? WHERE id = ?`, [now, parentDoc.id])

      return {
        status: 'restored',
        restoredIds: subtreeIds,
        documentId: parentDoc.id,
        documentTitle: parentDoc.title,
        fallbackToEnd,
      }
    })
  }

  deleteBlockSubtreePermanently(rootId: string): void {
    runInTransaction(this.db, () => {
      const subtreeIds = this.collectTrashedSubtreeIds(rootId)
      if (subtreeIds.length === 0) return
      const ph = subtreeIds.map(() => '?').join(',')
      this.db.execute(`DELETE FROM blocks WHERE id IN (${ph}) AND deleted_at IS NOT NULL`, subtreeIds)
    })
  }

  emptyTrashedBlocks(): number {
    const row = this.db.queryOne<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM blocks WHERE deleted_at IS NOT NULL`
    )
    const cnt = row?.cnt ?? 0
    if (cnt > 0) {
      this.db.execute(`DELETE FROM blocks WHERE deleted_at IS NOT NULL`)
    }
    return cnt
  }
}
