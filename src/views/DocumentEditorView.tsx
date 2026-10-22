import React, { useState, useEffect, useCallback } from 'react'
import { BlockEditorItem } from '../editor/BlockEditorItem'
import { splitBlockContent, mergeBlockContents, generateBlockId } from '../editor/block-operations'
import { useAutoSave } from '../editor/hooks/useAutoSave'
import { Button } from '../components/ui/button'
import { Layers, Trash2, Tag, Plus } from 'lucide-react'
import type { Block } from '../types/domain'
import type { BlockRepository } from '../db/repositories/block-repo'
import type { TagRepository } from '../db/repositories/tag-repo'

interface DocumentEditorViewProps {
  documentId: string
  blockRepo: BlockRepository
  tagRepo: TagRepository
  onTagClick?: (tagId: string) => void
  onOpenTagSelector?: (blockId: string) => void
}

export const DocumentEditorView: React.FC<DocumentEditorViewProps> = ({
  documentId,
  blockRepo,
  tagRepo,
  onTagClick,
  onOpenTagSelector,
}) => {
  const [blocks, setBlocks] = useState<Block[]>([])
  const [blockTagsMap, setBlockTagsMap] = useState<Record<string, string[]>>({})
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [focusedBlockId, setFocusedBlockId] = useState<string | null>(null)

  // Load blocks from DB
  const loadData = useCallback(() => {
    const list = blockRepo.getBlocksByDocument(documentId)
    setBlocks(list)

    const tagMap: Record<string, string[]> = {}
    for (const b of list) {
      tagMap[b.id] = tagRepo.getBlockTags(b.id)
    }
    setBlockTagsMap(tagMap)
  }, [documentId, blockRepo, tagRepo])

  useEffect(() => {
    loadData()
  }, [loadData])

  // Auto-save blocks when modified
  const saveAll = useCallback(async () => {
    for (const b of blocks) {
      blockRepo.updateBlock(b.id, {
        content_text: b.content_text,
        content_json: b.content_json,
        type: b.type,
        sort_order: b.sort_order,
      })
    }
  }, [blocks, blockRepo])

  const { triggerSave } = useAutoSave(saveAll, 300)

  const updateBlockState = (id: string, updates: Partial<Block>) => {
    setBlocks((prev) =>
      prev.map((b) => (b.id === id ? { ...b, ...updates, updated_at: Date.now() } : b))
    )
    triggerSave()
  }

  // Split block on Enter
  const handleSplit = (index: number, cursorOffset: number) => {
    const current = blocks[index]
    const [head, tail] = splitBlockContent(current, cursorOffset)

    // Persist to DB
    blockRepo.updateBlock(head.id, head)
    blockRepo.createBlock(tail)

    const nextBlocks = [...blocks]
    nextBlocks[index] = head
    nextBlocks.splice(index + 1, 0, tail)

    setBlocks(nextBlocks)
    setFocusedBlockId(tail.id)
  }

  // Merge block with previous on Backspace at pos 0
  const handleMergeWithPrevious = (index: number) => {
    if (index === 0) return
    const prev = blocks[index - 1]
    const curr = blocks[index]

    const merged = mergeBlockContents(prev, curr)

    // Merge tags
    const prevTags = blockTagsMap[prev.id] || []
    const currTags = blockTagsMap[curr.id] || []
    const unifiedTags = Array.from(new Set([...prevTags, ...currTags]))
    tagRepo.setBlockTags(prev.id, unifiedTags)

    // Persist
    blockRepo.updateBlock(prev.id, merged)
    blockRepo.deleteBlock(curr.id)

    const nextBlocks = blocks.filter((_, idx) => idx !== index)
    nextBlocks[index - 1] = merged

    setBlocks(nextBlocks)
    setBlockTagsMap((m) => {
      const next = { ...m }
      next[prev.id] = unifiedTags
      delete next[curr.id]
      return next
    })
    setFocusedBlockId(prev.id)
  }

  // Add block below
  const handleAddBelow = (index: number) => {
    const current = blocks[index]
    const newBlock: Block = {
      id: generateBlockId(),
      document_id: documentId,
      parent_block_id: null,
      type: 'paragraph',
      content_json: JSON.stringify({ type: 'doc', content: [] }),
      content_text: '',
      sort_order: `${current ? current.sort_order : 'a0'}1`,
      created_at: Date.now(),
      updated_at: Date.now(),
    }

    blockRepo.createBlock(newBlock)

    const nextBlocks = [...blocks]
    nextBlocks.splice(index + 1, 0, newBlock)
    setBlocks(nextBlocks)
    setFocusedBlockId(newBlock.id)
  }

  // Delete block
  const handleDelete = (id: string) => {
    blockRepo.deleteBlock(id)
    setBlocks((prev) => prev.filter((b) => b.id !== id))
    setSelectedIds((prev) => {
      const next = new Set(prev)
      next.delete(id)
      return next
    })
  }

  // Multi-select toggle
  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  // Batch merge selected blocks (with intra-block soft breaks)
  const handleBatchMerge = () => {
    const selectedList = blocks.filter((b) => selectedIds.has(b.id))
    if (selectedList.length < 2) return

    const target = selectedList[0]
    let merged = target
    const combinedTags: string[] = [...(blockTagsMap[target.id] || [])]

    for (let i = 1; i < selectedList.length; i++) {
      const curr = selectedList[i]
      merged = mergeBlockContents(merged, curr)
      combinedTags.push(...(blockTagsMap[curr.id] || []))
      blockRepo.deleteBlock(curr.id)
    }

    const uniqueTags = Array.from(new Set(combinedTags))
    tagRepo.setBlockTags(target.id, uniqueTags)
    blockRepo.updateBlock(target.id, merged)

    const deletedIds = new Set(selectedList.slice(1).map((b) => b.id))
    const nextBlocks = blocks
      .filter((b) => !deletedIds.has(b.id))
      .map((b) => (b.id === target.id ? merged : b))

    setBlocks(nextBlocks)
    setBlockTagsMap((prev) => {
      const next = { ...prev }
      next[target.id] = uniqueTags
      for (const delId of deletedIds) delete next[delId]
      return next
    })
    setSelectedIds(new Set())
  }

  // Batch delete selected blocks
  const handleBatchDelete = () => {
    for (const id of selectedIds) {
      blockRepo.deleteBlock(id)
    }
    setBlocks((prev) => prev.filter((b) => !selectedIds.has(b.id)))
    setSelectedIds(new Set())
  }

  return (
    <div className="space-y-1 relative pb-32">
      {/* Floating Multi-Select Toolbar */}
      {selectedIds.size > 1 && (
        <div className="fixed bottom-8 left-1/2 -translate-x-1/2 z-50 bg-popover text-popover-foreground border border-border shadow-2xl rounded-full px-5 py-2.5 flex items-center gap-4 text-xs animate-in slide-in-from-bottom-3 duration-150">
          <span className="font-semibold text-primary">已选择 {selectedIds.size} 个块</span>

          <div className="h-4 w-px bg-border" />

          <button
            onClick={handleBatchMerge}
            className="flex items-center gap-1.5 px-3 py-1 bg-primary text-primary-foreground font-medium rounded-full hover:bg-primary/90 transition-colors"
          >
            <Layers className="w-3.5 h-3.5" />
            <span>合并所选块 (保持段落换行)</span>
          </button>

          <button
            onClick={handleBatchDelete}
            className="flex items-center gap-1.5 px-3 py-1 bg-destructive/10 text-destructive font-medium rounded-full hover:bg-destructive/20 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>批量删除</span>
          </button>
        </div>
      )}

      {/* Block List */}
      {blocks.length === 0 ? (
        <div className="py-12 text-center text-sm text-muted-foreground">
          <p>当前文档为空</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => handleAddBelow(-1)}
            className="mt-3 gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            添加第一个 Block
          </Button>
        </div>
      ) : (
        blocks.map((block, index) => (
          <BlockEditorItem
            key={block.id}
            block={block}
            tags={blockTagsMap[block.id] || []}
            isSelected={selectedIds.has(block.id)}
            onSelectToggle={() => toggleSelect(block.id)}
            onChange={(updates) => updateBlockState(block.id, updates)}
            onSplit={(offset) => handleSplit(index, offset)}
            onMergeWithPrevious={() => handleMergeWithPrevious(index)}
            onAddBelow={() => handleAddBelow(index)}
            onDelete={() => handleDelete(block.id)}
            onOpenTagMenu={() => onOpenTagSelector?.(block.id)}
            onTagClick={onTagClick}
            autoFocus={focusedBlockId === block.id}
          />
        ))
      )}
    </div>
  )
}
