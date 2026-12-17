import { useEffect, useState } from 'react'
import { FileText, Plus } from 'lucide-react'
import { Button } from './components/ui/button'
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

  // Initialize DB singleton and seed default document if empty
  useEffect(() => {
    let isMounted = true

    getDatabaseService()
      .then((services) => {
        if (!isMounted) return
        setRepos(services)
        const docs = services.docRepo.listDocuments()
        setDocuments(docs)
        setFolders(services.folderRepo.listFolders())
        setTags(services.tagRepo.listTags())
        const currentActiveId = useAppStore.getState().activeDocumentId
        const hasValidActiveDoc = currentActiveId !== null && docs.some((d) => d.id === currentActiveId)
        if (!hasValidActiveDoc) {
          useAppStore.setState({ activeDocumentId: docs.length > 0 ? docs[0].id : null })
        }
        setIsLoading(false)
      })
      .catch((err) => {
        if (!isMounted) return
        console.error('Failed to initialize SQLite database:', err)
        setInitError(err?.message || String(err))
        setIsLoading(false)
      })

    const handleBeforeUnload = () => {
      if (repos?.adapter && 'persistNow' in repos.adapter) {
        (repos.adapter as any).persistNow()
      }
    }
    window.addEventListener('beforeunload', handleBeforeUnload)

    return () => {
      isMounted = false
      window.removeEventListener('beforeunload', handleBeforeUnload)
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

  const handleCreateDocument = (folderId?: string | null) => {
    if (!repos) return
    const newDoc = repos.docRepo.createDocument({
      id: `doc_${Date.now()}`,
      title: '新文档',
      folder_id: folderId ?? null,
    })
    setDocuments(repos.docRepo.listDocuments())
    setActiveDocumentId(newDoc.id)
  }

  const handleCreateFolder = (parentId?: string | null) => {
    if (!repos) return
    const name = window.prompt('请输入文件夹名称', '新建文件夹')
    if (!name || !name.trim()) return
    repos.folderRepo.createFolder({
      name: name.trim(),
      parent_id: parentId ?? null,
    })
    setFolders(repos.folderRepo.listFolders())
  }

  const handleDeleteFolder = (id: string) => {
    if (!repos) return
    repos.folderRepo.trashFolder(id)
    setFolders(repos.folderRepo.listFolders())
    setEntityTagVersion((v) => v + 1)
  }

  const handleMoveDocumentToFolder = (docId: string, folderId: string | null) => {
    if (!repos) return
    repos.docRepo.moveDocumentToFolder(docId, folderId)
    setDocuments(repos.docRepo.listDocuments())
    setEntityTagVersion((v) => v + 1)
  }

  const handleMoveFolder = (folderId: string, newParentId: string | null) => {
    if (!repos) return
    try {
      repos.folderRepo.moveFolder(folderId, newParentId)
      setFolders(repos.folderRepo.listFolders())
      setEntityTagVersion((v) => v + 1)
    } catch (err: any) {
      console.warn('Folder move rejected:', err?.message || err)
    }
  }

  const handleDeleteDocument = (id: string) => {
    if (!repos) return
    repos.docRepo.trashDocument(id)
    const remaining = repos.docRepo.listDocuments()
    setDocuments(remaining)
    if (activeDocumentId === id) {
      setActiveDocumentId(remaining.length > 0 ? remaining[0].id : null)
    }
  }

  const handleTitleChange = (newTitle: string) => {
    if (!repos || !activeDocumentId) return
    repos.docRepo.updateDocument(activeDocumentId, { title: newTitle })
    setDocuments(repos.docRepo.listDocuments())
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
    <div data-testid="app-shell" className="min-h-screen bg-background text-foreground flex overflow-hidden">
      {/* Sidebar */}
      <Sidebar
        onCreateDocument={handleCreateDocument}
        onDeleteDocument={handleDeleteDocument}
        onCreateFolder={handleCreateFolder}
        onDeleteFolder={handleDeleteFolder}
        onMoveDocumentToFolder={handleMoveDocumentToFolder}
        onMoveFolder={handleMoveFolder}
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
              <DatabaseView />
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
                onDocumentRestored={(docId) => {
                  const updatedDocs = repos.docRepo.listDocuments()
                  setDocuments(updatedDocs)
                  setActiveDocumentId(docId)
                }}
                onTagRestored={() => {
                  setTags(repos.tagRepo.listTags())
                }}
                onTrashCleared={() => {
                  setDocuments(repos.docRepo.listDocuments())
                  setTags(repos.tagRepo.listTags())
                }}
              />
            </div>
          )}
        </main>
      </div>
    </div>
  )
}
