import type { Editor } from '@tiptap/core'
import type { BlockRepository } from '../../db/repositories/block-repo'
import type { TagRepository } from '../../db/repositories/tag-repo'
import type { Block } from '../../types/domain'
import { generateBlockId } from '../block-operations'

/**
 * Loads blocks for a document from SQLite, reconstructing nested `blockContainer` trees
 * via `parent_block_id` (and auto-splitting legacy multi-item lists into per-line blocks).
 */
export function loadDocFromSqlite(
  documentId: string,
  blockRepo: BlockRepository,
  tagRepo: TagRepository
) {
  const blocks = blockRepo.getBlocksByDocument(documentId)

  if (blocks.length === 0) {
    const newId = generateBlockId()
    const now = Date.now()
    return {
      type: 'doc',
      content: [
        {
          type: 'blockContainer',
          attrs: {
            blockId: newId,
            createdAt: now,
            updatedAt: now,
            tags: [],
            collapsed: false,
          },
          content: [
            {
              type: 'blockBody',
              content: [{ type: 'paragraph' }],
            },
          ],
        },
      ],
    }
  }

  // Group blocks by parent_block_id
  const childrenMap = new Map<string | null, Block[]>()
  const blockIdSet = new Set(blocks.map((b) => b.id))

  for (const b of blocks) {
    const parentId = b.parent_block_id && blockIdSet.has(b.parent_block_id) ? b.parent_block_id : null
    const list = childrenMap.get(parentId) || []
    list.push(b)
    childrenMap.set(parentId, list)
  }

  const buildContainerNodes = (parentId: string | null): any[] => {
    const siblings = childrenMap.get(parentId) || []
    const result: any[] = []

    for (const b of siblings) {
      const tags = tagRepo.getBlockTags(b.id)
      let bodyContent: any[] = []
      let collapsed = false

      try {
        if (b.content_json) {
          const parsed = JSON.parse(b.content_json)
          if (parsed.type === 'blockBody' && Array.isArray(parsed.content) && parsed.content.length > 0) {
            bodyContent = parsed.content
          } else if (parsed.type === 'blockContainer' && Array.isArray(parsed.content)) {
            const bodyChild = parsed.content.find((c: any) => c.type === 'blockBody')
            if (bodyChild && Array.isArray(bodyChild.content) && bodyChild.content.length > 0) {
              bodyContent = bodyChild.content
            } else {
              bodyContent = parsed.content.filter((c: any) => c.type !== 'blockContainer')
            }
            collapsed = Boolean(parsed.attrs?.collapsed)
          } else if (
            parsed.type === 'bulletList' ||
            parsed.type === 'orderedList' ||
            parsed.type === 'blockquote' ||
            parsed.type === 'codeBlock' ||
            parsed.type === 'image' ||
            parsed.type === 'heading'
          ) {
            bodyContent = [parsed]
          } else {
            let textContent: any[] | undefined
            if (Array.isArray(parsed.content)) {
              textContent = parsed.content
            } else if (typeof parsed.text === 'string' && parsed.text.length > 0) {
              textContent = [{ type: 'text', text: parsed.text }]
            } else if (b.content_text) {
              textContent = [{ type: 'text', text: b.content_text }]
            }
            bodyContent = [buildLegacyInnerNode(b.type, textContent)]
          }
        }
      } catch {
        // ignore JSON parse failure
      }

      if (bodyContent.length === 0) {
        const fallbackText = b.content_text ? [{ type: 'text', text: b.content_text }] : undefined
        bodyContent = [buildLegacyInnerNode(b.type, fallbackText)]
      }

      // Split legacy multi-item list into individual blocks if it has no child blocks
      const nestedChildren = buildContainerNodes(b.id)
      if (
        nestedChildren.length === 0 &&
        bodyContent.length === 1 &&
        (bodyContent[0].type === 'bulletList' || bodyContent[0].type === 'orderedList') &&
        Array.isArray(bodyContent[0].content) &&
        bodyContent[0].content.length > 1
      ) {
        const listNode = bodyContent[0]
        listNode.content.forEach((item: any, idx: number) => {
          result.push({
            type: 'blockContainer',
            attrs: {
              blockId: idx === 0 ? b.id : generateBlockId(),
              createdAt: b.created_at,
              updatedAt: b.updated_at,
              tags: idx === 0 ? tags : [],
              collapsed: false,
            },
            content: [
              {
                type: 'blockBody',
                content: [{ type: listNode.type, attrs: listNode.attrs, content: [item] }],
              },
            ],
          })
        })
        continue
      }

      result.push({
        type: 'blockContainer',
        attrs: {
          blockId: b.id,
          createdAt: b.created_at,
          updatedAt: b.updated_at,
          tags,
          collapsed,
        },
        content: [
          {
            type: 'blockBody',
            content: bodyContent,
          },
          ...nestedChildren,
        ],
      })
    }

    return result
  }

  return {
    type: 'doc',
    content: buildContainerNodes(null),
  }
}

function buildLegacyInnerNode(blockType: string, textContent?: any[]) {
  if (blockType === 'heading1' || blockType === 'h1') {
    return { type: 'heading', attrs: { level: 1 }, ...(textContent?.length ? { content: textContent } : {}) }
  }
  if (blockType === 'heading2' || blockType === 'h2') {
    return { type: 'heading', attrs: { level: 2 }, ...(textContent?.length ? { content: textContent } : {}) }
  }
  if (blockType === 'heading3' || blockType === 'h3') {
    return { type: 'heading', attrs: { level: 3 }, ...(textContent?.length ? { content: textContent } : {}) }
  }
  if (blockType === 'heading') {
    return { type: 'heading', attrs: { level: 1 }, ...(textContent?.length ? { content: textContent } : {}) }
  }
  if (blockType === 'blockquote') {
    return {
      type: 'blockquote',
      content: [{ type: 'paragraph', ...(textContent?.length ? { content: textContent } : {}) }],
    }
  }
  if (blockType === 'codeBlock' || blockType === 'code') {
    return { type: 'codeBlock', ...(textContent?.length ? { content: textContent } : {}) }
  }
  return { type: 'paragraph', ...(textContent?.length ? { content: textContent } : {}) }
}

function extractPlainText(nodes: any[]): string {
  return nodes
    .map((item: any) => {
      if (item.text) return item.text
      if (Array.isArray(item.content)) return extractPlainText(item.content)
      return ''
    })
    .filter(Boolean)
    .join('\n')
}

/**
 * Recursively saves the entire `blockContainer` tree to SQLite with `parent_block_id` and per-block tags.
 */
export function saveDocToSqlite(
  documentId: string,
  editor: Editor,
  blockRepo: BlockRepository,
  tagRepo: TagRepository
) {
  const docJson = editor.getJSON()
  const topLevelNodes = docJson.content || []
  const existingBlocks = blockRepo.getBlocksByDocument(documentId)
  const existingMap = new Map(existingBlocks.map((b) => [b.id, b]))

  const newBlockIds = new Set<string>()
  let globalOrderCounter = 0

  const visitContainers = (nodes: any[], parentBlockId: string | null) => {
    for (const node of nodes) {
      if (node.type !== 'blockContainer') continue

      const blockId = (node.attrs?.blockId as string) || generateBlockId()
      newBlockIds.add(blockId)

      const updatedAt = Number(node.attrs?.updatedAt) || Date.now()
      const tags: string[] = Array.isArray(node.attrs?.tags) ? node.attrs.tags : []
      const sort_order = `a${(globalOrderCounter++).toString().padStart(5, '0')}`

      const children = Array.isArray(node.content) ? node.content : []
      const bodyNode = children.find((c: any) => c.type === 'blockBody') || { type: 'blockBody', content: [] }
      const bodyContent = Array.isArray(bodyNode.content) ? bodyNode.content : []

      const content_text = extractPlainText(bodyContent)
      const content_json = JSON.stringify({
        type: 'blockContainer',
        attrs: { collapsed: Boolean(node.attrs?.collapsed) },
        content: [bodyNode],
      })

      let blockType = 'blockContainer'
      if (bodyContent.length === 1) {
        const onlyChild = bodyContent[0] as any
        if (onlyChild.type === 'heading') {
          blockType = `heading${onlyChild.attrs?.level || 1}`
        } else if (onlyChild.type) {
          blockType = onlyChild.type
        }
      } else if (bodyContent.length > 1) {
        blockType = 'composite'
      }

      if (!existingMap.has(blockId)) {
        blockRepo.createBlock({
          id: blockId,
          document_id: documentId,
          parent_block_id: parentBlockId,
          type: blockType,
          content_json,
          content_text,
          sort_order,
        })
        if (tags.length > 0) {
          tagRepo.setBlockTags(blockId, tags)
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
          blockRepo.updateBlock(blockId, {
            parent_block_id: parentBlockId,
            type: blockType,
            content_json,
            content_text,
            sort_order,
            updated_at: updatedAt,
          })
        }

        const existingTags = tagRepo.getBlockTags(blockId)
        const tagsChanged =
          existingTags.length !== tags.length ||
          existingTags.some((t, i) => t !== tags[i])
        if (tagsChanged) {
          tagRepo.setBlockTags(blockId, tags)
        }
      }

      // Recurse into child blockContainers
      const childContainers = children.filter((c: any) => c.type === 'blockContainer')
      if (childContainers.length > 0) {
        visitContainers(childContainers, blockId)
      }
    }
  }

  visitContainers(topLevelNodes, null)

  for (const b of existingBlocks) {
    if (!newBlockIds.has(b.id)) {
      blockRepo.deleteBlock(b.id)
    }
  }
}
