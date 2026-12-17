import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { Document, Folder, Tag } from '../types/domain'

export type ActiveView =
  | 'home'
  | 'calendar'
  | 'tiptap'
  | 'gallery'
  | 'tags'
  | 'search'
  | 'database'
  | 'test'
  | 'trash'
  | 'editor'
export type ThemeMode = 'light' | 'dark'
export type SidebarSectionId = 'docs' | 'assets'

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
  showOutlineDates: boolean
  showOutlineHeadings: boolean
}

export const DEFAULT_DOCUMENT_DISPLAY_OPTIONS: DocumentDisplayOptions = {
  showTags: false,
  showInheritedTags: false,
  showTimestamps: false,
  showUid: false,
  showDateDividers: false,
  showOutlineDates: true,
  showOutlineHeadings: true,
}

interface AppState {
  activeView: ActiveView
  activeDocumentId: string | null
  theme: ThemeMode
  documents: Document[]
  folders: Folder[]
  tags: Tag[]
  selectedTagId: string | null
  selectedBlockIds: string[]
  isSidebarCollapsed: boolean
  sidebarWidth: number
  sidebarSectionOrder: SidebarSectionId[]
  sidebarSectionCollapsed: Record<SidebarSectionId, boolean>
  selectedDatabaseFolderId: string | null
  selectedDatabaseRootId: string | null
  databaseShowMissingOnly: boolean
  databaseIncludeSubfolders: boolean
  documentDisplayOptions: Record<string, DocumentDisplayOptions>

  setActiveView: (view: ActiveView) => void
  setActiveDocumentId: (id: string | null) => void
  setSelectedTagId: (tagId: string | null) => void
  setTheme: (theme: ThemeMode) => void
  toggleTheme: () => void
  toggleSidebar: () => void
  setSidebarCollapsed: (collapsed: boolean) => void
  setSidebarWidth: (width: number) => void
  setSidebarSectionOrder: (order: SidebarSectionId[]) => void
  toggleSidebarSection: (section: SidebarSectionId) => void
  selectDatabaseFolder: (folderId: string | null, rootId?: string | null) => void
  setDatabaseShowMissingOnly: (showMissingOnly: boolean) => void
  setDatabaseIncludeSubfolders: (includeSubfolders: boolean) => void
  setDocuments: (docs: Document[]) => void
  setFolders: (folders: Folder[]) => void
  addDocument: (doc: Document) => void
  removeDocument: (id: string) => void
  setTags: (tags: Tag[]) => void
  setSelectedBlockIds: (ids: string[]) => void
  toggleDocumentDisplayOption: (documentId: string, key: keyof DocumentDisplayOptions) => void
}

export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      activeView: 'editor',
      activeDocumentId: null,
      theme: 'dark', // default to dark mode as requested in plan
      documents: [],
      folders: [],
      tags: [],
      selectedTagId: null,
      selectedBlockIds: [],
      isSidebarCollapsed: false,
      sidebarWidth: SIDEBAR_DEFAULT_WIDTH,
      sidebarSectionOrder: ['docs', 'assets'],
      sidebarSectionCollapsed: { docs: false, assets: false },
      selectedDatabaseFolderId: null,
      selectedDatabaseRootId: null,
      databaseShowMissingOnly: false,
      databaseIncludeSubfolders: true,
      documentDisplayOptions: {},

      setActiveView: (view) => set({ activeView: view }),
      setActiveDocumentId: (id) => set({ activeDocumentId: id, activeView: 'editor' }),
      setSelectedTagId: (tagId) => set({ selectedTagId: tagId }),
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
      toggleSidebar: () => set((state) => ({ isSidebarCollapsed: !state.isSidebarCollapsed })),
      setSidebarCollapsed: (isSidebarCollapsed) => set({ isSidebarCollapsed }),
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
        set({
          selectedDatabaseFolderId: folderId,
          selectedDatabaseRootId: rootId,
          databaseShowMissingOnly: false,
          activeView: 'database',
        }),
      setDatabaseShowMissingOnly: (databaseShowMissingOnly) => set({ databaseShowMissingOnly }),
      setDatabaseIncludeSubfolders: (databaseIncludeSubfolders) => set({ databaseIncludeSubfolders }),
      setDocuments: (documents) => set({ documents }),
      setFolders: (folders) => set({ folders }),
      addDocument: (doc) => set((state) => ({ documents: [doc, ...state.documents] })),
      removeDocument: (id) => set((state) => ({
        documents: state.documents.filter((d) => d.id !== id),
        activeDocumentId: state.activeDocumentId === id ? null : state.activeDocumentId,
      })),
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
    }),
    {
      name: 'tagged-note-app-state',
      partialize: (state) => ({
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
        documentDisplayOptions: state.documentDisplayOptions,
      }),
    }
  )
)
