import React, { useEffect, useRef, useState } from 'react'
import {
  ArrowRightLeft,
  ClipboardPaste,
  Copy,
  ExternalLink,
  FolderOpen,
  Pencil,
  Tag as TagIcon,
  Trash2,
} from 'lucide-react'
import { useContextMenu, type ContextMenuItem } from '@/components/ui'
import type { AppRepositories } from '../../db/database-service'
import { broadcastSyncRefsInvalidated } from '../../editor/editor-registry'
import { UNDO_HISTORY_LIMIT, UndoManager } from '../../services/undo-manager'
import type { CopiedTagEntry, DatabaseEntityScope } from '../../store/useAppStore'
import type { Asset, Document, EntityTagInstance, Folder } from '../../types/domain'

interface UseDatabaseActionsParams {
  repos: AppRepositories | null
  assets: Asset[]
  setAssets: React.Dispatch<React.SetStateAction<Asset[]>>
  displayAssets: Asset[]
  filteredDocuments: Document[]
  selectedDocFolderId: string | null
  databaseEntityScope: DatabaseEntityScope
  selectedAssetIds: string[]
  setSelectedAssetIds: React.Dispatch<React.SetStateAction<string[]>>
  selectedIdSet: Set<string>
  setLastSelectedAssetId: React.Dispatch<React.SetStateAction<string | null>>
  selectedDocumentIds: string[]
  setSelectedDocumentIds: React.Dispatch<React.SetStateAction<string[]>>
  selectedDocIdSet: Set<string>
  selectedFolderIds: string[]
  setSelectedFolderIds: React.Dispatch<React.SetStateAction<string[]>>
  selectedFolderIdSet: Set<string>
  setLastSelectedFolderId: React.Dispatch<React.SetStateAction<string | null>>
  selectedAssets: Asset[]
  selectedDocuments: Document[]
  selectedFolders: Folder[]
  copiedAssetTags: CopiedTagEntry[]
  setCopiedAssetTags: (entries: CopiedTagEntry[]) => void
  setDatabaseInspectorOpen: (open: boolean) => void
  selectDatabaseFolder: (folderId: string | null, rootId?: string | null) => void
  setSelectedDocFolderId: React.Dispatch<React.SetStateAction<string | null>>
  refreshRoots: () => Promise<void>
  refreshData: () => Promise<void>
  onFoldersChanged?: () => void | Promise<void>
  onDocumentsChanged?: () => void | Promise<void>
  onNavigateToDocument?: (documentId: string) => void
  lightboxAsset: Asset | null
  disableShortcuts?: boolean
}

export function useDatabaseActions(params: UseDatabaseActionsParams) {
  const {
    repos,
    assets,
    setAssets,
    displayAssets,
    filteredDocuments,
    selectedDocFolderId,
    databaseEntityScope,
    selectedAssetIds,
    setSelectedAssetIds,
    selectedIdSet,
    setLastSelectedAssetId,
    selectedDocumentIds,
    setSelectedDocumentIds,
    selectedDocIdSet,
    setSelectedFolderIds,
    selectedFolderIdSet,
    setLastSelectedFolderId,
    selectedAssets,
    selectedDocuments,
    selectedFolders,
    copiedAssetTags,
    setCopiedAssetTags,
    setDatabaseInspectorOpen,
    selectDatabaseFolder,
    setSelectedDocFolderId,
    refreshRoots,
    refreshData,
    onFoldersChanged,
    onDocumentsChanged,
    onNavigateToDocument,
    lightboxAsset,
    disableShortcuts = false,
  } = params

  const { openContextMenu } = useContextMenu()

  const [movingAssets, setMovingAssets] = useState<Asset[]>([])
  const [moveTargetFolderId, setMoveTargetFolderId] = useState<string>('')
  const [movingDocuments, setMovingDocuments] = useState<Document[]>([])
  const [moveDocTargetFolderId, setMoveDocTargetFolderId] = useState<string>('')

  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [isBusy, setIsBusy] = useState(false)

  const undoManagerRef = useRef<UndoManager | null>(null)
  if (!undoManagerRef.current) {
    undoManagerRef.current = new UndoManager(UNDO_HISTORY_LIMIT)
  }
  const [, setUndoTick] = useState(0)
  useEffect(() => undoManagerRef.current!.subscribe(() => setUndoTick((t) => t + 1)), [])

  const runAction = async (fn: () => Promise<void>) => {
    setErrorMessage(null)
    setIsBusy(true)
    try {
      await fn()
      await refreshRoots()
      await refreshData()
      await onFoldersChanged?.()
    } catch (err: any) {
      setErrorMessage(err?.message || String(err))
    } finally {
      setIsBusy(false)
    }
  }

  const handleCreateDocument = async () => {
    if (!repos) return
    await runAction(async () => {
      const id = `doc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
      const created = await repos.docRepo.createDocument({
        id,
        title: '无标题文档',
        folder_id: selectedDocFolderId,
      })
      setSelectedAssetIds([])
      setSelectedDocumentIds([created.id])
      setDatabaseInspectorOpen(true)
      await onDocumentsChanged?.()
      setStatusMessage(`已新建文档「${created.title}」`)
    })
  }

  const handleRenameDocument = async (doc: Document, nextTitle?: string) => {
    if (!repos) return
    const targetTitle = nextTitle ?? window.prompt('重命名文档', doc.title)
    const trimmed = targetTitle?.trim()
    if (!trimmed || trimmed === doc.title) return
    const oldTitle = doc.title
    await runAction(async () => {
      await repos.docRepo.updateDocument(doc.id, { title: trimmed })
      undoManagerRef.current!.push({
        label: `重命名文档「${trimmed}」`,
        undo: async () => {
          await repos.docRepo.updateDocument(doc.id, { title: oldTitle })
          await onDocumentsChanged?.()
        },
        redo: async () => {
          await repos.docRepo.updateDocument(doc.id, { title: trimmed })
          await onDocumentsChanged?.()
        },
      })
      await onDocumentsChanged?.()
      setStatusMessage(`已重命名文档为「${trimmed}」`)
    })
  }

  const handleConfirmMoveDocuments = async () => {
    if (!repos || movingDocuments.length === 0) {
      setMovingDocuments([])
      return
    }
    const targetFolderId = moveDocTargetFolderId || null
    const prevFolders = movingDocuments.map((d) => ({
      id: d.id,
      folderId: d.folder_id ?? null,
    }))
    const docsToMove = [...movingDocuments]
    setMovingDocuments([])
    await runAction(async () => {
      for (const doc of docsToMove) {
        await repos.docRepo.moveDocumentToFolder(doc.id, targetFolderId)
      }
      undoManagerRef.current!.push({
        label: `移动 ${docsToMove.length} 篇文档`,
        undo: async () => {
          for (const prev of prevFolders) {
            await repos.docRepo.moveDocumentToFolder(prev.id, prev.folderId)
          }
          await onDocumentsChanged?.()
        },
        redo: async () => {
          for (const doc of docsToMove) {
            await repos.docRepo.moveDocumentToFolder(doc.id, targetFolderId)
          }
          await onDocumentsChanged?.()
        },
      })
      await onDocumentsChanged?.()
      setStatusMessage(`已移动 ${docsToMove.length} 篇文档`)
    })
  }

  const handleTrashDocuments = async (targets: Document[]) => {
    if (!repos || targets.length === 0) return
    const targetIds = targets.map((d) => d.id)
    await runAction(async () => {
      for (const id of targetIds) {
        await repos.docRepo.trashDocument(id)
      }
      broadcastSyncRefsInvalidated()
      undoManagerRef.current!.push({
        label:
          targetIds.length === 1
            ? `删除文档「${targets[0].title}」`
            : `批量删除 ${targetIds.length} 篇文档`,
        undo: async () => {
          for (const id of targetIds) {
            await repos.docRepo.restoreDocument(id)
          }
          broadcastSyncRefsInvalidated()
          await onDocumentsChanged?.()
        },
        redo: async () => {
          for (const id of targetIds) {
            await repos.docRepo.trashDocument(id)
          }
          broadcastSyncRefsInvalidated()
          await onDocumentsChanged?.()
        },
      })
      setSelectedDocumentIds((prev) => prev.filter((id) => !targetIds.includes(id)))
      await onDocumentsChanged?.()
      setStatusMessage(`已将 ${targetIds.length} 篇文档移入回收站（Ctrl+Z 可撤销）`)
    })
  }

  const handleRenameAsset = async (asset: Asset, nextName?: string) => {
    if (!repos) return
    const targetName = nextName ?? window.prompt('重命名文件（含扩展名）', asset.original_name)
    const trimmed = targetName?.trim()
    if (!trimmed || trimmed === asset.original_name) return
    const oldName = asset.original_name
    await runAction(async () => {
      await repos.fileSync.renameAsset(asset.id, trimmed)
      undoManagerRef.current!.push({
        label: `重命名「${trimmed}」`,
        undo: async () => {
          await repos.fileSync.renameAsset(asset.id, oldName)
        },
        redo: async () => {
          await repos.fileSync.renameAsset(asset.id, trimmed)
        },
      })
      setStatusMessage(`已重命名为「${trimmed}」（Ctrl+Z 可撤销）`)
    })
  }

  const handleUpdateAssetMeta = async (
    assetId: string,
    updates: { rating?: number; annotation?: string }
  ) => {
    if (!repos) return
    setErrorMessage(null)
    const prevAsset = assets.find((a) => a.id === assetId) ?? (await repos.assetRepo.getAsset(assetId))
    const prevSnapshot: { rating?: number; annotation?: string } = {}
    if (updates.rating !== undefined) prevSnapshot.rating = prevAsset?.rating ?? 0
    if (updates.annotation !== undefined) prevSnapshot.annotation = prevAsset?.annotation ?? ''

    try {
      const updated = await repos.assetRepo.updateAsset(assetId, updates)
      if (updated) {
        setAssets((prev) => prev.map((a) => (a.id === assetId ? updated : a)))
      }
      undoManagerRef.current!.push({
        label: updates.rating !== undefined ? '修改评分' : '修改备注',
        undo: async () => {
          const reverted = await repos.assetRepo.updateAsset(assetId, prevSnapshot)
          if (reverted) {
            setAssets((prev) => prev.map((a) => (a.id === assetId ? reverted : a)))
          }
        },
        redo: async () => {
          const reapplied = await repos.assetRepo.updateAsset(assetId, updates)
          if (reapplied) {
            setAssets((prev) => prev.map((a) => (a.id === assetId ? reapplied : a)))
          }
        },
      })
    } catch (err: any) {
      setErrorMessage(err?.message || String(err))
    }
  }

  const handleBatchUpdateMeta = async (assetIds: string[], updates: { rating?: number }) => {
    if (!repos || assetIds.length === 0) return
    setErrorMessage(null)
    const prevRatings = new Map<string, number>()
    for (const id of assetIds) {
      const found = assets.find((a) => a.id === id) ?? (await repos.assetRepo.getAsset(id))
      prevRatings.set(id, found?.rating ?? 0)
    }

    try {
      const updatedMap = new Map<string, Asset>()
      for (const id of assetIds) {
        const updated = await repos.assetRepo.updateAsset(id, updates)
        if (updated) updatedMap.set(id, updated)
      }
      setAssets((prev) => prev.map((a) => updatedMap.get(a.id) ?? a))
      undoManagerRef.current!.push({
        label: `批量评分 (${assetIds.length} 项)`,
        undo: async () => {
          const revMap = new Map<string, Asset>()
          for (const id of assetIds) {
            const rev = await repos.assetRepo.updateAsset(id, { rating: prevRatings.get(id) ?? 0 })
            if (rev) revMap.set(id, rev)
          }
          setAssets((prev) => prev.map((a) => revMap.get(a.id) ?? a))
        },
        redo: async () => {
          const reMap = new Map<string, Asset>()
          for (const id of assetIds) {
            const re = await repos.assetRepo.updateAsset(id, updates)
            if (re) reMap.set(id, re)
          }
          setAssets((prev) => prev.map((a) => reMap.get(a.id) ?? a))
        },
      })
    } catch (err: any) {
      setErrorMessage(err?.message || String(err))
    }
  }

  const handleRevealAsset = async (asset: Asset) => {
    if (!repos) return
    try {
      await repos.fileSync.revealInExplorer('asset', asset.id)
    } catch (err: any) {
      setErrorMessage(err?.message || String(err))
    }
  }

  const handleMoveAssetsToFolderId = async (assetIds: string[], targetFolderId: string) => {
    if (!repos || assetIds.length === 0) return
    const prevFolderById = new Map<string, string>()
    for (const id of assetIds) {
      const found = assets.find((a) => a.id === id) ?? (await repos.assetRepo.getAsset(id))
      if (found?.folder_id) prevFolderById.set(id, found.folder_id)
    }

    await runAction(async () => {
      for (const id of assetIds) {
        await repos.fileSync.moveAsset(id, targetFolderId)
      }
      undoManagerRef.current!.push({
        label: `移动 ${assetIds.length} 个文件`,
        undo: async () => {
          for (const [id, oldFolderId] of prevFolderById.entries()) {
            await repos.fileSync.moveAsset(id, oldFolderId)
          }
        },
        redo: async () => {
          for (const id of assetIds) {
            await repos.fileSync.moveAsset(id, targetFolderId)
          }
        },
      })
      setSelectedAssetIds([])
      setStatusMessage(`已移动 ${assetIds.length} 个文件（Ctrl+Z 可撤销）`)
    })
  }

  const handleConfirmMoveAssets = async () => {
    if (!repos || movingAssets.length === 0 || !moveTargetFolderId) {
      setMovingAssets([])
      return
    }
    const targets = movingAssets.filter((a) => a.folder_id !== moveTargetFolderId)
    const targetId = moveTargetFolderId
    setMovingAssets([])
    if (targets.length === 0) return
    await handleMoveAssetsToFolderId(
      targets.map((a) => a.id),
      targetId
    )
  }

  const handleTrashAssets = async (targets: Asset[]) => {
    if (!repos || targets.length === 0) return
    const isSingle = targets.length === 1
    const targetIds = targets.map((t) => t.id)
    await runAction(async () => {
      for (const id of targetIds) {
        await repos.fileSync.trashAsset(id)
      }
      undoManagerRef.current!.push({
        label: isSingle
          ? `删除「${targets[0].original_name}」`
          : `批量删除 ${targetIds.length} 个文件`,
        undo: async () => {
          for (const id of targetIds) {
            await repos.fileSync.restoreTrashedAsset(id)
          }
        },
        redo: async () => {
          for (const id of targetIds) {
            await repos.fileSync.trashAsset(id)
          }
        },
      })
      if (isSingle) {
        setSelectedAssetIds((prev) => prev.filter((id) => id !== targetIds[0]))
        setStatusMessage(`已将「${targets[0].original_name}」移入系统回收站（Ctrl+Z 可撤销）`)
      } else {
        setSelectedAssetIds([])
        setStatusMessage(`已将 ${targetIds.length} 个文件移入系统回收站（Ctrl+Z 可撤销）`)
      }
    })
  }

  const handleCopyTags = async (asset: Asset) => {
    if (!repos) return
    const [insts, vals] = await Promise.all([
      repos.tagRepo.getEntityTagInstances('asset', asset.id),
      repos.tagRepo.getEntityTagValues('asset', asset.id),
    ])
    const entries: CopiedTagEntry[] = insts.map((inst) => ({
      tag_id: inst.tag_id,
      preset_id: inst.preset_id ?? null,
      values: vals
        .filter((v) => v.tag_id === inst.tag_id && (v.instance_id ?? '') === (inst.instance_id ?? ''))
        .map((v) => ({
          property_id: v.property_id,
          val_json: v.val_json,
          val_num_min: v.val_num_min ?? null,
          val_num_max: v.val_num_max ?? null,
        })),
    }))
    setCopiedAssetTags(entries)
    setStatusMessage(entries.length > 0 ? `已复制 ${entries.length} 个标签` : '该文件暂无独立标签可复制')
  }

  const handlePasteTags = async (targetAssetIds: string[]) => {
    if (!repos || copiedAssetTags.length === 0 || targetAssetIds.length === 0) return
    const copiedSnapshot = copiedAssetTags.map((e) => ({ ...e, values: [...e.values] }))
    const prevSnapshots = await Promise.all(
      targetAssetIds.map(async (assetId) => ({
        assetId,
        instances: await repos.tagRepo.getEntityTagInstances('asset', assetId),
        values: await repos.tagRepo.getEntityTagValues('asset', assetId),
      }))
    )

    const applyPaste = async () => {
      for (const assetId of targetAssetIds) {
        const existing = await repos.tagRepo.getEntityTagInstances('asset', assetId)
        const next: EntityTagInstance[] = [...existing]
        for (const entry of copiedSnapshot) {
          const alreadyHas = next.some((i) => i.tag_id === entry.tag_id)
          if (!alreadyHas) {
            next.push({
              entity_type: 'asset',
              entity_id: assetId,
              tag_id: entry.tag_id,
              instance_id: '',
              preset_id: entry.preset_id ?? null,
            })
          }
          for (const v of entry.values) {
            await repos.tagRepo.setEntityTagValue({
              entity_type: 'asset',
              entity_id: assetId,
              tag_id: entry.tag_id,
              instance_id: '',
              property_id: v.property_id,
              val_json: v.val_json,
              val_num_min: v.val_num_min ?? undefined,
              val_num_max: v.val_num_max ?? undefined,
            })
          }
        }
        await repos.tagRepo.setEntityTagInstances('asset', assetId, next)
      }
    }

    await applyPaste()
    undoManagerRef.current!.push({
      label: `粘贴标签 (${targetAssetIds.length} 项)`,
      undo: async () => {
        for (const snap of prevSnapshots) {
          const currentInsts = await repos.tagRepo.getEntityTagInstances('asset', snap.assetId)
          for (const inst of currentInsts) {
            await repos.tagRepo.deleteEntityTagInstanceValues(
              'asset',
              snap.assetId,
              inst.tag_id,
              inst.instance_id ?? ''
            )
          }
          await repos.tagRepo.setEntityTagInstances('asset', snap.assetId, snap.instances)
          for (const v of snap.values) {
            await repos.tagRepo.setEntityTagValue(v)
          }
        }
      },
      redo: applyPaste,
    })
    await refreshData()
    setStatusMessage(`已向 ${targetAssetIds.length} 个文件粘贴 ${copiedSnapshot.length} 个标签（Ctrl+Z 可撤销）`)
  }

  const handleUndo = async () => {
    if (!undoManagerRef.current?.canUndo() || isBusy) return
    await runAction(async () => {
      const label = await undoManagerRef.current!.undo()
      if (label) setStatusMessage(`已撤销：${label}`)
    })
  }

  const handleRedo = async () => {
    if (!undoManagerRef.current?.canRedo() || isBusy) return
    await runAction(async () => {
      const label = await undoManagerRef.current!.redo()
      if (label) setStatusMessage(`已重做：${label}`)
    })
  }

  const keyboardActionRef = useRef<(e: KeyboardEvent) => void>(() => {})
  keyboardActionRef.current = (e: KeyboardEvent) => {
    const activeEl = document.activeElement as HTMLElement | null
    if (
      activeEl &&
      (activeEl.tagName === 'INPUT' ||
        activeEl.tagName === 'TEXTAREA' ||
        activeEl.tagName === 'SELECT' ||
        activeEl.isContentEditable)
    ) {
      return
    }
    if (lightboxAsset || document.querySelector('[role="dialog"]')) return

    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const k = e.key.toLowerCase()
      if (k === 'z' && !e.shiftKey) {
        e.preventDefault()
        void handleUndo()
        return
      }
      if (k === 'y' || (k === 'z' && e.shiftKey)) {
        e.preventDefault()
        void handleRedo()
        return
      }
    }

    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (selectedFolders.length === 1) {
        e.preventDefault()
        const target = selectedFolders[0]
        if (databaseEntityScope === 'documents') {
          setSelectedDocFolderId(target.id)
        } else {
          selectDatabaseFolder(target.id, target.root_id ?? null)
        }
        return
      }
    }

    if (e.key === 'Delete' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (selectedAssets.length > 0) {
        e.preventDefault()
        void handleTrashAssets(selectedAssets)
      } else if (selectedDocuments.length > 0) {
        e.preventDefault()
        void handleTrashDocuments(selectedDocuments)
      } else if (selectedFolders.length > 0 && repos) {
        const trashable = selectedFolders.filter((f) => !(f.root_id && (f.relative_path ?? '') === ''))
        if (trashable.length > 0) {
          e.preventDefault()
          void runAction(async () => {
            for (const f of trashable) {
              await repos.fileSync.trashFolder(f.id)
            }
            setSelectedFolderIds([])
            await onFoldersChanged?.()
          })
        }
      }
    }
  }

  useEffect(() => {
    if (disableShortcuts) return
    const onKeyDown = (e: KeyboardEvent) => keyboardActionRef.current(e)
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [disableShortcuts])

  const openDocumentContextMenu = (e: React.MouseEvent, doc: Document) => {
    const activeIds = selectedDocIdSet.has(doc.id) ? selectedDocumentIds : [doc.id]
    if (!selectedDocIdSet.has(doc.id)) {
      setSelectedAssetIds([])
      setSelectedDocumentIds([doc.id])
    }
    const targets = filteredDocuments.filter((d) => activeIds.includes(d.id))
    const items: ContextMenuItem[] = [
      ...(onNavigateToDocument && activeIds.length === 1
        ? [
            {
              id: 'open-doc',
              label: '在编辑器中打开',
              icon: <ExternalLink />,
              onSelect: () => onNavigateToDocument(doc.id),
            } satisfies ContextMenuItem,
          ]
        : []),
      ...(activeIds.length === 1
        ? [
            {
              id: 'rename-doc',
              label: '重命名文档',
              icon: <Pencil />,
              onSelect: () => void handleRenameDocument(doc),
            } satisfies ContextMenuItem,
          ]
        : []),
      {
        id: 'move-doc',
        label: activeIds.length > 1 ? `移动 ${activeIds.length} 篇文档` : '移动到文件夹',
        icon: <ArrowRightLeft />,
        onSelect: () => {
          setMovingDocuments(targets)
          setMoveDocTargetFolderId(doc.folder_id ?? '')
        },
      },
      { type: 'separator' },
      {
        id: 'trash-doc',
        label: activeIds.length > 1 ? `将 ${activeIds.length} 篇文档移入回收站` : '移入回收站',
        icon: <Trash2 />,
        variant: 'destructive',
        onSelect: () => void handleTrashDocuments(targets),
      },
    ]
    openContextMenu(e, items)
  }

  const openAssetContextMenu = (e: React.MouseEvent, asset: Asset) => {
    const activeIds = selectedIdSet.has(asset.id) ? selectedAssetIds : [asset.id]
    if (!selectedIdSet.has(asset.id)) {
      setSelectedAssetIds([asset.id])
      setLastSelectedAssetId(asset.id)
    }
    const targets = displayAssets.filter((a) => activeIds.includes(a.id))
    const items: ContextMenuItem[] = [
      {
        id: 'inspect-tag',
        label: '查看与打标签',
        icon: <TagIcon />,
        onSelect: () => {
          setDatabaseInspectorOpen(true)
        },
      },
      {
        id: 'copy-tags',
        label: '复制标签',
        icon: <Copy />,
        onSelect: () => void handleCopyTags(asset),
      },
      {
        id: 'paste-tags',
        label:
          copiedAssetTags.length > 0
            ? `粘贴标签 (${copiedAssetTags.length})`
            : '粘贴标签（剪贴板为空）',
        icon: <ClipboardPaste />,
        disabled: copiedAssetTags.length === 0,
        onSelect: () => void handlePasteTags(activeIds),
      },
      { type: 'separator' },
      ...(activeIds.length === 1
        ? [
            {
              id: 'rename',
              label: '重命名',
              icon: <Pencil />,
              onSelect: () => void handleRenameAsset(asset),
            } satisfies ContextMenuItem,
          ]
        : []),
      {
        id: 'move',
        label: activeIds.length > 1 ? `移动 ${activeIds.length} 项到文件夹` : '移动到文件夹',
        icon: <ArrowRightLeft />,
        onSelect: () => {
          setMovingAssets(targets)
          setMoveTargetFolderId(asset.folder_id ?? '')
        },
      },
      ...(activeIds.length === 1
        ? [
            {
              id: 'reveal',
              label: '在资源管理器定位',
              icon: <ExternalLink />,
              onSelect: () => void handleRevealAsset(asset),
            } satisfies ContextMenuItem,
          ]
        : []),
      { type: 'separator' },
      {
        id: 'trash',
        label: activeIds.length > 1 ? `将 ${activeIds.length} 项移入系统回收站` : '移入系统回收站',
        icon: <Trash2 />,
        variant: 'destructive',
        onSelect: () => void handleTrashAssets(targets),
      },
    ]
    openContextMenu(e, items)
  }

  const openFolderContextMenu = (e: React.MouseEvent, folder: Folder) => {
    if (!selectedFolderIdSet.has(folder.id)) {
      setSelectedAssetIds([])
      setSelectedDocumentIds([])
      setSelectedFolderIds([folder.id])
      setLastSelectedFolderId(folder.id)
    }
    const items: ContextMenuItem[] = [
      {
        id: 'open-folder',
        label: '打开文件夹',
        icon: <FolderOpen />,
        onSelect: () => selectDatabaseFolder(folder.id, folder.root_id ?? null),
      },
      {
        id: 'reveal-folder',
        label: '在资源管理器定位',
        icon: <ExternalLink />,
        onSelect: () => void repos?.fileSync.revealInExplorer('folder', folder.id),
      },
    ]
    openContextMenu(e, items)
  }

  return {
    movingAssets,
    setMovingAssets,
    moveTargetFolderId,
    setMoveTargetFolderId,
    movingDocuments,
    setMovingDocuments,
    moveDocTargetFolderId,
    setMoveDocTargetFolderId,
    statusMessage,
    setStatusMessage,
    errorMessage,
    setErrorMessage,
    isBusy,
    runAction,
    handleCreateDocument,
    handleRenameDocument,
    handleConfirmMoveDocuments,
    handleTrashDocuments,
    handleRenameAsset,
    handleUpdateAssetMeta,
    handleBatchUpdateMeta,
    handleRevealAsset,
    handleMoveAssetsToFolderId,
    handleConfirmMoveAssets,
    handleTrashAssets,
    handleCopyTags,
    handlePasteTags,
    handleUndo,
    handleRedo,
    canUndo: undoManagerRef.current.canUndo(),
    canRedo: undoManagerRef.current.canRedo(),
    undoLabel: undoManagerRef.current.peekUndoLabel(),
    redoLabel: undoManagerRef.current.peekRedoLabel(),
    openDocumentContextMenu,
    openAssetContextMenu,
    openFolderContextMenu,
  }
}
