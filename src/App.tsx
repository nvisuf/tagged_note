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
import { BoxTestView } from './views/box_test_editor/BoxTestView'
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
    setTags,
    theme,
  } = useAppStore()

  const [isLoading, setIsLoading] = useState(true)
  const [initError, setInitError] = useState<string | null>(null)
  const [isSaving] = useState(false)
  const [repos, setRepos] = useState<AppRepositories | null>(null)

  // Initialize DB singleton and seed default document if empty
  useEffect(() => {
    let isMounted = true

    getDatabaseService()
      .then((services) => {
        if (!isMounted) return
        setRepos(services)
        const docs = services.docRepo.listDocuments()
        setDocuments(docs)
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

  const handleCreateDocument = () => {
    if (!repos) return
    const newDoc = repos.docRepo.createDocument({
      id: `doc_${Date.now()}`,
      title: '新文档',
    })
    setDocuments(repos.docRepo.listDocuments())
    setActiveDocumentId(newDoc.id)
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
                blockRepo={repos?.blockRepo}
                tagRepo={repos?.tagRepo}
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

          {activeView === 'box-test' && (
            <div data-testid="view-box-test" className="max-w-[86rem] mx-auto py-8 px-6">
              <BoxTestView />
            </div>
          )}

          {activeView === 'editor' && activeDocumentId && repos && (
            <div data-testid="view-editor" className="max-w-[86rem] mx-auto py-8 px-6">
              <TiptapEditorView
                key={activeDocumentId}
                documentId={activeDocumentId}
                documentTitle={activeDoc?.title}
                blockRepo={repos.blockRepo}
                tagRepo={repos.tagRepo}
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
              <Button size="sm" onClick={handleCreateDocument} className="gap-1.5 text-xs">
                <Plus className="w-3.5 h-3.5" />
                新建文档
              </Button>
            </div>
          )}

          {activeView === 'tags' && repos && (
            <div data-testid="view-tags" className="max-w-[86rem] mx-auto py-8 px-6">
              <TagManagerView
                tagRepo={repos.tagRepo}
                onSelectTagForQuery={() => setActiveView('search')}
              />
            </div>
          )}

          {activeView === 'search' && repos && (
            <div data-testid="view-search" className="max-w-[86rem] mx-auto py-8 px-6">
              <QuerySearchView
                queryRepo={repos.queryRepo}
                tagRepo={repos.tagRepo}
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
