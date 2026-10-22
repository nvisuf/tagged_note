import { create } from 'zustand'
import type { Document, Tag } from '../types/domain'

export type ActiveView = 'editor' | 'tags' | 'search'
export type ThemeMode = 'light' | 'dark'

interface AppState {
  activeView: ActiveView
  activeDocumentId: string | null
  theme: ThemeMode
  documents: Document[]
  tags: Tag[]
  selectedBlockIds: string[]

  setActiveView: (view: ActiveView) => void
  setActiveDocumentId: (id: string | null) => void
  setTheme: (theme: ThemeMode) => void
  toggleTheme: () => void
  setDocuments: (docs: Document[]) => void
  addDocument: (doc: Document) => void
  removeDocument: (id: string) => void
  setTags: (tags: Tag[]) => void
  setSelectedBlockIds: (ids: string[]) => void
}

export const useAppStore = create<AppState>((set) => ({
  activeView: 'editor',
  activeDocumentId: null,
  theme: 'dark', // default to dark mode as requested in plan
  documents: [],
  tags: [],
  selectedBlockIds: [],

  setActiveView: (view) => set({ activeView: view }),
  setActiveDocumentId: (id) => set({ activeDocumentId: id, activeView: 'editor' }),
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
  setDocuments: (documents) => set({ documents }),
  addDocument: (doc) => set((state) => ({ documents: [doc, ...state.documents] })),
  removeDocument: (id) => set((state) => ({
    documents: state.documents.filter((d) => d.id !== id),
    activeDocumentId: state.activeDocumentId === id ? null : state.activeDocumentId,
  })),
  setTags: (tags) => set({ tags }),
  setSelectedBlockIds: (selectedBlockIds) => set({ selectedBlockIds }),
}))
