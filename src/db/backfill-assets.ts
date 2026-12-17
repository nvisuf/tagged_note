import type { DatabaseAdapter } from './adapter'
import { DEFAULT_STORAGE_ROOT_ID } from './migrations'
import { AssetRepository } from './repositories/asset-repo'
import type { BlockAssetRole } from '../types/domain'

export interface ExtractedAssetRef {
  src: string
  relativePath: string
  originalName: string
  ext: string
  mimeType: string
  sha256: string | null
  role: BlockAssetRole
}

export interface BackfillAssetsResult {
  scannedBlocks: number
  createdAssets: number
  linkedBlockAssets: number
}

const EXT_TO_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
}

function parseLocalAssetSrc(src: string): Omit<ExtractedAssetRef, 'role'> | null {
  const cleanSrc = src.split(/[?#]/)[0].trim()
  if (!cleanSrc.startsWith('/api/assets/') && !cleanSrc.startsWith('/assets/')) {
    return null
  }

  const relativePath = cleanSrc.startsWith('/api/assets/')
    ? cleanSrc.slice('/api/'.length)
    : cleanSrc.slice(1)

  if (!relativePath) return null

  const rawFilename = relativePath.split('/').pop() || relativePath
  let originalName = rawFilename
  try {
    originalName = decodeURIComponent(rawFilename)
  } catch {
    originalName = rawFilename
  }

  const dotIdx = originalName.lastIndexOf('.')
  const rawExt = dotIdx !== -1 ? originalName.slice(dotIdx + 1).toLowerCase() : ''
  const ext = /^[a-z0-9]{1,8}$/.test(rawExt) ? (rawExt === 'jpeg' ? 'jpg' : rawExt) : 'bin'
  const mimeType = EXT_TO_MIME[ext] || 'application/octet-stream'

  const hashMatch = originalName.match(/^([a-f0-9]{64})\.[a-z0-9]+$/i)
  const sha256 = hashMatch ? hashMatch[1].toLowerCase() : null

  return {
    src: cleanSrc,
    relativePath,
    originalName,
    ext,
    mimeType,
    sha256,
  }
}

export function extractAssetRefsFromContentJson(contentJson: string): ExtractedAssetRef[] {
  if (!contentJson || (!contentJson.includes('/assets/'))) {
    return []
  }

  let parsed: any
  try {
    parsed = JSON.parse(contentJson)
  } catch {
    return []
  }

  const refs: ExtractedAssetRef[] = []
  const seen = new Set<string>()

  const visit = (node: any) => {
    if (!node || typeof node !== 'object') return

    if ((node.type === 'image' || node.type === 'inlineImage') && typeof node.attrs?.src === 'string') {
      const parsedSrc = parseLocalAssetSrc(node.attrs.src)
      if (parsedSrc) {
        const role: BlockAssetRole = node.type === 'inlineImage' ? 'inline' : 'embed'
        const dedupeKey = `${parsedSrc.relativePath}::${role}`
        if (!seen.has(dedupeKey)) {
          seen.add(dedupeKey)
          refs.push({ ...parsedSrc, role })
        }
      }
    }

    if (Array.isArray(node.content)) {
      for (const child of node.content) {
        visit(child)
      }
    }
  }

  visit(parsed)
  return refs
}

/**
 * Idempotently backfills `assets` and `block_assets` records for existing `/api/assets/...`
 * and `/assets/...` image references inside `blocks.content_json`.
 */
export function backfillBlockAssetsInDatabase(
  adapter: DatabaseAdapter,
  assetRepo?: AssetRepository
): BackfillAssetsResult {
  const repo = assetRepo ?? new AssetRepository(adapter)
  const rows = adapter.query<{ id: string; content_json: string }>(
    `SELECT id, content_json FROM blocks WHERE content_json LIKE '%/assets/%'`
  )

  let scannedBlocks = 0
  let createdAssets = 0
  let linkedBlockAssets = 0

  for (const row of rows) {
    const refs = extractAssetRefsFromContentJson(row.content_json)
    if (refs.length === 0) continue

    scannedBlocks += 1
    for (const ref of refs) {
      const { asset, created } = repo.upsertAssetByPath({
        root_id: DEFAULT_STORAGE_ROOT_ID,
        relative_path: ref.relativePath,
        sha256: ref.sha256,
        original_name: ref.originalName,
        ext: ref.ext,
        mime_type: ref.mimeType,
        asset_kind: 'image',
        preview_status: 'ready',
      })
      if (created) {
        createdAssets += 1
      }

      const existingLink = adapter.queryOne<{ cnt: number }>(
        `SELECT COUNT(*) as cnt FROM block_assets WHERE block_id = ? AND asset_id = ? AND role = ?`,
        [row.id, asset.id, ref.role]
      )
      if (!existingLink || existingLink.cnt === 0) {
        adapter.execute(
          `INSERT OR IGNORE INTO block_assets (block_id, asset_id, role, created_at) VALUES (?, ?, ?, ?)`,
          [row.id, asset.id, ref.role, Date.now()]
        )
        linkedBlockAssets += 1
      }
    }
  }

  return { scannedBlocks, createdAssets, linkedBlockAssets }
}
