import { describe, it, expect } from 'vitest'
import type { DatabaseCardDisplayOptions } from '../../store/useAppStore'
import type { Asset } from '../../types/domain'
import {
  computeVirtualLayout,
  findIntersectingVirtualItems,
  getVisibleVirtualItems,
  LIST_ROW_GAP,
  LIST_ROW_HEIGHT,
  NON_IMAGE_MASONRY_MEDIA_HEIGHT,
} from './virtual-layout'

const DEFAULT_DISPLAY_OPTIONS: DatabaseCardDisplayOptions = {
  showName: false,
  showDimensions: false,
  showTags: false,
  showRating: false,
  showAnnotation: false,
}

function makeAsset(index: number, overrides: Partial<Asset> = {}): Asset {
  return {
    id: `asset_${index}`,
    root_id: 'root_1',
    folder_id: 'folder_1',
    relative_path: `img_${index}.png`,
    fs_file_id: null,
    quick_hash: null,
    sha256: null,
    original_name: `img_${index}.png`,
    ext: 'png',
    mime_type: 'image/png',
    asset_kind: 'image',
    size_bytes: 1024,
    thumb_path: null,
    preview_status: 'ready',
    rating: 0,
    annotation: '',
    source_url: null,
    meta_json: JSON.stringify({
      width: 1000,
      height: index % 3 === 0 ? 1500 : index % 3 === 1 ? 600 : 1000,
    }),
    missing_at: null,
    deleted_at: null,
    created_at: 1000 + index,
    updated_at: 1000 + index,
    ...overrides,
  }
}

describe('virtual-layout', () => {
  it('computes non-overlapping masonry layout for 5000 mixed items and slices small visible windows', () => {
    const assets: Asset[] = Array.from({ length: 5000 }, (_, i) => {
      if (i % 50 === 0) {
        return makeAsset(i, { ext: 'pdf', asset_kind: 'document', mime_type: 'application/pdf', meta_json: '{}' })
      }
      return makeAsset(i)
    })

    const gap = 10
    const result = computeVirtualLayout({
      assets,
      viewMode: 'masonry',
      containerWidth: 1000,
      zoomSize: 200,
      gap,
      displayOptions: DEFAULT_DISPLAY_OPTIONS,
    })

    expect(result.items).toHaveLength(5000)
    expect(result.colCount).toBe(4)
    expect(result.totalHeight).toBeGreaterThan(100000)

    // Verify no overlap inside any column
    const byCol = new Map<number, typeof result.items>()
    for (const item of result.items) {
      const col = Math.round(item.left / (result.colWidth + gap))
      const list = byCol.get(col) ?? []
      list.push(item)
      byCol.set(col, list)
    }
    for (const colItems of byCol.values()) {
      for (let i = 1; i < colItems.length; i++) {
        const prev = colItems[i - 1]
        const curr = colItems[i]
        expect(curr.top).toBeGreaterThanOrEqual(prev.top + prev.height + gap - 0.01)
      }
    }

    // Non-image item height check
    expect(result.items[0].mediaHeight).toBe(NON_IMAGE_MASONRY_MEDIA_HEIGHT)

    // Visible slice at top and mid-scroll should only mount a tiny fraction of 5,000 items
    const topSlice = getVisibleVirtualItems(result.items, 0, 800, 400)
    expect(topSlice.length).toBeGreaterThan(0)
    expect(topSlice.length).toBeLessThan(100)

    const midSlice = getVisibleVirtualItems(result.items, 10000, 800, 400)
    expect(midSlice.length).toBeGreaterThan(0)
    expect(midSlice.length).toBeLessThan(100)
    expect(midSlice[0].index).toBeGreaterThan(0)
  })

  it('computes uniform grid layout with display options footer height', () => {
    const assets = Array.from({ length: 10 }, (_, i) => makeAsset(i))
    const base = computeVirtualLayout({
      assets,
      viewMode: 'grid',
      containerWidth: 830,
      zoomSize: 200,
      gap: 10,
      displayOptions: DEFAULT_DISPLAY_OPTIONS,
    })

    const withMeta = computeVirtualLayout({
      assets,
      viewMode: 'grid',
      containerWidth: 830,
      zoomSize: 200,
      gap: 10,
      displayOptions: {
        showName: true,
        showDimensions: true,
        showTags: true,
        showRating: true,
        showAnnotation: true,
      },
    })

    expect(base.colCount).toBe(4)
    expect(base.items[0].height).toBe(base.items[0].mediaHeight)
    expect(withMeta.items[0].height).toBeGreaterThan(base.items[0].height)
    expect(withMeta.items[4].top).toBe(withMeta.items[0].height + 10)
  })

  it('computes exact list layout rows and total height', () => {
    const assets = Array.from({ length: 200 }, (_, i) => makeAsset(i))
    const result = computeVirtualLayout({
      assets,
      viewMode: 'list',
      containerWidth: 900,
      zoomSize: 80,
      gap: 10,
      displayOptions: DEFAULT_DISPLAY_OPTIONS,
    })

    expect(result.colCount).toBe(1)
    expect(result.items[0].height).toBe(LIST_ROW_HEIGHT)
    expect(result.items[1].top).toBe(LIST_ROW_HEIGHT + LIST_ROW_GAP)
    expect(result.totalHeight).toBe(200 * (LIST_ROW_HEIGHT + LIST_ROW_GAP) - LIST_ROW_GAP)

    const slice = getVisibleVirtualItems(result.items, 1000, 400, 100)
    expect(slice.length).toBeGreaterThan(5)
    expect(slice.length).toBeLessThan(30)
  })

  it('intersects lasso rectangle accurately against computed layout coordinates', () => {
    const assets = Array.from({ length: 12 }, (_, i) => makeAsset(i))
    const result = computeVirtualLayout({
      assets,
      viewMode: 'grid',
      containerWidth: 830,
      zoomSize: 200,
      gap: 10,
      displayOptions: DEFAULT_DISPLAY_OPTIONS,
    })

    // First two columns in row 0
    const hits = findIntersectingVirtualItems(result.items, {
      left: 10,
      top: 10,
      right: 250,
      bottom: 50,
    })
    expect(hits).toEqual(['asset_0', 'asset_1'])

    // Deep scroll intersection (row 2)
    const row2Top = result.items[8].top
    const deepHits = findIntersectingVirtualItems(result.items, {
      left: result.items[9].left + 5,
      top: row2Top + 5,
      right: result.items[10].left + 5,
      bottom: row2Top + 20,
    })
    expect(deepHits).toEqual(['asset_9', 'asset_10'])
  })
})
