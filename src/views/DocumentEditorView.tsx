import React, { useState, useEffect, useCallback } from 'react'
import { BlockEditorItem } from '../editor/BlockEditorItem'
import { TagBadge } from '../components/tags/TagBadge'
import { TagAutocompleteModal } from '../components/tags/TagAutocompleteModal'
import { BacklinksPanel } from '../components/links/BacklinksPanel'
import { splitBlockContent, mergeBlockContents, generateBlockId } from '../editor/block-operations'
import { useAutoSave } from '../editor/hooks/useAutoSave'
import { Button } from '../components/ui/button'
import { Layers, Trash2, Plus } from 'lucide-react'
import type { Block, Tag, TagProperty, BlockTagValue, TagPreset } from '../types/domain'
import type { BlockRepository } from '../db/repositories/block-repo'
import type { TagRepository } from '../db/repositories/tag-repo'
import type { QueryRepository } from '../db/repositories/query-repo'

interface DocumentEditorViewProps {
  documentId: string
  documentTitle?: string
  blockRepo: BlockRepository
  tagRepo: TagRepository
  queryRepo?: QueryRepository
  onNavigateToDocument?: (docId: string) => void
  onTagClick?: (tagId: string) => void
}

export const DocumentEditorView: React.FC<DocumentEditorViewProps> = ({
  documentId,
  documentTitle = '',
  blockRepo,
  tagRepo,
  queryRepo,
  onNavigateToDocument,
  onTagClick,
}) => {
  const [blocks, setBlocks] = useState<Block[]>([])
  const [blockTagsMap, setBlockTagsMap] = useState<Record<string, string[]>>({})
  const [tagDefinitions, setTagDefinitions] = useState<Record<string, Tag>>({})
  const [tagPropsMap, setTagPropsMap] = useState<Record<string, TagProperty[]>>({})
  const [blockValuesMap, setBlockValuesMap] = useState<Record<string, BlockTagValue[]>>({})
  const [presets, setPresets] = useState<TagPreset[]>([])
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [focusedBlockId, setFocusedBlockId] = useState<string | null>(null)
  const [activeTagModalBlockId, setActiveTagModalBlockId] = useState<string | null>(null)
  const [backlinks, setBacklinks] = useState<Block[]>([])

  // Load all data
  const loadData = useCallback(() => {
    const list = blockRepo.getBlocksByDocument(documentId)
    setBlocks(list)

    const allTags = tagRepo.listTags()
    const tagDefMap: Record<string, Tag> = {}
    const propsMap: Record<string, TagProperty[]> = {}

    for (const t of allTags) {
      tagDefMap[t.id] = t
      propsMap[t.id] = tagRepo.getTagProperties(t.id)
    }
    setTagDefinitions(tagDefMap)
    setTagPropsMap(propsMap)

    const tagMap: Record<string, string[]> = {}
    const valMap: Record<string, BlockTagValue[]> = {}
    for (const b of list) {
      tagMap[b.id] = tagRepo.getBlockTags(b.id)
      valMap[b.id] = tagRepo.getBlockTagValues(b.id)
    }
    setBlockTagsMap(tagMap)
    setBlockValuesMap(valMap)
    setPresets(tagRepo.listAllPresets())

    // Load backlinks if title exists
    if (queryRepo && documentTitle) {
      const allTagsList = tagRepo.listTags()
      const allPresetsList = tagRepo.listAllPresets()
      const matchedTag = allTagsList.find(
        (t) =>
          t.name.toLowerCase() === documentTitle.toLowerCase() ||
          t.id.toLowerCase() === documentTitle.toLowerCase()
      )
      const matchedPreset = allPresetsList.find(
        (p) =>
          p.name.toLowerCase() === documentTitle.toLowerCase() ||
          p.id.toLowerCase() === documentTitle.toLowerCase()
      )
      const found = queryRepo.findBacklinks(
        documentTitle,
        matchedTag?.id,
        matchedPreset?.id
      )
      setBacklinks(found.filter((b) => b.document_id !== documentId))
    }
  }, [documentId, documentTitle, blockRepo, tagRepo, queryRepo])

  useEffect(() => {
    loadData()
  }, [loadData])

  // Auto-save blocks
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

    blockRepo.updateBlock(head.id, head)
    blockRepo.createBlock(tail)

    const nextBlocks = [...blocks]
    nextBlocks[index] = head
    nextBlocks.splice(index + 1, 0, tail)

    setBlocks(nextBlocks)
    setFocusedBlockId(tail.id)
  }

  // Merge block on Backspace at pos 0
  const handleMergeWithPrevious = (index: number) => {
    if (index === 0) return
    const prev = blocks[index - 1]
    const curr = blocks[index]

    const merged = mergeBlockContents(prev, curr)

    const prevTags = blockTagsMap[prev.id] || []
    const currTags = blockTagsMap[curr.id] || []
    const unifiedTags = Array.from(new Set([...prevTags, ...currTags]))
    tagRepo.setBlockTags(prev.id, unifiedTags)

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

  const handleDelete = (id: string) => {
    blockRepo.deleteBlock(id)
    setBlocks((prev) => prev.filter((b) => b.id !== id))
    setSelectedIds((prev) => {
      const next = new Set(prev)
      next.delete(id)
      return next
    })
  }

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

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

  const handleBatchDelete = () => {
    for (const id of selectedIds) {
      blockRepo.deleteBlock(id)
    }
    setBlocks((prev) => prev.filter((b) => !selectedIds.has(b.id)))
    setSelectedIds(new Set())
  }

  // Tag management per block
  const handleSelectTagForBlock = (blockId: string, tag: Tag) => {
    const current = blockTagsMap[blockId] || []
    if (current.includes(tag.id)) return

    const updated = [...current, tag.id]
    tagRepo.setBlockTags(blockId, updated)
    setBlockTagsMap((prev) => ({ ...prev, [blockId]: updated }))
  }

  const handleSelectPresetForBlock = (blockId: string, preset: TagPreset) => {
    // 1. Ensure the host tag is attached to block
    const current = blockTagsMap[blockId] || []
    if (!current.includes(preset.tag_id)) {
      const updated = [...current, preset.tag_id]
      tagRepo.setBlockTags(blockId, updated)
      setBlockTagsMap((prev) => ({ ...prev, [blockId]: updated }))
    }

    // 2. Batch apply all preset values
    const recordsToUpdate: BlockTagValue[] = []
    for (const [propId, val] of Object.entries(preset.preset_values)) {
      if (val === undefined || val === null || val === '') continue
      const record: BlockTagValue = {
        block_id: blockId,
        tag_id: preset.tag_id,
        property_id: propId,
        val_json: JSON.stringify(val),
        val_num_min: typeof val === 'number' ? val : undefined,
        val_num_max: typeof val === 'number' ? val : undefined,
      }
      tagRepo.setBlockTagValue(record)
      recordsToUpdate.push(record)
    }

    // 3. Update in-memory state
    if (recordsToUpdate.length > 0) {
      setBlockValuesMap((prev) => {
        const blockVals = prev[blockId] || []
        const updatedPropIds = new Set(recordsToUpdate.map((r) => r.property_id))
        const remaining = blockVals.filter(
          (v) => !(v.tag_id === preset.tag_id && updatedPropIds.has(v.property_id))
        )
        return {
          ...prev,
          [blockId]: [...remaining, ...recordsToUpdate],
        }
      })
    }
  }

  const handleCreateAndAttachTag = (blockId: string, name: string) => {
    const tagId = `tag_${Date.now().toString(36)}`
    const newTag = tagRepo.createTag({ id: tagId, name, icon: '🏷️' })
    setTagDefinitions((prev) => ({ ...prev, [newTag.id]: newTag }))

    const current = blockTagsMap[blockId] || []
    const updated = [...current, newTag.id]
    tagRepo.setBlockTags(blockId, updated)
    setBlockTagsMap((prev) => ({ ...prev, [blockId]: updated }))
  }

  const handleRemoveTagFromBlock = (blockId: string, tagId: string) => {
    const current = blockTagsMap[blockId] || []
    const updated = current.filter((id) => id !== tagId)
    tagRepo.setBlockTags(blockId, updated)
    setBlockTagsMap((prev) => ({ ...prev, [blockId]: updated }))
  }

  const handleUpdatePropertyValue = (
    blockId: string,
    tagId: string,
    propertyId: string,
    val: any,
    numMin?: number,
    numMax?: number
  ) => {
    const isValEmpty =
      val === undefined ||
      val === null ||
      val === '' ||
      (typeof val === 'number' && isNaN(val)) ||
      (typeof val === 'object' && val !== null && 'min' in val && val.min === undefined && val.max === undefined)

    if (isValEmpty) {
      tagRepo.deleteBlockTagValue(blockId, tagId, propertyId)
      setBlockValuesMap((prev) => {
        const blockVals = prev[blockId] || []
        const filtered = blockVals.filter((v) => !(v.tag_id === tagId && v.property_id === propertyId))
        return {
          ...prev,
          [blockId]: filtered,
        }
      })
      return
    }

    const record: BlockTagValue = {
      block_id: blockId,
      tag_id: tagId,
      property_id: propertyId,
      val_json: JSON.stringify(val),
      val_num_min: numMin,
      val_num_max: numMax,
    }

    tagRepo.setBlockTagValue(record)

    setBlockValuesMap((prev) => {
      const blockVals = prev[blockId] || []
      const filtered = blockVals.filter((v) => !(v.tag_id === tagId && v.property_id === propertyId))
      return {
        ...prev,
        [blockId]: [...filtered, record],
      }
    })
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
            className="flex items-center gap-1.5 px-3 py-1 bg-primary text-primary-foreground font-medium rounded-full hover:bg-primary/90 transition-colors cursor-pointer"
          >
            <Layers className="w-3.5 h-3.5" />
            <span>合并所选块 (保持段落换行)</span>
          </button>

          <button
            onClick={handleBatchDelete}
            className="flex items-center gap-1.5 px-3 py-1 bg-destructive/10 text-destructive font-medium rounded-full hover:bg-destructive/20 transition-colors cursor-pointer"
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
        blocks.map((block, index) => {
          const tagIds = blockTagsMap[block.id] || []
          const blockVals = blockValuesMap[block.id] || []

          return (
            <div key={block.id} className="relative">
              <BlockEditorItem
                block={block}
                isSelected={selectedIds.has(block.id)}
                onSelectToggle={() => toggleSelect(block.id)}
                onChange={(updates) => updateBlockState(block.id, updates)}
                onSplit={(offset) => handleSplit(index, offset)}
                onMergeWithPrevious={() => handleMergeWithPrevious(index)}
                onAddBelow={() => handleAddBelow(index)}
                onDelete={() => handleDelete(block.id)}
                onOpenTagMenu={() => setActiveTagModalBlockId(block.id)}
                autoFocus={focusedBlockId === block.id}
              />

              {/* Tag Badges row right under Drag Handle with rich popover */}
              {tagIds.length > 0 && (
                <div className="ml-16 flex flex-wrap gap-1.5 mb-2">
                  {tagIds.map((tagId) => {
                    const tagDef = tagDefinitions[tagId]
                    if (!tagDef) return null
                    const props = tagPropsMap[tagId] || []
                    const tagVals = blockVals.filter((v) => v.tag_id === tagId)

                    return (
                      <TagBadge
                        key={tagId}
                        tag={tagDef}
                        properties={props}
                        values={tagVals}
                        presets={presets}
                        allTags={Object.values(tagDefinitions)}
                        onNavigateToTag={onTagClick}
                        onUpdateValue={(propId, val, numMin, numMax) =>
                          handleUpdatePropertyValue(block.id, tagId, propId, val, numMin, numMax)
                        }
                        onRemove={() => handleRemoveTagFromBlock(block.id, tagId)}
                      />
                    )
                  })}
                </div>
              )}
            </div>
          )
        })
      )}

      {/* Backlinks Panel at bottom */}
      <BacklinksPanel
        currentTitle={documentTitle}
        backlinkBlocks={backlinks}
        onNavigate={(docId) => onNavigateToDocument?.(docId)}
      />

      {/* Tag Autocomplete Modal */}
      {activeTagModalBlockId && (
        <TagAutocompleteModal
          existingTags={Object.values(tagDefinitions)}
          presets={presets}
          currentTagIds={blockTagsMap[activeTagModalBlockId] || []}
          onSelectTag={(t) => handleSelectTagForBlock(activeTagModalBlockId, t)}
          onSelectPreset={(p) => handleSelectPresetForBlock(activeTagModalBlockId, p)}
          onCreateTag={(name) => handleCreateAndAttachTag(activeTagModalBlockId, name)}
          onClose={() => setActiveTagModalBlockId(null)}
        />
      )}
    </div>
  )
}
