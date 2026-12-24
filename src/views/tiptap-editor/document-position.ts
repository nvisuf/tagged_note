export interface DocumentSelectionAnchor {
  anchor: number
  head: number
  blockId?: string | null
  anchorOffsetInBlock?: number | null
  headOffsetInBlock?: number | null
}

export interface DocumentPositionRecord {
  scrollTop: number
  anchorBlockId: string | null
  anchorOffsetTop: number
  selection: DocumentSelectionAnchor | null
  updatedAt: number
}

export interface TabPositionRecord extends DocumentPositionRecord {
  documentId: string
}

interface PersistedPositionStore {
  version: 1
  byDoc: Record<string, DocumentPositionRecord>
  byTab: Record<string, TabPositionRecord>
}

export const DOCUMENT_POSITIONS_STORAGE_KEY = 'tagged-note-document-positions'
export const MAX_DOC_POSITIONS = 500
export const MAX_TAB_POSITIONS = 100
const SCROLL_TOP_ZERO_THRESHOLD = 2

function createEmptyStore(): PersistedPositionStore {
  return {
    version: 1,
    byDoc: {},
    byTab: {},
  }
}

function normalizeSelection(raw: unknown): DocumentSelectionAnchor | null {
  if (!raw || typeof raw !== 'object') return null
  const candidate = raw as Partial<DocumentSelectionAnchor>
  if (typeof candidate.anchor !== 'number' || !Number.isFinite(candidate.anchor)) return null
  if (typeof candidate.head !== 'number' || !Number.isFinite(candidate.head)) return null
  const normalized: DocumentSelectionAnchor = {
    anchor: Math.max(0, Math.round(candidate.anchor)),
    head: Math.max(0, Math.round(candidate.head)),
  }
  if (typeof candidate.blockId === 'string' && candidate.blockId.length > 0) {
    normalized.blockId = candidate.blockId
    normalized.anchorOffsetInBlock =
      typeof candidate.anchorOffsetInBlock === 'number' &&
      Number.isFinite(candidate.anchorOffsetInBlock)
        ? Math.max(0, Math.round(candidate.anchorOffsetInBlock))
        : null
    normalized.headOffsetInBlock =
      typeof candidate.headOffsetInBlock === 'number' &&
      Number.isFinite(candidate.headOffsetInBlock)
        ? Math.max(0, Math.round(candidate.headOffsetInBlock))
        : null
  }
  return normalized
}

function normalizePositionRecord(raw: unknown): DocumentPositionRecord | null {
  if (!raw || typeof raw !== 'object') return null
  const candidate = raw as Partial<DocumentPositionRecord>
  if (typeof candidate.scrollTop !== 'number' || !Number.isFinite(candidate.scrollTop)) return null
  const scrollTop = Math.max(0, Math.round(candidate.scrollTop))
  const anchorBlockId =
    typeof candidate.anchorBlockId === 'string' && candidate.anchorBlockId.length > 0
      ? candidate.anchorBlockId
      : null
  const anchorOffsetTop =
    typeof candidate.anchorOffsetTop === 'number' && Number.isFinite(candidate.anchorOffsetTop)
      ? Math.round(candidate.anchorOffsetTop)
      : 0
  const updatedAt =
    typeof candidate.updatedAt === 'number' && Number.isFinite(candidate.updatedAt)
      ? candidate.updatedAt
      : 0
  return {
    scrollTop,
    anchorBlockId,
    anchorOffsetTop,
    selection: normalizeSelection(candidate.selection),
    updatedAt,
  }
}

function normalizeTabRecord(raw: unknown): TabPositionRecord | null {
  if (!raw || typeof raw !== 'object') return null
  const candidate = raw as Partial<TabPositionRecord>
  if (typeof candidate.documentId !== 'string' || candidate.documentId.length === 0) return null
  const base = normalizePositionRecord(candidate)
  if (!base) return null
  return {
    ...base,
    documentId: candidate.documentId,
  }
}

function readStore(): PersistedPositionStore {
  if (typeof localStorage === 'undefined') return createEmptyStore()
  try {
    const raw = localStorage.getItem(DOCUMENT_POSITIONS_STORAGE_KEY)
    if (!raw) return createEmptyStore()
    const parsed = JSON.parse(raw) as Partial<PersistedPositionStore> | null
    if (!parsed || typeof parsed !== 'object' || parsed.version !== 1) {
      return createEmptyStore()
    }
    const byDoc: Record<string, DocumentPositionRecord> = {}
    if (parsed.byDoc && typeof parsed.byDoc === 'object') {
      for (const [docId, value] of Object.entries(parsed.byDoc)) {
        const normalized = normalizePositionRecord(value)
        if (normalized) {
          byDoc[docId] = normalized
        }
      }
    }
    const byTab: Record<string, TabPositionRecord> = {}
    if (parsed.byTab && typeof parsed.byTab === 'object') {
      for (const [tabId, value] of Object.entries(parsed.byTab)) {
        const normalized = normalizeTabRecord(value)
        if (normalized) {
          byTab[tabId] = normalized
        }
      }
    }
    return { version: 1, byDoc, byTab }
  } catch {
    return createEmptyStore()
  }
}

function pruneMapByUpdatedAt<T extends { updatedAt: number }>(
  map: Record<string, T>,
  maxSize: number
): Record<string, T> {
  const entries = Object.entries(map)
  if (entries.length <= maxSize) return map
  entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt)
  const next: Record<string, T> = {}
  for (let i = 0; i < maxSize; i++) {
    next[entries[i][0]] = entries[i][1]
  }
  return next
}

function writeStore(store: PersistedPositionStore): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(DOCUMENT_POSITIONS_STORAGE_KEY, JSON.stringify(store))
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function loadSavedDocumentPosition(
  documentId: string,
  tabId?: string | null
): DocumentPositionRecord | null {
  if (!documentId) return null
  const store = readStore()
  if (tabId) {
    const tabRecord = store.byTab[tabId]
    if (tabRecord && tabRecord.documentId === documentId) {
      return {
        scrollTop: tabRecord.scrollTop,
        anchorBlockId: tabRecord.anchorBlockId,
        anchorOffsetTop: tabRecord.anchorOffsetTop,
        selection: tabRecord.selection,
        updatedAt: tabRecord.updatedAt,
      }
    }
  }
  return store.byDoc[documentId] ?? null
}

export function saveDocumentPosition(
  documentId: string,
  record: DocumentPositionRecord,
  tabId?: string | null
): void {
  if (!documentId) return
  const normalized: DocumentPositionRecord = {
    scrollTop: Number.isFinite(record.scrollTop) ? Math.max(0, Math.round(record.scrollTop)) : 0,
    anchorBlockId:
      typeof record.anchorBlockId === 'string' && record.anchorBlockId.length > 0
        ? record.anchorBlockId
        : null,
    anchorOffsetTop: Number.isFinite(record.anchorOffsetTop)
      ? Math.round(record.anchorOffsetTop)
      : 0,
    selection: normalizeSelection(record.selection),
    updatedAt:
      typeof record.updatedAt === 'number' && Number.isFinite(record.updatedAt)
        ? record.updatedAt
        : Date.now(),
  }

  const store = readStore()
  store.byDoc[documentId] = normalized
  store.byDoc = pruneMapByUpdatedAt(store.byDoc, MAX_DOC_POSITIONS)

  if (tabId) {
    store.byTab[tabId] = {
      ...normalized,
      documentId,
    }
    store.byTab = pruneMapByUpdatedAt(store.byTab, MAX_TAB_POSITIONS)
  }

  writeStore(store)
}

export function clearDocumentPosition(documentId: string): void {
  if (!documentId) return
  const store = readStore()
  let changed = false
  if (documentId in store.byDoc) {
    delete store.byDoc[documentId]
    changed = true
  }
  for (const [tabId, entry] of Object.entries(store.byTab)) {
    if (entry.documentId === documentId) {
      delete store.byTab[tabId]
      changed = true
    }
  }
  if (changed) {
    writeStore(store)
  }
}

export function isRootScrollContainer(container: HTMLElement): boolean {
  if (typeof document === 'undefined') return false
  return (
    container === document.scrollingElement ||
    container === document.documentElement ||
    container === document.body
  )
}

export function findEditorScrollContainer(startEl: HTMLElement | null): HTMLElement | null {
  if (typeof document === 'undefined') return null
  if (startEl) {
    const paneScroller = startEl.closest<HTMLElement>('[data-pane-scroll="true"]')
    if (paneScroller) return paneScroller

    let el: HTMLElement | null = startEl.parentElement
    while (el) {
      const style = window.getComputedStyle(el)
      const overflowY = style.overflowY
      if (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') {
        return el
      }
      el = el.parentElement
    }
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement ?? null
}

export function getScrollTop(container: HTMLElement): number {
  return Math.max(0, container.scrollTop || 0)
}

export function setScrollTop(container: HTMLElement, value: number): void {
  container.scrollTop = Math.max(0, Math.round(Number.isFinite(value) ? value : 0))
}

function getContainerBounds(container: HTMLElement): { top: number; bottom: number } {
  if (isRootScrollContainer(container)) {
    return {
      top: 0,
      bottom: typeof window !== 'undefined' ? window.innerHeight : container.clientHeight || 0,
    }
  }
  const rect = container.getBoundingClientRect()
  return { top: rect.top, bottom: rect.bottom }
}

export function captureViewportAnchor(
  container: HTMLElement,
  surfaceEl: HTMLElement
): { scrollTop: number; anchorBlockId: string | null; anchorOffsetTop: number } {
  const scrollTop = getScrollTop(container)
  if (scrollTop <= SCROLL_TOP_ZERO_THRESHOLD) {
    return { scrollTop: 0, anchorBlockId: null, anchorOffsetTop: 0 }
  }

  const { top: containerTop, bottom: containerBottom } = getContainerBounds(container)
  const blocks = surfaceEl.querySelectorAll<HTMLElement>('[data-type="box-block"][data-block-id]')
  let bestEl: HTMLElement | null = null
  let bestDist = Infinity
  let bestOffsetTop = 0

  for (let i = 0; i < blocks.length; i++) {
    const el = blocks[i]
    const blockId = el.getAttribute('data-block-id')
    if (!blockId) continue
    const rect = el.getBoundingClientRect()
    if (rect.height <= 0) continue
    if (rect.bottom <= containerTop + 4 || rect.top >= containerBottom) continue
    const offsetTop = rect.top - containerTop
    const dist = Math.abs(offsetTop)
    if (dist < bestDist) {
      bestDist = dist
      bestEl = el
      bestOffsetTop = offsetTop
    }
  }

  if (!bestEl) {
    return {
      scrollTop: Math.round(scrollTop),
      anchorBlockId: null,
      anchorOffsetTop: 0,
    }
  }

  return {
    scrollTop: Math.round(scrollTop),
    anchorBlockId: bestEl.getAttribute('data-block-id'),
    anchorOffsetTop: Math.round(bestOffsetTop),
  }
}

export function computeRestoredScrollTop(
  container: HTMLElement,
  surfaceEl: HTMLElement,
  saved: DocumentPositionRecord
): number {
  if (saved.scrollTop <= 0) return 0

  if (saved.anchorBlockId) {
    const blocks = surfaceEl.querySelectorAll<HTMLElement>('[data-type="box-block"][data-block-id]')
    for (let i = 0; i < blocks.length; i++) {
      const el = blocks[i]
      if (el.getAttribute('data-block-id') !== saved.anchorBlockId) continue
      const rect = el.getBoundingClientRect()
      if (rect.height > 0) {
        const { top: containerTop } = getContainerBounds(container)
        const elTopInScroll = rect.top - containerTop + getScrollTop(container)
        return Math.max(0, Math.round(elTopInScroll - saved.anchorOffsetTop))
      }
      break
    }
  }

  return Math.max(0, Math.round(saved.scrollTop))
}
