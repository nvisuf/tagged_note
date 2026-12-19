import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readImageDimensions } from './image-dimensions'
import { createSqliteAdapter } from '../db/sqlite-adapter'
import { AssetRepository } from '../db/repositories/asset-repo'
import { FolderRepository } from '../db/repositories/folder-repo'
import { TagRepository } from '../db/repositories/tag-repo'
import { DEFAULT_STORAGE_ROOT_ID } from '../db/migrations'

describe('readImageDimensions & AssetRepository natural sort / tag inheritance', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    for (const dir of tempDirs) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
    tempDirs.length = 0
  })

  const makeTmpDir = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tn-img-dims-'))
    tempDirs.push(dir)
    return dir
  }

  it('parses PNG, GIF, BMP, WebP VP8L, JPEG SOF0, and SVG dimensions from headers', () => {
    const dir = makeTmpDir()

    // 1. PNG (320x240)
    const pngBuf = Buffer.alloc(24)
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(pngBuf, 0)
    pngBuf.write('IHDR', 12, 'ascii')
    pngBuf.writeUInt32BE(320, 16)
    pngBuf.writeUInt32BE(240, 20)
    const pngPath = path.join(dir, 'sample.png')
    fs.writeFileSync(pngPath, pngBuf)
    expect(readImageDimensions(pngPath, 'png')).toEqual({ width: 320, height: 240 })

    // 2. GIF89a (640x480)
    const gifBuf = Buffer.alloc(10)
    gifBuf.write('GIF89a', 0, 'ascii')
    gifBuf.writeUInt16LE(640, 6)
    gifBuf.writeUInt16LE(480, 8)
    const gifPath = path.join(dir, 'sample.gif')
    fs.writeFileSync(gifPath, gifBuf)
    expect(readImageDimensions(gifPath, 'gif')).toEqual({ width: 640, height: 480 })

    // 3. BMP (128x96)
    const bmpBuf = Buffer.alloc(26)
    bmpBuf.write('BM', 0, 'ascii')
    bmpBuf.writeInt32LE(128, 18)
    bmpBuf.writeInt32LE(-96, 22) // top-down negative height
    const bmpPath = path.join(dir, 'sample.bmp')
    fs.writeFileSync(bmpPath, bmpBuf)
    expect(readImageDimensions(bmpPath, 'bmp')).toEqual({ width: 128, height: 96 })

    // 4. WebP VP8L (800x600)
    const webpBuf = Buffer.alloc(25)
    webpBuf.write('RIFF', 0, 'ascii')
    webpBuf.write('WEBP', 8, 'ascii')
    webpBuf.write('VP8L', 12, 'ascii')
    const packed = ((800 - 1) & 0x3fff) | (((600 - 1) & 0x3fff) << 14)
    webpBuf.writeUInt32LE(packed >>> 0, 21)
    const webpPath = path.join(dir, 'sample.webp')
    fs.writeFileSync(webpPath, webpBuf)
    expect(readImageDimensions(webpPath, 'webp')).toEqual({ width: 800, height: 600 })

    // 5. JPEG SOF0 (1024x768)
    const jpgBuf = Buffer.from([
      0xff, 0xd8, // SOI
      0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, // APP0 len=4
      0xff, 0xc0, 0x00, 0x0b, 0x08, // SOF0 len=11 precision=8
      0x03, 0x00, // height = 768
      0x04, 0x00, // width = 1024
      0x03, 0x01, 0x11, 0x00,
    ])
    const jpgPath = path.join(dir, 'sample.jpg')
    fs.writeFileSync(jpgPath, jpgBuf)
    expect(readImageDimensions(jpgPath, 'jpg')).toEqual({ width: 1024, height: 768 })

    // 6. SVG viewBox
    const svgPath = path.join(dir, 'sample.svg')
    fs.writeFileSync(svgPath, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080"></svg>')
    expect(readImageDimensions(svgPath, 'svg')).toEqual({ width: 1920, height: 1080 })
  })

  it('sorts names naturally like Windows Explorer, preserves updated_at on rating edits, and filters by inherited folder tags', async () => {
    const db = await createSqliteAdapter({ inMemory: true })
    const folderRepo = new FolderRepository(db)
    const assetRepo = new AssetRepository(db)
    const tagRepo = new TagRepository(db)

    const parentFolder = folderRepo.createFolder({
      id: 'f_parent',
      root_id: DEFAULT_STORAGE_ROOT_ID,
      relative_path: 'Characters',
      name: 'Characters',
    })
    const childFolder = folderRepo.createFolder({
      id: 'f_child',
      parent_id: parentFolder.id,
      root_id: DEFAULT_STORAGE_ROOT_ID,
      relative_path: 'Characters/Dante',
      name: 'Dante',
    })

    const tag = tagRepo.createTag({ id: 'tag_style', name: '概念设计' })
    tagRepo.setEntityTagInstances('folder', parentFolder.id, [
      { entity_type: 'folder', entity_id: parentFolder.id, tag_id: tag.id, instance_id: '' },
    ])

    const a10 = assetRepo.createAsset({
      id: 'a10',
      folder_id: childFolder.id,
      relative_path: 'Characters/Dante/img10.png',
      original_name: 'img10.png',
      ext: 'png',
      mime_type: 'image/png',
      asset_kind: 'image',
      meta_json: JSON.stringify({ width: 1920, height: 1080 }),
      updated_at: 1000,
    })
    const a2 = assetRepo.createAsset({
      id: 'a2',
      folder_id: childFolder.id,
      relative_path: 'Characters/Dante/img2.png',
      original_name: 'img2.png',
      ext: 'png',
      mime_type: 'image/png',
      asset_kind: 'image',
      meta_json: JSON.stringify({ width: 800, height: 600 }),
      updated_at: 2000,
    })
    assetRepo.createAsset({
      id: 'a_other',
      folder_id: null,
      relative_path: 'misc.png',
      original_name: 'misc.png',
      ext: 'png',
      mime_type: 'image/png',
      asset_kind: 'image',
      updated_at: 3000,
    })

    // Natural sort ascending: img2.png before img10.png
    const naturalList = assetRepo.listAssets({
      folderId: childFolder.id,
      sortBy: 'original_name',
      sortOrder: 'asc',
    })
    expect(naturalList.map((a) => a.id)).toEqual([a2.id, a10.id])

    // Dimensions sort descending: 1920x1080 (a10) before 800x600 (a2)
    const dimList = assetRepo.listAssets({
      folderId: childFolder.id,
      sortBy: 'dimensions',
      sortOrder: 'desc',
    })
    expect(dimList.map((a) => a.id)).toEqual([a10.id, a2.id])

    // Editing 0.5-step rating (8.5/10) preserves original file updated_at
    const rated = assetRepo.updateAsset(a10.id, { rating: 8.5 })
    expect(rated?.rating).toBe(8.5)
    expect(rated?.updated_at).toBe(1000)
    expect(assetRepo.listAssets({ folderId: childFolder.id, minRating: 8.5 }).map((a) => a.id)).toEqual([a10.id])

    // Filtering by tagIds matches assets inside tagged ancestor folder!
    const taggedAssets = assetRepo.listAssets({ tagIds: [tag.id] })
    expect(taggedAssets.map((a) => a.id).sort()).toEqual([a10.id, a2.id])

    // Search query also matches inherited ancestor folder tag name
    const searchedAssets = assetRepo.listAssets({ search: '概念设计' })
    expect(searchedAssets.map((a) => a.id).sort()).toEqual([a10.id, a2.id])

    // Untagged filter excludes both directly tagged assets and assets inside tagged ancestor folders
    const tagDirect = tagRepo.createTag({ id: 'tag_direct', name: '精修' })
    tagRepo.setEntityTagInstances('asset', a10.id, [
      { entity_type: 'asset', entity_id: a10.id, tag_id: tagDirect.id, instance_id: '' },
    ])
    expect(assetRepo.listAssets({ untaggedOnly: true }).map((a) => a.id)).toEqual(['a_other'])

    // Tag match modes: AND / OR / Exclude
    expect(
      assetRepo.listAssets({ tagIds: [tag.id, tagDirect.id], tagMatchMode: 'and' }).map((a) => a.id)
    ).toEqual([a10.id])
    expect(
      assetRepo
        .listAssets({ tagIds: [tag.id, tagDirect.id], tagMatchMode: 'or' })
        .map((a) => a.id)
        .sort()
    ).toEqual([a10.id, a2.id])
    expect(
      assetRepo.listAssets({ tagIds: [tagDirect.id], tagMatchMode: 'exclude' }).map((a) => a.id).sort()
    ).toEqual([a2.id, 'a_other'])
  })
})
