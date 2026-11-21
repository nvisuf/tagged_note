import { describe, it, expect, beforeEach } from 'vitest'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { CustomDocument, BlockContainer, BlockBody, MediaImage } from './nodes'
import { BlockMetadata } from './block-metadata'
import {
  nestSelectedBlocks,
  mergeSelectedBlocks,
  getSelectedTopLevelBlocks,
  splitBlockContainerAtSelection,
  mergeBlockContainerBackward,
  splitListItemsIntoBlocks,
  handleEnterInBlockContainer,
  indentBlockContainer,
  outdentBlockContainer,
} from './commands'
import { loadDocFromSqlite, saveDocToSqlite } from './sqlite-sync'
import { BlockRepository } from '../../db/repositories/block-repo'
import { TagRepository } from '../../db/repositories/tag-repo'
import { DocumentRepository } from '../../db/repositories/document-repo'
import { createSqliteAdapter, type DatabaseAdapter } from '../../db/sqlite-adapter'

function createTestEditor(content: string) {
  return new Editor({
    extensions: [
      CustomDocument,
      BlockContainer,
      BlockBody,
      MediaImage,
      StarterKit.configure({ document: false }),
      BlockMetadata,
    ],
    content,
  })
}

describe('TipTap Nested BlockContainer & Mode B Lifecycles', () => {
  it('injects metadata attributes onto blockContainer nodes with blockBody', () => {
    const editor = createTestEditor(
      '<div data-type="block-container" data-block-id="block_1" data-tags=\'["tag_demo"]\'><div data-type="block-body"><p>测试段落</p></div></div>'
    )

    const json = editor.getJSON()
    const firstNode = json.content?.[0]

    expect(firstNode?.type).toBe('blockContainer')
    expect(firstNode?.attrs?.blockId).toBe('block_1')
    expect(firstNode?.attrs?.tags).toEqual(['tag_demo'])
    expect(firstNode?.content?.[0]?.type).toBe('blockBody')
    expect(firstNode?.content?.[0]?.content?.[0]?.type).toBe('paragraph')

    editor.destroy()
  })

  it('splits into a new blockContainer on Enter for single-body blocks, and stays inside for fused multi-node blocks', () => {
    // 1. Regular single block: Enter splits out a new blockContainer with empty tags
    const editor = createTestEditor(
      '<div data-type="block-container" data-block-id="b1" data-tags=\'["tag_a"]\'><div data-type="block-body"><p>第一段文字</p></div></div>'
    )
    editor.commands.setTextSelection(5)
    const handled = handleEnterInBlockContainer(editor)
    expect(handled).toBe(true)

    const json1 = editor.getJSON()
    expect(json1.content?.length).toBe(2)
    expect(json1.content?.[0]?.attrs?.blockId).toBe('b1')
    expect(json1.content?.[0]?.attrs?.tags).toEqual(['tag_a'])
    expect(json1.content?.[1]?.attrs?.blockId).not.toBe('b1')
    expect(json1.content?.[1]?.attrs?.tags).toEqual([])
    editor.destroy()

    // 2. Fused multi-node blockBody: Enter stays inside blockBody
    const fusedEditor = createTestEditor(
      '<div data-type="block-container" data-block-id="b2" data-tags=\'["tag_b"]\'><div data-type="block-body"><h1>标题</h1><p>段落</p></div></div>'
    )
    fusedEditor.commands.setTextSelection(4)
    const handledInFused = handleEnterInBlockContainer(fusedEditor)
    expect(handledInFused).toBe(false)
    editor.destroy()
    fusedEditor.destroy()
  })

  it('treats each list item as an independent blockContainer on Enter', () => {
    const editor = createTestEditor(
      '<div data-type="block-container" data-block-id="b_li_1" data-tags=\'["tag_1"]\'><div data-type="block-body"><ul><li><p>第一条</p></li></ul></div></div>'
    )
    editor.commands.setTextSelection(7)
    const handled = handleEnterInBlockContainer(editor)
    expect(handled).toBe(true)

    const json = editor.getJSON()
    expect(json.content?.length).toBe(2)
    expect(json.content?.[0]?.attrs?.blockId).toBe('b_li_1')
    expect(json.content?.[0]?.attrs?.tags).toEqual(['tag_1'])
    expect(json.content?.[1]?.attrs?.blockId).not.toBe('b_li_1')
    expect(json.content?.[1]?.attrs?.tags).toEqual([])
    editor.destroy()
  })

  it('Rule 1 (Ctrl+Enter 拆块): splitBlockContainerAtSelection creates a new blockContainer with empty tags', () => {
    const editor = createTestEditor(
      '<div data-type="block-container" data-block-id="b1" data-tags=\'["tag_a", "tag_b"]\'><div data-type="block-body"><p>第一段文字</p></div></div>'
    )

    editor.commands.setTextSelection(5)
    const ok = splitBlockContainerAtSelection(editor)
    expect(ok).toBe(true)

    const json = editor.getJSON()
    expect(json.content?.length).toBe(2)
    expect(json.content?.[0]?.attrs?.blockId).toBe('b1')
    expect(json.content?.[0]?.attrs?.tags).toEqual(['tag_a', 'tag_b'])
    expect(json.content?.[1]?.attrs?.blockId).not.toBe('b1')
    expect(json.content?.[1]?.attrs?.tags).toEqual([])

    editor.destroy()
  })

  it('Rule 2 (退格合并): mergeBlockContainerBackward merges second block into first and unions tags', () => {
    const editor = createTestEditor(`
      <div data-type="block-container" data-block-id="b1" data-tags='["tag_1"]'><div data-type="block-body"><p>第一行</p></div></div>
      <div data-type="block-container" data-block-id="b2" data-tags='["tag_2", "tag_3"]'><div data-type="block-body"><p>第二行</p></div></div>
    `)

    const firstContainer = editor.state.doc.child(0)
    // Position at start of text inside second blockContainer -> blockBody -> paragraph
    editor.commands.setTextSelection(firstContainer.nodeSize + 3)

    const merged = mergeBlockContainerBackward(editor)
    expect(merged).toBe(true)

    const json = editor.getJSON()
    expect(json.content?.length).toBe(1)

    const mergedBlock = json.content?.[0]
    expect(mergedBlock?.attrs?.blockId).toBe('b1')
    expect(mergedBlock?.attrs?.tags).toContain('tag_1')
    expect(mergedBlock?.attrs?.tags).toContain('tag_2')
    expect(mergedBlock?.attrs?.tags).toContain('tag_3')

    editor.destroy()
  })

  it('Mode B-1 (嵌套成父子块): nestSelectedBlocks preserves each child blockId and tags under parent', () => {
    const editor = createTestEditor(`
      <div data-type="block-container" data-block-id="b1" data-tags='["tag_parent"]'><div data-type="block-body"><h1>父标题</h1></div></div>
      <div data-type="block-container" data-block-id="b2" data-tags='["tag_child1"]'><div data-type="block-body"><p>子段落</p></div></div>
      <div data-type="block-container" data-block-id="b3" data-tags='["tag_child2"]'><div data-type="block-body"><pre><code>const x = 1</code></pre></div></div>
    `)

    editor.commands.selectAll()
    expect(getSelectedTopLevelBlocks(editor).length).toBe(3)

    const ok = nestSelectedBlocks(editor)
    expect(ok).toBe(true)

    const json = editor.getJSON()
    expect(json.content?.length).toBe(1)

    const parent = json.content?.[0]
    expect(parent?.attrs?.blockId).toBe('b1')
    expect(parent?.attrs?.tags).toEqual(['tag_parent'])
    // content[0] is blockBody, content[1] is b2, content[2] is b3
    expect(parent?.content?.length).toBe(3)
    expect(parent?.content?.[1]?.attrs?.blockId).toBe('b2')
    expect(parent?.content?.[1]?.attrs?.tags).toEqual(['tag_child1'])
    expect(parent?.content?.[2]?.attrs?.blockId).toBe('b3')
    expect(parent?.content?.[2]?.attrs?.tags).toEqual(['tag_child2'])

    editor.destroy()
  })

  it('Mode B-2 (彻底融合为同一块): mergeSelectedBlocks fuses all bodies and unions tags', () => {
    const editor = createTestEditor(`
      <div data-type="block-container" data-block-id="b1" data-tags='["tag_x"]'><div data-type="block-body"><h1>标题一</h1></div></div>
      <div data-type="block-container" data-block-id="b2" data-tags='["tag_y"]'><div data-type="block-body"><ul><li><p>列表项</p></li></ul></div></div>
      <div data-type="block-container" data-block-id="b3" data-tags='["tag_z"]'><div data-type="block-body"><pre><code>const a = 1</code></pre></div></div>
    `)

    editor.commands.selectAll()
    const success = mergeSelectedBlocks(editor)
    expect(success).toBe(true)

    const json = editor.getJSON()
    expect(json.content?.length).toBe(1)

    const firstBlock = json.content?.[0]
    expect(firstBlock?.attrs?.blockId).toBe('b1')
    expect(firstBlock?.attrs?.tags).toEqual(['tag_x', 'tag_y', 'tag_z'])
    const body = firstBlock?.content?.[0]
    expect(body?.type).toBe('blockBody')
    expect(body?.content?.map((c) => c.type)).toEqual(['heading', 'bulletList', 'codeBlock'])

    editor.destroy()
  })

  it('Tab / Shift+Tab indents and outdents blockContainers', () => {
    const editor = createTestEditor(`
      <div data-type="block-container" data-block-id="b1"><div data-type="block-body"><p>块一</p></div></div>
      <div data-type="block-container" data-block-id="b2"><div data-type="block-body"><p>块二</p></div></div>
    `)

    const firstSize = editor.state.doc.child(0).nodeSize
    editor.commands.setTextSelection(firstSize + 3)

    expect(indentBlockContainer(editor)).toBe(true)
    expect(editor.getJSON().content?.length).toBe(1)
    expect(editor.getJSON().content?.[0]?.content?.length).toBe(2)

    expect(outdentBlockContainer(editor)).toBe(true)
    expect(editor.getJSON().content?.length).toBe(2)

    editor.destroy()
  })

  it('splitListItemsIntoBlocks splits a multi-item list into independent blockContainers per line', () => {
    const editor = createTestEditor(`
      <div data-type="block-container" data-block-id="b_list" data-tags='["tag_list"]'>
        <div data-type="block-body">
          <ul>
            <li><p>条目一</p></li>
            <li><p>条目二</p></li>
            <li><p>条目三</p></li>
          </ul>
        </div>
      </div>
    `)

    const ok = splitListItemsIntoBlocks(editor, 0)
    expect(ok).toBe(true)

    const json = editor.getJSON()
    expect(json.content?.length).toBe(3)
    expect(json.content?.[0]?.attrs?.blockId).toBe('b_list')
    expect(json.content?.[0]?.attrs?.tags).toEqual(['tag_list'])
    expect(json.content?.[1]?.attrs?.blockId).not.toBe('b_list')
    expect(json.content?.[1]?.attrs?.tags).toEqual([])
    expect(json.content?.[2]?.attrs?.tags).toEqual([])

    editor.destroy()
  })
})

describe('TipTap Nested Tree SQLite Sync Pipeline', () => {
  let db: DatabaseAdapter
  let docRepo: DocumentRepository
  let blockRepo: BlockRepository
  let tagRepo: TagRepository

  beforeEach(async () => {
    db = await createSqliteAdapter({ inMemory: true })
    docRepo = new DocumentRepository(db)
    blockRepo = new BlockRepository(db)
    tagRepo = new TagRepository(db)
  })

  it('persists and reloads nested parent-child blockContainers via parent_block_id', () => {
    docRepo.createDocument({ id: 'doc_nested', title: '嵌套测试' })
    tagRepo.createTag({ id: 'tag_parent', name: '父标签', color: '#ff0000' })
    tagRepo.createTag({ id: 'tag_child', name: '子标签', color: '#00ff00' })

    const editor = createTestEditor(`
      <div data-type="block-container" data-block-id="b_p" data-collapsed="true" data-tags='["tag_parent"]'>
        <div data-type="block-body"><h1>父节点</h1></div>
        <div data-type="block-container" data-block-id="b_c" data-tags='["tag_child"]'>
          <div data-type="block-body"><p>子节点</p></div>
        </div>
      </div>
    `)

    saveDocToSqlite('doc_nested', editor, blockRepo, tagRepo)
    editor.destroy()

    const blocks = blockRepo.getBlocksByDocument('doc_nested')
    expect(blocks.length).toBe(2)
    expect(blocks[0].id).toBe('b_p')
    expect(blocks[0].parent_block_id).toBeNull()
    expect(blocks[1].id).toBe('b_c')
    expect(blocks[1].parent_block_id).toBe('b_p')

    const reloaded = loadDocFromSqlite('doc_nested', blockRepo, tagRepo)
    expect(reloaded.content.length).toBe(1)
    const root = reloaded.content[0]
    expect(root.attrs.blockId).toBe('b_p')
    expect(root.attrs.collapsed).toBe(true)
    expect(root.attrs.tags).toEqual(['tag_parent'])
    expect(root.content.length).toBe(2)
    expect(root.content[1].attrs.blockId).toBe('b_c')
    expect(root.content[1].attrs.tags).toEqual(['tag_child'])
  })
})
