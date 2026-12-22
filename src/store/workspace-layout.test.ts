import { describe, it, expect } from 'vitest'
import {
  activateTabInWorkspace,
  closePaneInWorkspace,
  closeTabInWorkspace,
  createInitialWorkspace,
  getActiveTab,
  getPaneCount,
  getTopLeftPaneId,
  listLeafPaneIds,
  moveTabInWorkspace,
  navigatePaneHistory,
  normalizeWorkspaceState,
  openTabInWorkspace,
  removeDocumentFromWorkspace,
  setSplitRatioInTree,
  splitPaneInWorkspace,
  updatePaneTabTarget,
} from './workspace-layout'
import { useAppStore } from './useAppStore'

describe('workspace-layout', () => {
  it('follows jump-or-open semantics within a pane', () => {
    let ws = createInitialWorkspace({ view: 'editor', documentId: 'doc_1' })
    const mainPaneId = ws.activePaneId

    // Open doc_2 -> new tab
    ws = openTabInWorkspace(ws, { view: 'editor', documentId: 'doc_2' }).workspace
    expect(ws.panes[mainPaneId].tabs).toHaveLength(2)
    expect(getActiveTab(ws.panes[mainPaneId])?.documentId).toBe('doc_2')

    // Re-open doc_1 -> jumps to existing tab instead of duplicating
    ws = openTabInWorkspace(ws, { view: 'editor', documentId: 'doc_1' }).workspace
    expect(ws.panes[mainPaneId].tabs).toHaveLength(2)
    expect(getActiveTab(ws.panes[mainPaneId])?.documentId).toBe('doc_1')

    // Database tabs with different folders open separately; same folder reuses tab
    ws = openTabInWorkspace(ws, {
      view: 'database',
      databaseFolderId: 'f_1',
      databaseRootId: 'root_1',
    }).workspace
    ws = openTabInWorkspace(ws, {
      view: 'database',
      databaseFolderId: 'f_2',
      databaseRootId: 'root_1',
    }).workspace
    ws = openTabInWorkspace(ws, {
      view: 'database',
      databaseFolderId: 'f_1',
      databaseRootId: 'root_1',
    }).workspace
    expect(ws.panes[mainPaneId].tabs).toHaveLength(4)
    expect(getActiveTab(ws.panes[mainPaneId])?.databaseFolderId).toBe('f_1')
  })

  it('allows same-document dual-open across panes', () => {
    let ws = createInitialWorkspace({ view: 'editor', documentId: 'doc_a' })
    const pane1 = ws.activePaneId

    const splitRes = splitPaneInWorkspace(ws, pane1, 'horizontal', {
      view: 'database',
      databaseFolderId: null,
      databaseRootId: null,
    })
    ws = splitRes.workspace
    const pane2 = splitRes.newPaneId
    expect(getPaneCount(ws.layoutRoot)).toBe(2)
    expect(ws.activePaneId).toBe(pane2)

    // Opening doc_a in pane2 now succeeds for real-time dual-open
    const openRes = openTabInWorkspace(ws, { view: 'editor', documentId: 'doc_a' }, { paneId: pane2 })
    expect(openRes.focusedExistingDocPaneId).toBeUndefined()
    expect(openRes.workspace.activePaneId).toBe(pane2)
    expect(openRes.workspace.panes[pane2].tabs.some((t) => t.documentId === 'doc_a')).toBe(true)

    // Splitting pane2 with doc_a creates a 3rd pane with doc_a open
    const splitDup = splitPaneInWorkspace(openRes.workspace, pane2, 'vertical', {
      view: 'editor',
      documentId: 'doc_a',
    })
    expect(splitDup.focusedExistingDocPaneId).toBeUndefined()
    expect(getPaneCount(splitDup.workspace.layoutRoot)).toBe(3)
    expect(
      splitDup.workspace.panes[splitDup.newPaneId].tabs.some((t) => t.documentId === 'doc_a')
    ).toBe(true)
  })

  it('supports arbitrary nested horizontal & vertical splits and auto-collapses on close', () => {
    let ws = createInitialWorkspace({ view: 'editor', documentId: 'doc_1' })
    const p1 = ws.activePaneId

    const s1 = splitPaneInWorkspace(ws, p1, 'horizontal', { view: 'database' })
    ws = s1.workspace
    const p2 = s1.newPaneId

    const s2 = splitPaneInWorkspace(ws, p2, 'vertical', { view: 'tags' })
    ws = s2.workspace
    const p3 = s2.newPaneId

    expect(getPaneCount(ws.layoutRoot)).toBe(3)
    expect(listLeafPaneIds(ws.layoutRoot)).toEqual([p1, p2, p3])
    expect(getTopLeftPaneId(ws.layoutRoot)).toBe(p1)

    // Closing last tab of p3 collapses the vertical split back to [p1, p2]
    const p3TabId = ws.panes[p3].tabs[0].id
    ws = closeTabInWorkspace(ws, p3, p3TabId)
    expect(getPaneCount(ws.layoutRoot)).toBe(2)
    expect(ws.panes[p3]).toBeUndefined()
    expect(ws.activePaneId).toBe(p1)

    // Closing p1 promotes p2 to root and top-left pane
    ws = closePaneInWorkspace(ws, p1)
    expect(getPaneCount(ws.layoutRoot)).toBe(1)
    expect(getTopLeftPaneId(ws.layoutRoot)).toBe(p2)
    expect(ws.activePaneId).toBe(p2)

    // Closing the sole remaining tab falls back to 'home' instead of emptying workspace
    const p2OnlyTabId = ws.panes[p2].tabs[0].id
    ws = closeTabInWorkspace(ws, p2, p2OnlyTabId)
    expect(getPaneCount(ws.layoutRoot)).toBe(1)
    expect(getActiveTab(ws.panes[p2])?.view).toBe('home')
  })

  it('clamps split ratios between 0.15 and 0.85', () => {
    let ws = createInitialWorkspace({ view: 'home' })
    const p1 = ws.activePaneId
    ws = splitPaneInWorkspace(ws, p1, 'horizontal', { view: 'search' }).workspace
    const splitNode = ws.layoutRoot
    expect(splitNode.type).toBe('split')
    if (splitNode.type !== 'split') return

    const low = setSplitRatioInTree(splitNode, splitNode.id, 0.02)
    expect(low.type === 'split' && low.ratio).toBe(0.15)

    const high = setSplitRatioInTree(splitNode, splitNode.id, 0.99)
    expect(high.type === 'split' && high.ratio).toBe(0.85)

    const mid = setSplitRatioInTree(splitNode, splitNode.id, 0.35)
    expect(mid.type === 'split' && mid.ratio).toBe(0.35)
  })

  it('reorders tabs within a pane and moves tabs across panes (collapsing empty source pane)', () => {
    let ws = createInitialWorkspace({ view: 'home' })
    const p1 = ws.activePaneId
    ws = openTabInWorkspace(ws, { view: 'tags' }, { paneId: p1 }).workspace
    ws = openTabInWorkspace(ws, { view: 'search' }, { paneId: p1 }).workspace

    const [tHome, tTags, tSearch] = ws.panes[p1].tabs
    // Move search before home
    ws = moveTabInWorkspace(ws, p1, tSearch.id, p1, 0)
    expect(ws.panes[p1].tabs.map((t) => t.id)).toEqual([tSearch.id, tHome.id, tTags.id])

    // Split p1 -> p2 (single tab: calendar), then drag calendar into p1 -> collapses p2
    const s = splitPaneInWorkspace(ws, p1, 'horizontal', { view: 'calendar' })
    ws = s.workspace
    const p2 = s.newPaneId
    const tCalendar = ws.panes[p2].tabs[0]
    expect(getPaneCount(ws.layoutRoot)).toBe(2)

    ws = moveTabInWorkspace(ws, p2, tCalendar.id, p1, 1)
    expect(getPaneCount(ws.layoutRoot)).toBe(1)
    expect(ws.panes[p2]).toBeUndefined()
    expect(ws.panes[p1].tabs.map((t) => t.id)).toEqual([tSearch.id, tCalendar.id, tHome.id, tTags.id])
    expect(ws.panes[p1].activeTabId).toBe(tCalendar.id)
  })

  it('maintains independent back/forward navigation history per pane', () => {
    let ws = createInitialWorkspace({ view: 'home' })
    const p1 = ws.activePaneId
    ws = openTabInWorkspace(ws, { view: 'tags' }, { paneId: p1 }).workspace

    const s = splitPaneInWorkspace(ws, p1, 'horizontal', { view: 'search' })
    ws = s.workspace
    const p2 = s.newPaneId
    ws = openTabInWorkspace(ws, { view: 'calendar' }, { paneId: p2 }).workspace

    // Go back inside p1 only -> p2 stays on calendar
    ws = navigatePaneHistory(ws, p1, -1)
    expect(getActiveTab(ws.panes[p1])?.view).toBe('home')
    expect(getActiveTab(ws.panes[p2])?.view).toBe('calendar')

    // Go forward inside p1
    ws = navigatePaneHistory(ws, p1, 1)
    expect(getActiveTab(ws.panes[p1])?.view).toBe('tags')

    // Update database tab state inside p2 records history
    ws = openTabInWorkspace(ws, { view: 'database', databaseFolderId: 'f_1' }, { paneId: p2 }).workspace
    const dbTabId = ws.panes[p2].activeTabId
    ws = updatePaneTabTarget(ws, p2, dbTabId, { databaseFolderId: 'f_2' })
    expect(getActiveTab(ws.panes[p2])?.databaseFolderId).toBe('f_2')

    ws = navigatePaneHistory(ws, p2, -1)
    expect(getActiveTab(ws.panes[p2])?.databaseFolderId).toBe('f_1')
  })

  it('safely migrates legacy persisted state without layoutRoot/panes and removes deleted documents', () => {
    const migrated = normalizeWorkspaceState(undefined, {
      view: 'editor',
      documentId: 'legacy_doc',
    })
    expect(getPaneCount(migrated.layoutRoot)).toBe(1)
    const activeTab = getActiveTab(migrated.panes[migrated.activePaneId])
    expect(activeTab?.view).toBe('editor')
    expect(activeTab?.documentId).toBe('legacy_doc')

    // Broken split tree referencing missing pane repairs itself
    const repaired = normalizeWorkspaceState(
      {
        layoutRoot: {
          type: 'split',
          id: 'sp_broken',
          direction: 'horizontal',
          ratio: 0.5,
          first: { type: 'pane', paneId: 'missing_pane' },
          second: { type: 'pane', paneId: migrated.activePaneId },
        },
        panes: migrated.panes,
        activePaneId: 'missing_pane',
      },
      { view: 'home' }
    )
    expect(getPaneCount(repaired.layoutRoot)).toBe(1)
    expect(repaired.activePaneId).toBe(migrated.activePaneId)

    // Removing sole doc replaces with fallbackDocId
    const cleaned = removeDocumentFromWorkspace(repaired, 'legacy_doc', 'fallback_doc')
    expect(getActiveTab(cleaned.panes[cleaned.activePaneId])?.documentId).toBe('fallback_doc')

    // Activate tab updates activePaneId
    const activated = activateTabInWorkspace(
      cleaned,
      cleaned.activePaneId,
      cleaned.panes[cleaned.activePaneId].tabs[0].id
    )
    expect(activated.activePaneId).toBe(cleaned.activePaneId)
  })

  it('replaces the active tab when replaceActiveTab is true and opens a new tab when forceNewTab is true', () => {
    let ws = createInitialWorkspace({ view: 'editor', documentId: 'doc_1' })
    const p1 = ws.activePaneId

    // Replace active tab with doc_2 -> still 1 tab
    ws = openTabInWorkspace(ws, { view: 'editor', documentId: 'doc_2' }, { replaceActiveTab: true }).workspace
    expect(ws.panes[p1].tabs).toHaveLength(1)
    expect(getActiveTab(ws.panes[p1])?.documentId).toBe('doc_2')

    // Replace active tab with tags -> still 1 tab
    ws = openTabInWorkspace(ws, { view: 'tags' }, { replaceActiveTab: true }).workspace
    expect(ws.panes[p1].tabs).toHaveLength(1)
    expect(getActiveTab(ws.panes[p1])?.view).toBe('tags')

    // Open doc_3 in a new tab -> 2 tabs
    ws = openTabInWorkspace(ws, { view: 'editor', documentId: 'doc_3' }, { forceNewTab: true }).workspace
    expect(ws.panes[p1].tabs).toHaveLength(2)
    expect(getActiveTab(ws.panes[p1])?.documentId).toBe('doc_3')

    // Replacing active tab with a different view only replaces active tab, keeps tab 1 intact
    ws = openTabInWorkspace(ws, { view: 'search' }, { replaceActiveTab: true }).workspace
    expect(ws.panes[p1].tabs).toHaveLength(2)
    expect(ws.panes[p1].tabs[0].view).toBe('tags')
    expect(ws.panes[p1].tabs[1].view).toBe('search')

    // Split with doc_4 and replaceActiveTab to doc_4 in p1 -> allowed in dual-open mode
    const splitRes = splitPaneInWorkspace(ws, p1, 'horizontal', { view: 'editor', documentId: 'doc_4' })
    ws = splitRes.workspace
    const dupRes = openTabInWorkspace(
      ws,
      { view: 'editor', documentId: 'doc_4' },
      { paneId: p1, replaceActiveTab: true }
    )
    expect(dupRes.focusedExistingDocPaneId).toBeUndefined()
    expect(dupRes.workspace.activePaneId).toBe(p1)
    expect(getActiveTab(dupRes.workspace.panes[p1])?.documentId).toBe('doc_4')
  })

  it('coerces removed or unknown persisted views (like legacy "test", "tiptap", "gallery") to "home"', () => {
    const normalized = normalizeWorkspaceState(
      {
        layoutRoot: { type: 'pane', paneId: 'pane_legacy' },
        panes: {
          pane_legacy: {
            id: 'pane_legacy',
            tabs: [
              {
                id: 'tab_test',
                view: 'test' as any,
                documentId: null,
                databaseFolderId: null,
                databaseRootId: null,
                databaseShowMissingOnly: false,
                tagId: null,
              },
              {
                id: 'tab_tiptap',
                view: 'tiptap' as any,
                documentId: null,
                databaseFolderId: null,
                databaseRootId: null,
                databaseShowMissingOnly: false,
                tagId: null,
              },
              {
                id: 'tab_gallery',
                view: 'gallery' as any,
                documentId: null,
                databaseFolderId: null,
                databaseRootId: null,
                databaseShowMissingOnly: false,
                tagId: null,
              },
            ],
            activeTabId: 'tab_test',
            navHistory: [],
            navHistoryIndex: 0,
          },
        },
        activePaneId: 'pane_legacy',
      },
      { view: 'home' }
    )
    expect(normalized.panes.pane_legacy.tabs.map((t) => t.view)).toEqual(['home', 'home', 'home'])
  })

  it('keeps database view mode, scope, sort, zoom, and subfolder settings independent per tab/pane without polluting navHistory', () => {
    const dbDefaults = {
      databaseViewMode: 'masonry' as const,
      databaseEntityScope: 'assets' as const,
      databaseSortBy: 'updated_at' as const,
      databaseSortOrder: 'desc' as const,
      databaseZoomSize: 210,
      databaseIncludeSubfolders: true,
    }

    // Legacy persisted database tabs missing per-tab fields are safely backfilled from defaults
    const normalized = normalizeWorkspaceState(
      {
        layoutRoot: {
          type: 'split',
          id: 'sp_db',
          direction: 'horizontal',
          ratio: 0.5,
          first: { type: 'pane', paneId: 'pane_left' },
          second: { type: 'pane', paneId: 'pane_right' },
        },
        panes: {
          pane_left: {
            id: 'pane_left',
            tabs: [
              {
                id: 'tab_left',
                view: 'database',
                documentId: null,
                databaseFolderId: 'f_a',
                databaseRootId: 'root_1',
                databaseShowMissingOnly: false,
                tagId: null,
              },
            ],
            activeTabId: 'tab_left',
            navHistory: [],
            navHistoryIndex: 0,
          },
          pane_right: {
            id: 'pane_right',
            tabs: [
              {
                id: 'tab_right',
                view: 'database',
                documentId: null,
                databaseFolderId: 'f_b',
                databaseRootId: 'root_1',
                databaseShowMissingOnly: false,
                tagId: null,
              },
            ],
            activeTabId: 'tab_right',
            navHistory: [],
            navHistoryIndex: 0,
          },
        },
        activePaneId: 'pane_left',
      },
      { view: 'home' },
      dbDefaults
    )

    useAppStore.setState({
      layoutRoot: normalized.layoutRoot,
      panes: normalized.panes,
      activePaneId: 'pane_left',
      ...dbDefaults,
    })

    // Update left pane database view settings
    const leftHistoryLenBefore = useAppStore.getState().panes.pane_left.navHistory.length
    useAppStore.getState().updateTabState('pane_left', 'tab_left', {
      databaseViewMode: 'table',
      databaseEntityScope: 'documents',
      databaseSortBy: 'original_name',
      databaseSortOrder: 'asc',
      databaseZoomSize: 320,
      databaseIncludeSubfolders: false,
    })

    // Left pane updates; right pane remains completely isolated at its own snapshot
    const stateAfterLeft = useAppStore.getState()
    const leftTab = getActiveTab(stateAfterLeft.panes.pane_left)!
    const rightTab = getActiveTab(stateAfterLeft.panes.pane_right)!
    expect(leftTab.databaseViewMode).toBe('table')
    expect(leftTab.databaseEntityScope).toBe('documents')
    expect(leftTab.databaseSortBy).toBe('original_name')
    expect(leftTab.databaseSortOrder).toBe('asc')
    expect(leftTab.databaseZoomSize).toBe(320)
    expect(leftTab.databaseIncludeSubfolders).toBe(false)

    expect(rightTab.databaseViewMode).toBe('masonry')
    expect(rightTab.databaseEntityScope).toBe('assets')
    expect(rightTab.databaseSortBy).toBe('updated_at')
    expect(rightTab.databaseSortOrder).toBe('desc')
    expect(rightTab.databaseZoomSize).toBe(210)
    expect(rightTab.databaseIncludeSubfolders).toBe(true)

    // Changing zoom/sort/viewMode must NOT push extra entries into navHistory
    expect(stateAfterLeft.panes.pane_left.navHistory.length).toBe(leftHistoryLenBefore)

    // Using store setter while right pane is active updates ONLY right pane
    useAppStore.getState().setActivePaneId('pane_right')
    useAppStore.getState().setDatabaseViewMode('grid')
    useAppStore.getState().setDatabaseZoomSize(150)

    const finalState = useAppStore.getState()
    expect(getActiveTab(finalState.panes.pane_right)?.databaseViewMode).toBe('grid')
    expect(getActiveTab(finalState.panes.pane_right)?.databaseZoomSize).toBe(150)
    expect(getActiveTab(finalState.panes.pane_left)?.databaseViewMode).toBe('table')
    expect(getActiveTab(finalState.panes.pane_left)?.databaseZoomSize).toBe(320)
  })
})
