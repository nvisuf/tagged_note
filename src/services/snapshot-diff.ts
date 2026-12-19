import type {
  Block,
  DocumentSnapshotPayload,
  SnapshotEntityTagRow,
  SnapshotEntityTagValueRow,
  SnapshotStats,
} from '../types/domain'
import type { CopiedTagValue, TaggedNoteClipboardPayload } from '../editor/box-clipboard'

export type DiffSegmentKind = 'equal' | 'add' | 'del'

export interface DiffSegment {
  kind: DiffSegmentKind
  text: string
}

export interface TagChangeItem {
  tagId: string
  tagName: string
}

export interface PropertyChangeItem {
  tagId: string
  tagName: string
  propertyId: string
  beforeJson: string | null
  afterJson: string | null
}

export interface BlockDiffItem {
  blockId: string
  status: 'added' | 'deleted' | 'modified' | 'unchanged'
  beforeBlock: Block | null
  afterBlock: Block | null
  textSegments: DiffSegment[]
  addedTags: TagChangeItem[]
  removedTags: TagChangeItem[]
  propChanges: PropertyChangeItem[]
  timestampChanged: boolean
  moved: boolean
}

export interface SnapshotDiffResult {
  titleChanged: boolean
  beforeTitle: string | null
  afterTitle: string
  items: BlockDiffItem[]
  stats: SnapshotStats
  summary: string
}

const MAX_LCS_CHARS = 5000

/**
 * Pure TypeScript line/token LCS diff. Falls back to whole-block del/add above `MAX_LCS_CHARS`
 * so large blocks never stall the UI thread.
 */
export function diffTextSegments(oldText: string, newText: string): DiffSegment[] {
  if (oldText === newText) {
    return oldText ? [{ kind: 'equal', text: oldText }] : []
  }
  if (!oldText) {
    return [{ kind: 'add', text: newText }]
  }
  if (!newText) {
    return [{ kind: 'del', text: oldText }]
  }
  if (oldText.length > MAX_LCS_CHARS || newText.length > MAX_LCS_CHARS) {
    return [
      { kind: 'del', text: oldText },
      { kind: 'add', text: newText },
    ]
  }

  // Split by newlines / word-like tokens while keeping delimiters intact
  const tokenize = (s: string): string[] => {
    const out = s.match(/(\n|[^\s\n]+|\s+)/g)
    return out ?? [s]
  }

  const a = tokenize(oldText)
  const b = tokenize(newText)

  // Guard against overly huge token matrices
  if (a.length * b.length > 250000) {
    // Fallback to line-level diff
    const la = oldText.split('\n')
    const lb = newText.split('\n')
    if (la.length * lb.length > 100000) {
      return [
        { kind: 'del', text: oldText },
        { kind: 'add', text: newText },
      ]
    }
    return mergeAdjacent(computeLcsDiff(la.map((l, i) => (i < la.length - 1 ? l + '\n' : l)), lb.map((l, i) => (i < lb.length - 1 ? l + '\n' : l))))
  }

  return mergeAdjacent(computeLcsDiff(a, b))
}

function computeLcsDiff(a: string[], b: string[]): DiffSegment[] {
  const m = a.length
  const n = b.length
  // Trim common prefix and suffix first for speed
  let start = 0
  while (start < m && start < n && a[start] === b[start]) start++

  let endA = m
  let endB = n
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }

  const result: DiffSegment[] = []
  if (start > 0) {
    result.push({ kind: 'equal', text: a.slice(0, start).join('') })
  }

  const midA = a.slice(start, endA)
  const midB = b.slice(start, endB)
  const ma = midA.length
  const nb = midB.length

  if (ma === 0 && nb > 0) {
    result.push({ kind: 'add', text: midB.join('') })
  } else if (nb === 0 && ma > 0) {
    result.push({ kind: 'del', text: midA.join('') })
  } else if (ma > 0 && nb > 0) {
    const dp: Int32Array[] = Array.from({ length: ma + 1 }, () => new Int32Array(nb + 1))
    for (let i = ma - 1; i >= 0; i--) {
      for (let j = nb - 1; j >= 0; j--) {
        if (midA[i] === midB[j]) {
          dp[i][j] = dp[i + 1][j + 1] + 1
        } else {
          dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1])
        }
      }
    }

    let i = 0
    let j = 0
    while (i < ma && j < nb) {
      if (midA[i] === midB[j]) {
        result.push({ kind: 'equal', text: midA[i] })
        i++
        j++
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        result.push({ kind: 'del', text: midA[i] })
        i++
      } else {
        result.push({ kind: 'add', text: midB[j] })
        j++
      }
    }
    while (i < ma) result.push({ kind: 'del', text: midA[i++] })
    while (j < nb) result.push({ kind: 'add', text: midB[j++] })
  }

  if (endA < m) {
    result.push({ kind: 'equal', text: a.slice(endA).join('') })
  }
  return result
}

function mergeAdjacent(segments: DiffSegment[]): DiffSegment[] {
  const merged: DiffSegment[] = []
  for (const seg of segments) {
    if (!seg.text) continue
    const last = merged[merged.length - 1]
    if (last && last.kind === seg.kind) {
      last.text += seg.text
    } else {
      merged.push({ ...seg })
    }
  }
  return merged
}

function groupTagsByBlock(rows: SnapshotEntityTagRow[]): Map<string, SnapshotEntityTagRow[]> {
  const map = new Map<string, SnapshotEntityTagRow[]>()
  for (const r of rows) {
    if (r.entity_type !== 'block') continue
    const list = map.get(r.entity_id) || []
    list.push(r)
    map.set(r.entity_id, list)
  }
  return map
}

function groupTagValsByBlock(rows: SnapshotEntityTagValueRow[]): Map<string, SnapshotEntityTagValueRow[]> {
  const map = new Map<string, SnapshotEntityTagValueRow[]>()
  for (const r of rows) {
    if (r.entity_type !== 'block') continue
    const list = map.get(r.entity_id) || []
    list.push(r)
    map.set(r.entity_id, list)
  }
  return map
}

function extractCustomTimestampSig(block: Block): string {
  try {
    const parsed = JSON.parse(block.content_json)
    const attrs = parsed?.attrs || {}
    return `${attrs.customCreatedAt ?? ''}|${attrs.customCreatedAtHasTime ?? ''}|${attrs.timestampSource ?? ''}`
  } catch {
    return ''
  }
}

export function computeSnapshotDiff(
  prev: DocumentSnapshotPayload | null,
  next: DocumentSnapshotPayload,
  tagNames: Record<string, string> = {}
): SnapshotDiffResult {
  const resolveTagName = (tagId: string) => tagNames[tagId] || tagId

  if (!prev) {
    const items: BlockDiffItem[] = next.blocks.map((b) => ({
      blockId: b.id,
      status: 'added',
      beforeBlock: null,
      afterBlock: b,
      textSegments: b.content_text ? [{ kind: 'add', text: b.content_text }] : [],
      addedTags: [],
      removedTags: [],
      propChanges: [],
      timestampChanged: false,
      moved: false,
    }))
    return {
      titleChanged: false,
      beforeTitle: null,
      afterTitle: next.title,
      items,
      stats: {
        added: next.blocks.length,
        deleted: 0,
        modified: 0,
        unchanged: 0,
        blockCount: next.blocks.length,
      },
      summary: '初始版本',
    }
  }

  const prevMap = new Map(prev.blocks.map((b, idx) => [b.id, { block: b, idx }]))
  const nextMap = new Map(next.blocks.map((b, idx) => [b.id, { block: b, idx }]))
  const prevTags = groupTagsByBlock(prev.entityTags)
  const nextTags = groupTagsByBlock(next.entityTags)
  const prevVals = groupTagValsByBlock(prev.entityTagValues)
  const nextVals = groupTagValsByBlock(next.entityTagValues)

  const items: BlockDiffItem[] = []
  const seen = new Set<string>()

  let added = 0
  let deleted = 0
  let modified = 0
  let unchanged = 0
  const allAddedTagNames: string[] = []
  const allRemovedTagNames: string[] = []
  let textModifiedCount = 0
  let propModifiedCount = 0
  let timestampModifiedCount = 0
  let movedCount = 0

  const buildTagLabelList = (rows: SnapshotEntityTagRow[]): Set<string> =>
    new Set(rows.map((r) => r.tag_id))

  // Walk next blocks in order, inserting deleted prev blocks before the next anchor when possible
  let prevCursor = 0
  for (let nextIdx = 0; nextIdx < next.blocks.length; nextIdx++) {
    const nb = next.blocks[nextIdx]
    const prevEntry = prevMap.get(nb.id)

    if (prevEntry) {
      while (prevCursor < prevEntry.idx) {
        const pb = prev.blocks[prevCursor++]
        if (!nextMap.has(pb.id) && !seen.has(pb.id)) {
          seen.add(pb.id)
          deleted++
          items.push({
            blockId: pb.id,
            status: 'deleted',
            beforeBlock: pb,
            afterBlock: null,
            textSegments: pb.content_text ? [{ kind: 'del', text: pb.content_text }] : [],
            addedTags: [],
            removedTags: Array.from(buildTagLabelList(prevTags.get(pb.id) || [])).map((id) => ({
              tagId: id,
              tagName: resolveTagName(id),
            })),
            propChanges: [],
            timestampChanged: false,
            moved: false,
          })
        }
      }
      if (prevEntry.idx === prevCursor) prevCursor++
    }

    seen.add(nb.id)
    if (!prevEntry) {
      added++
      const tIds = Array.from(buildTagLabelList(nextTags.get(nb.id) || []))
      for (const tid of tIds) allAddedTagNames.push(resolveTagName(tid))
      items.push({
        blockId: nb.id,
        status: 'added',
        beforeBlock: null,
        afterBlock: nb,
        textSegments: nb.content_text ? [{ kind: 'add', text: nb.content_text }] : [],
        addedTags: tIds.map((id) => ({ tagId: id, tagName: resolveTagName(id) })),
        removedTags: [],
        propChanges: [],
        timestampChanged: false,
        moved: false,
      })
      continue
    }

    const pb = prevEntry.block
    const textChanged = pb.content_text !== nb.content_text
    const jsonChanged = pb.content_json !== nb.content_json || pb.type !== nb.type
    const timestampChanged = extractCustomTimestampSig(pb) !== extractCustomTimestampSig(nb)
    const moved = pb.parent_block_id !== nb.parent_block_id || pb.sort_order !== nb.sort_order

    const pTagIds = buildTagLabelList(prevTags.get(nb.id) || [])
    const nTagIds = buildTagLabelList(nextTags.get(nb.id) || [])
    const addedTags: TagChangeItem[] = []
    const removedTags: TagChangeItem[] = []
    for (const id of nTagIds) {
      if (!pTagIds.has(id)) {
        const name = resolveTagName(id)
        addedTags.push({ tagId: id, tagName: name })
        allAddedTagNames.push(name)
      }
    }
    for (const id of pTagIds) {
      if (!nTagIds.has(id)) {
        const name = resolveTagName(id)
        removedTags.push({ tagId: id, tagName: name })
        allRemovedTagNames.push(name)
      }
    }

    const pvMap = new Map(
      (prevVals.get(nb.id) || []).map((v) => [`${v.tag_id}|${v.instance_id}|${v.property_id}`, v])
    )
    const nvMap = new Map(
      (nextVals.get(nb.id) || []).map((v) => [`${v.tag_id}|${v.instance_id}|${v.property_id}`, v])
    )
    const propChanges: PropertyChangeItem[] = []
    const allKeys = new Set([...pvMap.keys(), ...nvMap.keys()])
    for (const key of allKeys) {
      const pv = pvMap.get(key)
      const nv = nvMap.get(key)
      if (pv?.val_json !== nv?.val_json) {
        const tagId = nv?.tag_id ?? pv!.tag_id
        propChanges.push({
          tagId,
          tagName: resolveTagName(tagId),
          propertyId: nv?.property_id ?? pv!.property_id,
          beforeJson: pv?.val_json ?? null,
          afterJson: nv?.val_json ?? null,
        })
      }
    }

    const isModified =
      textChanged ||
      jsonChanged ||
      timestampChanged ||
      moved ||
      addedTags.length > 0 ||
      removedTags.length > 0 ||
      propChanges.length > 0

    if (isModified) {
      modified++
      if (textChanged) textModifiedCount++
      if (propChanges.length > 0) propModifiedCount += propChanges.length
      if (timestampChanged) timestampModifiedCount++
      if (moved && !textChanged) movedCount++
    } else {
      unchanged++
    }

    items.push({
      blockId: nb.id,
      status: isModified ? 'modified' : 'unchanged',
      beforeBlock: pb,
      afterBlock: nb,
      textSegments: textChanged ? diffTextSegments(pb.content_text, nb.content_text) : nb.content_text ? [{ kind: 'equal', text: nb.content_text }] : [],
      addedTags,
      removedTags,
      propChanges,
      timestampChanged,
      moved,
    })
  }

  // Remaining deleted blocks at the end
  for (const pb of prev.blocks) {
    if (!nextMap.has(pb.id) && !seen.has(pb.id)) {
      seen.add(pb.id)
      deleted++
      items.push({
        blockId: pb.id,
        status: 'deleted',
        beforeBlock: pb,
        afterBlock: null,
        textSegments: pb.content_text ? [{ kind: 'del', text: pb.content_text }] : [],
        addedTags: [],
        removedTags: Array.from(buildTagLabelList(prevTags.get(pb.id) || [])).map((id) => ({
          tagId: id,
          tagName: resolveTagName(id),
        })),
        propChanges: [],
        timestampChanged: false,
        moved: false,
      })
    }
  }

  const titleChanged = prev.title !== next.title
  const summaryParts: string[] = []
  if (titleChanged) summaryParts.push('改了标题')
  if (deleted > 0) summaryParts.push(`删了 ${deleted} 个 box`)
  if (added > 0) summaryParts.push(`新增 ${added} 个 box`)
  if (textModifiedCount > 0) summaryParts.push(`改了 ${textModifiedCount} 处文字`)
  if (allAddedTagNames.length > 0) {
    const unique = Array.from(new Set(allAddedTagNames))
    summaryParts.push(`+标签 #${unique[0]}${unique.length > 1 ? ` 等${unique.length}个` : ''}`)
  }
  if (allRemovedTagNames.length > 0) {
    const unique = Array.from(new Set(allRemovedTagNames))
    summaryParts.push(`-标签 #${unique[0]}${unique.length > 1 ? ` 等${unique.length}个` : ''}`)
  }
  if (propModifiedCount > 0) summaryParts.push(`改了 ${propModifiedCount} 个属性`)
  if (timestampModifiedCount > 0) summaryParts.push(`改了 ${timestampModifiedCount} 处时间`)
  if (movedCount > 0) summaryParts.push(`移动了 ${movedCount} 个 box`)
  if (summaryParts.length === 0) {
    summaryParts.push(modified > 0 ? `调整了 ${modified} 处格式/状态` : '无实质改动')
  }

  return {
    titleChanged,
    beforeTitle: prev.title,
    afterTitle: next.title,
    items,
    stats: {
      added,
      deleted,
      modified,
      unchanged,
      blockCount: next.blocks.length,
    },
    summary: summaryParts.join(' · '),
  }
}

/**
 * Reconstructs a `TaggedNoteClipboardPayload` for a single box (and its nested child boxes)
 * from a snapshot payload so pasting into any document preserves formatting, nesting, tags,
 * and property values.
 */
export function buildClipboardPayloadFromSnapshotBlock(
  snapshot: DocumentSnapshotPayload,
  rootBlockId: string
): TaggedNoteClipboardPayload | null {
  const blockById = new Map(snapshot.blocks.map((b) => [b.id, b]))
  const root = blockById.get(rootBlockId)
  if (!root) return null

  const childrenByParent = new Map<string, Block[]>()
  for (const b of snapshot.blocks) {
    if (!b.parent_block_id || !blockById.has(b.parent_block_id)) continue
    const list = childrenByParent.get(b.parent_block_id) || []
    list.push(b)
    childrenByParent.set(b.parent_block_id, list)
  }

  const tagsByBlock = groupTagsByBlock(snapshot.entityTags)
  const valsByBlock = groupTagValsByBlock(snapshot.entityTagValues)
  const visited = new Set<string>()
  const collectedValues: Record<string, CopiedTagValue[]> = {}

  const buildNode = (b: Block): Record<string, any> | null => {
    if (visited.has(b.id)) return null
    visited.add(b.id)

    const insts = tagsByBlock.get(b.id) || []
    const vals = valsByBlock.get(b.id) || []
    if (vals.length > 0) {
      collectedValues[b.id] = vals.map((v) => ({
        tag_id: v.tag_id,
        ...(v.instance_id ? { instance_id: v.instance_id } : {}),
        property_id: v.property_id,
        val_json: v.val_json,
        ...(v.val_num_min != null ? { val_num_min: v.val_num_min } : {}),
        ...(v.val_num_max != null ? { val_num_max: v.val_num_max } : {}),
      }))
    }

    let parsed: any = null
    try {
      parsed = JSON.parse(b.content_json)
    } catch {
      parsed = null
    }

    const content: any[] = []
    if (parsed?.type === 'boxBlock' && Array.isArray(parsed.content)) {
      for (const item of parsed.content) {
        if (item?.type === 'boxRef' && typeof item.blockId === 'string') {
          const child = blockById.get(item.blockId)
          if (child) {
            const built = buildNode(child)
            if (built) content.push(built)
          }
        } else if (item && item.type) {
          content.push(item)
        }
      }
      for (const child of childrenByParent.get(b.id) || []) {
        if (!visited.has(child.id)) {
          const built = buildNode(child)
          if (built) content.push(built)
        }
      }
    } else if (parsed?.type) {
      content.push(parsed)
    } else {
      content.push({
        type: 'paragraph',
        ...(b.content_text ? { content: [{ type: 'text', text: b.content_text }] } : {}),
      })
    }

    if (content.length === 0) content.push({ type: 'paragraph' })

    return {
      type: 'boxBlock',
      attrs: {
        blockId: b.id,
        createdAt: b.created_at,
        updatedAt: b.updated_at,
        width: typeof parsed?.attrs?.width === 'number' ? parsed.attrs.width : 100,
        collapsed: Boolean(parsed?.attrs?.collapsed),
        ...(typeof parsed?.attrs?.customCreatedAt === 'number'
          ? { customCreatedAt: parsed.attrs.customCreatedAt }
          : {}),
        ...(parsed?.attrs?.customCreatedAtHasTime === false ? { customCreatedAtHasTime: false } : {}),
        ...(parsed?.attrs?.timestampSource ? { timestampSource: parsed.attrs.timestampSource } : {}),
        tags: Array.from(new Set(insts.map((i) => i.tag_id))),
        tagInstances: insts.map((i) => ({
          instanceId: i.instance_id ?? '',
          tagId: i.tag_id,
          ...(i.preset_id ? { presetId: i.preset_id } : {}),
        })),
      },
      content,
    }
  }

  const nodeJSON = buildNode(root)
  if (!nodeJSON) return null

  return {
    version: 1,
    kind: 'boxBlock',
    mode: 'copy',
    sourceDocumentId: snapshot.documentId,
    nodeJSON,
    tagValuesByBlockId: Object.keys(collectedValues).length > 0 ? collectedValues : undefined,
  }
}
