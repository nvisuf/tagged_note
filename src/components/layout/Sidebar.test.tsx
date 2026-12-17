import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { Sidebar } from './Sidebar'
import { Header } from './Header'
import { ContextMenuProvider } from '../ui/context-menu'
import { useAppStore } from '../../store/useAppStore'
import { createSqliteAdapter } from '../../db/sqlite-adapter'
import { TagRepository } from '../../db/repositories/tag-repo'
import { FolderRepository } from '../../db/repositories/folder-repo'
import { DocumentRepository } from '../../db/repositories/document-repo'
import { TagSchemaCache } from '../../services/tag-schema-cache'

describe('Sidebar Navigation and Controls', () => {
  beforeEach(() => {
    useAppStore.setState({
      activeView: 'editor',
      activeDocumentId: null,
      theme: 'light',
      documents: [],
      folders: [],
      isSidebarCollapsed: false,
      sidebarWidth: 256,
      sidebarSectionOrder: ['docs', 'assets'],
      sidebarSectionCollapsed: { docs: false, assets: false },
      selectedDatabaseFolderId: null,
      selectedDatabaseRootId: null,
      databaseShowMissingOnly: false,
    })
  })

  it('navigates between views and toggles theme', () => {
    render(<Sidebar />)

    // Tag manager button
    const tagBtn = screen.getByRole('button', { name: /标签管理/i })
    fireEvent.click(tagBtn)
    expect(useAppStore.getState().activeView).toBe('tags')

    // Search button
    const searchBtn = screen.getByTestId('nav-search')
    fireEvent.click(searchBtn)
    expect(useAppStore.getState().activeView).toBe('search')

    // Home button
    const homeBtn = screen.getByTestId('nav-home')
    fireEvent.click(homeBtn)
    expect(useAppStore.getState().activeView).toBe('home')

    // TipTap button
    const tiptapBtn = screen.getByTestId('nav-tiptap')
    fireEvent.click(tiptapBtn)
    expect(useAppStore.getState().activeView).toBe('tiptap')

    // Gallery button
    const galleryBtn = screen.getByTestId('nav-gallery')
    fireEvent.click(galleryBtn)
    expect(useAppStore.getState().activeView).toBe('gallery')

    // Database button
    const dbBtn = screen.getByTestId('nav-database')
    fireEvent.click(dbBtn)
    expect(useAppStore.getState().activeView).toBe('database')

    // Test button
    const testBtn = screen.getByTestId('nav-test')
    fireEvent.click(testBtn)
    expect(useAppStore.getState().activeView).toBe('test')

    // Theme toggle
    const themeBtn = screen.getByTestId('theme-toggle')
    fireEvent.click(themeBtn)
    expect(useAppStore.getState().theme).toBe('dark')
  })

  it('collapses and expands sidebar correctly', () => {
    const { rerender } = render(
      <div>
        <Sidebar />
        <Header />
      </div>
    )

    const sidebar = screen.getByTestId('sidebar')
    expect(sidebar.style.width).toBe('256px')
    expect(screen.queryByTestId('sidebar-expand-btn')).toBeNull()

    // Click collapse button in sidebar
    const collapseBtn = screen.getByTestId('sidebar-collapse-btn')
    fireEvent.click(collapseBtn)

    expect(useAppStore.getState().isSidebarCollapsed).toBe(true)

    rerender(
      <div>
        <Sidebar />
        <Header />
      </div>
    )

    expect(sidebar.className).toContain('w-0')
    expect(sidebar.style.width).toBe('0px')
    const expandBtn = screen.getByTestId('sidebar-expand-btn')
    expect(expandBtn).toBeDefined()

    // Click expand button in header
    fireEvent.click(expandBtn)
    expect(useAppStore.getState().isSidebarCollapsed).toBe(false)
  })

  it('supports dragging documents into folders and back to root', () => {
    const onMoveDocumentToFolder = vi.fn()
    const onMoveFolder = vi.fn()

    useAppStore.setState({
      folders: [
        {
          id: 'f_1',
          parent_id: null,
          name: '文件夹A',
          sort_order: 'a0',
          created_at: 1,
          updated_at: 1,
        },
      ],
      documents: [
        {
          id: 'd_root',
          title: '根文档',
          folder_id: null,
          sort_order: 'a0',
          created_at: 1,
          updated_at: 1,
        },
        {
          id: 'd_in_folder',
          title: '子文档',
          folder_id: 'f_1',
          sort_order: 'a0',
          created_at: 1,
          updated_at: 1,
        },
      ],
    })

    render(
      <Sidebar
        onMoveDocumentToFolder={onMoveDocumentToFolder}
        onMoveFolder={onMoveFolder}
      />
    )

    const rootDocEl = screen.getByTestId('sidebar-doc-d_root')
    const folderRowEl = screen.getByTestId('sidebar-folder-row-f_1')
    const rootDropzone = screen.getByTestId('sidebar-root-dropzone')

    // 1. Drag root doc into folder f_1
    fireEvent.dragStart(rootDocEl)
    fireEvent.dragOver(folderRowEl)
    fireEvent.drop(folderRowEl)
    expect(onMoveDocumentToFolder).toHaveBeenCalledWith('d_root', 'f_1')

    // 2. Drag nested doc back to root dropzone
    const nestedDocEl = screen.getByTestId('sidebar-doc-d_in_folder')
    fireEvent.dragStart(nestedDocEl)
    fireEvent.dragOver(rootDropzone)
    fireEvent.drop(rootDropzone)
    expect(onMoveDocumentToFolder).toHaveBeenCalledWith('d_in_folder', null)
  })

  it('opens a non-modal anchor-positioned tag popover and allows selecting tags without prematurely closing', async () => {
    const db = await createSqliteAdapter({ inMemory: true })
    const tagRepo = new TagRepository(db)
    const folderRepo = new FolderRepository(db)
    const docRepo = new DocumentRepository(db)
    const schemaCache = new TagSchemaCache(db)

    const tag = tagRepo.createTag({ id: 't_hero', name: '主角' })
    const doc = docRepo.createDocument({ id: 'doc_tag_test', title: '测试文档' })
    useAppStore.setState({ documents: [doc], folders: [] })

    render(
      <ContextMenuProvider>
        <Sidebar
          tagRepo={tagRepo}
          folderRepo={folderRepo}
          tagSchemaCache={schemaCache}
        />
      </ContextMenuProvider>
    )

    // Inline hover tag button should no longer be rendered; open via context menu instead
    expect(screen.queryByTestId(`sidebar-doc-tag-btn-${doc.id}`)).toBeNull()
    fireEvent.contextMenu(screen.getByTestId(`sidebar-doc-${doc.id}`), { clientX: 120, clientY: 160 })
    const tagMenuItem = screen.getByTestId('context-menu-item-tag')
    fireEvent.click(tagMenuItem)

    const popover = screen.getByTestId('sidebar-tag-popover')
    expect(popover).toBeDefined()
    // Should NOT render a modal dialog backdrop
    expect(document.querySelector('[data-slot="dialog-overlay"]')).toBeNull()

    // Click "+ 标签" inside EntityTagBar -> opens TagAutocompleteModal
    const addBtn = await screen.findByTestId(`add-entity-tag-btn-document-${doc.id}`)
    fireEvent.click(addBtn)

    // Click tag option inside portal -> must NOT prematurely close popover, and must persist tag
    const selectTagBtn = await screen.findByTestId(`select-tag-${tag.id}`)
    fireEvent.mouseDown(selectTagBtn)
    fireEvent.click(selectTagBtn)

    await waitFor(() => {
      expect(tagRepo.getEntityTags('document', doc.id)).toEqual([tag.id])
    })
    expect(screen.getByTestId('sidebar-tag-popover')).toBeDefined()
    expect(await screen.findByTestId(`tag-badge-${tag.id}`)).toBeDefined()
  })

  it('separates docs and assets trees, navigates to database folder on click, and reorders sections via drag-and-drop', () => {
    useAppStore.setState({
      folders: [
        {
          id: 'f_note',
          parent_id: null,
          root_id: null,
          relative_path: null,
          name: '笔记目录',
          sort_order: 'a0',
          created_at: 1,
          updated_at: 1,
        },
        {
          id: 'f_root',
          parent_id: null,
          root_id: 'root_1',
          relative_path: '',
          name: '素材根目录',
          sort_order: 'a0',
          created_at: 1,
          updated_at: 1,
        },
        {
          id: 'f_sub',
          parent_id: 'f_root',
          root_id: 'root_1',
          relative_path: '角色图',
          name: '角色图',
          sort_order: 'a0',
          created_at: 1,
          updated_at: 1,
        },
      ],
    })

    render(<Sidebar />)

    // Both sections exist; clicking asset subfolder switches to database view and selects it
    expect(screen.getByTestId('sidebar-folder-f_note')).toBeDefined()
    const subRow = screen.getByTestId('sidebar-folder-row-f_sub')
    fireEvent.click(subRow)

    expect(useAppStore.getState().activeView).toBe('database')
    expect(useAppStore.getState().selectedDatabaseFolderId).toBe('f_sub')
    expect(useAppStore.getState().selectedDatabaseRootId).toBe('root_1')

    // Drag assets section header onto docs section header -> swaps order
    const assetsHeader = screen.getByTestId('sidebar-section-header-assets')
    const docsDrop = screen.getByTestId('sidebar-root-dropzone')
    fireEvent.dragStart(assetsHeader)
    fireEvent.dragOver(docsDrop)
    fireEvent.drop(docsDrop)

    expect(useAppStore.getState().sidebarSectionOrder).toEqual(['assets', 'docs'])
  })

  it('resizes sidebar width by dragging and resets on double click', () => {
    render(<Sidebar />)

    const sidebar = screen.getByTestId('sidebar')
    const handle = screen.getByTestId('sidebar-resize-handle')
    expect(sidebar.style.width).toBe('256px')

    // Drag right by +80px -> 336px
    fireEvent.mouseDown(handle, { button: 0, clientX: 256 })
    fireEvent.mouseMove(window, { clientX: 336 })
    fireEvent.mouseUp(window)
    expect(useAppStore.getState().sidebarWidth).toBe(336)
    expect(sidebar.style.width).toBe('336px')

    // Clamp below min (200px)
    fireEvent.mouseDown(handle, { button: 0, clientX: 336 })
    fireEvent.mouseMove(window, { clientX: 50 })
    fireEvent.mouseUp(window)
    expect(useAppStore.getState().sidebarWidth).toBe(200)

    // Clamp above max (480px)
    fireEvent.mouseDown(handle, { button: 0, clientX: 200 })
    fireEvent.mouseMove(window, { clientX: 900 })
    fireEvent.mouseUp(window)
    expect(useAppStore.getState().sidebarWidth).toBe(480)

    // Double click resets to default (256px)
    fireEvent.doubleClick(handle)
    expect(useAppStore.getState().sidebarWidth).toBe(256)
  })

  it('opens global context menu for doc folders and asset folders and triggers actions', () => {
    const onCreateDocument = vi.fn()
    const onCreateFolder = vi.fn()
    const onRenameFolder = vi.fn()
    const onDeleteFolder = vi.fn()
    const onRevealFolder = vi.fn()

    useAppStore.setState({
      folders: [
        {
          id: 'f_note',
          parent_id: null,
          root_id: null,
          relative_path: null,
          name: '笔记目录',
          sort_order: 'a0',
          created_at: 1,
          updated_at: 1,
        },
        {
          id: 'f_asset_sub',
          parent_id: null,
          root_id: 'root_1',
          relative_path: '角色图',
          name: '角色图',
          sort_order: 'a0',
          created_at: 1,
          updated_at: 1,
        },
      ],
    })

    render(
      <ContextMenuProvider>
        <Sidebar
          onCreateDocument={onCreateDocument}
          onCreateFolder={onCreateFolder}
          onRenameFolder={onRenameFolder}
          onDeleteFolder={onDeleteFolder}
          onRevealFolder={onRevealFolder}
        />
      </ContextMenuProvider>
    )

    // Doc folder context menu -> create document
    fireEvent.contextMenu(screen.getByTestId('sidebar-folder-row-f_note'), { clientX: 80, clientY: 120 })
    expect(screen.getByTestId('global-context-menu')).toBeDefined()
    fireEvent.click(screen.getByTestId('context-menu-item-create-doc'))
    expect(onCreateDocument).toHaveBeenCalledWith('f_note')
    expect(screen.queryByTestId('global-context-menu')).toBeNull()

    // Asset folder context menu -> rename & reveal & trash
    fireEvent.contextMenu(screen.getByTestId('sidebar-folder-row-f_asset_sub'), { clientX: 80, clientY: 220 })
    fireEvent.click(screen.getByTestId('context-menu-item-rename'))
    expect(onRenameFolder).toHaveBeenCalledWith(expect.objectContaining({ id: 'f_asset_sub' }))

    fireEvent.contextMenu(screen.getByTestId('sidebar-folder-row-f_asset_sub'), { clientX: 80, clientY: 220 })
    fireEvent.click(screen.getByTestId('context-menu-item-reveal'))
    expect(onRevealFolder).toHaveBeenCalledWith('f_asset_sub')

    // Escape dismisses open context menu
    fireEvent.contextMenu(screen.getByTestId('sidebar-folder-row-f_asset_sub'), { clientX: 80, clientY: 220 })
    expect(screen.getByTestId('global-context-menu')).toBeDefined()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByTestId('global-context-menu')).toBeNull()
  })
})
