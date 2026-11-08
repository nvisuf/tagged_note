import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { TrashView } from './TrashView'
import { createSqliteAdapter } from '../db/sqlite-adapter'
import { DocumentRepository } from '../db/repositories/document-repo'
import { TagRepository } from '../db/repositories/tag-repo'

describe('TrashView Integration', () => {
  let docRepo: DocumentRepository
  let tagRepo: TagRepository

  beforeEach(async () => {
    const db = await createSqliteAdapter({ inMemory: true })
    docRepo = new DocumentRepository(db)
    tagRepo = new TagRepository(db)

    // Create and trash a document
    docRepo.createDocument({ id: 'doc_trashed', title: '被删除的备忘录' })
    docRepo.trashDocument('doc_trashed')

    // Create and trash a tag
    tagRepo.createTag({ id: 'tag_trashed', name: '被删除的标签', icon: '🗑️' })
    tagRepo.trashTag('tag_trashed')

    // Create and trash a property
    tagRepo.createProperty({ id: 'prop_trashed', name: '被删除的属性', type: 'text' })
    tagRepo.trashProperty('prop_trashed')

    // Create a live tag and create & trash a preset under it
    tagRepo.createTag({ id: 'tag_live', name: '活动标签', icon: '🏷️' })
    tagRepo.createTagPreset({
      id: 'preset_trashed',
      tag_id: 'tag_live',
      name: '被删除的快捷标签',
      preset_values: { prop_trashed: 'val1' },
    })
    tagRepo.trashTagPreset('preset_trashed')
  })

  it('renders trashed documents, tags, properties and presets list', () => {
    render(<TrashView docRepo={docRepo} tagRepo={tagRepo} />)

    expect(screen.getByText('被删除的备忘录')).toBeDefined()
    expect(screen.getByText('被删除的标签')).toBeDefined()
    expect(screen.getByText('被删除的属性')).toBeDefined()
    expect(screen.getByText('被删除的快捷标签')).toBeDefined()
    expect(screen.getByText(/共 4 项/i)).toBeDefined()
  })

  it('filters by tabs (documents / tags / properties / presets / all)', () => {
    render(<TrashView docRepo={docRepo} tagRepo={tagRepo} />)

    // Switch to Documents tab
    fireEvent.click(screen.getByTestId('tab-documents'))
    expect(screen.getByText('被删除的备忘录')).toBeDefined()
    expect(screen.queryByText('被删除的标签')).toBeNull()
    expect(screen.queryByText('被删除的属性')).toBeNull()
    expect(screen.queryByText('被删除的快捷标签')).toBeNull()

    // Switch to Tags tab
    fireEvent.click(screen.getByTestId('tab-tags'))
    expect(screen.queryByText('被删除的备忘录')).toBeNull()
    expect(screen.getByText('被删除的标签')).toBeDefined()
    expect(screen.queryByText('被删除的属性')).toBeNull()
    expect(screen.queryByText('被删除的快捷标签')).toBeNull()

    // Switch to Properties tab
    fireEvent.click(screen.getByTestId('tab-properties'))
    expect(screen.queryByText('被删除的备忘录')).toBeNull()
    expect(screen.queryByText('被删除的标签')).toBeNull()
    expect(screen.getByText('被删除的属性')).toBeDefined()
    expect(screen.queryByText('被删除的快捷标签')).toBeNull()

    // Switch to Presets tab
    fireEvent.click(screen.getByTestId('tab-presets'))
    expect(screen.queryByText('被删除的备忘录')).toBeNull()
    expect(screen.queryByText('被删除的标签')).toBeNull()
    expect(screen.queryByText('被删除的属性')).toBeNull()
    expect(screen.getByText('被删除的快捷标签')).toBeDefined()

    // Switch back to All tab
    fireEvent.click(screen.getByTestId('tab-all'))
    expect(screen.getByText('被删除的备忘录')).toBeDefined()
    expect(screen.getByText('被删除的标签')).toBeDefined()
    expect(screen.getByText('被删除的属性')).toBeDefined()
    expect(screen.getByText('被删除的快捷标签')).toBeDefined()
  })

  it('restores a trashed document and notifies callback', () => {
    const onRestoreDoc = vi.fn()
    render(
      <TrashView
        docRepo={docRepo}
        tagRepo={tagRepo}
        onDocumentRestored={onRestoreDoc}
      />
    )

    const restoreBtn = screen.getByTestId('restore-doc-doc_trashed')
    fireEvent.click(restoreBtn)

    expect(onRestoreDoc).toHaveBeenCalledWith('doc_trashed')
    expect(docRepo.getDocument('doc_trashed')).toBeDefined()
    expect(docRepo.listTrashedDocuments().length).toBe(0)
    expect(screen.queryByText('被删除的备忘录')).toBeNull()
  })

  it('permanently deletes a trashed document', () => {
    render(<TrashView docRepo={docRepo} tagRepo={tagRepo} />)

    const permDeleteBtn = screen.getByTestId('perm-delete-doc-doc_trashed')
    fireEvent.click(permDeleteBtn)

    expect(docRepo.getDocument('doc_trashed', true)).toBeNull()
    expect(screen.queryByText('被删除的备忘录')).toBeNull()
  })

  it('restores a trashed tag and notifies callback', () => {
    const onRestoreTag = vi.fn()
    render(
      <TrashView
        docRepo={docRepo}
        tagRepo={tagRepo}
        onTagRestored={onRestoreTag}
      />
    )

    const restoreBtn = screen.getByTestId('restore-tag-tag_trashed')
    fireEvent.click(restoreBtn)

    expect(onRestoreTag).toHaveBeenCalledWith('tag_trashed')
    expect(tagRepo.getTag('tag_trashed')).toBeDefined()
    expect(tagRepo.listTrashedTags().length).toBe(0)
    expect(screen.queryByText('被删除的标签')).toBeNull()
  })

  it('permanently deletes a trashed tag', () => {
    render(<TrashView docRepo={docRepo} tagRepo={tagRepo} />)

    const permDeleteBtn = screen.getByTestId('perm-delete-tag-tag_trashed')
    fireEvent.click(permDeleteBtn)

    expect(tagRepo.getTag('tag_trashed', true)).toBeNull()
    expect(screen.queryByText('被删除的标签')).toBeNull()
  })

  it('restores a trashed property and notifies callback', () => {
    const onRestoreProp = vi.fn()
    render(
      <TrashView
        docRepo={docRepo}
        tagRepo={tagRepo}
        onPropertyRestored={onRestoreProp}
      />
    )

    const restoreBtn = screen.getByTestId('restore-prop-prop_trashed')
    fireEvent.click(restoreBtn)

    expect(onRestoreProp).toHaveBeenCalledWith('prop_trashed')
    expect(tagRepo.getProperty('prop_trashed')).toBeDefined()
    expect(tagRepo.listTrashedProperties().length).toBe(0)
    expect(screen.queryByText('被删除的属性')).toBeNull()
  })

  it('permanently deletes a trashed property', () => {
    render(<TrashView docRepo={docRepo} tagRepo={tagRepo} />)

    const permDeleteBtn = screen.getByTestId('perm-delete-prop-prop_trashed')
    fireEvent.click(permDeleteBtn)

    expect(tagRepo.getProperty('prop_trashed', true)).toBeNull()
    expect(screen.queryByText('被删除的属性')).toBeNull()
  })

  it('restores a trashed preset and notifies callback', () => {
    const onRestorePreset = vi.fn()
    render(
      <TrashView
        docRepo={docRepo}
        tagRepo={tagRepo}
        onPresetRestored={onRestorePreset}
      />
    )

    const restoreBtn = screen.getByTestId('restore-preset-preset_trashed')
    fireEvent.click(restoreBtn)

    expect(onRestorePreset).toHaveBeenCalledWith('preset_trashed')
    expect(tagRepo.getPreset('preset_trashed')).toBeDefined()
    expect(tagRepo.listTrashedPresets().length).toBe(0)
    expect(screen.queryByText('被删除的快捷标签')).toBeNull()
  })

  it('permanently deletes a trashed preset', () => {
    render(<TrashView docRepo={docRepo} tagRepo={tagRepo} />)

    const permDeleteBtn = screen.getByTestId('perm-delete-preset-preset_trashed')
    fireEvent.click(permDeleteBtn)

    expect(tagRepo.getPreset('preset_trashed', true)).toBeNull()
    expect(screen.queryByText('被删除的快捷标签')).toBeNull()
  })

  it('clears all trash items permanently', () => {
    render(<TrashView docRepo={docRepo} tagRepo={tagRepo} />)

    const clearBtn = screen.getByTestId('clear-trash-btn')
    fireEvent.click(clearBtn)

    const confirmBtn = screen.getByTestId('confirm-clear-trash-btn')
    fireEvent.click(confirmBtn)

    expect(docRepo.listTrashedDocuments().length).toBe(0)
    expect(tagRepo.listTrashedTags().length).toBe(0)
    expect(tagRepo.listTrashedProperties().length).toBe(0)
    expect(tagRepo.listTrashedPresets().length).toBe(0)
    expect(screen.getByText('回收站是空的')).toBeDefined()
  })
})
