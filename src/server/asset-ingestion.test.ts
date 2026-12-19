import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_STORAGE_ROOT_ID } from '../db/migrations'
import { backfillBlockAssetsInDatabase, extractAssetRefsFromContentJson } from '../db/backfill-assets'
import { createNodeDbContext, type NodeDbContext } from './node-db-service'
import type { OsShellActions } from './file-sync-service'
import { ingestUploadedImageAsset } from './asset-ingestion'

// Valid 1x1 PNG buffer
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

// Second distinct 2x1 PNG buffer
const SECOND_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64'
)

describe('Smart Asset Ingestion & Bi-Directional Document Backlinks', () => {
  let tempRoot: string
  let dataDir: string
  let watchDir: string
  let ctx: NodeDbContext

  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tagged-note-ingest-test-'))
    dataDir = path.join(tempRoot, 'data')
    watchDir = path.join(tempRoot, 'mounted_library')
    fs.mkdirSync(dataDir, { recursive: true })
    fs.mkdirSync(watchDir, { recursive: true })

    const osActions: OsShellActions = {
      trashToRecycleBin: vi.fn(),
      restoreFromRecycleBin: vi.fn(async () => false),
      revealInExplorer: vi.fn(),
      pickFolder: () => null,
    }

    ctx = await createNodeDbContext({
      dbPath: path.join(dataDir, 'tagged_note.db'),
      startWatchers: false,
      osActions,
    })
  })

  afterEach(() => {
    ctx.fileSync.stopAllWatchers()
    ctx.adapter.close()
    fs.rmSync(tempRoot, { recursive: true, force: true })
  })

  it('matches byte-identical image already in a mounted root without duplicating into data/assets/', () => {
    const subDir = path.join(watchDir, 'Ref')
    fs.mkdirSync(subDir, { recursive: true })
    fs.writeFileSync(path.join(subDir, 'hero.png'), TINY_PNG)

    const { root } = ctx.fileSync.bindStorageRoot(watchDir, { name: 'ArtLib' })
    const existing = ctx.assetRepo.getAssetByRootPath(root.id, 'Ref/hero.png')!
    expect(existing).toBeTruthy()
    expect(existing.sha256).toBeNull()

    const result = ingestUploadedImageAsset({
      buffer: TINY_PNG,
      ext: 'png',
      mimeType: 'image/png',
      originalName: 'pasted_hero.png',
      targetFolderId: null,
      dataDir,
      ctx,
    })

    expect(result.matchedExisting).toBe(true)
    expect(result.asset.id).toBe(existing.id)
    expect(result.url).toContain(`/api/fs-file?assetId=${encodeURIComponent(existing.id)}`)
    expect(ctx.assetRepo.getAsset(existing.id)?.sha256).toBe(result.sha256)
    expect(fs.existsSync(path.join(dataDir, 'assets'))).toBe(false)
  })

  it('saves brand-new uploads into data/assets/ by default and deduplicates subsequent uploads', () => {
    const first = ingestUploadedImageAsset({
      buffer: TINY_PNG,
      ext: 'png',
      mimeType: 'image/png',
      originalName: 'clipboard.png',
      targetFolderId: null,
      dataDir,
      ctx,
    })

    expect(first.matchedExisting).toBe(false)
    expect(first.asset.root_id).toBe(DEFAULT_STORAGE_ROOT_ID)
    expect(first.asset.relative_path).toBe(`assets/${first.sha256}.png`)
    expect(JSON.parse(first.asset.meta_json)).toMatchObject({ width: 1, height: 1 })
    expect(fs.existsSync(path.join(dataDir, 'assets', `${first.sha256}.png`))).toBe(true)

    const second = ingestUploadedImageAsset({
      buffer: TINY_PNG,
      ext: 'png',
      mimeType: 'image/png',
      originalName: 'copy.png',
      targetFolderId: null,
      dataDir,
      ctx,
    })

    expect(second.matchedExisting).toBe(true)
    expect(second.asset.id).toBe(first.asset.id)
  })

  it('writes uploaded image into custom mounted folder (with collision suffixing) and supports moving managed assets into mounted folders', () => {
    const { root } = ctx.fileSync.bindStorageRoot(watchDir, { name: 'Library' })
    const inboxFolder = ctx.fileSync.createFolder({
      name: 'Inbox',
      parentId: ctx.folderRepo.getFolderByRootPath(root.id, '')!.id,
    })

    // Seed a colliding filename on disk with different content
    fs.writeFileSync(path.join(watchDir, 'Inbox', 'shot.png'), TINY_PNG)
    ctx.fileSync.scanStorageRoot(root.id)

    const uploaded = ingestUploadedImageAsset({
      buffer: SECOND_PNG,
      ext: 'png',
      mimeType: 'image/png',
      originalName: 'shot.png',
      targetFolderId: inboxFolder.id,
      dataDir,
      ctx,
    })

    expect(uploaded.matchedExisting).toBe(false)
    expect(uploaded.asset.root_id).toBe(root.id)
    expect(uploaded.asset.folder_id).toBe(inboxFolder.id)
    expect(uploaded.asset.original_name).toBe('shot_1.png')
    expect(fs.existsSync(path.join(watchDir, 'Inbox', 'shot_1.png'))).toBe(true)

    // Create a managed attachment in data/assets/ and move it into Inbox while keeping asset.id
    const managed = ingestUploadedImageAsset({
      buffer: Buffer.from('unique-attachment-bytes-xyz'),
      ext: 'bin',
      mimeType: 'application/octet-stream',
      originalName: 'note_attach.bin',
      targetFolderId: null,
      dataDir,
      ctx,
    })
    expect(managed.asset.root_id).toBe(DEFAULT_STORAGE_ROOT_ID)
    expect(ctx.fileSync.resolveAssetAbsPath(managed.asset.id).absPath).toContain(
      path.join(dataDir, 'assets')
    )

    const moved = ctx.fileSync.moveAsset(managed.asset.id, inboxFolder.id)
    expect(moved.id).toBe(managed.asset.id)
    expect(moved.root_id).toBe(root.id)
    expect(moved.folder_id).toBe(inboxFolder.id)
    expect(fs.existsSync(path.join(watchDir, 'Inbox', 'note_attach.bin'))).toBe(true)
  })

  it('extracts /api/fs-file refs, backfills block_assets, and resolves document backlinks', () => {
    const uploaded = ingestUploadedImageAsset({
      buffer: TINY_PNG,
      ext: 'png',
      mimeType: 'image/png',
      originalName: 'linked.png',
      targetFolderId: null,
      dataDir,
      ctx,
    })

    const doc = ctx.docRepo.createDocument({ id: 'doc_ref_1', title: '角色设定集' })
    const contentJson = JSON.stringify({
      type: 'boxBlock',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: '参考附图说明' }] },
        { type: 'image', attrs: { src: uploaded.url, alt: 'linked.png', mediaId: uploaded.asset.id } },
      ],
    })
    ctx.blockRepo.createBlock({
      id: 'blk_ref_1',
      document_id: doc.id,
      type: 'boxBlock',
      content_json: contentJson,
      content_text: '参考附图说明',
      sort_order: 'a00001',
    })

    const extracted = extractAssetRefsFromContentJson(contentJson)
    expect(extracted).toHaveLength(1)
    expect(extracted[0]).toMatchObject({ kind: 'assetId', assetId: uploaded.asset.id, role: 'embed' })

    const backfill = backfillBlockAssetsInDatabase(ctx.adapter, ctx.assetRepo)
    expect(backfill.linkedBlockAssets).toBeGreaterThanOrEqual(1)

    const backlinks = ctx.assetRepo.getAssetDocumentBacklinks(uploaded.asset.id)
    expect(backlinks).toHaveLength(1)
    expect(backlinks[0]).toMatchObject({
      document_id: 'doc_ref_1',
      document_title: '角色设定集',
      block_id: 'blk_ref_1',
      snippet: '参考附图说明',
      role: 'embed',
    })
  })
})
