import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { QuerySearchView } from './QuerySearchView'
import { createSqliteAdapter } from '../db/sqlite-adapter'
import { DocumentRepository } from '../db/repositories/document-repo'
import { BlockRepository } from '../db/repositories/block-repo'
import { TagRepository } from '../db/repositories/tag-repo'
import { QueryRepository } from '../db/repositories/query-repo'

describe('QuerySearchView Integration', () => {
  let docRepo: DocumentRepository
  let blockRepo: BlockRepository
  let tagRepo: TagRepository
  let queryRepo: QueryRepository

  beforeEach(async () => {
    const db = await createSqliteAdapter({ inMemory: true })
    docRepo = new DocumentRepository(db)
    blockRepo = new BlockRepository(db)
    tagRepo = new TagRepository(db)
    queryRepo = new QueryRepository(db)

    // Setup document and blocks
    docRepo.createDocument({ id: 'doc_1', title: '鬼泣动作分析' })

    blockRepo.createBlock({
      id: 'block_1',
      document_id: 'doc_1',
      parent_block_id: null,
      type: 'paragraph',
      content_json: '{}',
      content_text: '维吉尔的疾走居合连招威力巨大',
      sort_order: 'a0',
    })

    blockRepo.createBlock({
      id: 'block_2',
      document_id: 'doc_1',
      parent_block_id: null,
      type: 'paragraph',
      content_json: '{}',
      content_text: '但丁使用叛逆之刃进行百万突刺',
      sort_order: 'a1',
    })

    // Setup tags
    tagRepo.createTag({ id: 'tag_vergil', name: '维吉尔', icon: '⚔️' })
    tagRepo.createTag({ id: 'tag_dante', name: '但丁', icon: '🍕' })

    // Setup properties
    tagRepo.createProperty({ id: 'prop_franchise', name: '所属代数', type: 'text' })
    tagRepo.createProperty({ id: 'prop_damage', name: '伤害数值', type: 'number' })
    tagRepo.attachPropertyToTag('tag_vergil', 'prop_franchise')
    tagRepo.attachPropertyToTag('tag_vergil', 'prop_damage')

    // Setup presets
    tagRepo.createTagPreset({
      id: 'preset_3v',
      tag_id: 'tag_vergil',
      name: '3v',
      icon: '⚡',
      preset_values: { prop_franchise: 'dmc3' },
    })

    // Attach tags and values to blocks
    tagRepo.setBlockTags('block_1', ['tag_vergil'])
    tagRepo.setBlockTagValue({
      block_id: 'block_1',
      tag_id: 'tag_vergil',
      property_id: 'prop_franchise',
      val_json: JSON.stringify('dmc3'),
    })
    tagRepo.setBlockTagValue({
      block_id: 'block_1',
      tag_id: 'tag_vergil',
      property_id: 'prop_damage',
      val_json: JSON.stringify(100),
      val_num_min: 100,
      val_num_max: 100,
    })

    tagRepo.setBlockTags('block_2', ['tag_dante'])
  })

  it('performs full-text search', async () => {
    const onNav = vi.fn()
    render(<QuerySearchView queryRepo={queryRepo} tagRepo={tagRepo} onNavigateToDocument={onNav} />)

    const input = screen.getByTestId('fts-search-input')
    fireEvent.change(input, { target: { value: '居合' } })
    fireEvent.click(screen.getByTestId('fts-search-btn'))

    expect(await screen.findByText(/维吉尔的疾走居合连招威力巨大/)).toBeDefined()
    expect(screen.queryByText(/但丁使用叛逆之刃/)).toBeNull()

    // Clicking search result calls navigate
    fireEvent.click(screen.getByTestId('search-result-block-block_1'))
    expect(onNav).toHaveBeenCalledWith('doc_1', 'block_1')
  })

  it('displays search box for target tag and includes both tags and presets in autocomplete dropdown', async () => {
    render(<QuerySearchView queryRepo={queryRepo} tagRepo={tagRepo} onNavigateToDocument={vi.fn()} />)

    // Switch to property tab
    fireEvent.click(screen.getByTestId('tab-property'))

    const targetSearchInput = screen.getByTestId('target-tag-search-input')
    expect(targetSearchInput).toBeDefined()

    // Focus input opens dropdown
    fireEvent.focus(targetSearchInput)

    const dropdown = screen.getByTestId('target-autocomplete-dropdown')
    expect(dropdown).toBeDefined()

    // Dropdown contains "全部标签"
    expect(screen.getByTestId('target-option-all')).toBeDefined()

    // Dropdown contains tags
    expect(await screen.findByTestId('target-tag-option-tag_vergil')).toBeDefined()
    expect(screen.getByTestId('target-tag-option-tag_dante')).toBeDefined()

    // Dropdown contains presets!
    expect(screen.getByTestId('target-preset-option-preset_3v')).toBeDefined()
    expect(screen.getByText(/3v/)).toBeDefined()
    expect(screen.getByText(/所属代数:dmc3/)).toBeDefined()
  })

  it('filters autocomplete suggestions by query keyword', async () => {
    render(<QuerySearchView queryRepo={queryRepo} tagRepo={tagRepo} onNavigateToDocument={vi.fn()} />)

    fireEvent.click(screen.getByTestId('tab-property'))
    const targetSearchInput = screen.getByTestId('target-tag-search-input')

    // Search for "3v"
    fireEvent.change(targetSearchInput, { target: { value: '3v' } })

    // Preset "3v" should be visible
    expect(await screen.findByTestId('target-preset-option-preset_3v')).toBeDefined()
    // Other tag "但丁" should be filtered out
    expect(screen.queryByTestId('target-tag-option-tag_dante')).toBeNull()
  })

  it('queries blocks matching a selected preset', async () => {
    render(<QuerySearchView queryRepo={queryRepo} tagRepo={tagRepo} onNavigateToDocument={vi.fn()} />)

    fireEvent.click(screen.getByTestId('tab-property'))
    const targetSearchInput = screen.getByTestId('target-tag-search-input')

    fireEvent.focus(targetSearchInput)
    // Select the preset "3v"
    fireEvent.click(await screen.findByTestId('target-preset-option-preset_3v'))

    // Pill indicator should appear
    expect(screen.getByText(/快捷: 3v/)).toBeDefined()

    // Click query
    fireEvent.click(screen.getByTestId('property-query-btn'))

    // Block 1 matches preset 3v (franchise = dmc3)
    expect(await screen.findByText(/维吉尔的疾走居合连招威力巨大/)).toBeDefined()
    expect(screen.queryByText(/但丁使用叛逆之刃/)).toBeNull()
  })

  it('queries blocks by selected tag and numerical property range', async () => {
    render(<QuerySearchView queryRepo={queryRepo} tagRepo={tagRepo} onNavigateToDocument={vi.fn()} />)

    fireEvent.click(screen.getByTestId('tab-property'))
    const targetSearchInput = screen.getByTestId('target-tag-search-input')

    fireEvent.focus(targetSearchInput)
    // Select tag "维吉尔"
    fireEvent.click(await screen.findByTestId('target-tag-option-tag_vergil'))

    // Select damage property
    const propSelect = screen.getByTestId('filter-property-select')
    await waitFor(() => expect(propSelect.querySelector('option[value="prop_damage"]')).not.toBeNull())
    fireEvent.change(propSelect, { target: { value: 'prop_damage' } })

    // Set range [50, 150]
    fireEvent.change(await screen.findByTestId('num-min-input'), { target: { value: '50' } })
    fireEvent.change(screen.getByTestId('num-max-input'), { target: { value: '150' } })

    fireEvent.click(screen.getByTestId('property-query-btn'))
    expect(await screen.findByText(/维吉尔的疾走居合连招威力巨大/)).toBeDefined()

    // Narrow range to [200, 300] -> should match 0
    fireEvent.change(screen.getByTestId('num-min-input'), { target: { value: '200' } })
    fireEvent.change(screen.getByTestId('num-max-input'), { target: { value: '300' } })

    fireEvent.click(screen.getByTestId('property-query-btn'))
    await waitFor(() => expect(screen.queryByText(/维吉尔的疾走居合连招威力巨大/)).toBeNull())
  })

  it('clears target selection when clear button is clicked', async () => {
    render(<QuerySearchView queryRepo={queryRepo} tagRepo={tagRepo} onNavigateToDocument={vi.fn()} />)

    fireEvent.click(screen.getByTestId('tab-property'))
    const targetSearchInput = screen.getByTestId('target-tag-search-input')

    fireEvent.focus(targetSearchInput)
    fireEvent.click(await screen.findByTestId('target-tag-option-tag_vergil'))
    expect(screen.getByText(/标签: 维吉尔/)).toBeDefined()

    // Clear target
    fireEvent.click(screen.getByTestId('clear-target-btn'))
    expect(screen.queryByText(/标签: 维吉尔/)).toBeNull()
    expect((targetSearchInput as HTMLInputElement).value).toBe('')
  })

  it('renders dynamic enum capsules for select property and filters blocks by clicked option pill', async () => {
    // Setup select property
    tagRepo.createProperty({
      id: 'prop_element',
      name: '属性属性',
      type: 'select',
      options_json: JSON.stringify({
        options: [
          { id: 'opt_dark', value: '暗', color: '#3b82f6' },
          { id: 'opt_light', value: '光', color: '#f59e0b' },
        ],
      }),
    })
    tagRepo.attachPropertyToTag('tag_vergil', 'prop_element')
    tagRepo.setBlockTagValue({
      block_id: 'block_1',
      tag_id: 'tag_vergil',
      property_id: 'prop_element',
      val_json: JSON.stringify('暗'),
    })

    render(<QuerySearchView queryRepo={queryRepo} tagRepo={tagRepo} onNavigateToDocument={vi.fn()} />)

    fireEvent.click(screen.getByTestId('tab-property'))
    const targetSearchInput = screen.getByTestId('target-tag-search-input')
    fireEvent.focus(targetSearchInput)
    fireEvent.click(await screen.findByTestId('target-tag-option-tag_vergil'))

    // Select the select property
    const propSelect = screen.getByTestId('filter-property-select')
    await waitFor(() => expect(propSelect.querySelector('option[value="prop_element"]')).not.toBeNull())
    fireEvent.change(propSelect, { target: { value: 'prop_element' } })

    // Option pills should be rendered
    expect(await screen.findByTestId('option-pill-all')).toBeDefined()
    expect(screen.getByTestId('option-pill-opt_dark')).toBeDefined()
    expect(screen.getByTestId('option-pill-opt_light')).toBeDefined()

    // Click '暗' capsule
    fireEvent.click(screen.getByTestId('option-pill-opt_dark'))
    fireEvent.click(screen.getByTestId('property-query-btn'))

    expect(await screen.findByText(/维吉尔的疾走居合连招威力巨大/)).toBeDefined()

    // Click '光' capsule
    fireEvent.click(screen.getByTestId('option-pill-opt_light'))
    fireEvent.click(screen.getByTestId('property-query-btn'))

    await waitFor(() => expect(screen.queryByText(/维吉尔的疾走居合连招威力巨大/)).toBeNull())
  })

  it('supports number operators (gte, lte, eq)', async () => {
    render(<QuerySearchView queryRepo={queryRepo} tagRepo={tagRepo} onNavigateToDocument={vi.fn()} />)

    fireEvent.click(screen.getByTestId('tab-property'))
    const targetSearchInput = screen.getByTestId('target-tag-search-input')
    fireEvent.focus(targetSearchInput)
    fireEvent.click(await screen.findByTestId('target-tag-option-tag_vergil'))

    // Select damage property
    const propSelect = screen.getByTestId('filter-property-select')
    await waitFor(() => expect(propSelect.querySelector('option[value="prop_damage"]')).not.toBeNull())
    fireEvent.change(propSelect, { target: { value: 'prop_damage' } })

    // Operator gte
    const opSelect = await screen.findByTestId('num-op-select')
    fireEvent.change(opSelect, { target: { value: 'gte' } })
    fireEvent.change(screen.getByTestId('num-min-input'), { target: { value: '100' } })
    fireEvent.click(screen.getByTestId('property-query-btn'))
    expect(await screen.findByText(/维吉尔的疾走居合连招威力巨大/)).toBeDefined()

    fireEvent.change(screen.getByTestId('num-min-input'), { target: { value: '101' } })
    fireEvent.click(screen.getByTestId('property-query-btn'))
    await waitFor(() => expect(screen.queryByText(/维吉尔的疾走居合连招威力巨大/)).toBeNull())

    // Operator lte
    fireEvent.change(opSelect, { target: { value: 'lte' } })
    fireEvent.change(screen.getByTestId('num-max-input'), { target: { value: '100' } })
    fireEvent.click(screen.getByTestId('property-query-btn'))
    expect(await screen.findByText(/维吉尔的疾走居合连招威力巨大/)).toBeDefined()

    fireEvent.change(screen.getByTestId('num-max-input'), { target: { value: '99' } })
    fireEvent.click(screen.getByTestId('property-query-btn'))
    await waitFor(() => expect(screen.queryByText(/维吉尔的疾走居合连招威力巨大/)).toBeNull())

    // Operator eq
    fireEvent.change(opSelect, { target: { value: 'eq' } })
    fireEvent.change(screen.getByTestId('num-min-input'), { target: { value: '100' } })
    fireEvent.click(screen.getByTestId('property-query-btn'))
    expect(await screen.findByText(/维吉尔的疾走居合连招威力巨大/)).toBeDefined()

    fireEvent.change(screen.getByTestId('num-min-input'), { target: { value: '99' } })
    fireEvent.click(screen.getByTestId('property-query-btn'))
    await waitFor(() => expect(screen.queryByText(/维吉尔的疾走居合连招威力巨大/)).toBeNull())
  })

  it('supports cascading query for parent category tags with toggleable checkbox', async () => {
    // Create parent tag Capcom, make it parent of Vergil
    tagRepo.createTag({ id: 'tag_capcom', name: '卡普空' })
    tagRepo.addParentTag('tag_vergil', 'tag_capcom')

    render(<QuerySearchView queryRepo={queryRepo} tagRepo={tagRepo} onNavigateToDocument={vi.fn()} />)

    fireEvent.click(screen.getByTestId('tab-property'))
    const targetSearchInput = screen.getByTestId('target-tag-search-input')

    fireEvent.focus(targetSearchInput)
    fireEvent.click(await screen.findByTestId('target-tag-option-tag_capcom'))

    // Cascading checkbox should be visible and checked by default
    const checkbox = screen.getByTestId('cascade-descendants-checkbox') as HTMLInputElement
    expect(checkbox).toBeDefined()
    expect(checkbox.checked).toBe(true)

    // Execute query with cascade -> matches Vergil's block!
    fireEvent.click(screen.getByTestId('property-query-btn'))
    expect(await screen.findByText(/维吉尔的疾走居合连招威力巨大/)).toBeDefined()

    // Uncheck cascade checkbox
    fireEvent.click(checkbox)
    expect(checkbox.checked).toBe(false)

    // Execute query without cascade -> Capcom itself has no blocks
    fireEvent.click(screen.getByTestId('property-query-btn'))
    await waitFor(() => expect(screen.queryByText(/维吉尔的疾走居合连招威力巨大/)).toBeNull())
  })

  it('defaults filter property to all properties ("") initially and when switching tags', async () => {
    render(<QuerySearchView queryRepo={queryRepo} tagRepo={tagRepo} onNavigateToDocument={vi.fn()} />)

    fireEvent.click(screen.getByTestId('tab-property'))
    const propSelect = screen.getByTestId('filter-property-select') as HTMLSelectElement
    expect(propSelect.value).toBe('')

    // Select tag "维吉尔" which has multiple properties
    const targetSearchInput = screen.getByTestId('target-tag-search-input')
    fireEvent.focus(targetSearchInput)
    fireEvent.click(await screen.findByTestId('target-tag-option-tag_vergil'))

    // Should still default to "" (全部属性)
    expect(propSelect.value).toBe('')

    // Querying directly finds Vergil's blocks without requiring a property filter
    fireEvent.click(screen.getByTestId('property-query-btn'))
    expect(await screen.findByText(/维吉尔的疾走居合连招威力巨大/)).toBeDefined()

    // Manually selecting a property and then switching tags should reset back to ""
    await waitFor(() => expect(propSelect.querySelector('option[value="prop_damage"]')).not.toBeNull())
    fireEvent.change(propSelect, { target: { value: 'prop_damage' } })
    expect(propSelect.value).toBe('prop_damage')

    // Change target search query to empty to see all tags in dropdown
    fireEvent.change(targetSearchInput, { target: { value: '' } })
    fireEvent.click(await screen.findByTestId('target-tag-option-tag_dante'))
    await waitFor(() => expect(propSelect.value).toBe(''))
  })
})
