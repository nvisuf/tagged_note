import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { TrashView } from './TrashView'
import { createSqliteAdapter } from '../db/sqlite-adapter'
import { DocumentRepository } from '../db/repositories/document-repo'
import { BlockRepository } from '../db/repositories/block-repo'
import { TagRepository } from '../db/repositories/tag-repo'
import type { BackupClientApi } from '../db/database-service'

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

  it('renders trashed documents, tags, properties and presets list', async () => {
    render(<TrashView docRepo={docRepo} tagRepo={tagRepo} />)

    expect(await screen.findByText('被删除的备忘录')).toBeDefined()
    expect(screen.getByText('被删除的标签')).toBeDefined()
    expect(screen.getByText('被删除的属性')).toBeDefined()
    expect(screen.getByText('被删除的快捷标签')).toBeDefined()
    expect(screen.getByText(/共 4 项/i)).toBeDefined()
  })

  it('filters by tabs (documents / tags / properties / presets / all)', async () => {
    render(<TrashView docRepo={docRepo} tagRepo={tagRepo} />)
    await screen.findByText('被删除的备忘录')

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

  it('restores a trashed document and notifies callback', async () => {
    const onRestoreDoc = vi.fn()
    render(
      <TrashView
        docRepo={docRepo}
        tagRepo={tagRepo}
        onDocumentRestored={onRestoreDoc}
      />
    )

    const restoreBtn = await screen.findByTestId('restore-doc-doc_trashed')
    fireEvent.click(restoreBtn)

    await waitFor(() => {
      expect(onRestoreDoc).toHaveBeenCalledWith('doc_trashed')
      expect(docRepo.getDocument('doc_trashed')).toBeDefined()
      expect(docRepo.listTrashedDocuments().length).toBe(0)
      expect(screen.queryByText('被删除的备忘录')).toBeNull()
    })
  })

  it('permanently deletes a trashed document', async () => {
    render(<TrashView docRepo={docRepo} tagRepo={tagRepo} />)

    const permDeleteBtn = await screen.findByTestId('perm-delete-doc-doc_trashed')
    fireEvent.click(permDeleteBtn)

    await waitFor(() => {
      expect(docRepo.getDocument('doc_trashed', true)).toBeNull()
      expect(screen.queryByText('被删除的备忘录')).toBeNull()
    })
  })

  it('restores a trashed tag and notifies callback', async () => {
    const onRestoreTag = vi.fn()
    render(
      <TrashView
        docRepo={docRepo}
        tagRepo={tagRepo}
        onTagRestored={onRestoreTag}
      />
    )

    const restoreBtn = await screen.findByTestId('restore-tag-tag_trashed')
    fireEvent.click(restoreBtn)

    await waitFor(() => {
      expect(onRestoreTag).toHaveBeenCalledWith('tag_trashed')
      expect(tagRepo.getTag('tag_trashed')).toBeDefined()
      expect(tagRepo.listTrashedTags().length).toBe(0)
      expect(screen.queryByText('被删除的标签')).toBeNull()
    })
  })

  it('permanently deletes a trashed tag', async () => {
    render(<TrashView docRepo={docRepo} tagRepo={tagRepo} />)

    const permDeleteBtn = await screen.findByTestId('perm-delete-tag-tag_trashed')
    fireEvent.click(permDeleteBtn)

    await waitFor(() => {
      expect(tagRepo.getTag('tag_trashed', true)).toBeNull()
      expect(screen.queryByText('被删除的标签')).toBeNull()
    })
  })

  it('restores a trashed property and notifies callback', async () => {
    const onRestoreProp = vi.fn()
    render(
      <TrashView
        docRepo={docRepo}
        tagRepo={tagRepo}
        onPropertyRestored={onRestoreProp}
      />
    )

    const restoreBtn = await screen.findByTestId('restore-prop-prop_trashed')
    fireEvent.click(restoreBtn)

    await waitFor(() => {
      expect(onRestoreProp).toHaveBeenCalledWith('prop_trashed')
      expect(tagRepo.getProperty('prop_trashed')).toBeDefined()
      expect(tagRepo.listTrashedProperties().length).toBe(0)
      expect(screen.queryByText('被删除的属性')).toBeNull()
    })
  })

  it('permanently deletes a trashed property', async () => {
    render(<TrashView docRepo={docRepo} tagRepo={tagRepo} />)

    const permDeleteBtn = await screen.findByTestId('perm-delete-prop-prop_trashed')
    fireEvent.click(permDeleteBtn)

    await waitFor(() => {
      expect(tagRepo.getProperty('prop_trashed', true)).toBeNull()
      expect(screen.queryByText('被删除的属性')).toBeNull()
    })
  })

  it('restores a trashed preset and notifies callback', async () => {
    const onRestorePreset = vi.fn()
    render(
      <TrashView
        docRepo={docRepo}
        tagRepo={tagRepo}
        onPresetRestored={onRestorePreset}
      />
    )

    const restoreBtn = await screen.findByTestId('restore-preset-preset_trashed')
    fireEvent.click(restoreBtn)

    await waitFor(() => {
      expect(onRestorePreset).toHaveBeenCalledWith('preset_trashed')
      expect(tagRepo.getPreset('preset_trashed')).toBeDefined()
      expect(tagRepo.listTrashedPresets().length).toBe(0)
      expect(screen.queryByText('被删除的快捷标签')).toBeNull()
    })
  })

  it('permanently deletes a trashed preset', async () => {
    render(<TrashView docRepo={docRepo} tagRepo={tagRepo} />)

    const permDeleteBtn = await screen.findByTestId('perm-delete-preset-preset_trashed')
    fireEvent.click(permDeleteBtn)

    await waitFor(() => {
      expect(tagRepo.getPreset('preset_trashed', true)).toBeNull()
      expect(screen.queryByText('被删除的快捷标签')).toBeNull()
    })
  })

  it('clears all trash items permanently', async () => {
    render(<TrashView docRepo={docRepo} tagRepo={tagRepo} />)

    const clearBtn = await screen.findByTestId('clear-trash-btn')
    fireEvent.click(clearBtn)

    const confirmBtn = screen.getByTestId('confirm-clear-trash-btn')
    fireEvent.click(confirmBtn)

    await waitFor(() => {
      expect(docRepo.listTrashedDocuments().length).toBe(0)
      expect(tagRepo.listTrashedTags().length).toBe(0)
      expect(tagRepo.listTrashedProperties().length).toBe(0)
      expect(tagRepo.listTrashedPresets().length).toBe(0)
      expect(screen.getByText('回收站是空的')).toBeDefined()
    })
  })

  it('reproduces page refresh after trashing and attempts to clear trash', async () => {
    // 1. Initial state has trashed items in docRepo and tagRepo
    const exportedData = (docRepo as any).db.exportData()

    // 2. Simulate page reload by creating a new adapter with initialData
    const newDb = await createSqliteAdapter({ initialData: exportedData })
    const newDocRepo = new DocumentRepository(newDb)
    const newTagRepo = new TagRepository(newDb)

    // 3. Render TrashView with reloaded repos
    render(<TrashView docRepo={newDocRepo} tagRepo={newTagRepo} />)

    expect(await screen.findByText('被删除的备忘录')).toBeDefined()
    expect(screen.getByText(/共 4 项/i)).toBeDefined()

    // 4. Click clear trash
    const clearBtn = screen.getByTestId('clear-trash-btn')
    fireEvent.click(clearBtn)

    const confirmBtn = screen.getByTestId('confirm-clear-trash-btn')
    fireEvent.click(confirmBtn)

    // Check if cleared
    await waitFor(() => {
      expect(newDocRepo.listTrashedDocuments().length).toBe(0)
      expect(newTagRepo.listTrashedTags().length).toBe(0)
      expect(newTagRepo.listTrashedProperties().length).toBe(0)
      expect(newTagRepo.listTrashedPresets().length).toBe(0)
    })
  })

  it('tests clearing trash with realistic seeded data (tag_vergil, blocks, relations, etc.)', async () => {
    const db = await createSqliteAdapter({ inMemory: true })
    const dRepo = new DocumentRepository(db)
    const tRepo = new TagRepository(db)

    // Create realistic seed data as App.tsx does
    dRepo.createDocument({ id: 'doc_welcome', title: '欢迎使用 Tagged Note' })
    tRepo.createTag({ id: 'tag_vergil', name: '维吉尔', icon: '🗡️', color: '#3b82f6' })
    tRepo.addTagProperty({ id: 'prop_weapon', tag_id: 'tag_vergil', name: '武器', type: 'text' })
    tRepo.createTag({ id: 'tag_dante', name: '但丁', icon: '🔫', color: '#ef4444' })
    tRepo.createTagRelation({
      id: 'rel_brother',
      source_tag_id: 'tag_vergil',
      relation_name: '弟弟',
      target_tag_id: 'tag_dante',
      inverse_name: '哥哥',
      is_bidirectional: false,
    })
    tRepo.createTagPreset({
      id: 'preset_3v',
      tag_id: 'tag_vergil',
      name: '3v',
      preset_values: { prop_weapon: '阎魔刀' },
    })

    // Now trash welcomeDoc, tag_vergil, prop_weapon, and preset_3v
    dRepo.trashDocument('doc_welcome')
    tRepo.trashTag('tag_vergil')
    tRepo.trashProperty('prop_weapon')
    tRepo.trashTagPreset('preset_3v')

    // Export DB data (simulating persistence to IndexedDB)
    const exported = (db as any).exportData()

    // Simulate page reload with exported data
    const reloadedDb = await createSqliteAdapter({ initialData: exported })
    const reloadedDocRepo = new DocumentRepository(reloadedDb)
    const reloadedTagRepo = new TagRepository(reloadedDb)

    render(<TrashView docRepo={reloadedDocRepo} tagRepo={reloadedTagRepo} />)

    // Try to clear trash
    const clearBtn = await screen.findByTestId('clear-trash-btn')
    fireEvent.click(clearBtn)
    const confirmBtn = screen.getByTestId('confirm-clear-trash-btn')
    fireEvent.click(confirmBtn)

    await waitFor(() => {
      expect(reloadedDocRepo.listTrashedDocuments().length).toBe(0)
      expect(reloadedTagRepo.listTrashedTags().length).toBe(0)
      expect(reloadedTagRepo.listTrashedProperties().length).toBe(0)
      expect(reloadedTagRepo.listTrashedPresets().length).toBe(0)
    })
  })

  it('safely handles page reload when all documents including doc_welcome are in trash', async () => {
    const db = await createSqliteAdapter({ inMemory: true })
    const dRepo = new DocumentRepository(db)

    // Seed doc_welcome
    dRepo.createDocument({ id: 'doc_welcome', title: '欢迎使用 Tagged Note' })
    dRepo.trashDocument('doc_welcome')

    const exported = (db as any).exportData()

    // Reload DB
    const reloadedDb = await createSqliteAdapter({ initialData: exported })
    const reloadedDocRepo = new DocumentRepository(reloadedDb)

    const docs = reloadedDocRepo.listDocuments()
    const trashedDocs = reloadedDocRepo.listTrashedDocuments()
    const totalDocsCount = docs.length + trashedDocs.length

    // App logic: should NOT try to re-seed doc_welcome when totalDocsCount > 0
    expect(totalDocsCount).toBe(1)
    expect(docs.length).toBe(0)
    expect(trashedDocs.length).toBe(1)
  })

  it('tests trashing and clearing ONLY tag_dante after reload', async () => {
    const db = await createSqliteAdapter({ inMemory: true })
    const dRepo = new DocumentRepository(db)
    const tRepo = new TagRepository(db)

    dRepo.createDocument({ id: 'doc_welcome', title: '欢迎使用 Tagged Note' })
    tRepo.createTag({ id: 'tag_vergil', name: '维吉尔', icon: '🗡️', color: '#3b82f6' })
    tRepo.createTag({ id: 'tag_dante', name: '但丁', icon: '🔫', color: '#ef4444' })
    tRepo.createTagRelation({
      id: 'rel_brother',
      source_tag_id: 'tag_vergil',
      relation_name: '弟弟',
      target_tag_id: 'tag_dante',
      inverse_name: '哥哥',
      is_bidirectional: false,
    })

    // Trash ONLY tag_dante
    tRepo.trashTag('tag_dante')

    // Reload
    const exported = (db as any).exportData()
    const reloadedDb = await createSqliteAdapter({ initialData: exported })
    const reloadedDocRepo = new DocumentRepository(reloadedDb)
    const reloadedTagRepo = new TagRepository(reloadedDb)

    render(<TrashView docRepo={reloadedDocRepo} tagRepo={reloadedTagRepo} />)
    fireEvent.click(await screen.findByTestId('clear-trash-btn'))
    fireEvent.click(screen.getByTestId('confirm-clear-trash-btn'))

    await waitFor(() => {
      expect(reloadedTagRepo.listTrashedTags().length).toBe(0)
    })
  })

  it('tests trashing and clearing ONLY tag_vergil after reload', async () => {
    const db = await createSqliteAdapter({ inMemory: true })
    const dRepo = new DocumentRepository(db)
    const tRepo = new TagRepository(db)

    dRepo.createDocument({ id: 'doc_welcome', title: '欢迎使用 Tagged Note' })
    tRepo.createTag({ id: 'tag_vergil', name: '维吉尔', icon: '🗡️', color: '#3b82f6' })
    tRepo.createTag({ id: 'tag_dante', name: '但丁', icon: '🔫', color: '#ef4444' })
    tRepo.createTagRelation({
      id: 'rel_brother',
      source_tag_id: 'tag_vergil',
      relation_name: '弟弟',
      target_tag_id: 'tag_dante',
      inverse_name: '哥哥',
      is_bidirectional: false,
    })

    // Trash ONLY tag_vergil
    tRepo.trashTag('tag_vergil')

    // Reload
    const exported = (db as any).exportData()
    const reloadedDb = await createSqliteAdapter({ initialData: exported })
    const reloadedDocRepo = new DocumentRepository(reloadedDb)
    const reloadedTagRepo = new TagRepository(reloadedDb)

    render(<TrashView docRepo={reloadedDocRepo} tagRepo={reloadedTagRepo} />)
    fireEvent.click(await screen.findByTestId('clear-trash-btn'))
    fireEvent.click(screen.getByTestId('confirm-clear-trash-btn'))

    await waitFor(() => {
      expect(reloadedTagRepo.listTrashedTags().length).toBe(0)
    })
  })

  it('tests trashing and clearing ONLY a property after reload', async () => {
    const db = await createSqliteAdapter({ inMemory: true })
    const tRepo = new TagRepository(db)

    tRepo.createTag({ id: 'tag_vergil', name: '维吉尔', icon: '🗡️' })
    tRepo.addTagProperty({ id: 'prop_weapon', tag_id: 'tag_vergil', name: '武器', type: 'text' })

    // Trash ONLY property
    tRepo.trashProperty('prop_weapon')

    // Reload
    const exported = (db as any).exportData()
    const reloadedDb = await createSqliteAdapter({ initialData: exported })
    const reloadedDocRepo = new DocumentRepository(reloadedDb)
    const reloadedTagRepo = new TagRepository(reloadedDb)

    render(<TrashView docRepo={reloadedDocRepo} tagRepo={reloadedTagRepo} />)
    fireEvent.click(await screen.findByTestId('clear-trash-btn'))
    fireEvent.click(screen.getByTestId('confirm-clear-trash-btn'))

    await waitFor(() => {
      expect(reloadedTagRepo.listTrashedProperties().length).toBe(0)
    })
  })

  it('tests trashing and clearing ONLY a preset after reload', async () => {
    const db = await createSqliteAdapter({ inMemory: true })
    const tRepo = new TagRepository(db)

    tRepo.createTag({ id: 'tag_vergil', name: '维吉尔', icon: '🗡️' })
    tRepo.addTagProperty({ id: 'prop_weapon', tag_id: 'tag_vergil', name: '武器', type: 'text' })
    tRepo.createTagPreset({
      id: 'preset_3v',
      tag_id: 'tag_vergil',
      name: '3v',
      preset_values: { prop_weapon: '阎魔刀' },
    })

    // Trash ONLY preset
    tRepo.trashTagPreset('preset_3v')

    // Reload
    const exported = (db as any).exportData()
    const reloadedDb = await createSqliteAdapter({ initialData: exported })
    const reloadedDocRepo = new DocumentRepository(reloadedDb)
    const reloadedTagRepo = new TagRepository(reloadedDb)

    render(<TrashView docRepo={reloadedDocRepo} tagRepo={reloadedTagRepo} />)
    fireEvent.click(await screen.findByTestId('clear-trash-btn'))
    fireEvent.click(screen.getByTestId('confirm-clear-trash-btn'))

    await waitFor(() => {
      expect(reloadedTagRepo.listTrashedPresets().length).toBe(0)
    })
  })

  it('displays trashed boxes, restores live-doc box, and prompts when parent doc is trashed', async () => {
    const db = await createSqliteAdapter({ inMemory: true })
    const dRepo = new DocumentRepository(db)
    const bRepo = new BlockRepository(db)
    const tRepo = new TagRepository(db)

    const liveDoc = dRepo.createDocument({ id: 'd_live', title: '在线文档' })
    const deadDoc = dRepo.createDocument({ id: 'd_dead', title: '已删文档' })
    bRepo.createBlock({
      id: 'b_live_restore',
      document_id: liveDoc.id,
      type: 'boxBlock',
      content_json: '{}',
      content_text: '待还原的盒子',
      sort_order: 'a00000',
    })
    bRepo.trashBlock('b_live_restore', 1000)

    bRepo.createBlock({
      id: 'b_orphan',
      document_id: deadDoc.id,
      type: 'boxBlock',
      content_json: '{}',
      content_text: '父文档已删的盒子',
      sort_order: 'a00000',
    })
    bRepo.trashBlock('b_orphan', 2000)
    dRepo.trashDocument(deadDoc.id)

    const onBlockRestored = vi.fn()
    render(
      <TrashView
        docRepo={dRepo}
        blockRepo={bRepo}
        tagRepo={tRepo}
        onBlockRestored={onBlockRestored}
      />
    )

    fireEvent.click(await screen.findByTestId('tab-blocks'))
    expect(await screen.findByTestId('trashed-block-b_live_restore')).toBeInTheDocument()
    expect(screen.getByTestId('trashed-block-b_orphan')).toBeInTheDocument()

    // Restore block whose parent doc is live
    fireEvent.click(screen.getByTestId('restore-block-b_live_restore'))
    await waitFor(() => expect(onBlockRestored).toHaveBeenCalledTimes(1))
    expect(bRepo.getBlock('b_live_restore')).not.toBeNull()

    // Restore block whose parent doc is trashed -> opens prompt dialog
    fireEvent.click(screen.getByTestId('restore-block-b_orphan'))
    expect(await screen.findByTestId('restore-with-parent-doc-btn')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('restore-with-parent-doc-btn'))
    await waitFor(() => expect(dRepo.getDocument(deadDoc.id)?.deleted_at ?? null).toBeNull())
    expect(bRepo.getBlock('b_orphan')).not.toBeNull()
  })

  it('renders backups tab and triggers manual backup', async () => {
    const mockBackupService: BackupClientApi = {
      listBackups: vi.fn().mockReturnValue([
        {
          filename: 'tagged_note_auto_1797650000000.db',
          absPath: 'data/backups/auto/tagged_note_auto_1797650000000.db',
          sizeBytes: 5 * 1024 * 1024,
          createdAt: 1797650000000,
          kind: 'auto',
        },
      ]),
      getStatus: vi.fn().mockReturnValue({
        lastBackupAt: 1797650000000,
        autoIntervalMs: 15 * 60 * 1000,
        backupDir: 'data/backups/auto',
        count: 1,
        totalBytes: 5 * 1024 * 1024,
      }),
      createBackup: vi.fn().mockReturnValue({
        filename: 'tagged_note_manual_1797651000000.db',
        absPath: 'data/backups/auto/tagged_note_manual_1797651000000.db',
        sizeBytes: 5 * 1024 * 1024,
        createdAt: 1797651000000,
        kind: 'manual',
      }),
      openBackupsFolder: vi.fn(),
    }

    render(
      <TrashView
        docRepo={docRepo}
        tagRepo={tagRepo}
        backupService={mockBackupService}
      />
    )

    fireEvent.click(await screen.findByTestId('tab-backups'))
    expect(await screen.findByTestId('backups-panel')).toBeInTheDocument()
    expect(screen.getByTestId('backup-entry-tagged_note_auto_1797650000000.db')).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('manual-backup-btn'))
    await waitFor(() => expect(mockBackupService.createBackup).toHaveBeenCalledWith('manual'))
  })
})
