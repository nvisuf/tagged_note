import type { Editor } from '@tiptap/core'
import { GapCursor } from '@tiptap/pm/gapcursor'
import { DOMSerializer, Fragment, type Node as ProseMirrorNode, type ResolvedPos } from '@tiptap/pm/model'
import { TextSelection } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import type { BlockTagValue } from '../types/domain'
import { generateBlockId } from './block-operations'

export const CLIPBOARD_ATTR = 'data-tagged-note-clipboard'

export interface CopiedTagValue {
  tag_id: string
  instance_id?: string
  property_id: string
  val_json: string
  val_num_min?: number
  val_num_max?: number
}

export interface TaggedNoteClipboardPayload {
  version: 1
  kind: 'boxBlock' | 'block'
  nodeJSON: Record<string, any>
  tagValuesByBlockId?: Record<string, CopiedTagValue[]>
}

function collectBoxTagValues(
  node: ProseMirrorNode,
  blockValuesMap: Record<string, BlockTagValue[]>
): Record<string, CopiedTagValue[]> {
  const result: Record<string, CopiedTagValue[]> = {}

  const visit = (target: ProseMirrorNode) => {
    if (target.type.name === 'boxBlock') {
      const blockId = typeof target.attrs.blockId === 'string' ? target.attrs.blockId : ''
      if (blockId && Array.isArray(blockValuesMap[blockId]) && blockValuesMap[blockId].length > 0) {
        result[blockId] = blockValuesMap[blockId].map(
          ({ tag_id, instance_id, property_id, val_json, val_num_min, val_num_max }) => ({
            tag_id,
            ...(instance_id !== undefined ? { instance_id } : {}),
            property_id,
            val_json,
            ...(val_num_min !== undefined ? { val_num_min } : {}),
            ...(val_num_max !== undefined ? { val_num_max } : {}),
          })
        )
      }
    }
    target.forEach((child) => {
      if (child.isBlock) {
        visit(child)
      }
    })
  }

  visit(node)
  return result
}

function serializeNodeToInnerHtml(editor: Editor, node: ProseMirrorNode): string {
  const serializer = DOMSerializer.fromSchema(editor.schema)
  const container = document.createElement('div')
  container.appendChild(serializer.serializeFragment(Fragment.from(node)))
  return container.innerHTML
}

export function buildNodeClipboardData(
  editor: Editor,
  node: ProseMirrorNode,
  kind: 'boxBlock' | 'block',
  blockValuesMap?: Record<string, BlockTagValue[]>
): { html: string; text: string; payload: TaggedNoteClipboardPayload } {
  const payload: TaggedNoteClipboardPayload = {
    version: 1,
    kind,
    nodeJSON: node.toJSON() as Record<string, any>,
  }

  if (kind === 'boxBlock' && blockValuesMap) {
    const tagValuesByBlockId = collectBoxTagValues(node, blockValuesMap)
    if (Object.keys(tagValuesByBlockId).length > 0) {
      payload.tagValuesByBlockId = tagValuesByBlockId
    }
  }

  const encodedPayload = encodeURIComponent(JSON.stringify(payload))
  const innerHtml = serializeNodeToInnerHtml(editor, node)
  const html = `<div ${CLIPBOARD_ATTR}="${encodedPayload}">${innerHtml}</div>`
  const text = node.textBetween(0, node.content.size, '\n', '\n')

  return { html, text, payload }
}

export async function writeClipboardData({
  html,
  text,
}: {
  html: string
  text: string
}): Promise<boolean> {
  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.write === 'function' &&
    typeof ClipboardItem !== 'undefined'
  ) {
    try {
      const item = new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([text], { type: 'text/plain' }),
      })
      await navigator.clipboard.write([item])
      return true
    } catch {
      // Fall through to execCommand('copy') fallback
    }
  }

  if (typeof document !== 'undefined' && typeof document.execCommand === 'function') {
    let copied = false
    const onCopy = (e: ClipboardEvent) => {
      if (!e.clipboardData) return
      e.preventDefault()
      e.clipboardData.setData('text/html', html)
      e.clipboardData.setData('text/plain', text)
      copied = true
    }
    document.addEventListener('copy', onCopy, true)
    try {
      const execResult = document.execCommand('copy')
      if (copied || execResult) {
        return true
      }
    } catch {
      // Fall through to writeText fallback
    } finally {
      document.removeEventListener('copy', onCopy, true)
    }
  }

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      return false
    }
  }

  return false
}

export async function copyNodeToClipboard(
  editor: Editor,
  node: ProseMirrorNode,
  kind: 'boxBlock' | 'block',
  blockValuesMap?: Record<string, BlockTagValue[]>
): Promise<boolean> {
  const { html, text } = buildNodeClipboardData(editor, node, kind, blockValuesMap)
  return writeClipboardData({ html, text })
}

export function parseClipboardPayloadFromHtml(html: string): TaggedNoteClipboardPayload | null {
  if (!html || !html.includes(CLIPBOARD_ATTR)) return null

  let rawEncoded: string | null = null
  if (typeof DOMParser !== 'undefined') {
    try {
      const doc = new DOMParser().parseFromString(html, 'text/html')
      rawEncoded = doc.querySelector(`[${CLIPBOARD_ATTR}]`)?.getAttribute(CLIPBOARD_ATTR) ?? null
    } catch {
      rawEncoded = null
    }
  }

  if (!rawEncoded) {
    const match = html.match(new RegExp(`${CLIPBOARD_ATTR}=["']([^"']+)["']`))
    rawEncoded = match?.[1] ?? null
  }

  if (!rawEncoded) return null

  try {
    const parsed = JSON.parse(decodeURIComponent(rawEncoded))
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      parsed.version !== 1 ||
      (parsed.kind !== 'boxBlock' && parsed.kind !== 'block') ||
      !parsed.nodeJSON ||
      typeof parsed.nodeJSON !== 'object' ||
      typeof parsed.nodeJSON.type !== 'string'
    ) {
      return null
    }
    return parsed as TaggedNoteClipboardPayload
  } catch {
    return null
  }
}

export function prepareBoxJsonForPaste(
  nodeJSON: Record<string, any>,
  tagValuesByBlockId?: Record<string, CopiedTagValue[]>,
  now = Date.now()
): { nodeJSON: Record<string, any>; newTagValues: BlockTagValue[] } {
  const newTagValues: BlockTagValue[] = []

  const cloneNode = (raw: Record<string, any>): Record<string, any> => {
    const cloned: Record<string, any> = { ...raw }
    if (raw.attrs && typeof raw.attrs === 'object') {
      cloned.attrs = { ...raw.attrs }
    }

    if (raw.type === 'boxBlock') {
      const oldBlockId = typeof raw.attrs?.blockId === 'string' ? raw.attrs.blockId : ''
      const newBlockId = generateBlockId()
      const existingTags = Array.isArray(raw.attrs?.tags) ? [...raw.attrs.tags] : []
      const existingTagInstances = Array.isArray(raw.attrs?.tagInstances)
        ? raw.attrs.tagInstances.map((inst: any) => ({ ...inst }))
        : []

      cloned.attrs = {
        ...cloned.attrs,
        blockId: newBlockId,
        createdAt: now,
        updatedAt: now,
        customCreatedAt: null,
        customCreatedAtHasTime: true,
        timestampSource: 'auto',
        tags: existingTags,
        tagInstances: existingTagInstances,
      }

      if (oldBlockId && tagValuesByBlockId && Array.isArray(tagValuesByBlockId[oldBlockId])) {
        for (const val of tagValuesByBlockId[oldBlockId]) {
          newTagValues.push({
            block_id: newBlockId,
            tag_id: val.tag_id,
            ...(val.instance_id !== undefined ? { instance_id: val.instance_id } : {}),
            property_id: val.property_id,
            val_json: val.val_json,
            ...(val.val_num_min !== undefined ? { val_num_min: val.val_num_min } : {}),
            ...(val.val_num_max !== undefined ? { val_num_max: val.val_num_max } : {}),
          })
        }
      }
    }

    if (Array.isArray(raw.content)) {
      cloned.content = raw.content.map((child: any) =>
        child && typeof child === 'object' ? cloneNode(child) : child
      )
    }

    return cloned
  }

  return {
    nodeJSON: cloneNode(nodeJSON),
    newTagValues,
  }
}

function findClosestBoxBlockDepth($pos: ResolvedPos): number | null {
  for (let d = $pos.depth; d >= 1; d--) {
    if ($pos.node(d).type.name === 'boxBlock') {
      return d
    }
  }
  return null
}

export function insertPastedNode(view: EditorView, pastedNode: ProseMirrorNode): boolean {
  const { state } = view
  const tr = state.tr

  if (!tr.selection.empty) {
    tr.deleteSelection()
  }

  const { selection } = tr
  const { $from } = selection
  let nodeToInsert = pastedNode
  let insertPos: number
  let replaceEmptyParaEnd: number | null = null

  if (selection instanceof GapCursor) {
    if ($from.depth === 0 && nodeToInsert.type.name !== 'boxBlock') {
      const boxType = state.schema.nodes.boxBlock
      if (!boxType) return false
      nodeToInsert = boxType.create({ width: 100, collapsed: false }, nodeToInsert)
    }
    insertPos = $from.pos
  } else if (
    $from.depth >= 2 &&
    $from.node($from.depth - 1).type.name === 'boxBlock' &&
    $from.parent.type.name === 'paragraph' &&
    $from.parent.content.size === 0
  ) {
    insertPos = $from.before($from.depth)
    replaceEmptyParaEnd = $from.after($from.depth)
  } else {
    const boxDepth = findClosestBoxBlockDepth($from)
    if (boxDepth !== null) {
      insertPos = $from.depth >= boxDepth + 1 ? $from.after(boxDepth + 1) : $from.end(boxDepth)
    } else {
      if (nodeToInsert.type.name !== 'boxBlock') {
        const boxType = state.schema.nodes.boxBlock
        if (!boxType) return false
        nodeToInsert = boxType.create({ width: 100, collapsed: false }, nodeToInsert)
      }
      insertPos = tr.doc.content.size
    }
  }

  if (replaceEmptyParaEnd !== null) {
    tr.replaceWith(insertPos, replaceEmptyParaEnd, nodeToInsert)
  } else {
    tr.insert(insertPos, nodeToInsert)
  }

  if (nodeToInsert.type.name === 'image') {
    try {
      tr.setSelection(new GapCursor(tr.doc.resolve(insertPos)))
    } catch {
      tr.setSelection(
        TextSelection.near(tr.doc.resolve(Math.min(insertPos + 1, tr.doc.content.size)), 1)
      )
    }
  } else if (nodeToInsert.isAtom) {
    const afterPos = Math.min(insertPos + nodeToInsert.nodeSize, tr.doc.content.size)
    try {
      tr.setSelection(new GapCursor(tr.doc.resolve(afterPos)))
    } catch {
      tr.setSelection(TextSelection.near(tr.doc.resolve(afterPos), 1))
    }
  } else {
    tr.setSelection(
      TextSelection.near(tr.doc.resolve(Math.min(insertPos + 1, tr.doc.content.size)), 1)
    )
  }

  view.dispatch(tr.scrollIntoView())
  return true
}
