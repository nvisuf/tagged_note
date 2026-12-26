import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { Document, DocumentSortMode, Folder, Tag } from '../types/domain'
import { formatCssColor, normalizeColorKey, parseColor } from '../utils/color'
import {
  activateTabInWorkspace,
  applyDatabaseTabDefaults,
  closePaneInWorkspace,
  closeTabInWorkspace,
  createInitialWorkspace,
  getActiveTab,
  moveTabInWorkspace,
  navigatePaneHistory,
  normalizeWorkspaceState,
  openTabInWorkspace,
  removeDocumentFromWorkspace,
  setSplitRatioInTree,
  splitPaneInWorkspace,
  updatePaneTabTarget,
  type DatabaseViewDefaults,
  type LayoutNode,
  type SplitDirection,
  type WorkspacePane,
  type WorkspaceState,
  type WorkspaceTabTarget,
} from './workspace-layout'

export type ActiveView =
  | 'home'
  | 'calendar'
  | 'tags'
  | 'tag_detail'
  | 'preset_detail'
  | 'search'
  | 'database'
  | 'trash'
  | 'editor'
export type ThemeMode = 'light' | 'dark'
export type SidebarSectionId = 'docs' | 'assets'
export type DatabaseViewMode = 'masonry' | 'grid' | 'list' | 'table'
export type DatabaseEntityScope = 'assets' | 'documents' | 'all'
export type DatabaseSortField = 'updated_at' | 'created_at' | 'original_name' | 'size_bytes' | 'rating' | 'ext' | 'dimensions'

export interface DatabaseCardDisplayOptions {
  showName: boolean
  showDimensions: boolean
  showTags: boolean
  showRating: boolean
  showAnnotation: boolean
}

export const DEFAULT_DATABASE_CARD_DISPLAY_OPTIONS: DatabaseCardDisplayOptions = {
  showName: false,
  showDimensions: false,
  showTags: false,
  showRating: false,
  showAnnotation: false,
}

export const INSPECTOR_MIN_WIDTH = 220
export const INSPECTOR_MAX_WIDTH = 460
export const INSPECTOR_DEFAULT_WIDTH = 280
export const DATABASE_ZOOM_MIN = 80
export const DATABASE_ZOOM_MAX = 420
export const DATABASE_ZOOM_DEFAULT = 210
export const NAV_HISTORY_MAX = 100
export const RECENT_COLORS_MAX = 10

export interface NavigationEntry {
  activeView: ActiveView
  activeDocumentId: string | null
  selectedDatabaseFolderId: string | null
  selectedDatabaseRootId: string | null
  databaseShowMissingOnly: boolean
  selectedTagId: string | null
  selectedPresetId?: string | null
}

const INITIAL_NAV_ENTRY: NavigationEntry = {
  activeView: 'editor',
  activeDocumentId: null,
  selectedDatabaseFolderId: null,
  selectedDatabaseRootId: null,
  databaseShowMissingOnly: false,
  selectedTagId: null,
}

export function clampInspectorWidth(width: number): number {
  if (!Number.isFinite(width)) return INSPECTOR_DEFAULT_WIDTH
  return Math.min(INSPECTOR_MAX_WIDTH, Math.max(INSPECTOR_MIN_WIDTH, Math.round(width)))
}

export const SIDEBAR_MIN_WIDTH = 200
export const SIDEBAR_MAX_WIDTH = 480
export const SIDEBAR_DEFAULT_WIDTH = 256

export function clampSidebarWidth(width: number): number {
  if (!Number.isFinite(width)) return SIDEBAR_DEFAULT_WIDTH
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Math.round(width)))
}

export interface DocumentDisplayOptions {
  showTags: boolean
  showInheritedTags: boolean
  showTimestamps: boolean
  showUid: boolean
  showDateDividers: boolean
  showBoxBorders: boolean
  showOutlineDates: boolean
  showOutlineHeadings: boolean
  sortMode?: DocumentSortMode
  manualOrder?: string[]
}

export const DEFAULT_DOCUMENT_DISPLAY_OPTIONS: DocumentDisplayOptions = {
  showTags: false,
  showInheritedTags: false,
  showTimestamps: false,
  showUid: false,
  showDateDividers: false,
  showBoxBorders: false,
  showOutlineDates: true,
  showOutlineHeadings: true,
  sortMode: 'manual',
  manualOrder: [],
}

export interface CopiedTagEntry {
  tag_id: string
  preset_id?: string | null
  values: Array<{
    property_id: string
    val_json: string
    val_num_min?: number | null
    val_num_max?: number | null
  }>
}

function getDatabaseDefaults(state: DatabaseViewDefaults): DatabaseViewDefaults {
  return {
    databaseViewMode: state.databaseViewMode,
    databaseEntityScope: state.databaseEntityScope,
    databaseSortBy: state.databaseSortBy,
    databaseSortOrder: state.databaseSortOrder,
    databaseZoomSize: state.databaseZoomSize,
    databaseIncludeSubfolders: state.databaseIncludeSubfolders,
  }
}

function clampDatabaseZoomSize(size: number): number {
  return Math.min(DATABASE_ZOOM_MAX, Math.max(DATABASE_ZOOM_MIN, Math.round(size)))
}

function projectActivePane(
  ws: WorkspaceState,
  notice?: string | null
): Partial<AppState> {
  const pane = ws.panes[ws.activePaneId] ?? Object.values(ws.panes)[0]
  const tab = getActiveTab(pane)
  const projection: Partial<AppState> = {
    layoutRoot: ws.layoutRoot,
    panes: ws.panes,
    activePaneId: ws.activePaneId,
    activeView: tab?.view ?? 'home',
    activeDocumentId: tab?.documentId ?? null,
    selectedDatabaseFolderId: tab?.databaseFolderId ?? null,
    selectedDatabaseRootId: tab?.databaseRootId ?? null,
    databaseShowMissingOnly: Boolean(tab?.databaseShowMissingOnly),
    selectedTagId: tab?.tagId ?? null,
    navHistory: pane?.navHistory ?? [INITIAL_NAV_ENTRY],
    navHistoryIndex: pane?.navHistoryIndex ?? 0,
  }
  if (tab?.view === 'database') {
    if (tab.databaseViewMode !== undefined) {
      projection.databaseViewMode = tab.databaseViewMode
    }
    if (tab.databaseEntityScope !== undefined) {
      projection.databaseEntityScope = tab.databaseEntityScope
    }
    if (tab.databaseSortBy !== undefined) {
      projection.databaseSortBy = tab.databaseSortBy
    }
    if (tab.databaseSortOrder !== undefined) {
      projection.databaseSortOrder = tab.databaseSortOrder
    }
    if (tab.databaseZoomSize !== undefined) {
      projection.databaseZoomSize = tab.databaseZoomSize
    }
    if (tab.databaseIncludeSubfolders !== undefined) {
      projection.databaseIncludeSubfolders = tab.databaseIncludeSubfolders
    }
  }
  if (notice !== undefined) {
    projection.workspaceNotice = notice
  }
  return projection
}

function getWorkspaceFromState(state: AppState): WorkspaceState {
  const ws: WorkspaceState = {
    layoutRoot: state.layoutRoot,
    panes: state.panes,
    activePaneId: state.activePaneId,
  }
  const activePane = ws.panes[ws.activePaneId]
  if (!activePane) return ws

  // Sync legacy fields if tests directly called useAppStore.setState({ activeView, navHistory, ... })
  const activeTab = getActiveTab(activePane)
  let nextPane = activePane
  if (
    Array.isArray(state.navHistory) &&
    (state.navHistory !== activePane.navHistory || state.navHistoryIndex !== activePane.navHistoryIndex)
  ) {
    nextPane = {
      ...nextPane,
      navHistory: state.navHistory,
      navHistoryIndex: state.navHistoryIndex,
    }
  }
  if (activeTab) {
    const legacyMismatch =
      activeTab.view !== state.activeView ||
      activeTab.documentId !== state.activeDocumentId ||
      activeTab.databaseFolderId !== state.selectedDatabaseFolderId ||
      activeTab.databaseRootId !== state.selectedDatabaseRootId ||
      Boolean(activeTab.databaseShowMissingOnly) !== Boolean(state.databaseShowMissingOnly)
    if (legacyMismatch) {
      const updatedTab = {
        ...activeTab,
        view: state.activeView,
        documentId: state.activeDocumentId,
        databaseFolderId: state.selectedDatabaseFolderId,
        databaseRootId: state.selectedDatabaseRootId,
        databaseShowMissingOnly: Boolean(state.databaseShowMissingOnly),
        tagId: state.selectedTagId,
      }
      nextPane = {
        ...nextPane,
        tabs: nextPane.tabs.map((t) => (t.id === activeTab.id ? updatedTab : t)),
      }
    }
  }

  if (nextPane !== activePane) {
    return {
      ...ws,
      panes: {
        ...ws.panes,
        [ws.activePaneId]: nextPane,
      },
    }
  }
  return ws
}

function getDuplicateDocNotice(focusedPaneId?: string): string | null {
  if (!focusedPaneId) return null
  return '该文档已在另一分屏打开，已为你跳转聚焦（同文档双开将在同步盒阶段开放）'
}

const INITIAL_WORKSPACE = createInitialWorkspace({ view: 'editor', documentId: null })

export interface AppState {
  layoutRoot: LayoutNode
  panes: Record<string, WorkspacePane>
  activePaneId: string
  workspaceNotice: string | null

  activeView: ActiveView
  activeDocumentId: string | null
  theme: ThemeMode
  documents: Document[]
  folders: Folder[]
  tags: Tag[]
  selectedTagId: string | null
  selectedBlockIds: string[]
  isSidebarCollapsed: boolean
  isSidebarHoverOpen: boolean
  sidebarWidth: number
  sidebarSectionOrder: SidebarSectionId[]
  sidebarSectionCollapsed: Record<SidebarSectionId, boolean>
  selectedDatabaseFolderId: string | null
  selectedDatabaseRootId: string | null
  databaseShowMissingOnly: boolean
  databaseIncludeSubfolders: boolean
  databaseEntityScope: DatabaseEntityScope
  databaseViewMode: DatabaseViewMode
  databaseTableVisibleColumns: Record<string, boolean>
  databaseZoomSize: number
  databaseSortBy: DatabaseSortField
  databaseSortOrder: 'asc' | 'desc'
  databaseInspectorOpen: boolean
  databaseInspectorWidth: number
  databaseCardDisplayOptions: DatabaseCardDisplayOptions
  copiedAssetTags: CopiedTagEntry[]
  recentColors: string[]
  editorImageUploadFolderId: string | null
  focusedDatabaseAssetId: string | null
  navHistory: NavigationEntry[]
  navHistoryIndex: number
  documentDisplayOptions: Record<string, DocumentDisplayOptions>
  tagLibraryPinnedFilters: string[]
  tagDataVersion: number

  setTagLibraryPinnedFilters: (ids: string[]) => void
  bumpTagDataVersion: () => void

  setActivePaneId: (paneId: string) => void
  openTab: (
    target: Partial<WorkspaceTabTarget>,
    options?: { paneId?: string; forceNewTab?: boolean; replaceActiveTab?: boolean }
  ) => void
  activateTab: (paneId: string, tabId: string) => void
  closeTab: (paneId: string, tabId: string) => void
  splitPane: (
    paneId: string,
    direction: SplitDirection,
    target?: Partial<WorkspaceTabTarget>
  ) => void
  closePane: (paneId: string) => void
  setSplitRatio: (splitId: string, ratio: number) => void
  moveTab: (
    sourcePaneId: string,
    tabId: string,
    targetPaneId: string,
    targetIndex?: number
  ) => void
  updateTabState: (paneId: string, tabId: string, patch: Partial<WorkspaceTabTarget>) => void
  navigatePaneBack: (paneId?: string) => void
  navigatePaneForward: (paneId?: string) => void
  clearWorkspaceNotice: () => void

  setActiveView: (view: ActiveView) => void
  setActiveDocumentId: (id: string | null) => void
  setSelectedTagId: (tagId: string | null) => void
  navigateBack: () => void
  navigateForward: () => void
  setTheme: (theme: ThemeMode) => void
  toggleTheme: () => void
  toggleSidebar: () => void
  setSidebarCollapsed: (collapsed: boolean) => void
  setSidebarHoverOpen: (open: boolean) => void
  setSidebarWidth: (width: number) => void
  setSidebarSectionOrder: (order: SidebarSectionId[]) => void
  toggleSidebarSection: (section: SidebarSectionId) => void
  selectDatabaseFolder: (folderId: string | null, rootId?: string | null) => void
  setDatabaseShowMissingOnly: (showMissingOnly: boolean) => void
  setDatabaseIncludeSubfolders: (includeSubfolders: boolean) => void
  setDatabaseEntityScope: (scope: DatabaseEntityScope) => void
  setDatabaseViewMode: (mode: DatabaseViewMode) => void
  toggleDatabaseTableColumn: (columnId: string, defaultVisible?: boolean) => void
  setDatabaseZoomSize: (size: number) => void
  setDatabaseSort: (sortBy: DatabaseSortField, sortOrder?: 'asc' | 'desc') => void
  toggleDatabaseInspector: () => void
  setDatabaseInspectorOpen: (open: boolean) => void
  setDatabaseInspectorWidth: (width: number) => void
  toggleDatabaseCardDisplayOption: (key: keyof DatabaseCardDisplayOptions) => void
  setCopiedAssetTags: (tags: CopiedTagEntry[]) => void
  addRecentColor: (color: string) => void
  setEditorImageUploadFolderId: (folderId: string | null) => void
  setFocusedDatabaseAssetId: (assetId: string | null) => void
  setDocuments: (docs: Document[]) => void
  setFolders: (folders: Folder[]) => void
  addDocument: (doc: Document) => void
  removeDocument: (id: string) => void
  setTags: (tags: Tag[]) => void
  setSelectedBlockIds: (ids: string[]) => void
  toggleDocumentDisplayOption: (documentId: string, key: keyof DocumentDisplayOptions) => void
  setDocumentSortMode: (documentId: string, sortMode: DocumentSortMode, manualOrder?: string[]) => void
}

export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      layoutRoot: INITIAL_WORKSPACE.layoutRoot,
      panes: INITIAL_WORKSPACE.panes,
      activePaneId: INITIAL_WORKSPACE.activePaneId,
      workspaceNotice: null,

      activeView: 'editor',
      activeDocumentId: null,
      theme: 'dark', // default to dark mode as requested in plan
      documents: [],
      folders: [],
      tags: [],
      selectedTagId: null,
      selectedBlockIds: [],
      isSidebarCollapsed: false,
      isSidebarHoverOpen: false,
      sidebarWidth: SIDEBAR_DEFAULT_WIDTH,
      sidebarSectionOrder: ['docs', 'assets'],
      sidebarSectionCollapsed: { docs: false, assets: false },
      selectedDatabaseFolderId: null,
      selectedDatabaseRootId: null,
      databaseShowMissingOnly: false,
      databaseIncludeSubfolders: true,
      databaseEntityScope: 'assets',
      databaseViewMode: 'masonry',
      databaseTableVisibleColumns: {},
      databaseZoomSize: DATABASE_ZOOM_DEFAULT,
      databaseSortBy: 'updated_at',
      databaseSortOrder: 'desc',
      databaseInspectorOpen: true,
      databaseInspectorWidth: INSPECTOR_DEFAULT_WIDTH,
      databaseCardDisplayOptions: { ...DEFAULT_DATABASE_CARD_DISPLAY_OPTIONS },
      copiedAssetTags: [],
      recentColors: [],
      editorImageUploadFolderId: null,
      focusedDatabaseAssetId: null,
      navHistory: [INITIAL_NAV_ENTRY],
      navHistoryIndex: 0,
      documentDisplayOptions: {},
      tagLibraryPinnedFilters: [],
      tagDataVersion: 0,

      setTagLibraryPinnedFilters: (tagLibraryPinnedFilters) =>
        set({ tagLibraryPinnedFilters: Array.from(new Set(tagLibraryPinnedFilters.filter(Boolean))) }),
      bumpTagDataVersion: () => set((state) => ({ tagDataVersion: state.tagDataVersion + 1 })),

      setActivePaneId: (paneId) =>
        set((state) => {
          if (!state.panes[paneId] || state.activePaneId === paneId) return {}
          return projectActivePane({
            layoutRoot: state.layoutRoot,
            panes: state.panes,
            activePaneId: paneId,
          })
        }),
      openTab: (target, options) =>
        set((state) => {
          const ws = getWorkspaceFromState(state)
          const resolvedTarget = applyDatabaseTabDefaults(target, getDatabaseDefaults(state))
          const res = openTabInWorkspace(ws, resolvedTarget, options)
          const notice = getDuplicateDocNotice(res.focusedExistingDocPaneId)
          return projectActivePane(res.workspace, notice ?? undefined)
        }),
      activateTab: (paneId, tabId) =>
        set((state) => {
          const ws = getWorkspaceFromState(state)
          return projectActivePane(activateTabInWorkspace(ws, paneId, tabId))
        }),
      closeTab: (paneId, tabId) =>
        set((state) => {
          const ws = getWorkspaceFromState(state)
          return projectActivePane(closeTabInWorkspace(ws, paneId, tabId))
        }),
      splitPane: (paneId, direction, target) =>
        set((state) => {
          const ws = getWorkspaceFromState(state)
          const resolvedTarget = target
            ? applyDatabaseTabDefaults(target, getDatabaseDefaults(state))
            : target
          const res = splitPaneInWorkspace(ws, paneId, direction, resolvedTarget)
          const notice = getDuplicateDocNotice(res.focusedExistingDocPaneId)
          return projectActivePane(res.workspace, notice ?? undefined)
        }),
      closePane: (paneId) =>
        set((state) => {
          const ws = getWorkspaceFromState(state)
          return projectActivePane(closePaneInWorkspace(ws, paneId))
        }),
      setSplitRatio: (splitId, ratio) =>
        set((state) => ({
          layoutRoot: setSplitRatioInTree(state.layoutRoot, splitId, ratio),
        })),
      moveTab: (sourcePaneId, tabId, targetPaneId, targetIndex) =>
        set((state) => {
          const ws = getWorkspaceFromState(state)
          const nextWs = moveTabInWorkspace(ws, sourcePaneId, tabId, targetPaneId, targetIndex)
          return projectActivePane(nextWs)
        }),
      updateTabState: (paneId, tabId, patch) =>
        set((state) => {
          const ws = getWorkspaceFromState(state)
          const sanitizedPatch: Partial<WorkspaceTabTarget> =
            patch.databaseZoomSize !== undefined
              ? { ...patch, databaseZoomSize: clampDatabaseZoomSize(patch.databaseZoomSize) }
              : patch
          return projectActivePane(updatePaneTabTarget(ws, paneId, tabId, sanitizedPatch))
        }),
      navigatePaneBack: (paneId) =>
        set((state) => {
          const ws = getWorkspaceFromState(state)
          const targetId = paneId && ws.panes[paneId] ? paneId : ws.activePaneId
          return projectActivePane(navigatePaneHistory(ws, targetId, -1))
        }),
      navigatePaneForward: (paneId) =>
        set((state) => {
          const ws = getWorkspaceFromState(state)
          const targetId = paneId && ws.panes[paneId] ? paneId : ws.activePaneId
          return projectActivePane(navigatePaneHistory(ws, targetId, 1))
        }),
      clearWorkspaceNotice: () => set({ workspaceNotice: null }),

      setActiveView: (view) =>
        set((state) => {
          const ws = getWorkspaceFromState(state)
          const activeTab = getActiveTab(ws.panes[ws.activePaneId])
          const baseTarget: Partial<WorkspaceTabTarget> = {
            view,
            documentId: view === 'editor' ? state.activeDocumentId : null,
            databaseFolderId: view === 'database' ? state.selectedDatabaseFolderId : null,
            databaseRootId: view === 'database' ? state.selectedDatabaseRootId : null,
            databaseShowMissingOnly: view === 'database' ? state.databaseShowMissingOnly : false,
            tagId: view === 'tags' ? state.selectedTagId : null,
          }
          const resolvedTarget =
            view === 'database'
              ? applyDatabaseTabDefaults(
                  {
                    ...baseTarget,
                    ...(activeTab?.view === 'database'
                      ? {
                          databaseViewMode: activeTab.databaseViewMode,
                          databaseEntityScope: activeTab.databaseEntityScope,
                          databaseSortBy: activeTab.databaseSortBy,
                          databaseSortOrder: activeTab.databaseSortOrder,
                          databaseZoomSize: activeTab.databaseZoomSize,
                          databaseIncludeSubfolders: activeTab.databaseIncludeSubfolders,
                        }
                      : {}),
                  },
                  getDatabaseDefaults(state)
                )
              : baseTarget
          const res = openTabInWorkspace(ws, resolvedTarget, { replaceActiveTab: true })
          return projectActivePane(res.workspace)
        }),
      setActiveDocumentId: (id) =>
        set((state) => {
          const ws = getWorkspaceFromState(state)
          const res = openTabInWorkspace(
            ws,
            {
              view: 'editor',
              documentId: id,
            },
            { replaceActiveTab: true }
          )
          const notice = getDuplicateDocNotice(res.focusedExistingDocPaneId)
          return projectActivePane(res.workspace, notice ?? undefined)
        }),
      setSelectedTagId: (tagId) =>
        set((state) => {
          const activePane = state.panes[state.activePaneId]
          const activeTab = getActiveTab(activePane)
          if (activePane && activeTab && activeTab.view === 'tags') {
            const ws = updatePaneTabTarget(
              { layoutRoot: state.layoutRoot, panes: state.panes, activePaneId: state.activePaneId },
              activePane.id,
              activeTab.id,
              { tagId }
            )
            return projectActivePane(ws)
          }
          return { selectedTagId: tagId }
        }),
      navigateBack: () =>
        set((state) => {
          const ws = getWorkspaceFromState(state)
          return projectActivePane(navigatePaneHistory(ws, ws.activePaneId, -1))
        }),
      navigateForward: () =>
        set((state) => {
          const ws = getWorkspaceFromState(state)
          return projectActivePane(navigatePaneHistory(ws, ws.activePaneId, 1))
        }),
      setTheme: (theme) => {
        if (typeof document !== 'undefined') {
          if (theme === 'dark') {
            document.documentElement.classList.add('dark')
          } else {
            document.documentElement.classList.remove('dark')
          }
        }
        set({ theme })
      },
      toggleTheme: () => set((state) => {
        const nextTheme: ThemeMode = state.theme === 'light' ? 'dark' : 'light'
        if (typeof document !== 'undefined') {
          if (nextTheme === 'dark') {
            document.documentElement.classList.add('dark')
          } else {
            document.documentElement.classList.remove('dark')
          }
        }
        return { theme: nextTheme }
      }),
      toggleSidebar: () =>
        set((state) => ({
          isSidebarCollapsed: !state.isSidebarCollapsed,
          isSidebarHoverOpen: false,
        })),
      setSidebarCollapsed: (isSidebarCollapsed) =>
        set({ isSidebarCollapsed, isSidebarHoverOpen: false }),
      setSidebarHoverOpen: (isSidebarHoverOpen) => set({ isSidebarHoverOpen }),
      setSidebarWidth: (width) => set({ sidebarWidth: clampSidebarWidth(width) }),
      setSidebarSectionOrder: (sidebarSectionOrder) => set({ sidebarSectionOrder }),
      toggleSidebarSection: (section) =>
        set((state) => ({
          sidebarSectionCollapsed: {
            ...state.sidebarSectionCollapsed,
            [section]: !state.sidebarSectionCollapsed[section],
          },
        })),
      selectDatabaseFolder: (folderId, rootId = null) =>
        set((state) => {
          const ws = getWorkspaceFromState(state)
          const activeTab = getActiveTab(ws.panes[ws.activePaneId])
          const currentScope =
            (activeTab?.view === 'database' ? activeTab.databaseEntityScope : undefined) ??
            state.databaseEntityScope
          const resolvedTarget = applyDatabaseTabDefaults(
            {
              view: 'database',
              databaseFolderId: folderId,
              databaseRootId: rootId,
              databaseShowMissingOnly: false,
              ...(activeTab?.view === 'database'
                ? {
                    databaseViewMode: activeTab.databaseViewMode,
                    databaseSortBy: activeTab.databaseSortBy,
                    databaseSortOrder: activeTab.databaseSortOrder,
                    databaseZoomSize: activeTab.databaseZoomSize,
                    databaseIncludeSubfolders: activeTab.databaseIncludeSubfolders,
                  }
                : {}),
              databaseEntityScope: currentScope === 'documents' ? 'assets' : currentScope,
            },
            getDatabaseDefaults(state)
          )
          const res = openTabInWorkspace(ws, resolvedTarget, { replaceActiveTab: true })
          return projectActivePane(res.workspace)
        }),
      setDatabaseShowMissingOnly: (databaseShowMissingOnly) =>
        set((state) => {
          const ws = getWorkspaceFromState(state)
          const activePane = ws.panes[ws.activePaneId]
          const activeTab = getActiveTab(activePane)
          if (activePane && activeTab && activeTab.view === 'database') {
            return projectActivePane(
              updatePaneTabTarget(ws, activePane.id, activeTab.id, {
                databaseShowMissingOnly,
              })
            )
          }
          const res = openTabInWorkspace(
            ws,
            applyDatabaseTabDefaults(
              {
                view: 'database',
                databaseFolderId: null,
                databaseRootId: null,
                databaseShowMissingOnly,
              },
              getDatabaseDefaults(state)
            ),
            { replaceActiveTab: true }
          )
          return projectActivePane(res.workspace)
        }),
      setDatabaseIncludeSubfolders: (databaseIncludeSubfolders) =>
        set((state) => {
          const ws = getWorkspaceFromState(state)
          const activePane = ws.panes[ws.activePaneId]
          const activeTab = getActiveTab(activePane)
          if (activePane && activeTab && activeTab.view === 'database') {
            return {
              databaseIncludeSubfolders,
              ...projectActivePane(
                updatePaneTabTarget(ws, activePane.id, activeTab.id, {
                  databaseIncludeSubfolders,
                })
              ),
            }
          }
          return { databaseIncludeSubfolders }
        }),
      setDatabaseEntityScope: (databaseEntityScope) =>
        set((state) => {
          const ws = getWorkspaceFromState(state)
          const activePane = ws.panes[ws.activePaneId]
          const activeTab = getActiveTab(activePane)
          if (activePane && activeTab && activeTab.view === 'database') {
            return {
              databaseEntityScope,
              ...projectActivePane(
                updatePaneTabTarget(ws, activePane.id, activeTab.id, {
                  databaseEntityScope,
                })
              ),
            }
          }
          return { databaseEntityScope }
        }),
      setDatabaseViewMode: (databaseViewMode) =>
        set((state) => {
          const ws = getWorkspaceFromState(state)
          const activePane = ws.panes[ws.activePaneId]
          const activeTab = getActiveTab(activePane)
          if (activePane && activeTab && activeTab.view === 'database') {
            return {
              databaseViewMode,
              ...projectActivePane(
                updatePaneTabTarget(ws, activePane.id, activeTab.id, {
                  databaseViewMode,
                })
              ),
            }
          }
          return { databaseViewMode }
        }),
      toggleDatabaseTableColumn: (columnId, defaultVisible = true) =>
        set((state) => {
          const prev = state.databaseTableVisibleColumns[columnId]
          const current = prev === undefined ? defaultVisible : prev
          return {
            databaseTableVisibleColumns: {
              ...state.databaseTableVisibleColumns,
              [columnId]: !current,
            },
          }
        }),
      setDatabaseZoomSize: (size) =>
        set((state) => {
          const clamped = clampDatabaseZoomSize(size)
          const ws = getWorkspaceFromState(state)
          const activePane = ws.panes[ws.activePaneId]
          const activeTab = getActiveTab(activePane)
          if (activePane && activeTab && activeTab.view === 'database') {
            return {
              databaseZoomSize: clamped,
              ...projectActivePane(
                updatePaneTabTarget(ws, activePane.id, activeTab.id, {
                  databaseZoomSize: clamped,
                })
              ),
            }
          }
          return { databaseZoomSize: clamped }
        }),
      setDatabaseSort: (databaseSortBy, databaseSortOrder) =>
        set((state) => {
          const ws = getWorkspaceFromState(state)
          const activePane = ws.panes[ws.activePaneId]
          const activeTab = getActiveTab(activePane)
          const nextOrder =
            databaseSortOrder ??
            (activeTab?.view === 'database' ? activeTab.databaseSortOrder : undefined) ??
            state.databaseSortOrder
          if (activePane && activeTab && activeTab.view === 'database') {
            return {
              databaseSortBy,
              databaseSortOrder: nextOrder,
              ...projectActivePane(
                updatePaneTabTarget(ws, activePane.id, activeTab.id, {
                  databaseSortBy,
                  databaseSortOrder: nextOrder,
                })
              ),
            }
          }
          return {
            databaseSortBy,
            databaseSortOrder: nextOrder,
          }
        }),
      toggleDatabaseInspector: () =>
        set((state) => ({ databaseInspectorOpen: !state.databaseInspectorOpen })),
      setDatabaseInspectorOpen: (databaseInspectorOpen) => set({ databaseInspectorOpen }),
      setDatabaseInspectorWidth: (width) =>
        set({ databaseInspectorWidth: clampInspectorWidth(width) }),
      toggleDatabaseCardDisplayOption: (key) =>
        set((state) => ({
          databaseCardDisplayOptions: {
            ...state.databaseCardDisplayOptions,
            [key]: !state.databaseCardDisplayOptions[key],
          },
        })),
      setCopiedAssetTags: (copiedAssetTags) => set({ copiedAssetTags }),
      addRecentColor: (color) =>
        set((state) => {
          const parsed = parseColor(color)
          if (!parsed) return {}
          const formatted = formatCssColor(parsed)
          const key = normalizeColorKey(formatted)
          if (!key) return {}
          const filtered = state.recentColors.filter((c) => normalizeColorKey(c) !== key)
          return { recentColors: [formatted, ...filtered].slice(0, RECENT_COLORS_MAX) }
        }),
      setEditorImageUploadFolderId: (editorImageUploadFolderId) => set({ editorImageUploadFolderId }),
      setFocusedDatabaseAssetId: (focusedDatabaseAssetId) => set({ focusedDatabaseAssetId }),
      setDocuments: (documents) => set({ documents }),
      setFolders: (folders) => set({ folders }),
      addDocument: (doc) => set((state) => ({ documents: [doc, ...state.documents] })),
      removeDocument: (id) =>
        set((state) => {
          const remaining = state.documents.filter((d) => d.id !== id)
          const ws = getWorkspaceFromState(state)
          const fallbackDocId = remaining.length > 0 ? remaining[0].id : null
          const nextWs = removeDocumentFromWorkspace(ws, id, fallbackDocId)
          return {
            documents: remaining,
            ...projectActivePane(nextWs),
          }
        }),
      setTags: (tags) => set({ tags }),
      setSelectedBlockIds: (selectedBlockIds) => set({ selectedBlockIds }),
      toggleDocumentDisplayOption: (documentId, key) => set((state) => {
        const current = {
          ...DEFAULT_DOCUMENT_DISPLAY_OPTIONS,
          ...(state.documentDisplayOptions[documentId] ?? {}),
        }
        return {
          documentDisplayOptions: {
            ...state.documentDisplayOptions,
            [documentId]: {
              ...current,
              [key]: !current[key],
            },
          },
        }
      }),
      setDocumentSortMode: (documentId, sortMode, manualOrder) => set((state) => {
        const current = {
          ...DEFAULT_DOCUMENT_DISPLAY_OPTIONS,
          ...(state.documentDisplayOptions[documentId] ?? {}),
        }
        return {
          documentDisplayOptions: {
            ...state.documentDisplayOptions,
            [documentId]: {
              ...current,
              sortMode,
              ...(manualOrder !== undefined ? { manualOrder } : {}),
            },
          },
        }
      }),
    }),
    {
      name: 'tagged-note-app-state',
      partialize: (state) => ({
        layoutRoot: state.layoutRoot,
        panes: state.panes,
        activePaneId: state.activePaneId,
        activeView: state.activeView,
        activeDocumentId: state.activeDocumentId,
        theme: state.theme,
        selectedTagId: state.selectedTagId,
        isSidebarCollapsed: state.isSidebarCollapsed,
        sidebarWidth: state.sidebarWidth,
        sidebarSectionOrder: state.sidebarSectionOrder,
        sidebarSectionCollapsed: state.sidebarSectionCollapsed,
        selectedDatabaseFolderId: state.selectedDatabaseFolderId,
        selectedDatabaseRootId: state.selectedDatabaseRootId,
        databaseIncludeSubfolders: state.databaseIncludeSubfolders,
        databaseEntityScope: state.databaseEntityScope,
        databaseViewMode: state.databaseViewMode,
        databaseTableVisibleColumns: state.databaseTableVisibleColumns,
        databaseZoomSize: state.databaseZoomSize,
        databaseSortBy: state.databaseSortBy,
        databaseSortOrder: state.databaseSortOrder,
        databaseInspectorOpen: state.databaseInspectorOpen,
        databaseInspectorWidth: state.databaseInspectorWidth,
        databaseCardDisplayOptions: state.databaseCardDisplayOptions,
        recentColors: state.recentColors,
        editorImageUploadFolderId: state.editorImageUploadFolderId,
        navHistory: state.navHistory,
        navHistoryIndex: state.navHistoryIndex,
        documentDisplayOptions: state.documentDisplayOptions,
        tagLibraryPinnedFilters: state.tagLibraryPinnedFilters,
      }),
      merge: (persistedState, currentState) => {
        const persisted = (persistedState ?? {}) as Partial<AppState>
        const dbDefaults: DatabaseViewDefaults = {
          databaseViewMode: persisted.databaseViewMode ?? currentState.databaseViewMode,
          databaseEntityScope: persisted.databaseEntityScope ?? currentState.databaseEntityScope,
          databaseSortBy: persisted.databaseSortBy ?? currentState.databaseSortBy,
          databaseSortOrder: persisted.databaseSortOrder ?? currentState.databaseSortOrder,
          databaseZoomSize: persisted.databaseZoomSize ?? currentState.databaseZoomSize,
          databaseIncludeSubfolders:
            persisted.databaseIncludeSubfolders ?? currentState.databaseIncludeSubfolders,
        }
        const normalizedWs = normalizeWorkspaceState(
          {
            layoutRoot: persisted.layoutRoot,
            panes: persisted.panes,
            activePaneId: persisted.activePaneId,
          },
          {
            view: persisted.activeView ?? currentState.activeView,
            documentId: persisted.activeDocumentId ?? currentState.activeDocumentId,
            databaseFolderId: persisted.selectedDatabaseFolderId ?? null,
            databaseRootId: persisted.selectedDatabaseRootId ?? null,
            databaseShowMissingOnly: Boolean(persisted.databaseShowMissingOnly),
            tagId: persisted.selectedTagId ?? null,
          },
          dbDefaults
        )
        return {
          ...currentState,
          ...persisted,
          ...projectActivePane(normalizedWs, null),
        }
      },
    }
  )
)
