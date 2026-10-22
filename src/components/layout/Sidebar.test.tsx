import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, beforeEach } from 'vitest'
import { Sidebar } from './Sidebar'
import { useAppStore } from '../../store/useAppStore'

describe('Sidebar Navigation and Controls', () => {
  beforeEach(() => {
    useAppStore.setState({
      activeView: 'editor',
      activeDocumentId: null,
      theme: 'light',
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

    // Theme toggle
    const themeBtn = screen.getByTestId('theme-toggle')
    fireEvent.click(themeBtn)
    expect(useAppStore.getState().theme).toBe('dark')
  })
})
