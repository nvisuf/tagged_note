import type { DatabaseAdapter } from './adapter'
import { uploadDataUrlImage, type UploadedImageAsset } from '../services/asset-storage'

export type DataUrlImageUploader = (dataUrl: string) => Promise<UploadedImageAsset | null>

export interface Base64MigrationResult {
  migratedImages: number
  updatedBlocks: number
}

interface BlockContentRow {
  id: string
  content_json: string
}

/**
 * Scan blocks containing inline `data:image/` Base64 strings, upload them to `/api/assets`,
 * rewrite `src` / `mediaId` in `content_json`, and run `VACUUM` to reclaim SQLite file size.
 */
export async function migrateBase64ImagesInDatabase(
  adapter: DatabaseAdapter,
  uploader: DataUrlImageUploader = uploadDataUrlImage
): Promise<Base64MigrationResult> {
  const rows = adapter.query<BlockContentRow>(
    "SELECT id, content_json FROM blocks WHERE content_json LIKE '%data:image/%'"
  )

  if (rows.length === 0) {
    return { migratedImages: 0, updatedBlocks: 0 }
  }

  const cache = new Map<string, UploadedImageAsset>()
  let migratedImages = 0
  let updatedBlocks = 0
  let aborted = false

  const migrateNode = async (node: any): Promise<boolean> => {
    if (!node || typeof node !== 'object' || aborted) return false

    let changed = false

    if (
      (node.type === 'image' || node.type === 'inlineImage') &&
      node.attrs &&
      typeof node.attrs.src === 'string' &&
      node.attrs.src.startsWith('data:image/')
    ) {
      const rawSrc = node.attrs.src
      let asset = cache.get(rawSrc)

      if (!asset) {
        const uploaded = await uploader(rawSrc)
        if (!uploaded) {
          if (migratedImages === 0 && updatedBlocks === 0) {
            aborted = true
          }
          return false
        }
        asset = uploaded
        cache.set(rawSrc, asset)
      }

      node.attrs.src = asset.src
      if (asset.mediaId) {
        node.attrs.mediaId = asset.mediaId
      }
      migratedImages += 1
      changed = true
    }

    if (Array.isArray(node.content)) {
      for (const child of node.content) {
        if (aborted) break
        const childChanged = await migrateNode(child)
        if (childChanged) changed = true
      }
    }

    return changed
  }

  for (const row of rows) {
    if (aborted) break

    let parsed: any
    try {
      parsed = JSON.parse(row.content_json)
    } catch {
      continue
    }

    const blockChanged = await migrateNode(parsed)
    if (aborted) {
      return { migratedImages: 0, updatedBlocks: 0 }
    }

    if (blockChanged) {
      adapter.execute('UPDATE blocks SET content_json = ? WHERE id = ?', [
        JSON.stringify(parsed),
        row.id,
      ])
      updatedBlocks += 1
    }
  }

  if (updatedBlocks > 0) {
    adapter.execute('VACUUM')
  }

  return { migratedImages, updatedBlocks }
}
