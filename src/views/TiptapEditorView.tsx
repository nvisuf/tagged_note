import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import { useEditor, EditorContent } from '@tiptap/react'
import type { Editor } from '@tiptap/core'
import type { Node as ProseMirrorNode, ResolvedPos } from '@tiptap/pm/model'
import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'
import { TableKit } from '@tiptap/extension-table'
import { TextStyleKit } from '@tiptap/extension-text-style'
import { ListKit, TaskItem, TaskList } from '@tiptap/extension-list'
import DragHandle from '@tiptap/extension-drag-handle-react'
import Mathematics from '@tiptap/extension-mathematics'
import 'katex/dist/katex.min.css'
import {
  CheckCircle2,
  Clock,
  Tag as TagIcon,
  Hash,
  CalendarClock,
  CalendarDays,
  CalendarPlus,
  Split,
  GitBranch,
} from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { Label } from '../components/ui/label'
import { TagAutocompleteModal } from '../components/tags/TagAutocompleteModal'
import { BlockMetadata } from '../editor/extensions/block-metadata'
import { TagSuggestion } from '../editor/extensions/tag-suggestion'
import { Toolbar } from '../editor/components/EditorToolBar'
import { BlockActionMenu } from '../editor/components/BlockActionMenu'
import { RawHtmlBlock } from '../editor/extensions/RawHtmlBlock'
import { BoxBlock, PreventTabFocusEscape } from '../editor/extensions/BoxBlock'
import {
  BoxTimelineDocument,
  DateDivider,
  parseFlexibleDateString,
} from '../editor/extensions/DateDivider'
import { EditorOutline } from '../editor/components/EditorOutline'
import {
  BoxTimestampEditDialog,
  type BoxTimestampEditConfirmPayload,
} from '../editor/components/BoxTimestampEditDialog'
import {
  applyDateToTimestamp,
  formatDateOnly,
  getEffectiveBoxTimestamp,
  type TimestampSource,
} from '../utils/box-timestamp'
import { BoxImage, InlineImage } from '../editor/extensions/InlineImage'
import { BoxEditorProvider } from '../editor/components/BoxEditorContext'
import { DEFAULT_DOCUMENT_DISPLAY_OPTIONS, useAppStore } from '../store/useAppStore'
import {
  collectDocumentImages,
  ImageLightbox,
  type LightboxImageItem,
} from '../editor/components/ImageLightbox'
import { loadBoxDocFromSqlite, saveBoxDocToSqlite } from '../editor/box-sqlite-sync'
import {
  insertPastedNode,
  parseClipboardPayloadFromHtml,
  prepareBoxJsonForPaste,
} from '../editor/box-clipboard'
import { uploadImageFile } from '../services/asset-storage'
import type { BlockRepository } from '../db/repositories/block-repo'
import type { TagRepository } from '../db/repositories/tag-repo'
import type { DocumentRepository } from '../db/repositories/document-repo'
import type { FolderRepository } from '../db/repositories/folder-repo'
import type { AssetRepository } from '../db/repositories/asset-repo'
import type { MaybeAsyncRepo } from '../db/rpc-client'
import type { TagSchemaCacheReader, EffectiveTagProperty } from '../services/tag-schema-cache'
import {
  resolveAncestorChainEffectiveTags,
  resolveEffectiveTags,
  type EffectiveTagInstance,
} from '../services/tag-inheritance'
import { EntityTagBar } from '../components/tags/EntityTagBar'
import type { Tag, BlockTagValue, TagPreset } from '../types/domain'
import {
  areTagPropertiesEqual,
  doesValuesMatchPreset,
  generateTagInstanceId,
  getBoxTagBindings,
  getTagIdsFromBindings,
} from '../utils/tag-instance'

export interface TiptapEditorViewProps {
  documentId?: string
  documentTitle?: string
  docRepo?: MaybeAsyncRepo<DocumentRepository>
  folderRepo?: MaybeAsyncRepo<FolderRepository>
  assetRepo?: MaybeAsyncRepo<AssetRepository>
  blockRepo?: MaybeAsyncRepo<BlockRepository>
  tagRepo?: MaybeAsyncRepo<TagRepository>
  tagSchemaCache?: TagSchemaCacheReader
  externalTagVersion?: number
  onNavigateToDocument?: (docId: string) => void
  onTagClick?: (tagId: string) => void
}

const INNER_DRAG_HANDLE_POSITION = {
  placement: 'left-start' as const,
}

const INNER_BLOCK_NESTED_CONFIG = {
  defaultRules: true,
  edgeDetection: 'none' as const,
  rules: [
    {
      id: 'excludeBoxBlock',
      evaluate: ({ node }: { node: ProseMirrorNode }) =>
        node.type.name === 'boxBlock' || node.type.name === 'dateDivider' ? 1000 : 0,
    },
    {
      id: 'excludeBlockquoteChildren',
      evaluate: ({ depth, $pos }: { depth: number; $pos: ResolvedPos }) => {
        for (let d = depth - 1; d >= 1; d--) {
          if ($pos.node(d).type.name === 'blockquote') {
            return 1000
          }
        }
        return 0
      },
    },
  ],
}

export const TiptapEditorView: React.FC<TiptapEditorViewProps> = ({
  documentId = 'doc_tiptap_demo',
  documentTitle = '通用盒子编辑器',
  docRepo,
  folderRepo,
  assetRepo,
  blockRepo,
  tagRepo,
  tagSchemaCache,
  externalTagVersion = 0,
  onNavigateToDocument: _onNavigateToDocument,
  onTagClick,
}) => {
  const editorRef = useRef<Editor | null>(null)
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'idle'>('idle')
  const [activePicker, setActivePicker] = useState<{
    blockId: string
    anchor?: { x: number; y: number }
  } | null>(null)
  const [tagVersion, setTagVersion] = useState(0)
  const [schemaVersion, setSchemaVersion] = useState(0)
  const [blockValuesMap, setBlockValuesMap] = useState<Record<string, BlockTagValue[]>>({})
  const [hoveredPos, setHoveredPos] = useState<number | null>(null)
  const [editingBoxTimestampPos, setEditingBoxTimestampPos] = useState<number | null>(null)
  const [insertDateDialogOpen, setInsertDateDialogOpen] = useState(false)
  const [insertDateText, setInsertDateText] = useState(() => formatDateOnly(Date.now()))
  const [insertDateError, setInsertDateError] = useState<string | null>(null)
  const [lightboxState, setLightboxState] = useState<{
    images: LightboxImageItem[]
    initialIndex: number
  } | null>(null)

  // 按文档绑定的显示选项（标签、继承标签、UID、时间戳均默认隐藏，切换后持久化）
  const displayOptions = useAppStore(
    (state) => state.documentDisplayOptions[documentId] ?? DEFAULT_DOCUMENT_DISPLAY_OPTIONS
  )
  const toggleDocumentDisplayOption = useAppStore((state) => state.toggleDocumentDisplayOption)
  const { showTags, showInheritedTags, showTimestamps, showUid } = displayOptions
  const showDateDividers = displayOptions.showDateDividers ?? false
  const showOutlineDates = displayOptions.showOutlineDates ?? true
  const showOutlineHeadings = displayOptions.showOutlineHeadings ?? true

  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const isDocLoadedRef = useRef<boolean>(!(blockRepo && tagRepo && documentId))

  useEffect(() => {
    if (!tagSchemaCache) return
    return tagSchemaCache.subscribe(() => setSchemaVersion((v) => v + 1))
  }, [tagSchemaCache])

  const [allTags, setAllTags] = useState<Tag[]>([])
  const [presets, setPresets] = useState<TagPreset[]>([])
  const [tagPropsMap, setTagPropsMap] = useState<Record<string, EffectiveTagProperty[]>>({})
  const [folderInheritedTags, setFolderInheritedTags] = useState<EffectiveTagInstance[]>([])
  const [docInheritedTags, setDocInheritedTags] = useState<EffectiveTagInstance[]>([])

  const tagDefinitions = useMemo(() => {
    const defMap: Record<string, Tag> = {}
    for (const t of allTags) {
      defMap[t.id] = t
    }
    return defMap
  }, [allTags])

  useEffect(() => {
    if (!tagRepo) {
      setAllTags([])
      setPresets([])
      setTagPropsMap({})
      return
    }
    let cancelled = false
    Promise.all([
      Promise.resolve(tagRepo.listTags()),
      Promise.resolve(tagRepo.listAllPresets()),
    ])
      .then(async ([tagsList, presetList]) => {
        if (cancelled) return
        setAllTags(tagsList)
        setPresets(presetList)

        if (tagSchemaCache) {
          setTagPropsMap(tagSchemaCache.getEffectivePropertiesMap())
          return
        }

        const defMap: Record<string, Tag> = {}
        for (const t of tagsList) defMap[t.id] = t

        const pMap: Record<string, EffectiveTagProperty[]> = {}
        for (const t of tagsList) {
          const seen = new Set<string>()
          const list: EffectiveTagProperty[] = []
          const directProps = await tagRepo.getTagProperties(t.id)
          if (cancelled) return
          for (const p of directProps) {
            if (!seen.has(p.id)) {
              seen.add(p.id)
              list.push({ ...p, inheritedFromTagId: null })
            }
          }
          const ancIds = await tagRepo.getAncestorTagIds(t.id)
          if (cancelled) return
          for (const ancId of ancIds) {
            const ancTag = defMap[ancId]
            const ancProps = await tagRepo.getTagProperties(ancId)
            if (cancelled) return
            for (const p of ancProps) {
              if (!seen.has(p.id)) {
                seen.add(p.id)
                list.push({
                  ...p,
                  tag_id: t.id,
                  inheritedFromTagId: ancId,
                  inheritedFromTagName: ancTag?.name,
                })
              }
            }
          }
          pMap[t.id] = list
        }
        if (!cancelled) setTagPropsMap(pMap)
      })
      .catch((err) => console.error('Failed to load editor tag schemas:', err))

    return () => {
      cancelled = true
    }
  }, [tagRepo, tagSchemaCache, tagVersion, externalTagVersion, schemaVersion])

  useEffect(() => {
    if (!tagRepo || !documentId) {
      setFolderInheritedTags([])
      setDocInheritedTags([])
      return
    }
    let cancelled = false
    ;(async () => {
      const doc = docRepo ? await docRepo.getDocument(documentId) : null
      if (cancelled) return
      const ancestorFolderIds =
        doc?.folder_id && folderRepo
          ? await folderRepo.getAncestorFolderIds(doc.folder_id, { includeSelf: true })
          : []
      if (cancelled) return

      const entities: Array<{ entityType: 'folder' | 'document'; entityId: string }> = [
        ...ancestorFolderIds.map((id) => ({ entityType: 'folder' as const, entityId: id })),
        { entityType: 'document' as const, entityId: documentId },
      ]
      const [batch, ancestorFolders] = await Promise.all([
        Promise.resolve(tagRepo.getBatchEntityTagsAndValues(entities)),
        Promise.all(ancestorFolderIds.map((fid) => Promise.resolve(folderRepo?.getFolder(fid) ?? null))),
      ])
      if (cancelled) return

      const folderChain = ancestorFolderIds.map((fid, idx) => {
        const folder = ancestorFolders[idx]
        return {
          source: { entityType: 'folder' as const, entityId: fid, label: folder?.name || fid },
          bindings: batch.tagsByKey[`folder:${fid}`] || [],
          values: batch.valuesByKey[`folder:${fid}`] || [],
        }
      })

      const fInherited = resolveAncestorChainEffectiveTags(folderChain, tagPropsMap)
      const dInherited = resolveEffectiveTags(
        fInherited,
        batch.tagsByKey[`document:${documentId}`] || [],
        batch.valuesByKey[`document:${documentId}`] || [],
        { entityType: 'document', entityId: documentId, label: doc?.title || documentTitle },
        tagPropsMap
      )

      setFolderInheritedTags(fInherited)
      setDocInheritedTags(dInherited)
    })().catch((err) => console.error('Failed to load inherited document tags:', err))

    return () => {
      cancelled = true
    }
  }, [
    tagRepo,
    docRepo,
    folderRepo,
    documentId,
    documentTitle,
    tagPropsMap,
    tagVersion,
    externalTagVersion,
    schemaVersion,
  ])

  const allTagsRef = useRef<Tag[]>(allTags)
  const presetsRef = useRef<TagPreset[]>(presets)
  const blockValuesMapRef = useRef<Record<string, BlockTagValue[]>>(blockValuesMap)
  const tagPropsMapRef = useRef<Record<string, EffectiveTagProperty[]>>(tagPropsMap)
  const tagRepoRef = useRef(tagRepo)
  allTagsRef.current = allTags
  presetsRef.current = presets
  blockValuesMapRef.current = blockValuesMap
  tagPropsMapRef.current = tagPropsMap
  tagRepoRef.current = tagRepo

  useEffect(() => {
    if (!blockRepo || !tagRepo || !documentId) return
    let cancelled = false
    ;(async () => {
      const blocks = await blockRepo.getBlocksByDocument(documentId)
      if (cancelled || blocks.length === 0) {
        if (!cancelled) setBlockValuesMap({})
        return
      }
      const batch = await tagRepo.getBatchEntityTagsAndValues(
        blocks.map((b) => ({ entityType: 'block' as const, entityId: b.id }))
      )
      if (cancelled) return
      const valMap: Record<string, BlockTagValue[]> = {}
      for (const b of blocks) {
        valMap[b.id] = (batch.valuesByKey[`block:${b.id}`] || []).map((v) => ({
          block_id: v.entity_id,
          tag_id: v.tag_id,
          instance_id: v.instance_id,
          property_id: v.property_id,
          val_json: v.val_json,
          val_num_min: v.val_num_min,
          val_num_max: v.val_num_max,
        }))
      }
      setBlockValuesMap(valMap)
    })().catch((err) => console.error('Failed to load block tag values:', err))

    return () => {
      cancelled = true
    }
  }, [blockRepo, tagRepo, documentId, tagVersion, externalTagVersion])

  const initialContent = useMemo(() => {
    if (blockRepo && tagRepo && documentId) {
      return {
        type: 'doc',
        content: [{ type: 'boxBlock', attrs: { width: 100, collapsed: false }, content: [{ type: 'paragraph' }] }],
      }
    }
    return `
      <div data-type="box-block" data-width="100">
        <h1>欢迎使用通用盒子编辑器</h1>
        <p>支持自由调宽并排、折叠摘要、Tab 段首或图片左侧转子盒、行首 Ctrl+Enter 拆分同级盒，以及 # 快捷打标。</p>
      </div>
    `
  }, [blockRepo, tagRepo, documentId])

  const onSelectTagRef = useRef<(tag: Tag, blockId: string) => void>(() => { })
  const onSelectPresetRef = useRef<(preset: TagPreset, blockId: string) => void>(() => { })

  const editor = useEditor({
    onCreate: ({ editor: e }) => {
      editorRef.current = e
    },
    extensions: [
      BoxTimelineDocument,
      BoxBlock,
      PreventTabFocusEscape,
      DateDivider,
      StarterKit.configure({
        document: false,
        trailingNode: false,
        dropcursor: {
          color: 'hsl(var(--primary))',
          width: 3,
        },
      }),
      BlockMetadata.configure({
        types: ['boxBlock'],
      }),
      BoxImage.configure({
        allowBase64: true,
        resize: {
          enabled: true,
          directions: ['bottom-right', 'bottom-left', 'top-right', 'top-left'],
          minWidth: 60,
          minHeight: 40,
          alwaysPreserveAspectRatio: true,
        },
      }),
      InlineImage,
      TextStyleKit,
      TableKit,
      ListKit,
      TaskList,
      TaskItem.configure({
        nested: true,
      }),
      Mathematics.configure({
        katexOptions: {
          throwOnError: false,
        },
        inlineOptions: {
          onClick: (node, pos) => {
            const next = window.prompt(
              '编辑行内 LaTeX 公式（清空后确定将删除）',
              String(node.attrs.latex ?? '')
            )
            if (next === null) return
            const trimmed = next.trim()
            if (!trimmed) {
              editorRef.current?.chain().focus().deleteInlineMath({ pos }).run()
            } else {
              editorRef.current?.chain().focus().updateInlineMath({ latex: trimmed, pos }).run()
            }
          },
        },
        blockOptions: {
          onClick: (node, pos) => {
            const next = window.prompt(
              '编辑块级 LaTeX 公式（清空后确定将删除）',
              String(node.attrs.latex ?? '')
            )
            if (next === null) return
            const trimmed = next.trim()
            if (!trimmed) {
              editorRef.current?.chain().focus().deleteBlockMath({ pos }).run()
            } else {
              editorRef.current?.chain().focus().updateBlockMath({ latex: trimmed, pos }).run()
            }
          },
        },
      }),
      RawHtmlBlock,
      TagSuggestion.configure({
        getTags: () => allTagsRef.current,
        getPresets: () => presetsRef.current,
        onSelectTag: (tag, bId) => onSelectTagRef.current(tag, bId),
        onSelectPreset: (preset, bId) => onSelectPresetRef.current(preset, bId),
      }),
      Placeholder.configure({
        placeholder: '输入正文，敲 # 打标，Tab 段首转子盒，Ctrl+Enter 拆出同级盒...',
      }),
    ],
    editorProps: {
      handlePaste(view, event) {
        const html = event.clipboardData?.getData('text/html') ?? ''
        const payload = parseClipboardPayloadFromHtml(html)
        if (payload) {
          event.preventDefault()
          try {
            if (payload.kind === 'boxBlock') {
              const { nodeJSON, newTagValues } = prepareBoxJsonForPaste(
                payload.nodeJSON,
                payload.tagValuesByBlockId
              )
              const pastedNode = view.state.schema.nodeFromJSON(nodeJSON)
              if (insertPastedNode(view, pastedNode) && newTagValues.length > 0) {
                const grouped: Record<string, BlockTagValue[]> = {}
                for (const record of newTagValues) {
                  try {
                    void Promise.resolve(tagRepoRef.current?.setBlockTagValue(record)).catch(() => {})
                  } catch {
                    // Ignore missing tag/property foreign keys when pasting deleted schemas
                  }
                  if (!grouped[record.block_id]) {
                    grouped[record.block_id] = []
                  }
                  grouped[record.block_id].push(record)
                }
                setBlockValuesMap((prev) => {
                  const next = { ...prev }
                  for (const [bId, vals] of Object.entries(grouped)) {
                    next[bId] = [...(next[bId] || []), ...vals]
                  }
                  blockValuesMapRef.current = next
                  return next
                })
              }
            } else {
              const pastedNode = view.state.schema.nodeFromJSON(payload.nodeJSON)
              insertPastedNode(view, pastedNode)
            }
          } catch {
            return false
          }
          return true
        }

        const files = Array.from(event.clipboardData?.files ?? []).filter((f) =>
          f.type.startsWith('image/')
        )
        if (files.length === 0) return false
        event.preventDefault()
        void (async () => {
          for (const file of files) {
            const { src, mediaId } = await uploadImageFile(file, file.name)
            const currentEditor = editorRef.current
            if (src && currentEditor && !currentEditor.isDestroyed) {
              currentEditor
                .chain()
                .focus()
                .insertContent({
                  type: 'image',
                  attrs: { src, alt: file.name, mediaId },
                })
                .run()
            }
          }
        })()
        return true
      },
      handleDrop(view, event, _slice, moved) {
        if (moved) return false
        const files = Array.from(event.dataTransfer?.files ?? []).filter((f) =>
          f.type.startsWith('image/')
        )
        if (files.length === 0) return false
        event.preventDefault()
        const coords = view.posAtCoords({ left: event.clientX, top: event.clientY })
        void (async () => {
          let insertPos = coords?.pos
          for (const file of files) {
            const { src, mediaId } = await uploadImageFile(file, file.name)
            const currentEditor = editorRef.current
            if (src && currentEditor && !currentEditor.isDestroyed) {
              const nodeContent = {
                type: 'image',
                attrs: { src, alt: file.name, mediaId },
              }
              if (typeof insertPos === 'number') {
                currentEditor.chain().focus().insertContentAt(insertPos, nodeContent).run()
                insertPos = currentEditor.state.selection.to
              } else {
                currentEditor.chain().focus().insertContent(nodeContent).run()
              }
            }
          }
        })()
        return true
      },
    },
    content: initialContent,
    onUpdate({ editor: e }) {
      if (blockRepo && tagRepo && documentId && isDocLoadedRef.current) {
        setSaveStatus('saving')
        if (saveTimeoutRef.current) {
          clearTimeout(saveTimeoutRef.current)
        }
        saveTimeoutRef.current = setTimeout(() => {
          void saveBoxDocToSqlite(documentId, e, blockRepo, tagRepo, assetRepo)
            .then(() => setSaveStatus('saved'))
            .catch((err) => console.error('Failed to save editor state:', err))
        }, 300)
      }
    },
  })

  editorRef.current = editor

  // Load document content from SQLite, then reconcile existing dateDividers and generate missing ones
  useEffect(() => {
    if (!editor || editor.isDestroyed) return

    const runDateDividerReconcile = () => {
      if (!editor || editor.isDestroyed) return
      editor.commands.reconcileDateDividers()
      let hasDivider = false
      let hasBox = false
      editor.state.doc.forEach((node) => {
        if (node.type.name === 'dateDivider') hasDivider = true
        if (node.type.name === 'boxBlock') hasBox = true
      })
      if (!hasDivider && hasBox) {
        editor.commands.generateMissingDateDividers()
      }
    }

    if (!blockRepo || !tagRepo || !documentId) {
      isDocLoadedRef.current = true
      runDateDividerReconcile()
      return
    }

    let cancelled = false
    isDocLoadedRef.current = false
    void loadBoxDocFromSqlite(documentId, blockRepo, tagRepo)
      .then((doc) => {
        if (cancelled || !editor || editor.isDestroyed) return
        editor.commands.setContent(doc, { emitUpdate: false })
        isDocLoadedRef.current = true
        runDateDividerReconcile()
      })
      .catch((err) => console.error('Failed to load document from SQLite:', err))

    return () => {
      cancelled = true
    }
  }, [editor, blockRepo, tagRepo, documentId])

  // Flush on unmount
  useEffect(() => {
    return () => {
      if (saveTimeoutRef.current && blockRepo && tagRepo && documentId && editor && isDocLoadedRef.current) {
        clearTimeout(saveTimeoutRef.current)
        void saveBoxDocToSqlite(documentId, editor, blockRepo, tagRepo, assetRepo).catch((err) =>
          console.error('Failed to flush editor state on unmount:', err)
        )
      }
    }
  }, [blockRepo, tagRepo, assetRepo, documentId, editor])

  const applyTagToBlock = useCallback(
    (tag: Tag, targetBlockId: string) => {
      if (!editor || !targetBlockId) return
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === 'boxBlock' && node.attrs.blockId === targetBlockId) {
          const bindings = getBoxTagBindings(node.attrs)
          const blockValues = blockValuesMapRef.current[targetBlockId] || []
          const props = tagPropsMapRef.current[tag.id] || []

          const hasIdentical = bindings.some((b) => {
            if (b.tagId !== tag.id || b.presetId) return false
            const instValues = blockValues.filter(
              (v) => v.tag_id === tag.id && (v.instance_id ?? '') === b.instanceId
            )
            return areTagPropertiesEqual(instValues, {}, props)
          })

          if (!hasIdentical) {
            const hasPrimary = bindings.some((b) => b.tagId === tag.id && b.instanceId === '')
            const nextInstanceId = hasPrimary ? generateTagInstanceId() : ''
            const nextBindings = [...bindings, { instanceId: nextInstanceId, tagId: tag.id }]
            const tr = editor.state.tr
            tr.setNodeMarkup(pos, undefined, {
              ...node.attrs,
              tagInstances: nextBindings,
              tags: getTagIdsFromBindings(nextBindings),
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
      let addedInstanceId: string | null = null

      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === 'boxBlock' && node.attrs.blockId === targetBlockId) {
          const bindings = getBoxTagBindings(node.attrs)
          const blockValues = blockValuesMapRef.current[targetBlockId] || []
          const props = tagPropsMapRef.current[preset.tag_id] || []

          const hasIdentical = bindings.some((b) => {
            if (b.tagId !== preset.tag_id) return false
            if ((b.presetId ?? '') !== preset.id) return false
            const instValues = blockValues.filter(
              (v) => v.tag_id === preset.tag_id && (v.instance_id ?? '') === b.instanceId
            )
            return areTagPropertiesEqual(instValues, preset.preset_values || {}, props)
          })

          if (!hasIdentical) {
            addedInstanceId = generateTagInstanceId()
            const nextBindings = [
              ...bindings,
              { instanceId: addedInstanceId, tagId: preset.tag_id, presetId: preset.id },
            ]
            const tr = editor.state.tr
            tr.setNodeMarkup(pos, undefined, {
              ...node.attrs,
              tagInstances: nextBindings,
              tags: getTagIdsFromBindings(nextBindings),
              updatedAt: Date.now(),
            })
            editor.view.dispatch(tr)
          }
          return false
        }
        return true
      })

      if (addedInstanceId && tagRepo) {
        const recordsToUpdate: BlockTagValue[] = []
        for (const [propId, val] of Object.entries(preset.preset_values || {})) {
          if (val === undefined || val === null || val === '') continue
          const record: BlockTagValue = {
            block_id: targetBlockId,
            tag_id: preset.tag_id,
            instance_id: addedInstanceId,
            property_id: propId,
            val_json: JSON.stringify(val),
            val_num_min: typeof val === 'number' ? val : (val as any)?.min ?? undefined,
            val_num_max: typeof val === 'number' ? val : (val as any)?.max ?? undefined,
          }
          void Promise.resolve(tagRepo.setBlockTagValue(record)).catch((err) =>
            console.error('Failed to save block tag value:', err)
          )
          recordsToUpdate.push(record)
        }
        if (recordsToUpdate.length > 0) {
          setBlockValuesMap((prev) => {
            const existing = prev[targetBlockId] || []
            const updated = [...existing, ...recordsToUpdate]
            blockValuesMapRef.current = { ...prev, [targetBlockId]: updated }
            return { ...prev, [targetBlockId]: updated }
          })
        }
      }
    },
    [editor, tagRepo]
  )

  const handleOverrideInheritedTag = useCallback(
    (targetBlockId: string, item: EffectiveTagInstance) => {
      if (!editor || !targetBlockId) return
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === 'boxBlock' && node.attrs.blockId === targetBlockId) {
          const bindings = getBoxTagBindings(node.attrs)
          const exists = bindings.some(
            (b) => b.tagId === item.tagId && b.instanceId === item.instanceId
          )
          if (!exists) {
            const nextBindings = [
              ...bindings,
              {
                instanceId: item.instanceId,
                tagId: item.tagId,
                ...(item.presetId ? { presetId: item.presetId } : {}),
              },
            ]
            const tr = editor.state.tr
            tr.setNodeMarkup(pos, undefined, {
              ...node.attrs,
              tagInstances: nextBindings,
              tags: getTagIdsFromBindings(nextBindings),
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

  onSelectTagRef.current = applyTagToBlock
  onSelectPresetRef.current = applyPresetToBlock

  const handleRemoveTag = useCallback(
    (targetBlockId: string, tagIdToRemove: string, instanceIdToRemove?: string) => {
      if (!editor || !targetBlockId) return
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === 'boxBlock' && node.attrs.blockId === targetBlockId) {
          const bindings = getBoxTagBindings(node.attrs)
          const nextBindings = bindings.filter(
            (b) =>
              !(
                b.tagId === tagIdToRemove &&
                (instanceIdToRemove === undefined || b.instanceId === instanceIdToRemove)
              )
          )
          const tr = editor.state.tr
          tr.setNodeMarkup(pos, undefined, {
            ...node.attrs,
            tagInstances: nextBindings,
            tags: getTagIdsFromBindings(nextBindings),
            updatedAt: Date.now(),
          })
          editor.view.dispatch(tr)
          return false
        }
        return true
      })

      if (tagRepo) {
        if (instanceIdToRemove !== undefined) {
          void Promise.resolve(
            tagRepo.deleteBlockTagInstanceValues(targetBlockId, tagIdToRemove, instanceIdToRemove)
          ).catch((err) => console.error('Failed to delete block tag values:', err))
        }
        setBlockValuesMap((prev) => {
          const existing = prev[targetBlockId] || []
          const next = existing.filter(
            (v) =>
              !(
                v.tag_id === tagIdToRemove &&
                (instanceIdToRemove === undefined || (v.instance_id ?? '') === instanceIdToRemove)
              )
          )
          blockValuesMapRef.current = { ...prev, [targetBlockId]: next }
          return { ...prev, [targetBlockId]: next }
        })
      }
    },
    [editor, tagRepo]
  )

  const handleUpdatePropertyValue = useCallback(
    (
      blockId: string,
      tagId: string,
      propertyId: string,
      rawVal: any,
      numMin?: number,
      numMax?: number,
      instanceId: string = ''
    ) => {
      if (!tagRepo || !blockId) return
      const isEmpty =
        rawVal === undefined ||
        rawVal === null ||
        rawVal === '' ||
        (Array.isArray(rawVal) && rawVal.length === 0)

      const existing = blockValuesMapRef.current[blockId] || []
      let nextBlockValues: BlockTagValue[]

      if (isEmpty) {
        void Promise.resolve(
          tagRepo.deleteBlockTagValue(blockId, tagId, propertyId, instanceId)
        ).catch((err) => console.error('Failed to delete block tag value:', err))
        nextBlockValues = existing.filter(
          (v) =>
            !(
              v.tag_id === tagId &&
              (v.instance_id ?? '') === instanceId &&
              v.property_id === propertyId
            )
        )
      } else {
        const record: BlockTagValue = {
          block_id: blockId,
          tag_id: tagId,
          instance_id: instanceId,
          property_id: propertyId,
          val_json: JSON.stringify(rawVal),
          val_num_min: numMin,
          val_num_max: numMax,
        }
        void Promise.resolve(tagRepo.setBlockTagValue(record)).catch((err) =>
          console.error('Failed to set block tag value:', err)
        )
        const filtered = existing.filter(
          (v) =>
            !(
              v.tag_id === tagId &&
              (v.instance_id ?? '') === instanceId &&
              v.property_id === propertyId
            )
        )
        nextBlockValues = [...filtered, record]
      }

      // Check if this edited tag instance no longer matches its bound preset, or now matches another instance
      let mergedIntoOther = false
      let unboundPreset = false
      let effectivePresetId: string | undefined
      if (editor) {
        const props = tagPropsMapRef.current[tagId] || []
        const editedInstValues = nextBlockValues.filter(
          (v) => v.tag_id === tagId && (v.instance_id ?? '') === instanceId
        )

        editor.state.doc.descendants((node, pos) => {
          if (node.type.name === 'boxBlock' && node.attrs.blockId === blockId) {
            const bindings = getBoxTagBindings(node.attrs)
            const currentBinding = bindings.find(
              (b) => b.tagId === tagId && b.instanceId === instanceId
            )
            effectivePresetId = currentBinding?.presetId

            if (currentBinding?.presetId) {
              const boundPreset = presetsRef.current.find(
                (p) => p.id === currentBinding.presetId
              )
              if (boundPreset && !doesValuesMatchPreset(editedInstValues, boundPreset, props)) {
                effectivePresetId = undefined
                unboundPreset = true
              }
            }

            const matchingOther = bindings.find((b) => {
              if (b.tagId !== tagId || b.instanceId === instanceId) return false
              if ((b.presetId ?? '') !== (effectivePresetId ?? '')) return false
              const otherValues = nextBlockValues.filter(
                (v) => v.tag_id === tagId && (v.instance_id ?? '') === b.instanceId
              )
              return areTagPropertiesEqual(editedInstValues, otherValues, props)
            })

            if (matchingOther) {
              mergedIntoOther = true
              const nextBindings = bindings.filter(
                (b) => !(b.tagId === tagId && b.instanceId === instanceId)
              )
              const tr = editor.state.tr
              tr.setNodeMarkup(pos, undefined, {
                ...node.attrs,
                tagInstances: nextBindings,
                tags: getTagIdsFromBindings(nextBindings),
                updatedAt: Date.now(),
              })
              editor.view.dispatch(tr)
            } else if (unboundPreset) {
              const nextBindings = bindings.map((b) => {
                if (b.tagId === tagId && b.instanceId === instanceId) {
                  return { instanceId: b.instanceId, tagId: b.tagId }
                }
                return b
              })
              const tr = editor.state.tr
              tr.setNodeMarkup(pos, undefined, {
                ...node.attrs,
                tagInstances: nextBindings,
                tags: getTagIdsFromBindings(nextBindings),
                updatedAt: Date.now(),
              })
              editor.view.dispatch(tr)
            }
            return false
          }
          return true
        })
      }

      if (mergedIntoOther) {
        void Promise.resolve(tagRepo.deleteBlockTagInstanceValues(blockId, tagId, instanceId)).catch(() => {})
        nextBlockValues = nextBlockValues.filter(
          (v) => !(v.tag_id === tagId && (v.instance_id ?? '') === instanceId)
        )
      } else if (unboundPreset) {
        void Promise.resolve(tagRepo.updateBlockTagInstancePreset(blockId, tagId, instanceId, null)).catch(() => {})
      }

      blockValuesMapRef.current = { ...blockValuesMapRef.current, [blockId]: nextBlockValues }
      setBlockValuesMap((prev) => ({
        ...prev,
        [blockId]: nextBlockValues,
      }))
    },
    [editor, tagRepo]
  )

  const handleCreateTag = async (name: string) => {
    if (!tagRepo || !activePicker?.blockId) return
    const targetBlockId = activePicker.blockId
    const newTag = await tagRepo.createTag({
      id: `tag_${Date.now()}`,
      name,
      color: '#8b5cf6',
    })
    setTagVersion((v) => v + 1)
    applyTagToBlock(newTag, targetBlockId)
    setActivePicker(null)
  }

  const editingBoxTimestampInfo = useMemo(() => {
    if (!editor || editingBoxTimestampPos === null) return null
    if (editingBoxTimestampPos < 0 || editingBoxTimestampPos >= editor.state.doc.content.size) {
      return null
    }
    const node = editor.state.doc.nodeAt(editingBoxTimestampPos)
    if (!node || node.type.name !== 'boxBlock') return null
    const isTopLevel = editor.state.doc.resolve(editingBoxTimestampPos).depth === 0
    return {
      pos: editingBoxTimestampPos,
      createdAt: node.attrs.createdAt as number | null | undefined,
      customCreatedAt: node.attrs.customCreatedAt as number | null | undefined,
      customCreatedAtHasTime: node.attrs.customCreatedAtHasTime as boolean | undefined,
      timestampSource: node.attrs.timestampSource as TimestampSource | undefined,
      isTopLevel,
    }
  }, [editor, editingBoxTimestampPos])

  const handleEditBoxTimestampConfirm = useCallback(
    (payload: BoxTimestampEditConfirmPayload) => {
      if (!editor || !editingBoxTimestampInfo) return
      const boxPos = editingBoxTimestampInfo.pos
      const boxNode = editor.state.doc.nodeAt(boxPos)
      if (!boxNode || boxNode.type.name !== 'boxBlock') {
        setEditingBoxTimestampPos(null)
        return
      }

      const baseTs = getEffectiveBoxTimestamp(boxNode.attrs)
      let nextCustomTs = applyDateToTimestamp(
        baseTs,
        'day',
        payload.date,
        !payload.clearTime
      )
      if (!payload.clearTime && payload.time) {
        const [hhStr, mmStr] = payload.time.split(':')
        const hh = Number.parseInt(hhStr ?? '0', 10)
        const mm = Number.parseInt(mmStr ?? '0', 10)
        if (Number.isFinite(hh) && Number.isFinite(mm)) {
          const d = new Date(nextCustomTs)
          d.setHours(hh, mm, 0, 0)
          nextCustomTs = d.getTime()
        }
      }
      const nextSource = boxNode.attrs.timestampSource === 'imported' ? 'imported' : 'manual'
      const nextAttrs = {
        ...boxNode.attrs,
        customCreatedAt: nextCustomTs,
        customCreatedAtHasTime: !payload.clearTime,
        timestampSource: nextSource,
      }

      const chain = editor.chain().focus().command(({ tr }) => {
        const current = tr.doc.nodeAt(boxPos)
        if (!current || current.type.name !== 'boxBlock') return false
        tr.setNodeMarkup(boxPos, undefined, nextAttrs)
        tr.setMeta('skipAutoDateDivider', true)
        return true
      })

      if (payload.moveToDate && editingBoxTimestampInfo.isTopLevel) {
        chain.moveBoxToDate(boxPos, payload.date)
      }
      chain.run()
      setEditingBoxTimestampPos(null)
    },
    [editor, editingBoxTimestampInfo]
  )

  const handleResetBoxTimestamp = useCallback(() => {
    if (!editor || !editingBoxTimestampInfo) return
    const boxPos = editingBoxTimestampInfo.pos
    const boxNode = editor.state.doc.nodeAt(boxPos)
    if (boxNode && boxNode.type.name === 'boxBlock') {
      const tr = editor.state.tr.setNodeMarkup(boxPos, undefined, {
        ...boxNode.attrs,
        customCreatedAt: null,
        customCreatedAtHasTime: true,
        timestampSource: 'auto',
      })
      tr.setMeta('skipAutoDateDivider', true)
      editor.view.dispatch(tr)
    }
    setEditingBoxTimestampPos(null)
  }, [editor, editingBoxTimestampInfo])

  if (!editor) {
    return (
      <div className="p-8 text-center text-sm text-muted-foreground">
        正在初始化 TipTap 编辑器...
      </div>
    )
  }

  const handleEditorDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target
    if (!(target instanceof HTMLImageElement) || !target.src) return

    const images = collectDocumentImages(editor.state.doc)
    if (images.length === 0) return

    const domImgs = Array.from(editor.view.dom.querySelectorAll('img'))
    const domIdx = domImgs.indexOf(target)
    const targetAttrSrc = target.getAttribute('src') || target.src
    const fallbackIdx = images.findIndex(
      (item) => item.src === targetAttrSrc || item.src === target.src
    )
    const initialIndex =
      domIdx >= 0 && domIdx < images.length
        ? domIdx
        : fallbackIdx >= 0
          ? fallbackIdx
          : 0

    setLightboxState({ images, initialIndex })
  }

  return (
    <BoxEditorProvider
      value={{
        showTags,
        showInheritedTags,
        showTimestamps,
        showUid,
        tagDefinitions,
        tagProperties: tagPropsMap,
        blockValuesMap,
        docInheritedTags,
        presets,
        allTags,
        onNavigateToTag: onTagClick,
        onOpenTagPicker: (bId, anchor) => setActivePicker({ blockId: bId, anchor }),
        onRemoveTag: handleRemoveTag,
        onUpdatePropertyValue: handleUpdatePropertyValue,
        onOverrideInheritedTag: handleOverrideInheritedTag,
        onEditBoxTimestamp: (pos) => setEditingBoxTimestampPos(pos),
      }}
    >
      <div className="space-y-3 animate-in fade-in duration-150">
        {/* Unified Sticky Toolbar (含标题、格式按钮、拆盒、显示开关与保存状态) */}
        <div className="sticky top-2 z-30 rounded-lg bg-card/95 backdrop-blur py-1 px-1">
          <Toolbar
            editor={editor}
            className="flex flex-wrap items-center gap-1 p-1.5 bg-card border border-border rounded-lg shadow-sm"
            leadingActions={
              <>
                <span className="px-1.5 text-xs font-semibold text-foreground truncate max-w-[14rem]">
                  {documentTitle}
                </span>
                <div className="w-px h-4 bg-border mx-1" />
              </>
            }
            extraActions={
              <>
                <div className="w-px h-4 bg-border mx-1" />
                <button
                  type="button"
                  onClick={() => editor.chain().focus().insertSiblingBox().run()}
                  className="flex items-center gap-1 px-2 py-1 rounded hover:bg-accent text-xs font-medium text-foreground transition-colors"
                  title="在光标处拆出新的独立 Block (Ctrl+Enter)"
                >
                  <Split className="w-3.5 h-3.5 text-violet-400" />
                  <span>拆盒 / 新建</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setInsertDateText(formatDateOnly(Date.now()))
                    setInsertDateError(null)
                    setInsertDateDialogOpen(true)
                  }}
                  className="flex items-center gap-1 px-2 py-1 rounded hover:bg-accent text-xs font-medium text-foreground transition-colors"
                  title="输入日期并在对应时间位置插入日期线与新盒子"
                >
                  <CalendarPlus className="w-3.5 h-3.5 text-violet-400" />
                  <span>+ 日期线</span>
                </button>

                <div className="ml-auto flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                  <button
                    type="button"
                    onClick={() => toggleDocumentDisplayOption(documentId, 'showTags')}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded transition-colors ${showTags ? 'bg-violet-500/20 text-violet-400 font-medium' : 'hover:bg-accent'
                      }`}
                    title="切换正文中显示标签"
                  >
                    <TagIcon className="w-3 h-3" />
                    <span>标签</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleDocumentDisplayOption(documentId, 'showInheritedTags')}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded transition-colors ${showInheritedTags ? 'bg-violet-500/20 text-violet-400 font-medium' : 'hover:bg-accent'
                      }`}
                    title="切换显示从父盒继承的标签"
                  >
                    <GitBranch className="w-3 h-3" />
                    <span>继承标签</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleDocumentDisplayOption(documentId, 'showTimestamps')}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded transition-colors ${showTimestamps ? 'bg-violet-500/20 text-violet-400 font-medium' : 'hover:bg-accent'
                      }`}
                    title="切换正文中显示时间戳"
                  >
                    <CalendarClock className="w-3 h-3" />
                    <span>时间戳</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleDocumentDisplayOption(documentId, 'showUid')}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded transition-colors ${showUid ? 'bg-violet-500/20 text-violet-400 font-medium' : 'hover:bg-accent'
                      }`}
                    title="切换正文中显示块 UID"
                  >
                    <Hash className="w-3 h-3" />
                    <span>UID</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleDocumentDisplayOption(documentId, 'showDateDividers')}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded transition-colors ${showDateDividers ? 'bg-violet-500/20 text-violet-400 font-medium' : 'hover:bg-accent'
                      }`}
                    title="切换正文中显示日期折叠线"
                  >
                    <CalendarDays className="w-3 h-3" />
                    <span>日期线</span>
                  </button>

                  {saveStatus === 'saving' && (
                    <span className="flex items-center gap-1 pl-1 text-amber-500 font-mono">
                      <Clock className="w-3.5 h-3.5 animate-spin" />
                    </span>
                  )}
                  {saveStatus === 'saved' && (
                    <span className="flex items-center gap-1 pl-1 text-emerald-500 font-mono">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    </span>
                  )}
                </div>
              </>
            }
          />
        </div>

        {/* Document-Level Tag Bar (when showTags is enabled) */}
        {tagRepo && showTags && (
          <div
            data-testid="document-tag-bar-container"
            className="flex items-center gap-2 px-3 py-2 rounded-lg bg-card/70 border border-border/70 text-xs"
          >
            <span className="text-[11px] font-medium text-muted-foreground shrink-0">文档标签:</span>
            <EntityTagBar
              entityType="document"
              entityId={documentId}
              entityLabel={documentTitle}
              tagRepo={tagRepo}
              allTags={allTags}
              presets={presets}
              tagPropertiesMap={tagPropsMap}
              parentEffectiveTags={folderInheritedTags}
              showInherited={showInheritedTags}
              onChanged={() => setTagVersion((v) => v + 1)}
              onNavigateToTag={onTagClick}
              compact
            />
          </div>
        )}

        {/* Box Editor Surface */}
        <div
          onDoubleClick={handleEditorDoubleClick}
          className="relative bg-card border border-border rounded-xl py-6 px-3 min-h-[480px] shadow-sm"
        >
          <DragHandle
            editor={editor}
            className="box-inner-drag-handle"
            computePositionConfig={INNER_DRAG_HANDLE_POSITION}
            nested={INNER_BLOCK_NESTED_CONFIG}
            onNodeChange={({ node, pos }) => {
              if (pos >= 0 && node?.type.name !== 'boxBlock' && node?.type.name !== 'dateDivider') {
                setHoveredPos(pos)
              }
            }}
          >
            <BlockActionMenu editor={editor} pos={hoveredPos} />
          </DragHandle>

          <EditorContent
            editor={editor}
            data-show-date-dividers={showDateDividers ? 'true' : 'false'}
            className="box-mvp-editor focus:outline-none min-h-[420px] text-foreground text-sm leading-relaxed [&_.tiptap]:outline-none [&_.tiptap]:min-h-[400px]"
          />
        </div>

        <ImageLightbox
          images={lightboxState?.images ?? []}
          initialIndex={lightboxState?.initialIndex ?? null}
          onClose={() => setLightboxState(null)}
        />

        <EditorOutline
          editor={editor}
          showDates={showOutlineDates}
          showHeadings={showOutlineHeadings}
          onToggleDates={() => toggleDocumentDisplayOption(documentId, 'showOutlineDates')}
          onToggleHeadings={() => toggleDocumentDisplayOption(documentId, 'showOutlineHeadings')}
        />

        <BoxTimestampEditDialog
          open={editingBoxTimestampInfo !== null}
          onOpenChange={(open) => {
            if (!open) setEditingBoxTimestampPos(null)
          }}
          createdAt={editingBoxTimestampInfo?.createdAt}
          customCreatedAt={editingBoxTimestampInfo?.customCreatedAt}
          customCreatedAtHasTime={editingBoxTimestampInfo?.customCreatedAtHasTime}
          timestampSource={editingBoxTimestampInfo?.timestampSource}
          isTopLevel={editingBoxTimestampInfo?.isTopLevel ?? false}
          onConfirm={handleEditBoxTimestampConfirm}
          onResetToSystem={handleResetBoxTimestamp}
        />

        <Dialog open={insertDateDialogOpen} onOpenChange={setInsertDateDialogOpen}>
          <DialogContent className="max-w-sm">
            <DialogHeader>
              <DialogTitle>按日期插入模块</DialogTitle>
              <DialogDescription>
                输入日期后会自动定位到对应时间位置，仅补齐缺失的年/月/日线并新建盒子。
              </DialogDescription>
            </DialogHeader>
            <form
              onSubmit={(e) => {
                e.preventDefault()
                const parsed = parseFlexibleDateString(insertDateText)
                if (!parsed) {
                  setInsertDateError('请输入有效日期，如 2026/11/18 或 2026-11-18')
                  return
                }
                editor.chain().focus().insertDateEntryAtChronologicalPosition(parsed.fullDate).run()
                setInsertDateDialogOpen(false)
              }}
              className="space-y-4"
            >
              <div className="space-y-1.5">
                <Label htmlFor="insert-date-input">日期</Label>
                <div className="flex items-center gap-2">
                  <Input
                    id="insert-date-input"
                    type="text"
                    value={insertDateText}
                    onChange={(e) => {
                      setInsertDateText(e.target.value)
                      if (insertDateError) setInsertDateError(null)
                    }}
                    placeholder="2026/11/18 或 2026-11-18"
                    autoFocus
                  />
                  <Input
                    type="date"
                    aria-label="选择日期"
                    value={parseFlexibleDateString(insertDateText)?.fullDate ?? ''}
                    onChange={(e) => {
                      if (e.target.value) {
                        setInsertDateText(e.target.value)
                        setInsertDateError(null)
                      }
                    }}
                    className="w-36 shrink-0"
                  />
                </div>
                {insertDateError && (
                  <p className="text-xs text-destructive">{insertDateError}</p>
                )}
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setInsertDateDialogOpen(false)}
                >
                  取消
                </Button>
                <Button type="submit" size="sm">
                  插入并跳转
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {activePicker && (
          <TagAutocompleteModal
            existingTags={allTags}
            presets={presets}
            anchorPosition={activePicker.anchor}
            currentTagIds={(() => {
              let ids: string[] = []
              editor.state.doc.descendants((node) => {
                if (node.type.name === 'boxBlock' && node.attrs.blockId === activePicker.blockId) {
                  ids = Array.isArray(node.attrs.tags) ? node.attrs.tags : []
                  return false
                }
                return true
              })
              return ids
            })()}
            onSelectTag={(tag) => applyTagToBlock(tag, activePicker.blockId)}
            onSelectPreset={(preset) => applyPresetToBlock(preset, activePicker.blockId)}
            onCreateTag={handleCreateTag}
            onClose={() => setActivePicker(null)}
          />
        )}
      </div>
    </BoxEditorProvider>
  )
}
