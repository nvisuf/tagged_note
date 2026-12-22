import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { DatabaseView } from './DatabaseView'
import { UndoManager } from '../../services/undo-manager'
import { ContextMenuProvider } from '../../components/ui/context-menu'
import { createSqliteAdapter } from '../../db/sqlite-adapter'
import { AssetRepository } from '../../db/repositories/asset-repo'
import { DocumentRepository } from '../../db/repositories/document-repo'
import { BlockRepository } from '../../db/repositories/block-repo'
import { FolderRepository } from '../../db/repositories/folder-repo'
import { TagRepository } from '../../db/repositories/tag-repo'
import { StorageRootRepository } from '../../db/repositories/storage-root-repo'
import { SnapshotRepository } from '../../db/repositories/snapshot-repo'
import { QueryRepository } from '../../db/repositories/query-repo'
import { DocumentSyncService } from '../../db/document-sync'
import { TagSchemaCache } from '../../services/tag-schema-cache'
import { type AppRepositories } from '../../db/database-service'
import { wrapSyncRepoAsAsync } from '../../db/rpc-client'
import { DEFAULT_STORAGE_ROOT_ID } from '../../types/domain'
import { useAppStore } from '../../store/useAppStore'

async function createTestRepos(): Promise<AppRepositories> {
  const db = await createSqliteAdapter({ inMemory: true })
  const docRepo = new DocumentRepository(db)
  const blockRepo = new BlockRepository(db)
  const folderRepo = new FolderRepository(db)
  const tagRepo = new TagRepository(db)
  const assetRepo = new AssetRepository(db)
  const storageRootRepo = new StorageRootRepository(db)
  const snapshotRepo = new SnapshotRepository(db)
  const documentSync = new DocumentSyncService(db, blockRepo, tagRepo, assetRepo, snapshotRepo)
  const queryRepo = new QueryRepository(db)
  const tagSchemaCache = new TagSchemaCache(db)

  return {
    docRepo: wrapSyncRepoAsAsync(docRepo),
    blockRepo: wrapSyncRepoAsAsync(blockRepo),
    folderRepo: wrapSyncRepoAsAsync(folderRepo),
    tagRepo: wrapSyncRepoAsAsync(tagRepo),
    assetRepo: wrapSyncRepoAsAsync(assetRepo),
    storageRootRepo: wrapSyncRepoAsAsync(storageRootRepo),
    snapshotRepo: wrapSyncRepoAsAsync(snapshotRepo),
    documentSync: wrapSyncRepoAsAsync(documentSync),
    backupService: wrapSyncRepoAsAsync({
      listBackups: () => [],
      getStatus: () => ({
        lastBackupAt: null,
        autoIntervalMs: 15 * 60 * 1000,
        backupDir: 'data/backups/auto',
        count: 0,
        totalBytes: 0,
      }),
      createBackup: () => ({
        filename: 'manual.db',
        absPath: ':memory:',
        sizeBytes: 0,
        createdAt: Date.now(),
        kind: 'manual' as const,
      }),
      openBackupsFolder: () => {},
    }),
    queryRepo: wrapSyncRepoAsAsync(queryRepo),
    tagSchemaCache,
    fileSync: wrapSyncRepoAsAsync({
      bindStorageRoot: async () => {
        throw new Error('not used')
      },
      unbindStorageRoot: () => {},
      scanStorageRoot: async () => ({
        rootId: DEFAULT_STORAGE_ROOT_ID,
        online: true,
        scannedFolders: 0,
        scannedFiles: 0,
        addedFolders: 0,
        movedFolders: 0,
        addedAssets: 0,
        movedAssets: 0,
        updatedAssets: 0,
        missingAssets: 0,
      }),
      scanAllRoots: async () => [],
      createFolder: () => {
        throw new Error('not used')
      },
      renameFolder: () => {
        throw new Error('not used')
      },
      moveFolder: () => {
        throw new Error('not used')
      },
      trashFolder: async () => {},
      restoreTrashedFolder: async () => {
        throw new Error('not used')
      },
      renameAsset: () => {
        throw new Error('not used')
      },
      moveAsset: () => {
        throw new Error('not used')
      },
      trashAsset: async (id: string) => {
        assetRepo.trashAsset(id)
      },
      restoreTrashedAsset: async (id: string) => {
        assetRepo.restoreAsset(id)
        const restored = assetRepo.getAsset(id)
        if (!restored) throw new Error('not found')
        return restored
      },
      purgeMissingAsset: () => {},
      revealInExplorer: () => {},
      pickFolderDialog: async () => null,
    }),
    subscribeEvents: () => () => {},
  }
}

describe('DatabaseView Integration', () => {
  beforeEach(() => {
    useAppStore.setState({
      selectedDatabaseFolderId: 'f_root',
      selectedDatabaseRootId: DEFAULT_STORAGE_ROOT_ID,
      databaseShowMissingOnly: false,
      databaseIncludeSubfolders: true,
      databaseEntityScope: 'assets',
      databaseViewMode: 'grid',
      databaseTableVisibleColumns: {},
      databaseZoomSize: 200,
      databaseSortBy: 'original_name',
      databaseSortOrder: 'asc',
      databaseInspectorOpen: true,
      databaseInspectorWidth: 280,
      databaseCardDisplayOptions: {
        showName: false,
        showDimensions: false,
        showTags: false,
        showRating: false,
        showAnnotation: false,
      },
      copiedAssetTags: [],
      folders: [],
    })
  })

  it('displays center child folders, folder-inherited tags, 10-point half-star rating, Ctrl/Shift/lasso select, and copy/paste tags', async () => {
    const repos = await createTestRepos()

    const rootFolder = await repos.folderRepo.createFolder({
      id: 'f_root',
      root_id: DEFAULT_STORAGE_ROOT_ID,
      relative_path: '',
      name: 'Pic',
    })
    const subFolder = await repos.folderRepo.createFolder({
      id: 'f_sub',
      parent_id: rootFolder.id,
      root_id: DEFAULT_STORAGE_ROOT_ID,
      relative_path: 'winter',
      name: 'winter',
    })
    useAppStore.setState({ folders: [rootFolder, subFolder] })

    const inheritedTag = await repos.tagRepo.createTag({ id: 't_folder', name: '冬季参考' })
    const directTag = await repos.tagRepo.createTag({ id: 't_direct', name: '角色立绘' })
    await repos.tagRepo.setEntityTagInstances('folder', subFolder.id, [
      { entity_type: 'folder', entity_id: subFolder.id, tag_id: inheritedTag.id, instance_id: '' },
    ])

    const a1 = await repos.assetRepo.createAsset({
      id: 'asset_1',
      root_id: DEFAULT_STORAGE_ROOT_ID,
      folder_id: subFolder.id,
      relative_path: 'winter/p1.png',
      original_name: 'p1.png',
      ext: 'png',
      mime_type: 'image/png',
      asset_kind: 'image',
      size_bytes: 1024,
      meta_json: JSON.stringify({ width: 1280, height: 720 }),
    })
    await repos.tagRepo.setEntityTagInstances('asset', a1.id, [
      { entity_type: 'asset', entity_id: a1.id, tag_id: directTag.id, instance_id: '' },
    ])

    await repos.assetRepo.createAsset({
      id: 'asset_2',
      root_id: DEFAULT_STORAGE_ROOT_ID,
      folder_id: subFolder.id,
      relative_path: 'winter/p2.png',
      original_name: 'p2.png',
      ext: 'png',
      mime_type: 'image/png',
      asset_kind: 'image',
      size_bytes: 2048,
      meta_json: JSON.stringify({ width: 800, height: 600 }),
    })

    render(
      <ContextMenuProvider>
        <DatabaseView repos={repos} />
      </ContextMenuProvider>
    )

    // 1. Center area displays child folder card
    const folderCard = await screen.findByTestId('database-folder-card-f_sub')
    expect(folderCard).toBeDefined()

    // 2. Click asset_1 -> inspector shows dimensions, inherited folder tag, and 10-point half-star rating
    const card1 = await screen.findByTestId('asset-item-asset_1')
    const card2 = await screen.findByTestId('asset-item-asset_2')
    fireEvent.click(card1)
    expect(card1.getAttribute('data-selected')).toBe('true')
    expect(card1.className).toContain('border-blue-500')

    expect(await screen.findByTestId('inspector-dimensions')).toHaveTextContent('1280 × 720 px')
    expect(await screen.findByText('冬季参考')).toBeDefined()

    // Click 8.5/10 (8.5 stars out of 10)
    fireEvent.click(screen.getByTestId('inspector-rating-score-8.5'))
    await waitFor(async () => {
      const updated = await repos.assetRepo.getAsset('asset_1')
      expect(updated?.rating).toBe(8.5)
    })
    expect(screen.getByText('8.5/10')).toBeDefined()

    // Switch sort to dimensions descending -> asset_1 (1280x720) renders before asset_2 (800x600)
    fireEvent.change(screen.getByTestId('database-sort-select'), { target: { value: 'dimensions' } })
    expect(useAppStore.getState().databaseSortBy).toBe('dimensions')

    // 3. Ctrl multi-select shows multi-selection inspector
    fireEvent.click(card2, { ctrlKey: true })
    expect(card1.getAttribute('data-selected')).toBe('true')
    expect(card2.getAttribute('data-selected')).toBe('true')
    expect(await screen.findByTestId('inspector-multi-view')).toBeDefined()

    // 4. Right-click asset_1 -> copy tags -> right-click asset_2 -> paste tags
    fireEvent.contextMenu(card1, { clientX: 50, clientY: 50 })
    fireEvent.click(screen.getByTestId('context-menu-item-copy-tags'))
    await waitFor(() => {
      expect(useAppStore.getState().copiedAssetTags.length).toBe(1)
    })

    fireEvent.click(card2)
    fireEvent.contextMenu(card2, { clientX: 50, clientY: 50 })
    fireEvent.click(screen.getByTestId('context-menu-item-paste-tags'))
    await waitFor(async () => {
      const pasted = await repos.tagRepo.getEntityTags('asset', 'asset_2')
      expect(pasted).toContain(directTag.id)
    })

    // 5. Filter toggle inside search box opens filter bar with unified TagAutocompleteModal, AND/OR/Exclude, and Untagged
    fireEvent.click(screen.getByTestId('database-filter-toggle-btn'))
    fireEvent.click(await screen.findByTestId('filter-tag-trigger-btn'))
    expect(screen.getByRole('dialog', { name: /按标签筛选/i })).toBeDefined()
    fireEvent.click(screen.getByTestId(`select-tag-${directTag.id}`))
    fireEvent.keyDown(document, { key: 'Escape' })

    // Switch to Exclude mode -> both asset_1 & asset_2 have directTag (after paste), so both are excluded
    fireEvent.click(screen.getByTestId('filter-tag-mode-exclude'))
    await waitFor(() => {
      expect(screen.queryByTestId('asset-item-asset_1')).toBeNull()
    })

    // Switch back to OR -> both reappear; then toggle Untagged -> none left (both live under tagged subFolder)
    fireEvent.click(screen.getByTestId('filter-tag-mode-or'))
    expect(await screen.findByTestId('asset-item-asset_1')).toBeDefined()
    fireEvent.click(screen.getByTestId('filter-untagged-btn'))
    await waitFor(() => {
      expect(screen.queryByTestId('asset-item-asset_1')).toBeNull()
    })
    fireEvent.click(screen.getByTestId('filter-untagged-btn'))
    expect(await screen.findByTestId('asset-item-asset_1')).toBeDefined()

    // 6. Lasso drag renders visible selection box and cleans up on mouseup
    const canvas = screen.getByTestId('database-canvas')
    fireEvent.mouseDown(canvas, { button: 0, clientX: 10, clientY: 10 })
    fireEvent.mouseMove(window, { clientX: 120, clientY: 120 })
    expect(screen.getByTestId('database-lasso-box')).toBeDefined()
    fireEvent.mouseUp(window)
    expect(screen.queryByTestId('database-lasso-box')).toBeNull()
  })

  it('deletes selected asset via Delete key, supports Ctrl+Z/Ctrl+Y undo/redo (capped at max steps), and syncs new sidebar folder tags by name', async () => {
    const repos = await createTestRepos()
    const trashSpy = vi.spyOn(repos.fileSync, 'trashAsset')
    const restoreSpy = vi.spyOn(repos.fileSync, 'restoreTrashedAsset')

    const rootFolder = await repos.folderRepo.createFolder({
      id: 'f_root',
      root_id: DEFAULT_STORAGE_ROOT_ID,
      relative_path: '',
      name: 'Pic',
    })
    useAppStore.setState({ folders: [rootFolder] })

    const a1 = await repos.assetRepo.createAsset({
      id: 'asset_del_1',
      root_id: DEFAULT_STORAGE_ROOT_ID,
      folder_id: rootFolder.id,
      relative_path: 'del.png',
      original_name: 'del.png',
      ext: 'png',
      mime_type: 'image/png',
      asset_kind: 'image',
    })

    const { rerender } = render(
      <ContextMenuProvider>
        <DatabaseView repos={repos} externalTagVersion={0} />
      </ContextMenuProvider>
    )

    const card = await screen.findByTestId(`asset-item-${a1.id}`)
    fireEvent.click(card)

    // Press Delete -> trashAsset called, Ctrl+Z -> restoreTrashedAsset called, Ctrl+Y -> trashAsset called again
    fireEvent.keyDown(window, { key: 'Delete' })
    await waitFor(() => {
      expect(trashSpy).toHaveBeenCalledWith(a1.id)
    })

    fireEvent.keyDown(window, { key: 'z', ctrlKey: true })
    await waitFor(() => {
      expect(restoreSpy).toHaveBeenCalledWith(a1.id)
    })

    fireEvent.keyDown(window, { key: 'y', ctrlKey: true })
    await waitFor(() => {
      expect(trashSpy).toHaveBeenCalledTimes(2)
    })

    // Undo back so asset is visible again, then create a brand new tag on parent folder and bump externalTagVersion
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true })
    const restoredCard = await screen.findByTestId(`asset-item-${a1.id}`)
    fireEvent.click(restoredCard)

    const brandNewTag = await repos.tagRepo.createTag({ id: 'tag_new_sidebar_99', name: '雪景标签' })
    await repos.tagRepo.setEntityTagInstances('folder', rootFolder.id, [
      { entity_type: 'folder', entity_id: rootFolder.id, tag_id: brandNewTag.id, instance_id: '' },
    ])

    rerender(
      <ContextMenuProvider>
        <DatabaseView repos={repos} externalTagVersion={1} />
      </ContextMenuProvider>
    )

    // Inspector should resolve the real tag name instead of tag_new_sidebar_99
    expect(await screen.findByText('雪景标签')).toBeDefined()
    expect(screen.queryByText('tag_new_sidebar_99')).toBeNull()

    // UndoManager respects maxSteps cap (50)
    const mgr = new UndoManager(50)
    for (let i = 0; i < 60; i++) {
      mgr.push({ label: `op-${i}`, undo: async () => {}, redo: async () => {} })
    }
    expect(mgr.getUndoCount()).toBe(50)
  })

  it('renders 150+ assets continuously without pagination while virtualizing mounted DOM nodes across scroll', async () => {
    const repos = await createTestRepos()
    const rootFolder = await repos.folderRepo.createFolder({
      id: 'f_root',
      root_id: DEFAULT_STORAGE_ROOT_ID,
      relative_path: '',
      name: 'Pic',
    })
    useAppStore.setState({
      folders: [rootFolder],
      selectedDatabaseFolderId: rootFolder.id,
      databaseViewMode: 'grid',
      databaseZoomSize: 200,
    })

    for (let i = 0; i < 150; i++) {
      const idx = String(i).padStart(3, '0')
      await repos.assetRepo.createAsset({
        id: `virt_${idx}`,
        root_id: DEFAULT_STORAGE_ROOT_ID,
        folder_id: rootFolder.id,
        relative_path: `img_${idx}.png`,
        original_name: `img_${idx}.png`,
        ext: 'png',
        mime_type: 'image/png',
        asset_kind: 'image',
        size_bytes: 1024,
        meta_json: JSON.stringify({ width: 800, height: 800 }),
      })
    }

    render(
      <ContextMenuProvider>
        <DatabaseView repos={repos} />
      </ContextMenuProvider>
    )

    // First item mounts & toolbar badge shows all 150 items without pagination footer
    await screen.findByTestId('asset-item-virt_000')
    expect(screen.getByText('150')).toBeDefined()
    expect(screen.queryByText(/第\s*1\s*\//)).toBeNull()

    // Virtualization mounts only the viewport + overscan subset (strictly < 150 cards)
    const initialCards = screen.getAllByTestId(/^asset-item-/)
    expect(initialCards.length).toBeGreaterThan(0)
    expect(initialCards.length).toBeLessThan(150)
    expect(screen.queryByTestId('asset-item-virt_149')).toBeNull()

    // Scrolling deep down updates mounted cards to include the tail of the list
    const canvas = screen.getByTestId('database-canvas')
    Object.defineProperty(canvas, 'scrollTop', { value: 8500, writable: true, configurable: true })
    fireEvent.scroll(canvas)

    await waitFor(() => {
      expect(screen.getByTestId('asset-item-virt_149')).toBeDefined()
    })
    expect(screen.queryByTestId('asset-item-virt_000')).toBeNull()
  })

  it('displays referencing document backlinks in AssetInspector and switches to managed attachments scope', async () => {
    const repos = await createTestRepos()
    const onNavigateToDocument = vi.fn()

    const managedAsset = await repos.assetRepo.createAsset({
      id: 'asset_managed_99',
      root_id: DEFAULT_STORAGE_ROOT_ID,
      folder_id: null,
      relative_path: 'assets/abc.png',
      original_name: 'abc.png',
      ext: 'png',
      mime_type: 'image/png',
      asset_kind: 'image',
      size_bytes: 512,
    })

    const doc = await repos.docRepo.createDocument({ id: 'doc_link_1', title: '分镜草稿笔记' })
    await repos.blockRepo.createBlock({
      id: 'blk_link_1',
      document_id: doc.id,
      type: 'boxBlock',
      content_json: JSON.stringify({
        type: 'boxBlock',
        content: [{ type: 'image', attrs: { src: `/api/fs-file?assetId=${managedAsset.id}`, mediaId: managedAsset.id } }],
      }),
      content_text: '主角背面草图',
      sort_order: 'a00001',
    })
    await repos.assetRepo.syncBlockAssets('blk_link_1', [{ assetId: managedAsset.id, role: 'embed' }])

    useAppStore.setState({
      selectedDatabaseFolderId: null,
      selectedDatabaseRootId: DEFAULT_STORAGE_ROOT_ID,
      databaseInspectorOpen: true,
    })

    render(
      <ContextMenuProvider>
        <DatabaseView repos={repos} onNavigateToDocument={onNavigateToDocument} />
      </ContextMenuProvider>
    )

    expect(await screen.findByText('文档附件')).toBeDefined()
    const card = await screen.findByTestId(`asset-item-${managedAsset.id}`)
    fireEvent.click(card)

    const backlinkBtn = await screen.findByTestId('inspector-backlink-doc_link_1')
    expect(backlinkBtn).toHaveTextContent('分镜草稿笔记')
    expect(backlinkBtn).toHaveTextContent('主角背面草图')

    fireEvent.click(backlinkBtn)
    expect(onNavigateToDocument).toHaveBeenCalledWith('doc_link_1')
  })

  it('supports Notion-style multi-column table view with dynamic tag properties and unified document management', async () => {
    const repos = await createTestRepos()
    const onNavigateToDocument = vi.fn()

    const rootFolder = await repos.folderRepo.createFolder({
      id: 'f_root',
      root_id: DEFAULT_STORAGE_ROOT_ID,
      relative_path: '',
      name: 'Pic',
    })
    useAppStore.setState({
      folders: [rootFolder],
      selectedDatabaseFolderId: rootFolder.id,
      databaseEntityScope: 'assets',
      databaseViewMode: 'grid',
    })

    const tag = await repos.tagRepo.createTag({ id: 't_char', name: '角色' })
    const prop = await repos.tagRepo.addTagProperty({
      id: 'p_origin',
      tag_id: tag.id,
      name: '作品出处',
      type: 'text',
    })

    const asset = await repos.assetRepo.createAsset({
      id: 'asset_tbl_1',
      root_id: DEFAULT_STORAGE_ROOT_ID,
      folder_id: rootFolder.id,
      relative_path: 'dante.png',
      original_name: 'dante.png',
      ext: 'png',
      mime_type: 'image/png',
      asset_kind: 'image',
      size_bytes: 1024,
    })
    await repos.tagRepo.setEntityTagInstances('asset', asset.id, [
      { entity_type: 'asset', entity_id: asset.id, tag_id: tag.id, instance_id: '' },
    ])
    await repos.tagRepo.setEntityTagValue({
      entity_type: 'asset',
      entity_id: asset.id,
      tag_id: tag.id,
      instance_id: '',
      property_id: prop.id,
      val_json: JSON.stringify('Devil May Cry'),
    })

    await repos.docRepo.createDocument({ id: 'doc_db_1', title: '动作参考总结' })

    useAppStore.setState({
      databaseTableVisibleColumns: { [`prop:${prop.id}`]: true },
    })

    render(
      <ContextMenuProvider>
        <DatabaseView repos={repos} onNavigateToDocument={onNavigateToDocument} />
      </ContextMenuProvider>
    )

    // 1. Switch to Notion table view and verify asset + dynamic tag property column value
    fireEvent.click(await screen.findByTestId('view-mode-table'))
    expect(await screen.findByTestId('database-table-view')).toBeDefined()
    expect(await screen.findByTestId(`table-col-header-prop-${prop.id}`)).toHaveTextContent('作品出处')
    expect(await screen.findByText('Devil May Cry')).toBeDefined()

    // 2. Switch scope to 'all' -> unified table displays both asset & document
    fireEvent.click(screen.getByTestId('database-scope-all'))
    expect(await screen.findByTestId('table-row-asset_tbl_1')).toBeDefined()
    expect(await screen.findByTestId('table-row-doc_db_1')).toBeDefined()

    // 3. Switch scope to 'documents' -> displays documents, opens DocumentInspector & allows opening in editor
    fireEvent.click(screen.getByTestId('database-scope-documents'))
    const docRow = await screen.findByTestId('table-row-doc_db_1')
    expect(screen.queryByTestId('table-row-asset_tbl_1')).toBeNull()

    fireEvent.click(docRow)
    const titleInput = await screen.findByTestId('doc-inspector-title-input')
    expect((titleInput as HTMLInputElement).value).toBe('动作参考总结')

    fireEvent.click(screen.getByTestId('doc-inspector-open-btn'))
    expect(onNavigateToDocument).toHaveBeenCalledWith('doc_db_1')
  })

  it('shows parent folder back button even in empty subfolders and navigates up to parent then root', async () => {
    const repos = await createTestRepos()
    const rootFolder = await repos.folderRepo.createFolder({
      id: 'f_root_nav',
      name: '总目录',
      root_id: DEFAULT_STORAGE_ROOT_ID,
      relative_path: '',
      parent_id: null,
    })
    const subFolder = await repos.folderRepo.createFolder({
      id: 'f_sub_nav',
      name: '空子目录',
      root_id: DEFAULT_STORAGE_ROOT_ID,
      relative_path: '空子目录',
      parent_id: rootFolder.id,
    })

    useAppStore.setState({
      folders: [rootFolder, subFolder],
      selectedDatabaseFolderId: subFolder.id,
      selectedDatabaseRootId: DEFAULT_STORAGE_ROOT_ID,
      databaseShowMissingOnly: false,
      databaseEntityScope: 'assets',
      databaseViewMode: 'grid',
    })

    render(
      <ContextMenuProvider>
        <DatabaseView repos={repos} />
      </ContextMenuProvider>
    )

    // Scrollable toolbar has vscode-h-scroll class
    const toolbar = await screen.findByTestId('database-toolbar')
    expect(toolbar.className).toContain('vscode-h-scroll')
    expect(toolbar.className).toContain('overflow-x-auto')

    // Go parent button is visible even though subfolder is empty
    const backBtn1 = await screen.findByTestId('database-go-parent-btn')
    expect(backBtn1.textContent).toContain('总目录')

    // First click -> navigates to parent rootFolder
    fireEvent.click(backBtn1)
    expect(useAppStore.getState().selectedDatabaseFolderId).toBe(rootFolder.id)

    // Second click -> navigates to all assets (null)
    const backBtn2 = await screen.findByTestId('database-go-parent-btn')
    expect(backBtn2.textContent).toContain('返回全部素材')
    fireEvent.click(backBtn2)
    expect(useAppStore.getState().selectedDatabaseFolderId).toBeNull()
    expect(useAppStore.getState().selectedDatabaseRootId).toBeNull()
  })

  it('supports selecting folders (single click, Ctrl multi-select, background clear, Enter to open)', async () => {
    const repos = await createTestRepos()
    const rootFolder = await repos.folderRepo.createFolder({
      id: 'f_sel_root',
      name: '根目录',
      root_id: DEFAULT_STORAGE_ROOT_ID,
      relative_path: '',
      parent_id: null,
    })
    const folderA = await repos.folderRepo.createFolder({
      id: 'f_sel_a',
      name: '目录A',
      root_id: DEFAULT_STORAGE_ROOT_ID,
      relative_path: '目录A',
      parent_id: rootFolder.id,
    })
    const folderB = await repos.folderRepo.createFolder({
      id: 'f_sel_b',
      name: '目录B',
      root_id: DEFAULT_STORAGE_ROOT_ID,
      relative_path: '目录B',
      parent_id: rootFolder.id,
    })

    useAppStore.setState({
      folders: [rootFolder, folderA, folderB],
      selectedDatabaseFolderId: rootFolder.id,
      selectedDatabaseRootId: DEFAULT_STORAGE_ROOT_ID,
      databaseShowMissingOnly: false,
      databaseEntityScope: 'assets',
      databaseViewMode: 'grid',
    })

    render(
      <ContextMenuProvider>
        <DatabaseView repos={repos} />
      </ContextMenuProvider>
    )

    const cardA = await screen.findByTestId('database-folder-card-f_sel_a')
    const cardB = await screen.findByTestId('database-folder-card-f_sel_b')
    expect(cardA.getAttribute('data-selected')).toBe('false')
    expect(cardB.getAttribute('data-selected')).toBe('false')

    // Single click selects A
    fireEvent.click(cardA)
    expect(cardA.getAttribute('data-selected')).toBe('true')
    expect(cardB.getAttribute('data-selected')).toBe('false')

    // Ctrl+click adds B
    fireEvent.click(cardB, { ctrlKey: true })
    expect(cardA.getAttribute('data-selected')).toBe('true')
    expect(cardB.getAttribute('data-selected')).toBe('true')

    // Background click clears selection
    fireEvent.click(screen.getByTestId('database-canvas'))
    expect(cardA.getAttribute('data-selected')).toBe('false')
    expect(cardB.getAttribute('data-selected')).toBe('false')

    // Select A then press Enter -> navigates into A
    fireEvent.click(cardA)
    fireEvent.keyDown(window, { key: 'Enter' })
    expect(useAppStore.getState().selectedDatabaseFolderId).toBe(folderA.id)
  })
})
