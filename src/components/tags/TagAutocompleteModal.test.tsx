import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { TagAutocompleteModal } from './TagAutocompleteModal'
import type { Tag, TagPreset } from '../../types/domain'

describe('TagAutocompleteModal with Presets', () => {
  const mockTags: Tag[] = [
    {
      id: 'tag_vergil',
      name: '维吉尔',
      icon: '🗡️',
      created_at: 1000,
      updated_at: 1000,
    },
    {
      id: 'tag_dante',
      name: '但丁',
      icon: '🔫',
      created_at: 1000,
      updated_at: 1000,
    },
  ]

  const mockPresets: TagPreset[] = [
    {
      id: 'preset_3v',
      tag_id: 'tag_vergil',
      name: '3v',
      icon: '⚡',
      preset_values: { prop_franchise: 'dmc3' },
      created_at: 1000,
      updated_at: 1000,
    },
  ]

  it('renders presets and base tags, and triggers onSelectPreset on click', () => {
    const onSelectTag = vi.fn()
    const onSelectPreset = vi.fn()
    const onClose = vi.fn()

    render(
      <TagAutocompleteModal
        existingTags={mockTags}
        presets={mockPresets}
        currentTagIds={[]}
        onSelectTag={onSelectTag}
        onSelectPreset={onSelectPreset}
        onCreateTag={vi.fn()}
        onClose={onClose}
      />
    )

    // Preset should be listed
    expect(screen.getByText('#3v')).toBeDefined()
    expect(screen.getByText('dmc3')).toBeDefined()
    expect(screen.getByText('维吉尔')).toBeDefined()

    // Click preset
    fireEvent.click(screen.getByTestId('select-preset-3v'))

    expect(onSelectPreset).toHaveBeenCalledWith(mockPresets[0])
    expect(onClose).toHaveBeenCalled()
  })

  it('filters presets and tags according to search query', () => {
    const onSelectPreset = vi.fn()

    render(
      <TagAutocompleteModal
        existingTags={mockTags}
        presets={mockPresets}
        currentTagIds={[]}
        onSelectTag={vi.fn()}
        onSelectPreset={onSelectPreset}
        onCreateTag={vi.fn()}
        onClose={vi.fn()}
      />
    )

    const searchInput = screen.getByPlaceholderText(/搜索标签或快捷别名/i)
    fireEvent.change(searchInput, { target: { value: '3v' } })

    expect(screen.getByText('#3v')).toBeDefined()
    // '但丁' should be filtered out
    expect(screen.queryByText('但丁')).toBeNull()
  })

  it('supports keyboard ArrowDown/ArrowUp/Enter navigation and filter mode options', () => {
    const onSelectTag = vi.fn()
    const onSelectPreset = vi.fn()
    const onClose = vi.fn()

    render(
      <TagAutocompleteModal
        existingTags={mockTags}
        presets={mockPresets}
        currentTagIds={[]}
        allowCreate={false}
        keepOpenOnSelect
        onSelectTag={onSelectTag}
        onSelectPreset={onSelectPreset}
        onClose={onClose}
      />
    )

    const searchInput = screen.getByPlaceholderText(/搜索标签或快捷别名/i)
    // Order: preset 3v (0) -> tag_vergil (1) -> tag_dante (2)
    fireEvent.keyDown(searchInput, { key: 'ArrowDown' })
    fireEvent.keyDown(searchInput, { key: 'ArrowDown' })
    fireEvent.keyDown(searchInput, { key: 'Enter' })

    expect(onSelectTag).toHaveBeenCalledWith(mockTags[1])
    // keepOpenOnSelect=true keeps modal open after Enter
    expect(onClose).not.toHaveBeenCalled()

    // allowCreate=false hides create option even for unknown query
    fireEvent.change(searchInput, { target: { value: '不存在的标签' } })
    expect(screen.queryByTestId('create-tag-option')).toBeNull()
  })

  it('supports alias search, excludeTagIds, and showAllOption', () => {
    const tagsWithAliases: Tag[] = [
      { ...mockTags[0], aliases: ['Vergil', 'BlueCoat'] },
      { ...mockTags[1], aliases: ['Dante'] },
    ]
    const onSelectAll = vi.fn()
    const onSelectTag = vi.fn()

    render(
      <TagAutocompleteModal
        existingTags={tagsWithAliases}
        presets={mockPresets}
        currentTagIds={[]}
        excludeTagIds={['tag_dante']}
        showAllOption
        allowCreate={false}
        onSelectAll={onSelectAll}
        onSelectTag={onSelectTag}
        onClose={vi.fn()}
      />
    )

    expect(screen.getByTestId('target-option-all')).toBeInTheDocument()
    expect(screen.queryByTestId('select-tag-tag_dante')).toBeNull()

    const searchInput = screen.getByTestId('tag-autocomplete-search-input')
    fireEvent.change(searchInput, { target: { value: 'bluecoat' } })
    expect(screen.getByTestId('select-tag-tag_vergil')).toBeInTheDocument()
    expect(screen.getByTestId('tag-alias-hint-tag_vergil')).toHaveTextContent('别名: BlueCoat')

    // Clearing search and hitting Enter selects the "all" option at index 0
    fireEvent.change(searchInput, { target: { value: '' } })
    fireEvent.keyDown(searchInput, { key: 'Enter' })
    expect(onSelectAll).toHaveBeenCalledTimes(1)
  })
})

