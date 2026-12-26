import React, { useRef } from 'react'
import { FileText, Plus } from 'lucide-react'
import { Button } from '../ui/button'
import { useAppStore } from '../../store/useAppStore'
import {
  getActiveTab,
  getPaneCount,
  getTopLeftPaneId,
  type LayoutNode,
  type WorkspaceTab,
} from '../../store/workspace-layout'
import type { AppRepositories } from '../../db/database-service'
import type { Asset } from '../../types/domain'
import { HomeView } from '../../views/HomeView'
import { CalendarView } from '../../views/calendar_view/CalendarView'
import { TiptapEditorView } from '../../views/tiptap-editor'
import { DatabaseView } from '../../views/databaseview'
import { TagLibraryView, TagDetailView, PresetDetailView } from '../../views/tag-system'
import { QuerySearchView } from '../../views/QuerySearchView'
import { TrashView } from '../../views/TrashView'
import { PaneTabBar } from './PaneTabBar'

interface WorkspaceLayoutProps {
  repos: AppRepositories | null
  entityTagVersion: number
  editorReloadKey: number
  isSaving?: boolean
  onCreateDocument: (folderId?: string | null) => void
  onTitleChange: (docId: string, newTitle: string) => void
  onDocumentsChanged: () => Promise<void>
  onFoldersChanged: () => Promise<void>
  onTagsChanged: () => Promise<void>
  onEntityTagsChanged?: () => void
  onDocumentRestored: (docId: string) => Promise<void>
  onBlockRestored: (result: { documentId: string }) => Promise<void>
  onTrashCleared: () => Promise<void>
}

interface PaneContentProps {
  paneId: string
  isActivePane: boolean
  tab: WorkspaceTab
  repos: AppRepositories | null
  entityTagVersion: number
  editorReloadKey: number
  onCreateDocument: (folderId?: string | null) => void
  onTitleChange: (docId: string, newTitle: string) => void
  onDocumentsChanged: () => Promise<void>
  onFoldersChanged: () => Promise<void>
  onTagsChanged: () => Promise<void>
  onEntityTagsChanged?: () => void
  onDocumentRestored: (docId: string) => Promise<void>
  onBlockRestored: (result: { documentId: string }) => Promise<void>
  onTrashCleared: () => Promise<void>
}

const PaneContent: React.FC<PaneContentProps> = ({
  paneId,
  isActivePane,
  tab,
  repos,
  entityTagVersion,
  editorReloadKey,
  onCreateDocument,
  onTitleChange,
  onDocumentsChanged,
  onFoldersChanged,
  onTagsChanged,
  onEntityTagsChanged,
  onDocumentRestored,
  onBlockRestored,
  onTrashCleared,
}) => {
  const documents = useAppStore((s) => s.documents)
  const openTab = useAppStore((s) => s.openTab)
  const updateTabState = useAppStore((s) => s.updateTabState)
  const setFocusedDatabaseAssetId = useAppStore((s) => s.setFocusedDatabaseAssetId)

  const handleOpenAssetInDatabase = (asset: Asset) => {
    const state = useAppStore.getState()
    // If another pane already has a database tab open, reuse it so the editor stays visible
    let targetPaneId = paneId
    for (const [candidatePaneId, candidatePane] of Object.entries(state.panes)) {
      if (candidatePane.tabs.some((t) => t.view === 'database')) {
        targetPaneId = candidatePaneId
        break
      }
    }
    openTab(
      {
        view: 'database',
        databaseFolderId: asset.folder_id ?? null,
        databaseRootId: asset.root_id,
        databaseShowMissingOnly: false,
      },
      { paneId: targetPaneId }
    )
    setFocusedDatabaseAssetId(asset.id)
  }

  const handleNavigateToDocument = (docId: string) => {
    openTab({ view: 'editor', documentId: docId }, { paneId })
  }

  const handleTagClick = (tagId: string) => {
    openTab({ view: 'tag_detail', tagId }, { paneId })
  }

  const handleOpenAssetById = async (assetId: string) => {
    if (!repos) return
    const asset = await repos.assetRepo.getAsset(assetId)
    if (asset) handleOpenAssetInDatabase(asset)
  }

  const doc = tab.documentId ? documents.find((d) => d.id === tab.documentId) : undefined

  if (tab.view === 'home') {
    return (
      <div data-testid="view-home" className="max-w-[86rem] mx-auto py-8 px-6">
        <HomeView
          onNavigate={(view) =>
            openTab(
              view === 'editor'
                ? { view: 'editor', documentId: documents[0]?.id ?? null }
                : { view },
              { paneId }
            )
          }
        />
      </div>
    )
  }

  if (tab.view === 'calendar') {
    return (
      <div data-testid="view-calendar" className="max-w-[86rem] mx-auto py-8 px-6">
        <CalendarView />
      </div>
    )
  }

  if (tab.view === 'database') {
    return (
      <div data-testid="view-database" className="h-full flex flex-col overflow-hidden">
        <DatabaseView
          key={tab.id}
          repos={repos}
          externalTagVersion={entityTagVersion}
          paneTabState={{
            folderId: tab.databaseFolderId,
            rootId: tab.databaseRootId,
            showMissingOnly: tab.databaseShowMissingOnly,
            viewMode: tab.databaseViewMode,
            entityScope: tab.databaseEntityScope,
            sortBy: tab.databaseSortBy,
            sortOrder: tab.databaseSortOrder,
            zoomSize: tab.databaseZoomSize,
            includeSubfolders: tab.databaseIncludeSubfolders,
          }}
          onSelectFolder={(folderId, rootId = null) => {
            updateTabState(paneId, tab.id, {
              view: 'database',
              databaseFolderId: folderId,
              databaseRootId: rootId,
              databaseShowMissingOnly: false,
              ...(tab.databaseEntityScope === 'documents'
                ? { databaseEntityScope: 'assets' as const }
                : {}),
            })
          }}
          onSetShowMissingOnly={(showMissingOnly) => {
            updateTabState(paneId, tab.id, {
              view: 'database',
              databaseShowMissingOnly: showMissingOnly,
            })
          }}
          onUpdateTabViewState={(patch) => {
            updateTabState(paneId, tab.id, patch)
          }}
          onNavigateToDocument={handleNavigateToDocument}
          onDocumentsChanged={onDocumentsChanged}
          onFoldersChanged={onFoldersChanged}
          onEntityTagsChanged={onEntityTagsChanged}
        />
      </div>
    )
  }

  if (tab.view === 'editor' && tab.documentId && repos) {
    return (
      <div data-testid="view-editor" className="max-w-[86rem] mx-auto py-8 px-6">
        <TiptapEditorView
          key={`${tab.id}:${tab.documentId}:${editorReloadKey}`}
          tabId={tab.id}
          documentId={tab.documentId}
          documentTitle={doc?.title}
          onTitleChange={(newTitle) => onTitleChange(tab.documentId!, newTitle)}
          docRepo={repos.docRepo}
          folderRepo={repos.folderRepo}
          assetRepo={repos.assetRepo}
          blockRepo={repos.blockRepo}
          tagRepo={repos.tagRepo}
          snapshotRepo={repos.snapshotRepo}
          documentSync={repos.documentSync}
          tagSchemaCache={repos.tagSchemaCache}
          externalTagVersion={entityTagVersion}
          onNavigateToDocument={handleNavigateToDocument}
          onTagClick={handleTagClick}
          onOpenAssetInDatabase={handleOpenAssetInDatabase}
          onEntityTagsChanged={onEntityTagsChanged}
          isActivePane={isActivePane}
        />
      </div>
    )
  }

  if (tab.view === 'editor' && !tab.documentId) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-muted-foreground p-8 text-center space-y-3">
        <FileText className="w-10 h-10 opacity-30" />
        <p className="text-sm font-medium">暂无打开的文档</p>
        <p className="text-xs text-muted-foreground/80">
          可在左侧新建文档，或在回收站中恢复已删除的文档
        </p>
        <Button size="sm" onClick={() => onCreateDocument(null)} className="gap-1.5 text-xs">
          <Plus className="w-3.5 h-3.5" />
          新建文档
        </Button>
      </div>
    )
  }

  if (tab.view === 'tags' && repos) {
    return (
      <div data-testid="view-tags" className="max-w-[86rem] mx-auto py-6 px-6">
        <TagLibraryView
          paneId={paneId}
          tagRepo={repos.tagRepo}
          onTagsChanged={onTagsChanged}
        />
      </div>
    )
  }

  if (tab.view === 'tag_detail' && repos) {
    return (
      <div data-testid="view-tag-detail" className="max-w-[86rem] mx-auto py-5 px-6">
        <TagDetailView
          key={tab.tagId ?? tab.id}
          paneId={paneId}
          tabId={tab.id}
          tagId={tab.tagId}
          repos={repos}
          tagRepo={repos.tagRepo}
          queryRepo={repos.queryRepo}
          assetRepo={repos.assetRepo}
          folderRepo={repos.folderRepo}
          tagSchemaCache={repos.tagSchemaCache}
          onTagsChanged={onTagsChanged}
          onNavigateToDocument={handleNavigateToDocument}
          onOpenAssetById={(aid) => void handleOpenAssetById(aid)}
        />
      </div>
    )
  }

  if (tab.view === 'preset_detail' && repos) {
    return (
      <div data-testid="view-preset-detail" className="max-w-[86rem] mx-auto py-5 px-6">
        <PresetDetailView
          key={tab.presetId ?? tab.id}
          paneId={paneId}
          tabId={tab.id}
          presetId={tab.presetId ?? null}
          repos={repos}
          tagRepo={repos.tagRepo}
          queryRepo={repos.queryRepo}
          assetRepo={repos.assetRepo}
          folderRepo={repos.folderRepo}
          tagSchemaCache={repos.tagSchemaCache}
          onTagsChanged={onTagsChanged}
          onNavigateToDocument={handleNavigateToDocument}
          onOpenAssetById={(aid) => void handleOpenAssetById(aid)}
        />
      </div>
    )
  }

  if (tab.view === 'search' && repos) {
    return (
      <div data-testid="view-search" className="max-w-[86rem] mx-auto py-8 px-6">
        <QuerySearchView
          queryRepo={repos.queryRepo}
          tagRepo={repos.tagRepo}
          tagSchemaCache={repos.tagSchemaCache}
          onNavigateToDocument={handleNavigateToDocument}
        />
      </div>
    )
  }

  if (tab.view === 'trash' && repos) {
    return (
      <div data-testid="view-trash" className="max-w-[86rem] mx-auto py-8 px-6">
        <TrashView
          docRepo={repos.docRepo}
          blockRepo={repos.blockRepo}
          tagRepo={repos.tagRepo}
          folderRepo={repos.folderRepo}
          assetRepo={repos.assetRepo}
          fileSync={repos.fileSync}
          backupService={repos.backupService}
          liveDocuments={documents}
          onDocumentRestored={onDocumentRestored}
          onBlockRestored={onBlockRestored}
          onFolderRestored={onFoldersChanged}
          onAssetRestored={onFoldersChanged}
          onTagRestored={onTagsChanged}
          onTrashCleared={onTrashCleared}
        />
      </div>
    )
  }

  return null
}

const SplitContainer: React.FC<{
  node: Extract<LayoutNode, { type: 'split' }>
  renderNode: (n: LayoutNode) => React.ReactNode
}> = ({ node, renderNode }) => {
  const containerRef = useRef<HTMLDivElement>(null)
  const setSplitRatio = useAppStore((s) => s.setSplitRatio)
  const isHorizontal = node.direction === 'horizontal'

  const handleDividerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()

    const container = containerRef.current
    if (!container) return
    const rect = container.getBoundingClientRect()
    const totalSize = isHorizontal ? rect.width : rect.height
    if (totalSize <= 0) return

    const onPointerMove = (moveEvent: PointerEvent) => {
      const nextRatio = isHorizontal
        ? (moveEvent.clientX - rect.left) / totalSize
        : (moveEvent.clientY - rect.top) / totalSize
      setSplitRatio(node.id, nextRatio)
    }

    const cleanup = () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', cleanup)
      window.removeEventListener('pointercancel', cleanup)
    }

    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', cleanup)
    window.addEventListener('pointercancel', cleanup)
  }

  return (
    <div
      ref={containerRef}
      data-testid={`workspace-split-${node.id}`}
      className={`flex-1 flex min-w-0 min-h-0 overflow-hidden ${
        isHorizontal ? 'flex-row' : 'flex-col'
      }`}
    >
      <div
        className="flex min-w-0 min-h-0 overflow-hidden"
        style={{ flex: `${node.ratio} 1 0%` }}
      >
        {renderNode(node.first)}
      </div>
      <div
        role="separator"
        aria-orientation={isHorizontal ? 'vertical' : 'horizontal'}
        onPointerDown={handleDividerPointerDown}
        className={`shrink-0 bg-border/80 hover:bg-primary/60 active:bg-primary transition-colors ${
          isHorizontal ? 'w-1 cursor-col-resize' : 'h-1 cursor-row-resize'
        }`}
      />
      <div
        className="flex min-w-0 min-h-0 overflow-hidden"
        style={{ flex: `${1 - node.ratio} 1 0%` }}
      >
        {renderNode(node.second)}
      </div>
    </div>
  )
}

export const WorkspaceLayout: React.FC<WorkspaceLayoutProps> = ({
  repos,
  entityTagVersion,
  editorReloadKey,
  isSaving,
  onCreateDocument,
  onTitleChange,
  onDocumentsChanged,
  onFoldersChanged,
  onTagsChanged,
  onEntityTagsChanged,
  onDocumentRestored,
  onBlockRestored,
  onTrashCleared,
}) => {
  const layoutRoot = useAppStore((s) => s.layoutRoot)
  const panes = useAppStore((s) => s.panes)
  const activePaneId = useAppStore((s) => s.activePaneId)
  const setActivePaneId = useAppStore((s) => s.setActivePaneId)

  const paneCount = getPaneCount(layoutRoot)
  const topLeftPaneId = getTopLeftPaneId(layoutRoot)

  const renderNode = (node: LayoutNode): React.ReactNode => {
    if (node.type === 'split') {
      return <SplitContainer key={node.id} node={node} renderNode={renderNode} />
    }

    const pane = panes[node.paneId]
    if (!pane) return null
    const activeTab = getActiveTab(pane)
    const isActivePane = node.paneId === activePaneId

    return (
      <section
        key={node.paneId}
        data-testid={`workspace-pane-${node.paneId}`}
        data-active-pane={isActivePane ? 'true' : 'false'}
        onMouseDownCapture={() => setActivePaneId(node.paneId)}
        className={`flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden transition-opacity ${
          paneCount >= 2 && !isActivePane ? 'ring-inset ring-1 ring-border/40' : ''
        }`}
      >
        <PaneTabBar
          paneId={node.paneId}
          isActivePane={isActivePane}
          isTopLeftPane={node.paneId === topLeftPaneId}
          paneCount={paneCount}
          isSaving={isSaving}
          onCreateDocument={onCreateDocument}
        />
        <div
          data-pane-body="true"
          className="relative flex-1 min-h-0 flex flex-col overflow-hidden"
        >
          <main
            data-pane-scroll="true"
            className={`flex-1 min-h-0 ${
              activeTab?.view === 'database' ? 'overflow-hidden' : 'overflow-y-auto'
            }`}
          >
            {activeTab && (
              <PaneContent
                paneId={node.paneId}
                isActivePane={isActivePane}
                tab={activeTab}
                repos={repos}
                entityTagVersion={entityTagVersion}
                editorReloadKey={editorReloadKey}
                onCreateDocument={onCreateDocument}
                onTitleChange={onTitleChange}
                onDocumentsChanged={onDocumentsChanged}
                onFoldersChanged={onFoldersChanged}
                onTagsChanged={onTagsChanged}
                onEntityTagsChanged={onEntityTagsChanged}
                onDocumentRestored={onDocumentRestored}
                onBlockRestored={onBlockRestored}
                onTrashCleared={onTrashCleared}
              />
            )}
          </main>
        </div>
      </section>
    )
  }

  return <div className="relative z-0 flex-1 flex flex-col h-screen min-w-0 overflow-hidden">{renderNode(layoutRoot)}</div>
}
