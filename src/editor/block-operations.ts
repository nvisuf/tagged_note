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
