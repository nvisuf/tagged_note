import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { DEFAULT_STORAGE_ROOT_ID } from '../types/domain'
import type { Asset } from '../types/domain'
import { computeQuickHashFromBuffer } from './file-sync-service'
import { readImageDimensions } from './image-dimensions'
import type { NodeDbContext } from './node-db-service'

export interface IngestUploadedImageResult {
  asset: Asset
  matchedExisting: boolean
  url: string
  sha256: string
  quickHash: string
}

const QUICK_HASH_FULL_THRESHOLD = 65536 * 2

function sha256File(absPath: string): string {
  const buf = fs.readFileSync(absPath)
  return crypto.createHash('sha256').update(buf).digest('hex')
}

function sanitizeDisplayName(originalName: string | undefined, fallbackName: string): string {
  if (!originalName) return fallbackName
  const base = path
    .basename(originalName)
    .replace(/[/\\:*?"<>|\x00-\x1f]/g, '_')
    .trim()
  if (!base || base === '.' || base === '..') return fallbackName
  return base
}

/**
 * Ingests an uploaded or dropped image buffer into the local asset system:
 * 1. Matches byte-identical files already indexed in mounted roots or managed assets (`matchedExisting: true`)
 *    without duplicating files on disk.
 * 2. Otherwise writes to `targetFolderId` (if specified and online/valid) or `<dataDir>/assets/` under `root_local_managed`.
 */
export function ingestUploadedImageAsset(params: {
  buffer: Buffer
  ext: string
  mimeType: string
  originalName?: string
  sourceUrl?: string | null
  targetFolderId?: string | null
  dataDir: string
  ctx: Pick<NodeDbContext, 'assetRepo' | 'folderRepo' | 'storageRootRepo' | 'fileSync'>
}): IngestUploadedImageResult {
  const { buffer, ext, mimeType, originalName, sourceUrl, targetFolderId, dataDir, ctx } = params
  const sizeBytes = buffer.byteLength
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex')
  const quickHash = computeQuickHashFromBuffer(buffer)

  // 1. Deduplicate against existing mounted or managed assets via quickHash + sha256 confirmation
  const byQuickHash = ctx.assetRepo.findAssetsByQuickHash(quickHash, sizeBytes)
  const bySha256 = ctx.assetRepo.findAssetsBySha256(sha256)

  const seenIds = new Set<string>()
  const candidates: Asset[] = []
  for (const item of [...byQuickHash, ...bySha256]) {
    if (seenIds.has(item.id) || item.deleted_at || item.missing_at) continue
    seenIds.add(item.id)
    candidates.push(item)
  }

  // Prefer user-mounted disk roots over root_local_managed
  candidates.sort((a, b) => {
    const aMounted = a.root_id !== DEFAULT_STORAGE_ROOT_ID ? 0 : 1
    const bMounted = b.root_id !== DEFAULT_STORAGE_ROOT_ID ? 0 : 1
    if (aMounted !== bMounted) return aMounted - bMounted
    return b.updated_at - a.updated_at
  })

  for (const candidate of candidates) {
    let absPath: string
    try {
      absPath = ctx.fileSync.resolveAssetAbsPath(candidate.id).absPath
    } catch {
      continue
    }
    if (!fs.existsSync(absPath)) continue

    let matchedAsset = candidate
    if (candidate.sha256) {
      if (candidate.sha256.toLowerCase() !== sha256) continue
    } else if (sizeBytes <= QUICK_HASH_FULL_THRESHOLD) {
      // QuickHash hashed 100% of bytes for <=128KB files
      matchedAsset = ctx.assetRepo.updateAsset(candidate.id, { sha256 }) ?? candidate
    } else {
      let diskSha256 = ''
      try {
        diskSha256 = sha256File(absPath)
      } catch {
        continue
      }
      if (diskSha256 !== sha256) continue
      matchedAsset = ctx.assetRepo.updateAsset(candidate.id, { sha256 }) ?? candidate
    }

    if (sourceUrl && !matchedAsset.source_url) {
      matchedAsset = ctx.assetRepo.updateAsset(matchedAsset.id, { source_url: sourceUrl }) ?? matchedAsset
    }

    return {
      asset: matchedAsset,
      matchedExisting: true,
      url: `/api/fs-file?assetId=${encodeURIComponent(matchedAsset.id)}&v=${matchedAsset.updated_at}`,
      sha256,
      quickHash,
    }
  }

  // 2. Write into custom user-configured mounted folder if available
  if (targetFolderId && targetFolderId.trim()) {
    try {
      const folder = ctx.folderRepo.getFolder(targetFolderId.trim())
      if (folder && folder.root_id) {
        const createdAsset = ctx.fileSync.writeUploadedBufferToFolder({
          buffer,
          targetFolderId: folder.id,
          originalName,
          ext,
          mimeType,
          sha256,
          quickHash,
          sourceUrl: sourceUrl ?? null,
        })
        return {
          asset: createdAsset,
          matchedExisting: false,
          url: `/api/fs-file?assetId=${encodeURIComponent(createdAsset.id)}&v=${createdAsset.updated_at}`,
          sha256,
          quickHash,
        }
      }
    } catch (err) {
      console.warn(
        `Target editor upload folder ${targetFolderId} unavailable, falling back to managed assets:`,
        err
      )
    }
  }

  // 3. Default managed local storage: <dataDir>/assets/<sha256>.<ext>
  const cleanExt = (ext || 'png').replace(/^\.+/, '').toLowerCase() || 'png'
  const filename = `${sha256}.${cleanExt}`
  const assetsDir = path.join(path.resolve(dataDir), 'assets')
  const filePath = path.join(assetsDir, filename)

  if (!fs.existsSync(assetsDir)) {
    fs.mkdirSync(assetsDir, { recursive: true })
  }
  if (!fs.existsSync(filePath)) {
    const tmpPath = path.join(assetsDir, `${filename}.${process.pid}.${Date.now()}.tmp`)
    fs.writeFileSync(tmpPath, buffer)
    fs.renameSync(tmpPath, filePath)
  }

  const dims = readImageDimensions(filePath, cleanExt)
  const displayName = sanitizeDisplayName(originalName, filename)
  const { asset: upserted, created } = ctx.assetRepo.upsertAssetByPath({
    root_id: DEFAULT_STORAGE_ROOT_ID,
    folder_id: null,
    relative_path: `assets/${filename}`,
    quick_hash: quickHash,
    sha256,
    original_name: displayName,
    ext: cleanExt,
    mime_type: mimeType,
    asset_kind: 'image',
    size_bytes: sizeBytes,
    preview_status: 'ready',
    source_url: sourceUrl ?? null,
    meta_json: dims ? JSON.stringify(dims) : '{}',
  })

  let finalAsset = upserted
  if (!created) {
    const patch: Partial<Pick<Asset, 'quick_hash' | 'sha256' | 'size_bytes' | 'meta_json' | 'missing_at' | 'source_url'>> = {}
    if (!upserted.quick_hash) patch.quick_hash = quickHash
    if (!upserted.sha256) patch.sha256 = sha256
    if (!upserted.size_bytes) patch.size_bytes = sizeBytes
    if (upserted.missing_at) patch.missing_at = null
    if (sourceUrl && !upserted.source_url) patch.source_url = sourceUrl
    if (dims && (!upserted.meta_json || upserted.meta_json === '{}')) {
      patch.meta_json = JSON.stringify(dims)
    }
    if (Object.keys(patch).length > 0) {
      finalAsset = ctx.assetRepo.updateAsset(upserted.id, patch) ?? upserted
    }
  } else {
    ctx.fileSync.emitChange({ type: 'db_mutated', scope: 'assets' })
  }

  return {
    asset: finalAsset,
    matchedExisting: false,
    url: `/api/fs-file?assetId=${encodeURIComponent(finalAsset.id)}&v=${finalAsset.updated_at}`,
    sha256,
    quickHash,
  }
}
