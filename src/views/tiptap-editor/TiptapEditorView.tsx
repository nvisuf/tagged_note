import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import DragHandle from '@tiptap/extension-drag-handle-react'
import { EditorContent, useEditor } from '@tiptap/react'
import type { AssetRepository } from '../../db/repositories/asset-repo'
import type { BlockRepository } from '../../db/repositories/block-repo'
import type { DocumentRepository } from '../../db/repositories/document-repo'
import type { FolderRepository } from '../../db/repositories/folder-repo'
import type { SnapshotRepository } from '../../db/repositories/snapshot-repo'
import type { DocumentSyncService } from '../../db/document-sync'
import type { TagRepository } from '../../db/repositories/tag-repo'
import type { MaybeAsyncRepo } from '../../db/rpc-client'
import { loadBoxDocFromSqlite, saveBoxDocToSqlite } from '../../editor/box-sqlite-sync'
import { BlockActionMenu } from '../../editor/components/BlockActionMenu'
import { BoxEditorProvider } from '../../editor/components/BoxEditorContext'
import { collectDocumentImages, type LightboxImageItem } from '../../editor/components/ImageLightbox'
import { copyMultiNodesToClipboard, cutMultiNodesToClipboard } from '../../editor/box-clipboard'
import {
  broadcastDocumentTransaction,
  broadcastSyncedBoxUpdate,
  broadcastSyncRefsInvalidated,
  buildCrossEditorDragPayload,
  buildMultiCrossEditorDragPayload,
  clearActiveCrossEditorDrag,
  CROSS_EDITOR_DRAG_MIME,
  getActiveCrossEditorDrag,
  getRegisteredEditor,
  registerEditor,
  setActiveCrossEditorDrag,
  setMultiDragGhostImage,
  transferCrossEditorDrop,
  tryLinkedRedo,
  tryLinkedUndo,
  unregisterEditor,
} from '../../editor/editor-registry'
import { extractSyncableBodyContentJSON } from '../../editor/sync-box'
import { snapshotTopLevelBoxOrder, sortTopLevelBoxesInEditor } from '../../editor/extensions/box-sort'
import { getParentListTypeName } from '../../editor/list-helpers'
import { getBoxTagBindings } from '../../utils/tag-instance'
import {
  batchRemoveSelectedNodes,
  clearMultiSelect,
  computeLassoSelection,
  EMPTY_MULTI_SELECT_STATE,
  getMultiSelectState,
  isPosCoveredByMultiSelect,
  setMultiSelectState,
  type MultiSelectState,
} from '../../editor/extensions/MultiSelect'
import type { TagSchemaCacheReader } from '../../services/tag-schema-cache'
import { DEFAULT_DOCUMENT_DISPLAY_OPTIONS, useAppStore } from '../../store/useAppStore'
import type {
  Asset,
  BlockTagValue,
  DocumentSortMode,
  SyncGroupReference,
} from '../../types/domain'
import { ArrowRight, Copy, Link2 } from 'lucide-react'
import {
  createEditorExtensions,
  createEditorProps,
  INNER_BLOCK_NESTED_CONFIG,
  INNER_DRAG_HANDLE_POSITION,
  type CrossDocBoxDropRequest,
} from './editor-config'
import { EditorHeaderBar } from './EditorHeaderBar'
import { EditorOverlays } from './EditorOverlays'
import { useEditorSnapshots } from './useEditorSnapshots'
import { useEditorTags } from './useEditorTags'

export interface TiptapEditorViewProps {
  documentId?: string
  documentTitle?: string
  onTitleChange?: (newTitle: string) => void
  docRepo?: MaybeAsyncRepo<DocumentRepository>
  folderRepo?: MaybeAsyncRepo<FolderRepository>
  assetRepo?: MaybeAsyncRepo<AssetRepository>
  blockRepo?: MaybeAsyncRepo<BlockRepository>
  tagRepo?: MaybeAsyncRepo<TagRepository>
  snapshotRepo?: MaybeAsyncRepo<SnapshotRepository>
  documentSync?: MaybeAsyncRepo<DocumentSyncService>
  tagSchemaCache?: TagSchemaCacheReader
  externalTagVersion?: number
  onNavigateToDocument?: (docId: string) => void
  onTagClick?: (tagId: string) => void
  onOpenAssetInDatabase?: (asset: Asset) => void
  isActivePane?: boolean
}

export const TiptapEditorView: React.FC<TiptapEditorViewProps> = ({
  documentId = 'doc_tiptap_demo',
  documentTitle = '通用盒子编辑器',
  onTitleChange,
  docRepo,
  folderRepo,
  assetRepo,
  blockRepo,
  tagRepo,
  snapshotRepo,
  documentSync,
  tagSchemaCache,
  externalTagVersion = 0,
  onNavigateToDocument,
  onTagClick,
  onOpenAssetInDatabase,
  isActivePane = true,
}) => {
  const editorRef = useRef<Editor | null>(null)
  const [localTitle, setLocalTitle] = useState(documentTitle)
  const isComposingTitleRef = useRef(false)
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'idle'>('idle')
  const [imageLinkHint, setImageLinkHint] = useState<string | null>(null)
  const imageLinkHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [activePicker, setActivePicker] = useState<{
    blockIds: string[]
    positions?: number[]
    anchor?: { x: number; y: number }
  } | null>(null)
  const [multiSelectState, setMultiSelectStateReact] = useState<MultiSelectState>(
    EMPTY_MULTI_SELECT_STATE
  )
  const surfaceRef = useRef<HTMLDivElement | null>(null)
  const lassoSessionRef = useRef<{
    startX: number
    startY: number
    mode: 'replace' | 'toggle'
    excludeMode: boolean
    baseState: MultiSelectState
    active: boolean
  } | null>(null)
  const [lassoBox, setLassoBox] = useState<{
    left: number
    top: number
    width: number
    height: number
  } | null>(null)
  const [editingBoxTimestampPos, setEditingBoxTimestampPos] = useState<number | null>(null)
  const [insertDateDialogOpen, setInsertDateDialogOpen] = useState(false)
  const [lightboxState, setLightboxState] = useState<{
    images: LightboxImageItem[]
    initialIndex: number
  } | null>(null)

  useEffect(() => {
    if (!isComposingTitleRef.current) {
      setLocalTitle(documentTitle)
    }
  }, [documentId, documentTitle])

  const displayOptions = useAppStore(
    (state) => state.documentDisplayOptions[documentId] ?? DEFAULT_DOCUMENT_DISPLAY_OPTIONS
  )
  const toggleDocumentDisplayOption = useAppStore((state) => state.toggleDocumentDisplayOption)
  const setDocumentSortMode = useAppStore((state) => state.setDocumentSortMode)
  const { showTags, showInheritedTags, showTimestamps, showUid } = displayOptions
  const showDateDividers = displayOptions.showDateDividers ?? false
  const showBoxBorders = displayOptions.showBoxBorders ?? false
  const showOutlineDates = displayOptions.showOutlineDates ?? true
  const showOutlineHeadings = displayOptions.showOutlineHeadings ?? true
  const sortMode: DocumentSortMode = displayOptions.sortMode ?? 'manual'
  const sortModeRef = useRef<DocumentSortMode>(sortMode)
  sortModeRef.current = sortMode
  const showDateDividersRef = useRef<boolean>(showDateDividers)
  showDateDividersRef.current = showDateDividers
  const [syncGroupRefs, setSyncGroupRefs] = useState<Record<string, SyncGroupReference[]>>({})
  const [syncRefsVersion, setSyncRefsVersion] = useState(0)
  const bumpSyncRefsVersion = useCallback(() => setSyncRefsVersion((v) => v + 1), [])
  const [pendingBoxDrop, setPendingBoxDrop] = useState<CrossDocBoxDropRequest | null>(null)
  const pendingBoxDropMenuRef = useRef<HTMLDivElement | null>(null)
  const onRequestCrossDocBoxDropRef = useRef<((req: CrossDocBoxDropRequest) => void) | null>(null)
  onRequestCrossDocBoxDropRef.current = (req) => setPendingBoxDrop(req)

  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const isDocLoadedRef = useRef<boolean>(!(blockRepo && tagRepo && documentId))
  const documentIdRef = useRef(documentId)
  documentIdRef.current = documentId
  const assetRepoRef = useRef(assetRepo)
  assetRepoRef.current = assetRepo
  const onOpenAssetInDatabaseRef = useRef(onOpenAssetInDatabase)
  onOpenAssetInDatabaseRef.current = onOpenAssetInDatabase

  const editorId = useMemo(
    () => `editor_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    []
  )

  const showImageLinkHint = useCallback((msg: string) => {
    setImageLinkHint(msg)
    if (imageLinkHintTimerRef.current) clearTimeout(imageLinkHintTimerRef.current)
    imageLinkHintTimerRef.current = setTimeout(() => {
      setImageLinkHint(null)
      imageLinkHintTimerRef.current = null
    }, 3500)
  }, [])
  const showImageLinkHintRef = useRef(showImageLinkHint)
  showImageLinkHintRef.current = showImageLinkHint

  useEffect(() => {
    return () => {
      if (imageLinkHintTimerRef.current) clearTimeout(imageLinkHintTimerRef.current)
    }
  }, [])

  const tags = useEditorTags({
    editorId,
    editorRef,
    documentId,
    documentTitle,
    docRepo,
    folderRepo,
    blockRepo,
    tagRepo,
    tagSchemaCache,
    externalTagVersion,
  })

  const initialContent = useMemo(() => {
    if (blockRepo && tagRepo && documentId) {
      return {
        type: 'doc',
        content: [
          { type: 'boxBlock', attrs: { width: 100, collapsed: false }, content: [{ type: 'paragraph' }] },
        ],
      }
    }
    return `
      <div data-type="box-block" data-width="100">
        <h1>欢迎使用通用盒子编辑器</h1>
        <p>支持自由调宽并排、折叠摘要、Tab 段首或图片左侧转子盒、行首 Ctrl+Enter 拆分同级盒，以及 # 快捷打标。</p>
      </div>
    `
  }, [blockRepo, tagRepo, documentId])

  const editor = useEditor({
    onCreate: ({ editor: e }) => {
      editorRef.current = e
    },
    extensions: createEditorExtensions({
      editorId,
      editorRef,
      allTagsRef: tags.allTagsRef,
      presetsRef: tags.presetsRef,
      onSelectTagRef: tags.onSelectTagRef,
      onSelectPresetRef: tags.onSelectPresetRef,
    }),
    editorProps: createEditorProps({
      editorId,
      editorRef,
      documentIdRef,
      assetRepoRef,
      showImageLinkHintRef,
      persistAndMergeBlockTagValuesRef: tags.persistAndMergeBlockTagValuesRef,
      onRequestCrossDocBoxDropRef,
    }),
    content: initialContent,
    onTransaction({ editor: e, transaction }) {
      if (!transaction.docChanged || !isDocLoadedRef.current) return
      // Same-document dual-open live Step sync
      broadcastDocumentTransaction(editorId, documentIdRef.current, transaction)
      // Synced-box live broadcast across all open editors
      if (!transaction.getMeta('fromSyncGroup') && !transaction.getMeta('fromPeerSync')) {
        const beforeDoc = transaction.before
        const afterDoc = e.state.doc
        const beforeByBlockId = new Map<string, any>()
        beforeDoc.descendants((node) => {
          if (node.type.name === 'boxBlock') {
            const sgId = typeof node.attrs.syncGroupId === 'string' ? node.attrs.syncGroupId : ''
            const bId = typeof node.attrs.blockId === 'string' ? node.attrs.blockId : ''
            if (sgId && bId) beforeByBlockId.set(bId, node)
          }
          return true
        })
        afterDoc.descendants((node) => {
          if (node.type.name === 'boxBlock') {
            const sgId = typeof node.attrs.syncGroupId === 'string' ? node.attrs.syncGroupId : ''
            const bId = typeof node.attrs.blockId === 'string' ? node.attrs.blockId : ''
            if (sgId && bId) {
              const prev = beforeByBlockId.get(bId)
              if (
                prev &&
                (!prev.content.eq(node.content) ||
                  JSON.stringify(prev.attrs.tags || []) !== JSON.stringify(node.attrs.tags || []) ||
                  JSON.stringify(prev.attrs.tagInstances || []) !==
                  JSON.stringify(node.attrs.tagInstances || []))
              ) {
                broadcastSyncedBoxUpdate({
                  syncGroupId: sgId,
                  sourceBlockId: bId,
                  bodyContentJSON: extractSyncableBodyContentJSON(node),
                  tags: Array.isArray(node.attrs.tags) ? node.attrs.tags : [],
                  tagInstances: getBoxTagBindings(node.attrs),
                  updatedAt: Number(node.attrs.updatedAt) || Date.now(),
                })
              }
            }
          }
          return true
        })
      }
    },
    onUpdate({ editor: e, transaction }) {
      if (e.view.composing) return
      const isPeerOrSyncUpdate = Boolean(
        transaction.getMeta('fromPeerSync') || transaction.getMeta('fromSyncGroup')
      )
      const isSortReorder = Boolean(transaction.getMeta('isDateSortReorder'))
      if (
        !isPeerOrSyncUpdate &&
        !isSortReorder &&
        isDocLoadedRef.current &&
        sortModeRef.current !== 'manual'
      ) {
        sortTopLevelBoxesInEditor(e, sortModeRef.current, undefined, {
          generateDividers: showDateDividersRef.current,
        })
      }
      // Single-writer persistence: peer-synced receivers skip saving to SQLite
      if (isPeerOrSyncUpdate) return
      if (blockRepo && tagRepo && documentId && isDocLoadedRef.current) {
        setSaveStatus('saving')
        if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current)
        saveTimeoutRef.current = setTimeout(() => {
          void saveBoxDocToSqlite(
            documentId,
            e,
            blockRepo,
            tagRepo,
            assetRepo,
            snapshotRepo,
            documentSync
          )
            .then(() => {
              setSaveStatus('saved')
              broadcastSyncRefsInvalidated()
            })
            .catch((err) => console.error('Failed to save editor state:', err))
        }, 300)
      }
    },
  })

  editorRef.current = editor

  // Keep React UI in sync with ProseMirror MultiSelect plugin state
  useEffect(() => {
    if (!editor) return
    const sync = () => {
      const next = getMultiSelectState(editor.state)
      setMultiSelectStateReact((prev) => {
        if (
          prev.selectedPositions.length === next.selectedPositions.length &&
          prev.excludedPositions.length === next.excludedPositions.length &&
          prev.anchorPos === next.anchorPos &&
          prev.selectedPositions.every((v, i) => v === next.selectedPositions[i]) &&
          prev.excludedPositions.every((v, i) => v === next.excludedPositions[i])
        ) {
          return prev
        }
        return next
      })
    }
    sync()
    editor.on('transaction', sync)
    return () => {
      editor.off('transaction', sync)
    }
  }, [editor])

  // Register editor instance for cross-pane drag & drop and repopulate dataTransfer
  // after @tiptap/extension-drag-handle calls event.dataTransfer.clearData().
  useEffect(() => {
    if (!editor) return
    registerEditor(editorId, {
      editor,
      documentId,
      getBlockValuesMap: () => tags.blockValuesMapRef.current,
      onPeerTagValues: tags.mergePeerTagValues,
      onPeerTagValueDeleted: tags.removePeerTagValue,
      onSyncRefsInvalidated: bumpSyncRefsVersion,
    })

    const onDocumentDragStart = (e: DragEvent) => {
      const payload = getActiveCrossEditorDrag()
      if (!payload || payload.sourceEditorId !== editorId || !e.dataTransfer) return
      e.dataTransfer.effectAllowed = 'copyMove'
      try {
        e.dataTransfer.setData(CROSS_EDITOR_DRAG_MIME, JSON.stringify(payload))
        if (!e.dataTransfer.getData('text/plain')) {
          e.dataTransfer.setData('text/plain', ' ')
        }
      } catch {
        // Ignore dataTransfer errors in headless environments
      }
      if (
        payload.multiItems &&
        (payload.multiItems.length > 1 || (payload.excludedBlockIds?.length ?? 0) > 0)
      ) {
        setMultiDragGhostImage(
          e.dataTransfer,
          payload.multiItems.length,
          payload.excludedBlockIds?.length ?? 0
        )
      }
    }

    document.addEventListener('dragstart', onDocumentDragStart)
    return () => {
      document.removeEventListener('dragstart', onDocumentDragStart)
      unregisterEditor(editorId)
    }
  }, [
    editor,
    editorId,
    documentId,
    tags.blockValuesMapRef,
    tags.mergePeerTagValues,
    tags.removePeerTagValue,
    bumpSyncRefsVersion,
  ])

  // Load synced-box reference counts across documents
  useEffect(() => {
    if (!editor || !blockRepo) return
    const ids = new Set<string>()
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'boxBlock') {
        const sgId = typeof node.attrs.syncGroupId === 'string' ? node.attrs.syncGroupId : ''
        if (sgId) ids.add(sgId)
      }
      return true
    })
    if (ids.size === 0) {
      setSyncGroupRefs((prev) => (Object.keys(prev).length === 0 ? prev : {}))
      return
    }
    let cancelled = false
    void Promise.resolve(blockRepo.listSyncGroupReferences(Array.from(ids)))
      .then((map) => {
        if (!cancelled) setSyncGroupRefs(map || {})
      })
      .catch(() => { })
    return () => {
      cancelled = true
    }
  }, [editor, blockRepo, documentId, syncRefsVersion])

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
      if (!hasDivider && hasBox) editor.commands.generateMissingDateDividers()
    }

    if (!blockRepo || !tagRepo || !documentId) {
      isDocLoadedRef.current = true
      runDateDividerReconcile()
      return
    }

    let cancelled = false
    isDocLoadedRef.current = false
    void Promise.all([
      loadBoxDocFromSqlite(documentId, blockRepo, tagRepo),
      docRepo ? Promise.resolve(docRepo.getDocument(documentId)) : Promise.resolve(null),
    ])
      .then(([doc, docMeta]) => {
        if (cancelled || !editor || editor.isDestroyed) return
        const tr = editor.state.tr
        const parsedDoc = editor.state.schema.nodeFromJSON(doc)
        tr.replaceWith(0, editor.state.doc.content.size, parsedDoc.content)
        tr.setMeta('isInitialDocLoad', true)
        tr.setMeta('addToHistory', false)
        tr.setMeta('skipAutoDateDivider', true)
        editor.view.dispatch(tr)

        const persistedSortMode: DocumentSortMode =
          docMeta?.sort_mode === 'date_asc' || docMeta?.sort_mode === 'date_desc'
            ? docMeta.sort_mode
            : 'manual'
        let persistedManualOrder: string[] | undefined
        if (docMeta?.manual_order_json) {
          try {
            const parsedOrder = JSON.parse(docMeta.manual_order_json)
            if (Array.isArray(parsedOrder)) {
              persistedManualOrder = parsedOrder.filter((x): x is string => typeof x === 'string')
            }
          } catch {
            persistedManualOrder = undefined
          }
        }
        if (docMeta) {
          setDocumentSortMode(documentId, persistedSortMode, persistedManualOrder)
        }
        if (persistedSortMode !== 'manual') {
          sortTopLevelBoxesInEditor(editor, persistedSortMode, persistedManualOrder, {
            generateDividers: showDateDividersRef.current,
          })
        } else {
          runDateDividerReconcile()
        }
        isDocLoadedRef.current = true
        bumpSyncRefsVersion()
      })
      .catch((err) => console.error('Failed to load document from SQLite:', err))

    return () => {
      cancelled = true
    }
  }, [editor, blockRepo, tagRepo, documentId])

  // Flush on unmount
  useEffect(() => {
    return () => {
      if (
        saveTimeoutRef.current &&
        blockRepo &&
        tagRepo &&
        documentId &&
        editor &&
        isDocLoadedRef.current
      ) {
        clearTimeout(saveTimeoutRef.current)
        void saveBoxDocToSqlite(
          documentId,
          editor,
          blockRepo,
          tagRepo,
          assetRepo,
          snapshotRepo,
          documentSync
        )
          .then(() => broadcastSyncRefsInvalidated())
          .catch((err) => console.error('Failed to flush editor state on unmount:', err))
      }
    }
  }, [blockRepo, tagRepo, assetRepo, snapshotRepo, documentSync, documentId, editor])

  const flushPendingSave = useCallback(async () => {
    if (
      saveTimeoutRef.current &&
      blockRepo &&
      tagRepo &&
      documentId &&
      editor &&
      isDocLoadedRef.current
    ) {
      clearTimeout(saveTimeoutRef.current)
      saveTimeoutRef.current = null
      await saveBoxDocToSqlite(
        documentId,
        editor,
        blockRepo,
        tagRepo,
        assetRepo,
        snapshotRepo,
        documentSync
      )
      setSaveStatus('saved')
      broadcastSyncRefsInvalidated()
    }
  }, [blockRepo, tagRepo, assetRepo, snapshotRepo, documentSync, documentId, editor])

  const handleTitleRestored = useCallback(
    (title: string) => {
      setLocalTitle(title)
      onTitleChange?.(title)
    },
    [onTitleChange]
  )

  const snapshotsState = useEditorSnapshots({
    editor,
    documentId,
    docRepo,
    blockRepo,
    tagRepo,
    snapshotRepo,
    flushPendingSave,
    onTitleRestored: handleTitleRestored,
    onBumpTagVersion: tags.bumpTagVersion,
  })

  const handleOpenTagPicker = useCallback((bId: string, anchor?: { x: number; y: number }) => {
    setActivePicker({ blockIds: [bId], anchor })
  }, [])

  const handleOpenBatchTagPicker = useCallback(
    (target: { blockIds: string[]; positions: number[] }, anchor: { x: number; y: number }) => {
      if (target.blockIds.length === 0 && target.positions.length === 0) return
      setActivePicker({ blockIds: target.blockIds, positions: target.positions, anchor })
    },
    []
  )

  const handleCloseActivePicker = useCallback(() => {
    setActivePicker(null)
  }, [])

  // Window-level Ctrl+S (manual snapshot save) and Ctrl+Z/Ctrl+Y (when focus is outside editor)
  const flushPendingSaveRef = useRef(flushPendingSave)
  flushPendingSaveRef.current = flushPendingSave
  const saveManualSnapshotRef = useRef(snapshotsState.handleSaveManualSnapshot)
  saveManualSnapshotRef.current = snapshotsState.handleSaveManualSnapshot
  const hasSnapshotRepoRef = useRef(Boolean(snapshotRepo))
  hasSnapshotRepoRef.current = Boolean(snapshotRepo)

  useEffect(() => {
    if (!editor || !isActivePane) return

    const onWindowKeyDown = (e: KeyboardEvent) => {
      const isMod = e.ctrlKey || e.metaKey
      if (!isMod || e.altKey) return
      const lower = e.key.toLowerCase()

      // Override Ctrl+S as manual snapshot save
      if (lower === 's' && !e.shiftKey) {
        e.preventDefault()
        void (async () => {
          await flushPendingSaveRef.current()
          if (hasSnapshotRepoRef.current) {
            await saveManualSnapshotRef.current('手动存档 (Ctrl+S)')
            showImageLinkHintRef.current('已存档')
          } else {
            showImageLinkHintRef.current('已保存')
          }
        })().catch((err) => console.error('Failed to save manual snapshot:', err))
        return
      }

      // Skip undo/redo interception if focus is inside an editable control or ProseMirror editor
      const target = e.target as HTMLElement | null
      if (target && target.closest('input, textarea, select, [contenteditable="true"]')) {
        return
      }

      if (lower === 'z' && !e.shiftKey) {
        e.preventDefault()
        if (!tryLinkedUndo(editorId)) {
          editor.commands.undo()
        }
        return
      }

      if ((lower === 'y' && !e.shiftKey) || (lower === 'z' && e.shiftKey)) {
        e.preventDefault()
        if (!tryLinkedRedo(editorId)) {
          editor.commands.redo()
        }
        return
      }

      // Allow multi-select copy/cut even when focus is outside contenteditable
      const ms = getMultiSelectState(editor.state)
      if (ms.selectedPositions.length > 0 && !e.shiftKey) {
        if (lower === 'c') {
          e.preventDefault()
          void copyMultiNodesToClipboard(
            editor,
            ms.selectedPositions,
            ms.excludedPositions,
            tags.blockValuesMapRef.current
          )
        } else if (lower === 'x') {
          e.preventDefault()
          void cutMultiNodesToClipboard(
            editor,
            ms.selectedPositions,
            ms.excludedPositions,
            tags.blockValuesMapRef.current,
            { sourceDocumentId: documentId }
          )
        }
      }
    }

    window.addEventListener('keydown', onWindowKeyDown)
    return () => {
      window.removeEventListener('keydown', onWindowKeyDown)
    }
  }, [editor, editorId, documentId, isActivePane, tags.blockValuesMapRef])

  const shouldStartLasso = useCallback((e: React.PointerEvent<HTMLDivElement>): boolean => {
    if (e.button !== 2) return false
    const target = e.target as HTMLElement | null
    if (!target) return false
    if (
      target.closest(
        'button, a, input, select, textarea, [data-drag-handle], .custom-drag-handle, .box-resize-handle, [data-multi-select-ui="true"], [role="menu"]'
      )
    ) {
      return false
    }
    return true
  }, [])

  const handleSurfacePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!editor || !shouldStartLasso(e)) return
      const baseState = getMultiSelectState(editor.state)
      const isToggle = Boolean(e.ctrlKey || e.metaKey)
      const isExclude = Boolean((e.ctrlKey || e.metaKey) && e.altKey)
      lassoSessionRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        mode: isToggle ? 'toggle' : 'replace',
        excludeMode: isExclude,
        baseState,
        active: false,
      }

      let contextMenuAttached = false
      let contextMenuCleanupTimer: ReturnType<typeof setTimeout> | null = null

      const cleanupContextMenu = () => {
        if (contextMenuCleanupTimer !== null) {
          clearTimeout(contextMenuCleanupTimer)
          contextMenuCleanupTimer = null
        }
        if (contextMenuAttached) {
          window.removeEventListener('contextmenu', onWindowContextMenu, true)
          contextMenuAttached = false
        }
      }

      const onWindowContextMenu = (ctxEvent: MouseEvent) => {
        ctxEvent.preventDefault()
        ctxEvent.stopPropagation()
        cleanupContextMenu()
      }

      const onWindowMove = (moveEvent: PointerEvent) => {
        const session = lassoSessionRef.current
        const surfaceEl = surfaceRef.current
        if (!session || !surfaceEl) return
        const dx = moveEvent.clientX - session.startX
        const dy = moveEvent.clientY - session.startY
        if (!session.active) {
          if (Math.hypot(dx, dy) < 5) return
          session.active = true
          if (!contextMenuAttached) {
            window.addEventListener('contextmenu', onWindowContextMenu, true)
            contextMenuAttached = true
          }
        }
        moveEvent.preventDefault()

        const sRect = surfaceEl.getBoundingClientRect()
        const left = Math.min(session.startX, moveEvent.clientX)
        const right = Math.max(session.startX, moveEvent.clientX)
        const top = Math.min(session.startY, moveEvent.clientY)
        const bottom = Math.max(session.startY, moveEvent.clientY)

        setLassoBox({
          left: left - sRect.left,
          top: top - sRect.top,
          width: right - left,
          height: bottom - top,
        })

        const nextState = computeLassoSelection(
          editor.view,
          { left, top, right, bottom },
          { x: session.startX, y: session.startY },
          session.mode,
          session.baseState,
          session.excludeMode
        )
        setMultiSelectState(editor, nextState)
      }

      const onWindowUp = (upEvent: PointerEvent) => {
        if (upEvent.type === 'pointerup' && upEvent.button !== 2) return
        window.removeEventListener('pointermove', onWindowMove)
        window.removeEventListener('pointerup', onWindowUp)
        window.removeEventListener('pointercancel', onWindowUp)
        const session = lassoSessionRef.current
        lassoSessionRef.current = null
        setLassoBox(null)
        if (session?.active) {
          contextMenuCleanupTimer = setTimeout(cleanupContextMenu, 50)
          const finalState = getMultiSelectState(editor.state)
          if (finalState.selectedPositions.length > 0) {
            surfaceRef.current?.focus({ preventScroll: true })
          }
        } else {
          cleanupContextMenu()
        }
      }

      window.addEventListener('pointermove', onWindowMove)
      window.addEventListener('pointerup', onWindowUp)
      window.addEventListener('pointercancel', onWindowUp)
    },
    [editor, shouldStartLasso]
  )

  const handleSurfaceKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (!editor) return
      const target = e.target as HTMLElement | null
      if (target && target.closest('input, textarea, select')) return
      const ms = getMultiSelectState(editor.state)
      if (ms.selectedPositions.length === 0) return

      if (e.key === 'Escape') {
        e.preventDefault()
        clearMultiSelect(editor)
        return
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        batchRemoveSelectedNodes(editor, ms.selectedPositions, ms.excludedPositions)
        return
      }
      const isMod = e.ctrlKey || e.metaKey
      if (isMod && !e.shiftKey && !e.altKey) {
        const lower = e.key.toLowerCase()
        if (lower === 'c') {
          e.preventDefault()
          void copyMultiNodesToClipboard(
            editor,
            ms.selectedPositions,
            ms.excludedPositions,
            tags.blockValuesMapRef.current
          )
        } else if (lower === 'x') {
          e.preventDefault()
          void cutMultiNodesToClipboard(
            editor,
            ms.selectedPositions,
            ms.excludedPositions,
            tags.blockValuesMapRef.current,
            { sourceDocumentId: documentId }
          )
        }
      }
    },
    [editor, documentId, tags.blockValuesMapRef]
  )

  const handleEditBoxTimestamp = useCallback((pos: number) => {
    setEditingBoxTimestampPos(pos)
  }, [])

  const handleChangeSortMode = useCallback(
    (nextMode: DocumentSortMode) => {
      if (!editor || editor.isDestroyed) return
      const currentMode = displayOptions.sortMode ?? 'manual'
      let nextManualOrder = displayOptions.manualOrder
      if (currentMode === 'manual' && nextMode !== 'manual') {
        nextManualOrder = snapshotTopLevelBoxOrder(editor.state.doc)
      }
      setDocumentSortMode(documentId, nextMode, nextManualOrder)
      if (docRepo) {
        void Promise.resolve(
          docRepo.updateDocumentSortMode(
            documentId,
            nextMode,
            nextManualOrder ? JSON.stringify(nextManualOrder) : null
          )
        ).catch((err) => console.error('Failed to save sort mode:', err))
      }
      sortTopLevelBoxesInEditor(editor, nextMode, nextManualOrder, {
        generateDividers: showDateDividersRef.current,
      })
    },
    [editor, displayOptions.sortMode, displayOptions.manualOrder, documentId, docRepo, setDocumentSortMode]
  )

  const handleConfirmCrossDocBoxDrop = useCallback(
    (mode: 'move' | 'sync' | 'copy') => {
      if (!pendingBoxDrop || !editor || editor.isDestroyed) {
        setPendingBoxDrop(null)
        return
      }
      const { payload, boxPlacement, dropPos } = pendingBoxDrop
      const sourceEntry = getRegisteredEditor(payload.sourceEditorId)
      const result = transferCrossEditorDrop({
        sourceEditor: sourceEntry?.editor ?? null,
        targetEditor: editor,
        targetEditorId: editorId,
        payload,
        isCopy: mode === 'copy',
        mode,
        boxPlacement,
        dropPos,
      })
      if (result.blockedByCycle) {
        showImageLinkHint('无法将同步盒嵌套到自身内部')
      } else if (result.inserted) {
        if (result.newTagValues.length > 0) {
          tags.persistAndMergeBlockTagValuesRef.current(result.newTagValues)
        }
        if (mode === 'sync') {
          const count =
            payload.multiItems && payload.multiItems.length > 0 ? payload.multiItems.length : 1
          showImageLinkHint(count > 1 ? `已同步 ${count} 个盒子到当前文档` : '已同步到当前文档')
          broadcastSyncRefsInvalidated()
        }
      }
      setPendingBoxDrop(null)
    },
    [pendingBoxDrop, editor, editorId, showImageLinkHint, tags.persistAndMergeBlockTagValuesRef]
  )

  useEffect(() => {
    setPendingBoxDrop(null)
  }, [documentId])

  useEffect(() => {
    if (!pendingBoxDrop) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        setPendingBoxDrop(null)
      }
    }
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null
      if (pendingBoxDropMenuRef.current && target && pendingBoxDropMenuRef.current.contains(target)) {
        return
      }
      setPendingBoxDrop(null)
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('pointerdown', onPointerDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('pointerdown', onPointerDown, true)
    }
  }, [pendingBoxDrop])

  const handleOpenAssetById = useCallback((assetId: string) => {
    const repo = assetRepoRef.current
    const cb = onOpenAssetInDatabaseRef.current
    if (!repo || !cb || !assetId) return
    void Promise.resolve(repo.getAsset(assetId))
      .then((asset) => {
        if (asset) cb(asset)
      })
      .catch(() => { })
  }, [])

  const boxEditorContextValue = useMemo(
    () => ({
      editorId,
      documentId,
      showTags,
      showInheritedTags,
      showTimestamps,
      showUid,
      showBoxBorders,
      tagDefinitions: tags.tagDefinitions,
      tagProperties: tags.tagPropsMap,
      blockValuesStore: tags.blockValuesStore,
      docInheritedTags: tags.docInheritedTags,
      presets: tags.presets,
      allTags: tags.allTags,
      onNavigateToTag: onTagClick,
      onOpenTagPicker: handleOpenTagPicker,
      onOpenBatchTagPicker: handleOpenBatchTagPicker,
      onRemoveTag: tags.handleRemoveTag,
      onUpdatePropertyValue: tags.handleUpdatePropertyValue,
      onOverrideInheritedTag: tags.handleOverrideInheritedTag,
      onEditBoxTimestamp: handleEditBoxTimestamp,
      onOpenAssetById: handleOpenAssetById,
      isDateSorted: sortMode !== 'manual',
      syncGroupRefs,
      onNavigateToDocument,
      onNotifyHint: showImageLinkHint,
      onSyncBoxChanged: bumpSyncRefsVersion,
    }),
    [
      editorId,
      documentId,
      showTags,
      showInheritedTags,
      showTimestamps,
      showUid,
      showBoxBorders,
      tags.tagDefinitions,
      tags.tagPropsMap,
      tags.blockValuesStore,
      tags.docInheritedTags,
      tags.presets,
      tags.allTags,
      tags.handleRemoveTag,
      tags.handleUpdatePropertyValue,
      tags.handleOverrideInheritedTag,
      onTagClick,
      handleOpenTagPicker,
      handleOpenBatchTagPicker,
      handleEditBoxTimestamp,
      handleOpenAssetById,
      sortMode,
      syncGroupRefs,
      onNavigateToDocument,
      showImageLinkHint,
      bumpSyncRefsVersion,
    ]
  )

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
    const initialIndex = domIdx >= 0 && domIdx < images.length ? domIdx : fallbackIdx >= 0 ? fallbackIdx : 0
    setLightboxState({ images, initialIndex })
  }

  return (
    <BoxEditorProvider value={boxEditorContextValue}>
      <div className="space-y-3 animate-in fade-in duration-150">
        <EditorHeaderBar
          editor={editor}
          documentId={documentId}
          documentTitle={documentTitle}
          localTitle={localTitle}
          setLocalTitle={setLocalTitle}
          isComposingTitleRef={isComposingTitleRef}
          onTitleChange={onTitleChange}
          displayOptions={displayOptions}
          onToggleDisplayOption={(key) => toggleDocumentDisplayOption(documentId, key)}
          onOpenInsertDateDialog={() => setInsertDateDialogOpen(true)}
          hasSnapshots={Boolean(snapshotRepo)}
          historyDrawerOpen={snapshotsState.historyDrawerOpen}
          onToggleHistoryDrawer={() => snapshotsState.setHistoryDrawerOpen((v) => !v)}
          imageLinkHint={imageLinkHint}
          saveStatus={saveStatus}
          tagRepo={tagRepo}
          allTags={tags.allTags}
          presets={tags.presets}
          tagPropsMap={tags.tagPropsMap}
          folderInheritedTags={tags.folderInheritedTags}
          onTagsChanged={tags.bumpTagVersion}
          onTagClick={onTagClick}
          multiSelectState={multiSelectState}
          sortMode={sortMode}
          onChangeSortMode={handleChangeSortMode}
        />

        {/* Box Editor Surface */}
        <div
          ref={surfaceRef}
          tabIndex={-1}
          data-date-sorted={sortMode !== 'manual' ? 'true' : 'false'}
          onPointerDown={handleSurfacePointerDown}
          onKeyDown={handleSurfaceKeyDown}
          onDoubleClick={handleEditorDoubleClick}
          className={`relative bg-card border border-border rounded-xl pt-6 pb-[45vh] px-3 min-h-[480px] shadow-sm focus:outline-none ${lassoBox ? 'select-none' : ''
            }`}
        >
          <InnerBlockDragHandle
            editor={editor}
            editorId={editorId}
            documentId={documentId}
            blockValuesMapRef={tags.blockValuesMapRef}
          />

          <EditorContent
            editor={editor}
            data-show-date-dividers={showDateDividers ? 'true' : 'false'}
            data-show-box-borders={showBoxBorders ? 'true' : 'false'}
            className="box-mvp-editor focus:outline-none min-h-[420px] text-foreground text-sm leading-relaxed [&_.tiptap]:outline-none [&_.tiptap]:min-h-[400px]"
          />

          {lassoBox && (
            <div
              className="lasso-marquee-rect"
              style={{
                left: lassoBox.left,
                top: lassoBox.top,
                width: lassoBox.width,
                height: lassoBox.height,
              }}
            />
          )}
        </div>

        <EditorOverlays
          editor={editor}
          assetRepo={assetRepo}
          lightboxState={lightboxState}
          onCloseLightbox={() => setLightboxState(null)}
          onOpenAssetInDatabase={onOpenAssetInDatabase}
          showOutlineDates={showOutlineDates}
          showOutlineHeadings={showOutlineHeadings}
          onToggleOutlineDates={() => toggleDocumentDisplayOption(documentId, 'showOutlineDates')}
          onToggleOutlineHeadings={() =>
            toggleDocumentDisplayOption(documentId, 'showOutlineHeadings')
          }
          editingBoxTimestampPos={editingBoxTimestampPos}
          onClearEditingBoxTimestamp={() => setEditingBoxTimestampPos(null)}
          insertDateDialogOpen={insertDateDialogOpen}
          onInsertDateDialogOpenChange={setInsertDateDialogOpen}
          activePicker={activePicker}
          onCloseActivePicker={handleCloseActivePicker}
          allTags={tags.allTags}
          presets={tags.presets}
          onSelectTag={tags.applyTagToBlocks}
          onSelectPreset={tags.applyPresetToBlocks}
          onCreateTag={tags.handleCreateTagForBlocks}
          hasSnapshots={Boolean(snapshotRepo)}
          historyDrawerOpen={snapshotsState.historyDrawerOpen}
          onCloseHistoryDrawer={() => snapshotsState.setHistoryDrawerOpen(false)}
          snapshots={snapshotsState.snapshots}
          historyLoading={snapshotsState.historyLoading}
          onSaveManualSnapshot={snapshotsState.handleSaveManualSnapshot}
          onOpenSnapshotModal={snapshotsState.openSnapshotModal}
          onDeleteManualSnapshot={snapshotsState.handleDeleteManualSnapshot}
          diffModalOpen={snapshotsState.diffModalOpen}
          onDiffModalOpenChange={snapshotsState.setDiffModalOpen}
          selectedSnapshot={snapshotsState.selectedSnapshot}
          previousSnapshot={snapshotsState.previousSnapshot}
          liveSnapshotPayload={snapshotsState.liveSnapshotPayload}
          tagNamesMap={tags.tagNamesMap}
          onInsertBlockFromSnapshot={snapshotsState.handleInsertBlockFromSnapshot}
          onRestoreDocumentFromSnapshot={snapshotsState.handleRestoreDocumentFromSnapshot}
          initialConfirmRestore={snapshotsState.initialConfirmRestore}
        />

        {pendingBoxDrop && (
          <div
            ref={pendingBoxDropMenuRef}
            data-testid="cross-doc-box-drop-menu"
            role="menu"
            className="fixed z-[95] min-w-[168px] rounded-lg border border-border bg-popover p-1 shadow-lg text-popover-foreground animate-in fade-in zoom-in-95 duration-100"
            style={{
              left: Math.max(
                8,
                Math.min(
                  pendingBoxDrop.anchor.x,
                  (typeof window !== 'undefined' ? window.innerWidth : 1024) - 188
                )
              ),
              top: Math.max(
                8,
                Math.min(
                  pendingBoxDrop.anchor.y,
                  (typeof window !== 'undefined' ? window.innerHeight : 768) - 136
                )
              ),
            }}
          >
            <div className="px-2 py-1 text-[11px] font-medium text-muted-foreground border-b border-border/60 mb-1">
              {pendingBoxDrop.payload.multiItems && pendingBoxDrop.payload.multiItems.length > 1
                ? `放入 ${pendingBoxDrop.payload.multiItems.length} 个盒子`
                : '放入此文档'}
            </div>
            <button
              type="button"
              role="menuitem"
              data-testid="drop-action-move"
              onClick={() => handleConfirmCrossDocBoxDrop('move')}
              className="w-full flex items-center gap-2 px-2 py-1.5 text-xs rounded hover:bg-accent text-left transition-colors"
            >
              <ArrowRight className="w-3.5 h-3.5 text-muted-foreground" />
              <span>移动到此文档</span>
            </button>
            <button
              type="button"
              role="menuitem"
              data-testid="drop-action-sync"
              onClick={() => handleConfirmCrossDocBoxDrop('sync')}
              className="w-full flex items-center gap-2 px-2 py-1.5 text-xs rounded hover:bg-accent text-left transition-colors"
            >
              <Link2 className="w-3.5 h-3.5 text-cyan-500" />
              <span>同步到此文档</span>
            </button>
            <button
              type="button"
              role="menuitem"
              data-testid="drop-action-copy"
              onClick={() => handleConfirmCrossDocBoxDrop('copy')}
              className="w-full flex items-center gap-2 px-2 py-1.5 text-xs rounded hover:bg-accent text-left transition-colors"
            >
              <Copy className="w-3.5 h-3.5 text-muted-foreground" />
              <span>复制到此文档</span>
            </button>
          </div>
        )}
      </div>
    </BoxEditorProvider>
  )
}

const InnerBlockDragHandle: React.FC<{
  editor: Editor
  editorId: string
  documentId: string
  blockValuesMapRef: React.MutableRefObject<Record<string, BlockTagValue[]>>
}> = ({ editor, editorId, documentId, blockValuesMapRef }) => {
  const [hoveredPos, setHoveredPos] = useState<number | null>(null)
  const hoveredPosRef = useRef<number | null>(null)

  return (
    <DragHandle
      editor={editor}
      className="box-inner-drag-handle"
      computePositionConfig={INNER_DRAG_HANDLE_POSITION}
      nested={INNER_BLOCK_NESTED_CONFIG}
      onElementDragStart={() => {
        const targetPos = hoveredPosRef.current
        if (targetPos == null || targetPos < 0 || targetPos >= editor.state.doc.content.size) {
          return
        }
        const targetNode = editor.state.doc.nodeAt(targetPos)
        if (!targetNode || targetNode.type.name === 'dateDivider') return
        const ms = getMultiSelectState(editor.state)
        const isMultiDrag =
          isPosCoveredByMultiSelect(editor.state.doc, ms, targetPos) &&
          (ms.selectedPositions.length > 1 || ms.excludedPositions.length > 0)
        const payload = isMultiDrag
          ? buildMultiCrossEditorDragPayload({
            sourceEditorId: editorId,
            sourceDocumentId: documentId,
            editor,
            selectedPositions: ms.selectedPositions,
            excludedPositions: ms.excludedPositions,
            blockValuesMap: blockValuesMapRef.current,
          })
          : buildCrossEditorDragPayload({
            sourceEditorId: editorId,
            sourceDocumentId: documentId,
            sourcePos: targetPos,
            node: targetNode,
            sourceListType: getParentListTypeName(editor.state.doc, targetPos) ?? undefined,
            blockValuesMap: blockValuesMapRef.current,
          })
        if (payload) {
          setActiveCrossEditorDrag(payload)
        }
      }}
      onElementDragEnd={() => {
        clearActiveCrossEditorDrag()
      }}
      onNodeChange={({ node, pos }) => {
        if (pos >= 0 && node?.type.name !== 'boxBlock' && node?.type.name !== 'dateDivider') {
          hoveredPosRef.current = pos
          setHoveredPos(pos)
        }
      }}
    >
      <BlockActionMenu
        editor={editor}
        pos={hoveredPos}
        documentId={documentId}
        blockValuesMapRef={blockValuesMapRef}
      />
    </DragHandle>
  )
}
