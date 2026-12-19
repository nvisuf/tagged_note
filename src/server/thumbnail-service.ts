import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import type { AssetRepository } from '../db/repositories/asset-repo'
import type { Asset } from '../types/domain'

export type ThumbnailTier = 320 | 640

export interface ThumbnailResult {
  absThumbPath: string
  relThumbPath: string
  mimeType: 'image/webp'
  cacheHit: boolean
}

const SKIP_THUMBNAIL_EXTS = new Set(['svg', 'ico'])
const DEFAULT_MAX_CONCURRENCY = 4

export function resolveThumbTier(requestedWidth?: number): ThumbnailTier {
  if (typeof requestedWidth === 'number' && Number.isFinite(requestedWidth) && requestedWidth <= 320) {
    return 320
  }
  return 640
}

function getBucketFromAssetId(assetId: string): string {
  const clean = assetId.replace(/[^a-zA-Z0-9_-]/g, '')
  if (clean.length >= 2) {
    return clean.slice(-2).toLowerCase()
  }
  return '00'
}

export class ThumbnailService {
  private readonly thumbsRootDir: string
  private readonly inFlight = new Map<string, Promise<ThumbnailResult | null>>()
  private readonly waitQueue: Array<() => void> = []
  private activeWorkers = 0

  constructor(
    private readonly dataDir: string,
    private readonly assetRepo: AssetRepository,
    private readonly maxConcurrency = DEFAULT_MAX_CONCURRENCY
  ) {
    this.thumbsRootDir = path.join(this.dataDir, 'thumbnails')
  }

  getThumbnailPaths(assetId: string, tier: ThumbnailTier): { absThumbPath: string; relThumbPath: string } {
    const safeId = assetId.replace(/[^a-zA-Z0-9._-]/g, '_')
    const bucket = getBucketFromAssetId(safeId)
    const fileName = `${safeId}_w${tier}.webp`
    const relThumbPath = path.posix.join('thumbnails', bucket, fileName)
    const absThumbPath = path.join(this.thumbsRootDir, bucket, fileName)
    return { absThumbPath, relThumbPath }
  }

  invalidateAssetThumbnails(assetId: string): void {
    for (const tier of [320, 640] as const) {
      const { absThumbPath } = this.getThumbnailPaths(assetId, tier)
      try {
        if (fs.existsSync(absThumbPath)) {
          fs.unlinkSync(absThumbPath)
        }
      } catch {
        // Ignore cleanup failure
      }
    }
  }

  private async withWorkerSlot<T>(task: () => Promise<T>): Promise<T> {
    if (this.activeWorkers >= this.maxConcurrency) {
      await new Promise<void>((resolve) => {
        this.waitQueue.push(resolve)
      })
    }
    this.activeWorkers++
    try {
      return await task()
    } finally {
      this.activeWorkers--
      const next = this.waitQueue.shift()
      if (next) next()
    }
  }

  async getOrCreateThumbnail(params: {
    asset: Asset
    absPath: string
    requestedWidth?: number
  }): Promise<ThumbnailResult | null> {
    const { asset, absPath, requestedWidth } = params
    const ext = (asset.ext || path.extname(absPath).slice(1)).toLowerCase()
    if (asset.asset_kind !== 'image' || SKIP_THUMBNAIL_EXTS.has(ext)) {
      return null
    }

    let sourceStat: fs.Stats
    try {
      sourceStat = fs.statSync(absPath)
      if (!sourceStat.isFile()) return null
    } catch {
      return null
    }

    const tier = resolveThumbTier(requestedWidth)
    const { absThumbPath, relThumbPath } = this.getThumbnailPaths(asset.id, tier)

    try {
      if (fs.existsSync(absThumbPath)) {
        const thumbStat = fs.statSync(absThumbPath)
        if (thumbStat.isFile() && thumbStat.size > 0 && thumbStat.mtimeMs >= sourceStat.mtimeMs) {
          if (asset.thumb_path !== relThumbPath || asset.preview_status !== 'ready') {
            this.assetRepo.updateAsset(asset.id, {
              thumb_path: relThumbPath,
              preview_status: 'ready',
            })
          }
          return {
            absThumbPath,
            relThumbPath,
            mimeType: 'image/webp',
            cacheHit: true,
          }
        }
      }
    } catch {
      // Cache check failed; fall through to regenerate
    }

    const key = `${asset.id}:${tier}:${Math.floor(sourceStat.mtimeMs)}`
    const existingPromise = this.inFlight.get(key)
    if (existingPromise) {
      return existingPromise
    }

    const promise = this.withWorkerSlot(() =>
      this.generateThumbnail(asset, absPath, tier, absThumbPath, relThumbPath)
    ).finally(() => {
      if (this.inFlight.get(key) === promise) {
        this.inFlight.delete(key)
      }
    })

    this.inFlight.set(key, promise)
    return promise
  }

  private async generateThumbnail(
    asset: Asset,
    absPath: string,
    tier: ThumbnailTier,
    absThumbPath: string,
    relThumbPath: string
  ): Promise<ThumbnailResult | null> {
    const thumbDir = path.dirname(absThumbPath)
    const tmpPath = `${absThumbPath}.${process.pid}.${Date.now()}.tmp`

    try {
      await fs.promises.mkdir(thumbDir, { recursive: true })

      // Read into Buffer first so libvips never keeps a Windows file lock on the source image
      const inputBuf = await fs.promises.readFile(absPath)
      const meta = await sharp(inputBuf, { failOn: 'none', animated: false }).metadata()

      let origWidth = meta.width ?? 0
      let origHeight = meta.height ?? 0
      if (meta.orientation && meta.orientation >= 5 && meta.orientation <= 8 && origWidth && origHeight) {
        const swap = origWidth
        origWidth = origHeight
        origHeight = swap
      }

      const webpBuf = await sharp(inputBuf, { failOn: 'none', animated: false })
        .rotate()
        .resize({
          width: tier,
          height: tier,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .webp({ quality: 80 })
        .toBuffer()

      await fs.promises.writeFile(tmpPath, webpBuf)
      await fs.promises.rename(tmpPath, absThumbPath)

      let parsedMeta: Record<string, unknown> = {}
      try {
        const raw = JSON.parse(asset.meta_json || '{}')
        if (raw && typeof raw === 'object') parsedMeta = { ...raw }
      } catch {
        parsedMeta = {}
      }

      if (
        origWidth > 0 &&
        origHeight > 0 &&
        (!(typeof parsedMeta.width === 'number' && parsedMeta.width > 0) ||
          !(typeof parsedMeta.height === 'number' && parsedMeta.height > 0))
      ) {
        parsedMeta.width = origWidth
        parsedMeta.height = origHeight
      }

      this.assetRepo.updateAsset(asset.id, {
        thumb_path: relThumbPath,
        preview_status: 'ready',
        meta_json: JSON.stringify(parsedMeta),
      })

      return {
        absThumbPath,
        relThumbPath,
        mimeType: 'image/webp',
        cacheHit: false,
      }
    } catch {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath)
      } catch {
        // Ignore temp file cleanup failure
      }
      this.assetRepo.updateAsset(asset.id, { preview_status: 'failed' })
      return null
    }
  }
}
