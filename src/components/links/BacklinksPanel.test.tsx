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

  it('renders property-level tag reference backlinks with distinctive badge', () => {
    const referencingBlocks = [
      {
        id: 'b_ref_tag',
        document_id: 'doc_bosses',
        parent_block_id: null,
        type: 'paragraph',
        content_json: '{}',
        content_text: '维吉尔是但丁的双胞胎哥哥',
        sort_order: 'a0',
        created_at: 1000,
        updated_at: 1000,
        refType: 'tag_ref' as const,
        refPropertyName: '宿敌',
      },
    ]

    render(
      <BacklinksPanel
        currentTitle="但丁"
        backlinkBlocks={referencingBlocks}
        onNavigate={vi.fn()}
      />
    )

    expect(screen.getByText(/反向引用 \(Backlinks\)/i)).toBeDefined()
    expect(screen.getByTestId('backlink-badge-tag-ref')).toBeDefined()
    expect(screen.getByText(/属性引用: 宿敌/)).toBeDefined()
  })

  it('renders preset-level attribute reference backlinks with amber preset badge', () => {
    const referencingBlocks = [
      {
        id: 'b_ref_preset',
        document_id: 'doc_bosses',
        parent_block_id: null,
        type: 'paragraph',
        content_json: '{}',
        content_text: '在DMC3第20关对战维吉尔3阶段',
        sort_order: 'a0',
        created_at: 1000,
        updated_at: 1000,
        refType: 'preset_ref' as const,
        refPropertyName: '宿敌形态',
        refPresetName: '3v',
      },
    ]

    render(
      <BacklinksPanel
        currentTitle="维吉尔"
        backlinkBlocks={referencingBlocks}
        onNavigate={vi.fn()}
      />
    )

    expect(screen.getByText(/反向引用 \(Backlinks\)/i)).toBeDefined()
    expect(screen.getByTestId('backlink-badge-preset-ref')).toBeDefined()
    expect(screen.getByText(/属性引用: 宿敌形态 \(⚡3v\)/)).toBeDefined()
  })
})
