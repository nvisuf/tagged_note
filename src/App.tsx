import { useEffect, useState, useRef } from 'react'
import { Sidebar } from './components/layout/Sidebar'
import { Header } from './components/layout/Header'
import { DocumentEditorView } from './views/DocumentEditorView'
import { TagManagerView } from './views/TagManagerView'
import { QuerySearchView } from './views/QuerySearchView'
import { TrashView } from './views/TrashView'
import { useAppStore } from './store/useAppStore'
import { createSqliteAdapter } from './db/sqlite-adapter'
import { saveDatabaseToIndexedDB, loadDatabaseFromIndexedDB } from './db/storage'
import { DocumentRepository } from './db/repositories/document-repo'
import { BlockRepository } from './db/repositories/block-repo'
import { TagRepository } from './db/repositories/tag-repo'
import { QueryRepository } from './db/repositories/query-repo'
import type { DatabaseAdapter } from './db/adapter'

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

  // Stable Repository references
  const adapterRef = useRef<DatabaseAdapter | null>(null)
  const docRepoRef = useRef<DocumentRepository | null>(null)
  const blockRepoRef = useRef<BlockRepository | null>(null)
  const tagRepoRef = useRef<TagRepository | null>(null)
  const queryRepoRef = useRef<QueryRepository | null>(null)

  // Initialize DB and Seed default document if empty
  useEffect(() => {
    async function init() {
      try {
        const isNode = typeof process !== 'undefined' && Boolean(process.versions?.node)
        let initialData: Uint8Array | undefined = undefined

        if (!isNode) {
          const saved = await loadDatabaseFromIndexedDB()
          if (saved && saved.byteLength > 0) {
            initialData = saved
          }
        }

        const adapter = await createSqliteAdapter({
          initialData,
          onPersist: (data) => {
            saveDatabaseToIndexedDB(data).catch((err) =>
              console.error('IndexedDB save failed:', err)
            )
          },
        })

        adapterRef.current = adapter
        const docRepo = new DocumentRepository(adapter)
        const blockRepo = new BlockRepository(adapter)
        const tagRepo = new TagRepository(adapter)
        const queryRepo = new QueryRepository(adapter)

      docRepoRef.current = docRepo
      blockRepoRef.current = blockRepo
      tagRepoRef.current = tagRepo
      queryRepoRef.current = queryRepo

      let docs = docRepo.listDocuments()
      if (docs.length === 0) {
        // Create demo document
        const welcomeDoc = docRepo.createDocument({
          id: 'doc_welcome',
          title: '欢迎使用 Tagged Note',
        })

        // Create sample tags
        tagRepo.createTag({
          id: 'tag_vergil',
          name: '维吉尔',
          icon: '🗡️',
          color: '#3b82f6',
        })
        tagRepo.addTagProperty({
          id: 'prop_weapon',
          tag_id: 'tag_vergil',
          name: '武器',
          type: 'text',
        })

        tagRepo.createTag({
          id: 'tag_dante',
          name: '但丁',
          icon: '🔫',
          color: '#ef4444',
        })

        tagRepo.createTagRelation({
          id: 'rel_brother',
          source_tag_id: 'tag_vergil',
          relation_name: '弟弟',
          target_tag_id: 'tag_dante',
          inverse_name: '哥哥',
          is_bidirectional: false,
        })

        // Create initial sample blocks
        blockRepo.createBlock({
          id: 'b_1',
          document_id: welcomeDoc.id,
          type: 'heading1',
          content_json: JSON.stringify({ type: 'doc', content: [{ type: 'text', text: 'Tagged Note 快速开始' }] }),
          content_text: 'Tagged Note 快速开始',
          sort_order: 'a0',
        })

        const b2 = blockRepo.createBlock({
          id: 'b_2',
          document_id: welcomeDoc.id,
          type: 'paragraph',
          content_json: JSON.stringify({ type: 'doc', content: [{ type: 'text', text: '这是一个本地优先的原子化 Block 笔记。可以在正文任意位置输入 # 触发标签补全。' }] }),
          content_text: '这是一个本地优先的原子化 Block 笔记。可以在正文任意位置输入 # 触发标签补全。',
          sort_order: 'a1',
        })

        tagRepo.setBlockTags(b2.id, ['tag_vergil'])

        docs = [welcomeDoc]
      }

      setDocuments(docs)
      setTags(tagRepo.listTags())
      setActiveDocumentId(docs[0].id)
      setIsLoading(false)
    } catch (err: any) {
      console.error('Failed to initialize SQLite database:', err)
      setInitError(err?.message || String(err))
      setIsLoading(false)
    }
  }

    const handleBeforeUnload = () => {
      if (adapterRef.current && 'persistNow' in adapterRef.current) {
        (adapterRef.current as any).persistNow()
      }
    }
    window.addEventListener('beforeunload', handleBeforeUnload)

    init()

    return () => {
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
    if (!docRepoRef.current) return
    const newDoc = docRepoRef.current.createDocument({
      id: `doc_${Date.now()}`,
      title: '新文档',
    })
    setDocuments(docRepoRef.current.listDocuments())
    setActiveDocumentId(newDoc.id)
  }

  const handleDeleteDocument = (id: string) => {
    if (!docRepoRef.current) return
    docRepoRef.current.trashDocument(id)
    const remaining = docRepoRef.current.listDocuments()
    setDocuments(remaining)
    if (activeDocumentId === id) {
      setActiveDocumentId(remaining.length > 0 ? remaining[0].id : null)
    }
  }

  const handleTitleChange = (newTitle: string) => {
    if (!docRepoRef.current || !activeDocumentId) return
    docRepoRef.current.updateDocument(activeDocumentId, { title: newTitle })
    setDocuments(docRepoRef.current.listDocuments())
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
        <button
          className="px-4 py-2 bg-primary text-primary-foreground rounded text-sm hover:opacity-90"
          onClick={() => window.location.reload()}
        >
          刷新重试
        </button>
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
          {activeView === 'editor' && activeDocumentId && blockRepoRef.current && tagRepoRef.current && (
            <div data-testid="view-editor" className="max-w-4xl mx-auto py-8 px-6">
              <DocumentEditorView
                documentId={activeDocumentId}
                documentTitle={activeDoc?.title}
                blockRepo={blockRepoRef.current}
                tagRepo={tagRepoRef.current}
                queryRepo={queryRepoRef.current || undefined}
                onNavigateToDocument={(id) => setActiveDocumentId(id)}
                onTagClick={(tagId) => {
                  useAppStore.getState().setSelectedTagId(tagId)
                  setActiveView('tags')
                }}
              />
            </div>
          )}

          {activeView === 'tags' && tagRepoRef.current && (
            <div data-testid="view-tags" className="max-w-5xl mx-auto py-8 px-6">
              <TagManagerView
                tagRepo={tagRepoRef.current}
                onSelectTagForQuery={() => setActiveView('search')}
              />
            </div>
          )}

          {activeView === 'search' && queryRepoRef.current && tagRepoRef.current && (
            <div data-testid="view-search" className="max-w-4xl mx-auto py-8 px-6">
              <QuerySearchView
                queryRepo={queryRepoRef.current}
                tagRepo={tagRepoRef.current}
                onNavigateToDocument={(docId) => setActiveDocumentId(docId)}
              />
            </div>
          )}

          {activeView === 'trash' && docRepoRef.current && tagRepoRef.current && (
            <div data-testid="view-trash" className="max-w-4xl mx-auto py-8 px-6">
              <TrashView
                docRepo={docRepoRef.current}
                tagRepo={tagRepoRef.current}
                onDocumentRestored={(docId) => {
                  const updatedDocs = docRepoRef.current!.listDocuments()
                  setDocuments(updatedDocs)
                  setActiveDocumentId(docId)
                }}
                onTagRestored={() => {
                  setTags(tagRepoRef.current!.listTags())
                }}
              />
            </div>
          )}
        </main>
      </div>
    </div>
  )
}
