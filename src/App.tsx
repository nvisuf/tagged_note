import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { Button } from './components/ui/button'
import { ContextMenuProvider } from './components/ui/context-menu'
import { Sidebar } from './components/layout/Sidebar'
import { WorkspaceLayout } from './components/layout/WorkspaceLayout'
import { useAppStore } from './store/useAppStore'
import { getActiveTab } from './store/workspace-layout'
import { getDatabaseService, type AppRepositories } from './db/database-service'
import { broadcastSyncRefsInvalidated } from './editor/editor-registry'

export default function App() {
  const {
    activeDocumentId,
    setActiveDocumentId,
    setDocuments,
    setFolders,
    setTags,
    theme,
    workspaceNotice,
    clearWorkspaceNotice,
  } = useAppStore()

  const [isLoading, setIsLoading] = useState(true)
  const [initError, setInitError] = useState<string | null>(null)
  const [isSaving] = useState(false)
  const [repos, setRepos] = useState<AppRepositories | null>(null)
  const [entityTagVersion, setEntityTagVersion] = useState(0)
  const [editorReloadKey, setEditorReloadKey] = useState(0)
  const [missingAssetsCount, setMissingAssetsCount] = useState(0)
  const titleUpdateSeqRef = useRef(0)

  // Auto-dismiss workspace notice toast
  useEffect(() => {
    if (!workspaceNotice) return
    const timer = window.setTimeout(() => clearWorkspaceNotice(), 3200)
    return () => window.clearTimeout(timer)
  }, [workspaceNotice, clearWorkspaceNotice])

  // Global Alt+Left / Alt+Right, Ctrl+S guard, and Mouse Back/Forward side-button navigation
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault()
        return
      }
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
      if (e.key === 'ArrowLeft') {
        e.preventDefault()
        useAppStore.getState().navigateBack()
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        useAppStore.getState().navigateForward()
      }
    }

    const handleMouseUp = (e: MouseEvent) => {
      if (e.button === 3) {
        e.preventDefault()
        useAppStore.getState().navigateBack()
      } else if (e.button === 4) {
        e.preventDefault()
        useAppStore.getState().navigateForward()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('mouseup', handleMouseUp)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('mouseup', handleMouseUp)
    }
  }, [])

  // Initialize DB singleton and seed default document if empty
  useEffect(() => {
    let isMounted = true

    let unsubscribeEvents: (() => void) | null = null

    getDatabaseService()
      .then(async (services) => {
        if (!isMounted) return
        setRepos(services)
        const [docs, folders, tags, missingCount] = await Promise.all([
          services.docRepo.listDocuments(),
          services.folderRepo.listFolders(),
          services.tagRepo.listTags(),
          services.assetRepo.countMissingAssets(),
        ])
        if (!isMounted) return
        setDocuments(docs)
        setFolders(folders)
        setTags(tags)
        setMissingAssetsCount(missingCount)
        const storeState = useAppStore.getState()
        const currentActiveId = storeState.activeDocumentId
        const hasValidActiveDoc = currentActiveId !== null && docs.some((d) => d.id === currentActiveId)
        if (!hasValidActiveDoc) {
          const fallbackDocId = docs.length > 0 ? docs[0].id : null
          const activePane = storeState.panes[storeState.activePaneId]
          const activeTab = getActiveTab(activePane)
          if (activePane && activeTab && activeTab.view === 'editor') {
            storeState.updateTabState(activePane.id, activeTab.id, { documentId: fallbackDocId })
          } else {
            useAppStore.setState({ activeDocumentId: fallbackDocId })
          }
        }

        unsubscribeEvents = services.subscribeEvents(async (ev) => {
          if (!isMounted) return
          if (ev.type === 'fs_synced' || ev.type === 'roots_changed' || ev.type === 'db_mutated') {
            const [latestFolders, latestMissing] = await Promise.all([
              services.folderRepo.listFolders(),
              services.assetRepo.countMissingAssets(),
            ])
            if (isMounted) {
              setFolders(latestFolders)
              setMissingAssetsCount(latestMissing)
            }
            if (ev.type === 'db_mutated' && ev.scope === 'tag_schema') {
              const latestTags = await services.tagRepo.listTags()
              if (isMounted) {
                setTags(latestTags)
                useAppStore.getState().bumpTagDataVersion()
              }
            }
          }
        })

        setIsLoading(false)
      })
      .catch((err) => {
        if (!isMounted) return
        console.error('Failed to initialize SQLite database:', err)
        setInitError(err?.message || String(err))
        setIsLoading(false)
      })

    return () => {
      isMounted = false
      unsubscribeEvents?.()
    }
  }, [])

  // Sync theme class to document element
  useEffect(() => {
    if (theme === 'dark') {
      document.documentElement.classList.add('dark')
    } else {
      document.documentElement.classList.remove('dark')
    }
  }, [theme])

  const handleCreateDocument = async (folderId?: string | null) => {
    if (!repos) return
    const newDoc = await repos.docRepo.createDocument({
      id: `doc_${Date.now()}`,
      title: '新文档',
      folder_id: folderId ?? null,
    })
    setDocuments(await repos.docRepo.listDocuments())
    setActiveDocumentId(newDoc.id)
  }

  const handleCreateFolder = async (parentId?: string | null) => {
    if (!repos) return
    const name = window.prompt('请输入文件夹名称', '新建文件夹')
    if (!name || !name.trim()) return
    try {
      await repos.fileSync.createFolder({
        name: name.trim(),
        parentId: parentId ?? null,
      })
      setFolders(await repos.folderRepo.listFolders())
    } catch (err: any) {
      window.alert(err?.message || '创建文件夹失败')
    }
  }

  const handleDeleteFolder = async (id: string) => {
    if (!repos) return
    const target = useAppStore.getState().folders.find((f) => f.id === id)
    if (target?.root_id && !window.confirm(`确定将硬盘文件夹「${target.name}」移入系统回收站吗？`)) {
      return
    }
    try {
      await repos.fileSync.trashFolder(id)
      const [latestFolders, latestMissing] = await Promise.all([
        repos.folderRepo.listFolders(),
        repos.assetRepo.countMissingAssets(),
      ])
      setFolders(latestFolders)
      setMissingAssetsCount(latestMissing)
      if (useAppStore.getState().selectedDatabaseFolderId === id) {
        useAppStore.getState().selectDatabaseFolder(null, null)
      }
      setEntityTagVersion((v) => v + 1)
    } catch (err: any) {
      window.alert(err?.message || '删除文件夹失败')
    }
  }

  const handleRenameFolder = async (folder: { id: string; name: string }) => {
    if (!repos) return
    const name = window.prompt('重命名文件夹', folder.name)
    if (!name?.trim() || name.trim() === folder.name) return
    try {
      await repos.fileSync.renameFolder(folder.id, name.trim())
      setFolders(await repos.folderRepo.listFolders())
    } catch (err: any) {
      window.alert(err?.message || '重命名文件夹失败')
    }
  }

  const handleRevealFolder = async (folderId: string) => {
    if (!repos) return
    try {
      await repos.fileSync.revealInExplorer('folder', folderId)
    } catch (err: any) {
      window.alert(err?.message || '打开资源管理器失败')
    }
  }

  const handleBindStorageRootFromSidebar = async () => {
    if (!repos) return
    try {
      const picked = await repos.fileSync.pickFolderDialog()
      if (!picked) return
      const res = await repos.fileSync.bindStorageRoot(picked)
      const [latestFolders, latestMissing] = await Promise.all([
        repos.folderRepo.listFolders(),
        repos.assetRepo.countMissingAssets(),
      ])
      setFolders(latestFolders)
      setMissingAssetsCount(latestMissing)
      const rootFolder = latestFolders.find((f) => f.root_id === res.root.id && (f.relative_path ?? '') === '')
      useAppStore.getState().selectDatabaseFolder(rootFolder?.id ?? null, res.root.id)
    } catch (err: any) {
      window.alert(err?.message || '绑定文件夹失败')
    }
  }

  const handleScanAllRootsFromSidebar = async () => {
    if (!repos) return
    try {
      await repos.fileSync.scanAllRoots()
      const [latestFolders, latestMissing] = await Promise.all([
        repos.folderRepo.listFolders(),
        repos.assetRepo.countMissingAssets(),
      ])
      setFolders(latestFolders)
      setMissingAssetsCount(latestMissing)
    } catch (err: any) {
      window.alert(err?.message || '同步扫描失败')
    }
  }

  const handleMoveDocumentToFolder = async (docId: string, folderId: string | null) => {
    if (!repos) return
    await repos.docRepo.moveDocumentToFolder(docId, folderId)
    setDocuments(await repos.docRepo.listDocuments())
    setEntityTagVersion((v) => v + 1)
  }

  const handleMoveAssetsToFolder = async (assetIds: string[], targetFolderId: string) => {
    if (!repos || assetIds.length === 0) return
    try {
      for (const assetId of assetIds) {
        await repos.fileSync.moveAsset(assetId, targetFolderId)
      }
      const [latestFolders, latestMissing] = await Promise.all([
        repos.folderRepo.listFolders(),
        repos.assetRepo.countMissingAssets(),
      ])
      setFolders(latestFolders)
      setMissingAssetsCount(latestMissing)
    } catch (err: any) {
      window.alert(err?.message || '移动素材文件失败')
    }
  }

  const handleMoveFolder = async (folderId: string, newParentId: string | null) => {
    if (!repos) return
    try {
      await repos.fileSync.moveFolder(folderId, newParentId)
      setFolders(await repos.folderRepo.listFolders())
      setEntityTagVersion((v) => v + 1)
    } catch (err: any) {
      console.warn('Folder move rejected:', err?.message || err)
      window.alert(err?.message || '移动文件夹失败')
    }
  }

  const handleDeleteDocument = async (id: string) => {
    if (!repos) return
    await repos.docRepo.trashDocument(id)
    broadcastSyncRefsInvalidated()
    const remaining = await repos.docRepo.listDocuments()
    useAppStore.getState().removeDocument(id)
    setDocuments(remaining)
    if (useAppStore.getState().activeDocumentId === id && remaining.length > 0) {
      setActiveDocumentId(remaining[0].id)
    }
  }

  const handleTitleChange = async (targetDocId: string, newTitle: string) => {
    if (!repos || !targetDocId) return
    const seq = ++titleUpdateSeqRef.current
    setDocuments(
      useAppStore.getState().documents.map((d) =>
        d.id === targetDocId ? { ...d, title: newTitle } : d
      )
    )
    await repos.docRepo.updateDocument(targetDocId, { title: newTitle })
    const latestDocs = await repos.docRepo.listDocuments()
    if (seq === titleUpdateSeqRef.current) {
      setDocuments(latestDocs)
    }
  }

  if (isLoading) {
    return (
      <div data-testid="app-shell" className="min-h-screen bg-background flex items-center justify-center text-muted-foreground text-sm">
        正在初始化本地 SQLite 数据库...
      </div>
    )
  }

  if (initError) {
    return (
      <div data-testid="app-shell" className="min-h-screen bg-background flex flex-col items-center justify-center p-6 text-center">
        <div className="text-destructive font-semibold mb-2">数据库初始化失败</div>
        <div className="text-muted-foreground text-sm max-w-md mb-4">{initError}</div>
        <Button size="sm" onClick={() => window.location.reload()}>
          刷新重试
        </Button>
      </div>
    )
  }

  return (
    <ContextMenuProvider>
    <div data-testid="app-shell" className="min-h-screen bg-background text-foreground flex overflow-hidden">
      {/* Sidebar */}
      <Sidebar
        onCreateDocument={handleCreateDocument}
        onDeleteDocument={handleDeleteDocument}
        onCreateFolder={handleCreateFolder}
        onRenameFolder={handleRenameFolder}
        onDeleteFolder={handleDeleteFolder}
        onMoveDocumentToFolder={handleMoveDocumentToFolder}
        onMoveFolder={handleMoveFolder}
        onMoveAssetsToFolder={handleMoveAssetsToFolder}
        onRevealFolder={handleRevealFolder}
        onBindStorageRoot={handleBindStorageRootFromSidebar}
        onScanAllRoots={handleScanAllRootsFromSidebar}
        missingAssetsCount={missingAssetsCount}
        tagRepo={repos?.tagRepo}
        folderRepo={repos?.folderRepo}
        tagSchemaCache={repos?.tagSchemaCache}
        onEntityTagsChanged={() => setEntityTagVersion((v) => v + 1)}
      />

      {/* Main Multi-Pane Tabbed Workspace */}
      <WorkspaceLayout
        repos={repos}
        entityTagVersion={entityTagVersion}
        editorReloadKey={editorReloadKey}
        isSaving={isSaving}
        onCreateDocument={handleCreateDocument}
        onTitleChange={handleTitleChange}
        onDocumentsChanged={async () => {
          if (!repos) return
          setDocuments(await repos.docRepo.listDocuments())
        }}
        onFoldersChanged={async () => {
          if (!repos) return
          const [latestFolders, latestMissing] = await Promise.all([
            repos.folderRepo.listFolders(),
            repos.assetRepo.countMissingAssets(),
          ])
          setFolders(latestFolders)
          setMissingAssetsCount(latestMissing)
        }}
        onTagsChanged={async () => {
          if (!repos) return
          setTags(await repos.tagRepo.listTags())
          useAppStore.getState().bumpTagDataVersion()
        }}
        onEntityTagsChanged={() => {
          setEntityTagVersion((v) => v + 1)
          useAppStore.getState().bumpTagDataVersion()
        }}
        onDocumentRestored={async (docId) => {
          if (!repos) return
          const updatedDocs = await repos.docRepo.listDocuments()
          setDocuments(updatedDocs)
          setActiveDocumentId(docId)
        }}
        onBlockRestored={async (result) => {
          if (result.documentId === activeDocumentId) {
            setEditorReloadKey((k) => k + 1)
          }
          if (!repos) return
          const updatedDocs = await repos.docRepo.listDocuments()
          setDocuments(updatedDocs)
        }}
        onTrashCleared={async () => {
          if (!repos) return
          setDocuments(await repos.docRepo.listDocuments())
          setFolders(await repos.folderRepo.listFolders())
          setTags(await repos.tagRepo.listTags())
        }}
      />

      {workspaceNotice && (
        <div
          role="status"
          data-testid="workspace-notice"
          className="fixed bottom-4 right-4 z-50 flex items-center gap-2 px-3 py-2 rounded-lg bg-popover border border-border shadow-lg text-xs text-popover-foreground animate-in fade-in slide-in-from-bottom-2 duration-150"
        >
          <span>{workspaceNotice}</span>
          <button
            type="button"
            onClick={clearWorkspaceNotice}
            className="text-muted-foreground hover:text-foreground"
            aria-label="关闭提示"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
    </ContextMenuProvider>
  )
}
