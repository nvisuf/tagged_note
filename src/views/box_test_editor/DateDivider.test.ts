import { describe, it, expect } from 'vitest'
import { Editor } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import StarterKit from '@tiptap/starter-kit'
import { BlockMetadata } from '../../editor/tiptap/block-metadata'
import { createSqliteAdapter } from '../../db/sqlite-adapter'
import { DocumentRepository } from '../../db/repositories/document-repo'
import { BlockRepository } from '../../db/repositories/block-repo'
import { TagRepository } from '../../db/repositories/tag-repo'
import {
  applyDateToTimestamp,
  createImportedBoxTimestamp,
  formatBoxTimestampDisplay,
} from '../../utils/box-timestamp'
import { BoxBlock } from './BoxBlock'
import {
  BoxTimelineDocument,
  DateDivider,
  computeHiddenPositions,
  getSectionStats,
} from './DateDivider'
import { extractOutlineItems } from './EditorOutline'
import { loadBoxDocFromSqlite, saveBoxDocToSqlite } from './box-sqlite-sync'

function createTimelineEditor(content: any) {
  return new Editor({
    extensions: [
      BoxTimelineDocument,
      BoxBlock,
      DateDivider,
      StarterKit.configure({ document: false, trailingNode: false }),
      BlockMetadata.configure({ types: ['boxBlock'] }),
    ],
    content,
  })
}

describe('box-timestamp formatting & conversion', () => {
  it('distinguishes auto, manual, and imported timestamps (with empty hh:mm)', () => {
    const created = new Date(2026, 11, 14, 9, 30, 15).getTime()
    const updated = new Date(2026, 11, 14, 10, 45, 0).getTime()

    const autoDisplay = formatBoxTimestampDisplay({
      createdAt: created,
      updatedAt: updated,
      timestampSource: 'auto',
    })
    expect(autoDisplay.primary).toBe('创建: 2026-12-14 09:30:15 | 编辑: 2026-12-14 10:45:00')
    expect(autoDisplay.secondary).toBeNull()

    const manualNoTime = applyDateToTimestamp(created, 'day', '2026-08-12', false)
    const manualDisplay = formatBoxTimestampDisplay({
      createdAt: created,
      updatedAt: updated,
      customCreatedAt: manualNoTime,
      customCreatedAtHasTime: false,
      timestampSource: 'manual',
    })
    expect(manualDisplay.primary).toBe('日期(已改): 2026-08-12')
    expect(manualDisplay.secondary).toContain('原创建: 2026-12-14 09:30:15')

    const manualWithTime = applyDateToTimestamp(created, 'month', '2026-08', true)
    const manualTimeDisplay = formatBoxTimestampDisplay({
      createdAt: created,
      updatedAt: updated,
      customCreatedAt: manualWithTime,
      customCreatedAtHasTime: true,
      timestampSource: 'manual',
    })
    expect(manualTimeDisplay.primary).toBe('日期(已改): 2026-08-14 09:30:15')

    const imported = createImportedBoxTimestamp('2024-03-05', created)
    const importedDisplay = formatBoxTimestampDisplay(imported)
    expect(importedDisplay.primary).toBe('日期(导入): 2024-03-05')
    expect(importedDisplay.secondary).toBe('导入于: 2026-12-14 09:30:15')
  })
})

describe('DateDivider folding & auto-insertion', () => {
  it('computes nested year > month > day folding and stops at peer/higher dividers', () => {
    const editor = createTimelineEditor({
      type: 'doc',
      content: [
        { type: 'dateDivider', attrs: { blockId: 'd_y', level: 'year', date: '2026', collapsed: false } },
        { type: 'dateDivider', attrs: { blockId: 'd_m1', level: 'month', date: '2026-08', collapsed: true } },
        { type: 'dateDivider', attrs: { blockId: 'd_d1', level: 'day', date: '2026-08-12', collapsed: false } },
        { type: 'boxBlock', attrs: { blockId: 'b1' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Aug 12' }] }] },
        { type: 'dateDivider', attrs: { blockId: 'd_m2', level: 'month', date: '2026-12', collapsed: false } },
        { type: 'dateDivider', attrs: { blockId: 'd_d2', level: 'day', date: '2026-12-10', collapsed: true } },
        { type: 'boxBlock', attrs: { blockId: 'b2' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Dec 10' }] }] },
        { type: 'dateDivider', attrs: { blockId: 'd_d3', level: 'day', date: '2026-12-12', collapsed: false } },
        { type: 'boxBlock', attrs: { blockId: 'b3' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Dec 12' }] }] },
      ],
    })

    const hidden = computeHiddenPositions(editor.state.doc)
    const hiddenBlockIds: string[] = []
    let pos = 0
    for (let i = 0; i < editor.state.doc.childCount; i++) {
      const child = editor.state.doc.child(i)
      if (hidden.has(pos)) {
        hiddenBlockIds.push(String(child.attrs.blockId))
      }
      pos += child.nodeSize
    }

    // Folding 2026-08 hides d_d1 and b1, stops at 2026-12 (d_m2)
    // Folding 2026-12-10 hides b2, stops at 2026-12-12 (d_d3)
    expect(hiddenBlockIds).toEqual(['d_d1', 'b1', 'b2'])

    // Verify getSectionStats on d_m2 (pos of d_m2)
    let m2Pos = 0
    for (let i = 0; i < 4; i++) {
      m2Pos += editor.state.doc.child(i).nodeSize
    }
    const stats = getSectionStats(editor.state.doc, m2Pos)
    expect(stats.boxPositions).toHaveLength(2)

    editor.destroy()
  })

  it('auto-inserts dateDivider on end-append when date changes, and does NOT auto-insert when inserting between existing boxes', () => {
    const ts10 = new Date(2026, 11, 10, 12, 0, 0).getTime()
    const ts12 = new Date(2026, 11, 12, 12, 0, 0).getTime()
    const ts14 = new Date(2026, 11, 14, 12, 0, 0).getTime()

    const editor = createTimelineEditor({
      type: 'doc',
      content: [
        { type: 'dateDivider', attrs: { blockId: 'd_y', level: 'year', date: '2026' } },
        { type: 'dateDivider', attrs: { blockId: 'd_m', level: 'month', date: '2026-12' } },
        { type: 'dateDivider', attrs: { blockId: 'd_10', level: 'day', date: '2026-12-10' } },
        {
          type: 'boxBlock',
          attrs: { blockId: 'b1', createdAt: ts10, updatedAt: ts10 },
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'box1' }] }],
        },
        { type: 'dateDivider', attrs: { blockId: 'd_12', level: 'day', date: '2026-12-12' } },
        {
          type: 'boxBlock',
          attrs: { blockId: 'b2', createdAt: ts12, updatedAt: ts12 },
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'box2' }] }],
        },
      ],
    })

    // 1. Insert box3 (261214) BETWEEN box1 (261210) and box2 (261212)
    let insertMidPos = 0
    for (let i = 0; i < 4; i++) {
      insertMidPos += editor.state.doc.child(i).nodeSize
    }
    const boxType = editor.state.schema.nodes.boxBlock
    const pType = editor.state.schema.nodes.paragraph
    const box3 = boxType.create(
      { blockId: 'b3', createdAt: ts14, updatedAt: ts14 },
      pType.create(null, editor.state.schema.text('box3'))
    )
    editor.view.dispatch(editor.state.tr.insert(insertMidPos, box3))

    const typesAfterMiddleInsert: string[] = []
    editor.state.doc.forEach((n) => typesAfterMiddleInsert.push(`${n.type.name}:${n.attrs.date || n.attrs.blockId}`))
    expect(typesAfterMiddleInsert).toEqual([
      'dateDivider:2026',
      'dateDivider:2026-12',
      'dateDivider:2026-12-10',
      'boxBlock:b1',
      'boxBlock:b3',
      'dateDivider:2026-12-12',
      'boxBlock:b2',
    ])

    // 2. Append box4 (261214) AT THE END -> should auto-insert 2026-12-14 divider before box4
    const box4 = boxType.create(
      { blockId: 'b4', createdAt: ts14, updatedAt: ts14 },
      pType.create(null, editor.state.schema.text('box4'))
    )
    editor.view.dispatch(editor.state.tr.insert(editor.state.doc.content.size, box4))

    const typesAfterEndAppend: string[] = []
    editor.state.doc.forEach((n) => typesAfterEndAppend.push(`${n.type.name}:${n.attrs.date || n.attrs.blockId}`))
    expect(typesAfterEndAppend).toEqual([
      'dateDivider:2026',
      'dateDivider:2026-12',
      'dateDivider:2026-12-10',
      'boxBlock:b1',
      'boxBlock:b3',
      'dateDivider:2026-12-12',
      'boxBlock:b2',
      'dateDivider:2026-12-14',
      'boxBlock:b4',
    ])

    editor.destroy()
  })

  it('extracts outline items respecting showDates and showHeadings toggles', () => {
    const editor = createTimelineEditor({
      type: 'doc',
      content: [
        { type: 'dateDivider', attrs: { blockId: 'd_y', level: 'year', date: '2026' } },
        { type: 'dateDivider', attrs: { blockId: 'd_m', level: 'month', date: '2026-08' } },
        {
          type: 'boxBlock',
          attrs: { blockId: 'b1' },
          content: [
            { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: '今日总结' }] },
            { type: 'paragraph', content: [{ type: 'text', text: '正文' }] },
          ],
        },
      ],
    })

    const both = extractOutlineItems(editor.state.doc, { showDates: true, showHeadings: true })
    expect(both.map((i) => `${i.kind}:${i.label}`)).toEqual(['date:2026', 'date:08', 'heading:今日总结'])

    const onlyDates = extractOutlineItems(editor.state.doc, { showDates: true, showHeadings: false })
    expect(onlyDates.map((i) => `${i.kind}:${i.label}`)).toEqual(['date:2026', 'date:08'])

    const onlyHeadings = extractOutlineItems(editor.state.doc, { showDates: false, showHeadings: true })
    expect(onlyHeadings.map((i) => `${i.kind}:${i.label}`)).toEqual(['heading:今日总结'])

    editor.destroy()
  })

  it('generates chronological (monotone) timeline dividers when newer box precedes older box', () => {
    const tsDec14 = new Date(2026, 11, 14, 9, 0, 0).getTime()
    const tsNov21 = new Date(2026, 10, 21, 9, 0, 0).getTime()

    const editor = createTimelineEditor({
      type: 'doc',
      content: [
        {
          type: 'boxBlock',
          attrs: { blockId: 'b1', createdAt: tsDec14, updatedAt: tsDec14 },
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'box1' }] }],
        },
        {
          type: 'boxBlock',
          attrs: { blockId: 'b2', createdAt: tsNov21, updatedAt: tsNov21 },
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'box2' }] }],
        },
        {
          type: 'boxBlock',
          attrs: { blockId: 'b3', createdAt: tsDec14, updatedAt: tsDec14 },
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'box3' }] }],
        },
      ],
    })

    editor.commands.generateMissingDateDividers()

    const items: string[] = []
    editor.state.doc.forEach((n) => items.push(`${n.type.name}:${n.attrs.date || n.attrs.blockId}`))
    expect(items).toEqual([
      'dateDivider:2026',
      'dateDivider:2026-11',
      'dateDivider:2026-11-21',
      'boxBlock:b1',
      'boxBlock:b2',
      'dateDivider:2026-12',
      'dateDivider:2026-12-14',
      'boxBlock:b3',
    ])

    editor.destroy()
  })

  it('merges boxes seamlessly on Backspace/Delete across intervening dateDividers and deletes the dividers', () => {
    const editor = createTimelineEditor({
      type: 'doc',
      content: [
        { type: 'dateDivider', attrs: { blockId: 'd_y', level: 'year', date: '2026' } },
        {
          type: 'boxBlock',
          attrs: { blockId: 'b1' },
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello ' }] }],
        },
        { type: 'dateDivider', attrs: { blockId: 'd_m', level: 'month', date: '2026-12' } },
        { type: 'dateDivider', attrs: { blockId: 'd_d', level: 'day', date: '2026-12-14' } },
        {
          type: 'boxBlock',
          attrs: { blockId: 'b2' },
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'World' }] }],
        },
      ],
    })

    // 1. Place cursor at start of b2 and trigger Backspace (mergePrevBoxBackward)
    let b2TextStart = 0
    let pos = 0
    for (let i = 0; i < editor.state.doc.childCount; i++) {
      const child = editor.state.doc.child(i)
      if (child.attrs.blockId === 'b2') {
        b2TextStart = pos + 2 // inside boxBlock -> inside paragraph start
        break
      }
      pos += child.nodeSize
    }

    editor.view.dispatch(
      editor.state.tr.setSelection(TextSelection.create(editor.state.doc, b2TextStart))
    )
    const backspaced = editor.commands.mergePrevBoxBackward()
    expect(backspaced).toBe(true)

    const itemsAfterBackspace: string[] = []
    editor.state.doc.forEach((n) => {
      itemsAfterBackspace.push(`${n.type.name}:${n.attrs.date || n.attrs.blockId}:${n.textContent}`)
    })
    expect(itemsAfterBackspace).toEqual([
      'dateDivider:2026:',
      'boxBlock:b1:Hello World',
    ])

    // 2. Now test Delete (mergeNextBoxForward) across a dateDivider
    editor.commands.setContent({
      type: 'doc',
      content: [
        {
          type: 'boxBlock',
          attrs: { blockId: 'b_a' },
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'First' }] }],
        },
        { type: 'dateDivider', attrs: { blockId: 'd_mid', level: 'day', date: '2026-12-14' } },
        {
          type: 'boxBlock',
          attrs: { blockId: 'b_b' },
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Second' }] }],
        },
      ],
    })

    // Place cursor at end of 'First' inside b_a (pos 1 + 1 + 5 = 7)
    const endOfFirst = 1 + 1 + 'First'.length
    editor.view.dispatch(
      editor.state.tr.setSelection(TextSelection.create(editor.state.doc, endOfFirst))
    )
    const deleted = editor.commands.mergeNextBoxForward()
    expect(deleted).toBe(true)

    const itemsAfterDelete: string[] = []
    editor.state.doc.forEach((n) => {
      itemsAfterDelete.push(`${n.type.name}:${n.attrs.date || n.attrs.blockId}:${n.textContent}`)
    })
    expect(itemsAfterDelete).toEqual(['boxBlock:b_a:FirstSecond'])

    editor.destroy()
  })

  it('inserts missing month/day dividers + new box at chronological position via insertDateEntryAtChronologicalPosition', () => {
    const editor = createTimelineEditor({
      type: 'doc',
      content: [
        { type: 'dateDivider', attrs: { blockId: 'd_y', level: 'year', date: '2026' } },
        { type: 'dateDivider', attrs: { blockId: 'd_m8', level: 'month', date: '2026-08' } },
        { type: 'dateDivider', attrs: { blockId: 'd_d12', level: 'day', date: '2026-08-12' } },
        { type: 'boxBlock', attrs: { blockId: 'b1' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Aug' }] }] },
        { type: 'dateDivider', attrs: { blockId: 'd_m12', level: 'month', date: '2026-12' } },
        { type: 'dateDivider', attrs: { blockId: 'd_d14', level: 'day', date: '2026-12-14' } },
        { type: 'boxBlock', attrs: { blockId: 'b2' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Dec' }] }] },
      ],
    })

    // 1. Insert 2026/11/18 -> since 2026 already exists above, only insert 2026-11 & 2026-11-18 + new box before 2026-12
    const inserted = editor.commands.insertDateEntryAtChronologicalPosition('2026/11/18')
    expect(inserted).toBe(true)

    const items1: string[] = []
    let insertedBoxAttrs: any = null
    editor.state.doc.forEach((n) => {
      if (n.type.name === 'dateDivider') {
        items1.push(`dateDivider:${n.attrs.date}`)
      } else {
        items1.push(`boxBlock:${n.attrs.blockId === 'b1' || n.attrs.blockId === 'b2' ? n.attrs.blockId : 'new1'}`)
        if (n.attrs.blockId !== 'b1' && n.attrs.blockId !== 'b2') {
          insertedBoxAttrs = n.attrs
        }
      }
    })
    expect(items1).toEqual([
      'dateDivider:2026',
      'dateDivider:2026-08',
      'dateDivider:2026-08-12',
      'boxBlock:b1',
      'dateDivider:2026-11',
      'dateDivider:2026-11-18',
      'boxBlock:new1',
      'dateDivider:2026-12',
      'dateDivider:2026-12-14',
      'boxBlock:b2',
    ])
    expect(insertedBoxAttrs?.timestampSource).toBe('manual')
    expect(insertedBoxAttrs?.customCreatedAtHasTime).toBe(false)

    // 2. Insert 2026-11-18 again -> already exists, appends only a new box inside 2026-11-18 without duplicate dividers
    const insertedAgain = editor.commands.insertDateEntryAtChronologicalPosition('2026-11-18')
    expect(insertedAgain).toBe(true)

    const dividerDates: string[] = []
    editor.state.doc.forEach((n) => {
      if (n.type.name === 'dateDivider') dividerDates.push(String(n.attrs.date))
    })
    expect(dividerDates).toEqual(['2026', '2026-08', '2026-08-12', '2026-11', '2026-11-18', '2026-12', '2026-12-14'])

    editor.destroy()
  })
})

describe('SQLite round-trip for DateDivider and custom/imported timestamps', () => {
  it('persists and restores dateDividers and customCreatedAt metadata in exact order', async () => {
    const db = await createSqliteAdapter({ inMemory: true })
    const docRepo = new DocumentRepository(db)
    const blockRepo = new BlockRepository(db)
    const tagRepo = new TagRepository(db)

    docRepo.createDocument({ id: 'doc_tl', title: '日记时间线' })

    const imported = createImportedBoxTimestamp('2024-06-15', 1765680000000)

    const editor = createTimelineEditor({
      type: 'doc',
      content: [
        { type: 'dateDivider', attrs: { blockId: 'd_y', level: 'year', date: '2024', collapsed: false } },
        { type: 'dateDivider', attrs: { blockId: 'd_d', level: 'day', date: '2024-06-15', collapsed: true } },
        {
          type: 'boxBlock',
          attrs: {
            blockId: 'b_imp',
            ...imported,
          },
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Notion 导入日记' }] }],
        },
      ],
    })

    saveBoxDocToSqlite('doc_tl', editor, blockRepo, tagRepo)
    editor.destroy()

    const reloaded = loadBoxDocFromSqlite('doc_tl', blockRepo, tagRepo)
    expect(reloaded.content).toHaveLength(3)
    expect(reloaded.content[0]).toMatchObject({
      type: 'dateDivider',
      attrs: { blockId: 'd_y', level: 'year', date: '2024', collapsed: false },
    })
    expect(reloaded.content[1]).toMatchObject({
      type: 'dateDivider',
      attrs: { blockId: 'd_d', level: 'day', date: '2024-06-15', collapsed: true },
    })
    expect(reloaded.content[2]).toMatchObject({
      type: 'boxBlock',
      attrs: {
        blockId: 'b_imp',
        customCreatedAt: imported.customCreatedAt,
        customCreatedAtHasTime: false,
        timestampSource: 'imported',
      },
    })
  })

  it('filters out empty dateDivider rows on load and removes them on save', async () => {
    const db = await createSqliteAdapter({ inMemory: true })
    const docRepo = new DocumentRepository(db)
    const blockRepo = new BlockRepository(db)
    const tagRepo = new TagRepository(db)

    docRepo.createDocument({ id: 'doc_cleanup', title: '空日期线清理' })
    blockRepo.createBlock({
      id: 'b_only',
      document_id: 'doc_cleanup',
      type: 'boxBlock',
      content_json: JSON.stringify({
        type: 'boxBlock',
        attrs: { width: 100, collapsed: false },
        content: [{ type: 'paragraph', content: [{ type: 'text', text: '正文' }] }],
      }),
      content_text: '正文',
      sort_order: 'a00000',
    })
    blockRepo.createBlock({
      id: 'd_empty',
      document_id: 'doc_cleanup',
      type: 'dateDivider',
      content_json: JSON.stringify({
        type: 'dateDivider',
        attrs: { level: 'day', date: '', collapsed: false },
      }),
      content_text: '',
      sort_order: 'a00001',
    })

    const loaded = loadBoxDocFromSqlite('doc_cleanup', blockRepo, tagRepo)
    expect(loaded.content).toHaveLength(1)
    expect(loaded.content[0].type).toBe('boxBlock')

    const editor = createTimelineEditor({
      type: 'doc',
      content: [
        ...loaded.content,
        { type: 'dateDivider', attrs: { blockId: 'd_empty', level: 'day', date: '' } },
      ],
    })
    saveBoxDocToSqlite('doc_cleanup', editor, blockRepo, tagRepo)
    editor.destroy()

    const blocksAfterSave = blockRepo.getBlocksByDocument('doc_cleanup')
    expect(blocksAfterSave.map((b) => b.id)).toEqual(['b_only'])
  })
})
