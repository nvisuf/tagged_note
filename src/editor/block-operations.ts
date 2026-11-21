import type { Block } from '../types/domain'

export function generateBlockId(): string {
  return `block_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 7)}`
}

export function splitBlockContent(block: Block, offset: number): [Block, Block] {
  const text = block.content_text
  const headText = text.substring(0, offset)
  const tailText = text.substring(offset)
  const now = Date.now()

  const headBlock: Block = {
    ...block,
    content_text: headText,
    content_json: JSON.stringify({
      type: 'doc',
      content: [{ type: 'text', text: headText }],
    }),
    updated_at: now,
  }

  const tailBlock: Block = {
    id: generateBlockId(),
    document_id: block.document_id,
    parent_block_id: block.parent_block_id,
    type: block.type,
    content_text: tailText,
    content_json: JSON.stringify({
      type: 'doc',
      content: [{ type: 'text', text: tailText }],
    }),
    sort_order: `${block.sort_order}1`,
    created_at: now,
    updated_at: now,
  }

  return [headBlock, tailBlock]
}

export function mergeBlockContents(targetBlock: Block, sourceBlock: Block): Block {
  const mergedText = `${targetBlock.content_text}\n${sourceBlock.content_text}`
  const now = Date.now()

  return {
    ...targetBlock,
    content_text: mergedText,
    content_json: JSON.stringify({
      type: 'doc',
      content: [{ type: 'text', text: mergedText }],
    }),
    updated_at: now,
  }
}

/**
 * Generates a fractional sort_order string such that:
 * - If prev and next are provided: prev < result < next
 * - If only prev is provided: prev < result
 * - If only next is provided: result < next
 * - If neither is provided: returns 'a0'
 */
export function generateFractionalIndex(prev?: string | null, next?: string | null): string {
  if (!prev && !next) return 'a0'

  if (prev && !next) {
    const last = prev[prev.length - 1]
    if (last >= '0' && last < '9') {
      return prev.slice(0, -1) + String.fromCharCode(last.charCodeAt(0) + 1)
    }
    if (last === '9') {
      return prev.slice(0, -1) + 'a'
    }
    if (last >= 'a' && last < 'z') {
      return prev.slice(0, -1) + String.fromCharCode(last.charCodeAt(0) + 1)
    }
    return prev + '5'
  }

  if (!prev && next) {
    if (next > 'a') {
      const first = next[0]
      if (first > 'a') {
        return String.fromCharCode(first.charCodeAt(0) - 1) + 'z'
      }
    }
    if (next[0] >= 'a') {
      return '05'
    }
    if (next[0] > '0') {
      return String.fromCharCode(next[0].charCodeAt(0) - 1) + '5'
    }
    if (next.length > 1) {
      return '0' + generateFractionalIndex(null, next.slice(1))
    }
    return '-5'
  }

  if (prev && next) {
    if (prev >= next) {
      return prev + '5'
    }

    let i = 0
    while (i < prev.length && i < next.length && prev[i] === next[i]) {
      i++
    }

    const prefix = prev.slice(0, i)
    const pChar = i < prev.length ? prev[i] : null
    const nChar = i < next.length ? next[i] : null

    if (pChar === null && nChar !== null) {
      // prev is a prefix of next (e.g. prev="a0", next="a01")
      return prev + generateFractionalIndex(null, next.slice(i))
    }

    if (pChar !== null && nChar !== null) {
      const pCode = pChar.charCodeAt(0)
      const nCode = nChar.charCodeAt(0)
      if (nCode - pCode > 1) {
        return prefix + String.fromCharCode(Math.floor((pCode + nCode) / 2))
      }
      // nCode - pCode === 1 (e.g. prev="a0", next="a1")
      const remainder = prev.slice(i + 1)
      return prefix + pChar + generateFractionalIndex(remainder || null, null)
    }
  }

  return 'a0'
}

/**
 * Reorders a list of blocks by moving `sourceId` to `targetId`'s position.
 * Returns a new array with updated sort_order values.
 */
export function reorderBlocks(
  blocks: Block[],
  sourceId: string,
  targetId: string,
  position: 'before' | 'after' = 'after'
): Block[] {
  if (sourceId === targetId) return blocks

  const sourceIndex = blocks.findIndex((b) => b.id === sourceId)
  const targetIndex = blocks.findIndex((b) => b.id === targetId)
  if (sourceIndex === -1 || targetIndex === -1) return blocks

  const cloned = [...blocks]
  const [movedBlock] = cloned.splice(sourceIndex, 1)

  // Find destination index in the spliced array
  const adjustedTargetIndex = cloned.findIndex((b) => b.id === targetId)
  const insertIndex = position === 'before' ? adjustedTargetIndex : adjustedTargetIndex + 1
  cloned.splice(insertIndex, 0, movedBlock)

  const prevBlock = cloned[insertIndex - 1]
  const nextBlock = cloned[insertIndex + 1]

  const newOrder = generateFractionalIndex(prevBlock?.sort_order, nextBlock?.sort_order)

  // Validate strict ordering
  const validPrev = !prevBlock || prevBlock.sort_order < newOrder
  const validNext = !nextBlock || newOrder < nextBlock.sort_order

  if (validPrev && validNext) {
    cloned[insertIndex] = {
      ...movedBlock,
      sort_order: newOrder,
      updated_at: Date.now(),
    }
    return cloned
  }

  // Safety fallback: if anything violates strict order, re-space all blocks cleanly
  return cloned.map((block, idx) => ({
    ...block,
    sort_order: `a${idx}`,
    updated_at: block.id === sourceId ? Date.now() : block.updated_at,
  }))
}

