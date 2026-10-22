import { render, screen } from '@testing-library/react'
import { describe, it, expect } from 'vitest'
import App from './App'

describe('App Root', () => {
  it('renders application shell', () => {
    render(<App />)
    expect(screen.getByTestId('app-shell')).toBeDefined()
  })
})
