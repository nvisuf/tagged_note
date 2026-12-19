import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import DragHandle from '@tiptap/extension-drag-handle-react'
import { EditorContent, useEditor } from '@tiptap/react'
import type { AssetRepository } from '../../db/repositories/asset-repo'
import type { BlockRepository } from '../../db/repositories/block-repo'
import type { DocumentRepository } from '../../db/repositories/document-repo'
import type { FolderRepository } from '../../db/repositories/folder-repo'
import type { SnapshotRepository } from '../../db/repositories/snapshot-repo'
import type { TagRepository } from '../../db/repositories/tag-repo'
import type { MaybeAsyncRepo } from '../../db/rpc-client'
import { loadBoxDocFromSqlite, saveBoxDocToSqlite } from '../../editor/box-sqlite-sync'
import { BlockActionMenu } from '../../editor/components/BlockActionMenu'
import { BoxEditorProvider } from '../../editor/components/BoxEditorContext'
import { collectDocumentImages, type LightboxImageItem } from '../../editor/components/ImageLightbox'
import {
  buildCrossEditorDragPayload,
  clearActiveCrossEditorDrag,
  CROSS_EDITOR_DRAG_MIME,
  getActiveCrossEditorDrag,
  registerEditor,
  setActiveCrossEditorDrag,
  unregisterEditor,
} from '../../editor/editor-registry'
import type { TagSchemaCacheReader } from '../../services/tag-schema-cache'
import { DEFAULT_DOCUMENT_DISPLAY_OPTIONS, useAppStore } from '../../store/useAppStore'
import type { Asset } from '../../types/domain'
import {
  createEditorExtensions,
  createEditorProps,
  INNER_BLOCK_NESTED_CONFIG,
  INNER_DRAG_HANDLE_POSITION,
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
  tagSchemaCache?: TagSchemaCacheReader
  externalTagVersion?: number
  onNavigateToDocument?: (docId: string) => void
  onTagClick?: (tagId: string) => void
  onOpenAssetInDatabase?: (asset: Asset) => void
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
  tagSchemaCache,
  externalTagVersion = 0,
  onNavigateToDocument: _onNavigateToDocument,
  onTagClick,
  onOpenAssetInDatabase,
}) => {
  const editorRef = useRef<Editor | null>(null)
  const [localTitle, setLocalTitle] = useState(documentTitle)
  const isComposingTitleRef = useRef(false)
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'idle'>('idle')
  const [imageLinkHint, setImageLinkHint] = useState<string | null>(null)
  const imageLinkHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [activePicker, setActivePicker] = useState<{
    blockId: string
    anchor?: { x: number; y: number }
  } | null>(null)
  const [hoveredPos, setHoveredPos] = useState<number | null>(null)
  const hoveredPosRef = useRef<number | null>(null)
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
  const { showTags, showInheritedTags, showTimestamps, showUid } = displayOptions
  const showDateDividers = displayOptions.showDateDividers ?? false
  const showOutlineDates = displayOptions.showOutlineDates ?? true
  const showOutlineHeadings = displayOptions.showOutlineHeadings ?? true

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
    }),
    content: initialContent,
    onUpdate({ editor: e }) {
      if (e.view.composing) return
      if (blockRepo && tagRepo && documentId && isDocLoadedRef.current) {
        setSaveStatus('saving')
        if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current)
        saveTimeoutRef.current = setTimeout(() => {
          void saveBoxDocToSqlite(documentId, e, blockRepo, tagRepo, assetRepo, snapshotRepo)
            .then(() => setSaveStatus('saved'))
            .catch((err) => console.error('Failed to save editor state:', err))
        }, 300)
      }
    },
  })

  editorRef.current = editor

  // Register editor instance for cross-pane drag & drop and repopulate dataTransfer
  // after @tiptap/extension-drag-handle calls event.dataTransfer.clearData().
  useEffect(() => {
    if (!editor) return
    registerEditor(editorId, {
      editor,
      documentId,
      getBlockValuesMap: () => tags.blockValuesMapRef.current,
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
    }

    document.addEventListener('dragstart', onDocumentDragStart)
    return () => {
      document.removeEventListener('dragstart', onDocumentDragStart)
      unregisterEditor(editorId)
    }
  }, [editor, editorId, documentId, tags.blockValuesMapRef])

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
      if (
        saveTimeoutRef.current &&
        blockRepo &&
        tagRepo &&
        documentId &&
        editor &&
        isDocLoadedRef.current
      ) {
        clearTimeout(saveTimeoutRef.current)
        void saveBoxDocToSqlite(documentId, editor, blockRepo, tagRepo, assetRepo, snapshotRepo).catch(
          (err) => console.error('Failed to flush editor state on unmount:', err)
        )
      }
    }
  }, [blockRepo, tagRepo, assetRepo, snapshotRepo, documentId, editor])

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
      await saveBoxDocToSqlite(documentId, editor, blockRepo, tagRepo, assetRepo, snapshotRepo)
      setSaveStatus('saved')
    }
  }, [blockRepo, tagRepo, assetRepo, snapshotRepo, documentId, editor])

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
    setActivePicker({ blockId: bId, anchor })
  }, [])

  const handleEditBoxTimestamp = useCallback((pos: number) => {
    setEditingBoxTimestampPos(pos)
  }, [])

  const handleOpenAssetById = useCallback((assetId: string) => {
    const repo = assetRepoRef.current
    const cb = onOpenAssetInDatabaseRef.current
    if (!repo || !cb || !assetId) return
    void Promise.resolve(repo.getAsset(assetId))
      .then((asset) => {
        if (asset) cb(asset)
      })
      .catch(() => {})
  }, [])

  const boxEditorContextValue = useMemo(
    () => ({
      editorId,
      documentId,
      showTags,
      showInheritedTags,
      showTimestamps,
      showUid,
      tagDefinitions: tags.tagDefinitions,
      tagProperties: tags.tagPropsMap,
      blockValuesMap: tags.blockValuesMap,
      docInheritedTags: tags.docInheritedTags,
      presets: tags.presets,
      allTags: tags.allTags,
      onNavigateToTag: onTagClick,
      onOpenTagPicker: handleOpenTagPicker,
      onRemoveTag: tags.handleRemoveTag,
      onUpdatePropertyValue: tags.handleUpdatePropertyValue,
      onOverrideInheritedTag: tags.handleOverrideInheritedTag,
      onEditBoxTimestamp: handleEditBoxTimestamp,
      onOpenAssetById: handleOpenAssetById,
    }),
    [
      editorId,
      documentId,
      showTags,
      showInheritedTags,
      showTimestamps,
      showUid,
      tags.tagDefinitions,
      tags.tagPropsMap,
      tags.blockValuesMap,
      tags.docInheritedTags,
      tags.presets,
      tags.allTags,
      tags.handleRemoveTag,
      tags.handleUpdatePropertyValue,
      tags.handleOverrideInheritedTag,
      onTagClick,
      handleOpenTagPicker,
      handleEditBoxTimestamp,
      handleOpenAssetById,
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
        />

        {/* Box Editor Surface */}
        <div
          onDoubleClick={handleEditorDoubleClick}
          className="relative bg-card border border-border rounded-xl pt-6 pb-[45vh] px-3 min-h-[480px] shadow-sm"
        >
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
              setActiveCrossEditorDrag(
                buildCrossEditorDragPayload({
                  sourceEditorId: editorId,
                  sourceDocumentId: documentId,
                  sourcePos: targetPos,
                  node: targetNode,
                  blockValuesMap: tags.blockValuesMapRef.current,
                })
              )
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
            <BlockActionMenu editor={editor} pos={hoveredPos} />
          </DragHandle>

          <EditorContent
            editor={editor}
            data-show-date-dividers={showDateDividers ? 'true' : 'false'}
            className="box-mvp-editor focus:outline-none min-h-[420px] text-foreground text-sm leading-relaxed [&_.tiptap]:outline-none [&_.tiptap]:min-h-[400px]"
          />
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
          onCloseActivePicker={() => setActivePicker(null)}
          allTags={tags.allTags}
          presets={tags.presets}
          onSelectTag={tags.applyTagToBlock}
          onSelectPreset={tags.applyPresetToBlock}
          onCreateTag={tags.handleCreateTag}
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
      </div>
    </BoxEditorProvider>
  )
}
