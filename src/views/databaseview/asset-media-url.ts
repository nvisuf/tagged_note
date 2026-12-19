import type { Asset } from '../../types/domain'

export const BROWSER_IMAGE_EXTS = new Set([
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'svg',
  'avif',
  'bmp',
  'ico',
  'tif',
  'tiff',
  'heic',
  'heif',
])

const THUMBNAIL_SKIP_EXTS = new Set(['svg', 'ico'])
export const ORIGINAL_ZOOM_THRESHOLD_PX = 360

export function getAssetOriginalUrl(asset: Pick<Asset, 'id' | 'updated_at'>): string {
  return `/api/fs-file?assetId=${encodeURIComponent(asset.id)}&v=${asset.updated_at}`
}

export function getAssetPreviewUrl(
  asset: Pick<Asset, 'id' | 'ext' | 'asset_kind' | 'updated_at'>,
  displayWidthPx: number,
  options?: { preferOriginalForGif?: boolean }
): { url: string; isThumbnail: boolean } {
  const ext = (asset.ext || '').toLowerCase()
  if (
    asset.asset_kind !== 'image' ||
    THUMBNAIL_SKIP_EXTS.has(ext) ||
    (options?.preferOriginalForGif && ext === 'gif') ||
    displayWidthPx > ORIGINAL_ZOOM_THRESHOLD_PX
  ) {
    return {
      url: getAssetOriginalUrl(asset),
      isThumbnail: false,
    }
  }

  const tier = displayWidthPx <= 200 ? 320 : 640
  return {
    url: `/api/fs-thumb?assetId=${encodeURIComponent(asset.id)}&w=${tier}&v=${asset.updated_at}`,
    isThumbnail: true,
  }
}
