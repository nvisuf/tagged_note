import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { TiptapEditorView } from './TiptapEditorView'
import { createSqliteAdapter, type DatabaseAdapter } from '../db/sqlite-adapter'
import { DocumentRepository } from '../db/repositories/document-repo'
import { BlockRepository } from '../db/repositories/block-repo'
import { TagRepository } from '../db/repositories/tag-repo'

describe('TiptapEditorView Component Integration', () => {
  let db: DatabaseAdapter
  let docRepo: DocumentRepository
  let blockRepo: BlockRepository
  let tagRepo: TagRepository

  beforeEach(async () => {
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

    expect(screen.getByTitle('一级标题 (H1 / # )')).toBeInTheDocument()
    expect(screen.getByTitle('二级标题 (H2 / ## )')).toBeInTheDocument()
    expect(screen.getByTitle('三级标题 (H3 / ### )')).toBeInTheDocument()
    expect(screen.getByTitle('加粗 (Ctrl+B)')).toBeInTheDocument()
    expect(screen.getByTitle('无序列表 (- )')).toBeInTheDocument()
    expect(screen.getByTitle('插入图片')).toBeInTheDocument()
    expect(screen.getByTitle('在光标处拆出新的独立 Block (Ctrl+Enter)')).toBeInTheDocument()
  })
})
