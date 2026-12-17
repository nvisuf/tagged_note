import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { Sidebar } from './Sidebar'
import { Header } from './Header'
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
    })
  })

  it('navigates between views and toggles theme', () => {
    render(<Sidebar />)

    // Tag manager button
    const tagBtn = screen.getByRole('button', { name: /标签管理/i })
    fireEvent.click(tagBtn)
    expect(useAppStore.getState().activeView).toBe('tags')

    // Search button
    const searchBtn = screen.getByRole('button', { name: /检索与查询/i })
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
    expect(sidebar.className).toContain('w-64')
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
      <Sidebar
        tagRepo={tagRepo}
        folderRepo={folderRepo}
        tagSchemaCache={schemaCache}
      />
    )

    const tagTrigger = screen.getByTestId(`sidebar-doc-tag-btn-${doc.id}`)
    fireEvent.click(tagTrigger)

    const popover = screen.getByTestId('sidebar-tag-popover')
    expect(popover).toBeDefined()
    // Should NOT render a modal dialog backdrop
    expect(document.querySelector('[data-slot="dialog-overlay"]')).toBeNull()

    // Click "+ 标签" inside EntityTagBar -> opens TagAutocompleteModal
    const addBtn = screen.getByTestId(`add-entity-tag-btn-document-${doc.id}`)
    fireEvent.click(addBtn)

    // Click tag option inside portal -> must NOT prematurely close popover, and must persist tag
    const selectTagBtn = screen.getByTestId(`select-tag-${tag.id}`)
    fireEvent.mouseDown(selectTagBtn)
    fireEvent.click(selectTagBtn)

    expect(tagRepo.getEntityTags('document', doc.id)).toEqual([tag.id])
    expect(screen.getByTestId('sidebar-tag-popover')).toBeDefined()
    expect(screen.getByTestId(`tag-badge-${tag.id}`)).toBeDefined()
  })
})
