import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { DocumentHistoryDrawer } from './DocumentHistoryDrawer'
import { SnapshotDiffModal } from './SnapshotDiffModal'
import type { Block, DocumentSnapshotMeta, DocumentSnapshotPayload, DocumentSnapshotRecord } from '../../types/domain'

function makeBlock(id: string, text: string, sortOrder: string): Block {
  return {
    id,
    document_id: 'd1',
    parent_block_id: null,
    type: 'boxBlock',
    content_json: JSON.stringify({
      type: 'boxBlock',
      attrs: { width: 100, collapsed: false },
      content: [{ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] }],
    }),
    content_text: text,
    sort_order: sortOrder,
    created_at: 1000,
    updated_at: 1000,
  }
}

describe('DocumentHistoryDrawer & SnapshotDiffModal', () => {
  it('renders snapshot cards and triggers manual save with optional label', async () => {
    const onSaveManual = vi.fn().mockResolvedValue(undefined)
    const onSelectSnapshot = vi.fn()
    const onQuickRestore = vi.fn()

    const snapshots: DocumentSnapshotMeta[] = [
      {
        id: 's1',
        document_id: 'd1',
        created_at: Date.now() - 60_000,
        trigger: 'major_change',
        label: '大改动前自动抢拍',
        summary: '删了 2 个 box',
        stats: { added: 0, deleted: 2, modified: 0, unchanged: 1, blockCount: 1 },
        content_hash: 'abc',
      },
    ]

    render(
      <DocumentHistoryDrawer
        open
        onClose={vi.fn()}
        snapshots={snapshots}
        onSaveManual={onSaveManual}
        onSelectSnapshot={onSelectSnapshot}
        onQuickRestore={onQuickRestore}
      />
    )

    expect(screen.getByText('大改动前')).toBeInTheDocument()
    expect(screen.getByText('删了 2 个 box')).toBeInTheDocument()

    fireEvent.change(screen.getByTestId('manual-snapshot-label-input'), {
      target: { value: '改版前存档' },
    })
    fireEvent.click(screen.getByTestId('save-manual-snapshot-btn'))
    await waitFor(() => expect(onSaveManual).toHaveBeenCalledWith('改版前存档'))

    fireEvent.click(screen.getByTestId('view-diff-s1'))
    expect(onSelectSnapshot).toHaveBeenCalledWith('s1')

    fireEvent.click(screen.getByTestId('quick-restore-s1'))
    expect(onQuickRestore).toHaveBeenCalledWith('s1')
  })

  it('renders inline diff, switches modes, copies box, inserts block, and confirms restore', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })

    const onInsertBlock = vi.fn().mockResolvedValue(undefined)
    const onRestoreDocument = vi.fn().mockResolvedValue(undefined)

    const prevPayload: DocumentSnapshotPayload = {
      version: 1,
      documentId: 'd1',
      title: '旧标题',
      blocks: [makeBlock('b1', '旧第一段', 'a00000'), makeBlock('b2', '未改动段落', 'a00001')],
      entityTags: [],
      entityTagValues: [],
      blockAssets: [],
    }
    const currSnapPayload: DocumentSnapshotPayload = {
      version: 1,
      documentId: 'd1',
      title: '新标题',
      blocks: [makeBlock('b1', '新第一段', 'a00000'), makeBlock('b2', '未改动段落', 'a00001')],
      entityTags: [],
      entityTagValues: [],
      blockAssets: [],
    }

    const prevSnap: DocumentSnapshotRecord = {
      id: 's0',
      document_id: 'd1',
      created_at: 1_000_000,
      trigger: 'auto',
      label: null,
      summary: '初始版本',
      stats: { added: 2, deleted: 0, modified: 0, unchanged: 0, blockCount: 2 },
      content_hash: 'h0',
      payload: prevPayload,
    }
    const snapshot: DocumentSnapshotRecord = {
      id: 's1',
      document_id: 'd1',
      created_at: 2_000_000,
      trigger: 'manual',
      label: '手动存档',
      summary: '改了 1 处文字',
      stats: { added: 0, deleted: 0, modified: 1, unchanged: 1, blockCount: 2 },
      content_hash: 'h1',
      payload: currSnapPayload,
    }

    render(
      <SnapshotDiffModal
        open
        onOpenChange={vi.fn()}
        snapshot={snapshot}
        previousSnapshot={prevSnap}
        livePayload={prevPayload}
        tagNames={{}}
        onInsertBlock={onInsertBlock}
        onRestoreDocument={onRestoreDocument}
      />
    )

    expect(screen.getByTestId('snapshot-diff-modal')).toBeInTheDocument()
    expect(screen.getByText(/展开 1 个未改动块/)).toBeInTheDocument()

    // Copy single box
    fireEvent.click(screen.getByTestId('copy-snapshot-block-b1'))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('新第一段'))

    // Insert single box
    fireEvent.click(screen.getByTestId('insert-snapshot-block-b1'))
    await waitFor(() => expect(onInsertBlock).toHaveBeenCalledWith('s1', 'b1'))

    // Switch to full preview
    fireEvent.click(screen.getByTestId('preview-mode-btn'))
    expect(screen.getByTestId('preview-block-b2')).toBeInTheDocument()

    // Switch back to diff & compare against current
    fireEvent.click(screen.getByTestId('diff-mode-btn'))
    fireEvent.click(screen.getByTestId('compare-current-btn'))
    expect(screen.getByTestId('diff-block-b1')).toBeInTheDocument()

    // Confirm restore flow
    fireEvent.click(screen.getByTestId('restore-full-snapshot-btn'))
    expect(screen.getByTestId('confirm-restore-dialog')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('confirm-restore-submit-btn'))
    await waitFor(() => expect(onRestoreDocument).toHaveBeenCalledWith('s1'))
  })
})
