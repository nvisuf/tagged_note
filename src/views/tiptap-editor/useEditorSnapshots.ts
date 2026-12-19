import { useCallback, useEffect, useState } from 'react'
import type { Editor } from '@tiptap/core'
import type { BlockRepository } from '../../db/repositories/block-repo'
import type { DocumentRepository } from '../../db/repositories/document-repo'
import type { SnapshotRepository } from '../../db/repositories/snapshot-repo'
import type { TagRepository } from '../../db/repositories/tag-repo'
import type { MaybeAsyncRepo } from '../../db/rpc-client'
import { loadBoxDocFromSqlite } from '../../editor/box-sqlite-sync'
import type {
  DocumentSnapshotMeta,
  DocumentSnapshotPayload,
  DocumentSnapshotRecord,
} from '../../types/domain'

interface UseEditorSnapshotsParams {
  editor: Editor | null
  documentId: string
  docRepo?: MaybeAsyncRepo<DocumentRepository>
  blockRepo?: MaybeAsyncRepo<BlockRepository>
  tagRepo?: MaybeAsyncRepo<TagRepository>
  snapshotRepo?: MaybeAsyncRepo<SnapshotRepository>
  flushPendingSave: () => Promise<void>
  onTitleRestored: (title: string) => void
  onBumpTagVersion: () => void
}

export function useEditorSnapshots({
  editor,
  documentId,
  docRepo,
  blockRepo,
  tagRepo,
  snapshotRepo,
  flushPendingSave,
  onTitleRestored,
  onBumpTagVersion,
}: UseEditorSnapshotsParams) {
  const [historyDrawerOpen, setHistoryDrawerOpen] = useState(false)
  const [historyLoading, setHistoryLoading] = useState(false)
  const [snapshots, setSnapshots] = useState<DocumentSnapshotMeta[]>([])
  const [diffModalOpen, setDiffModalOpen] = useState(false)
  const [selectedSnapshot, setSelectedSnapshot] = useState<DocumentSnapshotRecord | null>(null)
  const [previousSnapshot, setPreviousSnapshot] = useState<DocumentSnapshotRecord | null>(null)
  const [liveSnapshotPayload, setLiveSnapshotPayload] = useState<DocumentSnapshotPayload | null>(
    null
  )
  const [initialConfirmRestore, setInitialConfirmRestore] = useState(false)

  const reloadSnapshots = useCallback(async () => {
    if (!snapshotRepo || !documentId) return
    setHistoryLoading(true)
    try {
      const list = await snapshotRepo.listSnapshots(documentId)
      setSnapshots(list)
    } catch (err) {
      console.error('Failed to load document snapshots:', err)
    } finally {
      setHistoryLoading(false)
    }
  }, [snapshotRepo, documentId])

  useEffect(() => {
    if (historyDrawerOpen) {
      void reloadSnapshots()
    }
  }, [historyDrawerOpen, reloadSnapshots])

  const reloadEditorFromSqlite = useCallback(async () => {
    if (!editor || editor.isDestroyed || !blockRepo || !tagRepo || !documentId) return
    const doc = await loadBoxDocFromSqlite(documentId, blockRepo, tagRepo)
    if (!editor.isDestroyed) {
      editor.commands.setContent(doc, { emitUpdate: false })
      editor.commands.reconcileDateDividers()
    }
    onBumpTagVersion()
    if (docRepo) {
      const updated = await docRepo.getDocument(documentId)
      if (updated) onTitleRestored(updated.title)
    }
  }, [editor, blockRepo, tagRepo, docRepo, documentId, onBumpTagVersion, onTitleRestored])

  const handleSaveManualSnapshot = useCallback(
    async (label?: string) => {
      if (!snapshotRepo || !documentId) return
      await flushPendingSave()
      await snapshotRepo.captureSnapshot(documentId, { trigger: 'manual', label })
      await reloadSnapshots()
    },
    [snapshotRepo, documentId, flushPendingSave, reloadSnapshots]
  )

  const openSnapshotModal = useCallback(
    async (snapshotId: string, confirmRestore: boolean) => {
      if (!snapshotRepo || !documentId) return
      await flushPendingSave()
      const record = await snapshotRepo.getSnapshot(snapshotId)
      if (!record) return

      const idx = snapshots.findIndex((s) => s.id === snapshotId)
      const prevMeta = idx >= 0 && idx + 1 < snapshots.length ? snapshots[idx + 1] : null
      const [prevRec, live] = await Promise.all([
        prevMeta ? snapshotRepo.getSnapshot(prevMeta.id) : Promise.resolve(null),
        snapshotRepo.buildLiveSnapshotPayload(documentId),
      ])

      setSelectedSnapshot(record)
      setPreviousSnapshot(prevRec)
      setLiveSnapshotPayload(live)
      setInitialConfirmRestore(confirmRestore)
      setDiffModalOpen(true)
    },
    [snapshotRepo, documentId, snapshots, flushPendingSave]
  )

  const handleRestoreDocumentFromSnapshot = useCallback(
    async (snapshotId: string) => {
      if (!snapshotRepo) return
      await flushPendingSave()
      await snapshotRepo.restoreDocumentFromSnapshot(snapshotId)
      await reloadEditorFromSqlite()
      await reloadSnapshots()
    },
    [snapshotRepo, flushPendingSave, reloadEditorFromSqlite, reloadSnapshots]
  )

  const handleInsertBlockFromSnapshot = useCallback(
    async (snapshotId: string, blockId: string) => {
      if (!snapshotRepo || !documentId) return
      await flushPendingSave()
      await snapshotRepo.insertSingleBlockFromSnapshot(snapshotId, blockId, documentId)
      await reloadEditorFromSqlite()
      const live = await snapshotRepo.buildLiveSnapshotPayload(documentId)
      setLiveSnapshotPayload(live)
    },
    [snapshotRepo, documentId, flushPendingSave, reloadEditorFromSqlite]
  )

  const handleDeleteManualSnapshot = useCallback(
    async (snapshotId: string) => {
      if (!snapshotRepo) return
      await snapshotRepo.deleteSnapshot(snapshotId)
      await reloadSnapshots()
    },
    [snapshotRepo, reloadSnapshots]
  )

  return {
    historyDrawerOpen,
    setHistoryDrawerOpen,
    historyLoading,
    snapshots,
    diffModalOpen,
    setDiffModalOpen,
    selectedSnapshot,
    previousSnapshot,
    liveSnapshotPayload,
    initialConfirmRestore,
    handleSaveManualSnapshot,
    openSnapshotModal,
    handleRestoreDocumentFromSnapshot,
    handleInsertBlockFromSnapshot,
    handleDeleteManualSnapshot,
  }
}
