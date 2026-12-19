import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createNodeDbContext, type NodeDbContext } from './node-db-service'
import { ROOT_MARKER_FILENAME, type OsShellActions } from './file-sync-service'
import { LATEST_SCHEMA_VERSION } from '../db/migrations'

describe('Node Native SQLite (WAL) & FileSyncService Integration', () => {
  let tempRoot: string
  let dbPath: string
  let watchDir: string
  let ctx: NodeDbContext
  let trashedPaths: string[]
  let recycleBinDir: string

  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tagged-note-sync-test-'))
    dbPath = path.join(tempRoot, 'db', 'tagged_note.db')
    watchDir = path.join(tempRoot, 'assets_root')
    recycleBinDir = path.join(tempRoot, 'recycle_bin')
    fs.mkdirSync(watchDir, { recursive: true })
    fs.mkdirSync(recycleBinDir, { recursive: true })
    trashedPaths = []

    const osActions: OsShellActions = {
      trashToRecycleBin(absPath: string) {
        trashedPaths.push(absPath)
        if (fs.existsSync(absPath)) {
          const stashPath = path.join(recycleBinDir, encodeURIComponent(path.resolve(absPath)))
          fs.cpSync(absPath, stashPath, { recursive: true })
          fs.rmSync(absPath, { recursive: true, force: true })
        }
      },
      restoreFromRecycleBin(absPath: string) {
        const stashPath = path.join(recycleBinDir, encodeURIComponent(path.resolve(absPath)))
        if (!fs.existsSync(stashPath)) return false
        fs.mkdirSync(path.dirname(absPath), { recursive: true })
        fs.cpSync(stashPath, absPath, { recursive: true })
        fs.rmSync(stashPath, { recursive: true, force: true })
        return true
      },
      revealInExplorer: vi.fn(),
      pickFolder: () => null,
    }

    ctx = await createNodeDbContext({
      dbPath,
      startWatchers: false,
      osActions,
    })
  })

  afterEach(() => {
    ctx.fileSync.stopAllWatchers()
    ctx.adapter.close()
    fs.rmSync(tempRoot, { recursive: true, force: true })
  })

  it('opens Node SQLite in WAL mode and persists latest schema version', () => {
    const mode = ctx.adapter.queryOne<{ journal_mode: string }>('PRAGMA journal_mode;')
    const version = ctx.adapter.queryOne<{ user_version: number }>('PRAGMA user_version;')
    expect(mode?.journal_mode.toLowerCase()).toBe('wal')
    expect(version?.user_version).toBe(LATEST_SCHEMA_VERSION)
    expect(fs.existsSync(dbPath)).toBe(true)
  })

  it('binds a local folder, writes marker, scans nested folders/files, and tracks Explorer renames/moves without losing tags', () => {
    const subDir = path.join(watchDir, 'Characters')
    fs.mkdirSync(subDir, { recursive: true })
    const imgPath = path.join(subDir, 'vergil.png')
    fs.writeFileSync(imgPath, Buffer.from('fake-png-content-1234567890'))

    const { root, summary } = ctx.fileSync.bindStorageRoot(watchDir, { name: 'MyRefs' })
    expect(root.is_online).toBe(1)
    expect(fs.existsSync(path.join(watchDir, ROOT_MARKER_FILENAME))).toBe(true)
    expect(summary.scannedFiles).toBe(1)
    expect(summary.addedAssets).toBe(1)

    const asset = ctx.assetRepo.getAssetByRootPath(root.id, 'Characters/vergil.png')
    expect(asset).not.toBeNull()
    expect(asset!.asset_kind).toBe('image')

    // Tag the asset in SQLite
    ctx.tagRepo.setEntityTagInstances('asset', asset!.id, [
      { entity_type: 'asset', entity_id: asset!.id, tag_id: 'tag_vergil', instance_id: '' },
    ])

    // Simulate Windows Explorer moving & renaming both folder and file while keeping file identity
    const movedDir = path.join(watchDir, 'Heroes')
    fs.mkdirSync(movedDir, { recursive: true })
    fs.renameSync(imgPath, path.join(movedDir, 'vergil_sd.png'))

    const rescan = ctx.fileSync.scanStorageRoot(root.id)
    expect(rescan.movedAssets).toBe(1)
    expect(rescan.addedAssets).toBe(0)
    expect(rescan.missingAssets).toBe(0)

    const movedAsset = ctx.assetRepo.getAsset(asset!.id)
    expect(movedAsset).not.toBeNull()
    expect(movedAsset!.relative_path).toBe('Heroes/vergil_sd.png')
    expect(movedAsset!.original_name).toBe('vergil_sd.png')
    expect(movedAsset!.missing_at).toBeNull()

    // Tags on the asset remain intact!
    const tags = ctx.tagRepo.getEntityTags('asset', asset!.id)
    expect(tags).toContain('tag_vergil')
  })

  it('marks assets missing_at when deleted in Explorer (preserving tags), and ignores offline volumes without marking missing', () => {
    const docFile = path.join(watchDir, 'notes_ref.pdf')
    fs.writeFileSync(docFile, Buffer.from('%PDF-1.4 sample content'))

    const { root } = ctx.fileSync.bindStorageRoot(watchDir)
    const asset = ctx.assetRepo.getAssetByRootPath(root.id, 'notes_ref.pdf')!
    ctx.tagRepo.setEntityTagInstances('asset', asset.id, [
      { entity_type: 'asset', entity_id: asset.id, tag_id: 'tag_dante', instance_id: '' },
    ])

    // Delete file in Explorer
    fs.rmSync(docFile)
    const scanAfterDelete = ctx.fileSync.scanStorageRoot(root.id)
    expect(scanAfterDelete.missingAssets).toBe(1)

    const missingAsset = ctx.assetRepo.getAsset(asset.id)!
    expect(missingAsset.missing_at).not.toBeNull()
    expect(missingAsset.deleted_at).toBeNull()
    expect(ctx.tagRepo.getEntityTags('asset', asset.id)).toContain('tag_dante')

    // Simulate volume offline (unplugged drive)
    const restoredFile = path.join(watchDir, 'restored.pdf')
    fs.writeFileSync(restoredFile, Buffer.from('%PDF-1.4 restored'))
    ctx.fileSync.scanStorageRoot(root.id)

    const offlineMount = path.join(tempRoot, 'unplugged_drive')
    ctx.storageRootRepo.updateStorageRoot(root.id, { last_mount_path: offlineMount })
    const offlineScan = ctx.fileSync.scanStorageRoot(root.id)
    expect(offlineScan.online).toBe(false)
    expect(offlineScan.missingAssets).toBe(0)

    const rootAfterOffline = ctx.storageRootRepo.getStorageRoot(root.id)!
    expect(rootAfterOffline.is_online).toBe(0)

    // Restored asset must NOT be falsely marked missing when root is offline
    const restoredAsset = ctx.assetRepo.getAssetByRootPath(root.id, 'restored.pdf')!
    expect(restoredAsset.missing_at).toBeNull()
  })

  it('writes App folder & asset operations through to disk and moves deleted items to Recycle Bin', async () => {
    fs.writeFileSync(path.join(watchDir, 'hero.jpg'), Buffer.from('jpg-bytes'))
    const { root } = ctx.fileSync.bindStorageRoot(watchDir)

    const rootFolder = ctx.folderRepo.getFolderByRootPath(root.id, '')!
    const createdFolder = ctx.fileSync.createFolder({ name: 'Concepts', parentId: rootFolder.id })
    expect(fs.existsSync(path.join(watchDir, 'Concepts'))).toBe(true)

    const renamedFolder = ctx.fileSync.renameFolder(createdFolder.id, 'ConceptArt')
    expect(fs.existsSync(path.join(watchDir, 'Concepts'))).toBe(false)
    expect(fs.existsSync(path.join(watchDir, 'ConceptArt'))).toBe(true)
    expect(renamedFolder.relative_path).toBe('ConceptArt')

    const asset = ctx.assetRepo.getAssetByRootPath(root.id, 'hero.jpg')!
    const movedAsset = ctx.fileSync.moveAsset(asset.id, renamedFolder.id)
    expect(movedAsset.relative_path).toBe('ConceptArt/hero.jpg')
    expect(fs.existsSync(path.join(watchDir, 'ConceptArt', 'hero.jpg'))).toBe(true)

    const renamedAsset = ctx.fileSync.renameAsset(asset.id, 'hero_v2.jpg')
    expect(renamedAsset.relative_path).toBe('ConceptArt/hero_v2.jpg')
    expect(fs.existsSync(path.join(watchDir, 'ConceptArt', 'hero_v2.jpg'))).toBe(true)

    // Move folder into a new parent folder
    const archiveFolder = ctx.fileSync.createFolder({ name: 'Archive', parentId: rootFolder.id })
    const movedFolder = ctx.fileSync.moveFolder(renamedFolder.id, archiveFolder.id)
    expect(movedFolder.relative_path).toBe('Archive/ConceptArt')
    expect(fs.existsSync(path.join(watchDir, 'Archive', 'ConceptArt', 'hero_v2.jpg'))).toBe(true)
    expect(ctx.assetRepo.getAsset(asset.id)!.relative_path).toBe('Archive/ConceptArt/hero_v2.jpg')

    // Trash asset -> OS Recycle Bin, then restore from Recycle Bin
    await ctx.fileSync.trashAsset(asset.id)
    expect(trashedPaths).toContain(path.join(watchDir, 'Archive', 'ConceptArt', 'hero_v2.jpg'))
    expect(ctx.assetRepo.getAsset(asset.id)).toBeNull()
    expect(ctx.assetRepo.listTrashedAssets().map((a) => a.id)).toContain(asset.id)

    await ctx.fileSync.restoreTrashedAsset(asset.id)
    expect(fs.existsSync(path.join(watchDir, 'Archive', 'ConceptArt', 'hero_v2.jpg'))).toBe(true)
    expect(ctx.assetRepo.getAsset(asset.id)).not.toBeNull()

    // Trash folder -> OS Recycle Bin, then restore folder and its assets
    await ctx.fileSync.trashFolder(movedFolder.id)
    expect(fs.existsSync(path.join(watchDir, 'Archive', 'ConceptArt'))).toBe(false)
    expect(ctx.folderRepo.getFolder(movedFolder.id)).toBeNull()

    // Stale trashed duplicate at same path does not throw UNIQUE constraint on restore
    const dupTrashedFolder = ctx.folderRepo.createFolder({
      root_id: root.id,
      parent_id: archiveFolder.id,
      relative_path: 'Archive/ConceptArt',
      name: 'ConceptArt',
    })
    ctx.folderRepo.trashFolder(dupTrashedFolder.id)

    await ctx.fileSync.restoreTrashedFolder(movedFolder.id)
    expect(fs.existsSync(path.join(watchDir, 'Archive', 'ConceptArt', 'hero_v2.jpg'))).toBe(true)
    expect(ctx.folderRepo.getFolder(movedFolder.id)).not.toBeNull()
    expect(ctx.assetRepo.getAsset(asset.id)).not.toBeNull()

    const resolvedFolder = await ctx.fileSync.restoreTrashedFolder(dupTrashedFolder.id)
    expect(resolvedFolder.id).toBe(movedFolder.id)
    expect(ctx.folderRepo.getFolder(dupTrashedFolder.id, true)).toBeNull()

    // Unbind root removes index without deleting disk files
    ctx.fileSync.unbindStorageRoot(root.id)
    expect(fs.existsSync(path.join(watchDir, 'Archive', 'ConceptArt'))).toBe(true)
    expect(ctx.storageRootRepo.getStorageRoot(root.id)).toBeNull()
  })
})
