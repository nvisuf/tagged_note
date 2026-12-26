import type {
  ActiveView,
  DatabaseEntityScope,
  DatabaseSortField,
  DatabaseViewMode,
  NavigationEntry,
} from './useAppStore'

export const WORKSPACE_NAV_HISTORY_MAX = 100
export const SPLIT_RATIO_MIN = 0.15
export const SPLIT_RATIO_MAX = 0.85

export type SplitDirection = 'horizontal' | 'vertical'

export interface DatabaseViewDefaults {
  databaseViewMode: DatabaseViewMode
  databaseEntityScope: DatabaseEntityScope
  databaseSortBy: DatabaseSortField
  databaseSortOrder: 'asc' | 'desc'
  databaseZoomSize: number
  databaseIncludeSubfolders: boolean
}

export interface WorkspaceTabTarget {
  view: ActiveView
  documentId: string | null
  databaseFolderId: string | null
  databaseRootId: string | null
  databaseShowMissingOnly: boolean
  databaseViewMode?: DatabaseViewMode
  databaseEntityScope?: DatabaseEntityScope
  databaseSortBy?: DatabaseSortField
  databaseSortOrder?: 'asc' | 'desc'
  databaseZoomSize?: number
  databaseIncludeSubfolders?: boolean
  tagId: string | null
  presetId?: string | null
  tabLabel?: string | null
  tabIcon?: string | null
}

export interface WorkspaceTab extends WorkspaceTabTarget {
  id: string
}

export interface WorkspacePane {
  id: string
  tabs: WorkspaceTab[]
  activeTabId: string
  navHistory: NavigationEntry[]
  navHistoryIndex: number
}

export type LayoutNode =
  | { type: 'pane'; paneId: string }
  | {
      type: 'split'
      id: string
      direction: SplitDirection
      ratio: number
      first: LayoutNode
      second: LayoutNode
    }

export interface WorkspaceState {
  layoutRoot: LayoutNode
  panes: Record<string, WorkspacePane>
  activePaneId: string
}

let idCounter = 0

function nextId(prefix: string): string {
  idCounter += 1
  return `${prefix}_${Date.now().toString(36)}_${idCounter.toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 6)}`
}

export function clampSplitRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0.5
  return Math.min(SPLIT_RATIO_MAX, Math.max(SPLIT_RATIO_MIN, ratio))
}

export const VALID_VIEWS = new Set<ActiveView>([
  'home',
  'calendar',
  'tags',
  'tag_detail',
  'preset_detail',
  'search',
  'database',
  'trash',
  'editor',
])

function coerceActiveView(view: unknown): ActiveView {
  return typeof view === 'string' && VALID_VIEWS.has(view as ActiveView)
    ? (view as ActiveView)
    : 'home'
}

export function applyDatabaseTabDefaults(
  target: Partial<WorkspaceTabTarget>,
  defaults: DatabaseViewDefaults
): Partial<WorkspaceTabTarget> {
  if (target.view !== 'database') return target
  return {
    ...target,
    databaseViewMode: target.databaseViewMode ?? defaults.databaseViewMode,
    databaseEntityScope: target.databaseEntityScope ?? defaults.databaseEntityScope,
    databaseSortBy: target.databaseSortBy ?? defaults.databaseSortBy,
    databaseSortOrder: target.databaseSortOrder ?? defaults.databaseSortOrder,
    databaseZoomSize: target.databaseZoomSize ?? defaults.databaseZoomSize,
    databaseIncludeSubfolders:
      target.databaseIncludeSubfolders ?? defaults.databaseIncludeSubfolders,
  }
}

function preserveDatabaseViewFields(
  prevTab: WorkspaceTabTarget | undefined,
  nextTarget: WorkspaceTabTarget
): WorkspaceTabTarget {
  if (nextTarget.view !== 'database' || !prevTab) return nextTarget
  const result: WorkspaceTabTarget = { ...nextTarget }
  if (result.databaseViewMode === undefined && prevTab.databaseViewMode !== undefined) {
    result.databaseViewMode = prevTab.databaseViewMode
  }
  if (result.databaseEntityScope === undefined && prevTab.databaseEntityScope !== undefined) {
    result.databaseEntityScope = prevTab.databaseEntityScope
  }
  if (result.databaseSortBy === undefined && prevTab.databaseSortBy !== undefined) {
    result.databaseSortBy = prevTab.databaseSortBy
  }
  if (result.databaseSortOrder === undefined && prevTab.databaseSortOrder !== undefined) {
    result.databaseSortOrder = prevTab.databaseSortOrder
  }
  if (result.databaseZoomSize === undefined && prevTab.databaseZoomSize !== undefined) {
    result.databaseZoomSize = prevTab.databaseZoomSize
  }
  if (
    result.databaseIncludeSubfolders === undefined &&
    prevTab.databaseIncludeSubfolders !== undefined
  ) {
    result.databaseIncludeSubfolders = prevTab.databaseIncludeSubfolders
  }
  return result
}

export function buildTabTarget(partial?: Partial<WorkspaceTabTarget>): WorkspaceTabTarget {
  const target: WorkspaceTabTarget = {
    view: coerceActiveView(partial?.view),
    documentId: partial?.documentId ?? null,
    databaseFolderId: partial?.databaseFolderId ?? null,
    databaseRootId: partial?.databaseRootId ?? null,
    databaseShowMissingOnly: Boolean(partial?.databaseShowMissingOnly),
    tagId: partial?.tagId ?? null,
    presetId: partial?.presetId ?? null,
    tabLabel: partial?.tabLabel ?? null,
    tabIcon: partial?.tabIcon ?? null,
  }
  if (partial?.databaseViewMode !== undefined) {
    target.databaseViewMode = partial.databaseViewMode
  }
  if (partial?.databaseEntityScope !== undefined) {
    target.databaseEntityScope = partial.databaseEntityScope
  }
  if (partial?.databaseSortBy !== undefined) {
    target.databaseSortBy = partial.databaseSortBy
  }
  if (partial?.databaseSortOrder !== undefined) {
    target.databaseSortOrder = partial.databaseSortOrder
  }
  if (partial?.databaseZoomSize !== undefined) {
    target.databaseZoomSize = partial.databaseZoomSize
  }
  if (partial?.databaseIncludeSubfolders !== undefined) {
    target.databaseIncludeSubfolders = partial.databaseIncludeSubfolders
  }
  return target
}

export function tabToNavEntry(tab: WorkspaceTabTarget): NavigationEntry {
  return {
    activeView: tab.view,
    activeDocumentId: tab.documentId,
    selectedDatabaseFolderId: tab.databaseFolderId,
    selectedDatabaseRootId: tab.databaseRootId,
    databaseShowMissingOnly: Boolean(tab.databaseShowMissingOnly),
    selectedTagId: tab.tagId,
    selectedPresetId: tab.presetId ?? null,
  }
}

export function navEntryToTabTarget(entry: NavigationEntry): WorkspaceTabTarget {
  return {
    view: entry.activeView,
    documentId: entry.activeDocumentId ?? null,
    databaseFolderId: entry.selectedDatabaseFolderId ?? null,
    databaseRootId: entry.selectedDatabaseRootId ?? null,
    databaseShowMissingOnly: Boolean(entry.databaseShowMissingOnly),
    tagId: entry.selectedTagId ?? null,
    presetId: entry.selectedPresetId ?? null,
  }
}

export function isSameNavEntry(a: NavigationEntry | undefined, b: NavigationEntry): boolean {
  if (!a) return false
  return (
    a.activeView === b.activeView &&
    a.activeDocumentId === b.activeDocumentId &&
    a.selectedDatabaseFolderId === b.selectedDatabaseFolderId &&
    a.selectedDatabaseRootId === b.selectedDatabaseRootId &&
    Boolean(a.databaseShowMissingOnly) === Boolean(b.databaseShowMissingOnly) &&
    a.selectedTagId === b.selectedTagId &&
    (a.selectedPresetId ?? null) === (b.selectedPresetId ?? null)
  )
}

function pushPaneHistory(
  pane: WorkspacePane,
  entry: NavigationEntry
): Pick<WorkspacePane, 'navHistory' | 'navHistoryIndex'> {
  const history =
    Array.isArray(pane.navHistory) && pane.navHistory.length > 0 ? pane.navHistory : [entry]
  const curIndex = Math.min(Math.max(0, pane.navHistoryIndex ?? 0), history.length - 1)
  if (isSameNavEntry(history[curIndex], entry)) {
    return { navHistory: history, navHistoryIndex: curIndex }
  }
  const sliced = history.slice(0, curIndex + 1)
  sliced.push(entry)
  const trimmed =
    sliced.length > WORKSPACE_NAV_HISTORY_MAX
      ? sliced.slice(sliced.length - WORKSPACE_NAV_HISTORY_MAX)
      : sliced
  return {
    navHistory: trimmed,
    navHistoryIndex: trimmed.length - 1,
  }
}

export function createWorkspaceTab(target?: Partial<WorkspaceTabTarget>, id?: string): WorkspaceTab {
  return {
    id: id ?? nextId('tab'),
    ...buildTabTarget(target),
  }
}

export function createWorkspacePane(
  initialTarget?: Partial<WorkspaceTabTarget>,
  paneId?: string
): WorkspacePane {
  const tab = createWorkspaceTab(initialTarget)
  return {
    id: paneId ?? nextId('pane'),
    tabs: [tab],
    activeTabId: tab.id,
    navHistory: [tabToNavEntry(tab)],
    navHistoryIndex: 0,
  }
}

export function createInitialWorkspace(initialTarget?: Partial<WorkspaceTabTarget>): WorkspaceState {
  const pane = createWorkspacePane(initialTarget ?? { view: 'editor' }, 'pane_main')
  return {
    layoutRoot: { type: 'pane', paneId: pane.id },
    panes: { [pane.id]: pane },
    activePaneId: pane.id,
  }
}

export function getPaneCount(layoutRoot: LayoutNode): number {
  if (layoutRoot.type === 'pane') return 1
  return getPaneCount(layoutRoot.first) + getPaneCount(layoutRoot.second)
}

export function getTopLeftPaneId(layoutRoot: LayoutNode): string {
  if (layoutRoot.type === 'pane') return layoutRoot.paneId
  return getTopLeftPaneId(layoutRoot.first)
}

export function listLeafPaneIds(layoutRoot: LayoutNode): string[] {
  if (layoutRoot.type === 'pane') return [layoutRoot.paneId]
  return [...listLeafPaneIds(layoutRoot.first), ...listLeafPaneIds(layoutRoot.second)]
}

export function getActiveTab(pane: WorkspacePane | undefined): WorkspaceTab | undefined {
  if (!pane || pane.tabs.length === 0) return undefined
  return pane.tabs.find((t) => t.id === pane.activeTabId) ?? pane.tabs[0]
}

export function isSameTabTarget(tab: WorkspaceTabTarget, target: WorkspaceTabTarget): boolean {
  if (tab.view !== target.view) return false
  if (target.view === 'editor') {
    return tab.documentId === target.documentId
  }
  if (target.view === 'tag_detail') {
    return tab.tagId === target.tagId
  }
  if (target.view === 'preset_detail') {
    return (tab.presetId ?? null) === (target.presetId ?? null)
  }
  if (target.view === 'database') {
    return (
      tab.databaseFolderId === target.databaseFolderId &&
      tab.databaseRootId === target.databaseRootId &&
      Boolean(tab.databaseShowMissingOnly) === Boolean(target.databaseShowMissingOnly)
    )
  }
  return true
}

export function findDocumentTabAcrossPanes(
  panes: Record<string, WorkspacePane>,
  documentId: string
): { paneId: string; tabId: string } | null {
  for (const pane of Object.values(panes)) {
    const match = pane.tabs.find((t) => t.view === 'editor' && t.documentId === documentId)
    if (match) {
      return { paneId: pane.id, tabId: match.id }
    }
  }
  return null
}

function splitNodeInTree(
  node: LayoutNode,
  targetPaneId: string,
  splitId: string,
  direction: SplitDirection,
  newPaneId: string
): LayoutNode {
  if (node.type === 'pane') {
    if (node.paneId === targetPaneId) {
      return {
        type: 'split',
        id: splitId,
        direction,
        ratio: 0.5,
        first: node,
        second: { type: 'pane', paneId: newPaneId },
      }
    }
    return node
  }
  const nextFirst = splitNodeInTree(node.first, targetPaneId, splitId, direction, newPaneId)
  const nextSecond = splitNodeInTree(node.second, targetPaneId, splitId, direction, newPaneId)
  if (nextFirst === node.first && nextSecond === node.second) return node
  return { ...node, first: nextFirst, second: nextSecond }
}

function removePaneFromTree(node: LayoutNode, targetPaneId: string): LayoutNode | null {
  if (node.type === 'pane') {
    return node.paneId === targetPaneId ? null : node
  }
  const nextFirst = removePaneFromTree(node.first, targetPaneId)
  const nextSecond = removePaneFromTree(node.second, targetPaneId)
  if (nextFirst === null) return nextSecond
  if (nextSecond === null) return nextFirst
  if (nextFirst === node.first && nextSecond === node.second) return node
  return { ...node, first: nextFirst, second: nextSecond }
}

export function setSplitRatioInTree(
  node: LayoutNode,
  splitId: string,
  ratio: number
): LayoutNode {
  if (node.type === 'pane') return node
  if (node.id === splitId) {
    const clamped = clampSplitRatio(ratio)
    if (node.ratio === clamped) return node
    return { ...node, ratio: clamped }
  }
  const nextFirst = setSplitRatioInTree(node.first, splitId, ratio)
  const nextSecond = setSplitRatioInTree(node.second, splitId, ratio)
  if (nextFirst === node.first && nextSecond === node.second) return node
  return { ...node, first: nextFirst, second: nextSecond }
}

export function normalizeWorkspaceState(
  raw: Partial<WorkspaceState> | undefined,
  fallback: Partial<WorkspaceTabTarget>,
  dbDefaults?: DatabaseViewDefaults
): WorkspaceState {
  const resolvedFallback = dbDefaults ? applyDatabaseTabDefaults(fallback, dbDefaults) : fallback
  if (!raw || !raw.layoutRoot || !raw.panes || typeof raw.panes !== 'object') {
    return createInitialWorkspace(resolvedFallback)
  }

  const normalizedPanes: Record<string, WorkspacePane> = {}
  const sanitizeNode = (node: any): LayoutNode | null => {
    if (!node || typeof node !== 'object') return null
    if (node.type === 'pane' && typeof node.paneId === 'string') {
      const rawPane = raw.panes?.[node.paneId]
      if (!rawPane || !Array.isArray(rawPane.tabs) || rawPane.tabs.length === 0) {
        return null
      }
      const tabs: WorkspaceTab[] = rawPane.tabs
        .filter((t) => t && typeof t === 'object' && typeof t.id === 'string' && typeof t.view === 'string')
        .map((t) => {
          const coerced: Partial<WorkspaceTabTarget> = { ...t, view: coerceActiveView(t.view) }
          return createWorkspaceTab(
            dbDefaults ? applyDatabaseTabDefaults(coerced, dbDefaults) : coerced,
            t.id
          )
        })
      if (tabs.length === 0) return null
      const activeTabId = tabs.some((t) => t.id === rawPane.activeTabId)
        ? rawPane.activeTabId
        : tabs[0].id
      const activeTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0]
      const navHistory =
        Array.isArray(rawPane.navHistory) && rawPane.navHistory.length > 0
          ? rawPane.navHistory
          : [tabToNavEntry(activeTab)]
      const navHistoryIndex = Math.min(
        Math.max(0, typeof rawPane.navHistoryIndex === 'number' ? rawPane.navHistoryIndex : navHistory.length - 1),
        navHistory.length - 1
      )
      normalizedPanes[node.paneId] = {
        id: node.paneId,
        tabs,
        activeTabId,
        navHistory,
        navHistoryIndex,
      }
      return { type: 'pane', paneId: node.paneId }
    }
    if (
      node.type === 'split' &&
      typeof node.id === 'string' &&
      (node.direction === 'horizontal' || node.direction === 'vertical')
    ) {
      const first = sanitizeNode(node.first)
      const second = sanitizeNode(node.second)
      if (!first) return second
      if (!second) return first
      return {
        type: 'split',
        id: node.id,
        direction: node.direction,
        ratio: clampSplitRatio(typeof node.ratio === 'number' ? node.ratio : 0.5),
        first,
        second,
      }
    }
    return null
  }

  const sanitizedRoot = sanitizeNode(raw.layoutRoot)
  if (!sanitizedRoot || Object.keys(normalizedPanes).length === 0) {
    return createInitialWorkspace(resolvedFallback)
  }

  const activePaneId =
    raw.activePaneId && normalizedPanes[raw.activePaneId]
      ? raw.activePaneId
      : getTopLeftPaneId(sanitizedRoot)

  return {
    layoutRoot: sanitizedRoot,
    panes: normalizedPanes,
    activePaneId,
  }
}

export function openTabInWorkspace(
  ws: WorkspaceState,
  rawTarget: Partial<WorkspaceTabTarget>,
  options?: { paneId?: string; forceNewTab?: boolean; replaceActiveTab?: boolean }
): { workspace: WorkspaceState; focusedExistingDocPaneId?: string } {
  const target = buildTabTarget(rawTarget)
  const targetPaneId =
    options?.paneId && ws.panes[options.paneId] ? options.paneId : ws.activePaneId

  const pane = ws.panes[targetPaneId]
  if (!pane) return { workspace: ws }

  if (options?.replaceActiveTab) {
    const activeTab = getActiveTab(pane)
    if (activeTab) {
      const replacedTab: WorkspaceTab = { id: activeTab.id, ...target }
      const nextTabs = pane.tabs.map((t) => (t.id === activeTab.id ? replacedTab : t))
      const hist = pushPaneHistory(pane, tabToNavEntry(replacedTab))
      return {
        workspace: {
          ...ws,
          activePaneId: targetPaneId,
          panes: {
            ...ws.panes,
            [targetPaneId]: {
              ...pane,
              tabs: nextTabs,
              activeTabId: replacedTab.id,
              ...hist,
            },
          },
        },
      }
    }
  }

  const matchIdx = options?.forceNewTab
    ? -1
    : pane.tabs.findIndex((t) => isSameTabTarget(t, target))

  if (matchIdx >= 0) {
    const existingTab = pane.tabs[matchIdx]
    const nextTab: WorkspaceTab =
      target.view === 'tags' && target.tagId && target.tagId !== existingTab.tagId
        ? { ...existingTab, tagId: target.tagId }
        : existingTab
    const nextTabs =
      nextTab === existingTab
        ? pane.tabs
        : pane.tabs.map((t, i) => (i === matchIdx ? nextTab : t))
    const hist = pushPaneHistory(pane, tabToNavEntry(nextTab))
    return {
      workspace: {
        ...ws,
        activePaneId: targetPaneId,
        panes: {
          ...ws.panes,
          [targetPaneId]: {
            ...pane,
            tabs: nextTabs,
            activeTabId: nextTab.id,
            ...hist,
          },
        },
      },
    }
  }

  const newTab = createWorkspaceTab(target)
  const hist = pushPaneHistory(pane, tabToNavEntry(newTab))
  return {
    workspace: {
      ...ws,
      activePaneId: targetPaneId,
      panes: {
        ...ws.panes,
        [targetPaneId]: {
          ...pane,
          tabs: [...pane.tabs, newTab],
          activeTabId: newTab.id,
          ...hist,
        },
      },
    },
  }
}

export function splitPaneInWorkspace(
  ws: WorkspaceState,
  paneId: string,
  direction: SplitDirection,
  rawTarget?: Partial<WorkspaceTabTarget>
): { workspace: WorkspaceState; newPaneId: string; focusedExistingDocPaneId?: string } {
  const sourcePane = ws.panes[paneId]
  if (!sourcePane) {
    return { workspace: ws, newPaneId: paneId }
  }

  const newPane = createWorkspacePane(rawTarget ?? { view: 'home' })
  const nextRoot = splitNodeInTree(
    ws.layoutRoot,
    paneId,
    nextId('split'),
    direction,
    newPane.id
  )
  return {
    workspace: {
      layoutRoot: nextRoot,
      panes: {
        ...ws.panes,
        [newPane.id]: newPane,
      },
      activePaneId: newPane.id,
    },
    newPaneId: newPane.id,
  }
}

export function closePaneInWorkspace(ws: WorkspaceState, paneId: string): WorkspaceState {
  if (!ws.panes[paneId]) return ws
  const paneCount = getPaneCount(ws.layoutRoot)
  if (paneCount <= 1) {
    const pane = ws.panes[paneId]
    const fallbackTab = createWorkspaceTab({ view: 'home' })
    return {
      ...ws,
      activePaneId: paneId,
      panes: {
        ...ws.panes,
        [paneId]: {
          ...pane,
          tabs: [fallbackTab],
          activeTabId: fallbackTab.id,
          navHistory: [tabToNavEntry(fallbackTab)],
          navHistoryIndex: 0,
        },
      },
    }
  }

  const nextRoot = removePaneFromTree(ws.layoutRoot, paneId)
  if (!nextRoot) return ws
  const nextPanes = { ...ws.panes }
  delete nextPanes[paneId]
  const nextActivePaneId =
    ws.activePaneId === paneId || !nextPanes[ws.activePaneId]
      ? getTopLeftPaneId(nextRoot)
      : ws.activePaneId

  return {
    layoutRoot: nextRoot,
    panes: nextPanes,
    activePaneId: nextActivePaneId,
  }
}

export function closeTabInWorkspace(
  ws: WorkspaceState,
  paneId: string,
  tabId: string
): WorkspaceState {
  const pane = ws.panes[paneId]
  if (!pane) return ws
  const idx = pane.tabs.findIndex((t) => t.id === tabId)
  if (idx === -1) return ws

  if (pane.tabs.length <= 1) {
    return closePaneInWorkspace(ws, paneId)
  }

  const nextTabs = pane.tabs.filter((t) => t.id !== tabId)
  let nextActiveTabId = pane.activeTabId
  if (pane.activeTabId === tabId) {
    const fallbackIdx = Math.min(idx, nextTabs.length - 1)
    nextActiveTabId = nextTabs[fallbackIdx].id
  }

  return {
    ...ws,
    panes: {
      ...ws.panes,
      [paneId]: {
        ...pane,
        tabs: nextTabs,
        activeTabId: nextActiveTabId,
      },
    },
  }
}

export function activateTabInWorkspace(
  ws: WorkspaceState,
  paneId: string,
  tabId: string
): WorkspaceState {
  const pane = ws.panes[paneId]
  if (!pane) return ws
  const targetTab = pane.tabs.find((t) => t.id === tabId)
  if (!targetTab) return ws
  const hist = pushPaneHistory(pane, tabToNavEntry(targetTab))
  return {
    ...ws,
    activePaneId: paneId,
    panes: {
      ...ws.panes,
      [paneId]: {
        ...pane,
        activeTabId: tabId,
        ...hist,
      },
    },
  }
}

export function moveTabInWorkspace(
  ws: WorkspaceState,
  sourcePaneId: string,
  tabId: string,
  targetPaneId: string,
  targetIndex?: number
): WorkspaceState {
  const sourcePane = ws.panes[sourcePaneId]
  const targetPane = ws.panes[targetPaneId]
  if (!sourcePane || !targetPane) return ws

  const sourceIdx = sourcePane.tabs.findIndex((t) => t.id === tabId)
  if (sourceIdx === -1) return ws
  const movingTab = sourcePane.tabs[sourceIdx]

  if (sourcePaneId === targetPaneId) {
    const nextTabs = [...sourcePane.tabs]
    nextTabs.splice(sourceIdx, 1)
    const rawIdx = typeof targetIndex === 'number' ? targetIndex : nextTabs.length
    const adjustedIdx = rawIdx > sourceIdx ? rawIdx - 1 : rawIdx
    const clampedIdx = Math.max(0, Math.min(nextTabs.length, adjustedIdx))
    nextTabs.splice(clampedIdx, 0, movingTab)
    return {
      ...ws,
      activePaneId: targetPaneId,
      panes: {
        ...ws.panes,
        [targetPaneId]: {
          ...sourcePane,
          tabs: nextTabs,
          activeTabId: movingTab.id,
        },
      },
    }
  }

  // Moving across different panes
  const nextTargetTabs = [...targetPane.tabs]
  const clampedTargetIdx =
    typeof targetIndex === 'number'
      ? Math.max(0, Math.min(nextTargetTabs.length, targetIndex))
      : nextTargetTabs.length
  nextTargetTabs.splice(clampedTargetIdx, 0, movingTab)
  const targetHist = pushPaneHistory(targetPane, tabToNavEntry(movingTab))

  const nextPanes: Record<string, WorkspacePane> = {
    ...ws.panes,
    [targetPaneId]: {
      ...targetPane,
      tabs: nextTargetTabs,
      activeTabId: movingTab.id,
      ...targetHist,
    },
  }

  let nextRoot = ws.layoutRoot
  if (sourcePane.tabs.length <= 1) {
    const collapsed = removePaneFromTree(ws.layoutRoot, sourcePaneId)
    if (!collapsed) return ws
    nextRoot = collapsed
    delete nextPanes[sourcePaneId]
  } else {
    const remaining = sourcePane.tabs.filter((t) => t.id !== tabId)
    const nextSourceActiveId = remaining.some((t) => t.id === sourcePane.activeTabId)
      ? sourcePane.activeTabId
      : remaining[Math.min(sourceIdx, remaining.length - 1)].id
    nextPanes[sourcePaneId] = {
      ...sourcePane,
      tabs: remaining,
      activeTabId: nextSourceActiveId,
    }
  }

  return {
    layoutRoot: nextRoot,
    panes: nextPanes,
    activePaneId: targetPaneId,
  }
}

export function updatePaneTabTarget(
  ws: WorkspaceState,
  paneId: string,
  tabId: string,
  patch: Partial<WorkspaceTabTarget>
): WorkspaceState {
  const pane = ws.panes[paneId]
  if (!pane) return ws
  const idx = pane.tabs.findIndex((t) => t.id === tabId)
  if (idx === -1) return ws

  const prevTab = pane.tabs[idx]
  const nextTab: WorkspaceTab = {
    ...prevTab,
    ...patch,
  }
  const nextTabs = pane.tabs.map((t, i) => (i === idx ? nextTab : t))
  const hist = pushPaneHistory(pane, tabToNavEntry(nextTab))

  return {
    ...ws,
    panes: {
      ...ws.panes,
      [paneId]: {
        ...pane,
        tabs: nextTabs,
        ...hist,
      },
    },
  }
}

export function navigatePaneHistory(
  ws: WorkspaceState,
  paneId: string,
  delta: -1 | 1
): WorkspaceState {
  const pane = ws.panes[paneId]
  if (!pane || !Array.isArray(pane.navHistory) || pane.navHistory.length === 0) return ws
  const nextIndex = pane.navHistoryIndex + delta
  if (nextIndex < 0 || nextIndex >= pane.navHistory.length) return ws

  const entry = pane.navHistory[nextIndex]
  if (!entry) return ws
  const target = navEntryToTabTarget(entry)

  // Prefer matching existing tab inside this pane; otherwise update active tab
  const matchTab = pane.tabs.find((t) => isSameTabTarget(t, target))
  if (matchTab) {
    return {
      ...ws,
      activePaneId: paneId,
      panes: {
        ...ws.panes,
        [paneId]: {
          ...pane,
          activeTabId: matchTab.id,
          navHistoryIndex: nextIndex,
        },
      },
    }
  }

  // Guard against duplicating a document already open in another pane
  if (target.view === 'editor' && target.documentId) {
    const other = findDocumentTabAcrossPanes(ws.panes, target.documentId)
    if (other && other.paneId !== paneId) {
      const otherPane = ws.panes[other.paneId]
      return {
        ...ws,
        activePaneId: other.paneId,
        panes: {
          ...ws.panes,
          [paneId]: {
            ...pane,
            navHistoryIndex: nextIndex,
          },
          [other.paneId]: {
            ...otherPane,
            activeTabId: other.tabId,
          },
        },
      }
    }
  }

  const activeTab = getActiveTab(pane)
  if (!activeTab) return ws
  const updatedTab: WorkspaceTab = {
    id: activeTab.id,
    ...preserveDatabaseViewFields(activeTab, target),
  }
  return {
    ...ws,
    activePaneId: paneId,
    panes: {
      ...ws.panes,
      [paneId]: {
        ...pane,
        tabs: pane.tabs.map((t) => (t.id === activeTab.id ? updatedTab : t)),
        activeTabId: activeTab.id,
        navHistoryIndex: nextIndex,
      },
    },
  }
}

export function removeDocumentFromWorkspace(
  ws: WorkspaceState,
  docId: string,
  fallbackDocId: string | null
): WorkspaceState {
  let nextWs = ws
  const entries = Object.values(ws.panes)
  for (const pane of entries) {
    for (const tab of pane.tabs) {
      if (tab.view === 'editor' && tab.documentId === docId) {
        if (pane.tabs.length > 1 || getPaneCount(nextWs.layoutRoot) > 1) {
          nextWs = closeTabInWorkspace(nextWs, pane.id, tab.id)
        } else {
          nextWs = updatePaneTabTarget(nextWs, pane.id, tab.id, {
            view: 'editor',
            documentId: fallbackDocId,
          })
        }
      }
    }
  }
  return nextWs
}
