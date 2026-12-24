import { runInTransaction, type DatabaseAdapter } from './adapter'
import type { BlockRepository } from './repositories/block-repo'
import type { TagRepository } from './repositories/tag-repo'
import type { AssetRepository, SyncBlockAssetRef } from './repositories/asset-repo'
import type { SnapshotRepository } from './repositories/snapshot-repo'
import { extractAssetRefsFromContentJson } from './backfill-assets'
import { DEFAULT_STORAGE_ROOT_ID, type Block } from '../types/domain'
import { generateBlockId } from '../utils/id'
import { getBoxTagBindings } from '../utils/tag-instance'

const INLINE_WRAPPER_TYPES = new Set(['paragraph', 'heading', 'text'])
const MIN_PERSISTED_BOX_HEIGHT = 80

function normalizePersistedBoxHeight(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null
  const parsed = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(parsed) || parsed <= 0) return null
  return Math.max(MIN_PERSISTED_BOX_HEIGHT, Math.round(parsed))
}

function extractNodeText(node: any): string {
  if (!node || typeof node !== 'object') return ''
  if (node.type === 'boxRef' || node.type === 'boxBlock') return ''
  if (typeof node.text === 'string') return node.text
  if (node.type === 'inlineMath' || node.type === 'blockMath') {
    return typeof node.attrs?.latex === 'string' ? node.attrs.latex : ''
  }
  if (node.type === 'image' || node.type === 'inlineImage') {
    return typeof node.attrs?.alt === 'string' ? node.attrs.alt : ''
  }
  if (node.type === 'assetFile') {
    return typeof node.attrs?.name === 'string' ? node.attrs.name : ''
  }
  if (node.type === 'rawHtmlBlock') {
    const html = typeof node.attrs?.html === 'string' ? node.attrs.html : ''
    return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
  }
  if (Array.isArray(node.content)) {
    const sep = INLINE_WRAPPER_TYPES.has(node.type) ? '' : '\n'
    return node.content.map(extractNodeText).filter(Boolean).join(sep)
  }
  return ''
}

export function extractBoxPlainText(nodes: any[]): string {
  return nodes.map(extractNodeText).filter(Boolean).join('\n')
}

const SUBSTANTIVE_NODE_TYPES = new Set([
  'image',
  'inlineImage',
  'table',
  'blockMath',
  'inlineMath',
  'rawHtmlBlock',
  'codeBlock',
])

function hasSubstantiveContentNode(node: any): boolean {
  if (!node || typeof node !== 'object') return false
  if (typeof node.type === 'string' && SUBSTANTIVE_NODE_TYPES.has(node.type)) return true
  if (Array.isArray(node.content)) {
    return node.content.some(hasSubstantiveContentNode)
  }
  return false
}

export function isSubstantiveBlock(block: Block, tagCount: number): boolean {
  if (block.type === 'dateDivider') return false
  if ((block.content_text || '').trim().length > 0) return true
  if (tagCount > 0) return true
  if (block.content_json) {
    try {
      const parsed = JSON.parse(block.content_json)
      if (hasSubstantiveContentNode(parsed)) return true
    } catch {
      // Ignore malformed JSON
    }
  }
  return false
}

export interface SyncBoxTagBinding {
  instanceId: string
  tagId: string
  presetId?: string | null
}

export interface SyncBlockEntry {
  kind: 'dateDivider' | 'boxBlock'
  blockId: string
  parentBlockId: string | null
  syncGroupId?: string | null
  type: string
  content_json: string
  content_text: string
  sort_order: string
  created_at?: number
  updated_at: number
  bindings: SyncBoxTagBinding[]
}

export interface BoxDocSyncPayload {
  documentId: string
  entries: SyncBlockEntry[]
  incomingTextLen: number
}

/**
 * Pure serializer that flattens a TipTap `boxBlock` / `dateDivider` JSON document
 * into a single RPC-friendly batch payload preserving exact interleaved order
 * via `{ type: 'boxRef', blockId }`.
 */
export function extractBoxDocSyncPayload(documentId: string, docJson: any): BoxDocSyncPayload {
  const topLevelNodes = Array.isArray(docJson?.content) ? docJson.content : []
  const entries: SyncBlockEntry[] = []
  let incomingTextLen = 0
  let globalOrderCounter = 0

  const visit = (nodes: any[], parentBlockId: string | null) => {
    for (const node of nodes) {
      if (!node || typeof node !== 'object') continue

      if (node.type === 'dateDivider') {
        const date = typeof node.attrs?.date === 'string' ? node.attrs.date.trim() : ''
        if (!date) continue

        const blockId = (node.attrs?.blockId as string) || generateBlockId()
        const sort_order = `a${(globalOrderCounter++).toString().padStart(5, '0')}`
        const level =
          node.attrs?.level === 'year' || node.attrs?.level === 'month' ? node.attrs.level : 'day'
        const collapsed = Boolean(node.attrs?.collapsed)
        const content_json = JSON.stringify({
          type: 'dateDivider',
          attrs: { level, date, collapsed },
        })
        entries.push({
          kind: 'dateDivider',
          blockId,
          parentBlockId,
          type: 'dateDivider',
          content_json,
          content_text: date,
          sort_order,
          updated_at: Date.now(),
          bindings: [],
        })
        continue
      }

      if (node.type !== 'boxBlock') continue

      const blockId = (node.attrs?.blockId as string) || generateBlockId()
      const syncGroupId =
        typeof node.attrs?.syncGroupId === 'string' && node.attrs.syncGroupId
          ? node.attrs.syncGroupId
          : null
      const updated_at = Number(node.attrs?.updatedAt) || Date.now()
      const created_at =
        typeof node.attrs?.createdAt === 'number' && Number.isFinite(node.attrs.createdAt)
          ? node.attrs.createdAt
          : undefined
      const bindings: SyncBoxTagBinding[] = getBoxTagBindings(node.attrs).map((b) => ({
        instanceId: b.instanceId,
        tagId: b.tagId,
        presetId: b.presetId ?? null,
      }))
      const sort_order = `a${(globalOrderCounter++).toString().padStart(5, '0')}`

      const rawChildren = Array.isArray(node.content) ? node.content : []
      const serializedChildren: any[] = []
      const childBoxes: any[] = []

      for (const child of rawChildren) {
        if (child?.type === 'boxBlock') {
          const childId = (child.attrs?.blockId as string) || generateBlockId()
          serializedChildren.push({ type: 'boxRef', blockId: childId })
          childBoxes.push({
            ...child,
            attrs: { ...child.attrs, blockId: childId },
          })
        } else {
          serializedChildren.push(child)
        }
      }

      const content_text = extractBoxPlainText(serializedChildren)
      incomingTextLen += content_text.trim().length

      const boxJsonAttrs: Record<string, unknown> = {
        width: typeof node.attrs?.width === 'number' ? node.attrs.width : 100,
        collapsed: Boolean(node.attrs?.collapsed),
      }
      if (typeof node.attrs?.backgroundColor === 'string' && node.attrs.backgroundColor.trim()) {
        boxJsonAttrs.backgroundColor = node.attrs.backgroundColor.trim()
      }
      const height = normalizePersistedBoxHeight(node.attrs?.height)
      if (height != null) {
        boxJsonAttrs.height = height
      }
      const lastHeight = normalizePersistedBoxHeight(node.attrs?.lastHeight)
      if (lastHeight != null) {
        boxJsonAttrs.lastHeight = lastHeight
      }
      if (
        typeof node.attrs?.customCreatedAt === 'number' &&
        Number.isFinite(node.attrs.customCreatedAt)
      ) {
        boxJsonAttrs.customCreatedAt = node.attrs.customCreatedAt
        boxJsonAttrs.customCreatedAtHasTime = node.attrs.customCreatedAtHasTime !== false
      }
      if (node.attrs?.timestampSource === 'manual' || node.attrs?.timestampSource === 'imported') {
        boxJsonAttrs.timestampSource = node.attrs.timestampSource
      }

      const content_json = JSON.stringify({
        type: 'boxBlock',
        attrs: boxJsonAttrs,
        content: serializedChildren,
      })

      let blockType = 'boxBlock'
      if (serializedChildren.length === 1 && serializedChildren[0]?.type !== 'boxRef') {
        const onlyChild = serializedChildren[0]
        if (onlyChild?.type === 'heading') {
          blockType = `heading${onlyChild.attrs?.level || 1}`
        } else if (onlyChild?.type) {
          blockType = onlyChild.type
        }
      }

      entries.push({
        kind: 'boxBlock',
        blockId,
        parentBlockId,
        syncGroupId,
        type: blockType,
        content_json,
        content_text,
        sort_order,
        created_at,
        updated_at,
        bindings,
      })

      if (childBoxes.length > 0) {
        visit(childBoxes, blockId)
      }
    }
  }

  visit(topLevelNodes, null)
  return { documentId, entries, incomingTextLen }
}

/**
 * Atomic single-transaction persistence service for document box trees.
 * Allows the frontend to save an entire document in a single HTTP RPC call.
 */
export class DocumentSyncService {
  constructor(
    private db: DatabaseAdapter,
    private blockRepo: BlockRepository,
    private tagRepo: TagRepository,
    private assetRepo?: AssetRepository,
    private snapshotRepo?: SnapshotRepository
  ) {}

  syncDocumentBoxes(payload: BoxDocSyncPayload): void {
    const { documentId, entries, incomingTextLen } = payload

    runInTransaction(this.db, () => {
      const existingBlocks = this.blockRepo.getBlocksByDocument(documentId)
      const existingMap = new Map(existingBlocks.map((b) => [b.id, b]))
      const batchExistingTags = this.tagRepo.getBatchEntityTagsAndValues(
        existingBlocks.map((b) => ({ entityType: 'block' as const, entityId: b.id }))
      )

      const incomingIds = new Set(entries.map((e) => e.blockId))

      // Major-change pre-capture BEFORE mutating SQLite
      if (this.snapshotRepo && existingBlocks.length > 0) {
        try {
          let removedSubstantiveCount = 0
          let oldTextLen = 0
          for (const b of existingBlocks) {
            if (b.type !== 'dateDivider') {
              oldTextLen += (b.content_text || '').trim().length
            }
            if (!incomingIds.has(b.id)) {
              const tagCount = (batchExistingTags.tagsByKey[`block:${b.id}`] || []).length
              if (isSubstantiveBlock(b, tagCount)) {
                removedSubstantiveCount++
              }
            }
          }
          const isMajorDrop =
            removedSubstantiveCount >= 2 ||
            (oldTextLen - incomingTextLen >= 50 && incomingTextLen <= oldTextLen * 0.7)
          if (isMajorDrop) {
            this.snapshotRepo.captureSnapshot(documentId, {
              trigger: 'major_change',
              label: '大改动前自动抢拍',
            })
          }
        } catch (err) {
          console.error('Major-change pre-snapshot failed:', err)
        }
      }

      for (const entry of entries) {
        const existing = existingMap.get(entry.blockId)
        let shouldPropagateSyncGroup = false
        let tagsChangedForSync = false

        if (!existing) {
          const trashedExisting = this.blockRepo.getBlock(entry.blockId, true)
          if (trashedExisting) {
            // Resurrected by undo after a recent soft-delete: restore in place to avoid PK collision
            this.blockRepo.restoreBlockInPlace(entry.blockId)
            this.blockRepo.updateBlock(entry.blockId, {
              parent_block_id: entry.parentBlockId,
              sync_group_id: entry.syncGroupId ?? null,
              type: entry.type,
              content_json: entry.content_json,
              content_text: entry.content_text,
              sort_order: entry.sort_order,
              updated_at: entry.updated_at,
            })
          } else {
            this.blockRepo.createBlock({
              id: entry.blockId,
              document_id: documentId,
              parent_block_id: entry.parentBlockId,
              sync_group_id: entry.syncGroupId ?? null,
              type: entry.type,
              content_json: entry.content_json,
              content_text: entry.content_text,
              sort_order: entry.sort_order,
              created_at: entry.created_at,
            })
          }

          if (entry.kind === 'boxBlock' && entry.bindings.length > 0) {
            this.tagRepo.setBlockTagInstances(
              entry.blockId,
              entry.bindings.map((b) => ({
                instance_id: b.instanceId,
                tag_id: b.tagId,
                preset_id: b.presetId ?? null,
              }))
            )
            tagsChangedForSync = true
          }
          if (entry.kind === 'boxBlock' && entry.syncGroupId) {
            shouldPropagateSyncGroup = true
          }
        } else {
          const contentChanged =
            existing.content_text !== entry.content_text ||
            existing.content_json !== entry.content_json
          const syncLinkChanged = (existing.sync_group_id ?? null) !== (entry.syncGroupId ?? null)
          const needsUpdate =
            existing.parent_block_id !== entry.parentBlockId ||
            syncLinkChanged ||
            contentChanged ||
            existing.type !== entry.type ||
            existing.sort_order !== entry.sort_order

          if (needsUpdate) {
            this.blockRepo.updateBlock(entry.blockId, {
              parent_block_id: entry.parentBlockId,
              sync_group_id: entry.syncGroupId ?? null,
              type: entry.type,
              content_json: entry.content_json,
              content_text: entry.content_text,
              sort_order: entry.sort_order,
              updated_at: entry.updated_at,
            })
          }

          if (entry.kind === 'boxBlock') {
            const existingInstances = batchExistingTags.tagsByKey[`block:${entry.blockId}`] || []
            const tagsChanged =
              existingInstances.length !== entry.bindings.length ||
              existingInstances.some(
                (inst, i) =>
                  inst.tag_id !== entry.bindings[i]?.tagId ||
                  (inst.instance_id ?? '') !== (entry.bindings[i]?.instanceId ?? '') ||
                  (inst.preset_id ?? '') !== (entry.bindings[i]?.presetId ?? '')
              )
            if (tagsChanged) {
              this.tagRepo.setBlockTagInstances(
                entry.blockId,
                entry.bindings.map((b) => ({
                  instance_id: b.instanceId,
                  tag_id: b.tagId,
                  preset_id: b.presetId ?? null,
                }))
              )
              tagsChangedForSync = true
            }
            if (entry.syncGroupId && (contentChanged || syncLinkChanged || tagsChanged)) {
              shouldPropagateSyncGroup = true
            }
          }
        }

        // Propagate synced box canonical body + own tags/values to sibling instances (keeping sibling width/collapsed/timestamps)
        if (entry.kind === 'boxBlock' && entry.syncGroupId && shouldPropagateSyncGroup) {
          let parsedEntry: any = null
          try {
            parsedEntry = JSON.parse(entry.content_json)
          } catch {
            parsedEntry = null
          }
          const canonicalContent = Array.isArray(parsedEntry?.content)
            ? parsedEntry.content.filter((c: any) => c?.type !== 'boxRef')
            : []
          const canonicalJson = JSON.stringify({
            type: 'boxBlock',
            content: canonicalContent.length > 0 ? canonicalContent : [{ type: 'paragraph' }],
          })
          this.blockRepo.upsertSyncGroup(entry.syncGroupId, canonicalJson, entry.content_text)

          const siblings = this.blockRepo
            .getBlocksBySyncGroup(entry.syncGroupId)
            .filter((sib) => sib.id !== entry.blockId)

          if (siblings.length > 0) {
            const sourceValues = tagsChangedForSync
              ? this.tagRepo.getBatchEntityTagsAndValues([
                  { entityType: 'block', entityId: entry.blockId },
                ]).valuesByKey[`block:${entry.blockId}`] || []
              : []

            for (const sib of siblings) {
              let parsedSib: any = null
              try {
                parsedSib = JSON.parse(sib.content_json)
              } catch {
                parsedSib = null
              }
              const sibAttrs =
                parsedSib?.attrs && typeof parsedSib.attrs === 'object' ? parsedSib.attrs : {}
              const sibBoxRefs = Array.isArray(parsedSib?.content)
                ? parsedSib.content.filter((c: any) => c?.type === 'boxRef')
                : []
              const nextSibJson = JSON.stringify({
                type: 'boxBlock',
                attrs: sibAttrs,
                content:
                  canonicalContent.length > 0 || sibBoxRefs.length > 0
                    ? [...canonicalContent, ...sibBoxRefs]
                    : [{ type: 'paragraph' }],
              })
              if (nextSibJson !== sib.content_json || entry.content_text !== sib.content_text) {
                this.blockRepo.updateBlock(sib.id, {
                  content_json: nextSibJson,
                  content_text: entry.content_text,
                  type: entry.type,
                  updated_at: entry.updated_at,
                })
              }
              if (tagsChangedForSync) {
                this.tagRepo.setBlockTagInstances(
                  sib.id,
                  entry.bindings.map((b) => ({
                    instance_id: b.instanceId,
                    tag_id: b.tagId,
                    preset_id: b.presetId ?? null,
                  }))
                )
                for (const val of sourceValues) {
                  this.tagRepo.setBlockTagValue({
                    block_id: sib.id,
                    tag_id: val.tag_id,
                    instance_id: val.instance_id,
                    property_id: val.property_id,
                    val_json: val.val_json,
                    val_num_min: val.val_num_min ?? undefined,
                    val_num_max: val.val_num_max ?? undefined,
                  })
                }
              }
            }
          }
        }

        if (
          this.assetRepo &&
          entry.kind === 'boxBlock' &&
          (!existing || existing.content_json !== entry.content_json)
        ) {
          const assetRefs = extractAssetRefsFromContentJson(entry.content_json)
          const syncedRefs: SyncBlockAssetRef[] = []
          for (const ref of assetRefs) {
            if (ref.kind === 'assetId') {
              const existingAsset = this.assetRepo.getAsset(ref.assetId, true)
              if (existingAsset) {
                syncedRefs.push({ assetId: existingAsset.id, role: ref.role })
              }
            } else {
              const { asset } = this.assetRepo.upsertAssetByPath({
                root_id: DEFAULT_STORAGE_ROOT_ID,
                relative_path: ref.relativePath,
                sha256: ref.sha256,
                original_name: ref.originalName,
                ext: ref.ext,
                mime_type: ref.mimeType,
                asset_kind: 'image',
                preview_status: 'ready',
              })
              syncedRefs.push({ assetId: asset.id, role: ref.role })
            }
          }
          this.assetRepo.syncBlockAssets(entry.blockId, syncedRefs)
        }
      }

      // Soft-delete substantive removed blocks (and their removed ancestors/subtree);
      // hard-delete blank boxes and dateDividers with no substantive descendants.
      const removedBlocks = existingBlocks.filter((b) => !incomingIds.has(b.id))
      if (removedBlocks.length > 0) {
        const removedMap = new Map(removedBlocks.map((b) => [b.id, b]))
        const toSoftDeleteIds = new Set<string>()
        for (const b of removedBlocks) {
          const tagCount = (batchExistingTags.tagsByKey[`block:${b.id}`] || []).length
          if (isSubstantiveBlock(b, tagCount)) {
            toSoftDeleteIds.add(b.id)
            let parentId = b.parent_block_id
            const guard = new Set<string>([b.id])
            while (parentId && removedMap.has(parentId) && !guard.has(parentId)) {
              guard.add(parentId)
              toSoftDeleteIds.add(parentId)
              parentId = removedMap.get(parentId)!.parent_block_id
            }
          }
        }

        const deleteTs = Date.now()
        for (const b of removedBlocks) {
          if (toSoftDeleteIds.has(b.id)) {
            this.blockRepo.trashBlock(b.id, deleteTs)
          } else {
            this.blockRepo.deleteBlock(b.id)
          }
        }
      }

      // Periodic 5-minute auto-snapshot after saving
      if (this.snapshotRepo) {
        try {
          this.snapshotRepo.captureAutoSnapshotIfDue(documentId, 5 * 60 * 1000)
        } catch (err) {
          console.error('Auto-snapshot after save failed:', err)
        }
      }
    })
  }
}
