import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { generateBlockId } from '../block-operations'

export interface BlockMetadataOptions {
  types?: string[]
}

export const blockMetadataPluginKey = new PluginKey('blockMetadataPlugin')

export const BlockMetadata = Extension.create<BlockMetadataOptions>({
  name: 'blockMetadata',

  addOptions() {
    return {
      types: ['blockContainer'],
    }
  },

  addGlobalAttributes() {
    const types = this.options.types ?? ['blockContainer']
    return [
      {
        types,
        attributes: {
          blockId: {
            default: null,
            parseHTML: (element) => element.getAttribute('data-block-id') || null,
            renderHTML: (attributes) => {
              if (!attributes.blockId) return {}
              return { 'data-block-id': attributes.blockId }
            },
            keepOnSplit: false,
          },
          createdAt: {
            default: null,
            parseHTML: (element) => {
              const val = element.getAttribute('data-created-at')
              return val ? Number(val) : null
            },
            renderHTML: (attributes) => {
              if (!attributes.createdAt) return {}
              return { 'data-created-at': String(attributes.createdAt) }
            },
            keepOnSplit: false,
          },
          updatedAt: {
            default: null,
            parseHTML: (element) => {
              const val = element.getAttribute('data-updated-at')
              return val ? Number(val) : null
            },
            renderHTML: (attributes) => {
              if (!attributes.updatedAt) return {}
              return { 'data-updated-at': String(attributes.updatedAt) }
            },
            keepOnSplit: false,
          },
          tags: {
            default: [],
            parseHTML: (element) => {
              const val = element.getAttribute('data-tags')
              try {
                return val ? JSON.parse(val) : []
              } catch {
                return []
              }
            },
            renderHTML: (attributes) => {
              if (!attributes.tags || !attributes.tags.length) return {}
              return { 'data-tags': JSON.stringify(attributes.tags) }
            },
            keepOnSplit: false,
          },
          collapsed: {
            default: false,
            parseHTML: (element) => element.getAttribute('data-collapsed') === 'true',
            renderHTML: (attributes) => {
              if (!attributes.collapsed) return {}
              return { 'data-collapsed': 'true' }
            },
            keepOnSplit: false,
          },
        },
      },
    ]
  },

  addProseMirrorPlugins() {
    const types = this.options.types ?? ['blockContainer']

    return [
      new Plugin({
        key: blockMetadataPluginKey,
        appendTransaction(transactions, oldState, newState) {
          const docChanged = transactions.some((tr) => tr.docChanged)
          if (!docChanged) return null

          const tr = newState.tr
          let modified = false

          // Collect all old blockContainers across entire tree
          const oldBlockMap = new Map<string, { tags: string[]; bodyNode: ProseMirrorNode | null }>()
          const oldOrder: Array<{ id: string; tags: string[] }> = []

          oldState.doc.descendants((node) => {
            if (types.includes(node.type.name) && node.attrs.blockId) {
              const tags = Array.isArray(node.attrs.tags) ? node.attrs.tags : []
              const bodyNode = node.firstChild
              oldOrder.push({ id: node.attrs.blockId, tags })
              oldBlockMap.set(node.attrs.blockId, { tags, bodyNode })
            }
          })

          // Walk new doc tree to ensure unique blockId and updated timestamps
          const seenIds = new Set<string>()
          const newBlockIdMap = new Map<string, number>()
          const now = Date.now()

          newState.doc.descendants((node, pos) => {
            if (types.includes(node.type.name)) {
              let id = node.attrs.blockId as string | null

              if (!id || seenIds.has(id)) {
                id = generateBlockId()
                tr.setNodeMarkup(pos, undefined, {
                  ...node.attrs,
                  blockId: id,
                  createdAt: now,
                  updatedAt: now,
                  tags: [], // 铁律 1: 新建或拆出块强制清空 tags
                  collapsed: false,
                })
                seenIds.add(id)
                newBlockIdMap.set(id, pos)
                modified = true
              } else {
                seenIds.add(id)
                newBlockIdMap.set(id, pos)

                // Refresh updatedAt when this block's own body content changes (throttled >1s)
                const oldEntry = oldBlockMap.get(id)
                const newBody = node.firstChild
                if (oldEntry?.bodyNode && newBody && !oldEntry.bodyNode.eq(newBody)) {
                  const lastUpdated = Number(node.attrs.updatedAt) || 0
                  if (now - lastUpdated > 1000) {
                    tr.setNodeMarkup(pos, undefined, {
                      ...node.attrs,
                      updatedAt: now,
                    })
                    modified = true
                  }
                }
              }
            }
          })

          // Fallback merge detection
          if (!transactions.some((t) => t.getMeta('blockContainerMerged'))) {
            for (let i = 0; i < oldOrder.length; i++) {
              const oldBlock = oldOrder[i]
              if (!newBlockIdMap.has(oldBlock.id) && oldBlock.tags.length > 0 && i > 0) {
                const prevPos = newBlockIdMap.get(oldOrder[i - 1].id)
                if (prevPos !== undefined) {
                  const targetNode = tr.doc.nodeAt(prevPos)
                  if (targetNode) {
                    const currentTags: string[] = Array.isArray(targetNode.attrs.tags)
                      ? targetNode.attrs.tags
                      : []
                    const mergedTags = Array.from(new Set([...currentTags, ...oldBlock.tags]))
                    if (mergedTags.length !== currentTags.length) {
                      tr.setNodeMarkup(prevPos, undefined, {
                        ...targetNode.attrs,
                        tags: mergedTags,
                        updatedAt: now,
                      })
                      modified = true
                    }
                  }
                }
              }
            }
          }

          return modified ? tr : null
        },
      }),
    ]
  },
})
