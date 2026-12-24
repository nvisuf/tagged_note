import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { RECENT_COLORS_MAX, useAppStore } from '../../store/useAppStore'
import { ColorPickerPanel } from './ColorPickerPanel'

describe('ColorPickerPanel & recentColors store', () => {
  beforeEach(() => {
    useAppStore.setState({ recentColors: [] })
  })

  it('deduplicates equivalent colors and caps recentColors at RECENT_COLORS_MAX', () => {
    const store = useAppStore.getState()
    store.addRecentColor('#ff0000')
    store.addRecentColor('rgb(255, 0, 0)')
    expect(useAppStore.getState().recentColors).toEqual(['#ff0000'])

    for (let i = 0; i < RECENT_COLORS_MAX + 5; i++) {
      useAppStore.getState().addRecentColor(`rgb(${i * 10}, 100, 150)`)
    }
    const recent = useAppStore.getState().recentColors
    expect(recent).toHaveLength(RECENT_COLORS_MAX)
    expect(recent[0]).toBe('#8c6496')
  })

  it('applies preset swatch, records to recentColors, and clears via clear button', () => {
    const onChange = vi.fn()
    const onCommit = vi.fn()

    render(
      <ColorPickerPanel
        title="字体颜色"
        presetVariant="text"
        value={null}
        onChange={onChange}
        onCommit={onCommit}
      />
    )

    const presets = screen.getAllByTestId('color-picker-preset-swatch')
    fireEvent.click(presets[1]) // #ef4444

    expect(onChange).toHaveBeenCalledWith('#ef4444')
    expect(onCommit).toHaveBeenCalledWith('#ef4444', { source: 'swatch' })
    expect(useAppStore.getState().recentColors).toEqual(['#ef4444'])
    expect(screen.getAllByTestId('color-picker-recent-swatch')).toHaveLength(1)

    fireEvent.click(screen.getByTestId('color-picker-clear-btn'))
    expect(onChange).toHaveBeenLastCalledWith(null)
    expect(onCommit).toHaveBeenLastCalledWith(null, { source: 'clear' })
  })

  it('updates RGBA color from HEX and numeric R/G/B/A% inputs', () => {
    const onChange = vi.fn()
    const onCommit = vi.fn()

    render(
      <ColorPickerPanel
        presetVariant="surface"
        value="rgba(59, 130, 246, 0.5)"
        onChange={onChange}
        onCommit={onCommit}
      />
    )

    const hexInput = screen.getByTestId('color-picker-hex-input')
    fireEvent.change(hexInput, { target: { value: '#10b98180' } })
    fireEvent.keyDown(hexInput, { key: 'Enter' })

    expect(onChange).toHaveBeenLastCalledWith('rgba(16, 185, 129, 0.5)')
    expect(onCommit).toHaveBeenLastCalledWith('rgba(16, 185, 129, 0.5)', { source: 'input' })

    const alphaInput = screen.getByTestId('color-picker-a-input')
    fireEvent.change(alphaInput, { target: { value: '25' } })
    fireEvent.blur(alphaInput)

    expect(onChange).toHaveBeenLastCalledWith('rgba(16, 185, 129, 0.25)')
    expect(useAppStore.getState().recentColors[0]).toBe('rgba(16, 185, 129, 0.25)')
  })
})
