import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { TiptapEditorView } from './TiptapEditorView'
import { useAppStore } from '../../store/useAppStore'
import { createSqliteAdapter, type DatabaseAdapter } from '../../db/sqlite-adapter'
import { DocumentRepository } from '../../db/repositories/document-repo'
import { BlockRepository } from '../../db/repositories/block-repo'
import { TagRepository } from '../../db/repositories/tag-repo'
import { FolderRepository } from '../../db/repositories/folder-repo'
import { TagSchemaCache } from '../../services/tag-schema-cache'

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

    expect(screen.getByText('TipTap 核心测试文档')).toBeInTheDocument()

    await waitFor(() => {
      expect(screen.getByText(/段落 A 内容/)).toBeInTheDocument()
      expect(screen.getByText(/段落 B 内容/)).toBeInTheDocument()
    })

    // Default continuous mode: UID, timestamps, and tags are hidden from prose
    expect(screen.queryByText(/UID: b1/)).not.toBeInTheDocument()
    expect(screen.queryByText('Vue')).not.toBeInTheDocument()

    // Turn on debug toggles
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
})
