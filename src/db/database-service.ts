import type { DatabaseAdapter } from './adapter'
import type { DocumentRepository } from './repositories/document-repo'
import type { BlockRepository } from './repositories/block-repo'
import type { TagRepository } from './repositories/tag-repo'
import type { QueryRepository } from './repositories/query-repo'
import type { FolderRepository } from './repositories/folder-repo'
import type { AssetRepository } from './repositories/asset-repo'
import type { StorageRootRepository } from './repositories/storage-root-repo'
import type { SnapshotRepository } from './repositories/snapshot-repo'
import type { DocumentSyncService } from './document-sync'
import type { BackupService } from '../server/backup-service'
import type { FileSyncService, SyncChangeEvent } from '../server/file-sync-service'
import type { TagSchemaCacheReader, TagSchemaSnapshot } from '../services/tag-schema-cache'
import { RemoteTagSchemaCache } from '../services/remote-tag-schema-cache'
import { callRpc, createRpcRepo, wrapSyncRepoAsAsync, type AsyncRepo } from './rpc-client'

export type FileSyncClientApi = Pick<
  FileSyncService,
  | 'pickFolderDialog'
  | 'bindStorageRoot'
  | 'unbindStorageRoot'
  | 'scanStorageRoot'
  | 'scanAllRoots'
  | 'createFolder'
  | 'renameFolder'
  | 'moveFolder'
  | 'trashFolder'
  | 'restoreTrashedFolder'
  | 'renameAsset'
  | 'moveAsset'
  | 'trashAsset'
  | 'restoreTrashedAsset'
  | 'purgeMissingAsset'
  | 'revealInExplorer'
>

export type BackupClientApi = Pick<
  BackupService,
  'listBackups' | 'getStatus' | 'createBackup' | 'openBackupsFolder'
>

export type AsyncDocumentRepo = AsyncRepo<DocumentRepository>
export type AsyncBlockRepo = AsyncRepo<BlockRepository>
export type AsyncTagRepo = AsyncRepo<TagRepository>
export type AsyncQueryRepo = AsyncRepo<QueryRepository>
export type AsyncFolderRepo = AsyncRepo<FolderRepository>
export type AsyncAssetRepo = AsyncRepo<AssetRepository>
export type AsyncStorageRootRepo = AsyncRepo<StorageRootRepository>
export type AsyncSnapshotRepo = AsyncRepo<SnapshotRepository>
export type AsyncDocumentSyncService = AsyncRepo<DocumentSyncService>
export type AsyncBackupService = AsyncRepo<BackupClientApi>
export type AsyncFileSyncService = AsyncRepo<FileSyncClientApi>

export interface AppRepositories {
  adapter?: DatabaseAdapter
  docRepo: AsyncDocumentRepo
  blockRepo: AsyncBlockRepo
  tagRepo: AsyncTagRepo
  queryRepo: AsyncQueryRepo
  folderRepo: AsyncFolderRepo
  assetRepo: AsyncAssetRepo
  storageRootRepo: AsyncStorageRootRepo
  snapshotRepo: AsyncSnapshotRepo
  documentSync: AsyncDocumentSyncService
  backupService: AsyncBackupService
  fileSync: AsyncFileSyncService
  tagSchemaCache: TagSchemaCacheReader & { reload: () => Promise<void> | void }
  subscribeEvents: (listener: (ev: SyncChangeEvent) => void) => () => void
}

let instancePromise: Promise<AppRepositories> | null = null

export function resetDatabaseServiceForTests(): void {
  instancePromise = null
}

/**
 * Singleton database service provider.
 * In the browser, communicates over HTTP RPC + SSE with the Node native SQLite (WAL) service.
 * In Node/Vitest, spins up an isolated in-memory SQLite instance wrapped as async repos.
 */
export async function getDatabaseService(): Promise<AppRepositories> {
  if (instancePromise) {
    return instancePromise
  }

  instancePromise = (async () => {
    const isNodeTest = typeof process !== 'undefined' && Boolean(process.versions?.node)

    if (isNodeTest) {
      const [
        { createSqliteAdapter },
        { DocumentRepository },
        { BlockRepository },
        { TagRepository },
        { QueryRepository },
        { FolderRepository },
        { AssetRepository },
        { StorageRootRepository },
        { SnapshotRepository },
        { DocumentSyncService },
        { TagSchemaCache },
        { backfillBlockAssetsInDatabase },
      ] = await Promise.all([
        import('./sqlite-adapter'),
        import('./repositories/document-repo'),
        import('./repositories/block-repo'),
        import('./repositories/tag-repo'),
        import('./repositories/query-repo'),
        import('./repositories/folder-repo'),
        import('./repositories/asset-repo'),
        import('./repositories/storage-root-repo'),
        import('./repositories/snapshot-repo'),
        import('./document-sync'),
        import('../services/tag-schema-cache'),
        import('./backfill-assets'),
      ])

      const adapter = await createSqliteAdapter({ inMemory: true })
      const docRepoSync = new DocumentRepository(adapter)
      const blockRepoSync = new BlockRepository(adapter)
      const tagRepoSync = new TagRepository(adapter)
      const tagSchemaCache = new TagSchemaCache(adapter)
      tagRepoSync.setOnSchemaChange(() => tagSchemaCache.reload())
      const queryRepoSync = new QueryRepository(adapter, tagSchemaCache)
      const folderRepoSync = new FolderRepository(adapter)
      const assetRepoSync = new AssetRepository(adapter)
      const storageRootRepoSync = new StorageRootRepository(adapter)
      const snapshotRepoSync = new SnapshotRepository(adapter)
      const documentSyncSync = new DocumentSyncService(
        adapter,
        blockRepoSync,
        tagRepoSync,
        assetRepoSync,
        snapshotRepoSync
      )

      backfillBlockAssetsInDatabase(adapter, assetRepoSync)

      if (docRepoSync.listDocuments().length + docRepoSync.listTrashedDocuments().length === 0) {
        const welcomeDoc = docRepoSync.createDocument({
          id: 'doc_welcome',
          title: '欢迎使用 Tagged Note',
        })
        tagRepoSync.createTag({ id: 'tag_vergil', name: '维吉尔', icon: '🗡️', color: '#3b82f6' })
        tagRepoSync.addTagProperty({ id: 'prop_weapon', tag_id: 'tag_vergil', name: '武器', type: 'text' })
        tagRepoSync.createTag({ id: 'tag_dante', name: '但丁', icon: '🔫', color: '#ef4444' })
        tagRepoSync.createTagRelation({
          id: 'rel_brother',
          source_tag_id: 'tag_vergil',
          relation_name: '弟弟',
          target_tag_id: 'tag_dante',
          inverse_name: '哥哥',
          is_bidirectional: false,
        })
        blockRepoSync.createBlock({
          id: 'b_1',
          document_id: welcomeDoc.id,
          type: 'heading1',
          content_json: JSON.stringify({ type: 'doc', content: [{ type: 'text', text: 'Tagged Note 快速开始' }] }),
          content_text: 'Tagged Note 快速开始',
          sort_order: 'a0',
        })
        const b2 = blockRepoSync.createBlock({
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
        tagRepoSync.setBlockTags(b2.id, ['tag_vergil'])
        tagRepoSync.setBlockTagValue({
          block_id: b2.id,
          tag_id: 'tag_vergil',
          property_id: 'prop_weapon',
          val_json: JSON.stringify('阎魔刀 (Yamato)'),
        })
      }

      const fallbackSync: FileSyncClientApi = {
        pickFolderDialog: async () => null,
        bindStorageRoot: () => {
          throw new Error('Node file sync unavailable in browser-only test mode')
        },
        unbindStorageRoot: () => {},
        scanStorageRoot: () => {
          throw new Error('Node file sync unavailable in browser-only test mode')
        },
        scanAllRoots: () => [],
        createFolder: (params) =>
          folderRepoSync.createFolder({ name: params.name, parent_id: params.parentId ?? null }),
        renameFolder: (folderId, newName) =>
          folderRepoSync.updateFolder(folderId, { name: newName })!,
        moveFolder: (folderId, newParentId) =>
          folderRepoSync.moveFolder(folderId, newParentId)!,
        trashFolder: async (folderId) => folderRepoSync.trashFolder(folderId),
        restoreTrashedFolder: async (folderId) => {
          folderRepoSync.restoreFolder(folderId)
          return folderRepoSync.getFolder(folderId)!
        },
        renameAsset: (assetId, newName) =>
          assetRepoSync.updateAsset(assetId, { original_name: newName })!,
        moveAsset: (assetId, targetFolderId) =>
          assetRepoSync.updateAsset(assetId, { folder_id: targetFolderId })!,
        trashAsset: async (assetId) => assetRepoSync.trashAsset(assetId),
        restoreTrashedAsset: async (assetId) => {
          assetRepoSync.restoreAsset(assetId)
          return assetRepoSync.getAsset(assetId)!
        },
        purgeMissingAsset: (assetId) => assetRepoSync.deleteAsset(assetId),
        revealInExplorer: () => {},
      }

      const fallbackBackup: BackupClientApi = {
        listBackups: () => [],
        getStatus: () => ({
          lastBackupAt: null,
          autoIntervalMs: 15 * 60 * 1000,
          backupDir: 'data/backups/auto',
          count: 0,
          totalBytes: 0,
        }),
        createBackup: () => ({
          filename: `tagged_note_manual_${Date.now()}.db`,
          absPath: ':memory:',
          sizeBytes: 0,
          createdAt: Date.now(),
          kind: 'manual',
        }),
        openBackupsFolder: () => {},
      }

      return {
        adapter,
        docRepo: wrapSyncRepoAsAsync(docRepoSync),
        blockRepo: wrapSyncRepoAsAsync(blockRepoSync),
        tagRepo: wrapSyncRepoAsAsync(tagRepoSync),
        queryRepo: wrapSyncRepoAsAsync(queryRepoSync),
        folderRepo: wrapSyncRepoAsAsync(folderRepoSync),
        assetRepo: wrapSyncRepoAsAsync(assetRepoSync),
        storageRootRepo: wrapSyncRepoAsAsync(storageRootRepoSync),
        snapshotRepo: wrapSyncRepoAsAsync(snapshotRepoSync),
        documentSync: wrapSyncRepoAsAsync(documentSyncSync),
        backupService: wrapSyncRepoAsAsync(fallbackBackup),
        fileSync: wrapSyncRepoAsAsync(fallbackSync),
        tagSchemaCache,
        subscribeEvents: () => () => {},
      }
    }

    // Browser runtime -> Node native SQLite via /api/rpc + /api/events
    const tagSchemaCache = new RemoteTagSchemaCache(() =>
      callRpc<TagSchemaSnapshot>('tagSchemaCache', 'getSnapshot')
    )
    await tagSchemaCache.reload()

    const listeners = new Set<(ev: SyncChangeEvent) => void>()
    if (typeof EventSource !== 'undefined') {
      const es = new EventSource('/api/events')
      es.onmessage = (msg) => {
        try {
          const ev = JSON.parse(msg.data) as SyncChangeEvent & { type: string }
          if (ev.type === 'db_mutated' && (ev as any).scope === 'tag_schema') {
            tagSchemaCache.reload().catch((err) => console.error('Failed to reload tag schema cache:', err))
          }
          for (const listener of listeners) {
            listener(ev as SyncChangeEvent)
          }
        } catch {
          // Ignore malformed SSE event
        }
      }
    }

    const rawTagRepo = createRpcRepo<TagRepository>('tagRepo')
    const tagRepo = new Proxy(rawTagRepo, {
      get(target, prop, receiver) {
        const fn = Reflect.get(target, prop, receiver)
        if (typeof fn !== 'function' || typeof prop !== 'string') return fn
        if (
          prop.startsWith('create') ||
          prop.startsWith('update') ||
          prop.startsWith('delete') ||
          prop.startsWith('trash') ||
          prop.startsWith('restore') ||
          prop.startsWith('add') ||
          prop.startsWith('attach') ||
          prop.startsWith('detach') ||
          prop.startsWith('merge') ||
          prop.startsWith('demote') ||
          prop.startsWith('promote')
        ) {
          return async (...args: any[]) => {
            const res = await fn(...args)
            await tagSchemaCache.reload()
            return res
          }
        }
        return fn
      },
    })

    return {
      docRepo: createRpcRepo<DocumentRepository>('docRepo'),
      blockRepo: createRpcRepo<BlockRepository>('blockRepo'),
      tagRepo,
      queryRepo: createRpcRepo<QueryRepository>('queryRepo'),
      folderRepo: createRpcRepo<FolderRepository>('folderRepo'),
      assetRepo: createRpcRepo<AssetRepository>('assetRepo'),
      storageRootRepo: createRpcRepo<StorageRootRepository>('storageRootRepo'),
      snapshotRepo: createRpcRepo<SnapshotRepository>('snapshotRepo'),
      documentSync: createRpcRepo<DocumentSyncService>('documentSync'),
      backupService: createRpcRepo<BackupClientApi>('backupService'),
      fileSync: createRpcRepo<FileSyncClientApi>('fileSync'),
      tagSchemaCache,
      subscribeEvents: (listener: (ev: SyncChangeEvent) => void) => {
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      },
    }
  })()

  return instancePromise
}
