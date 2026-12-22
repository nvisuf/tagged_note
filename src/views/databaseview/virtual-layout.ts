import type { DatabaseCardDisplayOptions } from '../../store/useAppStore'
import type { Asset, Tag } from '../../types/domain'
import { BROWSER_IMAGE_EXTS } from '../../services/asset-media-url'
import { getAssetDimensions } from './database-utils'

export const VIRTUAL_OVERSCAN_PX = 600
export const LIST_ROW_HEIGHT = 40
export const LIST_ROW_GAP = 2
export const NON_IMAGE_MASONRY_MEDIA_HEIGHT = 112

export interface VirtualLayoutItem {
  asset: Asset
  index: number
  left: number
  top: number
  width: number
  height: number
  mediaHeight: number
}

export interface VirtualLayoutResult {
  items: VirtualLayoutItem[]
  totalHeight: number
  colCount: number
  colWidth: number
}

export interface VirtualRect {
  left: number
  top: number
  right: number
  bottom: number
}

export interface ComputeVirtualLayoutParams {
  assets: Asset[]
  viewMode: 'masonry' | 'grid' | 'list'
  containerWidth: number
  zoomSize: number
  gap: number
  displayOptions: DatabaseCardDisplayOptions
  liveDimensionsMap?: Record<string, { width: number; height: number }>
  assetTagsMap?: Record<string, Tag[]>
}

/**
 * Estimates footer metadata overlay height so card bounding boxes stay synchronized
 * with enabled display fields without waiting for DOM measurement.
 */
export function estimateCardFooterHeight(
  displayOptions: DatabaseCardDisplayOptions,
  options?: { uniform?: boolean; asset?: Asset; tagCount?: number }
): number {
  const { showName, showDimensions, showTags, showRating, showAnnotation } = displayOptions
  if (!showName && !showDimensions && !showTags && !showRating && !showAnnotation) {
    return 0
  }

  const uniform = options?.uniform ?? false
  const asset = options?.asset
  const tagCount = options?.tagCount ?? 0

  // Base padding (py-1.5 = 12px) + top border (1px)
  let height = 13

  if (uniform) {
    if (showName || showRating) height += 18
  } else if (showName || (showRating && (asset?.rating ?? 0) > 0)) {
    height += 18
  }

  if (showDimensions) {
    height += 16
  }

  if (showTags && (uniform || tagCount > 0)) {
    height += 22
  }

  if (showAnnotation && (uniform || Boolean(asset?.annotation))) {
    height += 30
  }

  return height
}

/**
 * Computes exact virtualized coordinates `(left, top, width, height)` for all assets
 * in masonry, grid, or list mode.
 */
export function computeVirtualLayout(params: ComputeVirtualLayoutParams): VirtualLayoutResult {
  const {
    assets,
    viewMode,
    containerWidth,
    zoomSize,
    gap,
    displayOptions,
    liveDimensionsMap,
    assetTagsMap,
  } = params

  const innerWidth = Math.max(240, containerWidth)
  if (assets.length === 0) {
    return { items: [], totalHeight: 0, colCount: 1, colWidth: innerWidth }
  }

  if (viewMode === 'list') {
    const step = LIST_ROW_HEIGHT + LIST_ROW_GAP
    const items: VirtualLayoutItem[] = assets.map((asset, index) => ({
      asset,
      index,
      left: 0,
      top: index * step,
      width: innerWidth,
      height: LIST_ROW_HEIGHT,
      mediaHeight: LIST_ROW_HEIGHT,
    }))
    return {
      items,
      totalHeight: assets.length * step - LIST_ROW_GAP,
      colCount: 1,
      colWidth: innerWidth,
    }
  }

  const colCount = Math.max(1, Math.floor((innerWidth + gap) / (zoomSize + gap)))
  const colWidth = (innerWidth - (colCount - 1) * gap) / colCount

  if (viewMode === 'grid') {
    const mediaHeight = Math.round(colWidth)
    const footerHeight = estimateCardFooterHeight(displayOptions, { uniform: true })
    const rowHeight = mediaHeight + footerHeight
    const items: VirtualLayoutItem[] = assets.map((asset, index) => {
      const row = Math.floor(index / colCount)
      const col = index % colCount
      return {
        asset,
        index,
        left: col * (colWidth + gap),
        top: row * (rowHeight + gap),
        width: colWidth,
        height: rowHeight,
        mediaHeight,
      }
    })
    const rowCount = Math.ceil(assets.length / colCount)
    const totalHeight = rowCount * rowHeight + Math.max(0, rowCount - 1) * gap
    return { items, totalHeight, colCount, colWidth }
  }

  // Horizontal-flow masonry: place each item in the shortest column
  const colBottoms = new Array<number>(colCount).fill(0)
  const items: VirtualLayoutItem[] = new Array<VirtualLayoutItem>(assets.length)

  for (let index = 0; index < assets.length; index++) {
    const asset = assets[index]
    let minCol = 0
    for (let c = 1; c < colCount; c++) {
      if (colBottoms[c] < colBottoms[minCol]) minCol = c
    }

    const isImg = !asset.missing_at && BROWSER_IMAGE_EXTS.has((asset.ext || '').toLowerCase())
    let mediaHeight = NON_IMAGE_MASONRY_MEDIA_HEIGHT
    if (isImg) {
      const dims = getAssetDimensions(asset, liveDimensionsMap)
      if (dims && dims.width > 0 && dims.height > 0) {
        const ratio = Math.min(2.8, Math.max(0.35, dims.height / dims.width))
        mediaHeight = Math.max(48, Math.round(colWidth * ratio))
      } else {
        mediaHeight = Math.round(colWidth * 0.85)
      }
    }

    const tagCount = assetTagsMap?.[asset.id]?.length ?? 0
    const footerHeight = estimateCardFooterHeight(displayOptions, {
      uniform: false,
      asset,
      tagCount,
    })
    const height = mediaHeight + footerHeight
    const top = colBottoms[minCol]
    const left = minCol * (colWidth + gap)

    items[index] = {
      asset,
      index,
      left,
      top,
      width: colWidth,
      height,
      mediaHeight,
    }
    colBottoms[minCol] = top + height + gap
  }

  const totalHeight = Math.max(0, Math.max(...colBottoms) - gap)
  return { items, totalHeight, colCount, colWidth }
}

/**
 * Filters precomputed layout items to only those overlapping the viewport + overscan band.
 */
export function getVisibleVirtualItems(
  items: VirtualLayoutItem[],
  scrollTop: number,
  viewportHeight: number,
  overscanPx = VIRTUAL_OVERSCAN_PX
): VirtualLayoutItem[] {
  const minY = Math.max(0, scrollTop - overscanPx)
  const maxY = scrollTop + Math.max(viewportHeight, 1) + overscanPx
  const visible: VirtualLayoutItem[] = []
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    if (item.top + item.height >= minY && item.top <= maxY) {
      visible.push(item)
    }
  }
  return visible
}

/**
 * Returns asset IDs whose layout rectangles intersect the given content-space rectangle.
 */
export function findIntersectingVirtualItems(
  items: VirtualLayoutItem[],
  rect: VirtualRect
): string[] {
  const hits: string[] = []
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    const intersects = !(
      item.left + item.width < rect.left ||
      item.left > rect.right ||
      item.top + item.height < rect.top ||
      item.top > rect.bottom
    )
    if (intersects) hits.push(item.asset.id)
  }
  return hits
}
