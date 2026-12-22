import type { Editor } from '@tiptap/core'
import { Fragment, type Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { BoxTagBinding } from '../utils/tag-instance'

export interface SyncedBoxBroadcastPatch {
  syncGroupId: string
  sourceBlockId: string
  bodyContentJSON: Record<string, any>[]
  tags: string[]
  tagInstances: BoxTagBinding[]
  updatedAt: number
}

export function generateSyncGroupId(): string {
  return `sg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

export function collectSyncGroupIdsFromJson(nodeJSON: Record<string, any>): Set<string> {
  const ids = new Set<string>()
  const visit = (raw: Record<string, any>) => {
    if (raw.type === 'boxBlock') {
      const sgId = typeof raw.attrs?.syncGroupId === 'string' ? raw.attrs.syncGroupId : ''
      if (sgId) ids.add(sgId)
    }
    if (Array.isArray(raw.content)) {
      for (const child of raw.content) {
        if (child && typeof child === 'object') visit(child)
      }
    }
  }
  visit(nodeJSON)
  return ids
}

export function hasAncestorSyncGroup(
  doc: ProseMirrorNode,
  pos: number,
  syncGroupIds: Set<string>
): boolean {
  if (syncGroupIds.size === 0) return false
  const clamped = Math.min(Math.max(0, pos), doc.content.size)
  const $pos = doc.resolve(clamped)
  for (let d = $pos.depth; d >= 1; d--) {
    const ancestor = $pos.node(d)
    if (ancestor.type.name === 'boxBlock') {
      const sgId = typeof ancestor.attrs.syncGroupId === 'string' ? ancestor.attrs.syncGroupId : ''
      if (sgId && syncGroupIds.has(sgId)) {
        return true
      }
    }
  }
  return false
}

export function extractSyncableBodyContentJSON(boxNode: ProseMirrorNode): Record<string, any>[] {
  const result: Record<string, any>[] = []
  boxNode.forEach((child) => {
    if (child.type.name !== 'boxBlock') {
      result.push(child.toJSON() as Record<string, any>)
    }
  })
  return result.length > 0 ? result : [{ type: 'paragraph' }]
}

/**
 * Applies a live synced-box patch to all matching `boxBlock` instances in `editor`
 * except `patch.sourceBlockId`, preserving each target instance's own `blockId`,
 * `width`, `collapsed`, timestamps, nested child boxes, and `syncGroupId`.
 */
export function applySyncedBoxPatchToEditor(
  editor: Editor,
  patch: SyncedBoxBroadcastPatch
): boolean {
  if (editor.isDestroyed) return false
  const { state } = editor
  const matches: Array<{ pos: number; node: ProseMirrorNode }> = []

  state.doc.descendants((node, pos) => {
    if (node.type.name === 'boxBlock') {
      const sgId = typeof node.attrs.syncGroupId === 'string' ? node.attrs.syncGroupId : ''
      const bId = typeof node.attrs.blockId === 'string' ? node.attrs.blockId : ''
      if (sgId === patch.syncGroupId && bId !== patch.sourceBlockId) {
        matches.push({ pos, node })
      }
    }
    return true
  })

  if (matches.length === 0) return false

  let incomingBodyNodes: ProseMirrorNode[] = []
  try {
    incomingBodyNodes = patch.bodyContentJSON.map((raw) => state.schema.nodeFromJSON(raw))
  } catch {
    return false
  }
  if (incomingBodyNodes.length === 0) {
    const p = state.schema.nodes.paragraph
    if (!p) return false
    incomingBodyNodes = [p.create()]
  }

  const tr = state.tr
  let modified = false

  for (let i = matches.length - 1; i >= 0; i--) {
    const { pos, node } = matches[i]
    const preservedChildBoxes: ProseMirrorNode[] = []
    node.forEach((child) => {
      if (child.type.name === 'boxBlock') preservedChildBoxes.push(child)
    })
    const nextContent = Fragment.from([...incomingBodyNodes, ...preservedChildBoxes])
    const bodyChanged = !node.content.eq(nextContent)
    const tagsChanged =
      JSON.stringify(node.attrs.tags || []) !== JSON.stringify(patch.tags || []) ||
      JSON.stringify(node.attrs.tagInstances || []) !== JSON.stringify(patch.tagInstances || [])

    if (!bodyChanged && !tagsChanged) continue

    const updatedBox = node.type.create(
      {
        ...node.attrs,
        tags: [...patch.tags],
        tagInstances: patch.tagInstances.map((inst) => ({ ...inst })),
        updatedAt: patch.updatedAt,
      },
      nextContent
    )
    const mappedStart = tr.mapping.map(pos, 1)
    const mappedEnd = tr.mapping.map(pos + node.nodeSize, -1)
    tr.replaceWith(mappedStart, mappedEnd, updatedBox)
    modified = true
  }

  if (!modified) return false
  tr.setMeta('fromSyncGroup', true)
  tr.setMeta('addToHistory', false)
  tr.setMeta('skipAutoDateDivider', true)
  tr.setMeta('keepMultiSelect', true)
  editor.view.dispatch(tr)
  return true
}
