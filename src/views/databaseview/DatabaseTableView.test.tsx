import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Asset, Document, EntityTagValue, Property, Tag } from '../../types/domain'
import {
  DatabaseTableView,
  formatEntityPropertyValue,
  type DatabaseTableRowItem,
} from './DatabaseTableView'

function makeAssetRow(index: number): DatabaseTableRowItem {
  const asset: Asset = {
    id: `asset_${index}`,
    root_id: 'root_1',
    folder_id: 'f_1',
    relative_path: `img_${index}.png`,
    fs_file_id: null,
    quick_hash: null,
    sha256: null,
    original_name: `img_${index}.png`,
    ext: 'png',
    mime_type: 'image/png',
    asset_kind: 'image',
    size_bytes: 2048 + index,
    thumb_path: null,
    preview_status: 'ready',
    rating: (index % 10) + 1,
    annotation: `memo-${index}`,
    source_url: null,
    meta_json: JSON.stringify({ width: 1200, height: 800 }),
    missing_at: null,
    deleted_at: null,
    created_at: 1000 + index,
    updated_at: 2000 + index,
  }
  return {
    rowKey: `asset:${asset.id}`,
    entityType: 'asset',
    entityId: asset.id,
    asset,
    name: asset.original_name,
    folderName: 'Ref',
    extLabel: 'PNG',
    sizeBytes: asset.size_bytes,
    dimensionsText: '1200×800',
    rating: asset.rating,
    annotation: asset.annotation,
    updatedAt: asset.updated_at,
    createdAt: asset.created_at,
  }
}

function makeDocRow(id: string, title: string): DatabaseTableRowItem {
  const doc: Document = {
    id,
    title,
    folder_id: null,
    sort_order: 'a0',
    created_at: 5000,
    updated_at: 6000,
  }
  return {
    rowKey: `document:${doc.id}`,
    entityType: 'document',
    entityId: doc.id,
    document: doc,
    name: doc.title,
    folderName: '文档根目录',
    extLabel: 'DOC',
    sizeBytes: 0,
    dimensionsText: '',
    rating: 0,
    annotation: '',
    updatedAt: doc.updated_at,
    createdAt: doc.created_at,
  }
}

describe('DatabaseTableView', () => {
  it('formats dynamic tag property values (text, select, range, tag_ref) accurately', () => {
    const tagById = new Map<string, Tag>([
      ['tag_vergil', { id: 'tag_vergil', name: '维吉尔', created_at: 1, updated_at: 1 }],
    ])

    const textProp: Property = { id: 'p_text', name: '作者', type: 'text' }
    const selectProp: Property = { id: 'p_sel', name: '视角', type: 'select' }
    const rangeProp: Property = { id: 'p_rng', name: '年份', type: 'range' }
    const refProp: Property = { id: 'p_ref', name: '角色', type: 'tag_ref' }

    const vals: EntityTagValue[] = [
      {
        entity_type: 'asset',
        entity_id: 'a1',
        tag_id: 't1',
        property_id: 'p_text',
        val_json: JSON.stringify('Kojima'),
      },
      {
        entity_type: 'asset',
        entity_id: 'a1',
        tag_id: 't1',
        property_id: 'p_sel',
        val_json: JSON.stringify('仰视'),
      },
      {
        entity_type: 'asset',
        entity_id: 'a1',
        tag_id: 't1',
        property_id: 'p_rng',
        val_json: JSON.stringify({ min: 2019, max: 2024 }),
      },
      {
        entity_type: 'asset',
        entity_id: 'a1',
        tag_id: 't1',
        property_id: 'p_ref',
        val_json: JSON.stringify(['tag_vergil']),
      },
    ]

    expect(formatEntityPropertyValue(vals, textProp, tagById)).toBe('Kojima')
    expect(formatEntityPropertyValue(vals, selectProp, tagById)).toBe('仰视')
    expect(formatEntityPropertyValue(vals, rangeProp, tagById)).toBe('2019 ~ 2024')
    expect(formatEntityPropertyValue(vals, refProp, tagById)).toBe('维吉尔')
  })

  it('renders mixed asset/document rows, dynamic tag property columns, sorting, and virtualizes large tables', async () => {
    const assetRow = makeAssetRow(0)
    const docRow = makeDocRow('doc_1', '构图研究笔记')
    const prop: Property = { id: 'prop_artist', name: '画师', type: 'text' }
    const onSortChange = vi.fn()
    const onRowDoubleClick = vi.fn()

    const { rerender } = render(
      <DatabaseTableView
        rows={[assetRow, docRow]}
        entityTagsMap={{
          'asset:asset_0': [{ id: 't1', name: '角色参考', created_at: 1, updated_at: 1 }],
        }}
        entityValuesMap={{
          'asset:asset_0': [
            {
              entity_type: 'asset',
              entity_id: 'asset_0',
              tag_id: 't1',
              property_id: 'prop_artist',
              val_json: JSON.stringify('Yoji Shinkawa'),
            },
          ],
        }}
        allTags={[{ id: 't1', name: '角色参考', created_at: 1, updated_at: 1 }]}
        allProperties={[prop]}
        visibleColumns={{ 'prop:prop_artist': true }}
        onToggleColumn={vi.fn()}
        sortBy="updated_at"
        sortOrder="desc"
        onSortChange={onSortChange}
        selectedRowKeys={new Set(['document:doc_1'])}
        onRowClick={vi.fn()}
        onRowDoubleClick={onRowDoubleClick}
        onRowContextMenu={vi.fn()}
        showEntityTypeColumnByDefault
      />
    )

    expect(screen.getByTestId('table-col-header-prop-prop_artist')).toHaveTextContent('画师')
    expect(screen.getByText('Yoji Shinkawa')).toBeDefined()
    expect(screen.getByText('角色参考')).toBeDefined()
    expect(screen.getByTestId('table-row-doc_1').getAttribute('data-selected')).toBe('true')

    fireEvent.doubleClick(screen.getByTestId('table-row-doc_1'))
    expect(onRowDoubleClick).toHaveBeenCalledWith(docRow)

    fireEvent.click(screen.getByTestId('table-sort-rating'))
    expect(onSortChange).toHaveBeenCalledWith('rating')

    // Virtualization on 300 rows mounts strictly fewer than 300 rows initially
    const manyRows = Array.from({ length: 300 }, (_, i) => makeAssetRow(i))
    rerender(
      <DatabaseTableView
        rows={manyRows}
        entityTagsMap={{}}
        entityValuesMap={{}}
        allTags={[]}
        allProperties={[]}
        visibleColumns={{}}
        onToggleColumn={vi.fn()}
        sortBy="updated_at"
        sortOrder="desc"
        onSortChange={onSortChange}
        selectedRowKeys={new Set()}
        onRowClick={vi.fn()}
        onRowDoubleClick={onRowDoubleClick}
        onRowContextMenu={vi.fn()}
      />
    )

    expect(screen.getByTestId('table-row-asset_0')).toBeDefined()
    expect(screen.queryByTestId('table-row-asset_299')).toBeNull()

    const scrollEl = screen.getByTestId('database-table-scroll')
    Object.defineProperty(scrollEl, 'scrollTop', { value: 10800, writable: true, configurable: true })
    fireEvent.scroll(scrollEl)

    await waitFor(() => {
      expect(screen.getByTestId('table-row-asset_299')).toBeDefined()
    })
    expect(screen.queryByTestId('table-row-asset_0')).toBeNull()
  })
})
