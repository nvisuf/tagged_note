import { describe, it, expect, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import initSqlJs from 'sql.js'
import {
  createSqliteAdapter,
  DEFAULT_STORAGE_ROOT_ID,
  LATEST_SCHEMA_VERSION,
  SCHEMA_SQL,
} from '../sqlite-adapter'
import { createNodeSqliteAdapter } from '../../server/node-sqlite-adapter'
import { DocumentRepository } from '../repositories/document-repo'
import { BlockRepository } from '../repositories/block-repo'
import { TagRepository } from '../repositories/tag-repo'
import { FolderRepository } from '../repositories/folder-repo'
import { AssetRepository } from '../repositories/asset-repo'

describe('Database Schema v0 -> v1 Migrations & Triggers', () => {
  it('initializes fresh database directly at user_version = 1 with default storage root and PRAGMAs', async () => {
    const db = await createSqliteAdapter({ inMemory: true })

    const versionRow = db.queryOne<{ user_version: number }>('PRAGMA user_version;')
    expect(versionRow?.user_version).toBe(LATEST_SCHEMA_VERSION)

    const fkRow = db.queryOne<{ foreign_keys: number }>('PRAGMA foreign_keys;')
    expect(fkRow?.foreign_keys).toBe(1)

    const rtRow = db.queryOne<{ recursive_triggers: number }>('PRAGMA recursive_triggers;')
    expect(rtRow?.recursive_triggers).toBe(1)

    const root = db.queryOne<{ id: string; root_type: string }>(
      'SELECT id, root_type FROM storage_roots WHERE id = ?',
      [DEFAULT_STORAGE_ROOT_ID]
    )
    expect(root).toEqual({ id: DEFAULT_STORAGE_ROOT_ID, root_type: 'local_managed' })

    const legacyTables = db.query<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('block_tags', 'block_tag_values')"
    )
    expect(legacyTables).toEqual([])
  })

  it('losslessly migrates a populated v0 database to v1, invokes backup callback, and skips re-migration', async () => {
    const SQL = await initSqlJs()
    const rawDb = new SQL.Database()

    // Construct a complete v0 database (user_version = 0)
    rawDb.run(`
      CREATE TABLE documents (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
      );
      CREATE TABLE blocks (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL,
        parent_block_id TEXT,
        type TEXT NOT NULL DEFAULT 'paragraph',
        content_json TEXT NOT NULL,
        content_text TEXT NOT NULL,
        sort_order TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY(document_id) REFERENCES documents(id) ON DELETE CASCADE
      );
      CREATE TABLE tags (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        icon TEXT,
        color TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER,
        aliases TEXT
      );
      CREATE TABLE block_tags (
        block_id TEXT NOT NULL,
        tag_id TEXT NOT NULL,
        instance_id TEXT NOT NULL DEFAULT '',
        preset_id TEXT,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (block_id, tag_id, instance_id)
      );
      CREATE TABLE properties (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        type TEXT NOT NULL,
        options_json TEXT,
        created_at INTEGER NOT NULL,
        deleted_at INTEGER
      );
      CREATE TABLE tag_properties (
        tag_id TEXT NOT NULL,
        property_id TEXT NOT NULL,
        sort_order INTEGER DEFAULT 0,
        PRIMARY KEY (tag_id, property_id)
      );
      CREATE TABLE block_tag_values (
        block_id TEXT NOT NULL,
        tag_id TEXT NOT NULL,
        instance_id TEXT NOT NULL DEFAULT '',
        property_id TEXT NOT NULL,
        val_json TEXT NOT NULL,
        val_num_min REAL,
        val_num_max REAL,
        PRIMARY KEY (block_id, tag_id, instance_id, property_id)
      );
      CREATE TABLE tag_relations (
        id TEXT PRIMARY KEY,
        source_tag_id TEXT NOT NULL,
        relation_name TEXT NOT NULL,
        target_tag_id TEXT NOT NULL,
        inverse_name TEXT,
        is_bidirectional INTEGER NOT NULL DEFAULT 0,
        notes TEXT
      );
      CREATE TABLE tag_presets (
        id TEXT PRIMARY KEY,
        tag_id TEXT NOT NULL,
        name TEXT NOT NULL,
        icon TEXT,
        color TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
      );
      CREATE TABLE tag_preset_values (
        preset_id TEXT NOT NULL,
        property_id TEXT NOT NULL,
        val_json TEXT NOT NULL,
        PRIMARY KEY (preset_id, property_id)
      );

      INSERT INTO documents VALUES ('doc_v0', 'V0 文档', 100, 200, NULL);
      INSERT INTO blocks VALUES ('b_parent', 'doc_v0', NULL, 'boxBlock', '{"type":"boxBlock"}', '父块', 'a0', 100, 200);
      INSERT INTO blocks VALUES ('b_child', 'doc_v0', 'b_parent', 'paragraph', '{"type":"paragraph"}', '子块', 'a1', 101, 201);

      INSERT INTO tags VALUES ('tag_char', '人物', '👤', '#3b82f6', 100, 200, NULL, '["角色"]');
      INSERT INTO tags VALUES ('tag_vergil', '维吉尔', '🗡️', '#2563eb', 100, 200, NULL, '["V哥"]');

      INSERT INTO properties VALUES ('prop_age', '年龄', 'range', NULL, 100, NULL);
      INSERT INTO properties VALUES ('prop_weapon', '武器', 'text', NULL, 100, NULL);

      INSERT INTO tag_properties VALUES ('tag_char', 'prop_age', 0);
      INSERT INTO tag_properties VALUES ('tag_vergil', 'prop_weapon', 0);

      INSERT INTO tag_relations VALUES ('rel_tax', 'tag_char', 'parent_category', 'tag_vergil', 'sub_category', 0, NULL);

      INSERT INTO tag_presets VALUES ('preset_3v', 'tag_vergil', '3V', '⚡', '#f59e0b', 100, 200, NULL);
      INSERT INTO tag_preset_values VALUES ('preset_3v', 'prop_weapon', '"阎魔刀"');

      INSERT INTO block_tags VALUES ('b_parent', 'tag_vergil', '', 'preset_3v', 150);
      INSERT INTO block_tags VALUES ('b_child', 'tag_vergil', 'inst_2', NULL, 151);

      INSERT INTO block_tag_values VALUES ('b_parent', 'tag_vergil', '', 'prop_weapon', '"阎魔刀"', NULL, NULL);
      INSERT INTO block_tag_values VALUES ('b_child', 'tag_vergil', 'inst_2', 'prop_age', '{"min":25,"max":45}', 25, 45);
    `)

    const v0Bytes = rawDb.export()
    rawDb.close()

    const onBeforeMigrate = vi.fn()
    let latestPersisted: Uint8Array | null = null

    const db = await createSqliteAdapter({
      initialData: v0Bytes,
      onBeforeMigrate,
      onPersist: (data) => {
        latestPersisted = data
      },
    })

    // 1. Pre-migration backup fired once with exact v0 bytes
    expect(onBeforeMigrate).toHaveBeenCalledTimes(1)
    expect(onBeforeMigrate.mock.calls[0][0]).toEqual(v0Bytes)
    expect(onBeforeMigrate.mock.calls[0][1]).toBe(0)
    expect(onBeforeMigrate.mock.calls[0][2]).toBe(LATEST_SCHEMA_VERSION)
    expect(latestPersisted).not.toBeNull()

    // 2. user_version bumped to LATEST_SCHEMA_VERSION (2) and legacy tables dropped
    const versionRow = db.queryOne<{ user_version: number }>('PRAGMA user_version;')
    expect(versionRow?.user_version).toBe(LATEST_SCHEMA_VERSION)
    expect(
      db.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('block_tags', 'block_tag_values')")
    ).toEqual([])

    // 3. All v0 data preserved losslessly
    const docRepo = new DocumentRepository(db)
    const blockRepo = new BlockRepository(db)
    const tagRepo = new TagRepository(db)

    const doc = docRepo.getDocument('doc_v0')
    expect(doc?.title).toBe('V0 文档')
    expect(doc?.folder_id ?? null).toBeNull()
    expect(doc?.sort_order).toBe('a0')

    expect(blockRepo.getBlocksByDocument('doc_v0').map((b) => b.id)).toEqual(['b_parent', 'b_child'])
    expect(tagRepo.getTag('tag_vergil')?.aliases).toEqual(['V哥'])
    expect(tagRepo.getAncestorTagIds('tag_vergil')).toEqual(['tag_char'])
    expect(tagRepo.getPreset('preset_3v')?.preset_values).toEqual({ prop_weapon: '阎魔刀' })

    const parentInstances = tagRepo.getBlockTagInstances('b_parent')
    expect(parentInstances).toHaveLength(1)
    expect(parentInstances[0].tag_id).toBe('tag_vergil')
    expect(parentInstances[0].preset_id).toBe('preset_3v')

    const parentVals = tagRepo.getBlockTagValues('b_parent', 'tag_vergil', '')
    expect(parentVals).toHaveLength(1)
    expect(JSON.parse(parentVals[0].val_json)).toBe('阎魔刀')

    // Inherited-schema property value (prop_age on tag_vergil) is also preserved!
    const childVals = tagRepo.getBlockTagValues('b_child', 'tag_vergil', 'inst_2')
    expect(childVals).toHaveLength(1)
    expect(childVals[0].property_id).toBe('prop_age')
    expect(childVals[0].val_num_min).toBe(25)
    expect(childVals[0].val_num_max).toBe(45)

    // 4. Re-opening migrated v1 DB skips migration & backup callback
    const onBeforeMigrateReopen = vi.fn()
    const reopened = await createSqliteAdapter({
      initialData: latestPersisted!,
      onBeforeMigrate: onBeforeMigrateReopen,
    })
    expect(onBeforeMigrateReopen).not.toHaveBeenCalled()
    expect(new TagRepository(reopened).getBlockTags('b_parent')).toEqual(['tag_vergil'])
  })

  it('refuses to mount a database with user_version > LATEST_SCHEMA_VERSION', async () => {
    const SQL = await initSqlJs()
    const rawDb = new SQL.Database()
    rawDb.run('PRAGMA user_version = 99;')
    const bytes = rawDb.export()
    rawDb.close()

    await expect(createSqliteAdapter({ initialData: bytes })).rejects.toThrow(/Unsupported database schema version 99/)
  })

  it('rolls back v0 -> v1 migration if PRAGMA foreign_key_check fails', async () => {
    const SQL = await initSqlJs()
    const rawDb = new SQL.Database()
    rawDb.run(`
      CREATE TABLE documents (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
      );
      CREATE TABLE blocks (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL,
        parent_block_id TEXT,
        type TEXT NOT NULL DEFAULT 'paragraph',
        content_json TEXT NOT NULL,
        content_text TEXT NOT NULL,
        sort_order TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY(document_id) REFERENCES documents(id) ON DELETE CASCADE
      );
      -- Insert orphan block pointing to missing document_id while FK is OFF
      INSERT INTO blocks VALUES ('b_orphan', 'doc_missing', NULL, 'paragraph', '{}', 'broken', 'a0', 1, 1);
    `)
    const brokenBytes = rawDb.export()
    rawDb.close()

    await expect(createSqliteAdapter({ initialData: brokenBytes })).rejects.toThrow(/Foreign key check failed/)
  })

  it('cleans polymorphic entity_tags and entity_tag_values via AFTER DELETE triggers (including cascade)', async () => {
    const db = await createSqliteAdapter({ inMemory: true })
    const docRepo = new DocumentRepository(db)
    const blockRepo = new BlockRepository(db)
    const tagRepo = new TagRepository(db)
    const folderRepo = new FolderRepository(db)
    const assetRepo = new AssetRepository(db)

    tagRepo.createTag({ id: 't1', name: '测试标签' })
    const prop = tagRepo.createProperty({ id: 'p1', name: '备注', type: 'text' })
    tagRepo.attachPropertyToTag('t1', prop.id)

    const folder = folderRepo.createFolder({ id: 'f1', name: '文件夹' })
    const doc1 = docRepo.createDocument({ id: 'd1', title: '文档1', folder_id: folder.id })
    const doc2 = docRepo.createDocument({ id: 'd2', title: '文档2' })
    const b1 = blockRepo.createBlock({
      id: 'b1',
      document_id: doc1.id,
      type: 'paragraph',
      content_json: '{}',
      content_text: 'block 1',
      sort_order: 'a0',
    })
    const b2 = blockRepo.createBlock({
      id: 'b2',
      document_id: doc2.id,
      type: 'paragraph',
      content_json: '{}',
      content_text: 'block 2',
      sort_order: 'a0',
    })
    const asset = assetRepo.createAsset({
      id: 'a1',
      relative_path: 'assets/demo.png',
      original_name: 'demo.png',
      ext: 'png',
      mime_type: 'image/png',
      asset_kind: 'image',
    })

    // Tag all 4 entity types + set property values
    for (const [type, id] of [
      ['folder', folder.id],
      ['document', doc1.id],
      ['block', b1.id],
      ['block', b2.id],
      ['asset', asset.id],
    ] as const) {
      tagRepo.setEntityTags(type, id, ['t1'])
      tagRepo.setEntityTagValue({
        entity_type: type,
        entity_id: id,
        tag_id: 't1',
        property_id: prop.id,
        val_json: JSON.stringify(`val_${id}`),
      })
    }

    // 1. Delete single block b2 -> trigger clears b2 tags & values
    blockRepo.deleteBlock(b2.id)
    expect(db.query('SELECT * FROM entity_tags WHERE entity_id = ?', [b2.id])).toEqual([])
    expect(db.query('SELECT * FROM entity_tag_values WHERE entity_id = ?', [b2.id])).toEqual([])

    // 2. Delete document d1 -> clears d1 tags/values AND cascades delete to b1 -> recursive trigger clears b1 tags/values
    docRepo.deleteDocument(doc1.id)
    expect(db.query('SELECT * FROM entity_tags WHERE entity_id IN (?, ?)', [doc1.id, b1.id])).toEqual([])
    expect(db.query('SELECT * FROM entity_tag_values WHERE entity_id IN (?, ?)', [doc1.id, b1.id])).toEqual([])

    // 3. Delete folder f1 -> trigger clears f1 tags/values
    folderRepo.deleteFolder(folder.id)
    expect(db.query('SELECT * FROM entity_tags WHERE entity_id = ?', [folder.id])).toEqual([])
    expect(db.query('SELECT * FROM entity_tag_values WHERE entity_id = ?', [folder.id])).toEqual([])

    // 4. Delete asset a1 -> trigger clears a1 tags/values
    assetRepo.deleteAsset(asset.id)
    expect(db.query('SELECT * FROM entity_tags WHERE entity_id = ?', [asset.id])).toEqual([])
    expect(db.query('SELECT * FROM entity_tag_values WHERE entity_id = ?', [asset.id])).toEqual([])
  })

  it('losslessly migrates a populated v1 database to v2 (blocks.deleted_at + document_snapshots)', async () => {
    const SQL = await initSqlJs()
    const rawDb = new SQL.Database()

    rawDb.run(`
      PRAGMA user_version = 1;
      CREATE TABLE storage_roots (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        root_type TEXT NOT NULL DEFAULT 'local',
        volume_marker TEXT NOT NULL,
        last_mount_path TEXT,
        is_online INTEGER NOT NULL DEFAULT 1,
        last_seen_at INTEGER NOT NULL
      );
      CREATE TABLE folders (
        id TEXT PRIMARY KEY,
        parent_id TEXT,
        root_id TEXT,
        relative_path TEXT,
        fs_file_id TEXT,
        name TEXT NOT NULL,
        icon TEXT,
        color TEXT,
        sort_order TEXT NOT NULL DEFAULT 'a0',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
      );
      CREATE TABLE documents (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        folder_id TEXT,
        sort_order TEXT NOT NULL DEFAULT 'a0',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
      );
      CREATE TABLE blocks (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL,
        parent_block_id TEXT,
        type TEXT NOT NULL DEFAULT 'paragraph',
        content_json TEXT NOT NULL,
        content_text TEXT NOT NULL,
        sort_order TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY(document_id) REFERENCES documents(id) ON DELETE CASCADE
      );
      CREATE TABLE tags (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        icon TEXT,
        color TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER,
        aliases TEXT
      );
      CREATE TABLE entity_tags (
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        tag_id TEXT NOT NULL,
        instance_id TEXT NOT NULL DEFAULT '',
        preset_id TEXT,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (entity_type, entity_id, tag_id, instance_id)
      );
      CREATE TABLE entity_tag_values (
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        tag_id TEXT NOT NULL,
        instance_id TEXT NOT NULL DEFAULT '',
        property_id TEXT NOT NULL,
        val_json TEXT NOT NULL,
        val_num_min REAL,
        val_num_max REAL,
        PRIMARY KEY (entity_type, entity_id, tag_id, instance_id, property_id)
      );
      CREATE TABLE assets (
        id TEXT PRIMARY KEY,
        root_id TEXT NOT NULL,
        relative_path TEXT NOT NULL,
        sha256 TEXT,
        original_name TEXT NOT NULL,
        ext TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        asset_kind TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE block_assets (
        block_id TEXT NOT NULL,
        asset_id TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'inline',
        created_at INTEGER NOT NULL,
        PRIMARY KEY (block_id, asset_id, role),
        FOREIGN KEY(block_id) REFERENCES blocks(id) ON DELETE CASCADE,
        FOREIGN KEY(asset_id) REFERENCES assets(id) ON DELETE CASCADE
      );
      INSERT INTO documents VALUES ('d_v1', 'V1 Doc', NULL, 'a0', 100, 100, NULL);
      INSERT INTO blocks VALUES ('b_v1', 'd_v1', NULL, 'boxBlock', '{"type":"boxBlock","content":[{"type":"paragraph"}]}', 'hello v1', 'a0', 100, 100);
      INSERT INTO tags VALUES ('t_v1', 'TagV1', NULL, NULL, 100, 100, NULL, NULL);
      INSERT INTO entity_tags VALUES ('block', 'b_v1', 't_v1', '', NULL, 100);
      INSERT INTO assets VALUES ('a_v1', 'root_local_managed', 'assets/a.png', NULL, 'a.png', 'png', 'image/png', 'image', 100, 100);
      INSERT INTO block_assets VALUES ('b_v1', 'a_v1', 'inline', 100);
      INSERT INTO block_assets VALUES ('b_missing', 'a_v1', 'inline', 100);
    `)
    const v1Bytes = rawDb.export()
    rawDb.close()

    const onBeforeMigrate = vi.fn()
    const db = await createSqliteAdapter({ initialData: v1Bytes, onBeforeMigrate })

    expect(onBeforeMigrate).toHaveBeenCalledTimes(1)
    expect(onBeforeMigrate.mock.calls[0][1]).toBe(1)
    expect(onBeforeMigrate.mock.calls[0][2]).toBe(LATEST_SCHEMA_VERSION)

    const versionRow = db.queryOne<{ user_version: number }>('PRAGMA user_version;')
    expect(versionRow?.user_version).toBe(LATEST_SCHEMA_VERSION)

    const blockCols = db.query<{ name: string }>('PRAGMA table_info(blocks);')
    expect(blockCols.some((c) => c.name === 'deleted_at')).toBe(true)

    const snapTable = db.queryOne<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'document_snapshots';"
    )
    expect(snapTable?.name).toBe('document_snapshots')

    // Valid block_assets row kept; orphan row cleaned up
    expect(db.query('SELECT block_id, asset_id FROM block_assets')).toEqual([
      { block_id: 'b_v1', asset_id: 'a_v1' },
    ])
    expect(db.query('PRAGMA foreign_key_check;')).toEqual([])

    const blockRepo = new BlockRepository(db)
    const tagRepo = new TagRepository(db)
    const b = blockRepo.getBlock('b_v1')
    expect(b?.content_text).toBe('hello v1')
    expect(b?.deleted_at ?? null).toBeNull()
    expect(tagRepo.getBlockTags('b_v1')).toEqual(['t_v1'])
  })

  it('adds v3 lookup indexes on fresh databases and when migrating from v2 to v3', async () => {
    const fresh = await createSqliteAdapter({ inMemory: true })
    const freshIndexes = fresh
      .query<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'index'")
      .map((r) => r.name)
    expect(freshIndexes).toContain('idx_folders_fs_id')
    expect(freshIndexes).toContain('idx_assets_sha256')
    expect(freshIndexes).toContain('idx_etv_property')

    const SQL = await initSqlJs()
    const rawDb = new SQL.Database()
    rawDb.run(`
      PRAGMA user_version = 2;
      CREATE TABLE storage_roots (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        root_type TEXT NOT NULL DEFAULT 'local',
        volume_marker TEXT NOT NULL,
        last_mount_path TEXT,
        is_online INTEGER NOT NULL DEFAULT 1,
        last_seen_at INTEGER NOT NULL
      );
      CREATE TABLE folders (
        id TEXT PRIMARY KEY,
        parent_id TEXT,
        root_id TEXT,
        relative_path TEXT,
        fs_file_id TEXT,
        name TEXT NOT NULL,
        icon TEXT,
        color TEXT,
        sort_order TEXT NOT NULL DEFAULT 'a0',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
      );
      CREATE TABLE assets (
        id TEXT PRIMARY KEY,
        root_id TEXT NOT NULL,
        folder_id TEXT,
        relative_path TEXT NOT NULL,
        fs_file_id TEXT,
        quick_hash TEXT,
        sha256 TEXT,
        original_name TEXT NOT NULL,
        ext TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        asset_kind TEXT NOT NULL,
        size_bytes INTEGER NOT NULL DEFAULT 0,
        thumb_path TEXT,
        preview_status TEXT NOT NULL DEFAULT 'pending',
        rating INTEGER NOT NULL DEFAULT 0,
        annotation TEXT NOT NULL DEFAULT '',
        source_url TEXT,
        meta_json TEXT NOT NULL DEFAULT '{}',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        missing_at INTEGER,
        deleted_at INTEGER
      );
      CREATE TABLE documents (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        folder_id TEXT,
        sort_order TEXT NOT NULL DEFAULT 'a0',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
      );
      CREATE TABLE blocks (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL,
        parent_block_id TEXT,
        type TEXT NOT NULL DEFAULT 'paragraph',
        content_json TEXT NOT NULL,
        content_text TEXT NOT NULL,
        sort_order TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
      );
      CREATE TABLE entity_tag_values (
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        tag_id TEXT NOT NULL,
        instance_id TEXT NOT NULL DEFAULT '',
        property_id TEXT NOT NULL,
        val_json TEXT NOT NULL,
        val_num_min REAL,
        val_num_max REAL,
        PRIMARY KEY (entity_type, entity_id, tag_id, instance_id, property_id)
      );
    `)
    const v2Bytes = rawDb.export()
    rawDb.close()

    const onBeforeMigrate = vi.fn()
    const migrated = await createSqliteAdapter({ initialData: v2Bytes, onBeforeMigrate })
    expect(onBeforeMigrate).toHaveBeenCalledTimes(1)
    expect(onBeforeMigrate.mock.calls[0][1]).toBe(2)
    expect(onBeforeMigrate.mock.calls[0][2]).toBe(LATEST_SCHEMA_VERSION)
    expect(migrated.queryOne<{ user_version: number }>('PRAGMA user_version;')?.user_version).toBe(
      LATEST_SCHEMA_VERSION
    )

    const migratedIndexes = migrated
      .query<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'index'")
      .map((r) => r.name)
    expect(migratedIndexes).toContain('idx_folders_fs_id')
    expect(migratedIndexes).toContain('idx_assets_sha256')
    expect(migratedIndexes).toContain('idx_etv_property')
    expect(migratedIndexes).toContain('idx_blocks_sync_group')

    const syncGroupTable = migrated.queryOne<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sync_groups'"
    )
    expect(syncGroupTable?.name).toBe('sync_groups')
    const docCols = migrated
      .query<{ name: string }>('PRAGMA table_info(documents)')
      .map((r) => r.name)
    expect(docCols).toContain('sort_mode')
    expect(docCols).toContain('manual_order_json')
    expect(docCols).toContain('kind')
  })

  it('initializes fresh v5 database without tags_fts and with all v5 tables, columns, indexes, and triggers', async () => {
    const db = await createSqliteAdapter({ inMemory: true })
    expect(LATEST_SCHEMA_VERSION).toBe(5)
    expect(db.queryOne<{ user_version: number }>('PRAGMA user_version;')?.user_version).toBe(5)

    // FTS5 explicitly deferred (Option B)
    const ftsTable = db.queryOne<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'tags_fts'"
    )
    expect(ftsTable).toBeNull()

    const tables = db.query<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'").map((r) => r.name)
    expect(tables).toContain('daily_activity')

    const indexes = db.query<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'index'").map((r) => r.name)
    for (const idx of [
      'idx_docs_kind_folder',
      'idx_docs_created',
      'idx_blocks_effective_at',
      'idx_blocks_created',
      'idx_assets_created',
      'idx_tags_created',
      'idx_et_tag_tagged_at',
      'idx_et_tagged_at',
      'idx_et_entity',
      'idx_et_entity_primary',
      'idx_daily_activity_day_action',
      'idx_daily_activity_entity',
    ]) {
      expect(indexes).toContain(idx)
    }

    const triggers = db
      .query<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'trigger'")
      .map((r) => r.name)
    for (const trg of [
      'trg_tags_delete_self_entity_tags',
      'trg_presets_delete_self_entity_tags',
      'trg_documents_delete_activity',
      'trg_blocks_delete_activity',
      'trg_assets_delete_activity',
      'trg_tags_delete_activity',
    ]) {
      expect(triggers).toContain(trg)
    }

    const presetCols = db.query<{ name: string }>('PRAGMA table_info(tag_presets)').map((r) => r.name)
    expect(presetCols).toEqual(
      expect.arrayContaining(['aliases', 'description', 'avatar_asset_id', 'banner_asset_id', 'badge_style_json'])
    )

    const tpCols = db.query<{ name: string }>('PRAGMA table_info(tag_properties)').map((r) => r.name)
    expect(tpCols).toEqual(expect.arrayContaining(['inheritable', 'visibility']))
  })

  it('losslessly migrates a v4 database to v5 in sql.js with effective_at backfill, primary uniqueness, and cleanup triggers', async () => {
    const SQL = await initSqlJs()
    const rawDb = new SQL.Database()

    rawDb.run(`
      PRAGMA user_version = 4;
      CREATE TABLE storage_roots (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        root_type TEXT NOT NULL DEFAULT 'local',
        volume_marker TEXT NOT NULL,
        last_mount_path TEXT,
        is_online INTEGER NOT NULL DEFAULT 1,
        last_seen_at INTEGER NOT NULL
      );
      CREATE TABLE folders (
        id TEXT PRIMARY KEY,
        parent_id TEXT,
        root_id TEXT,
        relative_path TEXT,
        fs_file_id TEXT,
        name TEXT NOT NULL,
        icon TEXT,
        color TEXT,
        sort_order TEXT NOT NULL DEFAULT 'a0',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
      );
      CREATE TABLE documents (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        folder_id TEXT,
        sort_order TEXT NOT NULL DEFAULT 'a0',
        sort_mode TEXT NOT NULL DEFAULT 'manual',
        manual_order_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
      );
      CREATE TABLE sync_groups (
        id TEXT PRIMARY KEY,
        content_json TEXT NOT NULL,
        content_text TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE blocks (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL,
        parent_block_id TEXT,
        sync_group_id TEXT,
        type TEXT NOT NULL DEFAULT 'paragraph',
        content_json TEXT NOT NULL,
        content_text TEXT NOT NULL,
        sort_order TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER,
        FOREIGN KEY(document_id) REFERENCES documents(id) ON DELETE CASCADE
      );
      CREATE TABLE assets (
        id TEXT PRIMARY KEY,
        root_id TEXT NOT NULL,
        folder_id TEXT,
        relative_path TEXT NOT NULL,
        fs_file_id TEXT,
        quick_hash TEXT,
        sha256 TEXT,
        original_name TEXT NOT NULL,
        ext TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        asset_kind TEXT NOT NULL,
        size_bytes INTEGER NOT NULL DEFAULT 0,
        thumb_path TEXT,
        preview_status TEXT NOT NULL DEFAULT 'pending',
        rating INTEGER NOT NULL DEFAULT 0,
        annotation TEXT NOT NULL DEFAULT '',
        source_url TEXT,
        meta_json TEXT NOT NULL DEFAULT '{}',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        missing_at INTEGER,
        deleted_at INTEGER
      );
      CREATE TABLE tags (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        icon TEXT,
        color TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER,
        aliases TEXT
      );
      CREATE TABLE properties (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        type TEXT NOT NULL,
        options_json TEXT,
        created_at INTEGER NOT NULL,
        deleted_at INTEGER
      );
      CREATE TABLE tag_properties (
        tag_id TEXT NOT NULL,
        property_id TEXT NOT NULL,
        sort_order INTEGER DEFAULT 0,
        PRIMARY KEY (tag_id, property_id)
      );
      CREATE TABLE entity_tags (
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        tag_id TEXT NOT NULL,
        instance_id TEXT NOT NULL DEFAULT '',
        preset_id TEXT,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (entity_type, entity_id, tag_id, instance_id),
        FOREIGN KEY(tag_id) REFERENCES tags(id) ON DELETE CASCADE
      );
      CREATE TABLE entity_tag_values (
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        tag_id TEXT NOT NULL,
        instance_id TEXT NOT NULL DEFAULT '',
        property_id TEXT NOT NULL,
        val_json TEXT NOT NULL,
        val_num_min REAL,
        val_num_max REAL,
        PRIMARY KEY (entity_type, entity_id, tag_id, instance_id, property_id),
        FOREIGN KEY(tag_id) REFERENCES tags(id) ON DELETE CASCADE,
        FOREIGN KEY(property_id) REFERENCES properties(id) ON DELETE CASCADE
      );
      CREATE TABLE tag_presets (
        id TEXT PRIMARY KEY,
        tag_id TEXT NOT NULL,
        name TEXT NOT NULL,
        icon TEXT,
        color TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER,
        FOREIGN KEY(tag_id) REFERENCES tags(id) ON DELETE CASCADE
      );

      INSERT INTO documents VALUES ('doc_1', 'Doc 1', NULL, 'a0', 'manual', NULL, 1000, 1000, NULL);
      INSERT INTO blocks VALUES ('b_plain', 'doc_1', NULL, NULL, 'boxBlock', '{"type":"boxBlock","attrs":{},"content":[]}', 'plain', 'a0', 1000, 1000, NULL);
      INSERT INTO blocks VALUES ('b_custom_dt', 'doc_1', NULL, NULL, 'boxBlock', '{"type":"boxBlock","attrs":{"customCreatedAt":5000,"customCreatedAtHasTime":true},"content":[]}', 'custom dt', 'a1', 2000, 2000, NULL);
      INSERT INTO blocks VALUES ('b_custom_date', 'doc_1', NULL, NULL, 'boxBlock', '{"type":"boxBlock","attrs":{"customCreatedAt":9000,"customCreatedAtHasTime":false},"content":[]}', 'custom date', 'a2', 3000, 3000, NULL);
      INSERT INTO tags VALUES ('tag_type1', '人物', NULL, NULL, 100, 100, NULL, NULL);
      INSERT INTO tags VALUES ('tag_type2', 'Boss', NULL, NULL, 100, 100, NULL, NULL);
      INSERT INTO tags VALUES ('tag_target', '维吉尔', NULL, NULL, 100, 100, NULL, NULL);
      INSERT INTO properties VALUES ('prop_bio', '简介', 'text', NULL, 100, NULL);
      INSERT INTO tag_properties VALUES ('tag_type1', 'prop_bio', 0);
      INSERT INTO tag_presets VALUES ('preset_target', 'tag_target', '3V', NULL, NULL, 100, 100, NULL);
      INSERT INTO assets VALUES ('asset_1', 'root_local_managed', NULL, 'a.png', NULL, NULL, NULL, 'a.png', 'png', 'image/png', 'image', 0, NULL, 'ready', 0, '', NULL, '{}', 100, 100, NULL, NULL);
    `)

    const v4Bytes = rawDb.export()
    rawDb.close()

    let persisted: Uint8Array | null = null
    const onBeforeMigrate = vi.fn()
    const db = await createSqliteAdapter({
      initialData: v4Bytes,
      onBeforeMigrate,
      onPersist: (data) => {
        persisted = data
      },
    })

    expect(onBeforeMigrate).toHaveBeenCalledTimes(1)
    expect(onBeforeMigrate.mock.calls[0][1]).toBe(4)
    expect(onBeforeMigrate.mock.calls[0][2]).toBe(5)
    expect(db.queryOne<{ user_version: number }>('PRAGMA user_version;')?.user_version).toBe(5)
    expect(db.queryOne("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'tags_fts'")).toBeNull()

    // 1. effective_at backfill accuracy
    const blocks = db.query<{ id: string; effective_at: number; effective_at_has_time: number }>(
      'SELECT id, effective_at, effective_at_has_time FROM blocks ORDER BY id ASC'
    )
    expect(blocks).toEqual([
      { id: 'b_custom_date', effective_at: 9000, effective_at_has_time: 0 },
      { id: 'b_custom_dt', effective_at: 5000, effective_at_has_time: 1 },
      { id: 'b_plain', effective_at: 1000, effective_at_has_time: 1 },
    ])

    // 2. is_primary partial unique index prevents 2 primary types on same entity
    db.execute(
      `INSERT INTO entity_tags (entity_type, entity_id, tag_id, instance_id, is_primary, created_at)
       VALUES ('tag', 'tag_target', 'tag_type1', '', 1, 500)`
    )
    expect(() =>
      db.execute(
        `INSERT INTO entity_tags (entity_type, entity_id, tag_id, instance_id, is_primary, created_at)
         VALUES ('tag', 'tag_target', 'tag_type2', '', 1, 501)`
      )
    ).toThrow()

    // 3. Self meta-tag cleanup triggers for tag & preset
    db.execute(
      `INSERT INTO entity_tag_values (entity_type, entity_id, tag_id, instance_id, property_id, val_json)
       VALUES ('tag', 'tag_target', 'tag_type1', '', 'prop_bio', '"dark slayer"')`
    )
    db.execute(
      `INSERT INTO entity_tags (entity_type, entity_id, tag_id, instance_id, is_primary, created_at)
       VALUES ('preset', 'preset_target', 'tag_type1', '', 1, 502)`
    )
    db.execute(
      `INSERT INTO entity_tag_values (entity_type, entity_id, tag_id, instance_id, property_id, val_json)
       VALUES ('preset', 'preset_target', 'tag_type1', '', 'prop_bio', '"dmc3"')`
    )

    db.execute(`DELETE FROM tag_presets WHERE id = 'preset_target'`)
    expect(db.query(`SELECT * FROM entity_tags WHERE entity_type = 'preset' AND entity_id = 'preset_target'`)).toEqual([])
    expect(db.query(`SELECT * FROM entity_tag_values WHERE entity_type = 'preset' AND entity_id = 'preset_target'`)).toEqual([])

    db.execute(`DELETE FROM tags WHERE id = 'tag_target'`)
    expect(db.query(`SELECT * FROM entity_tags WHERE entity_type = 'tag' AND entity_id = 'tag_target'`)).toEqual([])
    expect(db.query(`SELECT * FROM entity_tag_values WHERE entity_type = 'tag' AND entity_id = 'tag_target'`)).toEqual([])

    // 4. daily_activity cleanup triggers on hard delete (document, block, asset, tag)
    for (const [et, id] of [
      ['document', 'doc_1'],
      ['block', 'b_plain'],
      ['asset', 'asset_1'],
      ['tag', 'tag_type2'],
    ] as const) {
      db.execute(
        `INSERT INTO daily_activity (day_key, entity_type, entity_id, action, last_at)
         VALUES ('2026-12-26', ?, ?, 'edited', 12345)`,
        [et, id]
      )
    }
    db.execute(`DELETE FROM blocks WHERE id = 'b_plain'`)
    expect(db.query(`SELECT * FROM daily_activity WHERE entity_type = 'block' AND entity_id = 'b_plain'`)).toEqual([])
    db.execute(`DELETE FROM documents WHERE id = 'doc_1'`)
    expect(db.query(`SELECT * FROM daily_activity WHERE entity_type = 'document' AND entity_id = 'doc_1'`)).toEqual([])
    db.execute(`DELETE FROM assets WHERE id = 'asset_1'`)
    expect(db.query(`SELECT * FROM daily_activity WHERE entity_type = 'asset' AND entity_id = 'asset_1'`)).toEqual([])
    db.execute(`DELETE FROM tags WHERE id = 'tag_type2'`)
    expect(db.query(`SELECT * FROM daily_activity WHERE entity_type = 'tag' AND entity_id = 'tag_type2'`)).toEqual([])

    // 5. Re-opening migrated DB skips re-migration
    const onBeforeMigrateReopen = vi.fn()
    await createSqliteAdapter({ initialData: persisted!, onBeforeMigrate: onBeforeMigrateReopen })
    expect(onBeforeMigrateReopen).not.toHaveBeenCalled()
  })

  it('losslessly migrates a v4 database to v5 in node:sqlite and skips re-migration', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tn-v5-mig-'))
    const dbPath = path.join(tmpDir, 'test.db')
    try {
      const seed = new DatabaseSync(dbPath)
      seed.exec(`
        PRAGMA user_version = 4;
        CREATE TABLE storage_roots (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          root_type TEXT NOT NULL DEFAULT 'local',
          volume_marker TEXT NOT NULL,
          last_mount_path TEXT,
          is_online INTEGER NOT NULL DEFAULT 1,
          last_seen_at INTEGER NOT NULL
        );
        CREATE TABLE documents (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          folder_id TEXT,
          sort_order TEXT NOT NULL DEFAULT 'a0',
          sort_mode TEXT NOT NULL DEFAULT 'manual',
          manual_order_json TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          deleted_at INTEGER
        );
        CREATE TABLE blocks (
          id TEXT PRIMARY KEY,
          document_id TEXT NOT NULL,
          parent_block_id TEXT,
          sync_group_id TEXT,
          type TEXT NOT NULL DEFAULT 'paragraph',
          content_json TEXT NOT NULL,
          content_text TEXT NOT NULL,
          sort_order TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          deleted_at INTEGER,
          FOREIGN KEY(document_id) REFERENCES documents(id) ON DELETE CASCADE
        );
        INSERT INTO documents VALUES ('d1', 'Node Doc', NULL, 'a0', 'manual', NULL, 100, 100, NULL);
        INSERT INTO blocks VALUES ('b1', 'd1', NULL, NULL, 'boxBlock', '{"type":"boxBlock","attrs":{"customCreatedAt":7777,"customCreatedAtHasTime":false}}', 'hi', 'a0', 200, 200, NULL);
      `)
      seed.close()

      const adapter = await createNodeSqliteAdapter({ dbPath, schemaSql: SCHEMA_SQL })
      expect(adapter.queryOne<{ user_version: number }>('PRAGMA user_version;')?.user_version).toBe(5)
      expect(adapter.queryOne("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'tags_fts'")).toBeNull()
      expect(
        adapter.queryOne<{ effective_at: number; effective_at_has_time: number }>(
          `SELECT effective_at, effective_at_has_time FROM blocks WHERE id = 'b1'`
        )
      ).toEqual({ effective_at: 7777, effective_at_has_time: 0 })
      adapter.close()

      const onBeforeMigrate = vi.fn()
      const reopened = await createNodeSqliteAdapter({ dbPath, schemaSql: SCHEMA_SQL, onBeforeMigrate })
      expect(onBeforeMigrate).not.toHaveBeenCalled()
      reopened.close()
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})
