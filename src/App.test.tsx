import { render, screen } from '@testing-library/react'
import { describe, it, expect } from 'vitest'
import App from './App'
import { getDatabaseService } from './db/database-service'

describe('App Root', () => {
  it('renders application shell', async () => {
    render(<App />)
    expect(screen.getByTestId('app-shell')).toBeDefined()
  })

  it('provides singleton database services across repeated calls', async () => {
    const s1 = await getDatabaseService()
    const s2 = await getDatabaseService()
    expect(s1).toBe(s2)
    expect(s1.docRepo).toBe(s2.docRepo)
    expect(s1.tagRepo).toBe(s2.tagRepo)
  })
})
