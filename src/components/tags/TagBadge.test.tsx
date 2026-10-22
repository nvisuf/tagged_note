import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { TagBadge } from './TagBadge'
import type { Tag, TagProperty, BlockTagValue } from '../../types/domain'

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
})
