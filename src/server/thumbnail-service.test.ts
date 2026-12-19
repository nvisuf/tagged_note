import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { afterEach, describe, expect, it } from 'vitest'

sharp.cache(false)
import { ThumbnailService, resolveThumbTier } from './thumbnail-service'
import { createSqliteAdapter } from '../db/sqlite-adapter'
import { AssetRepository } from '../db/repositories/asset-repo'
import { DEFAULT_STORAGE_ROOT_ID } from '../db/migrations'
import { getAssetOriginalUrl, getAssetPreviewUrl } from '../views/databaseview/asset-media-url'

describe('ThumbnailService & Zoom-Aware Preview URLs', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    for (const dir of tempDirs) {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
    }
    tempDirs.length = 0
  })

  const makeTmpDir = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tn-thumbs-'))
    tempDirs.push(dir)
    return dir
  }

  it('generates WebP thumbnails in data/thumbnails, caches hits, deduplicates concurrent calls, and records original dimensions', async () => {
    const rootDir = makeTmpDir()
    const dataDir = path.join(rootDir, 'data')
    const srcPath = path.join(rootDir, 'artwork.png')

    // Create a 1200x800 PNG via sharp buffer (avoiding Windows libvips file handles)
    const pngBuf = await sharp({
      create: {
        width: 1200,
        height: 800,
        channels: 3,
        background: { r: 60, g: 140, b: 220 },
      },
    })
      .png()
      .toBuffer()
    fs.writeFileSync(srcPath, pngBuf)

    const db = await createSqliteAdapter({ inMemory: true })
    const assetRepo = new AssetRepository(db)
    const thumbService = new ThumbnailService(dataDir, assetRepo)

    const asset = assetRepo.createAsset({
      id: 'asset_thumb_01',
      root_id: DEFAULT_STORAGE_ROOT_ID,
      relative_path: 'artwork.png',
      original_name: 'artwork.png',
      ext: 'png',
      mime_type: 'image/png',
      asset_kind: 'image',
      updated_at: 123456,
    })

    // Concurrent calls for the same uncached asset deduplicate and produce a 320px-wide WebP
    const [r1, r2] = await Promise.all([
      thumbService.getOrCreateThumbnail({ asset, absPath: srcPath, requestedWidth: 200 }),
      thumbService.getOrCreateThumbnail({ asset, absPath: srcPath, requestedWidth: 320 }),
    ])

    expect(r1).not.toBeNull()
    expect(r2).not.toBeNull()
    expect(r1?.absThumbPath).toBe(r2?.absThumbPath)
    expect(fs.existsSync(r1!.absThumbPath)).toBe(true)

    const thumbMeta = await sharp(fs.readFileSync(r1!.absThumbPath)).metadata()
    expect(thumbMeta.format).toBe('webp')
    expect(thumbMeta.width).toBe(320)
    expect(thumbMeta.height).toBe(213)

    // SQLite asset updated with thumb_path, ready status, original 1200x800 dimensions, and preserved updated_at
    const updatedAsset = assetRepo.getAsset(asset.id)
    expect(updatedAsset?.preview_status).toBe('ready')
    expect(updatedAsset?.thumb_path).toContain('thumbnails/')
    expect(updatedAsset?.updated_at).toBe(123456)
    expect(JSON.parse(updatedAsset!.meta_json)).toMatchObject({ width: 1200, height: 800 })

    // Subsequent call hits disk cache
    const cached = await thumbService.getOrCreateThumbnail({
      asset: updatedAsset!,
      absPath: srcPath,
      requestedWidth: 320,
    })
    expect(cached?.cacheHit).toBe(true)

    // Modifying source file with newer mtime invalidates cache and regenerates
    const futureTime = new Date(Date.now() + 60_000)
    const updatedPngBuf = await sharp({
      create: {
        width: 1000,
        height: 500,
        channels: 3,
        background: { r: 220, g: 80, b: 80 },
      },
    })
      .png()
      .toBuffer()
    fs.writeFileSync(srcPath, updatedPngBuf)
    fs.utimesSync(srcPath, futureTime, futureTime)

    const regenerated = await thumbService.getOrCreateThumbnail({
      asset: updatedAsset!,
      absPath: srcPath,
      requestedWidth: 320,
    })
    expect(regenerated?.cacheHit).toBe(false)
    const regenMeta = await sharp(fs.readFileSync(regenerated!.absThumbPath)).metadata()
    expect(regenMeta.width).toBe(320)
    expect(regenMeta.height).toBe(160)
  })

  it('handles corrupt files gracefully and resolves tiered/original URLs by zoom size', async () => {
    const rootDir = makeTmpDir()
    const dataDir = path.join(rootDir, 'data')
    const badPath = path.join(rootDir, 'corrupt.jpg')
    fs.writeFileSync(badPath, Buffer.from('not-a-valid-image'))

    const db = await createSqliteAdapter({ inMemory: true })
    const assetRepo = new AssetRepository(db)
    const thumbService = new ThumbnailService(dataDir, assetRepo)

    const badAsset = assetRepo.createAsset({
      id: 'asset_bad_01',
      root_id: DEFAULT_STORAGE_ROOT_ID,
      relative_path: 'corrupt.jpg',
      original_name: 'corrupt.jpg',
      ext: 'jpg',
      mime_type: 'image/jpeg',
      asset_kind: 'image',
    })

    const res = await thumbService.getOrCreateThumbnail({
      asset: badAsset,
      absPath: badPath,
      requestedWidth: 320,
    })
    expect(res).toBeNull()
    expect(assetRepo.getAsset(badAsset.id)?.preview_status).toBe('failed')

    // URL resolution logic
    expect(resolveThumbTier(180)).toBe(320)
    expect(resolveThumbTier(480)).toBe(640)

    const sample = { id: 'a1', ext: 'png', asset_kind: 'image' as const, updated_at: 99 }
    expect(getAssetPreviewUrl(sample, 180)).toEqual({
      url: '/api/fs-thumb?assetId=a1&w=320&v=99',
      isThumbnail: true,
    })
    expect(getAssetPreviewUrl(sample, 280)).toEqual({
      url: '/api/fs-thumb?assetId=a1&w=640&v=99',
      isThumbnail: true,
    })
    expect(getAssetPreviewUrl(sample, 400)).toEqual({
      url: getAssetOriginalUrl(sample),
      isThumbnail: false,
    })
  })
})
