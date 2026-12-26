import { runInTransaction, type DatabaseAdapter } from '../adapter'
import { extractBlockEffectiveTime } from '../migrations'
import type {
  Block,
  BlockAsset,
  DocumentSnapshotMeta,
  DocumentSnapshotPayload,
  DocumentSnapshotRecord,
  SnapshotEntityTagRow,
  SnapshotEntityTagValueRow,
  SnapshotStats,
  SnapshotTrigger,
} from '../../types/domain'
import { computeSnapshotDiff } from '../../services/snapshot-diff'
import { generateBlockId } from '../../utils/id'

const DAY_MS = 24 * 60 * 60 * 1000
const MAX_AUTO_SNAPSHOTS_PER_DOC = 100

function generateSnapshotId(): string {
  return `snap_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

function getLocalDayKey(ts: number): string {
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function getIsoWeekKey(ts: number): string {
  const d = new Date(ts)
  const utc = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
  const dayNum = utc.getUTCDay() || 7
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum)
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1))
  const weekNo = Math.ceil(((utc.getTime() - yearStart.getTime()) / DAY_MS + 1) / 7)
  return `${utc.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`
}

function fnv1aHex(input: string): string {
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i)
    h1 ^= ch
    h1 = Math.imul(h1, 0x01000193)
    h2 ^= ch + i
    h2 = Math.imul(h2, 0x85ebca6b)
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`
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

function parseStats(statsJson: string | null | undefined): SnapshotStats {
  if (!statsJson) {
    return { added: 0, deleted: 0, modified: 0, unchanged: 0, blockCount: 0 }
  }
  try {
    const parsed = JSON.parse(statsJson)
    return {
      added: Number(parsed?.added) || 0,
      deleted: Number(parsed?.deleted) || 0,
      modified: Number(parsed?.modified) || 0,
      unchanged: Number(parsed?.unchanged) || 0,
      blockCount: Number(parsed?.blockCount) || 0,
    }
  } catch {
    return { added: 0, deleted: 0, modified: 0, unchanged: 0, blockCount: 0 }
  }
}

interface SnapshotRow {
  id: string
  document_id: string
  created_at: number
  trigger: SnapshotTrigger
  label: string | null
  summary: string
  stats_json: string
  snapshot_json?: string
  content_hash: string
}

function rowToMeta(row: SnapshotRow): DocumentSnapshotMeta {
  return {
    id: row.id,
    document_id: row.document_id,
    created_at: row.created_at,
    trigger: row.trigger,
    label: row.label ?? null,
    summary: row.summary || '',
    stats: parseStats(row.stats_json),
    content_hash: row.content_hash,
  }
}

function rewriteBoxRefsInJson(contentJson: string, idMap: Map<string, string>): string {
  try {
    const parsed = JSON.parse(contentJson)
    const walk = (node: any) => {
      if (!node || typeof node !== 'object') return
      if (node.type === 'boxRef' && typeof node.blockId === 'string') {
        const mapped = idMap.get(node.blockId)
        if (mapped) node.blockId = mapped
      }
      if (Array.isArray(node.content)) {
        for (const child of node.content) walk(child)
      }
    }
    walk(parsed)
    return JSON.stringify(parsed)
  } catch {
    return contentJson
  }
}

export class SnapshotRepository {
  constructor(
    private db: DatabaseAdapter,
    private now: () => number = () => Date.now()
  ) {}

  buildLiveSnapshotPayload(documentId: string): DocumentSnapshotPayload | null {
    const doc = this.db.queryOne<{ id: string; title: string }>(
      `SELECT id, title FROM documents WHERE id = ?`,
      [documentId]
    )
    if (!doc) return null

    const blocks = this.db.query<Block>(
      `SELECT id, document_id, parent_block_id, type, content_json, content_text, sort_order, created_at, updated_at
       FROM blocks WHERE document_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC`,
      [documentId]
    )

    let entityTags: SnapshotEntityTagRow[] = []
    let entityTagValues: SnapshotEntityTagValueRow[] = []
    let blockAssets: BlockAsset[] = []

    if (blocks.length > 0) {
      const ph = blocks.map(() => '?').join(',')
      const ids = blocks.map((b) => b.id)

      entityTags = this.db.query<SnapshotEntityTagRow>(
        `SELECT entity_type, entity_id, tag_id, instance_id, preset_id, created_at
         FROM entity_tags
         WHERE entity_type = 'block' AND entity_id IN (${ph})
         ORDER BY entity_id ASC, tag_id ASC, instance_id ASC`,
        ids
      )
      entityTagValues = this.db.query<SnapshotEntityTagValueRow>(
        `SELECT entity_type, entity_id, tag_id, instance_id, property_id, val_json, val_num_min, val_num_max
         FROM entity_tag_values
         WHERE entity_type = 'block' AND entity_id IN (${ph})
         ORDER BY entity_id ASC, tag_id ASC, instance_id ASC, property_id ASC`,
        ids
      )
      blockAssets = this.db.query<BlockAsset>(
        `SELECT block_id, asset_id, role, created_at
         FROM block_assets
         WHERE block_id IN (${ph})
         ORDER BY block_id ASC, asset_id ASC, role ASC`,
        ids
      )
    }

    return {
      version: 1,
      documentId: doc.id,
      title: doc.title,
      blocks,
      entityTags,
      entityTagValues,
      blockAssets,
    }
  }

  computeCanonicalHash(payload: DocumentSnapshotPayload): string {
    const canonical = {
      title: payload.title,
      blocks: payload.blocks.map((b) => ({
        id: b.id,
        p: b.parent_block_id,
        t: b.type,
        j: b.content_json,
        o: b.sort_order,
      })),
      tags: payload.entityTags.map((t) => [t.entity_id, t.tag_id, t.instance_id, t.preset_id]),
      vals: payload.entityTagValues.map((v) => [
        v.entity_id,
        v.tag_id,
        v.instance_id,
        v.property_id,
        v.val_json,
      ]),
      assets: payload.blockAssets.map((a) => [a.block_id, a.asset_id, a.role]),
    }
    return fnv1aHex(JSON.stringify(canonical))
  }

  private getTagNameMap(): Record<string, string> {
    const rows = this.db.query<{ id: string; name: string }>(`SELECT id, name FROM tags`)
    const map: Record<string, string> = {}
    for (const r of rows) map[r.id] = r.name
    return map
  }

  captureSnapshot(
    documentId: string,
    options: { trigger: SnapshotTrigger; label?: string }
  ): DocumentSnapshotMeta | null {
    const livePayload = this.buildLiveSnapshotPayload(documentId)
    if (!livePayload) return null

    const hash = this.computeCanonicalHash(livePayload)
    const latestRow = this.db.queryOne<SnapshotRow>(
      `SELECT id, document_id, created_at, trigger, label, summary, stats_json, snapshot_json, content_hash
       FROM document_snapshots
       WHERE document_id = ?
       ORDER BY created_at DESC, rowid DESC
       LIMIT 1`,
      [documentId]
    )

    if (options.trigger === 'auto' && latestRow && latestRow.content_hash === hash) {
      return null
    }

    let prevPayload: DocumentSnapshotPayload | null = null
    if (latestRow?.snapshot_json) {
      try {
        prevPayload = JSON.parse(latestRow.snapshot_json) as DocumentSnapshotPayload
      } catch {
        prevPayload = null
      }
    }

    const diff = computeSnapshotDiff(prevPayload, livePayload, this.getTagNameMap())
    const id = generateSnapshotId()
    const createdAt = this.now()
    const label = options.label?.trim() || null
    const statsJson = JSON.stringify(diff.stats)
    const snapshotJson = JSON.stringify(livePayload)

    this.db.execute(
      `INSERT INTO document_snapshots (id, document_id, created_at, trigger, label, summary, stats_json, snapshot_json, content_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, documentId, createdAt, options.trigger, label, diff.summary, statsJson, snapshotJson, hash]
    )

    this.pruneSnapshots(documentId)

    return {
      id,
      document_id: documentId,
      created_at: createdAt,
      trigger: options.trigger,
      label,
      summary: diff.summary,
      stats: diff.stats,
      content_hash: hash,
    }
  }

  captureAutoSnapshotIfDue(
    documentId: string,
    minIntervalMs: number = 5 * 60 * 1000
  ): DocumentSnapshotMeta | null {
    const latest = this.db.queryOne<{ created_at: number }>(
      `SELECT created_at FROM document_snapshots
       WHERE document_id = ?
       ORDER BY created_at DESC, rowid DESC
       LIMIT 1`,
      [documentId]
    )
    if (latest && this.now() - latest.created_at < minIntervalMs) {
      return null
    }
    return this.captureSnapshot(documentId, { trigger: 'auto' })
  }

  listSnapshots(documentId: string): DocumentSnapshotMeta[] {
    const rows = this.db.query<SnapshotRow>(
      `SELECT id, document_id, created_at, trigger, label, summary, stats_json, content_hash
       FROM document_snapshots
       WHERE document_id = ?
       ORDER BY created_at DESC, rowid DESC`,
      [documentId]
    )
    return rows.map(rowToMeta)
  }

  getSnapshot(snapshotId: string): DocumentSnapshotRecord | null {
    const row = this.db.queryOne<SnapshotRow>(
      `SELECT id, document_id, created_at, trigger, label, summary, stats_json, snapshot_json, content_hash
       FROM document_snapshots WHERE id = ?`,
      [snapshotId]
    )
    if (!row || !row.snapshot_json) return null
    try {
      const payload = JSON.parse(row.snapshot_json) as DocumentSnapshotPayload
      return {
        ...rowToMeta(row),
        payload,
      }
    } catch {
      return null
    }
  }

  deleteSnapshot(snapshotId: string): void {
    this.db.execute(`DELETE FROM document_snapshots WHERE id = ?`, [snapshotId])
  }

  pruneSnapshots(documentId: string): number {
    const rows = this.db.query<{ id: string; created_at: number; trigger: SnapshotTrigger }>(
      `SELECT id, created_at, trigger
       FROM document_snapshots
       WHERE document_id = ? AND trigger != 'manual'
       ORDER BY created_at DESC, rowid DESC`,
      [documentId]
    )
    if (rows.length === 0) return 0

    const nowTs = this.now()
    const keepIds = new Set<string>()
    const dayCounts = new Map<string, number>()
    const weekKept = new Set<string>()

    for (const r of rows) {
      if (keepIds.size >= MAX_AUTO_SNAPSHOTS_PER_DOC) break

      const ageMs = nowTs - r.created_at
      if (ageMs <= DAY_MS) {
        keepIds.add(r.id)
      } else if (ageMs <= 7 * DAY_MS) {
        const dk = getLocalDayKey(r.created_at)
        const c = dayCounts.get(dk) ?? 0
        if (c < 3) {
          dayCounts.set(dk, c + 1)
          keepIds.add(r.id)
        }
      } else if (ageMs <= 30 * DAY_MS) {
        const dk = getLocalDayKey(r.created_at)
        const c = dayCounts.get(dk) ?? 0
        if (c < 1) {
          dayCounts.set(dk, 1)
          keepIds.add(r.id)
        }
      } else {
        const wk = getIsoWeekKey(r.created_at)
        if (!weekKept.has(wk)) {
          weekKept.add(wk)
          keepIds.add(r.id)
        }
      }
    }

    const toDelete = rows.filter((r) => !keepIds.has(r.id)).map((r) => r.id)
    if (toDelete.length === 0) return 0

    const ph = toDelete.map(() => '?').join(',')
    this.db.execute(`DELETE FROM document_snapshots WHERE id IN (${ph})`, toDelete)
    return toDelete.length
  }

  private getExistingIdSet(table: 'tags' | 'properties' | 'assets', ids: string[]): Set<string> {
    if (ids.length === 0) return new Set()
    const unique = Array.from(new Set(ids))
    const ph = unique.map(() => '?').join(',')
    const rows = this.db.query<{ id: string }>(`SELECT id FROM ${table} WHERE id IN (${ph})`, unique)
    return new Set(rows.map((r) => r.id))
  }

  restoreDocumentFromSnapshot(snapshotId: string): {
    documentId: string
    restoredBlockCount: number
    backupSnapshotId: string | null
  } {
    const record = this.getSnapshot(snapshotId)
    if (!record) {
      throw new Error('找不到指定的历史快照')
    }
    const { payload } = record
    const docId = record.document_id

    return runInTransaction(this.db, () => {
      const backupMeta = this.captureSnapshot(docId, {
        trigger: 'before_restore',
        label: '恢复前自动备份',
      })

      // Remove current live blocks in this document
      this.db.execute(`DELETE FROM blocks WHERE document_id = ? AND deleted_at IS NULL`, [docId])

      // Remove any soft-deleted blocks whose IDs collide with snapshot block IDs
      const snapBlockIds = payload.blocks.map((b) => b.id)
      if (snapBlockIds.length > 0) {
        const ph = snapBlockIds.map(() => '?').join(',')
        this.db.execute(`DELETE FROM blocks WHERE id IN (${ph})`, snapBlockIds)
      }

      const validBlockIds = new Set(snapBlockIds)
      for (const b of payload.blocks) {
        const safeParentId = b.parent_block_id && validBlockIds.has(b.parent_block_id) ? b.parent_block_id : null
        const fallbackEff = extractBlockEffectiveTime(b.content_json, b.created_at)
        const effectiveAt =
          typeof b.effective_at === 'number' && b.effective_at > 0 ? b.effective_at : fallbackEff.effectiveAt
        const effectiveAtHasTime =
          typeof b.effective_at_has_time === 'number' ? b.effective_at_has_time : fallbackEff.hasTime
        this.db.execute(
          `INSERT INTO blocks (id, document_id, parent_block_id, type, content_json, content_text, sort_order, effective_at, effective_at_has_time, created_at, updated_at, deleted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
          [
            b.id,
            docId,
            safeParentId,
            b.type,
            b.content_json,
            b.content_text,
            b.sort_order,
            effectiveAt,
            effectiveAtHasTime,
            b.created_at,
            b.updated_at,
          ]
        )
      }

      const validTagIds = this.getExistingIdSet('tags', payload.entityTags.map((t) => t.tag_id))
      const validPropIds = this.getExistingIdSet('properties', payload.entityTagValues.map((v) => v.property_id))
      const validAssetIds = this.getExistingIdSet('assets', payload.blockAssets.map((a) => a.asset_id))

      for (const t of payload.entityTags) {
        if (!validBlockIds.has(t.entity_id) || !validTagIds.has(t.tag_id)) continue
        this.db.execute(
          `INSERT OR IGNORE INTO entity_tags (entity_type, entity_id, tag_id, instance_id, preset_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [t.entity_type, t.entity_id, t.tag_id, t.instance_id ?? '', t.preset_id ?? null, t.created_at]
        )
      }

      for (const v of payload.entityTagValues) {
        if (
          !validBlockIds.has(v.entity_id) ||
          !validTagIds.has(v.tag_id) ||
          !validPropIds.has(v.property_id)
        ) {
          continue
        }
        this.db.execute(
          `INSERT OR IGNORE INTO entity_tag_values (entity_type, entity_id, tag_id, instance_id, property_id, val_json, val_num_min, val_num_max)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            v.entity_type,
            v.entity_id,
            v.tag_id,
            v.instance_id ?? '',
            v.property_id,
            v.val_json,
            v.val_num_min ?? null,
            v.val_num_max ?? null,
          ]
        )
      }

      for (const a of payload.blockAssets) {
        if (!validBlockIds.has(a.block_id) || !validAssetIds.has(a.asset_id)) continue
        this.db.execute(
          `INSERT OR IGNORE INTO block_assets (block_id, asset_id, role, created_at)
           VALUES (?, ?, ?, ?)`,
          [a.block_id, a.asset_id, a.role, a.created_at]
        )
      }

      this.db.execute(`UPDATE documents SET title = ?, updated_at = ? WHERE id = ?`, [
        payload.title,
        this.now(),
        docId,
      ])

      return {
        documentId: docId,
        restoredBlockCount: payload.blocks.length,
        backupSnapshotId: backupMeta?.id ?? null,
      }
    })
  }

  insertSingleBlockFromSnapshot(
    snapshotId: string,
    rootBlockId: string,
    targetDocumentId: string
  ): { insertedRootId: string; insertedCount: number } {
    const record = this.getSnapshot(snapshotId)
    if (!record) {
      throw new Error('找不到指定的历史快照')
    }
    const { payload } = record
    const blockById = new Map(payload.blocks.map((b) => [b.id, b]))
    const root = blockById.get(rootBlockId)
    if (!root) {
      throw new Error('快照中找不到指定的 Box')
    }

    const childrenByParent = new Map<string, Block[]>()
    for (const b of payload.blocks) {
      if (!b.parent_block_id || !blockById.has(b.parent_block_id)) continue
      const list = childrenByParent.get(b.parent_block_id) || []
      list.push(b)
      childrenByParent.set(b.parent_block_id, list)
    }

    const subtree: Block[] = []
    const visited = new Set<string>()
    const queue: Block[] = [root]
    while (queue.length > 0) {
      const cur = queue.shift()!
      if (visited.has(cur.id)) continue
      visited.add(cur.id)
      subtree.push(cur)
      for (const child of childrenByParent.get(cur.id) || []) {
        if (!visited.has(child.id)) queue.push(child)
      }
    }

    const idMap = new Map<string, string>()
    for (const b of subtree) {
      idMap.set(b.id, generateBlockId())
    }

    return runInTransaction(this.db, () => {
      const maxOrderRow = this.db.queryOne<{ max_order: string | null }>(
        `SELECT MAX(sort_order) AS max_order FROM blocks WHERE document_id = ? AND deleted_at IS NULL`,
        [targetDocumentId]
      )
      let currentOrder = maxOrderRow?.max_order ?? null
      const now = this.now()

      for (const b of subtree) {
        currentOrder = nextAppendSortOrder(currentOrder)
        const newId = idMap.get(b.id)!
        const newParentId = b.id === root.id ? null : b.parent_block_id ? idMap.get(b.parent_block_id) ?? null : null
        const rewrittenJson = rewriteBoxRefsInJson(b.content_json, idMap)
        const fallbackEff = extractBlockEffectiveTime(rewrittenJson, b.created_at)
        const effectiveAt =
          typeof b.effective_at === 'number' && b.effective_at > 0 ? b.effective_at : fallbackEff.effectiveAt
        const effectiveAtHasTime =
          typeof b.effective_at_has_time === 'number' ? b.effective_at_has_time : fallbackEff.hasTime

        this.db.execute(
          `INSERT INTO blocks (id, document_id, parent_block_id, type, content_json, content_text, sort_order, effective_at, effective_at_has_time, created_at, updated_at, deleted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
          [
            newId,
            targetDocumentId,
            newParentId,
            b.type,
            rewrittenJson,
            b.content_text,
            currentOrder,
            effectiveAt,
            effectiveAtHasTime,
            b.created_at,
            now,
          ]
        )
      }

      const subtreeIdSet = new Set(subtree.map((b) => b.id))
      const relTags = payload.entityTags.filter((t) => subtreeIdSet.has(t.entity_id))
      const relVals = payload.entityTagValues.filter((v) => subtreeIdSet.has(v.entity_id))
      const relAssets = payload.blockAssets.filter((a) => subtreeIdSet.has(a.block_id))

      const validTagIds = this.getExistingIdSet('tags', relTags.map((t) => t.tag_id))
      const validPropIds = this.getExistingIdSet('properties', relVals.map((v) => v.property_id))
      const validAssetIds = this.getExistingIdSet('assets', relAssets.map((a) => a.asset_id))

      for (const t of relTags) {
        if (!validTagIds.has(t.tag_id)) continue
        this.db.execute(
          `INSERT OR IGNORE INTO entity_tags (entity_type, entity_id, tag_id, instance_id, preset_id, created_at)
           VALUES ('block', ?, ?, ?, ?, ?)`,
          [idMap.get(t.entity_id)!, t.tag_id, t.instance_id ?? '', t.preset_id ?? null, t.created_at]
        )
      }
      for (const v of relVals) {
        if (!validTagIds.has(v.tag_id) || !validPropIds.has(v.property_id)) continue
        this.db.execute(
          `INSERT OR IGNORE INTO entity_tag_values (entity_type, entity_id, tag_id, instance_id, property_id, val_json, val_num_min, val_num_max)
           VALUES ('block', ?, ?, ?, ?, ?, ?, ?)`,
          [
            idMap.get(v.entity_id)!,
            v.tag_id,
            v.instance_id ?? '',
            v.property_id,
            v.val_json,
            v.val_num_min ?? null,
            v.val_num_max ?? null,
          ]
        )
      }
      for (const a of relAssets) {
        if (!validAssetIds.has(a.asset_id)) continue
        this.db.execute(
          `INSERT OR IGNORE INTO block_assets (block_id, asset_id, role, created_at)
           VALUES (?, ?, ?, ?)`,
          [idMap.get(a.block_id)!, a.asset_id, a.role, a.created_at]
        )
      }

      this.db.execute(`UPDATE documents SET updated_at = ? WHERE id = ?`, [now, targetDocumentId])

      return {
        insertedRootId: idMap.get(root.id)!,
        insertedCount: subtree.length,
      }
    })
  }
}
