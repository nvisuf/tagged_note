import { render, screen, fireEvent, within, waitFor } from '@testing-library/react'
import { describe, it, expect, beforeEach } from 'vitest'
import { TagManagerView } from './TagManagerView'
import { createSqliteAdapter } from '../db/sqlite-adapter'
import { TagRepository } from '../db/repositories/tag-repo'
import { TagSchemaCache } from '../services/tag-schema-cache'

describe('TagManagerView Integration', () => {
  let tagRepo: TagRepository

  beforeEach(async () => {
    const db = await createSqliteAdapter({ inMemory: true })
    tagRepo = new TagRepository(db)
    tagRepo.createTag({ id: 'tag_vergil', name: '维吉尔', icon: '🗡️' })
    tagRepo.createTag({ id: 'tag_dante', name: '但丁', icon: '🔫' })
  })

  it('renders tag list and allows creating new tag', async () => {
    render(<TagManagerView tagRepo={tagRepo} />)

    expect((await screen.findAllByText('维吉尔')).length).toBeGreaterThan(0)
    expect(screen.getAllByText('但丁').length).toBeGreaterThan(0)

    // Create new tag
    const input = screen.getByPlaceholderText(/新标签名称/i)
    fireEvent.change(input, { target: { value: '尼禄' } })

    const addBtn = screen.getByRole('button', { name: /新建标签/i })
    fireEvent.click(addBtn)

    expect((await screen.findAllByText('尼禄')).length).toBeGreaterThan(0)
  })

  it('adds a property definition to selected tag', async () => {
    render(<TagManagerView tagRepo={tagRepo} />)

    // Select Vergil
    fireEvent.click((await screen.findAllByText('维吉尔'))[0])

    // Add property input
    const propInput = screen.getByPlaceholderText(/属性名称/i)
    fireEvent.change(propInput, { target: { value: '形态' } })

    const addPropBtn = screen.getByRole('button', { name: /添加属性/i })
    fireEvent.click(addPropBtn)

    expect((await screen.findAllByText('形态')).length).toBeGreaterThan(0)
    expect(tagRepo.getTagProperties('tag_vergil').some(p => p.name === '形态')).toBe(true)
  })

  it('creates semantic relations between tags', async () => {
    render(<TagManagerView tagRepo={tagRepo} />)

    // Select Vergil
    fireEvent.click((await screen.findAllByText('维吉尔'))[0])

    // Add relation to Dante
    const relInput = screen.getByPlaceholderText(/关系名称/i)
    fireEvent.change(relInput, { target: { value: '弟弟' } })

    const inverseInput = screen.getByPlaceholderText(/反向关系/i)
    fireEvent.change(inverseInput, { target: { value: '哥哥' } })

    const addRelBtn = screen.getByRole('button', { name: /添加关系连线/i })
    fireEvent.click(addRelBtn)

    expect((await screen.findAllByText(/弟弟/i)).length).toBeGreaterThan(0)
  })

  it('allows deleting a tag from the right editing panel with confirmation', async () => {
    render(<TagManagerView tagRepo={tagRepo} />)

    // Select Dante
    fireEvent.click((await screen.findAllByText('但丁'))[0])
    expect(await screen.findByText('UID: tag_dante')).toBeDefined()

    // Click "删除标签" in editing pane
    const deleteBtn = screen.getByTestId('delete-tag-btn')
    fireEvent.click(deleteBtn)

    // Confirm step appears
    expect(screen.getByText('确认删除?')).toBeDefined()
    const confirmBtn = screen.getByTestId('confirm-delete-tag-btn')
    fireEvent.click(confirmBtn)

    // Tag should be removed from repository and UI
    await waitFor(() => {
      expect(tagRepo.getTag('tag_dante')).toBeNull()
      expect(screen.queryByText('UID: tag_dante')).toBeNull()
    })
  })

  it('allows quick deleting a tag from the left list', async () => {
    render(<TagManagerView tagRepo={tagRepo} />)

    const listDeleteBtn = await screen.findByTestId('delete-tag-tag_dante')
    fireEvent.click(listDeleteBtn)

    await waitFor(() => {
      expect(tagRepo.getTag('tag_dante')).toBeNull()
    })
  })

  it('allows editing property schema name and type', async () => {
    tagRepo.addTagProperty({ id: 'prop_weapon', tag_id: 'tag_vergil', name: '武器', type: 'text' })
    render(<TagManagerView tagRepo={tagRepo} />)

    // Select Vergil
    fireEvent.click((await screen.findAllByText('维吉尔'))[0])
    expect((await screen.findAllByText('武器')).length).toBeGreaterThan(0)

    // Click edit property button
    const editBtn = await screen.findByTestId('edit-prop-prop_weapon')
    fireEvent.click(editBtn)

    // Change name to 专属武器 and type to range
    const nameInput = screen.getByDisplayValue('武器')
    fireEvent.change(nameInput, { target: { value: '专属武器' } })

    const typeSelect = screen.getByTestId('edit-prop-type-prop_weapon')
    fireEvent.change(typeSelect, { target: { value: 'range' } })

    const saveBtn = screen.getByTestId('save-prop-prop_weapon')
    fireEvent.click(saveBtn)

    expect((await screen.findAllByText('专属武器')).length).toBeGreaterThan(0)
    const updated = tagRepo.getTagProperties('tag_vergil').find(p => p.id === 'prop_weapon')
    expect(updated?.name).toBe('专属武器')
    expect(updated?.type).toBe('range')
  })

  it('allows deleting a tag property', async () => {
    tagRepo.addTagProperty({ id: 'prop_temp', tag_id: 'tag_vergil', name: '待删除属性', type: 'number' })
    render(<TagManagerView tagRepo={tagRepo} />)

    // Select Vergil
    fireEvent.click((await screen.findAllByText('维吉尔'))[0])
    expect((await screen.findAllByText('待删除属性')).length).toBeGreaterThan(0)

    // Click delete property button
    const deletePropBtn = await screen.findByTestId('delete-prop-prop_temp')
    fireEvent.click(deletePropBtn)

    await waitFor(() => {
      expect(screen.queryByText('待删除属性')).toBeNull()
      expect(tagRepo.getTagProperties('tag_vergil').some(p => p.id === 'prop_temp')).toBe(false)
    })
  })

  it('allows reusing an existing property on another tag', async () => {
    // Vergil already has property "武器"
    tagRepo.addTagProperty({ id: 'prop_weapon', tag_id: 'tag_vergil', name: '武器', type: 'text' })
    render(<TagManagerView tagRepo={tagRepo} />)

    // Select Dante
    fireEvent.click((await screen.findAllByText('但丁'))[0])
    await screen.findByText('UID: tag_dante')
    await waitFor(() => expect(screen.queryByText('武器')).toBeNull())

    // The reuse select should show "武器 (text)"
    const reuseSelect = screen.getByTestId('reuse-property-select')
    fireEvent.change(reuseSelect, { target: { value: 'prop_weapon' } })

    // Click attach button
    const attachBtn = screen.getByTestId('attach-existing-prop-btn')
    fireEvent.click(attachBtn)

    // Now Dante has "武器" attached
    expect((await screen.findAllByText('武器')).length).toBeGreaterThan(0)
    expect(tagRepo.getTagProperties('tag_dante').some(p => p.id === 'prop_weapon')).toBe(true)
    expect(tagRepo.getTagProperties('tag_vergil').some(p => p.id === 'prop_weapon')).toBe(true)
  })

  it('allows unlinking a property from a tag without deleting it globally', async () => {
    tagRepo.addTagProperty({ id: 'prop_weapon', tag_id: 'tag_vergil', name: '武器', type: 'text' })
    tagRepo.attachPropertyToTag('tag_dante', 'prop_weapon')
    render(<TagManagerView tagRepo={tagRepo} />)

    // Select Dante
    fireEvent.click((await screen.findAllByText('但丁'))[0])
    expect((await screen.findAllByText('武器')).length).toBeGreaterThan(0)

    // Unlink from Dante
    const unlinkBtn = await screen.findByTestId('unlink-prop-prop_weapon')
    fireEvent.click(unlinkBtn)

    // Dante no longer has "武器"
    await waitFor(() => {
      expect(screen.queryByText('武器')).toBeNull()
      expect(tagRepo.getTagProperties('tag_dante').some(p => p.id === 'prop_weapon')).toBe(false)
    })

    // Vergil still has "武器"
    expect(tagRepo.getTagProperties('tag_vergil').some(p => p.id === 'prop_weapon')).toBe(true)
    // Global library still has "武器"
    expect(tagRepo.listAllProperties().some(p => p.id === 'prop_weapon')).toBe(true)
  })

  it('allows creating a select property with text and tag options (Orca Note style)', async () => {
    render(<TagManagerView tagRepo={tagRepo} />)

    // Select Vergil
    fireEvent.click((await screen.findAllByText('维吉尔'))[0])

    // Set prop name
    const propInput = screen.getByPlaceholderText(/属性名称/i)
    fireEvent.change(propInput, { target: { value: '所属阵营' } })

    // Change type to 'select'
    const typeSelect = screen.getByTestId('new-prop-type-select')
    fireEvent.change(typeSelect, { target: { value: 'select' } })

    // The options editor should appear
    expect(screen.getByText(/选项配置/i)).toBeDefined()

    // Add text option: "魔剑教团"
    const optInput = screen.getByTestId('new-option-input')
    fireEvent.change(optInput, { target: { value: '魔剑教团' } })
    fireEvent.click(screen.getByTestId('add-option-btn'))

    expect(screen.getByDisplayValue('魔剑教团')).toBeDefined()

    // Add tag option by typing # and clicking Dante
    fireEvent.change(optInput, { target: { value: '#' } })
    expect(screen.getByText(/选择关联的 Tag/i)).toBeDefined()
    fireEvent.click(screen.getByText('#但丁'))

    expect(screen.getByText('#但丁')).toBeDefined()

    // Click "添加属性"
    const addPropBtn = screen.getByRole('button', { name: /添加属性/i })
    fireEvent.click(addPropBtn)

    // Check tag properties
    await waitFor(() => {
      const props = tagRepo.getTagProperties('tag_vergil')
      const factionProp = props.find((p) => p.name === '所属阵营')
      expect(factionProp).toBeDefined()
      expect(factionProp?.type).toBe('select')
      expect(factionProp?.options_json).toBeDefined()

      const parsed = JSON.parse(factionProp!.options_json!)
      expect(parsed.options).toHaveLength(2)
      expect(parsed.options[0].value).toBe('魔剑教团')
      expect(parsed.options[0].type).toBe('text')
      expect(parsed.options[1].value).toBe('但丁')
      expect(parsed.options[1].type).toBe('tag')
      expect(parsed.options[1].tag_id).toBe('tag_dante')
    })
  })

  it('validates that #tag options in select property must bind to existing tags', async () => {
    render(<TagManagerView tagRepo={tagRepo} />)
    fireEvent.click((await screen.findAllByText('维吉尔'))[0])

    const propInput = screen.getByPlaceholderText(/属性名称/i)
    fireEvent.change(propInput, { target: { value: '测试标签引用' } })

    const typeSelect = screen.getByTestId('new-prop-type-select')
    fireEvent.change(typeSelect, { target: { value: 'select' } })

    const optInput = screen.getByTestId('new-option-input')
    fireEvent.change(optInput, { target: { value: '#不存在的标签' } })
    fireEvent.click(screen.getByTestId('add-option-btn'))

    // Should show validation error
    expect(screen.getByTestId('option-validation-error')).toBeDefined()
    expect(screen.getByText(/未找到标签/)).toBeDefined()
  })

  it('allows adding a preset as an option in PropertyOptionsEditor', async () => {
    // Create preset for Vergil
    tagRepo.createTagPreset({
      id: 'preset_3v',
      tag_id: 'tag_vergil',
      name: '3v',
      preset_values: {},
    })

    render(<TagManagerView tagRepo={tagRepo} />)
    fireEvent.click((await screen.findAllByText('维吉尔'))[0])

    const propInput = screen.getByPlaceholderText(/属性名称/i)
    fireEvent.change(propInput, { target: { value: '登场状态' } })

    const typeSelect = screen.getByTestId('new-prop-type-select')
    fireEvent.change(typeSelect, { target: { value: 'select' } })

    const optInput = screen.getByTestId('new-option-input')
    fireEvent.change(optInput, { target: { value: '#3' } })

    // Preset suggestion should be rendered
    const presetBtn = await screen.findByTestId('preset-suggestion-preset_3v')
    expect(presetBtn).toBeDefined()
    fireEvent.click(presetBtn)

    // Option should be added with PRESET badge
    expect(screen.getAllByText('#3v').length).toBeGreaterThan(0)
    expect(screen.getByText(/PRESET/)).toBeDefined()

    // Click "添加属性"
    const addPropBtn = screen.getByRole('button', { name: /添加属性/i })
    fireEvent.click(addPropBtn)

    await waitFor(() => {
      const props = tagRepo.getTagProperties('tag_vergil')
      const propDef = props.find((p) => p.name === '登场状态')
      expect(propDef).toBeDefined()
      const parsed = JSON.parse(propDef!.options_json!)
      expect(parsed.options[0].type).toBe('preset')
      expect(parsed.options[0].preset_id).toBe('preset_3v')
      expect(parsed.options[0].value).toBe('3v')
    })
  })

  it('allows creating and deleting a shortcut tag (preset) for a tag', async () => {
    // Vergil with property "代数"
    tagRepo.addTagProperty({
      id: 'prop_franchise',
      tag_id: 'tag_vergil',
      name: '代数',
      type: 'select',
      options_json: JSON.stringify({
        options: [
          { id: 'opt1', type: 'text', value: 'dmc3' },
          { id: 'opt2', type: 'text', value: 'dmc5' },
        ],
      }),
    })

    render(<TagManagerView tagRepo={tagRepo} />)

    // Select Vergil
    fireEvent.click((await screen.findAllByText('维吉尔'))[0])

    // Shortcut name input
    const nameInput = screen.getByTestId('preset-name-input')
    fireEvent.change(nameInput, { target: { value: '3v' } })

    // Select dmc3 for property 代数
    const propSelect = await screen.findByTestId('preset-val-select-prop_franchise')
    fireEvent.change(propSelect, { target: { value: 'dmc3' } })

    // Click "保存快捷标签"
    const saveBtn = screen.getByTestId('save-preset-btn')
    fireEvent.click(saveBtn)

    // Preset should be in repo
    await waitFor(() => {
      const presets = tagRepo.getTagPresets('tag_vergil')
      expect(presets.length).toBe(1)
      expect(presets[0].name).toBe('3v')
      expect(presets[0].preset_values).toEqual({ prop_franchise: 'dmc3' })
    })

    const presets = tagRepo.getTagPresets('tag_vergil')
    // Preset badge should appear on screen
    expect(await screen.findByText('#3v')).toBeDefined()

    // Delete preset
    const deleteBtn = screen.getByTestId(`delete-preset-${presets[0].id}`)
    fireEvent.click(deleteBtn)

    await waitFor(() => {
      expect(tagRepo.getTagPresets('tag_vergil').length).toBe(0)
      expect(screen.queryByText('#3v')).toBeNull()
    })
  })

  it('filters tag list using search input', async () => {
    render(<TagManagerView tagRepo={tagRepo} />)

    // Initial state: both Vergil and Dante are visible in left list
    expect(await screen.findByTestId('tag-item-tag_vergil')).toBeDefined()
    expect(screen.getByTestId('tag-item-tag_dante')).toBeDefined()

    // Type "维吉" in search input
    const searchInput = screen.getByTestId('tag-search-input')
    fireEvent.change(searchInput, { target: { value: '维吉' } })

    // Vergil should remain, Dante should be filtered out
    expect(screen.getByTestId('tag-item-tag_vergil')).toBeDefined()
    expect(screen.queryByTestId('tag-item-tag_dante')).toBeNull()

    // Clear search
    const clearBtn = screen.getByTestId('clear-tag-search-btn')
    fireEvent.click(clearBtn)

    expect(screen.getByTestId('tag-item-tag_dante')).toBeDefined()
  })

  it('includes tag presets in search and displays matched preset chips', async () => {
    // Vergil with property "代数"
    tagRepo.addTagProperty({
      id: 'prop_franchise',
      tag_id: 'tag_vergil',
      name: '代数',
      type: 'select',
      options_json: JSON.stringify({
        options: [
          { id: 'opt1', type: 'text', value: 'dmc3' },
          { id: 'opt2', type: 'text', value: 'dmc5' },
        ],
      }),
    })

    // Add preset 3v (franchise = dmc3) to Vergil
    tagRepo.createTagPreset({
      id: 'preset_3v',
      tag_id: 'tag_vergil',
      name: '3v',
      icon: '⚡',
      preset_values: { prop_franchise: 'dmc3' },
    })

    render(<TagManagerView tagRepo={tagRepo} />)
    await screen.findByTestId('tag-item-tag_vergil')

    const searchInput = screen.getByTestId('tag-search-input')

    // Search by preset name "3v"
    fireEvent.change(searchInput, { target: { value: '3v' } })

    // Vergil matches because of preset 3v! Dante does not
    expect(screen.getByTestId('tag-item-tag_vergil')).toBeDefined()
    expect(screen.queryByTestId('tag-item-tag_dante')).toBeNull()

    // Matched preset badge appears under Vergil in the left list
    expect(screen.getByTestId('matched-preset-tag_vergil-3v')).toBeDefined()

    // Search by preset value "dmc3"
    fireEvent.change(searchInput, { target: { value: 'dmc3' } })
    expect(screen.getByTestId('tag-item-tag_vergil')).toBeDefined()
    expect(screen.queryByTestId('tag-item-tag_dante')).toBeNull()

    // Search with leading hash "#3v"
    fireEvent.change(searchInput, { target: { value: '#3v' } })
    expect(screen.getByTestId('tag-item-tag_vergil')).toBeDefined()
    expect(screen.queryByTestId('tag-item-tag_dante')).toBeNull()
  })

  it('allows permanently deleting an unattached property to free its ID from library', async () => {
    // Create an unattached property directly in the library
    tagRepo.createProperty({ id: 'prop_orphan', name: '无主属性', type: 'text' })

    render(<TagManagerView tagRepo={tagRepo} />)

    // Select Vergil
    fireEvent.click((await screen.findAllByText('维吉尔'))[0])

    const selectEl = screen.getByTestId('reuse-property-select')
    expect(await screen.findByText('无主属性 (text)')).toBeDefined()

    // Select prop_orphan
    fireEvent.change(selectEl, { target: { value: 'prop_orphan' } })

    // Click "彻底删除"
    const deleteBtn = screen.getByTestId('delete-unattached-prop-btn')
    fireEvent.click(deleteBtn)

    // Property should be gone from tagRepo and options
    await waitFor(() => {
      expect(tagRepo.getProperty('prop_orphan')).toBeNull()
      expect(screen.queryByText('无主属性 (text)')).toBeNull()
    })
  })

  it('manages parent category tags (add, remove, navigate) in tag-on-tag taxonomy UI', async () => {
    // Create hierarchy tags: Game (parent), DMC (middle)
    tagRepo.createTag({ id: 'tag_dmc', name: '鬼泣', icon: '🎮', color: '#8b5cf6' })
    tagRepo.createTag({ id: 'tag_game', name: '游戏', icon: '🕹️', color: '#3b82f6' })

    render(<TagManagerView tagRepo={tagRepo} />)

    // Select Vergil
    fireEvent.click((await screen.findAllByText('维吉尔'))[0])

    // Under UID, "所属标签:" should show "无" initially
    expect(await screen.findByTestId('parent-tags-container')).toBeDefined()
    expect(screen.getByText('所属标签:')).toBeDefined()
    expect(screen.getByText('无')).toBeDefined()

    // 1. Click [+ 添加标签]
    const addParentBtn = screen.getByTestId('add-parent-tag-btn')
    fireEvent.click(addParentBtn)

    // Popover opens
    expect(screen.getByTestId('parent-tag-popover')).toBeDefined()
    // DMC and Game should be candidates, Vergil should not (self-filtered)
    expect(await screen.findByTestId('candidate-parent-tag_dmc')).toBeDefined()
    expect(screen.getByTestId('candidate-parent-tag_game')).toBeDefined()
    expect(screen.queryByTestId('candidate-parent-tag_vergil')).toBeNull()

    // Filter by "鬼"
    const searchInput = screen.getByTestId('parent-tag-search-input')
    fireEvent.change(searchInput, { target: { value: '鬼' } })
    expect(screen.getByTestId('candidate-parent-tag_dmc')).toBeDefined()
    expect(screen.queryByTestId('candidate-parent-tag_game')).toBeNull()

    // Click candidate "鬼泣"
    fireEvent.click(screen.getByTestId('candidate-parent-tag_dmc'))

    // Popover closes, parent pill "鬼泣" is now visible
    const parentPill = await screen.findByTestId('parent-tag-pill-tag_dmc')
    expect(parentPill).toBeDefined()
    expect(within(parentPill).getByText('鬼泣')).toBeDefined()
    expect(tagRepo.getParentTags('tag_vergil').some((t) => t.id === 'tag_dmc')).toBe(true)

    // 2. Click parent tag pill to navigate to "鬼泣"
    fireEvent.click(screen.getByTestId('parent-tag-pill-tag_dmc'))
    // Now selected tag is DMC, UID should be tag_dmc
    expect(await screen.findByText('UID: tag_dmc')).toBeDefined()
    // And under DMC, "下级标签:" should show "维吉尔"
    expect(await screen.findByTestId('child-tags-container')).toBeDefined()
    expect(screen.getByTestId('child-tag-pill-tag_vergil')).toBeDefined()

    // 3. Switch back to Vergil and remove parent tag via × button
    fireEvent.click(screen.getByTestId('child-tag-pill-tag_vergil'))
    expect(await screen.findByText('UID: tag_vergil')).toBeDefined()

    const removeBtn = await screen.findByTestId('remove-parent-tag-tag_dmc')
    fireEvent.click(removeBtn)

    // Parent tag should be removed
    await waitFor(() => {
      expect(screen.queryByTestId('parent-tag-pill-tag_dmc')).toBeNull()
      expect(tagRepo.getParentTags('tag_vergil').length).toBe(0)
    })
  })

  it('allows merging a tag into another tag (Scenario A: Tag -> Tag)', async () => {
    render(<TagManagerView tagRepo={tagRepo} />)

    // Select Dante
    fireEvent.click((await screen.findAllByText('但丁'))[0])
    expect(await screen.findByText('UID: tag_dante')).toBeDefined()

    // Click "合并" button
    const openMergeBtn = screen.getByTestId('open-merge-tag-modal-btn')
    fireEvent.click(openMergeBtn)

    // Merge modal opens
    expect(screen.getByTestId('merge-tag-modal')).toBeDefined()
    fireEvent.click(screen.getByTestId('merge-target-trigger'))
    const searchInput = await screen.findByTestId('tag-autocomplete-search-input')
    fireEvent.change(searchInput, { target: { value: '维吉尔' } })
    fireEvent.click(await screen.findByTestId('select-tag-tag_vergil'))

    // Confirm merge
    const confirmBtn = screen.getByTestId('confirm-merge-tag-btn')
    fireEvent.click(confirmBtn)

    // Modal closes, Dante is gone, Vergil is now selected
    await waitFor(() => {
      expect(screen.queryByTestId('merge-tag-modal')).toBeNull()
      expect(tagRepo.getTag('tag_dante')).toBeNull()
      const vergil = tagRepo.getTag('tag_vergil')!
      expect(vergil.aliases).toContain('但丁')
    })

    // UI shows aliases
    expect(await screen.findByTestId('tag-aliases-container')).toBeDefined()
    expect(screen.getByTestId('tag-alias-chip-但丁')).toBeDefined()
  })

  it('allows demoting a tag into a preset under parent tag (Scenario B: Tag -> Preset)', async () => {
    tagRepo.createTag({ id: 'tag_3v', name: '3V', icon: '⚡' })
    render(<TagManagerView tagRepo={tagRepo} />)

    // Select 3V
    fireEvent.click((await screen.findAllByText('3V'))[0])
    expect(await screen.findByText('UID: tag_3v')).toBeDefined()

    // Click "降级预设" button
    const openDemoteBtn = screen.getByTestId('open-demote-tag-modal-btn')
    fireEvent.click(openDemoteBtn)

    // Demote modal opens
    expect(screen.getByTestId('demote-tag-modal')).toBeDefined()
    fireEvent.click(screen.getByTestId('demote-parent-trigger'))
    const searchInput = await screen.findByTestId('tag-autocomplete-search-input')
    fireEvent.change(searchInput, { target: { value: '维吉尔' } })
    fireEvent.click(await screen.findByTestId('select-tag-tag_vergil'))

    const nameInput = screen.getByTestId('demote-preset-name-input') as HTMLInputElement
    expect(nameInput.value).toBe('3V')

    // Confirm demote
    const confirmBtn = screen.getByTestId('confirm-demote-tag-btn')
    fireEvent.click(confirmBtn)

    // Modal closes, tag_3v is destroyed, tag_vergil has new preset
    await waitFor(() => {
      expect(screen.queryByTestId('demote-tag-modal')).toBeNull()
      expect(tagRepo.getTag('tag_3v')).toBeNull()
    })

    const vergilPresets = tagRepo.getTagPresets('tag_vergil')
    expect(vergilPresets.some((p) => p.id === 'preset_3v' && p.name === '3V')).toBe(true)
  })

  it('allows promoting a preset to an independent tag (Scenario C: Preset -> Tag)', async () => {
    const preset = tagRepo.createTagPreset({
      tag_id: 'tag_vergil',
      name: '魔人形态',
      icon: '😈',
      preset_values: {},
    })

    const originalConfirm = window.confirm
    window.confirm = () => true

    try {
      render(<TagManagerView tagRepo={tagRepo} />)

      // Select Vergil
      fireEvent.click((await screen.findAllByText('维吉尔'))[0])

      // Preset item is rendered
      expect(await screen.findByTestId(`preset-item-${preset.id}`)).toBeDefined()

      // Click "提拔为独立顶级实体标签"
      const promoteBtn = screen.getByTestId(`promote-preset-${preset.id}`)
      fireEvent.click(promoteBtn)

      // Preset should be deleted, new tag should be created
      await waitFor(() => {
        expect(tagRepo.getPreset(preset.id)).toBeNull()
        const newTag = tagRepo.listTags().find((t) => t.name === '魔人形态')
        expect(newTag).toBeDefined()
        // Should establish hierarchy / relations with parent tag
        expect(tagRepo.getParentTags(newTag!.id).some((t) => t.id === 'tag_vergil')).toBe(true)
      })
    } finally {
      window.confirm = originalConfirm
    }
  })

  it('displays inherited properties from ancestor tags in TagPropertiesSection', async () => {
    const db = await createSqliteAdapter({ inMemory: true })
    const repo = new TagRepository(db)
    const cache = new TagSchemaCache(db)
    repo.setOnSchemaChange(() => cache.reload())

    repo.createTag({ id: 't_char', name: '人物' })
    repo.createTag({ id: 't_boss', name: 'Boss' })
    repo.addParentTag('t_boss', 't_char')

    repo.addTagProperty({ id: 'p_hp', tag_id: 't_char', name: '生命值', type: 'number' })
    repo.addTagProperty({ id: 'p_phase', tag_id: 't_boss', name: '阶段', type: 'text' })

    render(<TagManagerView tagRepo={repo} tagSchemaCache={cache} />)

    fireEvent.click((await screen.findAllByText('Boss'))[0])

    const inheritedSection = await screen.findByTestId('inherited-properties-section')
    expect(inheritedSection).toBeDefined()
    expect(within(inheritedSection).getByTestId('inherited-prop-p_hp')).toBeDefined()
    expect(within(inheritedSection).getByText('生命值')).toBeDefined()
    expect(within(inheritedSection).getByText('继承自 #人物')).toBeDefined()
  })

  it('supports reordering select options via up/down buttons and drag-and-drop when editing a property', async () => {
    const prop = tagRepo.addTagProperty({
      id: 'prop_rank',
      tag_id: 'tag_vergil',
      name: '评价',
      type: 'select',
      options_json: JSON.stringify({
        options: [
          { id: 'opt_1', type: 'text', value: 'S' },
          { id: 'opt_2', type: 'text', value: 'A' },
          { id: 'opt_3', type: 'text', value: 'B' },
        ],
      }),
    })

    render(<TagManagerView tagRepo={tagRepo} />)
    fireEvent.click((await screen.findAllByText('维吉尔'))[0])
    fireEvent.click(await screen.findByTestId(`edit-prop-${prop.id}`))

    // Move opt_2 up to index 0 using button
    fireEvent.click(screen.getByTestId('move-option-up-opt_2'))
    // Only the left drag handle should be draggable, not the whole option row
    expect(screen.getByTestId('option-item-opt_3').getAttribute('draggable')).toBeNull()
    expect(screen.getByTestId('drag-option-handle-opt_3').getAttribute('draggable')).toBe('true')
    // Drag opt_3 via handle onto index 0 (opt_2)
    fireEvent.dragStart(screen.getByTestId('drag-option-handle-opt_3'))
    fireEvent.dragOver(screen.getByTestId('option-item-opt_2'))
    fireEvent.drop(screen.getByTestId('option-item-opt_2'))

    fireEvent.click(screen.getByTestId(`save-prop-${prop.id}`))

    await waitFor(() => {
      const updated = tagRepo.getProperty(prop.id)!
      const parsed = JSON.parse(updated.options_json!)
      expect(parsed.options.map((o: any) => o.value)).toEqual(['B', 'A', 'S'])
    })
  })
})

