import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { TagBadge } from './TagBadge'
import { useAppStore } from '../../store/useAppStore'
import type { Tag, TagProperty, BlockTagValue, TagPreset } from '../../types/domain'

describe('TagBadge and Property Popover', () => {
  const mockTag: Tag = {
    id: 'tag_vergil',
    name: '维吉尔',
    icon: '🗡️',
    color: '#3b82f6',
    created_at: 1000,
    updated_at: 1000,
  }

  const mockProps: TagProperty[] = [
    {
      id: 'prop_weapon',
      tag_id: 'tag_vergil',
      name: '武器',
      type: 'text',
    },
  ]

  const mockValues: BlockTagValue[] = [
    {
      block_id: 'b1',
      tag_id: 'tag_vergil',
      property_id: 'prop_weapon',
      val_json: JSON.stringify('阎魔刀'),
    },
  ]

  it('renders tag badge with icon and name', () => {
    render(
      <TagBadge
        tag={mockTag}
        properties={mockProps}
        values={mockValues}
        onUpdateValue={vi.fn()}
      />
    )

    expect(screen.getByText('维吉尔')).toBeDefined()
    expect(screen.getByText('🗡️')).toBeDefined()
  })

  it('reveals property popover on click and updates property value', () => {
    const onUpdateValue = vi.fn()
    render(
      <TagBadge
        tag={mockTag}
        properties={mockProps}
        values={mockValues}
        onUpdateValue={onUpdateValue}
      />
    )

    // Click badge to open popover
    fireEvent.click(screen.getByTestId('tag-badge-tag_vergil'))

    // Popover opens showing property name
    expect(screen.getByText('武器')).toBeDefined()

    // Input has current value
    const input = screen.getByDisplayValue('阎魔刀')
    fireEvent.change(input, { target: { value: '幻影剑' } })

    expect(onUpdateValue).toHaveBeenCalledWith('prop_weapon', '幻影剑', undefined, undefined)
  })

  it('renders select dropdown when property is select or multi_select with options', () => {
    const onUpdateValue = vi.fn()
    const selectProp: TagProperty = {
      id: 'prop_faction',
      tag_id: 'tag_vergil',
      name: '阵营',
      type: 'select',
      options_json: JSON.stringify({
        options: [
          { id: 'opt_1', type: 'text', value: '魔剑教团' },
          { id: 'opt_2', type: 'tag', value: '但丁', tag_id: 'tag_dante' },
        ],
      }),
    }

    render(
      <TagBadge
        tag={mockTag}
        properties={[selectProp]}
        values={[]}
        onUpdateValue={onUpdateValue}
      />
    )

    fireEvent.click(screen.getByTestId('tag-badge-tag_vergil'))

    const selectEl = screen.getByTestId('select-prop-prop_faction')
    expect(selectEl).toBeDefined()
    expect(screen.getByText('魔剑教团')).toBeDefined()
    expect(screen.getByText('#但丁')).toBeDefined()

    fireEvent.change(selectEl, { target: { value: '但丁' } })
    expect(onUpdateValue).toHaveBeenCalledWith('prop_faction', '但丁', undefined, undefined)
  })

  it('renders matched preset badge when block values match a preset', () => {
    const preset: TagPreset = {
      id: 'preset_3v',
      tag_id: 'tag_vergil',
      name: '3v',
      icon: '⚡',
      preset_values: { prop_weapon: '阎魔刀' },
      created_at: 1000,
      updated_at: 1000,
    }

    render(
      <TagBadge
        tag={mockTag}
        properties={mockProps}
        values={mockValues}
        presets={[preset]}
        onUpdateValue={vi.fn()}
      />
    )

    // Should display preset badge with 3v
    expect(screen.getByText('3v')).toBeDefined()
    expect(screen.getByText('⚡')).toBeDefined()
    expect(screen.getByText('(维吉尔)')).toBeDefined()
    // Default property '阎魔刀' from preset should not be displayed again
    expect(screen.queryByText('|')).toBeNull()
  })

  it('does not render # symbol in the tag badge', () => {
    render(
      <TagBadge
        tag={mockTag}
        properties={mockProps}
        values={[]}
        onUpdateValue={vi.fn()}
      />
    )

    const badge = screen.getByTestId('tag-badge-tag_vergil')
    expect(badge.textContent).not.toContain('#')
  })

  it('displays modified attribute values separated by | for regular tags', () => {
    const extraProps: TagProperty[] = [
      ...mockProps,
      {
        id: 'prop_style',
        tag_id: 'tag_vergil',
        name: '风格',
        type: 'text',
      },
    ]

    const customValues: BlockTagValue[] = [
      {
        block_id: 'b1',
        tag_id: 'tag_vergil',
        property_id: 'prop_weapon',
        val_json: JSON.stringify('阎魔刀'),
      },
      {
        block_id: 'b1',
        tag_id: 'tag_vergil',
        property_id: 'prop_style',
        val_json: JSON.stringify('次元斩'),
      },
    ]

    render(
      <TagBadge
        tag={mockTag}
        properties={extraProps}
        values={customValues}
        onUpdateValue={vi.fn()}
      />
    )

    const badge = screen.getByTestId('tag-badge-tag_vergil')
    expect(badge.textContent).toContain('维吉尔')
    expect(badge.textContent).toContain('阎魔刀')
    expect(badge.textContent).toContain('次元斩')
    expect(badge.textContent).toContain('|')
    expect(screen.getAllByText('|').length).toBe(2)
  })

  it('respects preset defaults and only shows additionally modified attributes with |', () => {
    const multiProps: TagProperty[] = [
      {
        id: 'prop_franchise',
        tag_id: 'tag_vergil',
        name: '代数',
        type: 'select',
      },
      {
        id: 'prop_weapon',
        tag_id: 'tag_vergil',
        name: '武器',
        type: 'text',
      },
    ]

    const preset: TagPreset = {
      id: 'preset_3v',
      tag_id: 'tag_vergil',
      name: '3v',
      icon: '⚡',
      preset_values: { prop_franchise: 'dmc3' },
      created_at: 1000,
      updated_at: 1000,
    }

    // Block values contain preset default (dmc3) PLUS a modified/additional property (幻影剑)
    const blockVals: BlockTagValue[] = [
      {
        block_id: 'b1',
        tag_id: 'tag_vergil',
        property_id: 'prop_franchise',
        val_json: JSON.stringify('dmc3'),
      },
      {
        block_id: 'b1',
        tag_id: 'tag_vergil',
        property_id: 'prop_weapon',
        val_json: JSON.stringify('幻影剑'),
      },
    ]

    render(
      <TagBadge
        tag={mockTag}
        properties={multiProps}
        values={blockVals}
        presets={[preset]}
        onUpdateValue={vi.fn()}
      />
    )

    const badge = screen.getByTestId('tag-badge-tag_vergil')
    // Shows preset name and tag name
    expect(badge.textContent).toContain('3v')
    expect(badge.textContent).toContain('(维吉尔)')
    // Shows separator and modified attribute '幻影剑'
    expect(badge.textContent).toContain('|')
    expect(screen.getByText('幻影剑')).toBeDefined()
    // Does NOT show 'dmc3' since dmc3 is the preset's default value
    expect(screen.queryByText('dmc3')).toBeNull()
  })

  it('does NOT display a value on the tag badge if the value was removed from property options', () => {
    const selectProp: TagProperty = {
      id: 'prop_faction',
      tag_id: 'tag_vergil',
      name: '阵营',
      type: 'select',
      // Currently only has '魔剑教团', '但丁' was removed!
      options_json: JSON.stringify({
        options: [{ id: 'opt_1', type: 'text', value: '魔剑教团' }],
      }),
    }

    // Block still had legacy removed value '但丁'
    const legacyVal: BlockTagValue[] = [
      {
        block_id: 'b1',
        tag_id: 'tag_vergil',
        property_id: 'prop_faction',
        val_json: JSON.stringify('但丁'),
      },
    ]

    render(
      <TagBadge
        tag={mockTag}
        properties={[selectProp]}
        values={legacyVal}
        onUpdateValue={vi.fn()}
      />
    )

    const badge = screen.getByTestId('tag-badge-tag_vergil')
    // Badge should NOT display the removed option '但丁'
    expect(badge.textContent).not.toContain('但丁')
    expect(badge.textContent).not.toContain('|')
  })

  it('clears property value when clear button is clicked in popover', () => {
    const onUpdateValue = vi.fn()
    render(
      <TagBadge
        tag={mockTag}
        properties={mockProps}
        values={mockValues}
        onUpdateValue={onUpdateValue}
      />
    )

    fireEvent.click(screen.getByTestId('tag-badge-tag_vergil'))
    const clearBtn = screen.getByTestId('clear-prop-val-prop_weapon')
    fireEvent.click(clearBtn)

    expect(onUpdateValue).toHaveBeenCalledWith('prop_weapon', null, undefined, undefined)
  })

  it('renders tag_ref picker and allows selecting a referenced tag', () => {
    const onUpdateValue = vi.fn()
    const tagRefProp: TagProperty = {
      id: 'prop_rival',
      tag_id: 'tag_vergil',
      name: '宿敌',
      type: 'tag_ref',
    }

    const danteTag: Tag = {
      id: 'tag_dante',
      name: '但丁',
      icon: '🔫',
      color: '#ef4444',
      created_at: 1000,
      updated_at: 1000,
    }

    render(
      <TagBadge
        tag={mockTag}
        properties={[tagRefProp]}
        values={[]}
        allTags={[mockTag, danteTag]}
        onUpdateValue={onUpdateValue}
      />
    )

    fireEvent.click(screen.getByTestId('tag-badge-tag_vergil'))

    // Tag ref trigger opens unified TagAutocompleteModal
    const trigger = screen.getByTestId('tag-ref-input-prop_rival')
    expect(trigger).toBeDefined()
    fireEvent.click(trigger)

    const searchInput = screen.getByTestId('tag-autocomplete-search-input')
    fireEvent.change(searchInput, { target: { value: '#但' } })

    const optionBtn = screen.getByTestId('select-tag-tag_dante')
    expect(optionBtn).toBeDefined()

    fireEvent.click(optionBtn)
    expect(onUpdateValue).toHaveBeenCalledWith('prop_rival', 'tag_dante', undefined, undefined)
  })

  it('displays selected tag_ref as styled badge with navigation and allows clearing', () => {
    const onUpdateValue = vi.fn()
    const onNavigateToTag = vi.fn()
    const tagRefProp: TagProperty = {
      id: 'prop_rival',
      tag_id: 'tag_vergil',
      name: '宿敌',
      type: 'tag_ref',
    }

    const danteTag: Tag = {
      id: 'tag_dante',
      name: '但丁',
      icon: '🔫',
      color: '#ef4444',
      created_at: 1000,
      updated_at: 1000,
    }

    const val: BlockTagValue[] = [
      {
        block_id: 'b1',
        tag_id: 'tag_vergil',
        property_id: 'prop_rival',
        val_json: JSON.stringify('tag_dante'),
      },
    ]

    render(
      <TagBadge
        tag={mockTag}
        properties={[tagRefProp]}
        values={val}
        allTags={[mockTag, danteTag]}
        onNavigateToTag={onNavigateToTag}
        onUpdateValue={onUpdateValue}
      />
    )

    // Tag badge displays referenced tag name
    expect(screen.getByText('但丁')).toBeDefined()

    // Open popover
    fireEvent.click(screen.getByTestId('tag-badge-tag_vergil'))

    const selectedBadge = screen.getByTestId('tag-ref-selected-prop_rival')
    expect(selectedBadge).toBeDefined()

    // Click clear tag ref
    const clearBtn = screen.getByTestId('clear-tag-ref-prop_rival')
    fireEvent.click(clearBtn)
    expect(onUpdateValue).toHaveBeenCalledWith('prop_rival', null, undefined, undefined)

    // Click badge to navigate to tag
    const navBtn = selectedBadge.querySelector('button')!
    fireEvent.click(navBtn)
    expect(onNavigateToTag).toHaveBeenCalledWith('tag_dante')
  })

  it('renders presets in tag_ref picker and displays selected preset badge', () => {
    const onUpdateValue = vi.fn()
    const tagRefProp: TagProperty = {
      id: 'prop_rival_form',
      tag_id: 'tag_vergil',
      name: '宿敌形态',
      type: 'tag_ref',
    }

    const danteTag: Tag = {
      id: 'tag_dante',
      name: '但丁',
      icon: '🔫',
      color: '#ef4444',
      created_at: 1000,
      updated_at: 1000,
    }

    const dantePreset: TagPreset = {
      id: 'preset_swordmaster',
      tag_id: 'tag_dante',
      name: '剑圣但丁',
      icon: '⚡',
      preset_values: {},
      created_at: 1000,
      updated_at: 1000,
    }

    render(
      <TagBadge
        tag={mockTag}
        properties={[tagRefProp]}
        values={[]}
        allTags={[mockTag, danteTag]}
        presets={[dantePreset]}
        onUpdateValue={onUpdateValue}
      />
    )

    fireEvent.click(screen.getByTestId('tag-badge-tag_vergil'))

    const trigger = screen.getByTestId('tag-ref-input-prop_rival_form')
    fireEvent.click(trigger)

    const searchInput = screen.getByTestId('tag-autocomplete-search-input')
    fireEvent.change(searchInput, { target: { value: '#剑圣' } })

    // Preset option should be rendered in unified TagAutocompleteModal
    const presetOpt = screen.getByTestId('select-preset-剑圣但丁')
    expect(presetOpt).toBeDefined()
    fireEvent.click(presetOpt)

    expect(onUpdateValue).toHaveBeenCalledWith(
      'prop_rival_form',
      { tag_id: 'tag_dante', preset_id: 'preset_swordmaster', name: '剑圣但丁' },
      undefined,
      undefined
    )
  })

  it('triggers onRemove when clicking the trash icon in the popover header', () => {
    const onRemove = vi.fn()
    render(
      <TagBadge
        tag={mockTag}
        properties={mockProps}
        values={mockValues}
        onUpdateValue={vi.fn()}
        onRemove={onRemove}
      />
    )

    // Open popover
    fireEvent.click(screen.getByTestId('tag-badge-tag_vergil'))

    // Find and click trash can button
    const removeBtn = screen.getByTestId('remove-tag-btn-tag_vergil')
    expect(removeBtn).toBeDefined()
    expect(removeBtn.getAttribute('title')).toBe('移除此标签')
    fireEvent.click(removeBtn)

    expect(onRemove).toHaveBeenCalledTimes(1)
  })

  it('triggers onNavigateToTag and closes popover when clicking the goto tag edit button in popover header', () => {
    const onNavigateToTag = vi.fn()
    render(
      <TagBadge
        tag={mockTag}
        properties={mockProps}
        values={mockValues}
        onNavigateToTag={onNavigateToTag}
      />
    )

    // Open popover
    fireEvent.click(screen.getByTestId('tag-badge-tag_vergil'))

    // Find and click goto tag edit button
    const gotoBtn = screen.getByTestId('goto-tag-edit-btn-tag_vergil')
    expect(gotoBtn).toBeDefined()
    expect(gotoBtn.getAttribute('title')).toBe('前往此标签的编辑/管理页面')
    fireEvent.click(gotoBtn)

    expect(onNavigateToTag).toHaveBeenCalledWith('tag_vergil')
    // Popover should close
    expect(screen.queryByTestId('goto-tag-edit-btn-tag_vergil')).toBeNull()
  })

  it('navigates via useAppStore when onNavigateToTag is not provided', () => {
    useAppStore.setState({ activeView: 'editor', selectedTagId: null })

    render(
      <TagBadge
        tag={mockTag}
        properties={mockProps}
        values={mockValues}
      />
    )

    // Open popover
    fireEvent.click(screen.getByTestId('tag-badge-tag_vergil'))

    // Click goto tag edit button
    const gotoBtn = screen.getByTestId('goto-tag-edit-btn-tag_vergil')
    fireEvent.click(gotoBtn)

    // Verify store routing state
    expect(useAppStore.getState().activeView).toBe('tags')
    expect(useAppStore.getState().selectedTagId).toBe('tag_vergil')
    // Popover should close
    expect(screen.queryByTestId('goto-tag-edit-btn-tag_vergil')).toBeNull()
  })

  it('renders empty shortcut preset when presetId is explicitly provided', () => {
    const emptyPreset: TagPreset = {
      id: 'preset_empty_3v',
      tag_id: 'tag_vergil',
      name: '3V空指针',
      icon: '⚡',
      color: '#f59e0b',
      preset_values: {},
      created_at: 1000,
      updated_at: 1000,
    }

    render(
      <TagBadge
        tag={mockTag}
        presetId="preset_empty_3v"
        properties={mockProps}
        values={[]}
        presets={[emptyPreset]}
      />
    )

    const badge = screen.getByTestId('tag-badge-tag_vergil')
    expect(badge.textContent).toContain('3V空指针')
    expect(badge.textContent).toContain('(维吉尔)')
  })

  it('falls back to parent tag when values deviate from explicit presetId definition', () => {
    const presetWithVal: TagPreset = {
      id: 'preset_yamato',
      tag_id: 'tag_vergil',
      name: '阎魔刀模式',
      icon: '⚡',
      preset_values: { prop_weapon: '阎魔刀' },
      created_at: 1000,
      updated_at: 1000,
    }

    render(
      <TagBadge
        tag={mockTag}
        presetId="preset_yamato"
        properties={mockProps}
        values={[
          {
            block_id: 'b_1',
            tag_id: 'tag_vergil',
            property_id: 'prop_weapon',
            val_json: JSON.stringify('幻影剑'),
          },
        ]}
        presets={[presetWithVal]}
      />
    )

    const badge = screen.getByTestId('tag-badge-tag_vergil')
    expect(badge.textContent).not.toContain('阎魔刀模式')
    expect(badge.textContent).toContain('维吉尔')
    expect(badge.textContent).toContain('幻影剑')
  })
})
