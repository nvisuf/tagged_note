import { createSqliteAdapter } from './sqlite-adapter'
import { migrateBase64ImagesInDatabase } from './migrate-base64-images'
import { backfillBlockAssetsInDatabase } from './backfill-assets'
import {
  saveDatabaseToIndexedDB,
  loadDatabaseFromIndexedDB,
  saveDatabaseToLocalFile,
  loadDatabaseFromLocalFile,
  saveDatabaseBackupToIndexedDB,
  saveDatabaseBackupToLocalFile,
} from './storage'
import { DocumentRepository } from './repositories/document-repo'
import { BlockRepository } from './repositories/block-repo'
import { TagRepository } from './repositories/tag-repo'
import { QueryRepository } from './repositories/query-repo'
import { FolderRepository } from './repositories/folder-repo'
import { AssetRepository } from './repositories/asset-repo'
import { TagSchemaCache } from '../services/tag-schema-cache'
import type { DatabaseAdapter } from './adapter'

export interface AppRepositories {
  adapter: DatabaseAdapter
  docRepo: DocumentRepository
  blockRepo: BlockRepository
  tagRepo: TagRepository
  queryRepo: QueryRepository
  folderRepo: FolderRepository
  assetRepo: AssetRepository
  tagSchemaCache: TagSchemaCache
}

let instancePromise: Promise<AppRepositories> | null = null

/**
 * Singleton database service provider.
 * Ensures that across React re-renders, hot reloads, and StrictMode double-mounts,
 * there is strictly ONE shared SQLite instance and repository set.
 */
export async function getDatabaseService(): Promise<AppRepositories> {
  if (instancePromise) {
    return instancePromise
  }

  instancePromise = (async () => {
    const isNode = typeof process !== 'undefined' && Boolean(process.versions?.node)
    let initialData: Uint8Array | undefined = undefined

    if (!isNode) {
      const localFile = await loadDatabaseFromLocalFile()
      if (localFile && localFile.byteLength > 0) {
        initialData = localFile
      } else {
        const saved = await loadDatabaseFromIndexedDB()
        if (saved && saved.byteLength > 0) {
          initialData = saved
          // Migrate existing IndexedDB data to local data/tagged_note.db
          await saveDatabaseToLocalFile(saved)
        }
      }
    }

    const adapter = await createSqliteAdapter({
      initialData,
      onBeforeMigrate: async (backupData, fromVersion) => {
        if (isNode) return
        await Promise.allSettled([
          saveDatabaseBackupToLocalFile(backupData, fromVersion),
          saveDatabaseBackupToIndexedDB(backupData, fromVersion),
        ])
      },
      onPersist: async (data) => {
        const savedLocal = await saveDatabaseToLocalFile(data)
        if (!savedLocal) {
          saveDatabaseToIndexedDB(data).catch((err) =>
            console.error('IndexedDB save failed:', err)
          )
        }
      },
    })

    if (!isNode) {
      const migration = await migrateBase64ImagesInDatabase(adapter)
      if (migration.updatedBlocks > 0) {
        adapter.persistNow?.()
      }
    }

    const docRepo = new DocumentRepository(adapter)
    const blockRepo = new BlockRepository(adapter)
    const tagRepo = new TagRepository(adapter)
    const tagSchemaCache = new TagSchemaCache(adapter)
    tagRepo.setOnSchemaChange(() => tagSchemaCache.reload())
    const queryRepo = new QueryRepository(adapter, tagSchemaCache)
    const folderRepo = new FolderRepository(adapter)
    const assetRepo = new AssetRepository(adapter)

    const backfill = backfillBlockAssetsInDatabase(adapter, assetRepo)
    if (backfill.createdAssets > 0 || backfill.linkedBlockAssets > 0) {
      adapter.persistNow?.()
    }

    const docs = docRepo.listDocuments()
    const trashedDocs = docRepo.listTrashedDocuments()
    const totalDocsCount = docs.length + trashedDocs.length

    if (totalDocsCount === 0) {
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
        content_json: JSON.stringify({ type: 'doc', content: [{ type: 'text', text: 'Tagged Note 快速开始' }] }),
        content_text: 'Tagged Note 快速开始',
        sort_order: 'a0',
      })

      const b2 = blockRepo.createBlock({
        id: 'b_2',
        document_id: welcomeDoc.id,
        type: 'paragraph',
        content_json: JSON.stringify({ type: 'doc', content: [{ type: 'text', text: '这是一个本地优先的原子化 Block 笔记。可以在正文任意位置输入 # 触发标签补全。' }] }),
        content_text: '这是一个本地优先的原子化 Block 笔记。可以在正文任意位置输入 # 触发标签补全。',
        sort_order: 'a1',
      })

      tagRepo.setBlockTags(b2.id, ['tag_vergil'])
    }

    return { adapter, docRepo, blockRepo, tagRepo, queryRepo, folderRepo, assetRepo, tagSchemaCache }
  })().catch((err) => {
    instancePromise = null
    throw err
  })

  return instancePromise
}

export function resetDatabaseServiceForTesting(): void {
  instancePromise = null
}
