import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import { useEditor, EditorContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'
import NodeRange from '@tiptap/extension-node-range'
import {
  Layers,
  Merge,
  CheckCircle2,
  Clock,
  Tag as TagIcon,
  Hash,
  CalendarClock,
  Box,
} from 'lucide-react'
import { Button } from '../components/ui/button'
import { TagAutocompleteModal } from '../components/tags/TagAutocompleteModal'
import {
  CustomDocument,
  BlockContainer,
  BlockBody,
  MediaImage,
  BlockMetadata,
  TagSuggestion,
  TiptapEditorProvider,
  BlockDragHandle,
  FormattingToolbar,
  getSelectedTopLevelBlocks,
  nestSelectedBlocks,
  mergeSelectedBlocks,
  loadDocFromSqlite,
  saveDocToSqlite,
} from '../editor/tiptap'
import type { BlockRepository } from '../db/repositories/block-repo'
import type { TagRepository } from '../db/repositories/tag-repo'
import type { Tag, TagProperty, BlockTagValue, TagPreset } from '../types/domain'

export interface TiptapEditorViewProps {
  documentId?: string
  documentTitle?: string
  blockRepo?: BlockRepository
  tagRepo?: TagRepository
  onNavigateToDocument?: (docId: string) => void
  onTagClick?: (tagId: string) => void
}

export const TiptapEditorView: React.FC<TiptapEditorViewProps> = ({
  documentId = 'doc_tiptap_demo',
  documentTitle = 'TipTap 复合块编辑器',
  blockRepo,
  tagRepo,
  onNavigateToDocument: _onNavigateToDocument,
  onTagClick,
}) => {
  const [selectedBlockCount, setSelectedBlockCount] = useState(0)
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'idle'>('idle')
  const [activePickerBlockId, setActivePickerBlockId] = useState<string | null>(null)
  const [tagVersion, setTagVersion] = useState(0)
  const [blockValuesMap, setBlockValuesMap] = useState<Record<string, BlockTagValue[]>>({})

  // Debug display toggles (default off = continuous prose mode)
  const [showTags, setShowTags] = useState(false)
  const [showTimestamps, setShowTimestamps] = useState(false)
  const [showUid, setShowUid] = useState(false)
  const [showType, setShowType] = useState(false)

  const saveTimeoutRef = useRef<NodeJS.Timeout | null>(null)

  const allTags = useMemo(() => (tagRepo ? tagRepo.listTags() : []), [tagRepo, tagVersion])
  const tagDefinitions = useMemo(() => {
    const defMap: Record<string, Tag> = {}
    for (const t of allTags) {
      defMap[t.id] = t
    }
    return defMap
  }, [allTags])

  const tagPropsMap = useMemo(() => {
    if (!tagRepo) return {}
    const pMap: Record<string, TagProperty[]> = {}
    for (const t of allTags) {
      pMap[t.id] = tagRepo.getTagProperties(t.id)
    }
    return pMap
  }, [tagRepo, allTags])

  const presets = useMemo(() => (tagRepo ? tagRepo.listAllPresets() : []), [tagRepo, tagVersion])

  // Keep refs fresh for ProseMirror plugins
  const allTagsRef = useRef<Tag[]>(allTags)
  const presetsRef = useRef<TagPreset[]>(presets)
  allTagsRef.current = allTags
  presetsRef.current = presets

  // Load initial block property values from SQLite
  useEffect(() => {
    if (!blockRepo || !tagRepo || !documentId) return
    const blocks = blockRepo.getBlocksByDocument(documentId)
    const valMap: Record<string, BlockTagValue[]> = {}
    for (const b of blocks) {
      valMap[b.id] = tagRepo.getBlockTagValues(b.id)
    }
    setBlockValuesMap(valMap)
  }, [blockRepo, tagRepo, documentId, tagVersion])

  const initialContent = useMemo(() => {
    if (blockRepo && tagRepo && documentId) {
      return loadDocFromSqlite(documentId, blockRepo, tagRepo)
    }
    return `
      <div data-type="block-container" data-block-id="b_demo_1">
        <div data-type="block-body"><h1>欢迎使用新版 TipTap 嵌套复合块编辑器</h1></div>
      </div>
      <div data-type="block-container" data-block-id="b_demo_2">
        <div data-type="block-body"><p>支持 Tab 缩进成父子块、点击左侧箭头折叠，以及多选「嵌套成父子块」或「彻底融合为同一块」。</p></div>
      </div>
    `
  }, [blockRepo, tagRepo, documentId])

  // Refs for callbacks passed to TipTap suggestion plugin
  const onSelectTagRef = useRef<(tag: Tag, blockId: string) => void>(() => {})
  const onSelectPresetRef = useRef<(preset: TagPreset, blockId: string) => void>(() => {})

  const editor = useEditor({
    extensions: [
      CustomDocument,
      BlockContainer,
      BlockBody,
      MediaImage,
      StarterKit.configure({
        document: false,
      }),
      BlockMetadata,
      TagSuggestion.configure({
        getTags: () => allTagsRef.current,
        getPresets: () => presetsRef.current,
        onSelectTag: (tag, bId) => onSelectTagRef.current(tag, bId),
        onSelectPreset: (preset, bId) => onSelectPresetRef.current(preset, bId),
      }),
      Placeholder.configure({
        placeholder: '在此输入正文，敲 # 快捷打标，Ctrl+Enter 拆出独立 Block...',
      }),
      NodeRange,
    ],
    content: initialContent,
    onSelectionUpdate({ editor }) {
      const selected = getSelectedTopLevelBlocks(editor)
      setSelectedBlockCount(selected.length)
    },
    onUpdate({ editor }) {
      if (blockRepo && tagRepo && documentId) {
        setSaveStatus('saving')
        if (saveTimeoutRef.current) {
          clearTimeout(saveTimeoutRef.current)
        }
        saveTimeoutRef.current = setTimeout(() => {
          saveDocToSqlite(documentId, editor, blockRepo, tagRepo)
          setSaveStatus('saved')
        }, 300)
      }
    },
  })

  // Flush on unmount
  useEffect(() => {
    return () => {
      if (saveTimeoutRef.current && blockRepo && tagRepo && documentId && editor) {
        clearTimeout(saveTimeoutRef.current)
        saveDocToSqlite(documentId, editor, blockRepo, tagRepo)
      }
    }
  }, [blockRepo, tagRepo, documentId, editor])

  const applyTagToBlock = useCallback(
    (tag: Tag, targetBlockId: string) => {
      if (!editor || !targetBlockId) return
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === 'blockContainer' && node.attrs.blockId === targetBlockId) {
          const currentTags: string[] = Array.isArray(node.attrs.tags) ? node.attrs.tags : []
          if (!currentTags.includes(tag.id)) {
            const tr = editor.state.tr
            tr.setNodeMarkup(pos, undefined, {
              ...node.attrs,
              tags: [...currentTags, tag.id],
              updatedAt: Date.now(),
            })
            editor.view.dispatch(tr)
          }
          return false
        }
        return true
      })
    },
    [editor]
  )

  const applyPresetToBlock = useCallback(
    (preset: TagPreset, targetBlockId: string) => {
      if (!editor || !targetBlockId) return
      // 1. Add host tag to node
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === 'blockContainer' && node.attrs.blockId === targetBlockId) {
          const currentTags: string[] = Array.isArray(node.attrs.tags) ? node.attrs.tags : []
          if (!currentTags.includes(preset.tag_id)) {
            const tr = editor.state.tr
            tr.setNodeMarkup(pos, undefined, {
              ...node.attrs,
              tags: [...currentTags, preset.tag_id],
              updatedAt: Date.now(),
            })
            editor.view.dispatch(tr)
          }
          return false
        }
        return true
      })

      // 2. Write preset property values to SQLite & local state
      if (tagRepo) {
        const recordsToUpdate: BlockTagValue[] = []
        for (const [propId, val] of Object.entries(preset.preset_values)) {
          const record: BlockTagValue = {
            block_id: targetBlockId,
            tag_id: preset.tag_id,
            property_id: propId,
            val_json: JSON.stringify(val),
            val_num_min: typeof val === 'number' ? val : (val as any)?.min ?? undefined,
            val_num_max: typeof val === 'number' ? val : (val as any)?.max ?? undefined,
          }
          tagRepo.setBlockTagValue(record)
          recordsToUpdate.push(record)
        }
        setBlockValuesMap((prev) => {
          const existing = prev[targetBlockId] || []
          const updatedPropIds = new Set(recordsToUpdate.map((r) => r.property_id))
          const filtered = existing.filter(
            (v) => !(v.tag_id === preset.tag_id && updatedPropIds.has(v.property_id))
          )
          return { ...prev, [targetBlockId]: [...filtered, ...recordsToUpdate] }
        })
      }
    },
    [editor, tagRepo]
  )

  onSelectTagRef.current = applyTagToBlock
  onSelectPresetRef.current = applyPresetToBlock

  const handleRemoveTag = useCallback(
    (targetBlockId: string, tagIdToRemove: string) => {
      if (!editor || !targetBlockId) return
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === 'blockContainer' && node.attrs.blockId === targetBlockId) {
          const currentTags: string[] = Array.isArray(node.attrs.tags) ? node.attrs.tags : []
          const nextTags = currentTags.filter((t) => t !== tagIdToRemove)
          const tr = editor.state.tr
          tr.setNodeMarkup(pos, undefined, {
            ...node.attrs,
            tags: nextTags,
            updatedAt: Date.now(),
          })
          editor.view.dispatch(tr)
          return false
        }
        return true
      })
    },
    [editor]
  )

  const handleUpdatePropertyValue = useCallback(
    (
      blockId: string,
      tagId: string,
      propertyId: string,
      rawVal: any,
      numMin?: number,
      numMax?: number
    ) => {
      if (!tagRepo || !blockId) return
      const isEmpty =
        rawVal === undefined ||
        rawVal === null ||
        rawVal === '' ||
        (Array.isArray(rawVal) && rawVal.length === 0)

      if (isEmpty) {
        tagRepo.deleteBlockTagValue(blockId, tagId, propertyId)
        setBlockValuesMap((prev) => {
          const existing = prev[blockId] || []
          return {
            ...prev,
            [blockId]: existing.filter(
              (v) => !(v.tag_id === tagId && v.property_id === propertyId)
            ),
          }
        })
        return
      }

      const record: BlockTagValue = {
        block_id: blockId,
        tag_id: tagId,
        property_id: propertyId,
        val_json: JSON.stringify(rawVal),
        val_num_min: numMin,
        val_num_max: numMax,
      }
      tagRepo.setBlockTagValue(record)
      setBlockValuesMap((prev) => {
        const existing = prev[blockId] || []
        const filtered = existing.filter(
          (v) => !(v.tag_id === tagId && v.property_id === propertyId)
        )
        return { ...prev, [blockId]: [...filtered, record] }
      })
    },
    [tagRepo]
  )

  const handleCreateTag = (name: string) => {
    if (!tagRepo || !activePickerBlockId) return
    const newTag = tagRepo.createTag({
      id: `tag_${Date.now()}`,
      name,
      color: '#8b5cf6',
    })
    setTagVersion((v) => v + 1)
    applyTagToBlock(newTag, activePickerBlockId)
    setActivePickerBlockId(null)
  }

  if (!editor) {
    return (
      <div className="p-8 text-center text-sm text-muted-foreground">
        正在初始化 TipTap 编辑器...
      </div>
    )
  }

  return (
    <TiptapEditorProvider
      value={{
        tagDefinitions,
        tagProperties: tagPropsMap,
        blockValuesMap,
        presets,
        allTags,
        showTags,
        showTimestamps,
        showUid,
        showType,
        onNavigateToTag: onTagClick,
        onOpenTagPicker: (bId) => setActivePickerBlockId(bId),
        onRemoveTag: handleRemoveTag,
        onUpdatePropertyValue: handleUpdatePropertyValue,
      }}
    >
      <div className="space-y-3 animate-in fade-in duration-150">
        {/* Top Bar: Title + Debug Toggles + Save Status */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-muted/30 border border-border/60 rounded-lg text-xs text-muted-foreground">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-foreground">{documentTitle}</span>
            <span className="text-muted-foreground/50">|</span>
            <span>单块 Enter 拆新块 · 复合块 Enter 块内换行 / Ctrl+Enter 拆出</span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowType((v) => !v)}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded transition-colors ${
                showType ? 'bg-violet-500/20 text-violet-400 font-medium' : 'hover:bg-accent'
              }`}
              title="切换正文中显示 Block 类型"
            >
              <Box className="w-3 h-3" />
              <span>类型</span>
            </button>
            <button
              type="button"
              onClick={() => setShowTags((v) => !v)}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded transition-colors ${
                showTags ? 'bg-violet-500/20 text-violet-400 font-medium' : 'hover:bg-accent'
              }`}
              title="切换正文中显示标签"
            >
              <TagIcon className="w-3 h-3" />
              <span>标签</span>
            </button>
            <button
              type="button"
              onClick={() => setShowTimestamps((v) => !v)}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded transition-colors ${
                showTimestamps ? 'bg-violet-500/20 text-violet-400 font-medium' : 'hover:bg-accent'
              }`}
              title="切换正文中显示时间戳"
            >
              <CalendarClock className="w-3 h-3" />
              <span>时间戳</span>
            </button>
            <button
              type="button"
              onClick={() => setShowUid((v) => !v)}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded transition-colors ${
                showUid ? 'bg-violet-500/20 text-violet-400 font-medium' : 'hover:bg-accent'
              }`}
              title="切换正文中显示块 UID"
            >
              <Hash className="w-3 h-3" />
              <span>UID</span>
            </button>

            <div className="w-[1px] h-3.5 bg-border mx-1" />

            {saveStatus === 'saving' && (
              <span className="flex items-center gap-1 text-amber-500 font-mono">
                <Clock className="w-3.5 h-3.5 animate-spin" />
                保存中...
              </span>
            )}
            {saveStatus === 'saved' && (
              <span className="flex items-center gap-1 text-emerald-500 font-mono">
                <CheckCircle2 className="w-3.5 h-3.5" />
                已落盘
              </span>
            )}
          </div>
        </div>

        {/* Multi-block Selection Action Bar (Mode B: Nest OR Fuse) */}
        {selectedBlockCount > 1 && (
          <div
            data-testid="multiselect-merge-banner"
            className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-violet-500/10 border border-violet-500/30 rounded-lg text-xs"
          >
            <div className="flex items-center gap-2 text-violet-400 font-medium">
              <Layers className="w-4 h-4" />
              <span>已选中 {selectedBlockCount} 个 Block</span>
            </div>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  nestSelectedBlocks(editor)
                  setSelectedBlockCount(0)
                }}
                className="gap-1.5 text-xs border-violet-500/40 text-violet-300 hover:bg-violet-500/20"
              >
                <Layers className="w-3.5 h-3.5" />
                嵌套成父子块 (保留各自标签与折叠)
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  mergeSelectedBlocks(editor)
                  setSelectedBlockCount(0)
                }}
                className="gap-1.5 text-xs bg-violet-600 hover:bg-violet-700 text-white"
              >
                <Merge className="w-3.5 h-3.5" />
                彻底融合为同一块 (标签并集)
              </Button>
            </div>
          </div>
        )}

        {/* Formatting Toolbar */}
        <FormattingToolbar editor={editor} />

        {/* Continuous Prose Editor Content Box */}
        <div className="relative bg-card border border-border rounded-xl py-6 pl-10 pr-6 min-h-[480px] shadow-sm">
          {editor && <BlockDragHandle editor={editor} />}

          <EditorContent
            editor={editor}
            className="focus:outline-none min-h-[420px] text-foreground text-sm leading-relaxed [&_.tiptap]:outline-none [&_.tiptap]:min-h-[400px]"
          />
        </div>

        {/* Tag & Preset Autocomplete Modal */}
        {activePickerBlockId && (
          <TagAutocompleteModal
            existingTags={allTags}
            presets={presets}
            currentTagIds={(() => {
              let ids: string[] = []
              editor.state.doc.descendants((node) => {
                if (node.type.name === 'blockContainer' && node.attrs.blockId === activePickerBlockId) {
                  ids = Array.isArray(node.attrs.tags) ? node.attrs.tags : []
                  return false
                }
                return true
              })
              return ids
            })()}
            onSelectTag={(tag) => applyTagToBlock(tag, activePickerBlockId)}
            onSelectPreset={(preset) => applyPresetToBlock(preset, activePickerBlockId)}
            onCreateTag={handleCreateTag}
            onClose={() => setActivePickerBlockId(null)}
          />
        )}
      </div>
    </TiptapEditorProvider>
  )
}
