import { useEffect, useState } from 'react'
import { FileText, Plus } from 'lucide-react'
import { Button } from './components/ui/button'
import { ContextMenuProvider } from './components/ui/context-menu'
import { Sidebar } from './components/layout/Sidebar'
import { Header } from './components/layout/Header'
import { TagManagerView } from './views/TagManagerView'
import { QuerySearchView } from './views/QuerySearchView'
import { TrashView } from './views/TrashView'
import { HomeView } from './views/HomeView'
import { TiptapEditorView } from './views/TiptapEditorView'
import { GalleryView } from './views/GalleryView'
import { CalendarView } from './views/calendar_view/CalendarView'
import { DatabaseView } from './views/DatabaseView'
import { TestView } from './views/test_editor/TestView'
import { useAppStore } from './store/useAppStore'
import { getDatabaseService, type AppRepositories } from './db/database-service'

export default function App() {
  const {
    activeView,
    setActiveView,
    activeDocumentId,
    setActiveDocumentId,
    documents,
    setDocuments,
    setFolders,
    setTags,
    theme,
  } = useAppStore()

  const [isLoading, setIsLoading] = useState(true)
  const [initError, setInitError] = useState<string | null>(null)
  const [isSaving] = useState(false)
  const [repos, setRepos] = useState<AppRepositories | null>(null)
  const [entityTagVersion, setEntityTagVersion] = useState(0)
  const [missingAssetsCount, setMissingAssetsCount] = useState(0)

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
        const currentActiveId = useAppStore.getState().activeDocumentId
        const hasValidActiveDoc = currentActiveId !== null && docs.some((d) => d.id === currentActiveId)
        if (!hasValidActiveDoc) {
          useAppStore.setState({ activeDocumentId: docs.length > 0 ? docs[0].id : null })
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
              if (isMounted) setTags(latestTags)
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
    const remaining = await repos.docRepo.listDocuments()
    setDocuments(remaining)
    if (activeDocumentId === id) {
      setActiveDocumentId(remaining.length > 0 ? remaining[0].id : null)
    }
  }

  const handleTitleChange = async (newTitle: string) => {
    if (!repos || !activeDocumentId) return
    await repos.docRepo.updateDocument(activeDocumentId, { title: newTitle })
    setDocuments(await repos.docRepo.listDocuments())
  }

  const activeDoc = documents.find((d) => d.id === activeDocumentId)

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
        onRevealFolder={handleRevealFolder}
        onBindStorageRoot={handleBindStorageRootFromSidebar}
        onScanAllRoots={handleScanAllRootsFromSidebar}
        missingAssetsCount={missingAssetsCount}
        tagRepo={repos?.tagRepo}
        folderRepo={repos?.folderRepo}
        tagSchemaCache={repos?.tagSchemaCache}
        onEntityTagsChanged={() => setEntityTagVersion((v) => v + 1)}
      />

      {/* Main Workspace */}
      <div className="flex-1 flex flex-col h-screen overflow-hidden">
        <Header onTitleChange={handleTitleChange} isSaving={isSaving} />

        <main className="flex-1 overflow-y-auto">
          {activeView === 'home' && (
            <div data-testid="view-home" className="max-w-[86rem] mx-auto py-8 px-6">
              <HomeView onNavigate={(view) => setActiveView(view)} />
            </div>
          )}

          {activeView === 'calendar' && (
            <div data-testid="view-calendar" className="max-w-[86rem] mx-auto py-8 px-6">
              <CalendarView />
            </div>
          )}

          {activeView === 'tiptap' && (
            <div data-testid="view-tiptap" className="max-w-[86rem] mx-auto py-8 px-6">
              <TiptapEditorView
                documentId={activeDocumentId || (documents[0]?.id ?? 'doc_default')}
                documentTitle={activeDoc?.title || (documents[0]?.title ?? 'TipTap 编辑器测试')}
                docRepo={repos?.docRepo}
                folderRepo={repos?.folderRepo}
                assetRepo={repos?.assetRepo}
                blockRepo={repos?.blockRepo}
                tagRepo={repos?.tagRepo}
                tagSchemaCache={repos?.tagSchemaCache}
                externalTagVersion={entityTagVersion}
                onNavigateToDocument={(id) => setActiveDocumentId(id)}
                onTagClick={(tagId) => {
                  useAppStore.getState().setSelectedTagId(tagId)
                  setActiveView('tags')
                }}
              />
            </div>
          )}

          {activeView === 'gallery' && (
            <div data-testid="view-gallery" className="max-w-[86rem] mx-auto py-8 px-6">
              <GalleryView />
            </div>
          )}

          {activeView === 'database' && (
            <div data-testid="view-database" className="max-w-[86rem] mx-auto py-8 px-6">
              <DatabaseView
                repos={repos}
                onFoldersChanged={async () => {
                  if (!repos) return
                  const [latestFolders, latestMissing] = await Promise.all([
                    repos.folderRepo.listFolders(),
                    repos.assetRepo.countMissingAssets(),
                  ])
                  setFolders(latestFolders)
                  setMissingAssetsCount(latestMissing)
                }}
              />
            </div>
          )}

          {activeView === 'test' && (
            <div data-testid="view-test" className="max-w-[86rem] mx-auto py-8 px-6">
              <TestView />
            </div>
          )}

          {activeView === 'editor' && activeDocumentId && repos && (
            <div data-testid="view-editor" className="max-w-[86rem] mx-auto py-8 px-6">
              <TiptapEditorView
                key={activeDocumentId}
                documentId={activeDocumentId}
                documentTitle={activeDoc?.title}
                docRepo={repos.docRepo}
                folderRepo={repos.folderRepo}
                assetRepo={repos.assetRepo}
                blockRepo={repos.blockRepo}
                tagRepo={repos.tagRepo}
                tagSchemaCache={repos.tagSchemaCache}
                externalTagVersion={entityTagVersion}
                onNavigateToDocument={(id) => setActiveDocumentId(id)}
                onTagClick={(tagId) => {
                  useAppStore.getState().setSelectedTagId(tagId)
                  setActiveView('tags')
                }}
              />
            </div>
          )}

          {activeView === 'editor' && !activeDocumentId && (
            <div className="flex flex-col items-center justify-center h-full text-muted-foreground p-8 text-center space-y-3">
              <FileText className="w-10 h-10 opacity-30" />
              <p className="text-sm font-medium">暂无打开的文档</p>
              <p className="text-xs text-muted-foreground/80">可在左侧新建文档，或在回收站中恢复已删除的文档</p>
              <Button size="sm" onClick={() => handleCreateDocument(null)} className="gap-1.5 text-xs">
                <Plus className="w-3.5 h-3.5" />
                新建文档
              </Button>
            </div>
          )}

          {activeView === 'tags' && repos && (
            <div data-testid="view-tags" className="max-w-[86rem] mx-auto py-8 px-6">
              <TagManagerView
                tagRepo={repos.tagRepo}
                tagSchemaCache={repos.tagSchemaCache}
                onSelectTagForQuery={() => setActiveView('search')}
              />
            </div>
          )}

          {activeView === 'search' && repos && (
            <div data-testid="view-search" className="max-w-[86rem] mx-auto py-8 px-6">
              <QuerySearchView
                queryRepo={repos.queryRepo}
                tagRepo={repos.tagRepo}
                tagSchemaCache={repos.tagSchemaCache}
                onNavigateToDocument={(docId) => setActiveDocumentId(docId)}
              />
            </div>
          )}

          {activeView === 'trash' && repos && (
            <div data-testid="view-trash" className="max-w-[86rem] mx-auto py-8 px-6">
              <TrashView
                docRepo={repos.docRepo}
                tagRepo={repos.tagRepo}
                folderRepo={repos.folderRepo}
                assetRepo={repos.assetRepo}
                fileSync={repos.fileSync}
                onDocumentRestored={async (docId) => {
                  const updatedDocs = await repos.docRepo.listDocuments()
                  setDocuments(updatedDocs)
                  setActiveDocumentId(docId)
                }}
                onFolderRestored={async () => {
                  setFolders(await repos.folderRepo.listFolders())
                  setMissingAssetsCount(await repos.assetRepo.countMissingAssets())
                }}
                onAssetRestored={async () => {
                  setFolders(await repos.folderRepo.listFolders())
                  setMissingAssetsCount(await repos.assetRepo.countMissingAssets())
                }}
                onTagRestored={async () => {
                  setTags(await repos.tagRepo.listTags())
                }}
                onTrashCleared={async () => {
                  setDocuments(await repos.docRepo.listDocuments())
                  setFolders(await repos.folderRepo.listFolders())
                  setTags(await repos.tagRepo.listTags())
                }}
              />
            </div>
          )}
        </main>
      </div>
    </div>
    </ContextMenuProvider>
  )
}
