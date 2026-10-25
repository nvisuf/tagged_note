import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, beforeEach } from 'vitest'
import { TagManagerView } from './TagManagerView'
import { createSqliteAdapter } from '../db/sqlite-adapter'
import { TagRepository } from '../db/repositories/tag-repo'

describe('TagManagerView Integration', () => {
  let tagRepo: TagRepository

  beforeEach(async () => {
    const db = await createSqliteAdapter({ inMemory: true })
    tagRepo = new TagRepository(db)
    tagRepo.createTag({ id: 'tag_vergil', name: '维吉尔', icon: '🗡️' })
    tagRepo.createTag({ id: 'tag_dante', name: '但丁', icon: '🔫' })
  })

  it('renders tag list and allows creating new tag', () => {
    render(<TagManagerView tagRepo={tagRepo} />)

    expect(screen.getAllByText('维吉尔').length).toBeGreaterThan(0)
    expect(screen.getAllByText('但丁').length).toBeGreaterThan(0)

    // Create new tag
    const input = screen.getByPlaceholderText(/新标签名称/i)
    fireEvent.change(input, { target: { value: '尼禄' } })

    const addBtn = screen.getByRole('button', { name: /新建标签/i })
    fireEvent.click(addBtn)

    expect(screen.getAllByText('尼禄').length).toBeGreaterThan(0)
  })

  it('adds a property definition to selected tag', () => {
    render(<TagManagerView tagRepo={tagRepo} />)

    // Select Vergil
    fireEvent.click(screen.getAllByText('维吉尔')[0])

    // Add property input
    const propInput = screen.getByPlaceholderText(/属性名称/i)
    fireEvent.change(propInput, { target: { value: '形态' } })

    const addPropBtn = screen.getByRole('button', { name: /添加属性/i })
    fireEvent.click(addPropBtn)

    expect(screen.getByText('形态')).toBeDefined()
    expect(tagRepo.getTagProperties('tag_vergil').some(p => p.name === '形态')).toBe(true)
  })

  it('creates semantic relations between tags', () => {
    render(<TagManagerView tagRepo={tagRepo} />)

    // Select Vergil
    fireEvent.click(screen.getAllByText('维吉尔')[0])

    // Add relation to Dante
    const relInput = screen.getByPlaceholderText(/关系名称/i)
    fireEvent.change(relInput, { target: { value: '弟弟' } })

    const inverseInput = screen.getByPlaceholderText(/反向关系/i)
    fireEvent.change(inverseInput, { target: { value: '哥哥' } })

    const addRelBtn = screen.getByRole('button', { name: /添加关系连线/i })
    fireEvent.click(addRelBtn)

    expect(screen.getAllByText(/弟弟/i).length).toBeGreaterThan(0)
  })

  it('allows deleting a tag from the right editing panel with confirmation', () => {
    render(<TagManagerView tagRepo={tagRepo} />)

    // Select Dante
    fireEvent.click(screen.getAllByText('但丁')[0])
    expect(screen.getByText('UID: tag_dante')).toBeDefined()

    // Click "删除标签" in editing pane
    const deleteBtn = screen.getByTestId('delete-tag-btn')
    fireEvent.click(deleteBtn)

    // Confirm step appears
    expect(screen.getByText('确认删除?')).toBeDefined()
    const confirmBtn = screen.getByTestId('confirm-delete-tag-btn')
    fireEvent.click(confirmBtn)

    // Tag should be removed from repository and UI
    expect(tagRepo.getTag('tag_dante')).toBeNull()
    expect(screen.queryByText('UID: tag_dante')).toBeNull()
  })

  it('allows quick deleting a tag from the left list', () => {
    render(<TagManagerView tagRepo={tagRepo} />)

    const listDeleteBtn = screen.getByTestId('delete-tag-tag_dante')
    fireEvent.click(listDeleteBtn)

    expect(tagRepo.getTag('tag_dante')).toBeNull()
  })

  it('allows editing property schema name and type', () => {
    tagRepo.addTagProperty({ id: 'prop_weapon', tag_id: 'tag_vergil', name: '武器', type: 'text' })
    render(<TagManagerView tagRepo={tagRepo} />)

    // Select Vergil
    fireEvent.click(screen.getAllByText('维吉尔')[0])
    expect(screen.getByText('武器')).toBeDefined()

    // Click edit property button
    const editBtn = screen.getByTestId('edit-prop-prop_weapon')
    fireEvent.click(editBtn)

    // Change name to 专属武器 and type to range
    const nameInput = screen.getByDisplayValue('武器')
    fireEvent.change(nameInput, { target: { value: '专属武器' } })

    const typeSelect = screen.getByTestId('edit-prop-type-prop_weapon')
    fireEvent.change(typeSelect, { target: { value: 'range' } })

    const saveBtn = screen.getByTestId('save-prop-prop_weapon')
    fireEvent.click(saveBtn)

    expect(screen.getByText('专属武器')).toBeDefined()
    const updated = tagRepo.getTagProperties('tag_vergil').find(p => p.id === 'prop_weapon')
    expect(updated?.name).toBe('专属武器')
    expect(updated?.type).toBe('range')
  })

  it('allows deleting a tag property', () => {
    tagRepo.addTagProperty({ id: 'prop_temp', tag_id: 'tag_vergil', name: '待删除属性', type: 'number' })
    render(<TagManagerView tagRepo={tagRepo} />)

    // Select Vergil
    fireEvent.click(screen.getAllByText('维吉尔')[0])
    expect(screen.getByText('待删除属性')).toBeDefined()

    // Click delete property button
    const deletePropBtn = screen.getByTestId('delete-prop-prop_temp')
    fireEvent.click(deletePropBtn)

    expect(screen.queryByText('待删除属性')).toBeNull()
    expect(tagRepo.getTagProperties('tag_vergil').some(p => p.id === 'prop_temp')).toBe(false)
  })
})
