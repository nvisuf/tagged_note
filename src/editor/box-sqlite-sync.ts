import type { Editor } from '@tiptap/core'
import type { BlockRepository } from '../db/repositories/block-repo'
import type { TagRepository } from '../db/repositories/tag-repo'
import type { AssetRepository, SyncBlockAssetRef } from '../db/repositories/asset-repo'
import type { SnapshotRepository } from '../db/repositories/snapshot-repo'
import type { MaybeAsyncRepo } from '../db/rpc-client'
import type { Block, EntityTagInstance } from '../types/domain'
import { generateBlockId } from './block-operations'
import { getBoxTagBindings } from '../utils/tag-instance'
import { extractAssetRefsFromContentJson } from '../db/backfill-assets'
import { DEFAULT_STORAGE_ROOT_ID } from '../db/migrations'

const INLINE_WRAPPER_TYPES = new Set(['paragraph', 'heading', 'text'])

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

function convertLegacyBlockContent(b: Block): {
  ownNodes: any[]
  collapsed: boolean
  width: number
} {
  let ownNodes: any[] = []
  let collapsed = false
  let width = 100

  try {
    if (b.content_json) {
      const parsed = JSON.parse(b.content_json)
      if (parsed.type === 'blockBody' && Array.isArray(parsed.content) && parsed.content.length > 0) {
        ownNodes = parsed.content
      } else if (parsed.type === 'blockContainer' && Array.isArray(parsed.content)) {
        const bodyChild = parsed.content.find((c: any) => c.type === 'blockBody')
        if (bodyChild && Array.isArray(bodyChild.content) && bodyChild.content.length > 0) {
          ownNodes = bodyChild.content
        } else {
          ownNodes = parsed.content.filter((c: any) => c.type !== 'blockContainer')
        }
        collapsed = Boolean(parsed.attrs?.collapsed)
      } else if (
        parsed.type === 'bulletList' ||
        parsed.type === 'orderedList' ||
        parsed.type === 'taskList' ||
        parsed.type === 'blockquote' ||
        parsed.type === 'codeBlock' ||
        parsed.type === 'image' ||
        parsed.type === 'heading' ||
        parsed.type === 'paragraph' ||
        parsed.type === 'table' ||
        parsed.type === 'blockMath' ||
        parsed.type === 'rawHtmlBlock'
      ) {
        ownNodes = [parsed]
      } else {
        let textContent: any[] | undefined
        if (Array.isArray(parsed.content)) {
          textContent = parsed.content
        } else if (typeof parsed.text === 'string' && parsed.text.length > 0) {
          textContent = [{ type: 'text', text: parsed.text }]
        } else if (b.content_text) {
          textContent = [{ type: 'text', text: b.content_text }]
        }

        if (b.type === 'heading1' || b.type === 'heading2' || b.type === 'heading3') {
          const level = b.type === 'heading1' ? 1 : b.type === 'heading2' ? 2 : 3
          ownNodes = [{ type: 'heading', attrs: { level }, ...(textContent?.length ? { content: textContent } : {}) }]
        } else if (b.type === 'quote' || b.type === 'blockquote') {
          ownNodes = [{ type: 'blockquote', content: [{ type: 'paragraph', ...(textContent?.length ? { content: textContent } : {}) }] }]
        } else if (b.type === 'codeBlock' || b.type === 'code') {
          ownNodes = [{ type: 'codeBlock', ...(textContent?.length ? { content: textContent } : {}) }]
        } else {
          ownNodes = [{ type: 'paragraph', ...(textContent?.length ? { content: textContent } : {}) }]
        }
      }
    }
  } catch {
    ownNodes = [
      {
        type: 'paragraph',
        ...(b.content_text ? { content: [{ type: 'text', text: b.content_text }] } : {}),
      },
    ]
  }

  if (ownNodes.length === 0) {
    ownNodes = [{ type: 'paragraph' }]
  }

  return { ownNodes, collapsed, width }
}

/**
 * Loads `boxBlock` tree from SQLite, preserving interleaved order via `{ type: 'boxRef', blockId }`
 * while staying backward-compatible with legacy `blockContainer` / `doc` rows.
 */
export async function loadBoxDocFromSqlite(
  documentId: string,
  blockRepo: MaybeAsyncRepo<BlockRepository>,
  tagRepo: MaybeAsyncRepo<TagRepository>
) {
  const blocks = await blockRepo.getBlocksByDocument(documentId)

  if (blocks.length === 0) {
    const now = Date.now()
    return {
      type: 'doc',
      content: [
        {
          type: 'boxBlock',
          attrs: {
            blockId: generateBlockId(),
            createdAt: now,
            updatedAt: now,
            tags: [],
            width: 100,
            collapsed: false,
          },
          content: [{ type: 'paragraph' }],
        },
      ],
    }
  }

  const batchTagsResult = await tagRepo.getBatchEntityTagsAndValues(
    blocks.map((b) => ({ entityType: 'block' as const, entityId: b.id }))
  )
  const tagInstancesByBlockId = new Map<string, EntityTagInstance[]>()
  for (const b of blocks) {
    tagInstancesByBlockId.set(b.id, batchTagsResult.tagsByKey[`block:${b.id}`] || [])
  }

  const blockById = new Map<string, Block>()
  const childrenMap = new Map<string | null, Block[]>()
  for (const b of blocks) {
    blockById.set(b.id, b)
  }
  for (const b of blocks) {
    const parentId = b.parent_block_id && blockById.has(b.parent_block_id) ? b.parent_block_id : null
    const list = childrenMap.get(parentId) || []
    list.push(b)
    childrenMap.set(parentId, list)
  }

  const visitedIds = new Set<string>()

  const buildBoxNode = (b: Block): any | null => {
    if (visitedIds.has(b.id)) return null
    visitedIds.add(b.id)

    const tagInstances = tagInstancesByBlockId.get(b.id) || []
    const tags = Array.from(new Set(tagInstances.map((inst) => inst.tag_id)))
    let width = 100
    let collapsed = false
    const content: any[] = []

    let parsed: any = null
    if (b.content_json) {
      try {
        parsed = JSON.parse(b.content_json)
      } catch {
        parsed = null
      }
    }

    if (b.type === 'dateDivider' || parsed?.type === 'dateDivider') {
      const date = (typeof parsed?.attrs?.date === 'string' ? parsed.attrs.date : b.content_text || '').trim()
      if (!date) return null
      return {
        type: 'dateDivider',
        attrs: {
          blockId: b.id,
          level: parsed?.attrs?.level === 'year' || parsed?.attrs?.level === 'month' ? parsed.attrs.level : 'day',
          date,
          collapsed: Boolean(parsed?.attrs?.collapsed),
        },
      }
    }

    if (parsed?.type === 'boxBlock') {
      width = typeof parsed.attrs?.width === 'number' ? parsed.attrs.width : 100
      collapsed = Boolean(parsed.attrs?.collapsed)
      const rawContent = Array.isArray(parsed.content) ? parsed.content : []

      for (const item of rawContent) {
        if (item?.type === 'boxRef' && typeof item.blockId === 'string') {
          const childBlock = blockById.get(item.blockId)
          if (childBlock) {
            const built = buildBoxNode(childBlock)
            if (built) content.push(built)
          }
        } else if (item && item.type) {
          content.push(item)
        }
      }

      // Append any orphaned children whose parent_block_id points here
      for (const childBlock of childrenMap.get(b.id) || []) {
        if (!visitedIds.has(childBlock.id)) {
          const built = buildBoxNode(childBlock)
          if (built) content.push(built)
        }
      }
    } else {
      const legacy = convertLegacyBlockContent(b)
      width = legacy.width
      collapsed = legacy.collapsed
      content.push(...legacy.ownNodes)

      for (const childBlock of childrenMap.get(b.id) || []) {
        const built = buildBoxNode(childBlock)
        if (built) content.push(built)
      }
    }

    if (content.length === 0) {
      content.push({ type: 'paragraph' })
    }

    const customCreatedAt =
      typeof parsed?.attrs?.customCreatedAt === 'number' && Number.isFinite(parsed.attrs.customCreatedAt)
        ? parsed.attrs.customCreatedAt
        : null
    const customCreatedAtHasTime = parsed?.attrs?.customCreatedAtHasTime !== false
    const timestampSource =
      parsed?.attrs?.timestampSource === 'manual' || parsed?.attrs?.timestampSource === 'imported'
        ? parsed.attrs.timestampSource
        : 'auto'

    return {
      type: 'boxBlock',
      attrs: {
        blockId: b.id,
        createdAt: b.created_at,
        updatedAt: b.updated_at,
        customCreatedAt,
        customCreatedAtHasTime,
        timestampSource,
        tags,
        tagInstances: tagInstances.map((inst) => ({
          instanceId: inst.instance_id ?? '',
          tagId: inst.tag_id,
          ...(inst.preset_id ? { presetId: inst.preset_id } : {}),
        })),
        width,
        collapsed,
      },
      content,
    }
  }

  const topLevelBlocks = childrenMap.get(null) || []
  const topNodes = topLevelBlocks.map(buildBoxNode).filter(Boolean)

  if (topNodes.length === 0) {
    const now = Date.now()
    return {
      type: 'doc',
      content: [
        {
          type: 'boxBlock',
          attrs: {
            blockId: generateBlockId(),
            createdAt: now,
            updatedAt: now,
            tags: [],
            width: 100,
            collapsed: false,
          },
          content: [{ type: 'paragraph' }],
        },
      ],
    }
  }

  return {
    type: 'doc',
    content: topNodes,
  }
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

function collectEditorBlockIdsAndTextLen(nodes: any[]): { ids: Set<string>; textLen: number } {
  const ids = new Set<string>()
  let textLen = 0
  const visit = (list: any[]) => {
    for (const node of list) {
      if (!node || typeof node !== 'object') continue
      if (node.type === 'boxBlock' || node.type === 'dateDivider') {
        if (typeof node.attrs?.blockId === 'string' && node.attrs.blockId) {
          ids.add(node.attrs.blockId)
        }
        if (node.type === 'boxBlock' && Array.isArray(node.content)) {
          const ownText = extractBoxPlainText(node.content)
          textLen += ownText.trim().length
          visit(node.content)
        }
      }
    }
  }
  visit(nodes)
  return { ids, textLen }
}

/**
 * Recursively persists the `boxBlock` tree to SQLite, preserving exact interleaved order
 * of inline/block nodes and child `boxBlock`s via `{ type: 'boxRef', blockId }`.
 */
export async function saveBoxDocToSqlite(
  documentId: string,
  editor: Editor,
  blockRepo: MaybeAsyncRepo<BlockRepository>,
  tagRepo: MaybeAsyncRepo<TagRepository>,
  assetRepo?: MaybeAsyncRepo<AssetRepository>,
  snapshotRepo?: MaybeAsyncRepo<SnapshotRepository>
) {
  const docJson = editor.getJSON()
  const topLevelNodes = docJson.content || []
  const existingBlocks = await blockRepo.getBlocksByDocument(documentId)
  const existingMap = new Map(existingBlocks.map((b) => [b.id, b]))

  const batchExistingTags = await tagRepo.getBatchEntityTagsAndValues(
    existingBlocks.map((b) => ({ entityType: 'block' as const, entityId: b.id }))
  )

  // Major-change pre-capture BEFORE mutating SQLite
  if (snapshotRepo && existingBlocks.length > 0) {
    try {
      const { ids: incomingIds, textLen: newTextLen } = collectEditorBlockIdsAndTextLen(topLevelNodes)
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
        (oldTextLen - newTextLen >= 50 && newTextLen <= oldTextLen * 0.7)
      if (isMajorDrop) {
        await snapshotRepo.captureSnapshot(documentId, {
          trigger: 'major_change',
          label: '大改动前自动抢拍',
        })
      }
    } catch (err) {
      console.error('Major-change pre-snapshot failed:', err)
    }
  }

  const newBlockIds = new Set<string>()
  let globalOrderCounter = 0

  const visitBoxes = async (nodes: any[], parentBlockId: string | null) => {
    for (const node of nodes) {
      if (node.type === 'dateDivider') {
        const date = typeof node.attrs?.date === 'string' ? node.attrs.date.trim() : ''
        if (!date) continue

        const blockId = (node.attrs?.blockId as string) || generateBlockId()
        newBlockIds.add(blockId)

        const sort_order = `a${(globalOrderCounter++).toString().padStart(5, '0')}`
        const level = node.attrs?.level === 'year' || node.attrs?.level === 'month' ? node.attrs.level : 'day'
        const collapsed = Boolean(node.attrs?.collapsed)
        const content_json = JSON.stringify({
          type: 'dateDivider',
          attrs: { level, date, collapsed },
        })
        const content_text = date

        if (!existingMap.has(blockId)) {
          const trashedExisting = await blockRepo.getBlock(blockId, true)
          if (trashedExisting) {
            await blockRepo.restoreBlockInPlace(blockId)
            await blockRepo.updateBlock(blockId, {
              parent_block_id: parentBlockId,
              type: 'dateDivider',
              content_json,
              content_text,
              sort_order,
              updated_at: Date.now(),
            })
          } else {
            await blockRepo.createBlock({
              id: blockId,
              document_id: documentId,
              parent_block_id: parentBlockId,
              type: 'dateDivider',
              content_json,
              content_text,
              sort_order,
            })
          }
        } else {
          const existing = existingMap.get(blockId)!
          const needsUpdate =
            existing.parent_block_id !== parentBlockId ||
            existing.content_text !== content_text ||
            existing.content_json !== content_json ||
            existing.type !== 'dateDivider' ||
            existing.sort_order !== sort_order

          if (needsUpdate) {
            await blockRepo.updateBlock(blockId, {
              parent_block_id: parentBlockId,
              type: 'dateDivider',
              content_json,
              content_text,
              sort_order,
              updated_at: Date.now(),
            })
          }
        }
        continue
      }

      if (node.type !== 'boxBlock') continue

      const blockId = (node.attrs?.blockId as string) || generateBlockId()
      newBlockIds.add(blockId)

      const updatedAt = Number(node.attrs?.updatedAt) || Date.now()
      const bindings = getBoxTagBindings(node.attrs)
      const sort_order = `a${(globalOrderCounter++).toString().padStart(5, '0')}`

      const rawChildren = Array.isArray(node.content) ? node.content : []
      const serializedChildren: any[] = []
      const childBoxes: any[] = []

      for (const child of rawChildren) {
        if (child.type === 'boxBlock') {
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
      const boxJsonAttrs: Record<string, unknown> = {
        width: typeof node.attrs?.width === 'number' ? node.attrs.width : 100,
        collapsed: Boolean(node.attrs?.collapsed),
      }
      if (typeof node.attrs?.customCreatedAt === 'number' && Number.isFinite(node.attrs.customCreatedAt)) {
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
      if (serializedChildren.length === 1 && serializedChildren[0].type !== 'boxRef') {
        const onlyChild = serializedChildren[0]
        if (onlyChild.type === 'heading') {
          blockType = `heading${onlyChild.attrs?.level || 1}`
        } else if (onlyChild.type) {
          blockType = onlyChild.type
        }
      }

      if (!existingMap.has(blockId)) {
        const trashedExisting = await blockRepo.getBlock(blockId, true)
        if (trashedExisting) {
          // Resurrected by undo after a recent soft-delete: restore in place to avoid PK collision
          await blockRepo.restoreBlockInPlace(blockId)
          await blockRepo.updateBlock(blockId, {
            parent_block_id: parentBlockId,
            type: blockType,
            content_json,
            content_text,
            sort_order,
            updated_at: updatedAt,
          })
        } else {
          await blockRepo.createBlock({
            id: blockId,
            document_id: documentId,
            parent_block_id: parentBlockId,
            type: blockType,
            content_json,
            content_text,
            sort_order,
            created_at:
              typeof node.attrs?.createdAt === 'number' && Number.isFinite(node.attrs.createdAt)
                ? node.attrs.createdAt
                : undefined,
          })
        }
        if (bindings.length > 0) {
          await tagRepo.setBlockTagInstances(
            blockId,
            bindings.map((b) => ({
              instance_id: b.instanceId,
              tag_id: b.tagId,
              preset_id: b.presetId ?? null,
            }))
          )
        }
      } else {
        const existing = existingMap.get(blockId)!
        const needsUpdate =
          existing.parent_block_id !== parentBlockId ||
          existing.content_text !== content_text ||
          existing.content_json !== content_json ||
          existing.type !== blockType ||
          existing.sort_order !== sort_order

        if (needsUpdate) {
          await blockRepo.updateBlock(blockId, {
            parent_block_id: parentBlockId,
            type: blockType,
            content_json,
            content_text,
            sort_order,
            updated_at: updatedAt,
          })
        }

        const existingInstances = batchExistingTags.tagsByKey[`block:${blockId}`] || []
        const tagsChanged =
          existingInstances.length !== bindings.length ||
          existingInstances.some(
            (inst, i) =>
              inst.tag_id !== bindings[i]?.tagId ||
              (inst.instance_id ?? '') !== (bindings[i]?.instanceId ?? '') ||
              (inst.preset_id ?? '') !== (bindings[i]?.presetId ?? '')
          )
        if (tagsChanged) {
          await tagRepo.setBlockTagInstances(
            blockId,
            bindings.map((b) => ({
              instance_id: b.instanceId,
              tag_id: b.tagId,
              preset_id: b.presetId ?? null,
            }))
          )
        }
      }

      if (assetRepo && (!existingMap.has(blockId) || existingMap.get(blockId)!.content_json !== content_json)) {
        const assetRefs = extractAssetRefsFromContentJson(content_json)
        const syncedRefs: SyncBlockAssetRef[] = []
        for (const ref of assetRefs) {
          if (ref.kind === 'assetId') {
            const existing = await assetRepo.getAsset(ref.assetId, true)
            if (existing) {
              syncedRefs.push({ assetId: existing.id, role: ref.role })
            }
          } else {
            const { asset } = await assetRepo.upsertAssetByPath({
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
        await assetRepo.syncBlockAssets(blockId, syncedRefs)
      }

      if (childBoxes.length > 0) {
        await visitBoxes(childBoxes, blockId)
      }
    }
  }

  await visitBoxes(topLevelNodes, null)

  // Soft-delete substantive removed blocks (and their removed ancestors/subtree);
  // hard-delete blank boxes and dateDividers with no substantive descendants.
  const removedBlocks = existingBlocks.filter((b) => !newBlockIds.has(b.id))
  if (removedBlocks.length > 0) {
    const removedMap = new Map(removedBlocks.map((b) => [b.id, b]))
    const toSoftDeleteIds = new Set<string>()
    for (const b of removedBlocks) {
      const tagCount = (batchExistingTags.tagsByKey[`block:${b.id}`] || []).length
      if (isSubstantiveBlock(b, tagCount)) {
        toSoftDeleteIds.add(b.id)
        // Keep any removed ancestors so the subtree hierarchy stays intact in Trash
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
        await blockRepo.trashBlock(b.id, deleteTs)
      } else {
        await blockRepo.deleteBlock(b.id)
      }
    }
  }

  // Periodic 5-minute auto-snapshot after saving
  if (snapshotRepo) {
    try {
      await snapshotRepo.captureAutoSnapshotIfDue(documentId, 5 * 60 * 1000)
    } catch (err) {
      console.error('Auto-snapshot after save failed:', err)
    }
  }
}
