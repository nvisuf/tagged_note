import fs from 'node:fs'
import path from 'node:path'
import { createNodeSqliteAdapter, type NodeSqliteAdapter } from './node-sqlite-adapter'
import { FileSyncService, type OsShellActions } from './file-sync-service'
import { DocumentRepository } from '../db/repositories/document-repo'
import { BlockRepository } from '../db/repositories/block-repo'
import { TagRepository } from '../db/repositories/tag-repo'
import { QueryRepository } from '../db/repositories/query-repo'
import { FolderRepository } from '../db/repositories/folder-repo'
import { AssetRepository } from '../db/repositories/asset-repo'
import { StorageRootRepository } from '../db/repositories/storage-root-repo'
import { SnapshotRepository } from '../db/repositories/snapshot-repo'
import { DocumentSyncService } from '../db/document-sync'
import { BackupService } from './backup-service'
import { TagSchemaCache } from '../services/tag-schema-cache'
import { backfillBlockAssetsInDatabase } from '../db/backfill-assets'

export interface NodeDbContext {
  dbPath: string
  adapter: NodeSqliteAdapter
  docRepo: DocumentRepository
  blockRepo: BlockRepository
  tagRepo: TagRepository
  queryRepo: QueryRepository
  folderRepo: FolderRepository
  assetRepo: AssetRepository
  storageRootRepo: StorageRootRepository
  snapshotRepo: SnapshotRepository
  documentSync: DocumentSyncService
  backupService: BackupService
  tagSchemaCache: TagSchemaCache
  fileSync: FileSyncService
}

export interface CreateNodeDbContextOptions {
  dbPath?: string
  backupsDir?: string
  schemaSql?: string
  startWatchers?: boolean
  osActions?: OsShellActions
}

export async function createNodeDbContext(
  options: CreateNodeDbContextOptions = {}
): Promise<NodeDbContext> {
  const dbPath = options.dbPath ?? path.resolve(process.cwd(), 'data/tagged_note.db')
  const backupsDir = options.backupsDir ?? path.resolve(path.dirname(dbPath), 'backups')

  const adapter = await createNodeSqliteAdapter({
    dbPath,
    schemaSql: options.schemaSql,
    onBeforeMigrateFile: (fromVersion, _toVersion, backupToFile) => {
      if (dbPath === ':memory:') return
      if (!fs.existsSync(backupsDir)) {
        fs.mkdirSync(backupsDir, { recursive: true })
      }
      const filename = `tagged_note_backup_v${fromVersion}_${Date.now()}.db`
      const backupPath = path.join(backupsDir, filename)
      const tmpPath = path.join(backupsDir, `${filename}.tmp`)
      try {
        backupToFile(tmpPath)
        if (fs.existsSync(tmpPath)) {
          fs.renameSync(tmpPath, backupPath)
        }
      } catch (err) {
        if (fs.existsSync(tmpPath)) {
          try {
            fs.rmSync(tmpPath, { force: true })
          } catch {
            // Ignore temp cleanup error
          }
        }
        throw err
      }
    },
  })

  const docRepo = new DocumentRepository(adapter)
  const blockRepo = new BlockRepository(adapter)
  const tagRepo = new TagRepository(adapter)
  const tagSchemaCache = new TagSchemaCache(adapter)
  const queryRepo = new QueryRepository(adapter, tagSchemaCache)
  const folderRepo = new FolderRepository(adapter)
  const assetRepo = new AssetRepository(adapter)
  const storageRootRepo = new StorageRootRepository(adapter)
  const snapshotRepo = new SnapshotRepository(adapter)
  const documentSync = new DocumentSyncService(adapter, blockRepo, tagRepo, assetRepo, snapshotRepo)
  const backupService = new BackupService({ adapter, dbPath, backupsDir })
  const dataDir =
    dbPath !== ':memory:' ? path.dirname(dbPath) : path.resolve(process.cwd(), 'data')
  const fileSync = new FileSyncService(
    adapter,
    storageRootRepo,
    folderRepo,
    assetRepo,
    options.osActions,
    dataDir
  )

  tagRepo.setOnSchemaChange(() => {
    tagSchemaCache.reload()
    fileSync.emitChange({ type: 'db_mutated', scope: 'tag_schema' })
  })

  backfillBlockAssetsInDatabase(adapter, assetRepo)

  const docs = docRepo.listDocuments()
  const trashedDocs = docRepo.listTrashedDocuments()
  if (docs.length + trashedDocs.length === 0) {
    const welcomeDoc = docRepo.createDocument({
      id: 'doc_welcome',
      title: '欢迎使用 Tagged Note',
    })

    tagRepo.createTag({
      id: 'tag_vergil',
      name: '维吉尔',
      icon: '🗡️',
      color: '#3b82f6',
    })
    tagRepo.addTagProperty({
      id: 'prop_weapon',
      tag_id: 'tag_vergil',
      name: '武器',
      type: 'text',
    })
    tagRepo.createTag({
      id: 'tag_dante',
      name: '但丁',
      icon: '🔫',
      color: '#ef4444',
    })
    tagRepo.createTagRelation({
      id: 'rel_brother',
      source_tag_id: 'tag_vergil',
      relation_name: '弟弟',
      target_tag_id: 'tag_dante',
      inverse_name: '哥哥',
      is_bidirectional: false,
    })

    blockRepo.createBlock({
      id: 'b_1',
      document_id: welcomeDoc.id,
      type: 'heading1',
      content_json: JSON.stringify({
        type: 'doc',
        content: [{ type: 'text', text: 'Tagged Note 快速开始' }],
      }),
      content_text: 'Tagged Note 快速开始',
      sort_order: 'a0',
    })

    const b2 = blockRepo.createBlock({
      id: 'b_2',
      document_id: welcomeDoc.id,
      type: 'paragraph',
      content_json: JSON.stringify({
        type: 'doc',
        content: [{ type: 'text', text: '你可以直接按 / 呼出菜单，或者输入 #维吉尔 为单个块添加结构化属性标签！' }],
      }),
      content_text: '你可以直接按 / 呼出菜单，或者输入 #维吉尔 为单个块添加结构化属性标签！',
      sort_order: 'a1',
    })

    tagRepo.setBlockTags(b2.id, ['tag_vergil'])
    tagRepo.setBlockTagValue({
      block_id: b2.id,
      tag_id: 'tag_vergil',
      property_id: 'prop_weapon',
      val_json: JSON.stringify('阎魔刀 (Yamato)'),
    })
  }

  if (options.startWatchers !== false) {
    try {
      fileSync.scanAllRoots()
      fileSync.startAllWatchers()
    } catch (err) {
      console.error('Initial storage root scan failed:', err)
    }
    if (dbPath !== ':memory:') {
      try {
        backupService.startAutoBackup()
      } catch (err) {
        console.error('Failed to start auto-backup service:', err)
      }
    }
  }

  return {
    dbPath,
    adapter,
    docRepo,
    blockRepo,
    tagRepo,
    queryRepo,
    folderRepo,
    assetRepo,
    storageRootRepo,
    snapshotRepo,
    documentSync,
    backupService,
    tagSchemaCache,
    fileSync,
  }
}

let singletonPromise: Promise<NodeDbContext> | null = null

export function getNodeDbContext(): Promise<NodeDbContext> {
  if (!singletonPromise) {
    singletonPromise = createNodeDbContext()
  }
  return singletonPromise
}
