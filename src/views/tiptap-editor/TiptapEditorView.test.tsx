import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react'
import { TiptapEditorView } from './TiptapEditorView'
import {
  clearDocumentPosition,
  loadSavedDocumentPosition,
  saveDocumentPosition,
} from './document-position'
import {
  broadcastSyncRefsInvalidated,
  getActiveCrossEditorDrag,
  clearActiveCrossEditorDrag,
  CROSS_EDITOR_DRAG_MIME,
  registerEditor,
  unregisterEditor,
} from '../../editor/editor-registry'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { BoxBlock, BoxDocument } from '../../editor/extensions/BoxBlock'
import { BlockMetadata } from '../../editor/extensions/block-metadata'
import { useAppStore } from '../../store/useAppStore'
import { createSqliteAdapter, type DatabaseAdapter } from '../../db/sqlite-adapter'
import { DocumentRepository } from '../../db/repositories/document-repo'
import { BlockRepository } from '../../db/repositories/block-repo'
import { TagRepository } from '../../db/repositories/tag-repo'
import { FolderRepository } from '../../db/repositories/folder-repo'
import { TagSchemaCache } from '../../services/tag-schema-cache'

function openDisplayOptionsMenu() {
  const btn = screen.getByTestId('toggle-display-options-btn')
  if (btn.getAttribute('aria-expanded') !== 'true') {
    fireEvent.click(btn)
  }
}

describe('TiptapEditorView Component Integration', () => {
  let db: DatabaseAdapter
  let docRepo: DocumentRepository
  let blockRepo: BlockRepository
  let tagRepo: TagRepository

  beforeEach(async () => {
    localStorage.clear()
    useAppStore.setState({ documentDisplayOptions: {} })
    db = await createSqliteAdapter({ inMemory: true })
    docRepo = new DocumentRepository(db)
    blockRepo = new BlockRepository(db)
    tagRepo = new TagRepository(db)

    docRepo.createDocument({ id: 'doc_1', title: 'TipTap 核心测试文档' })
    tagRepo.createTag({ id: 'tag_vue', name: 'Vue', color: '#42b883' })
    tagRepo.createTag({ id: 'tag_react', name: 'React', color: '#61dafb' })

    blockRepo.createBlock({
      id: 'b1',
      document_id: 'doc_1',
      type: 'paragraph',
      content_json: JSON.stringify({ type: 'doc', content: [{ type: 'text', text: '段落 A 内容' }] }),
      content_text: '段落 A 内容',
      sort_order: 'a0',
    })
    tagRepo.setBlockTags('b1', ['tag_vue'])

    blockRepo.createBlock({
      id: 'b2',
      document_id: 'doc_1',
      type: 'paragraph',
      content_json: JSON.stringify({ type: 'doc', content: [{ type: 'text', text: '段落 B 内容' }] }),
      content_text: '段落 B 内容',
      sort_order: 'a1',
    })
    tagRepo.setBlockTags('b2', ['tag_react'])
  })

  it('defaults to continuous prose mode (hiding debug UID/timestamps/tags) and reveals them via toggles with contentEditable=false', async () => {
    render(
      <TiptapEditorView
        documentId="doc_1"
        documentTitle="TipTap 核心测试文档"
        blockRepo={blockRepo}
        tagRepo={tagRepo}
      />
    )

    expect(screen.queryByText('TipTap 核心测试文档')).not.toBeInTheDocument()

    await waitFor(() => {
      expect(screen.getByText(/段落 A 内容/)).toBeInTheDocument()
      expect(screen.getByText(/段落 B 内容/)).toBeInTheDocument()
    })

    // Default continuous mode: UID, timestamps, and tags are hidden from prose
    expect(screen.queryByText(/UID: b1/)).not.toBeInTheDocument()
    expect(screen.queryByText('Vue')).not.toBeInTheDocument()

    // Turn on debug toggles
    openDisplayOptionsMenu()
    fireEvent.click(screen.getByTitle('切换正文中显示标签'))
    fireEvent.click(screen.getByTitle('切换正文中显示块 UID'))
    fireEvent.click(screen.getByTitle('切换正文中显示时间戳'))

    await waitFor(() => {
      expect(screen.getByText(/UID: b1/)).toBeInTheDocument()
      expect(screen.getByText('Vue')).toBeInTheDocument()
      expect(screen.getByText('React')).toBeInTheDocument()
    })

    // Ensure the debug header is strictly isolated with contentEditable="false"
    const uidEl = screen.getByText(/UID: b1/)
    const debugHeader = uidEl.closest('[contenteditable="false"]')
    expect(debugHeader).not.toBeNull()
  })

  it('renders formatting toolbar buttons including split block and image insert', () => {
    render(
      <TiptapEditorView
        documentId="doc_1"
        documentTitle="TipTap 核心测试文档"
        blockRepo={blockRepo}
        tagRepo={tagRepo}
      />
    )

    expect(screen.getByTitle('字体')).toBeInTheDocument()
    expect(screen.getByTitle('字号')).toBeInTheDocument()
    expect(screen.queryByTitle('一级标题 (H1 / # )')).not.toBeInTheDocument()
    expect(screen.queryByTitle('二级标题 (H2 / ## )')).not.toBeInTheDocument()
    expect(screen.queryByTitle('三级标题 (H3 / ### )')).not.toBeInTheDocument()
    expect(screen.getByTitle('加粗 (Ctrl+B)')).toBeInTheDocument()
    expect(screen.getByTitle('无序列表 (- )')).toBeInTheDocument()
    expect(screen.queryByTitle('插入图片')).not.toBeInTheDocument()
    expect(screen.getByTitle('在光标处拆出新的独立 Block (Ctrl+Enter)')).toBeInTheDocument()
  })

  it('allows applying the same tag multiple times with different properties, and merges only when properties are identical', async () => {
    tagRepo.createTag({ id: 'tag_weapon', name: '武器', color: '#ef4444' })
    const propName = tagRepo.createProperty({ id: 'prop_wname', name: '名称', type: 'text' })
    tagRepo.attachPropertyToTag('tag_weapon', propName.id)

    tagRepo.createTagPreset({
      id: 'preset_yamato',
      tag_id: 'tag_weapon',
      name: '阎魔刀',
      preset_values: { [propName.id]: '阎魔刀' },
    })
    tagRepo.createTagPreset({
      id: 'preset_rebellion',
      tag_id: 'tag_weapon',
      name: '叛逆之刃',
      preset_values: { [propName.id]: '叛逆之刃' },
    })

    render(
      <TiptapEditorView
        documentId="doc_1"
        documentTitle="TipTap 核心测试文档"
        blockRepo={blockRepo}
        tagRepo={tagRepo}
      />
    )

    await waitFor(() => {
      expect(screen.getByText(/段落 A 内容/)).toBeInTheDocument()
    })

    // Show tags bar
    openDisplayOptionsMenu()
    fireEvent.click(screen.getByTitle('切换正文中显示标签'))

    const boxA = document.querySelector('[data-block-id="b1"]') as HTMLElement
    expect(boxA).not.toBeNull()

    // Open tag picker for box b1 via the '+' button inside boxA
    const addTagBtn = boxA.querySelector('button[title="为该盒子添加标签"]') as HTMLButtonElement
    expect(addTagBtn).not.toBeNull()

    // 1. Add preset #阎魔刀
    fireEvent.mouseDown(addTagBtn)
    fireEvent.click(screen.getByTestId('select-preset-阎魔刀'))

    await waitFor(() => {
      expect(screen.getByText('阎魔刀')).toBeInTheDocument()
    })

    // 2. Add preset #叛逆之刃 (same tag_weapon, different property value -> should NOT merge)
    fireEvent.mouseDown(addTagBtn)
    fireEvent.click(screen.getByTestId('select-preset-叛逆之刃'))

    await waitFor(() => {
      expect(screen.getByText('阎魔刀')).toBeInTheDocument()
      expect(screen.getByText('叛逆之刃')).toBeInTheDocument()
    })

    // 3. Add preset #阎魔刀 again (same tag_weapon, identical property value -> SHOULD merge)
    fireEvent.mouseDown(addTagBtn)
    fireEvent.click(screen.getByTestId('select-preset-阎魔刀'))

    await waitFor(() => {
      expect(screen.getAllByText('阎魔刀')).toHaveLength(1)
      expect(screen.getAllByText('叛逆之刃')).toHaveLength(1)
    })

    // 4. Add base tag #武器 (empty properties -> different from both presets -> should add 3rd badge)
    fireEvent.mouseDown(addTagBtn)
    fireEvent.click(screen.getByTestId('select-tag-tag_weapon'))

    await waitFor(() => {
      expect(screen.getByText('武器')).toBeInTheDocument()
      expect(screen.getAllByText('阎魔刀')).toHaveLength(1)
      expect(screen.getAllByText('叛逆之刃')).toHaveLength(1)
    })

    // 5. Add base tag #武器 again (empty properties -> identical to the 3rd badge -> SHOULD merge)
    fireEvent.mouseDown(addTagBtn)
    fireEvent.click(screen.getByTestId('select-tag-tag_weapon'))

    await waitFor(() => {
      expect(screen.getAllByText('武器')).toHaveLength(1)
    })
  })

  it('persists display toggles (tags, inherited tags, timestamps, uid) per document across remounts and document switches', async () => {
    docRepo.createDocument({ id: 'doc_2', title: '第二个文档' })
    blockRepo.createBlock({
      id: 'b_doc2',
      document_id: 'doc_2',
      type: 'paragraph',
      content_json: JSON.stringify({ type: 'doc', content: [{ type: 'text', text: '文档 2 段落' }] }),
      content_text: '文档 2 段落',
      sort_order: 'a0',
    })

    const { unmount } = render(
      <TiptapEditorView
        documentId="doc_1"
        documentTitle="TipTap 核心测试文档"
        blockRepo={blockRepo}
        tagRepo={tagRepo}
      />
    )

    await waitFor(() => {
      expect(screen.getByText(/段落 A 内容/)).toBeInTheDocument()
    })

    // Turn on all 4 toggles for doc_1
    openDisplayOptionsMenu()
    fireEvent.click(screen.getByTitle('切换正文中显示标签'))
    fireEvent.click(screen.getByTitle('切换显示从父盒继承的标签'))
    fireEvent.click(screen.getByTitle('切换正文中显示时间戳'))
    fireEvent.click(screen.getByTitle('切换正文中显示块 UID'))

    await waitFor(() => {
      expect(screen.getByText(/UID: b1/)).toBeInTheDocument()
      expect(screen.getByText('Vue')).toBeInTheDocument()
    })

    unmount()

    // Switch to doc_2: all 4 toggles should remain off by default
    const { unmount: unmountDoc2 } = render(
      <TiptapEditorView
        documentId="doc_2"
        documentTitle="第二个文档"
        blockRepo={blockRepo}
        tagRepo={tagRepo}
      />
    )

    await waitFor(() => {
      expect(screen.getByText(/文档 2 段落/)).toBeInTheDocument()
    })
    expect(screen.queryByText(/UID: b_doc2/)).not.toBeInTheDocument()
    unmountDoc2()

    // Re-open doc_1: all 4 toggles should still be active
    render(
      <TiptapEditorView
        documentId="doc_1"
        documentTitle="TipTap 核心测试文档"
        blockRepo={blockRepo}
        tagRepo={tagRepo}
      />
    )

    await waitFor(() => {
      expect(screen.getByText(/UID: b1/)).toBeInTheDocument()
      expect(screen.getByText('Vue')).toBeInTheDocument()
    })
    openDisplayOptionsMenu()
    expect(screen.getByTitle('切换显示从父盒继承的标签').className).toContain('bg-violet-500/20')
    expect(screen.getByTitle('切换正文中显示时间戳').className).toContain('bg-violet-500/20')
  })

  it('inherits shortcut tags (presets) and property values from parent box into child box unless identical', async () => {
    docRepo.createDocument({ id: 'doc_inherit', title: '继承快捷标签测试文档' })
    tagRepo.createTag({ id: 'tag_weapon', name: '武器', color: '#ef4444' })
    const propName = tagRepo.createProperty({ id: 'prop_wname', name: '名称', type: 'text' })
    tagRepo.attachPropertyToTag('tag_weapon', propName.id)

    tagRepo.createTagPreset({
      id: 'preset_yamato',
      tag_id: 'tag_weapon',
      name: '阎魔刀',
      preset_values: { [propName.id]: '阎魔刀' },
    })
    tagRepo.createTagPreset({
      id: 'preset_rebellion',
      tag_id: 'tag_weapon',
      name: '叛逆之刃',
      preset_values: { [propName.id]: '叛逆之刃' },
    })

    blockRepo.createBlock({
      id: 'b_parent',
      document_id: 'doc_inherit',
      type: 'boxBlock',
      content_json: JSON.stringify({
        type: 'boxBlock',
        attrs: { width: 100, collapsed: false },
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: '父盒内容' }] },
          { type: 'boxRef', blockId: 'b_child' },
        ],
      }),
      content_text: '父盒内容',
      sort_order: 'a0',
    })
    blockRepo.createBlock({
      id: 'b_child',
      document_id: 'doc_inherit',
      parent_block_id: 'b_parent',
      type: 'boxBlock',
      content_json: JSON.stringify({
        type: 'boxBlock',
        attrs: { width: 100, collapsed: false },
        content: [{ type: 'paragraph', content: [{ type: 'text', text: '子盒内容' }] }],
      }),
      content_text: '子盒内容',
      sort_order: 'a1',
    })

    tagRepo.setBlockTagInstances('b_parent', [{ instance_id: 'inst_p', tag_id: 'tag_weapon' }])
    tagRepo.setBlockTagValue({
      block_id: 'b_parent',
      tag_id: 'tag_weapon',
      instance_id: 'inst_p',
      property_id: propName.id,
      val_json: JSON.stringify('阎魔刀'),
    })

    tagRepo.setBlockTagInstances('b_child', [{ instance_id: 'inst_c', tag_id: 'tag_weapon' }])
    tagRepo.setBlockTagValue({
      block_id: 'b_child',
      tag_id: 'tag_weapon',
      instance_id: 'inst_c',
      property_id: propName.id,
      val_json: JSON.stringify('叛逆之刃'),
    })

    render(
      <TiptapEditorView
        documentId="doc_inherit"
        documentTitle="继承快捷标签测试文档"
        blockRepo={blockRepo}
        tagRepo={tagRepo}
      />
    )

    await waitFor(() => {
      expect(screen.getByText(/子盒内容/)).toBeInTheDocument()
    })

    openDisplayOptionsMenu()
    fireEvent.click(screen.getByTitle('切换正文中显示标签'))
    fireEvent.click(screen.getByTitle('切换显示从父盒继承的标签'))

    const childBox = document.querySelector('[data-block-id="b_child"]') as HTMLElement
    expect(childBox).not.toBeNull()

    await waitFor(() => {
      const inheritedBadge = childBox.querySelector('[data-testid="inherited-tag-badge-tag_weapon"]')
      expect(inheritedBadge).not.toBeNull()
      expect(inheritedBadge?.textContent).toContain('阎魔刀')
      expect(childBox.querySelector('[data-testid="tag-badge-tag_weapon"]')?.textContent).toContain('叛逆之刃')
    })
  })

  it('auto-restores missing year/month dividers on load, supports date divider folding, and disables divider editing', async () => {
    docRepo.createDocument({ id: 'doc_dates', title: '日记测试文档' })
    blockRepo.createBlock({
      id: 'd_day_1',
      document_id: 'doc_dates',
      type: 'dateDivider',
      content_json: JSON.stringify({
        type: 'dateDivider',
        attrs: { level: 'day', date: '2026-12-10', collapsed: false },
      }),
      content_text: '2026-12-10',
      sort_order: 'a00000',
    })
    blockRepo.createBlock({
      id: 'b_diary_1',
      document_id: 'doc_dates',
      type: 'boxBlock',
      content_json: JSON.stringify({
        type: 'boxBlock',
        attrs: { width: 100, collapsed: false },
        content: [
          { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: '日记标题' }] },
          { type: 'paragraph', content: [{ type: 'text', text: '日记正文内容' }] },
        ],
      }),
      content_text: '日记标题\n日记正文内容',
      sort_order: 'a00001',
    })

    render(
      <TiptapEditorView
        documentId="doc_dates"
        documentTitle="日记测试文档"
        blockRepo={blockRepo}
        tagRepo={tagRepo}
      />
    )

    await waitFor(() => {
      expect(screen.getByText('日记正文内容')).toBeInTheDocument()
      expect(document.querySelector('[data-type="date-divider"][data-level="year"][data-date="2026"]')).not.toBeNull()
      expect(document.querySelector('[data-type="date-divider"][data-level="month"][data-date="2026-12"]')).not.toBeNull()
      expect(document.querySelector('[data-type="date-divider"][data-level="day"][data-date="2026-12-10"]')).not.toBeNull()
    })

    // Editing date divider UI is removed
    expect(screen.queryByLabelText('编辑日期分割线')).toBeNull()

    // Toggle fold on the day divider -> box gets .date-folded-hidden class
    const foldBtns = screen.getAllByLabelText('折叠该时间段')
    fireEvent.click(foldBtns[foldBtns.length - 1])
    await waitFor(() => {
      const boxNodeWrapper = document.querySelector('.node-boxBlock')
      expect(boxNodeWrapper?.classList.contains('date-folded-hidden')).toBe(true)
    })

    // Unfold
    fireEvent.click(screen.getByLabelText('展开该时间段'))
    await waitFor(() => {
      const boxNodeWrapper = document.querySelector('.node-boxBlock')
      expect(boxNodeWrapper?.classList.contains('date-folded-hidden')).toBe(false)
    })
  })

  it('edits a box ca timestamp via BoxTimestampEditDialog with optional move to target date and resets to system timestamp', async () => {
    const sysCreated = new Date(2026, 11, 16, 10, 0, 0).getTime()
    docRepo.createDocument({ id: 'doc_box_ts', title: '单盒时间测试' })
    blockRepo.createBlock({
      id: 'd_10',
      document_id: 'doc_box_ts',
      type: 'dateDivider',
      content_json: JSON.stringify({
        type: 'dateDivider',
        attrs: { level: 'day', date: '2026-12-10', collapsed: false },
      }),
      content_text: '2026-12-10',
      sort_order: 'a00000',
    })
    blockRepo.createBlock({
      id: 'b_10',
      document_id: 'doc_box_ts',
      type: 'boxBlock',
      content_json: JSON.stringify({
        type: 'boxBlock',
        attrs: { width: 100, collapsed: false, createdAt: new Date(2026, 11, 10, 9, 0, 0).getTime() },
        content: [{ type: 'paragraph', content: [{ type: 'text', text: '十号盒子' }] }],
      }),
      content_text: '十号盒子',
      sort_order: 'a00001',
    })
    blockRepo.createBlock({
      id: 'd_16',
      document_id: 'doc_box_ts',
      type: 'dateDivider',
      content_json: JSON.stringify({
        type: 'dateDivider',
        attrs: { level: 'day', date: '2026-12-16', collapsed: false },
      }),
      content_text: '2026-12-16',
      sort_order: 'a00002',
    })
    blockRepo.createBlock({
      id: 'b_16',
      document_id: 'doc_box_ts',
      type: 'boxBlock',
      content_json: JSON.stringify({
        type: 'boxBlock',
        attrs: { width: 100, collapsed: false, createdAt: sysCreated },
        content: [{ type: 'paragraph', content: [{ type: 'text', text: '十六号盒子' }] }],
      }),
      content_text: '十六号盒子',
      sort_order: 'a00003',
    })

    render(
      <TiptapEditorView
        documentId="doc_box_ts"
        documentTitle="单盒时间测试"
        blockRepo={blockRepo}
        tagRepo={tagRepo}
      />
    )

    await waitFor(() => {
      expect(screen.getByText('十六号盒子')).toBeInTheDocument()
    })

    // Show timestamps and click the second box's timestamp button
    openDisplayOptionsMenu()
    fireEvent.click(screen.getByTitle('切换正文中显示时间戳'))
    const tsBtns = await screen.findAllByTitle('点击修改创建时间')
    expect(tsBtns).toHaveLength(2)
    fireEvent.click(tsBtns[1])

    await waitFor(() => {
      expect(screen.getByText('修改盒子时间')).toBeInTheDocument()
    })

    // Change date to 2026-12-12 without moving box
    const dateInput = document.getElementById('box-ts-date-input') as HTMLInputElement
    fireEvent.change(dateInput, { target: { value: '2026-12-12' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => {
      expect(screen.getByText(/日期\(已改\): 2026-12-12/)).toBeInTheDocument()
    })
    expect(document.querySelector('[data-type="date-divider"][data-date="2026-12-12"]')).toBeNull()

    // Re-open dialog, change date to 2026-12-12 AND check "move to target date"
    const tsBtns2 = screen.getAllByTitle('点击修改创建时间')
    fireEvent.click(tsBtns2[1])
    await waitFor(() => {
      expect(screen.getByText('修改盒子时间')).toBeInTheDocument()
    })
    const moveCheckbox = screen.getByLabelText(/同时将此盒子移动到修改后的日期位置/)
    fireEvent.click(moveCheckbox)
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => {
      expect(document.querySelector('[data-type="date-divider"][data-date="2026-12-12"]')).not.toBeNull()
      // Empty 2026-12-16 should be auto-cleaned
      expect(document.querySelector('[data-type="date-divider"][data-date="2026-12-16"]')).toBeNull()
    })

    // Re-open dialog and click "恢复系统生成时间" (box stays under 2026-12-12)
    const tsBtns3 = screen.getAllByTitle('点击修改创建时间')
    fireEvent.click(tsBtns3[1])
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '恢复系统生成时间' })).toBeInTheDocument()
    })
    fireEvent.click(screen.getByRole('button', { name: '恢复系统生成时间' }))

    await waitFor(() => {
      expect(screen.queryByText(/日期\(已改\):/)).toBeNull()
      expect(document.querySelector('[data-type="date-divider"][data-date="2026-12-12"]')).not.toBeNull()
    })
  })

  it('renders Notion-style hover outline rail that expands on hover with date and heading toggles', async () => {
    docRepo.createDocument({ id: 'doc_outline', title: '目录测试文档' })
    blockRepo.createBlock({
      id: 'd_year_1',
      document_id: 'doc_outline',
      type: 'dateDivider',
      content_json: JSON.stringify({
        type: 'dateDivider',
        attrs: { level: 'year', date: '2026', collapsed: false },
      }),
      content_text: '2026',
      sort_order: 'a00000',
    })
    blockRepo.createBlock({
      id: 'd_day_outline',
      document_id: 'doc_outline',
      type: 'dateDivider',
      content_json: JSON.stringify({
        type: 'dateDivider',
        attrs: { level: 'day', date: '2026-12-10', collapsed: false },
      }),
      content_text: '2026-12-10',
      sort_order: 'a00001',
    })
    blockRepo.createBlock({
      id: 'b_head_1',
      document_id: 'doc_outline',
      type: 'boxBlock',
      content_json: JSON.stringify({
        type: 'boxBlock',
        attrs: { width: 100, collapsed: false },
        content: [
          { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: '目录测试标题' }] },
        ],
      }),
      content_text: '目录测试标题',
      sort_order: 'a00002',
    })

    render(
      <TiptapEditorView
        documentId="doc_outline"
        documentTitle="目录测试文档"
        blockRepo={blockRepo}
        tagRepo={tagRepo}
      />
    )

    const rail = await screen.findByTestId('outline-tick-rail')
    expect(screen.queryByTestId('outline-panel')).not.toBeInTheDocument()

    // Hover to expand outline panel
    fireEvent.mouseEnter(rail)
    const panel = await screen.findByTestId('outline-panel')
    expect(panel).toHaveTextContent('2026')
    expect(panel).toHaveTextContent('目录测试标题')

    // Toggle off dates -> date disappears, heading remains
    fireEvent.click(screen.getByTitle('显示/关闭日期'))
    await waitFor(() => {
      expect(panel).not.toHaveTextContent('2026')
      expect(panel).toHaveTextContent('目录测试标题')
    })

    // Toggle off headings -> both hidden
    fireEvent.click(screen.getByTitle('显示/关闭标题'))
    await waitFor(() => {
      expect(panel).toHaveTextContent('已隐藏日期与标题')
    })
  })

  it('auto-generates date dividers in background (hidden by default) and toggles visibility via toolbar', async () => {
    docRepo.createDocument({ id: 'doc_autogen', title: '自动时间线隐藏测试' })
    blockRepo.createBlock({
      id: 'b_auto_1',
      document_id: 'doc_autogen',
      type: 'boxBlock',
      content_json: JSON.stringify({
        type: 'boxBlock',
        attrs: { width: 100, collapsed: false },
        content: [{ type: 'paragraph', content: [{ type: 'text', text: '自动生成时间线的盒子' }] }],
      }),
      content_text: '自动生成时间线的盒子',
      sort_order: 'a00000',
    })

    render(
      <TiptapEditorView
        documentId="doc_autogen"
        documentTitle="自动时间线隐藏测试"
        blockRepo={blockRepo}
        tagRepo={tagRepo}
      />
    )

    await waitFor(() => {
      expect(screen.getByText('自动生成时间线的盒子')).toBeInTheDocument()
      expect(document.querySelectorAll('[data-type="date-divider"]').length).toBeGreaterThanOrEqual(3)
    })

    const editorContainer = document.querySelector('.box-mvp-editor')
    expect(editorContainer?.getAttribute('data-show-date-dividers')).toBe('false')

    // Click toolbar toggle to show date dividers
    openDisplayOptionsMenu()
    fireEvent.click(screen.getByTitle('切换正文中显示日期折叠线'))
    await waitFor(() => {
      expect(editorContainer?.getAttribute('data-show-date-dividers')).toBe('true')
    })
  })

  it('persists empty preset identity across reload, coexists with plain parent tag, and unbinds presetId when property deviates', async () => {
    docRepo.createDocument({ id: 'doc_empty_preset_ui', title: '空指针编辑测试' })
    tagRepo.createTag({ id: 'tag_char', name: '角色', color: '#8b5cf6' })
    const propForm = tagRepo.createProperty({ id: 'prop_form', name: '形态', type: 'text' })
    tagRepo.attachPropertyToTag('tag_char', propForm.id)

    const emptyPreset = tagRepo.createTagPreset({
      id: 'preset_empty_ui',
      tag_id: 'tag_char',
      name: '空指针形态',
      preset_values: {},
    })
    tagRepo.createTagPreset({
      id: 'preset_valued_ui',
      tag_id: 'tag_char',
      name: '魔人形态',
      preset_values: { [propForm.id]: 'SDT' },
    })

    blockRepo.createBlock({
      id: 'b_ep1',
      document_id: 'doc_empty_preset_ui',
      type: 'boxBlock',
      content_json: JSON.stringify({
        type: 'boxBlock',
        attrs: { width: 100, collapsed: false },
        content: [{ type: 'paragraph', content: [{ type: 'text', text: '测试空指针段落' }] }],
      }),
      content_text: '测试空指针段落',
      sort_order: 'a0',
    })

    const { unmount } = render(
      <TiptapEditorView
        documentId="doc_empty_preset_ui"
        documentTitle="空指针编辑测试"
        blockRepo={blockRepo}
        tagRepo={tagRepo}
      />
    )

    await waitFor(() => {
      expect(screen.getByText('测试空指针段落')).toBeInTheDocument()
    })

    openDisplayOptionsMenu()
    fireEvent.click(screen.getByTitle('切换正文中显示标签'))
    const addTagBtn = await screen.findByTitle('为该盒子添加标签')

    // Apply empty preset -> renders preset badge, not plain parent tag
    fireEvent.mouseDown(addTagBtn)
    fireEvent.click(screen.getByTestId(`select-preset-${emptyPreset.name}`))

    await waitFor(() => {
      expect(screen.getByText('空指针形态')).toBeInTheDocument()
    })

    // Also apply plain parent tag -> should coexist alongside empty preset!
    fireEvent.mouseDown(addTagBtn)
    fireEvent.click(screen.getByTestId('select-tag-tag_char'))

    await waitFor(() => {
      expect(screen.getByText('空指针形态')).toBeInTheDocument()
      expect(screen.getAllByTestId('tag-badge-tag_char')).toHaveLength(2)
    })

    // Unmount flushes to SQLite; remount and verify preset identity persisted
    unmount()

    await waitFor(() => {
      const savedInstances = tagRepo.getBlockTagInstances('b_ep1')
      expect(savedInstances.some((i) => i.preset_id === emptyPreset.id)).toBe(true)
      expect(savedInstances.some((i) => !i.preset_id)).toBe(true)
    })

    const { unmount: unmount2 } = render(
      <TiptapEditorView
        documentId="doc_empty_preset_ui"
        documentTitle="空指针编辑测试"
        blockRepo={blockRepo}
        tagRepo={tagRepo}
      />
    )

    await waitFor(() => {
      expect(screen.getByText('空指针形态')).toBeInTheDocument()
      expect(screen.getAllByTestId('tag-badge-tag_char')).toHaveLength(2)
    })

    // Apply valued preset, then modify its property so it deviates -> should unbind presetId
    const addTagBtn2 = await screen.findByTitle('为该盒子添加标签')
    fireEvent.mouseDown(addTagBtn2)
    fireEvent.click(screen.getByTestId('select-preset-魔人形态'))

    await waitFor(() => {
      expect(screen.getByText('魔人形态')).toBeInTheDocument()
    })

    const badges = screen.getAllByTestId('tag-badge-tag_char')
    const valuedBadge = badges.find((el) => el.textContent?.includes('魔人形态'))!
    fireEvent.click(valuedBadge)

    const formInput = await screen.findByDisplayValue('SDT')
    fireEvent.change(formInput, { target: { value: '普通' } })

    await waitFor(() => {
      expect(screen.queryByText('魔人形态')).not.toBeInTheDocument()
      expect(screen.getByText('普通')).toBeInTheDocument()
    })

    const instancesAfterEdit = tagRepo.getBlockTagInstances('b_ep1')
    expect(instancesAfterEdit.some((i) => i.preset_id === 'preset_valued_ui')).toBe(false)

    unmount2()
  })

  it('inherits folder and document tags into boxes and clears block overrides when confirmed at document level', async () => {
    const folderRepo = new FolderRepository(db)
    const schemaCache = new TagSchemaCache(db)
    tagRepo.setOnSchemaChange(() => schemaCache.reload())

    const folder = folderRepo.createFolder({ id: 'f_dmc', name: 'DMC资料库' })
    docRepo.createDocument({ id: 'doc_spatial', title: '维吉尔档案', folder_id: folder.id })

    const tChar = tagRepo.createTag({ id: 't_char', name: '角色' })
    const pWeapon = tagRepo.createProperty({ id: 'p_weapon', name: '武器', type: 'text' })
    tagRepo.attachPropertyToTag(tChar.id, pWeapon.id)

    tagRepo.setEntityTags('folder', folder.id, [tChar.id])
    tagRepo.setEntityTagValue({
      entity_type: 'folder',
      entity_id: folder.id,
      tag_id: tChar.id,
      instance_id: '',
      property_id: pWeapon.id,
      val_json: JSON.stringify('力之刃'),
    })

    blockRepo.createBlock({
      id: 'b_spatial_1',
      document_id: 'doc_spatial',
      type: 'boxBlock',
      content_json: JSON.stringify({
        type: 'boxBlock',
        attrs: { width: 100, collapsed: false },
        content: [{ type: 'paragraph', content: [{ type: 'text', text: '继承测试段落' }] }],
      }),
      content_text: '继承测试段落',
      sort_order: 'a0',
    })

    // Block has primary #角色 overriding weapon = '贝奥武夫'
    tagRepo.setBlockTagInstances('b_spatial_1', [{ instance_id: '', tag_id: tChar.id }])
    tagRepo.setBlockTagValue({
      block_id: 'b_spatial_1',
      tag_id: tChar.id,
      instance_id: '',
      property_id: pWeapon.id,
      val_json: JSON.stringify('贝奥武夫'),
    })

    render(
      <TiptapEditorView
        documentId="doc_spatial"
        documentTitle="维吉尔档案"
        docRepo={docRepo}
        folderRepo={folderRepo}
        blockRepo={blockRepo}
        tagRepo={tagRepo}
        tagSchemaCache={schemaCache}
      />
    )

    await waitFor(() => {
      expect(screen.getByText('继承测试段落')).toBeInTheDocument()
    })

    // Enable tag & inherited tag display
    openDisplayOptionsMenu()
    fireEvent.click(screen.getByTitle('切换正文中显示标签'))
    fireEvent.click(screen.getByTitle('切换显示从父盒继承的标签'))

    const docBar = await screen.findByTestId('entity-tag-bar-document-doc_spatial')
    await waitFor(() => {
      expect(docBar.querySelector(`[data-testid="inherited-tag-badge-${tChar.id}"]`)?.textContent).toContain('力之刃')
    })

    const boxEl = document.querySelector('[data-block-id="b_spatial_1"]') as HTMLElement
    expect(boxEl.querySelector(`[data-testid="tag-badge-${tChar.id}"]`)?.textContent).toContain('贝奥武夫')

    // Add primary #角色 to document & set weapon = '阎魔刀' -> triggers override confirm dialog
    fireEvent.click(screen.getByTestId('add-entity-tag-btn-document-doc_spatial'))
    fireEvent.click(await screen.findByTestId(`select-tag-${tChar.id}`))

    const docOwnBadge = await waitFor(() => {
      const el = docBar.querySelector(`[data-testid="tag-badge-${tChar.id}"]`) as HTMLElement | null
      expect(el).not.toBeNull()
      return el!
    })
    fireEvent.click(docOwnBadge)

    const input = await screen.findByPlaceholderText('输入属性值...')
    fireEvent.change(input, { target: { value: '阎魔刀' } })

    const confirmOverrideBtn = await screen.findByTestId('confirm-clear-descendant-overrides-btn')
    expect(confirmOverrideBtn.textContent).toContain('覆盖下属 1 项')
    fireEvent.click(confirmOverrideBtn)

    await waitFor(() => {
      expect(boxEl.querySelector(`[data-testid="tag-badge-${tChar.id}"]`)?.textContent).toContain('阎魔刀')
    })
  })

  it('opens and closes BoxActionMenu reliably when clicking .box-drag-handle', async () => {
    docRepo.createDocument({ id: 'doc_box_handle_menu', title: '手柄菜单测试' })

    render(
      <TiptapEditorView
        documentId="doc_box_handle_menu"
        documentTitle="手柄菜单测试"
        docRepo={docRepo}
        blockRepo={blockRepo}
        tagRepo={tagRepo}
      />
    )

    const handle = await waitFor(() => {
      const el = document.querySelector('.box-drag-handle') as HTMLElement | null
      expect(el).not.toBeNull()
      return el!
    })

    // Click to open
    fireEvent.pointerDown(handle, { button: 0 })
    fireEvent.click(handle)

    await waitFor(() => {
      expect(screen.getByText('盒子宽度')).toBeInTheDocument()
      expect(screen.getByText('删除盒子')).toBeInTheDocument()
    })

    // Click again to close
    fireEvent.pointerDown(handle, { button: 0 })
    fireEvent.click(handle)

    await waitFor(() => {
      expect(screen.queryByText('盒子宽度')).not.toBeInTheDocument()
    })
  })

  it('copies a box with tags and property values via BoxActionMenu and pastes a fresh box on Ctrl+V', async () => {
    docRepo.createDocument({ id: 'doc_copy_paste', title: '复制粘贴盒子测试' })
    const tag = tagRepo.createTag({ id: 'tag_cp', name: '任务' })
    const prop = tagRepo.createProperty({ id: 'prop_cp', name: '优先级', type: 'text' })
    tagRepo.attachPropertyToTag(tag.id, prop.id)

    blockRepo.createBlock({
      id: 'b_cp_src',
      document_id: 'doc_copy_paste',
      type: 'boxBlock',
      content_json: JSON.stringify({
        type: 'boxBlock',
        attrs: { width: 50, collapsed: false },
        content: [{ type: 'paragraph', content: [{ type: 'text', text: '待复制盒子正文' }] }],
      }),
      content_text: '待复制盒子正文',
      sort_order: 'a0',
    })
    tagRepo.setBlockTagInstances('b_cp_src', [{ instance_id: '', tag_id: tag.id }])
    tagRepo.setBlockTagValue({
      block_id: 'b_cp_src',
      tag_id: tag.id,
      instance_id: '',
      property_id: prop.id,
      val_json: JSON.stringify('P0'),
    })

    let copiedHtml = ''
    let copiedText = ''
    const originalClipboard = navigator.clipboard
    const originalClipboardItem = (globalThis as any).ClipboardItem
    class MockClipboardItem {
      data: Record<string, Blob>
      constructor(data: Record<string, Blob>) {
        this.data = data
      }
    }
    const readBlobAsText = (blob: Blob): Promise<string> => {
      if (typeof (blob as any).text === 'function') {
        return (blob as any).text()
      }
      return new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result ?? ''))
        reader.onerror = () => reject(reader.error)
        reader.readAsText(blob)
      })
    }

    ;(globalThis as any).ClipboardItem = MockClipboardItem
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        write: async (items: MockClipboardItem[]) => {
          const htmlBlob = items[0]?.data['text/html']
          const textBlob = items[0]?.data['text/plain']
          copiedHtml = htmlBlob ? await readBlobAsText(htmlBlob) : ''
          copiedText = textBlob ? await readBlobAsText(textBlob) : ''
        },
        writeText: async (txt: string) => {
          copiedText = txt
        },
      },
    })

    try {
      render(
        <TiptapEditorView
          documentId="doc_copy_paste"
          documentTitle="复制粘贴盒子测试"
          docRepo={docRepo}
          blockRepo={blockRepo}
          tagRepo={tagRepo}
        />
      )

      await waitFor(() => {
        expect(screen.getByText('待复制盒子正文')).toBeInTheDocument()
      })

      const handle = document.querySelector('.box-drag-handle') as HTMLElement
      fireEvent.pointerDown(handle, { button: 0 })
      fireEvent.click(handle)

      const copyBtn = await screen.findByText('复制盒子')
      fireEvent.click(copyBtn)

      await waitFor(() => {
        expect(copiedHtml).toContain('data-tagged-note-clipboard=')
        expect(copiedText).toContain('待复制盒子正文')
      })

      // Toggle showTags so we can observe the pasted box also renders the tag & property value
      openDisplayOptionsMenu()
      fireEvent.click(screen.getByTitle('切换正文中显示标签'))

      const editorSurface = document.querySelector('.tiptap') as HTMLElement
      const pasteEvent = new Event('paste', { bubbles: true, cancelable: true }) as any
      pasteEvent.clipboardData = {
        files: [],
        getData: (type: string) => (type === 'text/html' ? copiedHtml : copiedText),
      }
      editorSurface.dispatchEvent(pasteEvent)

      await waitFor(() => {
        const boxes = document.querySelectorAll('[data-type="box-block"]')
        expect(boxes.length).toBe(2)
        const ids = Array.from(boxes).map((el) => el.getAttribute('data-block-id'))
        expect(ids[0]).toBe('b_cp_src')
        expect(ids[1]).toBeTruthy()
        expect(ids[1]).not.toBe('b_cp_src')
        expect(screen.getAllByText('P0')).toHaveLength(2)
      })
    } finally {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: originalClipboard,
      })
      ;(globalThis as any).ClipboardItem = originalClipboardItem
    }
  })

  it('does not commit intermediate pinyin during Chinese IME composition in the document title input', async () => {
    const onTitleChange = vi.fn()
    render(
      <TiptapEditorView
        documentId="doc_1"
        documentTitle="初始标题"
        onTitleChange={onTitleChange}
        blockRepo={blockRepo}
        tagRepo={tagRepo}
      />
    )

    const titleInput = screen.getByTestId('editor-document-title-input') as HTMLInputElement
    expect(titleInput.value).toBe('初始标题')

    fireEvent.compositionStart(titleInput)
    fireEvent.change(titleInput, { target: { value: '初始标题nihao' } })
    expect(titleInput.value).toBe('初始标题nihao')
    expect(onTitleChange).not.toHaveBeenCalled()

    fireEvent.change(titleInput, { target: { value: '初始标题你好' } })
    fireEvent.compositionEnd(titleInput, { currentTarget: { value: '初始标题你好' } })

    expect(titleInput.value).toBe('初始标题你好')
    expect(onTitleChange).toHaveBeenCalledTimes(1)
    expect(onTitleChange).toHaveBeenCalledWith('初始标题你好')
  })

  it('batch-tags multiple selected boxes via BoxActionMenu drag handle dropdown', async () => {
    docRepo.createDocument({ id: 'doc_batch_tag', title: '批量打标测试' })
    const tag = tagRepo.createTag({ id: 'tag_batch', name: '重点' })
    blockRepo.createBlock({
      id: 'b_bt_1',
      document_id: 'doc_batch_tag',
      type: 'boxBlock',
      content_json: JSON.stringify({
        type: 'boxBlock',
        attrs: { width: 100, collapsed: false },
        content: [{ type: 'paragraph', content: [{ type: 'text', text: '盒子一' }] }],
      }),
      content_text: '盒子一',
      sort_order: 'a0',
    })
    blockRepo.createBlock({
      id: 'b_bt_2',
      document_id: 'doc_batch_tag',
      type: 'boxBlock',
      content_json: JSON.stringify({
        type: 'boxBlock',
        attrs: { width: 100, collapsed: false },
        content: [{ type: 'paragraph', content: [{ type: 'text', text: '盒子二' }] }],
      }),
      content_text: '盒子二',
      sort_order: 'a1',
    })

    render(
      <TiptapEditorView
        documentId="doc_batch_tag"
        documentTitle="批量打标测试"
        docRepo={docRepo}
        blockRepo={blockRepo}
        tagRepo={tagRepo}
      />
    )

    await waitFor(() => {
      expect(screen.getByText('盒子一')).toBeInTheDocument()
      expect(screen.getByText('盒子二')).toBeInTheDocument()
    })

    // Show tags so we can see badges appear
    openDisplayOptionsMenu()
    fireEvent.click(screen.getByTitle('切换正文中显示标签'))

    const handles = document.querySelectorAll('.box-drag-handle')
    expect(handles.length).toBe(2)

    // Ctrl+Click both drag handles to multi-select
    fireEvent.click(handles[0], { ctrlKey: true })
    fireEvent.click(handles[1], { ctrlKey: true })

    await waitFor(() => {
      expect(screen.getByTestId('toolbar-multi-select-pill')).toHaveTextContent('已选 2 项')
    })

    // Click drag handle without modifiers -> opens batch menu inside drag handle dropdown
    fireEvent.pointerDown(handles[0], { button: 0 })
    fireEvent.click(handles[0])

    const batchTagBtn = await screen.findByTestId('box-menu-batch-tag')
    fireEvent.click(batchTagBtn)

    const tagOption = await screen.findByTestId(`select-tag-${tag.id}`)
    fireEvent.click(tagOption)

    await waitFor(() => {
      expect(screen.getAllByTestId(`tag-badge-${tag.id}`)).toHaveLength(2)
    })
  })

  it('overrides Ctrl+S for manual snapshot save and handles Ctrl+Z when focus is outside editor', async () => {
    docRepo.createDocument({ id: 'doc_shortcuts', title: '快捷键测试' })
    blockRepo.createBlock({
      id: 'b_sc_1',
      document_id: 'doc_shortcuts',
      type: 'boxBlock',
      content_json: JSON.stringify({
        type: 'boxBlock',
        attrs: { width: 100, collapsed: false },
        content: [{ type: 'paragraph', content: [{ type: 'text', text: '原始文本' }] }],
      }),
      content_text: '原始文本',
      sort_order: 'a0',
    })

    const mockCaptureSnapshot = vi.fn().mockResolvedValue(null)
    const mockSnapshotRepo = {
      captureSnapshot: mockCaptureSnapshot,
      captureAutoSnapshotIfDue: vi.fn().mockResolvedValue(null),
      listSnapshots: vi.fn().mockResolvedValue([]),
      getSnapshot: vi.fn().mockResolvedValue(null),
      deleteSnapshot: vi.fn().mockResolvedValue(undefined),
      buildLiveSnapshotPayload: vi.fn().mockResolvedValue(null),
      restoreDocumentFromSnapshot: vi.fn().mockResolvedValue(undefined),
      insertSingleBlockFromSnapshot: vi.fn().mockResolvedValue(undefined),
    } as any

    render(
      <TiptapEditorView
        documentId="doc_shortcuts"
        documentTitle="快捷键测试"
        docRepo={docRepo}
        blockRepo={blockRepo}
        tagRepo={tagRepo}
        snapshotRepo={mockSnapshotRepo}
        isActivePane={true}
      />
    )

    await waitFor(() => {
      expect(screen.getByText('原始文本')).toBeInTheDocument()
    })

    // Ctrl+S prevents browser default and triggers manual snapshot capture
    const saveEvent = new KeyboardEvent('keydown', {
      key: 's',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(saveEvent)
    expect(saveEvent.defaultPrevented).toBe(true)
    await waitFor(() => {
      expect(mockCaptureSnapshot).toHaveBeenCalledWith(
        'doc_shortcuts',
        expect.objectContaining({ trigger: 'manual' })
      )
    })

    // Trigger a box collapse change via button (leaves focus outside contenteditable)
    const collapseBtn = document.querySelector('.box-collapse-btn') as HTMLElement
    fireEvent.click(collapseBtn)
    await waitFor(() => {
      expect(document.querySelector('[data-type="box-block"]')?.getAttribute('data-collapsed')).toBe('true')
    })

    // Ctrl+Z dispatched on document.body (outside .tiptap) undoes the collapse
    const undoEvent = new KeyboardEvent('keydown', {
      key: 'z',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    })
    document.body.dispatchEvent(undoEvent)
    expect(undoEvent.defaultPrevented).toBe(true)
    await waitFor(() => {
      expect(document.querySelector('[data-type="box-block"]')?.getAttribute('data-collapsed')).toBe('false')
    })
  })

  it('keeps multi-select state on box handle mousedown and populates multiItems payload on dragstart', async () => {
    clearActiveCrossEditorDrag()
    docRepo.createDocument({ id: 'doc_multi_drag', title: '多选拖拽测试' })
    for (const [id, text, order] of [
      ['b_md_1', '拖拽盒1', 'a0'],
      ['b_md_2', '拖拽盒2', 'a1'],
      ['b_md_3', '拖拽盒3', 'a2'],
    ] as const) {
      blockRepo.createBlock({
        id,
        document_id: 'doc_multi_drag',
        type: 'boxBlock',
        content_json: JSON.stringify({
          type: 'boxBlock',
          attrs: { width: 100, collapsed: false },
          content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
        }),
        content_text: text,
        sort_order: order,
      })
    }

    render(
      <TiptapEditorView
        documentId="doc_multi_drag"
        documentTitle="多选拖拽测试"
        docRepo={docRepo}
        blockRepo={blockRepo}
        tagRepo={tagRepo}
      />
    )

    await waitFor(() => {
      expect(screen.getByText('拖拽盒1')).toBeInTheDocument()
      expect(screen.getByText('拖拽盒2')).toBeInTheDocument()
      expect(screen.getByText('拖拽盒3')).toBeInTheDocument()
    })

    const handles = document.querySelectorAll('.box-drag-handle')
    expect(handles.length).toBe(3)

    // Ctrl+Click first two boxes
    fireEvent.click(handles[0], { ctrlKey: true })
    fireEvent.click(handles[1], { ctrlKey: true })

    await waitFor(() => {
      expect(screen.getByTestId('toolbar-multi-select-pill')).toHaveTextContent('已选 2 项')
    })

    // Fire mousedown (bubbles unless stopped) + dragstart on Box 1 handle
    const mousedownEvent = new MouseEvent('mousedown', {
      button: 0,
      bubbles: true,
      cancelable: true,
    })
    handles[0].dispatchEvent(mousedownEvent)

    // Multi-select pill MUST remain intact after mousedown
    expect(screen.getByTestId('toolbar-multi-select-pill')).toHaveTextContent('已选 2 项')

    const store: Record<string, string> = {}
    const mockDt = {
      effectAllowed: 'all',
      setData: (k: string, v: string) => {
        store[k] = v
      },
      getData: (k: string) => store[k] ?? '',
      setDragImage: () => {},
    }
    fireEvent.dragStart(handles[0], { dataTransfer: mockDt })

    const active = getActiveCrossEditorDrag()
    expect(active).not.toBeNull()
    expect(active?.multiItems).toHaveLength(2)
    expect(active?.multiItems?.map((i) => i.sourceBlockId)).toEqual(['b_md_1', 'b_md_2'])
    clearActiveCrossEditorDrag()
  })

  it('shows Move / Sync / Copy menu when dropping a box from another document and syncs without removing source', async () => {
    docRepo.createDocument({ id: 'doc_drop_dst', title: '目标文档' })
    blockRepo.createBlock({
      id: 'b_dst_only',
      document_id: 'doc_drop_dst',
      type: 'boxBlock',
      content_json: JSON.stringify({
        type: 'boxBlock',
        attrs: { width: 100, collapsed: false },
        content: [{ type: 'paragraph', content: [{ type: 'text', text: '目标原有内容' }] }],
      }),
      content_text: '目标原有内容',
      sort_order: 'a0',
    })

    const srcEditor = new Editor({
      extensions: [
        BoxDocument,
        BoxBlock,
        StarterKit.configure({ document: false }),
        BlockMetadata.configure({ types: ['boxBlock'] }),
      ],
      content: '<div data-type="box-block" data-block-id="b_other_src"><p>来自源文档的盒子</p></div>',
    })
    registerEditor('ed_other_src', {
      editor: srcEditor,
      documentId: 'doc_other_src',
      getBlockValuesMap: () => ({}),
    })

    const origElementFromPoint = document.elementFromPoint
    document.elementFromPoint = () => null
    try {
      render(
        <TiptapEditorView
          documentId="doc_drop_dst"
          documentTitle="目标文档"
          docRepo={docRepo}
          blockRepo={blockRepo}
          tagRepo={tagRepo}
        />
      )

      await waitFor(() => {
        expect(screen.getByText('目标原有内容')).toBeInTheDocument()
      })

      const tiptapEl = document.querySelector('.tiptap') as HTMLElement
      expect(tiptapEl).not.toBeNull()

      const payload = {
        version: 1,
        sourceEditorId: 'ed_other_src',
        sourceDocumentId: 'doc_other_src',
        kind: 'boxBlock' as const,
        sourcePos: 0,
        sourceBlockId: 'b_other_src',
        nodeJSON: srcEditor.state.doc.child(0).toJSON(),
      }
      const makeDropEvent = () => {
        const dropEvent = new Event('drop', { bubbles: true, cancelable: true }) as Event & {
          clientX: number
          clientY: number
          ctrlKey: boolean
          altKey: boolean
          dataTransfer: DataTransfer
        }
        dropEvent.clientX = 100
        dropEvent.clientY = 100
        dropEvent.ctrlKey = false
        dropEvent.altKey = false
        dropEvent.dataTransfer = {
          getData: (type: string) =>
            type === CROSS_EDITOR_DRAG_MIME ? JSON.stringify(payload) : '',
        } as DataTransfer
        return dropEvent
      }

      tiptapEl.dispatchEvent(makeDropEvent())

      const menu = await screen.findByTestId('cross-doc-box-drop-menu')
      expect(menu).toBeInTheDocument()
      expect(screen.getByTestId('drop-action-move')).toBeInTheDocument()
      expect(screen.getByTestId('drop-action-sync')).toBeInTheDocument()
      expect(screen.getByTestId('drop-action-copy')).toBeInTheDocument()

      // Escape cancels without modifying source or target
      fireEvent.keyDown(window, { key: 'Escape' })
      await waitFor(() => {
        expect(screen.queryByTestId('cross-doc-box-drop-menu')).not.toBeInTheDocument()
      })
      expect(screen.queryByText('来自源文档的盒子')).not.toBeInTheDocument()

      // Drop again and choose Sync
      tiptapEl.dispatchEvent(makeDropEvent())
      const syncBtn = await screen.findByTestId('drop-action-sync')
      fireEvent.click(syncBtn)

      await waitFor(() => {
        expect(screen.getByText('来自源文档的盒子')).toBeInTheDocument()
      })
      // Source box still exists and now has a syncGroupId
      expect(srcEditor.state.doc.childCount).toBe(1)
      expect(srcEditor.state.doc.child(0).attrs.syncGroupId).toBeTruthy()
    } finally {
      document.elementFromPoint = origElementFromPoint
      unregisterEditor('ed_other_src')
      srcEditor.destroy()
      clearActiveCrossEditorDrag()
    }
  })

  it('activates lasso marquee on right-click drag and suppresses contextmenu', async () => {
    const origElementFromPoint = document.elementFromPoint
    document.elementFromPoint = () => null
    const createPointer = (
      type: 'pointerdown' | 'pointermove' | 'pointerup',
      props: { button?: number; clientX: number; clientY: number }
    ) =>
      new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        button: props.button ?? 0,
        clientX: props.clientX,
        clientY: props.clientY,
      })
    try {
      const { container } = render(
        <TiptapEditorView
          documentId="doc_1"
          documentTitle="TipTap 核心测试文档"
          blockRepo={blockRepo}
          tagRepo={tagRepo}
        />
      )

      await waitFor(() => {
        expect(screen.getByText(/段落 A 内容/)).toBeInTheDocument()
      })

      const surface = container.querySelector('[data-date-sorted]') as HTMLElement
      expect(surface).not.toBeNull()

      fireEvent(surface, createPointer('pointerdown', { button: 2, clientX: 10, clientY: 10 }))
      fireEvent(window, createPointer('pointermove', { clientX: 80, clientY: 80 }))

      expect(container.querySelector('.lasso-marquee-rect')).not.toBeNull()

      fireEvent(window, createPointer('pointerup', { button: 2, clientX: 80, clientY: 80 }))
      expect(container.querySelector('.lasso-marquee-rect')).toBeNull()

      const ctxEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
      surface.dispatchEvent(ctxEvent)
      expect(ctxEvent.defaultPrevented).toBe(true)
    } finally {
      document.elementFromPoint = origElementFromPoint
    }
  })

  it('does not activate lasso or suppress contextmenu on plain right-click (< 5px drag)', async () => {
    const origElementFromPoint = document.elementFromPoint
    document.elementFromPoint = () => null
    const createPointer = (
      type: 'pointerdown' | 'pointermove' | 'pointerup',
      props: { button?: number; clientX: number; clientY: number }
    ) =>
      new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        button: props.button ?? 0,
        clientX: props.clientX,
        clientY: props.clientY,
      })
    try {
      const { container } = render(
        <TiptapEditorView
          documentId="doc_1"
          documentTitle="TipTap 核心测试文档"
          blockRepo={blockRepo}
          tagRepo={tagRepo}
        />
      )

      await waitFor(() => {
        expect(screen.getByText(/段落 A 内容/)).toBeInTheDocument()
      })

      const surface = container.querySelector('[data-date-sorted]') as HTMLElement
      expect(surface).not.toBeNull()

      fireEvent(surface, createPointer('pointerdown', { button: 2, clientX: 10, clientY: 10 }))
      fireEvent(window, createPointer('pointermove', { clientX: 12, clientY: 12 }))

      expect(container.querySelector('.lasso-marquee-rect')).toBeNull()

      fireEvent(window, createPointer('pointerup', { button: 2, clientX: 12, clientY: 12 }))

      const ctxEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
      surface.dispatchEvent(ctxEvent)
      expect(ctxEvent.defaultPrevented).toBe(false)
    } finally {
      document.elementFromPoint = origElementFromPoint
    }
  })

  it('does not start lasso on left-click drag', async () => {
    const origElementFromPoint = document.elementFromPoint
    document.elementFromPoint = () => null
    const createPointer = (
      type: 'pointerdown' | 'pointermove' | 'pointerup',
      props: { button?: number; clientX: number; clientY: number }
    ) =>
      new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        button: props.button ?? 0,
        clientX: props.clientX,
        clientY: props.clientY,
      })
    try {
      const { container } = render(
        <TiptapEditorView
          documentId="doc_1"
          documentTitle="TipTap 核心测试文档"
          blockRepo={blockRepo}
          tagRepo={tagRepo}
        />
      )

      await waitFor(() => {
        expect(screen.getByText(/段落 A 内容/)).toBeInTheDocument()
      })

      const surface = container.querySelector('[data-date-sorted]') as HTMLElement
      expect(surface).not.toBeNull()

      fireEvent(surface, createPointer('pointerdown', { button: 0, clientX: 10, clientY: 10 }))
      fireEvent(window, createPointer('pointermove', { clientX: 80, clientY: 80 }))

      expect(container.querySelector('.lasso-marquee-rect')).toBeNull()

      fireEvent(window, createPointer('pointerup', { button: 0, clientX: 80, clientY: 80 }))
    } finally {
      document.elementFromPoint = origElementFromPoint
    }
  })

  it('auto-scrolls scrollable ancestor on right-click lasso drag near bottom and top edges, syncs on scroll, and stops on pointerup', async () => {
    const origElementFromPoint = document.elementFromPoint
    const origRaf = window.requestAnimationFrame
    const origCancelRaf = window.cancelAnimationFrame
    document.elementFromPoint = () => null

    const rafCallbacks = new Map<number, FrameRequestCallback>()
    let nextRafId = 1
    window.requestAnimationFrame = (cb: FrameRequestCallback) => {
      const id = nextRafId++
      rafCallbacks.set(id, cb)
      return id
    }
    window.cancelAnimationFrame = (id: number) => {
      rafCallbacks.delete(id)
    }
    const flushRaf = (times = 1) => {
      act(() => {
        for (let i = 0; i < times; i++) {
          const pending = Array.from(rafCallbacks.values())
          rafCallbacks.clear()
          for (const cb of pending) cb(performance.now())
        }
      })
    }

    const createPointer = (
      type: 'pointerdown' | 'pointermove' | 'pointerup',
      props: { button?: number; clientX: number; clientY: number }
    ) =>
      new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        button: props.button ?? 0,
        clientX: props.clientX,
        clientY: props.clientY,
      })

    try {
      const { container } = render(
        <div data-testid="scroll-container" style={{ overflowY: 'auto' }}>
          <TiptapEditorView
            documentId="doc_1"
            documentTitle="TipTap 核心测试文档"
            blockRepo={blockRepo}
            tagRepo={tagRepo}
          />
        </div>
      )

      await waitFor(() => {
        expect(screen.getByText(/段落 A 内容/)).toBeInTheDocument()
      })

      const scroller = container.querySelector('[data-testid="scroll-container"]') as HTMLElement
      const surface = container.querySelector('[data-date-sorted]') as HTMLElement
      expect(scroller).not.toBeNull()
      expect(surface).not.toBeNull()

      let scrollTopVal = 0
      Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 1200 })
      Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 400 })
      Object.defineProperty(scroller, 'scrollTop', {
        configurable: true,
        get: () => scrollTopVal,
        set: (v: number) => {
          scrollTopVal = v
        },
      })
      scroller.getBoundingClientRect = () =>
        ({
          left: 0,
          top: 0,
          right: 800,
          bottom: 400,
          width: 800,
          height: 400,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        }) as DOMRect
      surface.getBoundingClientRect = () =>
        ({
          left: 0,
          top: -scrollTopVal,
          right: 800,
          bottom: 1200 - scrollTopVal,
          width: 800,
          height: 1200,
          x: 0,
          y: -scrollTopVal,
          toJSON: () => ({}),
        }) as DOMRect

      // 1. Plain right-click (< 5px drag) near bottom edge does NOT auto-scroll
      fireEvent(surface, createPointer('pointerdown', { button: 2, clientX: 50, clientY: 385 }))
      fireEvent(window, createPointer('pointermove', { clientX: 51, clientY: 386 }))
      expect(rafCallbacks.size).toBe(0)
      flushRaf(2)
      expect(scrollTopVal).toBe(0)
      fireEvent(window, createPointer('pointerup', { button: 2, clientX: 51, clientY: 386 }))

      // 2. Active right-click lasso drag to bottom edge auto-scrolls downward and grows marquee height
      fireEvent(surface, createPointer('pointerdown', { button: 2, clientX: 50, clientY: 100 }))
      fireEvent(window, createPointer('pointermove', { clientX: 120, clientY: 390 }))

      const marqueeBefore = container.querySelector('.lasso-marquee-rect') as HTMLElement
      expect(marqueeBefore).not.toBeNull()
      expect(parseFloat(marqueeBefore.style.top)).toBe(100)
      expect(parseFloat(marqueeBefore.style.height)).toBe(290)
      expect(rafCallbacks.size).toBeGreaterThan(0)

      flushRaf(2)
      expect(scrollTopVal).toBeGreaterThan(0)
      const scrolledDownTop = scrollTopVal
      const marqueeAfterDown = container.querySelector('.lasso-marquee-rect') as HTMLElement
      expect(parseFloat(marqueeAfterDown.style.top)).toBe(100)
      expect(parseFloat(marqueeAfterDown.style.height)).toBe(290 + scrolledDownTop)

      // 3. Manual scroll during active lasso updates marquee immediately
      scrollTopVal += 50
      fireEvent.scroll(scroller)
      const marqueeAfterManualScroll = container.querySelector('.lasso-marquee-rect') as HTMLElement
      expect(parseFloat(marqueeAfterManualScroll.style.top)).toBe(100)
      expect(parseFloat(marqueeAfterManualScroll.style.height)).toBe(290 + scrolledDownTop + 50)

      // 4. Dragging to top edge when scrollTop > 0 auto-scrolls upward
      const beforeUpScroll = scrollTopVal
      fireEvent(window, createPointer('pointermove', { clientX: 120, clientY: 10 }))
      flushRaf(2)
      expect(scrollTopVal).toBeLessThan(beforeUpScroll)

      // 5. Releasing right-click cancels auto-scroll RAF and hides marquee
      const afterUpScroll = scrollTopVal
      fireEvent(window, createPointer('pointerup', { button: 2, clientX: 120, clientY: 10 }))
      expect(container.querySelector('.lasso-marquee-rect')).toBeNull()
      expect(rafCallbacks.size).toBe(0)
      flushRaf(2)
      expect(scrollTopVal).toBe(afterUpScroll)
    } finally {
      document.elementFromPoint = origElementFromPoint
      window.requestAnimationFrame = origRaf
      window.cancelAnimationFrame = origCancelRaf
    }
  })

  it('hides sync dot and cyan border highlight when the other synced box is deleted', async () => {
    docRepo.createDocument({ id: 'doc_sync_1', title: '同步源文档' })
    docRepo.createDocument({ id: 'doc_sync_2', title: '同步目标文档' })
    blockRepo.createBlock({
      id: 'b_sync_1',
      document_id: 'doc_sync_1',
      sync_group_id: 'sg_live_1',
      type: 'boxBlock',
      content_json: JSON.stringify({
        type: 'boxBlock',
        attrs: { width: 100, collapsed: false },
        content: [{ type: 'paragraph', content: [{ type: 'text', text: '同步内容块' }] }],
      }),
      content_text: '同步内容块',
      sort_order: 'a0',
    })
    blockRepo.createBlock({
      id: 'b_sync_2',
      document_id: 'doc_sync_2',
      sync_group_id: 'sg_live_1',
      type: 'boxBlock',
      content_json: JSON.stringify({
        type: 'boxBlock',
        attrs: { width: 100, collapsed: false },
        content: [{ type: 'paragraph', content: [{ type: 'text', text: '同步内容块' }] }],
      }),
      content_text: '同步内容块',
      sort_order: 'a0',
    })

    const { container } = render(
      <TiptapEditorView
        documentId="doc_sync_1"
        documentTitle="同步源文档"
        blockRepo={blockRepo}
        tagRepo={tagRepo}
      />
    )

    const dot = await waitFor(() => {
      const el = container.querySelector('[data-testid="sync-box-badge-b_sync_1"]')
      expect(el).not.toBeNull()
      return el!
    })
    const card = dot.closest('.box-card') as HTMLElement
    expect(card).not.toBeNull()
    expect(card.className).toContain('border-cyan-500/45')

    blockRepo.trashBlock('b_sync_2')
    broadcastSyncRefsInvalidated()

    await waitFor(() => {
      expect(container.querySelector('[data-testid="sync-box-badge-b_sync_1"]')).toBeNull()
    })
    expect(card.className).not.toContain('border-cyan-500/45')
  })

  it('places box collapse button inside .box-left-controls above .box-drag-handle', async () => {
    const { container } = render(
      <TiptapEditorView
        documentId="doc_1"
        documentTitle="TipTap 核心测试文档"
        blockRepo={blockRepo}
        tagRepo={tagRepo}
      />
    )

    await waitFor(() => {
      expect(screen.getByText(/段落 A 内容/)).toBeInTheDocument()
    })

    const leftControls = container.querySelector('.box-left-controls') as HTMLElement
    const collapseBtn = container.querySelector('.box-collapse-btn') as HTMLElement
    const dragHandle = container.querySelector('.box-drag-handle') as HTMLElement
    const card = container.querySelector('.box-card') as HTMLElement

    expect(leftControls).not.toBeNull()
    expect(collapseBtn).not.toBeNull()
    expect(dragHandle).not.toBeNull()
    expect(leftControls.contains(collapseBtn)).toBe(true)
    expect(card.contains(collapseBtn)).toBe(false)
    expect(
      Boolean(collapseBtn.compareDocumentPosition(dragHandle) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true)
  })

  it('orders BoxActionMenu with convert & insert submenus at top', async () => {
    render(
      <TiptapEditorView
        documentId="doc_1"
        documentTitle="TipTap 核心测试文档"
        blockRepo={blockRepo}
        tagRepo={tagRepo}
      />
    )

    const handle = await waitFor(() => {
      const el = document.querySelector('.box-drag-handle') as HTMLElement | null
      expect(el).not.toBeNull()
      return el!
    })

    fireEvent.pointerDown(handle, { button: 0 })
    fireEvent.click(handle)

    const convertItem = await screen.findByText('首块转换为')
    const insertItem = await screen.findByText('新建块')
    const tagItem = await screen.findByText('添加标签 (Tag)')

    expect(
      Boolean(convertItem.compareDocumentPosition(insertItem) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true)
    expect(
      Boolean(insertItem.compareDocumentPosition(tagItem) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true)
  })

  it('opens box menu with Ctrl+Shift+/ and block menu with Ctrl+/', async () => {
    render(
      <TiptapEditorView
        documentId="doc_1"
        documentTitle="TipTap 核心测试文档"
        blockRepo={blockRepo}
        tagRepo={tagRepo}
      />
    )

    const tiptapEl = await waitFor(() => {
      expect(screen.getByText(/段落 A 内容/)).toBeInTheDocument()
      return document.querySelector('.tiptap') as HTMLElement
    })

    fireEvent.keyDown(tiptapEl, { key: '/', code: 'Slash', ctrlKey: true, shiftKey: true })
    await waitFor(() => {
      expect(screen.getByText('盒子宽度')).toBeInTheDocument()
      expect(screen.getByText('首块转换为')).toBeInTheDocument()
    })

    fireEvent.keyDown(document.body, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByText('盒子宽度')).not.toBeInTheDocument()
    })

    fireEvent.keyDown(tiptapEl, { key: '/', code: 'Slash', ctrlKey: true })
    await waitFor(() => {
      expect(screen.getByText('转换为')).toBeInTheDocument()
      expect(screen.getByText('新建块')).toBeInTheDocument()
    })
  })

  it('omits document title from toolbar and hides box borders by default with per-document toggle persistence', async () => {
    docRepo.createDocument({ id: 'doc_border_2', title: '边框测试文档二' })
    blockRepo.createBlock({
      id: 'b_border_2',
      document_id: 'doc_border_2',
      type: 'paragraph',
      content_json: JSON.stringify({ type: 'doc', content: [{ type: 'text', text: '文档二正文' }] }),
      content_text: '文档二正文',
      sort_order: 'a0',
    })

    const onTitleChange = vi.fn()
    const { container, unmount } = render(
      <TiptapEditorView
        documentId="doc_1"
        documentTitle="TipTap 核心测试文档"
        onTitleChange={onTitleChange}
        blockRepo={blockRepo}
        tagRepo={tagRepo}
      />
    )

    await waitFor(() => {
      expect(screen.getByText(/段落 A 内容/)).toBeInTheDocument()
    })

    // Title appears only in body input, not as a toolbar text node
    const titleInput = screen.getByTestId('editor-document-title-input') as HTMLInputElement
    expect(titleInput.value).toBe('TipTap 核心测试文档')
    expect(screen.queryByText('TipTap 核心测试文档')).not.toBeInTheDocument()

    // Box borders hidden by default without dropping border class
    const editorContent = container.querySelector('.box-mvp-editor') as HTMLElement
    const firstCard = container.querySelector('.box-card') as HTMLElement
    expect(editorContent.getAttribute('data-show-box-borders')).toBe('false')
    expect(firstCard.className).toContain('border-transparent')
    expect(firstCard.className).not.toContain('border-border/70')

    // Toggle box borders on for doc_1
    openDisplayOptionsMenu()
    const borderBtn = screen.getByTitle('切换正文中显示盒子边框')
    fireEvent.click(borderBtn)

    await waitFor(() => {
      expect(editorContent.getAttribute('data-show-box-borders')).toBe('true')
      expect(firstCard.className).toContain('border-border/70')
      expect(firstCard.className).not.toContain('border-transparent')
    })

    unmount()

    // Another document stays hidden by default
    const { container: container2, unmount: unmount2 } = render(
      <TiptapEditorView
        documentId="doc_border_2"
        documentTitle="边框测试文档二"
        blockRepo={blockRepo}
        tagRepo={tagRepo}
      />
    )

    await waitFor(() => {
      expect(screen.getByText(/文档二正文/)).toBeInTheDocument()
    })
    const editorContent2 = container2.querySelector('.box-mvp-editor') as HTMLElement
    const card2 = container2.querySelector('.box-card') as HTMLElement
    expect(editorContent2.getAttribute('data-show-box-borders')).toBe('false')
    expect(card2.className).toContain('border-transparent')
    unmount2()

    // Remount doc_1: border toggle remains persisted as true
    const { container: container3 } = render(
      <TiptapEditorView
        documentId="doc_1"
        documentTitle="TipTap 核心测试文档"
        blockRepo={blockRepo}
        tagRepo={tagRepo}
      />
    )

    await waitFor(() => {
      expect(screen.getByText(/段落 A 内容/)).toBeInTheDocument()
    })
    const editorContent3 = container3.querySelector('.box-mvp-editor') as HTMLElement
    const card3 = container3.querySelector('.box-card') as HTMLElement
    expect(editorContent3.getAttribute('data-show-box-borders')).toBe('true')
    expect(card3.className).toContain('border-border/70')
    openDisplayOptionsMenu()
    expect(screen.getByTitle('切换正文中显示盒子边框').className).toContain('bg-violet-500/20')
  })

  it('collapses all 6 display toggles into a multi-select popover that stays open across clicks', async () => {
    render(
      <TiptapEditorView
        documentId="doc_1"
        documentTitle="TipTap 核心测试文档"
        blockRepo={blockRepo}
        tagRepo={tagRepo}
      />
    )

    await waitFor(() => {
      expect(screen.getByText(/段落 A 内容/)).toBeInTheDocument()
    })

    // Collapsed by default: all 6 toggles are hidden inside the single 显示 button
    const triggerBtn = screen.getByTestId('toggle-display-options-btn')
    expect(triggerBtn).toBeInTheDocument()
    expect(triggerBtn.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByTestId('display-options-popover')).not.toBeInTheDocument()
    expect(screen.queryByTitle('切换正文中显示盒子边框')).not.toBeInTheDocument()
    expect(screen.queryByTitle('切换正文中显示标签')).not.toBeInTheDocument()
    expect(screen.queryByTitle('切换显示从父盒继承的标签')).not.toBeInTheDocument()
    expect(screen.queryByTitle('切换正文中显示时间戳')).not.toBeInTheDocument()
    expect(screen.queryByTitle('切换正文中显示块 UID')).not.toBeInTheDocument()
    expect(screen.queryByTitle('切换正文中显示日期折叠线')).not.toBeInTheDocument()

    // Open popover
    fireEvent.click(triggerBtn)
    const popover = await screen.findByTestId('display-options-popover')
    expect(popover).toBeInTheDocument()
    expect(triggerBtn.getAttribute('aria-expanded')).toBe('true')

    const borderItem = screen.getByTitle('切换正文中显示盒子边框')
    const tagItem = screen.getByTitle('切换正文中显示标签')
    const dividerItem = screen.getByTitle('切换正文中显示日期折叠线')

    // Multi-select sequentially without auto-closing
    fireEvent.click(borderItem)
    expect(screen.getByTestId('display-options-popover')).toBeInTheDocument()
    expect(borderItem.getAttribute('aria-checked')).toBe('true')

    fireEvent.click(tagItem)
    expect(screen.getByTestId('display-options-popover')).toBeInTheDocument()
    expect(tagItem.getAttribute('aria-checked')).toBe('true')

    fireEvent.click(dividerItem)
    expect(screen.getByTestId('display-options-popover')).toBeInTheDocument()
    expect(dividerItem.getAttribute('aria-checked')).toBe('true')
    expect(screen.getByTestId('display-options-active-count').textContent).toBe('3')

    // Unchecking an item also keeps popover open
    fireEvent.click(tagItem)
    expect(screen.getByTestId('display-options-popover')).toBeInTheDocument()
    expect(tagItem.getAttribute('aria-checked')).toBe('false')
    expect(screen.getByTestId('display-options-active-count').textContent).toBe('2')

    // Escape closes popover
    fireEvent.keyDown(popover, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByTestId('display-options-popover')).not.toBeInTheDocument()
    })

    // Re-open and close by clicking trigger again
    fireEvent.click(triggerBtn)
    await screen.findByTestId('display-options-popover')
    fireEvent.click(triggerBtn)
    await waitFor(() => {
      expect(screen.queryByTestId('display-options-popover')).not.toBeInTheDocument()
    })
  })

  it('saves and restores scrollTop and visible ProseMirror cursor focus when opened from a non-input control', async () => {
    const scroller = document.createElement('main')
    scroller.setAttribute('data-pane-scroll', 'true')
    document.body.appendChild(scroller)

    let scrollTopVal = 0
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 2000 })
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 500 })
    Object.defineProperty(scroller, 'scrollTop', {
      configurable: true,
      get: () => scrollTopVal,
      set: (v: number) => {
        scrollTopVal = v
      },
    })

    // Seed a saved selection inside b1 ("段落 A 内容") with block-relative offsets
    saveDocumentPosition('doc_1', {
      scrollTop: 420,
      anchorBlockId: null,
      anchorOffsetTop: 0,
      selection: {
        anchor: 4,
        head: 7,
        blockId: 'b1',
        anchorOffsetInBlock: 4,
        headOffsetInBlock: 7,
      },
      updatedAt: Date.now(),
    })

    try {
      const sidebarBtn = document.createElement('button')
      document.body.appendChild(sidebarBtn)
      sidebarBtn.focus()

      const { unmount, container } = render(
        <TiptapEditorView
          documentId="doc_1"
          documentTitle="TipTap 核心测试文档"
          blockRepo={blockRepo}
          tagRepo={tagRepo}
          isActivePane
        />,
        { container: scroller }
      )

      await waitFor(() => {
        expect(screen.getByText(/段落 A 内容/)).toBeInTheDocument()
      })

      const pmDom = container.querySelector('.ProseMirror') as HTMLElement
      await waitFor(() => {
        expect(scrollTopVal).toBe(420)
        expect(document.activeElement).toBe(pmDom)
      })

      // End settling window via user interaction, scroll to a new position, and unmount
      act(() => {
        window.dispatchEvent(new Event('wheel', { bubbles: true }))
      })
      scrollTopVal = 610
      act(() => {
        scroller.dispatchEvent(new Event('scroll'))
      })

      unmount()

      const savedAfterUnmount = loadSavedDocumentPosition('doc_1')
      expect(savedAfterUnmount?.scrollTop).toBe(610)
      expect(savedAfterUnmount?.selection?.blockId).toBe('b1')
      expect(savedAfterUnmount?.selection?.anchorOffsetInBlock).toBe(4)
      expect(savedAfterUnmount?.selection?.headOffsetInBlock).toBe(7)

      // Remounting doc_1 inside a fresh child root of the same scroller restores 610 again
      scrollTopVal = 0
      const remountHost = document.createElement('div')
      scroller.appendChild(remountHost)
      const { unmount: unmount2 } = render(
        <TiptapEditorView
          documentId="doc_1"
          documentTitle="TipTap 核心测试文档"
          blockRepo={blockRepo}
          tagRepo={tagRepo}
        />,
        { container: remountHost }
      )
      await waitFor(() => {
        expect(scrollTopVal).toBe(610)
      })
      unmount2()
      sidebarBtn.remove()
    } finally {
      scroller.remove()
    }
  })

  it('restores cursor by blockId + block-relative offset even after a new block is inserted above', async () => {
    // Save cursor inside b2 ("段落 B 内容"): blockId='b2', anchorOffsetInBlock=4, headOffsetInBlock=4
    // Deliberately put an outdated absolute anchor/head (pointing at pos 2) to prove blockId resolution wins
    saveDocumentPosition('doc_1', {
      scrollTop: 300,
      anchorBlockId: 'b2',
      anchorOffsetTop: 0,
      selection: {
        anchor: 2,
        head: 2,
        blockId: 'b2',
        anchorOffsetInBlock: 4,
        headOffsetInBlock: 4,
      },
      updatedAt: Date.now(),
    })

    // Insert a brand-new block BEFORE b1/b2 so every absolute position shifts down
    blockRepo.createBlock({
      id: 'b0_inserted',
      document_id: 'doc_1',
      type: 'paragraph',
      content_json: JSON.stringify({
        type: 'doc',
        content: [{ type: 'text', text: '前方新增的较长段落内容用于偏移测试' }],
      }),
      content_text: '前方新增的较长段落内容用于偏移测试',
      sort_order: 'a00',
    })

    const scroller = document.createElement('main')
    scroller.setAttribute('data-pane-scroll', 'true')
    document.body.appendChild(scroller)
    let scrollTopVal = 0
    Object.defineProperty(scroller, 'scrollTop', {
      configurable: true,
      get: () => scrollTopVal,
      set: (v: number) => {
        scrollTopVal = v
      },
    })

    try {
      const { unmount } = render(
        <TiptapEditorView
          documentId="doc_1"
          documentTitle="TipTap 核心测试文档"
          blockRepo={blockRepo}
          tagRepo={tagRepo}
        />,
        { container: scroller }
      )

      await waitFor(() => {
        expect(screen.getByText(/前方新增的较长段落内容/)).toBeInTheDocument()
      })
      await waitFor(() => {
        expect(scrollTopVal).toBe(300)
      })

      act(() => {
        window.dispatchEvent(new Event('wheel', { bubbles: true }))
      })
      scrollTopVal = 310
      act(() => {
        scroller.dispatchEvent(new Event('scroll'))
      })
      unmount()

      const saved = loadSavedDocumentPosition('doc_1')
      expect(saved?.selection?.blockId).toBe('b2')
      expect(saved?.selection?.anchorOffsetInBlock).toBe(4)
      expect(saved?.selection?.headOffsetInBlock).toBe(4)
      expect((saved?.selection?.anchor ?? 0) > 2).toBe(true)
    } finally {
      scroller.remove()
    }
  })

  it('does not steal focus when isActivePane is false or focus is inside an input, while still restoring internal selection', async () => {
    saveDocumentPosition('doc_1', {
      scrollTop: 240,
      anchorBlockId: null,
      anchorOffsetTop: 0,
      selection: {
        anchor: 4,
        head: 6,
        blockId: 'b1',
        anchorOffsetInBlock: 4,
        headOffsetInBlock: 6,
      },
      updatedAt: Date.now(),
    })

    const scroller = document.createElement('main')
    scroller.setAttribute('data-pane-scroll', 'true')
    document.body.appendChild(scroller)
    let scrollTopVal = 0
    Object.defineProperty(scroller, 'scrollTop', {
      configurable: true,
      get: () => scrollTopVal,
      set: (v: number) => {
        scrollTopVal = v
      },
    })

    const externalInput = document.createElement('input')
    document.body.appendChild(externalInput)

    try {
      // Case 1: Active pane, but user is typing in an input
      externalInput.focus()
      const r1 = render(
        <TiptapEditorView
          documentId="doc_1"
          documentTitle="TipTap 核心测试文档"
          blockRepo={blockRepo}
          tagRepo={tagRepo}
          isActivePane
        />,
        { container: scroller }
      )
      await waitFor(() => {
        expect(scrollTopVal).toBe(240)
      })
      expect(document.activeElement).toBe(externalInput)
      act(() => {
        window.dispatchEvent(new Event('wheel', { bubbles: true }))
      })
      scrollTopVal = 250
      act(() => {
        scroller.dispatchEvent(new Event('scroll'))
      })
      r1.unmount()
      expect(loadSavedDocumentPosition('doc_1')?.selection?.blockId).toBe('b1')
      expect(loadSavedDocumentPosition('doc_1')?.selection?.anchorOffsetInBlock).toBe(4)

      // Case 2: Inactive pane (isActivePane=false)
      const host2 = document.createElement('div')
      scroller.appendChild(host2)
      const externalBtn = document.createElement('button')
      document.body.appendChild(externalBtn)
      externalBtn.focus()
      scrollTopVal = 0
      const r2 = render(
        <TiptapEditorView
          documentId="doc_1"
          documentTitle="TipTap 核心测试文档"
          blockRepo={blockRepo}
          tagRepo={tagRepo}
          isActivePane={false}
        />,
        { container: host2 }
      )
      await waitFor(() => {
        expect(scrollTopVal).toBe(250)
      })
      expect(document.activeElement).toBe(externalBtn)
      r2.unmount()
      externalBtn.remove()
    } finally {
      externalInput.remove()
      scroller.remove()
    }
  })

  it('cancels settling on non-modifier keydown so immediate typing/arrow movement is recorded', async () => {
    saveDocumentPosition('doc_1', {
      scrollTop: 320,
      anchorBlockId: null,
      anchorOffsetTop: 0,
      selection: {
        anchor: 4,
        head: 4,
        blockId: 'b1',
        anchorOffsetInBlock: 4,
        headOffsetInBlock: 4,
      },
      updatedAt: Date.now(),
    })

    const scroller = document.createElement('main')
    scroller.setAttribute('data-pane-scroll', 'true')
    document.body.appendChild(scroller)
    let scrollTopVal = 0
    Object.defineProperty(scroller, 'scrollTop', {
      configurable: true,
      get: () => scrollTopVal,
      set: (v: number) => {
        scrollTopVal = v
      },
    })

    try {
      const { unmount } = render(
        <TiptapEditorView
          documentId="doc_1"
          documentTitle="TipTap 核心测试文档"
          blockRepo={blockRepo}
          tagRepo={tagRepo}
          isActivePane
        />,
        { container: scroller }
      )

      await waitFor(() => {
        expect(scrollTopVal).toBe(320)
      })

      // Non-modifier key cancels settling immediately
      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
      })
      scrollTopVal = 145
      act(() => {
        scroller.dispatchEvent(new Event('scroll'))
      })
      unmount()
      expect(loadSavedDocumentPosition('doc_1')?.scrollTop).toBe(145)
    } finally {
      scroller.remove()
    }
  })

  it('resets scrollTop to 0 when switching from a scrolled document to a never-opened document', async () => {
    docRepo.createDocument({ id: 'doc_fresh', title: '全新文档' })
    blockRepo.createBlock({
      id: 'b_fresh',
      document_id: 'doc_fresh',
      type: 'paragraph',
      content_json: JSON.stringify({ type: 'doc', content: [{ type: 'text', text: '全新内容' }] }),
      content_text: '全新内容',
      sort_order: 'a0',
    })
    clearDocumentPosition('doc_fresh')

    const scroller = document.createElement('main')
    scroller.setAttribute('data-pane-scroll', 'true')
    document.body.appendChild(scroller)

    let scrollTopVal = 500
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 2000 })
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 500 })
    Object.defineProperty(scroller, 'scrollTop', {
      configurable: true,
      get: () => scrollTopVal,
      set: (v: number) => {
        scrollTopVal = v
      },
    })

    try {
      const { unmount } = render(
        <TiptapEditorView
          documentId="doc_fresh"
          documentTitle="全新文档"
          blockRepo={blockRepo}
          tagRepo={tagRepo}
        />,
        { container: scroller }
      )

      await waitFor(() => {
        expect(screen.getByText(/全新内容/)).toBeInTheDocument()
      })
      await waitFor(() => {
        expect(scrollTopVal).toBe(0)
      })
      unmount()
    } finally {
      scroller.remove()
    }
  })

  it('does not overwrite saved position with 0 if unmounted before document finishes loading', async () => {
    saveDocumentPosition('doc_1', {
      scrollTop: 777,
      anchorBlockId: 'b1',
      anchorOffsetTop: -4,
      selection: { anchor: 5, head: 5 },
      updatedAt: 12345,
    })

    const scroller = document.createElement('main')
    scroller.setAttribute('data-pane-scroll', 'true')
    document.body.appendChild(scroller)

    let scrollTopVal = 0
    Object.defineProperty(scroller, 'scrollTop', {
      configurable: true,
      get: () => scrollTopVal,
      set: (v: number) => {
        scrollTopVal = v
      },
    })

    // Return a never-resolving promise so the document stays unloaded during unmount
    const slowBlockRepo = Object.assign(
      Object.create(Object.getPrototypeOf(blockRepo)),
      blockRepo,
      {
        getBlocksByDocument: vi.fn(() => new Promise(() => {})),
      }
    ) as BlockRepository

    try {
      const { unmount } = render(
        <TiptapEditorView
          documentId="doc_1"
          documentTitle="TipTap 核心测试文档"
          blockRepo={slowBlockRepo}
          tagRepo={tagRepo}
        />,
        { container: scroller }
      )

      unmount()

      expect(loadSavedDocumentPosition('doc_1')).toEqual({
        scrollTop: 777,
        anchorBlockId: 'b1',
        anchorOffsetTop: -4,
        selection: { anchor: 5, head: 5 },
        updatedAt: 12345,
      })
    } finally {
      scroller.remove()
    }
  })

  it('keeps independent positions per tabId for the same document and falls back to byDoc for new tabs', async () => {
    saveDocumentPosition(
      'doc_1',
      {
        scrollTop: 180,
        anchorBlockId: null,
        anchorOffsetTop: 0,
        selection: null,
        updatedAt: 1000,
      },
      'tab_left'
    )
    saveDocumentPosition(
      'doc_1',
      {
        scrollTop: 820,
        anchorBlockId: null,
        anchorOffsetTop: 0,
        selection: null,
        updatedAt: 2000,
      },
      'tab_right'
    )

    const makeScroller = () => {
      const el = document.createElement('main')
      el.setAttribute('data-pane-scroll', 'true')
      let val = 0
      Object.defineProperty(el, 'scrollTop', {
        configurable: true,
        get: () => val,
        set: (v: number) => {
          val = v
        },
      })
      document.body.appendChild(el)
      return { el, get: () => val }
    }

    const left = makeScroller()
    const right = makeScroller()
    const brandNew = makeScroller()

    try {
      const r1 = render(
        <TiptapEditorView
          tabId="tab_left"
          documentId="doc_1"
          documentTitle="TipTap 核心测试文档"
          blockRepo={blockRepo}
          tagRepo={tagRepo}
        />,
        { container: left.el }
      )
      await waitFor(() => {
        expect(left.get()).toBe(180)
      })
      r1.unmount()

      const r2 = render(
        <TiptapEditorView
          tabId="tab_right"
          documentId="doc_1"
          documentTitle="TipTap 核心测试文档"
          blockRepo={blockRepo}
          tagRepo={tagRepo}
        />,
        { container: right.el }
      )
      await waitFor(() => {
        expect(right.get()).toBe(820)
      })
      r2.unmount()

      const r3 = render(
        <TiptapEditorView
          tabId="tab_brand_new"
          documentId="doc_1"
          documentTitle="TipTap 核心测试文档"
          blockRepo={blockRepo}
          tagRepo={tagRepo}
        />,
        { container: brandNew.el }
      )
      await waitFor(() => {
        expect(brandNew.get()).toBe(820)
      })
      r3.unmount()
    } finally {
      left.el.remove()
      right.el.remove()
      brandNew.el.remove()
    }
  })

  it('cancels settling immediately on user wheel interaction and records the new scrollTop', async () => {
    saveDocumentPosition('doc_1', {
      scrollTop: 500,
      anchorBlockId: null,
      anchorOffsetTop: 0,
      selection: null,
      updatedAt: 1000,
    })

    const scroller = document.createElement('main')
    scroller.setAttribute('data-pane-scroll', 'true')
    document.body.appendChild(scroller)

    let scrollTopVal = 0
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 2000 })
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 500 })
    Object.defineProperty(scroller, 'scrollTop', {
      configurable: true,
      get: () => scrollTopVal,
      set: (v: number) => {
        scrollTopVal = v
      },
    })

    try {
      const { unmount } = render(
        <TiptapEditorView
          documentId="doc_1"
          documentTitle="TipTap 核心测试文档"
          blockRepo={blockRepo}
          tagRepo={tagRepo}
        />,
        { container: scroller }
      )

      await waitFor(() => {
        expect(scrollTopVal).toBe(500)
      })

      // Immediately interact with wheel during settling window
      act(() => {
        window.dispatchEvent(new Event('wheel', { bubbles: true }))
      })
      scrollTopVal = 90
      act(() => {
        scroller.dispatchEvent(new Event('scroll'))
      })

      unmount()

      expect(loadSavedDocumentPosition('doc_1')?.scrollTop).toBe(90)
    } finally {
      scroller.remove()
    }
  })
})
