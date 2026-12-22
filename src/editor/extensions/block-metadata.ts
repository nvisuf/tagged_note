import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { generateBlockId } from '../block-operations'
import { getBoxTagBindings, getTagIdsFromBindings, mergeBoxTagBindings, type BoxTagBinding } from '../../utils/tag-instance'

export interface BlockMetadataOptions {
  types?: string[]
}

function getOwnBodyNodes(node: ProseMirrorNode): ProseMirrorNode[] {
  if (node.type.name === 'blockContainer') {
    return node.firstChild ? [node.firstChild] : []
  }
  const result: ProseMirrorNode[] = []
  for (let i = 0; i < node.childCount; i++) {
    const child = node.child(i)
    if (child.type.name !== 'boxBlock') {
      result.push(child)
    }
  }
  return result
}

function ownBodyChanged(oldNodes: ProseMirrorNode[], newNodes: ProseMirrorNode[]): boolean {
  if (oldNodes.length !== newNodes.length) return true
  for (let i = 0; i < oldNodes.length; i++) {
    if (!oldNodes[i].eq(newNodes[i])) return true
  }
  return false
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
          syncGroupId: {
            default: null,
            parseHTML: (element) => element.getAttribute('data-sync-group-id') || null,
            renderHTML: (attributes) => {
              if (!attributes.syncGroupId) return {}
              return { 'data-sync-group-id': attributes.syncGroupId }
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
          customCreatedAt: {
            default: null,
            parseHTML: (element) => {
              const val = element.getAttribute('data-custom-created-at')
              return val ? Number(val) : null
            },
            renderHTML: (attributes) => {
              if (attributes.customCreatedAt == null) return {}
              return { 'data-custom-created-at': String(attributes.customCreatedAt) }
            },
            keepOnSplit: false,
          },
          customCreatedAtHasTime: {
            default: true,
            parseHTML: (element) => element.getAttribute('data-custom-created-at-has-time') !== 'false',
            renderHTML: (attributes) => {
              if (attributes.customCreatedAtHasTime !== false) return {}
              return { 'data-custom-created-at-has-time': 'false' }
            },
            keepOnSplit: false,
          },
          timestampSource: {
            default: 'auto',
            parseHTML: (element) => {
              const val = element.getAttribute('data-timestamp-source')
              return val === 'manual' || val === 'imported' ? val : 'auto'
            },
            renderHTML: (attributes) => {
              if (!attributes.timestampSource || attributes.timestampSource === 'auto') return {}
              return { 'data-timestamp-source': String(attributes.timestampSource) }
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
          tagInstances: {
            default: [],
            parseHTML: (element) => {
              const val = element.getAttribute('data-tag-instances')
              try {
                return val ? JSON.parse(val) : []
              } catch {
                return []
              }
            },
            renderHTML: (attributes) => {
              if (!attributes.tagInstances || !attributes.tagInstances.length) return {}
              return { 'data-tag-instances': JSON.stringify(attributes.tagInstances) }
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
    const editor = this.editor

    const pendingUpdatedAtBlockIds = new Set<string>()
    let microtaskScheduled = false

    const scheduleUpdatedAtFlush = () => {
      if (microtaskScheduled) return
      microtaskScheduled = true
      queueMicrotask(() => {
        microtaskScheduled = false
        if (pendingUpdatedAtBlockIds.size === 0) return
        const ids = new Set(pendingUpdatedAtBlockIds)
        pendingUpdatedAtBlockIds.clear()
        const view = editor.view
        if (!view || view.isDestroyed || view.composing) return
        const now = Date.now()
        const tr = view.state.tr
        let changed = false
        view.state.doc.descendants((node, pos) => {
          if (types.includes(node.type.name) && node.attrs.blockId && ids.has(node.attrs.blockId)) {
            const lastUpdated = Number(node.attrs.updatedAt) || 0
            if (now - lastUpdated > 1000) {
              tr.setNodeAttribute(pos, 'updatedAt', now)
              changed = true
            }
          }
        })
        if (changed) {
          tr.setMeta('addToHistory', false)
          tr.setMeta('blockMetadataTimestampUpdate', true)
          view.dispatch(tr)
        }
      })
    }

    return [
      new Plugin({
        key: blockMetadataPluginKey,
        appendTransaction(transactions, oldState, newState) {
          const docChanged = transactions.some((tr) => tr.docChanged)
          if (!docChanged) return null
          if (
            transactions.every(
              (tr) =>
                tr.getMeta('fromPeerSync') ||
                tr.getMeta('fromSyncGroup') ||
                tr.getMeta('blockMetadataTimestampUpdate')
            )
          ) {
            return null
          }

          const isComposing = Boolean(editor.view?.composing)
          const tr = newState.tr
          let modified = false

          // Collect all old block containers across entire tree
          const oldBlockMap = new Map<string, { tags: string[]; tagInstances: BoxTagBinding[]; bodyNodes: ProseMirrorNode[] }>()
          const oldOrder: Array<{ id: string; tags: string[]; tagInstances: BoxTagBinding[] }> = []

          oldState.doc.descendants((node) => {
            if (types.includes(node.type.name) && node.attrs.blockId) {
              const tags = Array.isArray(node.attrs.tags) ? node.attrs.tags : []
              const tagInstances = getBoxTagBindings(node.attrs)
              const bodyNodes = getOwnBodyNodes(node)
              oldOrder.push({ id: node.attrs.blockId, tags, tagInstances })
              oldBlockMap.set(node.attrs.blockId, { tags, tagInstances, bodyNodes })
            }
          })

          // Walk new doc tree to ensure unique blockId and updated timestamps
          const seenIds = new Set<string>()
          const newBlockIdMap = new Map<string, number>()
          const now = Date.now()

          newState.doc.descendants((node, pos) => {
            if (types.includes(node.type.name)) {
              let id = node.attrs.blockId as string | null
              const isDuplicate = Boolean(id && seenIds.has(id))

              if (!id || isDuplicate) {
                id = generateBlockId()
                tr.setNodeMarkup(pos, undefined, {
                  ...node.attrs,
                  blockId: id,
                  syncGroupId: isDuplicate ? null : (node.attrs.syncGroupId ?? null),
                  createdAt: now,
                  updatedAt: now,
                  customCreatedAt: null,
                  customCreatedAtHasTime: true,
                  timestampSource: 'auto',
                  tags: [], // 铁律 1: 新建或拆出块强制清空 tags
                  tagInstances: [],
                  collapsed: isDuplicate ? false : Boolean(node.attrs.collapsed),
                })
                seenIds.add(id)
                newBlockIdMap.set(id, pos)
                modified = true
              } else {
                seenIds.add(id)
                newBlockIdMap.set(id, pos)

                // Defer updatedAt refresh to a microtask so we never mutate doc synchronously
                // during Tiptap's InputRule `inputTransaction` (which checks doc equality and
                // aborts the rule if appendTransaction changes `updatedAt`).
                if (!isComposing) {
                  const oldEntry = oldBlockMap.get(id)
                  const newBodyNodes = getOwnBodyNodes(node)
                  if (oldEntry && ownBodyChanged(oldEntry.bodyNodes, newBodyNodes)) {
                    const lastUpdated = Number(node.attrs.updatedAt) || 0
                    if (now - lastUpdated > 1000) {
                      pendingUpdatedAtBlockIds.add(id)
                      scheduleUpdatedAtFlush()
                    }
                  }
                }
              }
            }
          })

          // Fallback merge detection
          if (!transactions.some((t) => t.getMeta('blockContainerMerged') || t.getMeta('blockExplicitlyRemoved'))) {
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
                    const currentBindings = getBoxTagBindings(targetNode.attrs)
                    const mergedBindings = mergeBoxTagBindings(currentBindings, oldBlock.tagInstances)
                    const mergedTags = Array.from(
                      new Set([...currentTags, ...oldBlock.tags, ...getTagIdsFromBindings(mergedBindings)])
                    )
                    if (
                      mergedTags.length !== currentTags.length ||
                      mergedBindings.length !== currentBindings.length
                    ) {
                      tr.setNodeMarkup(prevPos, undefined, {
                        ...targetNode.attrs,
                        tags: mergedTags,
                        tagInstances: mergedBindings,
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
