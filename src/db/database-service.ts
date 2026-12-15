import { createSqliteAdapter } from './sqlite-adapter'
import { migrateBase64ImagesInDatabase } from './migrate-base64-images'
import {
  saveDatabaseToIndexedDB,
  loadDatabaseFromIndexedDB,
  saveDatabaseToLocalFile,
  loadDatabaseFromLocalFile,
} from './storage'
import { DocumentRepository } from './repositories/document-repo'
import { BlockRepository } from './repositories/block-repo'
import { TagRepository } from './repositories/tag-repo'
import { QueryRepository } from './repositories/query-repo'
import type { DatabaseAdapter } from './adapter'

export interface AppRepositories {
  adapter: DatabaseAdapter
  docRepo: DocumentRepository
  blockRepo: BlockRepository
  tagRepo: TagRepository
  queryRepo: QueryRepository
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
    const queryRepo = new QueryRepository(adapter)

    let docs = docRepo.listDocuments()
    const trashedDocs = docRepo.listTrashedDocuments()
    const totalDocsCount = docs.length + trashedDocs.length

    if (totalDocsCount === 0) {
      // Create demo document only when there are truly zero documents in the database
      const welcomeDoc = docRepo.createDocument({
        id: 'doc_welcome',
        title: '欢迎使用 Tagged Note',
      })

      // Create sample tags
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

      // Create initial sample blocks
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

    return { adapter, docRepo, blockRepo, tagRepo, queryRepo }
  })().catch((err) => {
    // Reset instancePromise on failure so future attempts can retry
    instancePromise = null
    throw err
  })

  return instancePromise
}

export function resetDatabaseServiceForTesting(): void {
  instancePromise = null
}
