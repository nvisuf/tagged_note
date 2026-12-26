import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { ContextMenuProvider } from '../../components/ui/context-menu'
import { wrapSyncRepoAsAsync } from '../../db/rpc-client'
import type { AppRepositories } from '../../db/database-service'
import { createSqliteAdapter } from '../../db/sqlite-adapter'
import { DocumentRepository } from '../../db/repositories/document-repo'
import { BlockRepository } from '../../db/repositories/block-repo'
import { TagRepository } from '../../db/repositories/tag-repo'
import { QueryRepository } from '../../db/repositories/query-repo'
import { AssetRepository } from '../../db/repositories/asset-repo'
import { FolderRepository } from '../../db/repositories/folder-repo'
import { StorageRootRepository } from '../../db/repositories/storage-root-repo'
import { TagSchemaCache } from '../../services/tag-schema-cache'
import { useAppStore } from '../../store/useAppStore'
import { createInitialWorkspace, listLeafPaneIds } from '../../store/workspace-layout'
import { PaneTabBar } from '../../components/layout/PaneTabBar'
import { getCroppedImageStyle, resolveEffectiveAppearance } from '../../utils/tag-appearance'
import { createTempEntityUid } from '../../utils/tag-uid'
import { AssetImagePickerDialog } from './TagSystemPrimitives'
import { TagLibraryView } from './TagLibraryView'
import { TagDetailView } from './TagDetailView'
import { PresetDetailView } from './PresetDetailView'

function resetWorkspace(initialView: 'tags' | 'tag_detail' | 'preset_detail' = 'tags') {
  const ws = createInitialWorkspace({ view: initialView })
  useAppStore.setState({
    layoutRoot: ws.layoutRoot,
    panes: ws.panes,
    activePaneId: ws.activePaneId,
    activeView: initialView,
    tagLibraryPinnedFilters: [],
    tagDataVersion: 0,
  })
}

describe('Tag System v2 (TagLibraryView, TagDetailView, PresetDetailView & Split Linking)', () => {
  let tagRepo: TagRepository
  let queryRepo: QueryRepository
  let docRepo: DocumentRepository
  let blockRepo: BlockRepository
  let assetRepo: AssetRepository
  let folderRepo: FolderRepository
  let storageRootRepo: StorageRootRepository
  let cache: TagSchemaCache

  beforeEach(async () => {
    const db = await createSqliteAdapter({ inMemory: true })
    docRepo = new DocumentRepository(db)
    blockRepo = new BlockRepository(db)
    tagRepo = new TagRepository(db)
    assetRepo = new AssetRepository(db)
    folderRepo = new FolderRepository(db)
    storageRootRepo = new StorageRootRepository(db)
    cache = new TagSchemaCache(db)
    tagRepo.setOnSchemaChange(() => cache.reload())
    queryRepo = new QueryRepository(db, cache)

    if (!storageRootRepo.getStorageRoot('root_local_managed')) {
      storageRootRepo.createStorageRoot({
        id: 'root_local_managed',
        name: 'Local',
        root_type: 'local_managed',
        volume_marker: 'local',
        last_mount_path: 'C:/mock',
      })
    }

    // Seed taxonomy & TypeTag data
    tagRepo.createTag({
      id: 'tag_char',
      name: '人物',
      icon: '👤',
      description: '角色类型模板',
      instance_ui_json: JSON.stringify({ shape: 'poster', size: 'lg', defaultBadgeColor: '#ef4444' }),
    })
    tagRepo.createTag({ id: 'tag_dmc', name: 'DMC', icon: '⚔️', description: '鬼泣系列' })
    tagRepo.createTag({ id: 'tag_dante', name: '但丁', icon: '🔥', aliases: ['Dante'], description: '系列主角' })
    tagRepo.addParentTag('tag_dante', 'tag_dmc')

    const propCv = tagRepo.createProperty({ id: 'prop_cv', name: '声优', type: 'text' })
    tagRepo.attachPropertyToTag('tag_char', propCv.id)

    const propFranchise = tagRepo.createProperty({ id: 'prop_franchise', name: 'dmc franchise', type: 'select' })
    tagRepo.attachPropertyToTag('tag_dmc', propFranchise.id)

    tagRepo.setEntityTagInstances('tag', 'tag_dante', [
      { entity_type: 'tag', entity_id: 'tag_dante', tag_id: 'tag_char', instance_id: '', is_primary: 1 },
    ])

    const dmc1 = tagRepo.createTagPreset({
      id: 'preset_dmc1',
      tag_id: 'tag_dmc',
      name: 'dmc1',
      description: '初代鬼泣预设',
      aliases: ['鬼泣1'],
      preset_values: { [propFranchise.id]: '1' },
    })
    const p1d = tagRepo.createTagPreset({
      id: 'preset_1d',
      tag_id: 'tag_dante',
      name: '1D',
      description: '初代但丁形态',
      preset_values: { [propFranchise.id]: '1' },
    })

    docRepo.createDocument({ id: 'd1', title: 'DMC 笔记' })
    blockRepo.createBlock({ id: 'b_dmc1', document_id: 'd1', content_json: '{}', content_text: 'DMC1 城堡关卡', sort_order: 'a0' })
    blockRepo.createBlock({ id: 'b_1d', document_id: 'd1', content_json: '{}', content_text: '1D 魔人化分析', sort_order: 'a1' })

    tagRepo.setEntityTagInstances('block', 'b_dmc1', [{ tag_id: 'tag_dmc', instance_id: '', preset_id: dmc1.id }])
    tagRepo.setEntityTagValue({
      entity_type: 'block',
      entity_id: 'b_dmc1',
      tag_id: 'tag_dmc',
      property_id: propFranchise.id,
      val_json: JSON.stringify('1'),
    })
    tagRepo.setEntityTagInstances('block', 'b_1d', [{ tag_id: 'tag_dante', instance_id: '', preset_id: p1d.id }])
    tagRepo.setEntityTagValue({
      entity_type: 'block',
      entity_id: 'b_1d',
      tag_id: 'tag_dante',
      property_id: propFranchise.id,
      val_json: JSON.stringify('1'),
    })

    resetWorkspace('tags')
  })

  it('switches across all 4 library view modes, pins/removes filter tags via TagAutocompleteModal, removes link toggle, and creates a blank tag in-place', async () => {
    render(<TagLibraryView paneId="pane_main" tagRepo={tagRepo} />)

    expect(await screen.findByTestId('library-mode-cards')).toBeInTheDocument()
    expect(screen.queryByTestId('tag-library-link-toggle')).toBeNull()
    expect(screen.getByText('但丁')).toBeInTheDocument()
    expect(screen.getByText('dmc1')).toBeInTheDocument()

    // Switch to TagBadge, List, Details
    fireEvent.click(screen.getByTestId('library-view-badges'))
    expect(screen.getByTestId('library-mode-badges')).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('library-view-list'))
    expect(screen.getByTestId('library-mode-list')).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('library-view-details'))
    expect(screen.getByTestId('library-mode-details')).toBeInTheDocument()

    // Add filter tag (人物) via unified TagAutocompleteModal
    fireEvent.click(screen.getByTestId('add-filter-tag-btn'))
    fireEvent.click(await screen.findByTestId('select-tag-tag_char'))
    expect(screen.getByTestId('pinned-filter-tag_char')).toBeInTheDocument()
    const detailsTable = screen.getByTestId('library-mode-details')
    expect(detailsTable.textContent).toContain('tag_dante')
    expect(detailsTable.textContent).not.toContain('tag_dmc')

    // Remove pinned filter
    fireEvent.click(screen.getByTestId('remove-pinned-filter-tag_char'))
    expect(screen.queryByTestId('pinned-filter-tag_char')).not.toBeInTheDocument()
    await waitFor(() => {
      expect(screen.getByTestId('library-mode-details').textContent).toContain('tag_dmc')
    })

    // Create blank tag -> opens in-place in the single pane with temp UID (no hardcoded icon)
    fireEvent.click(screen.getByTestId('tag-library-create-btn'))
    await waitFor(() => {
      const st = useAppStore.getState()
      const leaves = listLeafPaneIds(st.layoutRoot)
      expect(leaves).toHaveLength(1)
      const mainPane = st.panes[leaves[0]]
      expect(mainPane.tabs).toHaveLength(1)
      expect(mainPane.tabs[0].view).toBe('tag_detail')
      const created = tagRepo.getTag(mainPane.tabs[0].tagId!)
      expect(created).not.toBeNull()
      expect(created!.id.startsWith('tag_tmp_')).toBe(true)
      expect(created!.icon).toBeUndefined()
    })
  })

  it('opens merge and demote modals from TagDetailView banner dropdown without triggering banner image picker', async () => {
    const pane = useAppStore.getState().panes['pane_main']
    render(
      <ContextMenuProvider>
        <TagDetailView
          paneId="pane_main"
          tabId={pane.activeTabId}
          tagId="tag_dante"
          tagRepo={tagRepo}
          queryRepo={queryRepo}
          tagSchemaCache={cache}
        />
      </ContextMenuProvider>
    )

    const openMoreMenu = () => {
      moreBtn.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }))
      moreBtn.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, cancelable: true, button: 0 }))
      fireEvent.click(moreBtn)
    }

    const moreBtn = await screen.findByTestId('tag-detail-more-btn')
    openMoreMenu()
    const mergeItem = await screen.findByTestId('tag-detail-merge-item')
    fireEvent.click(mergeItem)

    expect(await screen.findByTestId('merge-tag-modal')).toBeInTheDocument()
    expect(screen.queryByTestId('asset-image-picker-dialog')).toBeNull()

    // Close merge modal and test demote item
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    await waitFor(() => {
      expect(screen.queryByTestId('merge-tag-modal')).toBeNull()
    })

    openMoreMenu()
    const demoteItem = await screen.findByTestId('tag-detail-demote-item')
    fireEvent.click(demoteItem)

    expect(await screen.findByTestId('demote-tag-modal')).toBeInTheDocument()
    expect(screen.queryByTestId('asset-image-picker-dialog')).toBeNull()
  })

  it('supports in-place click, middle-click new tab, right-click split/merge/demote, and multi-select batch merge/demote in TagLibraryView', async () => {
    tagRepo.createTag({ id: 'tag_extra_a', name: '甲标签' })
    tagRepo.createTag({ id: 'tag_extra_b', name: '乙标签' })
    tagRepo.createTag({ id: 'tag_extra_c', name: '丙标签' })
    tagRepo.createTag({ id: 'tag_extra_d', name: '丁标签' })

    const { unmount } = render(
      <ContextMenuProvider>
        <TagLibraryView paneId="pane_main" tagRepo={tagRepo} />
      </ContextMenuProvider>
    )

    // 1. Default click opens in-place (1 pane, 1 tab)
    const danteCard = await screen.findByTestId('library-card-tag_dante')
    fireEvent.click(danteCard)
    await waitFor(() => {
      const st = useAppStore.getState()
      expect(listLeafPaneIds(st.layoutRoot)).toHaveLength(1)
      expect(st.panes['pane_main'].tabs).toHaveLength(1)
      expect(st.panes['pane_main'].tabs[0].view).toBe('tag_detail')
      expect(st.panes['pane_main'].tabs[0].tagId).toBe('tag_dante')
    })

    // 2. Reset and middle-click opens in a new tab in the same pane
    resetWorkspace('tags')
    const danteCard2 = await screen.findByTestId('library-card-tag_dante')
    fireEvent.mouseDown(danteCard2, { button: 1 })
    fireEvent(
      danteCard2,
      new MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true })
    )
    await waitFor(() => {
      const st = useAppStore.getState()
      expect(listLeafPaneIds(st.layoutRoot)).toHaveLength(1)
      expect(st.panes['pane_main'].tabs).toHaveLength(2)
      expect(st.panes['pane_main'].tabs[1].view).toBe('tag_detail')
      expect(st.panes['pane_main'].tabs[1].tagId).toBe('tag_dante')
    })

    // 3. Right-click -> 向右分屏打开 splits into 2 panes
    resetWorkspace('tags')
    fireEvent.contextMenu(await screen.findByTestId('library-card-tag_dante'))
    fireEvent.click(await screen.findByText('向右分屏打开'))
    await waitFor(() => {
      const st = useAppStore.getState()
      const leaves = listLeafPaneIds(st.layoutRoot)
      expect(leaves).toHaveLength(2)
      expect(st.panes[leaves[1]].tabs[0].view).toBe('tag_detail')
      expect(st.panes[leaves[1]].tabs[0].tagId).toBe('tag_dante')
    })

    // 4. Multi-select 2 tags -> right-click one selected card -> batch merge into tag_dmc
    resetWorkspace('tags')
    fireEvent.click(screen.getByTestId('tag-library-multiselect-toggle'))
    fireEvent.click(await screen.findByTestId('library-card-tag_extra_a'))
    fireEvent.click(screen.getByTestId('library-card-tag_extra_b'))
    fireEvent.contextMenu(screen.getByTestId('library-card-tag_extra_a'))
    fireEvent.click(await screen.findByText('合并到其他标签 (2 个标签)'))
    expect(await screen.findByTestId('merge-tag-modal')).toBeInTheDocument()
    expect(screen.getByTestId('merge-source-list')).toHaveTextContent('甲标签')
    expect(screen.getByTestId('merge-source-list')).toHaveTextContent('乙标签')
    fireEvent.click(screen.getByTestId('merge-target-trigger'))
    const mergeSearch = await screen.findByTestId('tag-autocomplete-search-input')
    fireEvent.change(mergeSearch, { target: { value: 'DMC' } })
    fireEvent.click(await screen.findByTestId('select-tag-tag_dmc'))
    fireEvent.click(screen.getByTestId('confirm-merge-tag-btn'))
    await waitFor(() => {
      expect(tagRepo.getTag('tag_extra_a')).toBeNull()
      expect(tagRepo.getTag('tag_extra_b')).toBeNull()
      const merged = tagRepo.getTag('tag_dmc')
      expect(merged?.aliases).toContain('甲标签')
      expect(merged?.aliases).toContain('乙标签')
    })

    // 5. Multi-select 2 tags -> right-click one selected card -> batch demote to presets under tag_dmc
    fireEvent.click(await screen.findByTestId('library-card-tag_extra_c'))
    fireEvent.click(screen.getByTestId('library-card-tag_extra_d'))
    fireEvent.contextMenu(screen.getByTestId('library-card-tag_extra_c'))
    fireEvent.click(await screen.findByText('降级为预设 (2 个标签)'))
    expect(await screen.findByTestId('demote-tag-modal')).toBeInTheDocument()
    expect(screen.queryByTestId('demote-preset-name-input')).toBeNull()
    fireEvent.click(screen.getByTestId('demote-parent-trigger'))
    const demoteSearch = await screen.findByTestId('tag-autocomplete-search-input')
    fireEvent.change(demoteSearch, { target: { value: 'DMC' } })
    fireEvent.click(await screen.findByTestId('select-tag-tag_dmc'))
    fireEvent.click(screen.getByTestId('confirm-demote-tag-btn'))
    await waitFor(() => {
      expect(tagRepo.getTag('tag_extra_c')).toBeNull()
      expect(tagRepo.getTag('tag_extra_d')).toBeNull()
      const presets = tagRepo.getTagPresets('tag_dmc')
      expect(presets.some((p) => p.id === 'preset_extra_c' && p.name === '丙标签')).toBe(true)
      expect(presets.some((p) => p.id === 'preset_extra_d' && p.name === '丁标签')).toBe(true)
    })

    // 6. Single-item right-click -> merge and demote options exist
    fireEvent.click(screen.getByTestId('tag-library-multiselect-toggle'))
    fireEvent.contextMenu(await screen.findByTestId('library-card-tag_dante'))
    expect(await screen.findByText('合并到其他标签')).toBeInTheDocument()
    expect(screen.getByText('降级为预设')).toBeInTheDocument()
    unmount()
  })

  it('supports TagDetailView flush banner toggle, removed instance-ui panel, AppearancePopover shape selector, UID rename, presets tab, and empty placeholders', async () => {
    const pane = useAppStore.getState().panes['pane_main']
    render(
      <TagDetailView
        paneId="pane_main"
        tabId={pane.activeTabId}
        tagId="tag_dante"
        tagRepo={tagRepo}
        queryRepo={queryRepo}
        tagSchemaCache={cache}
      />
    )

    expect(await screen.findByTestId('entity-name-display')).toHaveTextContent('但丁')
    expect(screen.getByTestId('entity-banner')).toBeInTheDocument()

    // Old "作为类型标签 · 下级实例默认外观" collapsible panel is removed
    expect(screen.queryByTestId('toggle-instance-ui-panel')).toBeNull()

    // Shape selector lives inside AppearancePopover when clicking avatar
    fireEvent.click(screen.getByTestId('entity-avatar-trigger'))
    const circleBtn = await screen.findByTestId('appearance-shape-circle')
    fireEvent.click(circleBtn)
    await waitFor(() => {
      const updated = tagRepo.getTag('tag_dante')
      expect(updated?.instance_ui_json).toContain('"shape":"circle"')
    })

    // Toggle banner collapse
    fireEvent.click(screen.getByTestId('toggle-banner-btn'))
    expect(screen.queryByTestId('entity-banner')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('toggle-banner-btn'))
    expect(screen.getByTestId('entity-banner')).toBeInTheDocument()

    // Edit profile property inherited from TypeTag #人物
    fireEvent.click(await screen.findByTestId('profile-value-tag_char-prop_cv'))
    fireEvent.change(screen.getByTestId('profile-input-tag_char-prop_cv'), { target: { value: '森川智之' } })
    fireEvent.click(screen.getByTestId('profile-save-tag_char-prop_cv'))
    await waitFor(() => {
      expect(screen.getByTestId('profile-value-tag_char-prop_cv')).toHaveTextContent('森川智之')
    })

    // Switch to Presets tab -> shows preset card with avatar inheriting parent tag icon 🔥
    fireEvent.click(screen.getByTestId('tag-detail-tab-presets'))
    const presetCard = await screen.findByTestId('preset-card-preset_1d')
    expect(presetCard).toBeInTheDocument()
    expect(presetCard.textContent).toContain('🔥')

    // Graph and Calendar tabs are honest empty placeholders
    fireEvent.click(screen.getByTestId('tag-detail-tab-graph'))
    expect(await screen.findByTestId('placeholder-graph')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('tag-detail-tab-calendar'))
    expect(await screen.findByTestId('placeholder-calendar')).toBeInTheDocument()

    // Rename UID via FK-safe renameTagId
    fireEvent.click(screen.getByTestId('entity-uid-btn'))
    const uidInput = screen.getByTestId('entity-uid-input')
    fireEvent.change(uidInput, { target: { value: 'dante_main' } })
    fireEvent.keyDown(uidInput, { key: 'Enter' })
    await waitFor(() => {
      expect(tagRepo.getTag('tag_dante_main')).not.toBeNull()
      expect(tagRepo.getTag('tag_dante')).toBeNull()
    })
  })

  it('deletes a tag into trash via the visible header delete button and bumps tagDataVersion', async () => {
    const pane = useAppStore.getState().panes['pane_main']
    render(
      <TagDetailView
        paneId="pane_main"
        tabId={pane.activeTabId}
        tagId="tag_dante"
        tagRepo={tagRepo}
        queryRepo={queryRepo}
        tagSchemaCache={cache}
      />
    )

    const deleteBtn = await screen.findByTestId('trash-tag-btn')
    const versionBeforeTrash = useAppStore.getState().tagDataVersion
    fireEvent.click(deleteBtn)
    await waitFor(() => {
      expect(tagRepo.getTag('tag_dante')).toBeNull()
      expect(tagRepo.listTrashedTags().some((t) => t.id === 'tag_dante')).toBe(true)
      expect(useAppStore.getState().tagDataVersion).toBeGreaterThan(versionBeforeTrash)
    })
  })

  it('auto-renames temp UID from first given name on newly created tag and preset', async () => {
    const tmpTagId = createTempEntityUid('tag_')
    tagRepo.createTag({ id: tmpTagId, name: '未命名标签' })
    const pane = useAppStore.getState().panes['pane_main']

    render(
      <TagDetailView
        paneId="pane_main"
        tabId={pane.activeTabId}
        tagId={tmpTagId}
        tagRepo={tagRepo}
        queryRepo={queryRepo}
        tagSchemaCache={cache}
      />
    )

    const nameInput = await screen.findByTestId('entity-name-input')
    fireEvent.change(nameInput, { target: { value: '维吉尔' } })
    fireEvent.keyDown(nameInput, { key: 'Enter' })

    await waitFor(() => {
      expect(tagRepo.getTag('tag_weijier')).not.toBeNull()
      expect(tagRepo.getTag(tmpTagId)).toBeNull()
    })
  })

  it('navigates in-place when editing or creating a preset from TagDetailView (no new tab)', async () => {
    const pane = useAppStore.getState().panes['pane_main']
    const initialTabCount = pane.tabs.length

    render(
      <TagDetailView
        paneId="pane_main"
        tabId={pane.activeTabId}
        tagId="tag_dante"
        tagRepo={tagRepo}
        queryRepo={queryRepo}
        tagSchemaCache={cache}
      />
    )

    fireEvent.click(await screen.findByTestId('tag-detail-tab-presets'))
    fireEvent.click(await screen.findByTestId('preset-card-preset_1d'))

    await waitFor(() => {
      const st = useAppStore.getState()
      expect(st.panes['pane_main'].tabs).toHaveLength(initialTabCount)
      expect(st.panes['pane_main'].tabs[0].view).toBe('preset_detail')
      expect(st.panes['pane_main'].tabs[0].presetId).toBe('preset_1d')
      expect(st.panes['pane_main'].tabs[0].tabIcon).toBe('🔥')
    })

    // Also creating a preset stays in-place in the same tab
    fireEvent.click(screen.getByTestId('create-preset-btn'))
    await waitFor(() => {
      const st = useAppStore.getState()
      expect(st.panes['pane_main'].tabs).toHaveLength(initialTabCount)
      expect(st.panes['pane_main'].tabs[0].view).toBe('preset_detail')
      const createdPreset = tagRepo.getPreset(st.panes['pane_main'].tabs[0].presetId!)
      expect(createdPreset?.id.startsWith('preset_tmp_')).toBe(true)
      expect(createdPreset?.icon).toBeUndefined()
    })
  })

  it('inherits parent tag appearance (banner, avatar, shape, icon, badge color) in presets by default', () => {
    assetRepo.createAsset({
      id: 'asset_hero',
      root_id: 'root_local_managed',
      relative_path: 'hero.png',
      original_name: 'hero.png',
      ext: 'png',
      mime_type: 'image/png',
      asset_kind: 'image',
    })
    assetRepo.createAsset({
      id: 'banner_hero',
      root_id: 'root_local_managed',
      relative_path: 'banner.png',
      original_name: 'banner.png',
      ext: 'png',
      mime_type: 'image/png',
      asset_kind: 'image',
    })
    const typeTag = tagRepo.createTag({
      id: 'tag_hero',
      name: '英雄',
      icon: '🛡️',
      avatar_asset_id: 'asset_hero',
      banner_asset_id: 'banner_hero',
      color: '#10b981',
      instance_ui_json: JSON.stringify({ shape: 'wide', size: 'lg' }),
    })
    const parent = tagRepo.createTag({ id: 'tag_nero', name: '尼禄' })
    const preset = tagRepo.createTagPreset({ id: 'preset_nero5', tag_id: parent.id, name: '5N', preset_values: {} })

    const resolved = resolveEffectiveAppearance(preset, null, {
      isPreset: true,
      parentTag: parent,
      parentPrimaryTypeTag: typeTag,
    })

    expect(resolved.icon).toBe('🛡️')
    expect(resolved.avatarAssetId).toBe('asset_hero')
    expect(resolved.bannerAssetId).toBe('banner_hero')
    expect(resolved.badgeColor).toBe('#10b981')
    expect(resolved.shape).toBe('wide')
    expect(resolved.size).toBe('lg')
    expect(resolved.inheritedIcon).toBe(true)
    expect(resolved.inheritedBanner).toBe(true)
  })

  it('renders custom tag icon in PaneTabBar for tag_detail and preset_detail', () => {
    const ws = createInitialWorkspace({ view: 'tag_detail', tagId: 'tag_dante', tabLabel: '但丁', tabIcon: '🔥' })
    useAppStore.setState({
      layoutRoot: ws.layoutRoot,
      panes: ws.panes,
      activePaneId: ws.activePaneId,
      tags: [tagRepo.getTag('tag_dante')!],
    })

    render(
      <PaneTabBar
        paneId="pane_main"
        isActivePane
        isTopLeftPane
        paneCount={1}
      />
    )

    const tabId = ws.panes['pane_main'].activeTabId
    expect(screen.getByTestId(`pane-tab-icon-${tabId}`)).toHaveTextContent('🔥')
  })

  it('refreshes sibling TagLibraryView immediately when TagDetailView updates a tag', async () => {
    const pane = useAppStore.getState().panes['pane_main']
    render(
      <div>
        <TagLibraryView paneId="pane_main" tagRepo={tagRepo} />
        <TagDetailView
          paneId="pane_main"
          tabId={pane.activeTabId}
          tagId="tag_dante"
          tagRepo={tagRepo}
          queryRepo={queryRepo}
          tagSchemaCache={cache}
        />
      </div>
    )

    expect(await screen.findByTestId('library-card-tag_dante')).toHaveTextContent('但丁')

    // Rename tag in TagDetailView
    fireEvent.click(await screen.findByTestId('entity-name-display'))
    const nameInput = screen.getByTestId('entity-name-input')
    fireEvent.change(nameInput, { target: { value: '但丁改名' } })
    fireEvent.keyDown(nameInput, { key: 'Enter' })

    await waitFor(() => {
      expect(screen.getByTestId('library-card-tag_dante')).toHaveTextContent('但丁改名')
    })
  })

  it('supports standalone PresetDetailView including descendant-aware Query (dmc1 -> 1D)', async () => {
    const pane = useAppStore.getState().panes['pane_main']
    render(
      <PresetDetailView
        paneId="pane_main"
        tabId={pane.activeTabId}
        presetId="preset_dmc1"
        tagRepo={tagRepo}
        queryRepo={queryRepo}
        tagSchemaCache={cache}
      />
    )

    expect(await screen.findByTestId('preset-detail-view')).toBeInTheDocument()
    expect(screen.getByTestId('preset-parent-tag-link')).toHaveTextContent('DMC')

    fireEvent.click(screen.getByTestId('preset-detail-tab-query'))
    expect(await screen.findByTestId('preset-query-block-b_dmc1')).toBeInTheDocument()
    expect(await screen.findByTestId('preset-query-block-b_1d')).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('preset-detail-tab-graph'))
    expect(await screen.findByTestId('placeholder-graph')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('preset-detail-tab-calendar'))
    expect(await screen.findByTestId('placeholder-calendar')).toBeInTheDocument()
  })

  it('shows folder tree and lists more than 60 images in AssetImagePickerDialog', async () => {
    const rootF = folderRepo.createFolder({ id: 'f_root', name: '角色立绘' })
    const subF = folderRepo.createFolder({ id: 'f_sub', name: 'DMC5', parent_id: rootF.id })

    for (let i = 0; i < 65; i++) {
      assetRepo.createAsset({
        id: `img_${i}`,
        root_id: 'root_local_managed',
        folder_id: i < 5 ? subF.id : rootF.id,
        relative_path: `img_${i}.png`,
        original_name: `pic_${i}.png`,
        ext: 'png',
        mime_type: 'image/png',
        asset_kind: 'image',
      })
    }

    render(
      <AssetImagePickerDialog
        open
        onOpenChange={() => {}}
        title="选择头像"
        assetRepo={assetRepo}
        folderRepo={folderRepo}
        onSelect={() => {}}
      />
    )

    expect(await screen.findByTestId('picker-folder-f_root')).toBeInTheDocument()
    expect(await screen.findByTestId('picker-folder-f_sub')).toBeInTheDocument()

    await waitFor(() => {
      expect(screen.getByTestId('picker-asset-count')).toHaveTextContent('共 65 张')
    })

    // Filter to subfolder
    fireEvent.click(screen.getByTestId('picker-folder-f_sub'))
    await waitFor(() => {
      expect(screen.getByTestId('picker-asset-count')).toHaveTextContent('共 5 张')
    })
  })

  it('reuses full DatabaseView in image-only isolated pickerMode when repos is provided', async () => {
    const rootF = folderRepo.createFolder({
      id: 'f_sync_root',
      root_id: 'root_local_managed',
      relative_path: '立绘',
      name: '立绘',
    })
    const subF = folderRepo.createFolder({
      id: 'f_sync_sub',
      root_id: 'root_local_managed',
      parent_id: rootF.id,
      relative_path: '立绘/DMC5',
      name: 'DMC5',
    })
    assetRepo.createAsset({
      id: 'img_root',
      root_id: 'root_local_managed',
      folder_id: rootF.id,
      relative_path: '立绘/root.png',
      original_name: 'root.png',
      ext: 'png',
      mime_type: 'image/png',
      asset_kind: 'image',
    })
    assetRepo.createAsset({
      id: 'img_sub',
      root_id: 'root_local_managed',
      folder_id: subF.id,
      relative_path: '立绘/DMC5/sub.png',
      original_name: 'sub.png',
      ext: 'png',
      mime_type: 'image/png',
      asset_kind: 'image',
    })
    assetRepo.createAsset({
      id: 'vid_1',
      root_id: 'root_local_managed',
      folder_id: subF.id,
      relative_path: '立绘/DMC5/clip.mp4',
      original_name: 'clip.mp4',
      ext: 'mp4',
      mime_type: 'video/mp4',
      asset_kind: 'video',
    })

    useAppStore.setState({
      folders: folderRepo.listFolders(),
      selectedDatabaseFolderId: 'external_folder_should_stay',
    })

    const mockRepos = {
      docRepo: wrapSyncRepoAsAsync(docRepo),
      blockRepo: wrapSyncRepoAsAsync(blockRepo),
      folderRepo: wrapSyncRepoAsAsync(folderRepo),
      tagRepo: wrapSyncRepoAsAsync(tagRepo),
      assetRepo: wrapSyncRepoAsAsync(assetRepo),
      storageRootRepo: wrapSyncRepoAsAsync(storageRootRepo),
      snapshotRepo: wrapSyncRepoAsAsync({} as any),
      documentSync: wrapSyncRepoAsAsync({} as any),
      backupService: wrapSyncRepoAsAsync({} as any),
      queryRepo: wrapSyncRepoAsAsync(queryRepo),
      fileSync: wrapSyncRepoAsAsync({} as any),
      tagSchemaCache: cache,
      subscribeEvents: () => () => {},
    } as AppRepositories

    const onSelect = vi.fn()
    const onOpenChange = vi.fn()

    render(
      <ContextMenuProvider>
        <AssetImagePickerDialog
          open
          onOpenChange={onOpenChange}
          title="选择头像"
          repos={mockRepos}
          onSelect={onSelect}
        />
      </ContextMenuProvider>
    )

    // Real DatabaseView toolbar & folder tree mount; management buttons hidden
    expect(await screen.findByTestId('database-toolbar')).toBeInTheDocument()
    expect(screen.getByTestId('picker-folder-tree')).toBeInTheDocument()
    expect(screen.queryByTestId('database-scope-switcher')).toBeNull()
    expect(screen.queryByTestId('database-mount-btn')).toBeNull()

    // Image-only filtering excludes video
    expect(await screen.findByTestId('asset-item-img_root')).toBeInTheDocument()
    expect(screen.getByTestId('asset-item-img_sub')).toBeInTheDocument()
    expect(screen.queryByTestId('asset-item-vid_1')).toBeNull()

    // Clicking folder tree filters DatabaseView WITHOUT mutating global selectedDatabaseFolderId
    fireEvent.click(screen.getByTestId('picker-folder-f_sync_sub'))
    await waitFor(() => {
      expect(screen.queryByTestId('asset-item-img_root')).toBeNull()
      expect(screen.getByTestId('asset-item-img_sub')).toBeInTheDocument()
    })
    expect(useAppStore.getState().selectedDatabaseFolderId).toBe('external_folder_should_stay')

    // Return to all images and verify TagAutocompleteModal inside picker dialog is interactive
    tagRepo.setEntityTagInstances('asset', 'img_sub', [
      { entity_type: 'asset', entity_id: 'img_sub', tag_id: 'tag_dante', instance_id: '', is_primary: 1 },
    ])
    fireEvent.click(screen.getByTestId('picker-folder-all'))
    await waitFor(() => {
      expect(screen.getByTestId('asset-item-img_root')).toBeInTheDocument()
    })
    fireEvent.click(screen.getByTestId('database-filter-toggle-btn'))
    fireEvent.click(await screen.findByTestId('filter-tag-trigger-btn'))
    const tagModal = await screen.findByTestId('tag-autocomplete-modal')
    expect(tagModal.className).toContain('pointer-events-auto')
    const tagSearch = screen.getByTestId('tag-autocomplete-search-input')
    fireEvent.change(tagSearch, { target: { value: '但丁' } })
    fireEvent.click(await screen.findByTestId('select-tag-tag_dante'))
    await waitFor(() => {
      expect(screen.queryByTestId('asset-item-img_root')).toBeNull()
      expect(screen.getByTestId('asset-item-img_sub')).toBeInTheDocument()
    })
    expect(screen.getByTestId('asset-image-picker-dialog')).toBeInTheDocument()

    // Single-click selects and enables confirm button; confirm calls onSelect
    const confirmBtn = screen.getByTestId('picker-confirm-btn') as HTMLButtonElement
    expect(confirmBtn.disabled).toBe(true)
    fireEvent.click(screen.getByTestId('asset-item-img_sub'))
    await waitFor(() => {
      expect(confirmBtn.disabled).toBe(false)
      expect(screen.getByTestId('picker-selected-name')).toHaveTextContent('sub.png')
    })
    fireEvent.click(confirmBtn)
    expect(onSelect).toHaveBeenCalledWith('img_sub')
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('supports non-destructive avatar and banner crop config, inheritance, and interactive ImageCropDialog', async () => {
    assetRepo.createAsset({
      id: 'av_1',
      root_id: 'root_local_managed',
      relative_path: 'av_1.png',
      original_name: 'av_1.png',
      ext: 'png',
      mime_type: 'image/png',
      asset_kind: 'image',
    })
    assetRepo.createAsset({
      id: 'av_2',
      root_id: 'root_local_managed',
      relative_path: 'av_2.png',
      original_name: 'av_2.png',
      ext: 'png',
      mime_type: 'image/png',
      asset_kind: 'image',
    })
    assetRepo.createAsset({
      id: 'bn_1',
      root_id: 'root_local_managed',
      relative_path: 'bn_1.png',
      original_name: 'bn_1.png',
      ext: 'png',
      mime_type: 'image/png',
      asset_kind: 'image',
    })

    // Helper checks
    expect(getCroppedImageStyle({ x: 50, y: 50, zoom: 1 })).toBeUndefined()
    expect(getCroppedImageStyle({ x: 25, y: 75, zoom: 2 })).toEqual({
      objectPosition: '25% 75%',
      transform: 'scale(2)',
      transformOrigin: '25% 75%',
    })

    // Inheritance checks: crop inherits when image is inherited, NOT when child sets own image
    const parent = tagRepo.createTag({
      id: 'tag_crop_parent',
      name: '母标签',
      avatar_asset_id: 'av_1',
      banner_asset_id: 'bn_1',
      instance_ui_json: JSON.stringify({
        avatarCrop: { x: 20, y: 30, zoom: 1.8 },
        bannerCrop: { x: 60, y: 40, zoom: 1.5 },
      }),
    })
    const presetInherited = tagRepo.createTagPreset({
      id: 'preset_crop_inh',
      tag_id: parent.id,
      name: '继承构图',
      preset_values: {},
    })
    const presetOwnAvatar = tagRepo.createTagPreset({
      id: 'preset_crop_own',
      tag_id: parent.id,
      name: '独立头像',
      avatar_asset_id: 'av_2',
      preset_values: {},
    })

    const resolvedInh = resolveEffectiveAppearance(presetInherited, null, {
      isPreset: true,
      parentTag: parent,
    })
    expect(resolvedInh.avatarCrop).toEqual({ x: 20, y: 30, zoom: 1.8 })
    expect(resolvedInh.bannerCrop).toEqual({ x: 60, y: 40, zoom: 1.5 })

    const resolvedOwn = resolveEffectiveAppearance(presetOwnAvatar, null, {
      isPreset: true,
      parentTag: parent,
    })
    expect(resolvedOwn.avatarCrop).toBeNull()
    expect(resolvedOwn.bannerCrop).toEqual({ x: 60, y: 40, zoom: 1.5 })

    // Interactive UI test on TagDetailView: adjust avatar & banner crop and verify persistence + style
    const pane = useAppStore.getState().panes['pane_main']
    render(
      <TagDetailView
        paneId="pane_main"
        tabId={pane.activeTabId}
        tagId={parent.id}
        tagRepo={tagRepo}
        queryRepo={queryRepo}
        tagSchemaCache={cache}
      />
    )

    // Adjust avatar crop via AppearancePopover
    fireEvent.click(await screen.findByTestId('entity-avatar-trigger'))
    fireEvent.click(await screen.findByTestId('appearance-adjust-crop-btn'))
    const avatarSlider = await screen.findByTestId('image-crop-zoom-slider')
    fireEvent.change(avatarSlider, { target: { value: '2.5' } })
    fireEvent.click(screen.getByTestId('image-crop-confirm-btn'))

    await waitFor(() => {
      const updated = tagRepo.getTag(parent.id)
      const ui = JSON.parse(updated?.instance_ui_json || '{}')
      expect(ui.avatarCrop.zoom).toBe(2.5)
    })

    // Adjust banner crop via banner button
    fireEvent.click(screen.getByTestId('banner-adjust-crop-btn'))
    const bannerSlider = await screen.findByTestId('image-crop-zoom-slider')
    fireEvent.change(bannerSlider, { target: { value: '2' } })
    fireEvent.click(screen.getByTestId('image-crop-confirm-btn'))

    await waitFor(() => {
      const updated = tagRepo.getTag(parent.id)
      const ui = JSON.parse(updated?.instance_ui_json || '{}')
      expect(ui.bannerCrop.zoom).toBe(2)
      const bannerImg = screen.getByAltText('封面') as HTMLImageElement
      expect(bannerImg.style.transform).toBe('scale(2)')
    })
  })

  it('separates lastUsedAt from updatedAt and supports sorting by 最后编辑 (updated_at)', async () => {
    const unusedTag = tagRepo.createTag({ id: 'tag_unused_new', name: '未用新编辑' })
    // Ensure unusedTag has a much newer updated_at than used tags
    tagRepo.updateTag(unusedTag.id, { description: '刚刚编辑过' })

    const presetStats = tagRepo.listPresetUsageStats()
    const dmc1Stat = presetStats.find((s) => s.id === 'preset_dmc1')
    expect(dmc1Stat?.usage_count).toBe(1)
    expect(dmc1Stat?.last_tagged_at).toBeTruthy()

    render(<TagLibraryView paneId="pane_main" tagRepo={tagRepo} />)
    await screen.findByTestId('library-mode-cards')

    // Switch to details table
    fireEvent.click(screen.getByTestId('library-view-details'))
    const table = screen.getByTestId('library-mode-details')
    expect(table.textContent).toContain('最后编辑')

    // Default sort is last_used desc -> used tags come BEFORE unusedTag even though unusedTag was edited last
    const rowsLastUsed = Array.from(table.querySelectorAll('tbody tr')).map((r) => r.textContent || '')
    const idxUnusedLastUsed = rowsLastUsed.findIndex((txt) => txt.includes('tag_unused_new'))
    const idxUsedDante = rowsLastUsed.findIndex((txt) => txt.includes('tag_dante'))
    expect(idxUsedDante).toBeGreaterThanOrEqual(0)
    expect(idxUnusedLastUsed).toBeGreaterThan(idxUsedDante)

    // Unused tag row displays '-' in 最后使用 cell (column index 6) and a real date in 最后编辑 (column index 7)
    const unusedRowCells = table.querySelectorAll('tbody tr')[idxUnusedLastUsed].querySelectorAll('td')
    expect(unusedRowCells[6].textContent?.trim()).toBe('-')
    expect(unusedRowCells[7].textContent?.trim()).toMatch(/^\d{4}-\d{2}-\d{2}$/)

    // Switch sort to updated_at (最后编辑) -> unusedTag moves to the very top!
    fireEvent.change(screen.getByTestId('tag-library-sort-select'), {
      target: { value: 'updated_at' },
    })
    await waitFor(() => {
      const rowsUpdated = Array.from(table.querySelectorAll('tbody tr'))
      expect(rowsUpdated[0].textContent).toContain('tag_unused_new')
    })
  })
})
