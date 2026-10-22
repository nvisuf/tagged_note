import { render, screen } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { extractWikilinks } from './WikilinkParser'
import { BacklinksPanel } from './BacklinksPanel'
import type { Block } from '../../types/domain'

describe('Wikilinks and Backlinks Discovery', () => {
  it('extracts target names from [[wikilink]] syntax', () => {
    const text = '参考了 [[鬼泣3攻略]] 以及 [[维吉尔]] 的核心动作帧。'
    const links = extractWikilinks(text)
    expect(links).toEqual(['鬼泣3攻略', '维吉尔'])
  })

  it('renders backlinks referencing current document', () => {
    const referencingBlocks: Block[] = [
      {
        id: 'b_ref1',
        document_id: 'doc_other',
        parent_block_id: null,
        type: 'paragraph',
        content_json: '{}',
        content_text: '在这一段测试中需要跳转到 [[DMC3 Guide]] 进行对照',
        sort_order: 'a0',
        created_at: 1000,
        updated_at: 1000,
      },
    ]

    render(
      <BacklinksPanel
        currentTitle="DMC3 Guide"
        backlinkBlocks={referencingBlocks}
        onNavigate={vi.fn()}
      />
    )

    expect(screen.getByText(/反向引用 \(Backlinks\)/i)).toBeDefined()
    expect(screen.getByText(/在这一段测试中需要跳转到/i)).toBeDefined()
  })
})
