import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, beforeEach } from 'vitest'
import { Sidebar } from './Sidebar'
import { Header } from './Header'
import { useAppStore } from '../../store/useAppStore'

describe('Sidebar Navigation and Controls', () => {
  beforeEach(() => {
    useAppStore.setState({
      activeView: 'editor',
      activeDocumentId: null,
      theme: 'light',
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
})
