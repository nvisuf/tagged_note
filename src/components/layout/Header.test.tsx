import { render, screen, fireEvent, act } from '@testing-library/react'
import { describe, it, expect, beforeEach } from 'vitest'
import { Header } from './Header'
import { useAppStore } from '../../store/useAppStore'

describe('Header Title and View Rendering', () => {
  beforeEach(() => {
    useAppStore.setState({
      activeView: 'home',
      activeDocumentId: null,
      documents: [],
      isSidebarCollapsed: false,
    })
  })

  it('renders "主页" when activeView is home', () => {
    useAppStore.setState({ activeView: 'home' })
    render(<Header />)
    expect(screen.getByText('主页')).toBeDefined()
  })

  it('renders "TipTap 编辑器" when activeView is tiptap', () => {
    useAppStore.setState({ activeView: 'tiptap' })
    render(<Header />)
    expect(screen.getByText('TipTap 编辑器')).toBeDefined()
  })

  it('renders "相册" when activeView is gallery', () => {
    useAppStore.setState({ activeView: 'gallery' })
    render(<Header />)
    expect(screen.getByText('相册')).toBeDefined()
  })

  it('renders "标签管理与关系图谱" when activeView is tags', () => {
    useAppStore.setState({ activeView: 'tags' })
    render(<Header />)
    expect(screen.getByText('标签管理与关系图谱')).toBeDefined()
  })

  it('renders "全局检索与属性查询" when activeView is search', () => {
    useAppStore.setState({ activeView: 'search' })
    render(<Header />)
    expect(screen.getByText('全局检索与属性查询')).toBeDefined()
  })

  it('renders "数据库" when activeView is database', () => {
    useAppStore.setState({ activeView: 'database' })
    render(<Header />)
    expect(screen.getByText('数据库')).toBeDefined()
  })

  it('renders "集成测试与调试" when activeView is test', () => {
    useAppStore.setState({ activeView: 'test' })
    render(<Header />)
    expect(screen.getByText('集成测试与调试')).toBeDefined()
  })

  it('renders "回收站" when activeView is trash', () => {
    useAppStore.setState({ activeView: 'trash' })
    render(<Header />)
    expect(screen.getByText('回收站')).toBeDefined()
  })

  it('renders "文档编辑" when activeView is editor and no document is selected', () => {
    useAppStore.setState({ activeView: 'editor', activeDocumentId: null, documents: [] })
    render(<Header />)
    expect(screen.getByText('文档编辑')).toBeDefined()
  })

  it('renders active document title in header tab when activeView is editor and document exists', () => {
    useAppStore.setState({
      activeView: 'editor',
      activeDocumentId: 'doc-1',
      documents: [
        {
          id: 'doc-1',
          title: '我的测试笔记',
          created_at: Date.now(),
          updated_at: Date.now(),
        },
      ],
    })

    render(<Header />)
    expect(screen.getByText('我的测试笔记')).toBeDefined()
  })

  it('navigates back and forward through view/folder history', () => {
    useAppStore.setState({
      activeView: 'home',
      activeDocumentId: null,
      selectedDatabaseFolderId: null,
      selectedDatabaseRootId: null,
      databaseShowMissingOnly: false,
      selectedTagId: null,
      navHistory: [
        {
          activeView: 'home',
          activeDocumentId: null,
          selectedDatabaseFolderId: null,
          selectedDatabaseRootId: null,
          databaseShowMissingOnly: false,
          selectedTagId: null,
        },
      ],
      navHistoryIndex: 0,
    })

    render(<Header />)
    const backBtn = screen.getByTestId('nav-back-btn') as HTMLButtonElement
    const forwardBtn = screen.getByTestId('nav-forward-btn') as HTMLButtonElement
    expect(backBtn.disabled).toBe(true)
    expect(forwardBtn.disabled).toBe(true)

    act(() => {
      useAppStore.getState().setActiveView('tags')
      useAppStore.getState().selectDatabaseFolder('f_1', 'root_1')
    })

    expect(useAppStore.getState().activeView).toBe('database')
    expect(useAppStore.getState().selectedDatabaseFolderId).toBe('f_1')
    expect(backBtn.disabled).toBe(false)

    fireEvent.click(backBtn)
    expect(useAppStore.getState().activeView).toBe('tags')
    expect(forwardBtn.disabled).toBe(false)

    fireEvent.click(backBtn)
    expect(useAppStore.getState().activeView).toBe('home')
    expect(backBtn.disabled).toBe(true)

    fireEvent.click(forwardBtn)
    expect(useAppStore.getState().activeView).toBe('tags')
  })
})
