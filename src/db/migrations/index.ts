import { DEFAULT_STORAGE_ROOT_ID } from '../../types/domain'

export interface MigrationStatementHandle {
  bind(params?: any[]): boolean | void
  step(): boolean
  run(params?: any[]): void
  free(): boolean | void
}

export interface MigrationSqliteHandle {
  exec(sql: string): Array<{ columns: string[]; values: any[][] }>
  run(sql: string): void
  prepare(sql: string): MigrationStatementHandle
  export?(): Uint8Array
  vacuumInto?(destPath: string): void
}

export const LATEST_SCHEMA_VERSION = 5
export { DEFAULT_STORAGE_ROOT_ID }

/**
 * Extracts a block's effective timestamp (preferring `attrs.customCreatedAt` from
 * `content_json`, falling back to `created_at` with `hasTime = 1`).
 */
export function extractBlockEffectiveTime(
  contentJson: string | null | undefined,
  fallbackCreatedAt: number
): { effectiveAt: number; hasTime: number } {
  if (contentJson) {
    try {
      const parsed = JSON.parse(contentJson)
      const customCreatedAt = parsed?.attrs?.customCreatedAt
      if (typeof customCreatedAt === 'number' && Number.isFinite(customCreatedAt)) {
        return {
          effectiveAt: customCreatedAt,
          hasTime: parsed?.attrs?.customCreatedAtHasTime === false ? 0 : 1,
        }
      }
    } catch {
      // Malformed JSON falls back to created_at
    }
  }
  return {
    effectiveAt: fallbackCreatedAt,
    hasTime: 1,
  }
}

export type BeforeMigrateCallback = (
  backupData: Uint8Array,
  fromVersion: number,
  toVersion: number
) => Promise<void> | void

export type BeforeMigrateFileCallback = (
  fromVersion: number,
  toVersion: number,
  backupToFile: (destPath: string) => void
) => Promise<void> | void

export interface MigrationResult {
  fromVersion: number
  toVersion: number
  migrated: boolean
}

function getUserVersion(db: MigrationSqliteHandle): number {
  const res = db.exec('PRAGMA user_version;')
  if (res.length === 0 || res[0].values.length === 0) return 0
  return Number(res[0].values[0][0]) || 0
}

function hasAnyUserTables(db: MigrationSqliteHandle): boolean {
  const res = db.exec(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' LIMIT 1;"
  )
  return res.length > 0 && res[0].values.length > 0
}

function tableExists(db: MigrationSqliteHandle, tableName: string): boolean {
  const stmt = db.prepare(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1;"
  )
  try {
    stmt.bind([tableName])
    return stmt.step()
  } finally {
    stmt.free()
  }
}

function getTableColumns(db: MigrationSqliteHandle, tableName: string): Set<string> {
  if (!tableExists(db, tableName)) return new Set()
  const res = db.exec(`PRAGMA table_info(${tableName});`)
  if (res.length === 0) return new Set()
  return new Set(res[0].values.map((row: any[]) => String(row[1])))
}

function ensureColumn(db: MigrationSqliteHandle, tableName: string, columnName: string, definitionSql: string): void {
  if (!tableExists(db, tableName)) return
  const cols = getTableColumns(db, tableName)
  if (!cols.has(columnName)) {
    db.run(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definitionSql};`)
  }
}

function ensureDefaultStorageRoot(db: MigrationSqliteHandle): void {
  const now = Date.now()
  const stmt = db.prepare(
    `INSERT OR IGNORE INTO storage_roots (id, name, root_type, volume_marker, last_mount_path, is_online, last_seen_at)
     VALUES (?, ?, 'local_managed', ?, NULL, 1, ?);`
  )
  try {
    stmt.run([DEFAULT_STORAGE_ROOT_ID, 'Managed Local Assets', 'managed_local', now])
  } finally {
    stmt.free()
  }
}

function verifyForeignKeys(db: MigrationSqliteHandle): void {
  const fkCheck = db.exec('PRAGMA foreign_key_check;')
  if (fkCheck.length > 0 && fkCheck[0].values.length > 0) {
    const first = fkCheck[0].values[0]
    throw new Error(
      `Foreign key check failed after migration: table=${first[0]}, rowid=${first[1]}, parent=${first[2]}, fkid=${first[3]}`
    )
  }
}

/**
 * Normalizes pre-v0 legacy table variants (single-tag tag_properties,
 * tag_presets with preset_values_json, missing deleted_at/aliases columns,
 * and partial test DBs missing base tables).
 */
function normalizeLegacyV0Schema(db: MigrationSqliteHandle): void {
  // Ensure base tables exist for partial legacy DBs
  db.run(`
    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      deleted_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS blocks (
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
    CREATE TABLE IF NOT EXISTS tags (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      icon TEXT,
      color TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      deleted_at INTEGER,
      aliases TEXT
    );
    CREATE TABLE IF NOT EXISTS properties (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      options_json TEXT,
      created_at INTEGER NOT NULL,
      deleted_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS tag_relations (
      id TEXT PRIMARY KEY,
      source_tag_id TEXT NOT NULL,
      relation_name TEXT NOT NULL,
      target_tag_id TEXT NOT NULL,
      inverse_name TEXT,
      is_bidirectional INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      FOREIGN KEY(source_tag_id) REFERENCES tags(id) ON DELETE CASCADE,
      FOREIGN KEY(target_tag_id) REFERENCES tags(id) ON DELETE CASCADE
    );
  `)

  // 1. Legacy single-tag tag_properties -> global properties + many-to-many tag_properties
  const tpCols = getTableColumns(db, 'tag_properties')
  if (tpCols.has('name')) {
    db.run(`
      INSERT OR IGNORE INTO properties (id, name, type, options_json, created_at)
      SELECT id, name, type, options_json, CAST(strftime('%s', 'now') AS INTEGER) * 1000 FROM tag_properties;

      CREATE TABLE tag_properties_new (
        tag_id TEXT NOT NULL,
        property_id TEXT NOT NULL,
        sort_order INTEGER DEFAULT 0,
        PRIMARY KEY (tag_id, property_id),
        FOREIGN KEY(tag_id) REFERENCES tags(id) ON DELETE CASCADE,
        FOREIGN KEY(property_id) REFERENCES properties(id) ON DELETE CASCADE
      );
      INSERT OR IGNORE INTO tag_properties_new (tag_id, property_id)
      SELECT tag_id, id FROM tag_properties;

      DROP TABLE tag_properties;
      ALTER TABLE tag_properties_new RENAME TO tag_properties;
      CREATE INDEX IF NOT EXISTS idx_tag_props_tag ON tag_properties(tag_id);
      CREATE INDEX IF NOT EXISTS idx_tag_props_prop ON tag_properties(property_id);
    `)
  } else if (!tableExists(db, 'tag_properties')) {
    db.run(`
      CREATE TABLE IF NOT EXISTS tag_properties (
        tag_id TEXT NOT NULL,
        property_id TEXT NOT NULL,
        sort_order INTEGER DEFAULT 0,
        PRIMARY KEY (tag_id, property_id),
        FOREIGN KEY(tag_id) REFERENCES tags(id) ON DELETE CASCADE,
        FOREIGN KEY(property_id) REFERENCES properties(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_tag_props_tag ON tag_properties(tag_id);
      CREATE INDEX IF NOT EXISTS idx_tag_props_prop ON tag_properties(property_id);
    `)
  }

  // 2. Legacy tag_presets with preset_values_json column -> tag_preset_values + clean tag_presets
  const presetCols = getTableColumns(db, 'tag_presets')
  if (presetCols.has('preset_values_json')) {
    db.run(`
      CREATE TABLE IF NOT EXISTS tag_preset_values (
        preset_id TEXT NOT NULL,
        property_id TEXT NOT NULL,
        val_json TEXT NOT NULL,
        PRIMARY KEY (preset_id, property_id),
        FOREIGN KEY(preset_id) REFERENCES tag_presets(id) ON DELETE CASCADE,
        FOREIGN KEY(property_id) REFERENCES properties(id) ON DELETE CASCADE
      );
    `)

    const oldRows = db.exec('SELECT id, preset_values_json FROM tag_presets;')
    if (oldRows.length > 0 && oldRows[0].values.length > 0) {
      for (const row of oldRows[0].values) {
        const presetId = row[0] as string
        const jsonStr = (row[1] as string) || '{}'
        try {
          const valuesObj = JSON.parse(jsonStr)
          if (valuesObj && typeof valuesObj === 'object') {
            for (const [propId, val] of Object.entries(valuesObj)) {
              if (val === undefined) continue
              const propCheck = db.prepare('SELECT 1 FROM properties WHERE id = ?;')
              let propExists = false
              try {
                propCheck.bind([propId])
                propExists = propCheck.step()
              } finally {
                propCheck.free()
              }
              if (propExists) {
                const insertStmt = db.prepare(
                  'INSERT OR REPLACE INTO tag_preset_values (preset_id, property_id, val_json) VALUES (?, ?, ?);'
                )
                try {
                  insertStmt.run([presetId, propId, JSON.stringify(val)])
                } finally {
                  insertStmt.free()
                }
              }
            }
          }
        } catch (err) {
          console.error('Error migrating preset_values_json for preset ' + presetId, err)
        }
      }
    }

    db.run(`
      CREATE TABLE tag_presets_new (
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
      INSERT INTO tag_presets_new (id, tag_id, name, icon, color, created_at, updated_at)
      SELECT id, tag_id, name, icon, color, created_at, updated_at FROM tag_presets;

      DROP TABLE tag_presets;
      ALTER TABLE tag_presets_new RENAME TO tag_presets;
      CREATE INDEX IF NOT EXISTS idx_tag_presets_tag ON tag_presets(tag_id);
      CREATE INDEX IF NOT EXISTS idx_tag_presets_name ON tag_presets(name);
    `)
  } else {
    db.run(`
      CREATE TABLE IF NOT EXISTS tag_presets (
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
      CREATE TABLE IF NOT EXISTS tag_preset_values (
        preset_id TEXT NOT NULL,
        property_id TEXT NOT NULL,
        val_json TEXT NOT NULL,
        PRIMARY KEY (preset_id, property_id),
        FOREIGN KEY(preset_id) REFERENCES tag_presets(id) ON DELETE CASCADE,
        FOREIGN KEY(property_id) REFERENCES properties(id) ON DELETE CASCADE
      );
    `)
  }

  // 3. Ensure soft-delete & alias columns on base tables
  ensureColumn(db, 'documents', 'deleted_at', 'INTEGER')
  ensureColumn(db, 'tags', 'deleted_at', 'INTEGER')
  ensureColumn(db, 'tags', 'aliases', 'TEXT')
  ensureColumn(db, 'properties', 'deleted_at', 'INTEGER')
  ensureColumn(db, 'tag_presets', 'deleted_at', 'INTEGER')
}

/**
 * Lossless v0 -> v1 migration:
 * - Creates storage_roots, folders, assets, block_assets, entity_tags, entity_tag_values
 * - Adds 4 AFTER DELETE polymorphic orphan-cleanup triggers
 * - Adds folder_id & sort_order to documents
 * - Migrates block_tags & block_tag_values into entity_tags & entity_tag_values
 * - Drops legacy block_tags & block_tag_values
 * - Seeds root_local_managed storage root
 */
function migrateV0ToV1(db: MigrationSqliteHandle): void {
  normalizeLegacyV0Schema(db)

  // 1. Create v1 tables, indexes, and polymorphic cleanup triggers
  db.run(`
    CREATE TABLE IF NOT EXISTS storage_roots (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      root_type TEXT NOT NULL DEFAULT 'local',
      volume_marker TEXT NOT NULL,
      last_mount_path TEXT,
      is_online INTEGER NOT NULL DEFAULT 1,
      last_seen_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS folders (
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
      deleted_at INTEGER,
      FOREIGN KEY(parent_id) REFERENCES folders(id) ON DELETE SET NULL,
      FOREIGN KEY(root_id) REFERENCES storage_roots(id) ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS idx_folders_parent ON folders(parent_id, sort_order);
    CREATE INDEX IF NOT EXISTS idx_folders_deleted ON folders(deleted_at);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_folders_root_path
      ON folders(root_id, relative_path) WHERE root_id IS NOT NULL AND deleted_at IS NULL;

    CREATE TABLE IF NOT EXISTS assets (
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
      deleted_at INTEGER,
      FOREIGN KEY(root_id) REFERENCES storage_roots(id) ON DELETE RESTRICT,
      FOREIGN KEY(folder_id) REFERENCES folders(id) ON DELETE SET NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_assets_root_path
      ON assets(root_id, relative_path) WHERE deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_assets_folder ON assets(folder_id);
    CREATE INDEX IF NOT EXISTS idx_assets_kind ON assets(asset_kind);
    CREATE INDEX IF NOT EXISTS idx_assets_quick_hash ON assets(quick_hash);
    CREATE INDEX IF NOT EXISTS idx_assets_fs_id ON assets(root_id, fs_file_id);
    CREATE INDEX IF NOT EXISTS idx_assets_deleted ON assets(deleted_at);

    CREATE TABLE IF NOT EXISTS block_assets (
      block_id TEXT NOT NULL,
      asset_id TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'embed',
      created_at INTEGER NOT NULL,
      PRIMARY KEY (block_id, asset_id, role),
      FOREIGN KEY(block_id) REFERENCES blocks(id) ON DELETE CASCADE,
      FOREIGN KEY(asset_id) REFERENCES assets(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_block_assets_asset ON block_assets(asset_id);

    CREATE TABLE IF NOT EXISTS entity_tags (
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      tag_id TEXT NOT NULL,
      instance_id TEXT NOT NULL DEFAULT '',
      preset_id TEXT,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (entity_type, entity_id, tag_id, instance_id),
      FOREIGN KEY(tag_id) REFERENCES tags(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_et_type_tag ON entity_tags(entity_type, tag_id);
    CREATE INDEX IF NOT EXISTS idx_et_tag ON entity_tags(tag_id);
    CREATE INDEX IF NOT EXISTS idx_et_preset ON entity_tags(preset_id);

    CREATE TABLE IF NOT EXISTS entity_tag_values (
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
    CREATE INDEX IF NOT EXISTS idx_etv_query
      ON entity_tag_values(tag_id, property_id, entity_type, val_num_min, val_num_max);

    CREATE TRIGGER IF NOT EXISTS trg_folders_delete_tags AFTER DELETE ON folders BEGIN
      DELETE FROM entity_tags WHERE entity_type = 'folder' AND entity_id = OLD.id;
      DELETE FROM entity_tag_values WHERE entity_type = 'folder' AND entity_id = OLD.id;
    END;
    CREATE TRIGGER IF NOT EXISTS trg_documents_delete_tags AFTER DELETE ON documents BEGIN
      DELETE FROM entity_tags WHERE entity_type = 'document' AND entity_id = OLD.id;
      DELETE FROM entity_tag_values WHERE entity_type = 'document' AND entity_id = OLD.id;
    END;
    CREATE TRIGGER IF NOT EXISTS trg_blocks_delete_tags AFTER DELETE ON blocks BEGIN
      DELETE FROM entity_tags WHERE entity_type = 'block' AND entity_id = OLD.id;
      DELETE FROM entity_tag_values WHERE entity_type = 'block' AND entity_id = OLD.id;
    END;
    CREATE TRIGGER IF NOT EXISTS trg_assets_delete_tags AFTER DELETE ON assets BEGIN
      DELETE FROM entity_tags WHERE entity_type = 'asset' AND entity_id = OLD.id;
      DELETE FROM entity_tag_values WHERE entity_type = 'asset' AND entity_id = OLD.id;
    END;
  `)

  // 2. Extend documents table with folder_id & sort_order
  ensureColumn(db, 'documents', 'folder_id', 'TEXT REFERENCES folders(id) ON DELETE SET NULL')
  ensureColumn(db, 'documents', 'sort_order', "TEXT NOT NULL DEFAULT 'a0'")
  db.run(`
    CREATE INDEX IF NOT EXISTS idx_docs_deleted ON documents(deleted_at);
    CREATE INDEX IF NOT EXISTS idx_docs_folder ON documents(folder_id, sort_order);
    CREATE INDEX IF NOT EXISTS idx_blocks_doc_order ON blocks(document_id, sort_order);
    CREATE INDEX IF NOT EXISTS idx_blocks_parent ON blocks(parent_block_id);
    CREATE INDEX IF NOT EXISTS idx_tags_name ON tags(name);
    CREATE INDEX IF NOT EXISTS idx_tags_deleted ON tags(deleted_at);
    CREATE INDEX IF NOT EXISTS idx_properties_name ON properties(name);
    CREATE INDEX IF NOT EXISTS idx_properties_deleted ON properties(deleted_at);
    CREATE INDEX IF NOT EXISTS idx_tag_rel_source ON tag_relations(source_tag_id);
    CREATE INDEX IF NOT EXISTS idx_tag_rel_target ON tag_relations(target_tag_id);
    CREATE INDEX IF NOT EXISTS idx_tag_presets_tag ON tag_presets(tag_id);
    CREATE INDEX IF NOT EXISTS idx_tag_presets_name ON tag_presets(name);
    CREATE INDEX IF NOT EXISTS idx_tag_presets_deleted ON tag_presets(deleted_at);
    CREATE INDEX IF NOT EXISTS idx_tpv_preset ON tag_preset_values(preset_id);
    CREATE INDEX IF NOT EXISTS idx_tpv_property ON tag_preset_values(property_id);
  `)

  // 3. Losslessly copy block_tags -> entity_tags
  if (tableExists(db, 'block_tags')) {
    const btCols = getTableColumns(db, 'block_tags')
    const instanceExpr = btCols.has('instance_id') ? "COALESCE(instance_id, '')" : "''"
    const presetExpr = btCols.has('preset_id') ? 'preset_id' : 'NULL'
    db.run(`
      INSERT OR IGNORE INTO entity_tags (entity_type, entity_id, tag_id, instance_id, preset_id, created_at)
      SELECT 'block', block_id, tag_id, ${instanceExpr}, ${presetExpr}, created_at FROM block_tags;
    `)
  }

  // 4. Losslessly copy block_tag_values -> entity_tag_values
  if (tableExists(db, 'block_tag_values')) {
    const btvCols = getTableColumns(db, 'block_tag_values')
    const instanceExpr = btvCols.has('instance_id') ? "COALESCE(instance_id, '')" : "''"
    db.run(`
      INSERT OR IGNORE INTO entity_tag_values
        (entity_type, entity_id, tag_id, instance_id, property_id, val_json, val_num_min, val_num_max)
      SELECT 'block', block_id, tag_id, ${instanceExpr}, property_id, val_json, val_num_min, val_num_max
      FROM block_tag_values;
    `)
  }

  // 5. Drop legacy block_tags & block_tag_values tables
  db.run(`
    DROP TABLE IF EXISTS block_tags;
    DROP TABLE IF EXISTS block_tag_values;
  `)

  // 6. Ensure default managed storage root
  ensureDefaultStorageRoot(db)

  // 7. Clean up legacy orphan records (preserving inherited-schema property values)
  db.run(`
    DELETE FROM entity_tags WHERE tag_id NOT IN (SELECT id FROM tags);
    DELETE FROM entity_tags WHERE entity_type = 'block' AND entity_id NOT IN (SELECT id FROM blocks);
    UPDATE entity_tags SET preset_id = NULL
      WHERE preset_id IS NOT NULL AND preset_id NOT IN (SELECT id FROM tag_presets);

    DELETE FROM entity_tag_values WHERE tag_id NOT IN (SELECT id FROM tags);
    DELETE FROM entity_tag_values WHERE property_id NOT IN (SELECT id FROM properties);
    DELETE FROM entity_tag_values WHERE property_id IN (SELECT id FROM properties WHERE deleted_at IS NOT NULL);
    DELETE FROM entity_tag_values WHERE entity_type = 'block' AND entity_id NOT IN (SELECT id FROM blocks);

    DELETE FROM tag_properties WHERE tag_id NOT IN (SELECT id FROM tags);
    DELETE FROM tag_properties WHERE property_id NOT IN (SELECT id FROM properties);
    DELETE FROM tag_preset_values WHERE preset_id NOT IN (SELECT id FROM tag_presets);
    DELETE FROM tag_preset_values WHERE property_id NOT IN (SELECT id FROM properties);
    DELETE FROM tag_preset_values WHERE property_id IN (SELECT id FROM properties WHERE deleted_at IS NOT NULL);
    DELETE FROM tag_presets WHERE tag_id NOT IN (SELECT id FROM tags);
    DELETE FROM tag_relations WHERE source_tag_id NOT IN (SELECT id FROM tags) OR target_tag_id NOT IN (SELECT id FROM tags);
  `)
}

/**
 * Migrates a v1 database to v2 by adding soft-delete support (`blocks.deleted_at`)
 * and the `document_snapshots` history table.
 */
function migrateV1ToV2(db: MigrationSqliteHandle): void {
  ensureColumn(db, 'blocks', 'deleted_at', 'INTEGER')
  db.run(`
    CREATE INDEX IF NOT EXISTS idx_blocks_deleted ON blocks(document_id, deleted_at);

    CREATE TABLE IF NOT EXISTS document_snapshots (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      trigger TEXT NOT NULL,
      label TEXT,
      summary TEXT NOT NULL DEFAULT '',
      stats_json TEXT NOT NULL DEFAULT '{}',
      snapshot_json TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      FOREIGN KEY(document_id) REFERENCES documents(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_doc_snapshots_doc_time
      ON document_snapshots(document_id, created_at DESC);
  `)

  // Clean up any pre-existing orphan join rows in block_assets before FK verification
  if (tableExists(db, 'block_assets')) {
    db.run(`DELETE FROM block_assets WHERE block_id NOT IN (SELECT id FROM blocks);`)
    if (tableExists(db, 'assets')) {
      db.run(`DELETE FROM block_assets WHERE asset_id NOT IN (SELECT id FROM assets);`)
    }
  }
}

/**
 * Migrates a v2 database to v3 by adding missing lookup indexes for
 * folders(root_id, fs_file_id), assets(sha256), and entity_tag_values(property_id, ...).
 */
function migrateV2ToV3(db: MigrationSqliteHandle): void {
  db.run(`
    CREATE INDEX IF NOT EXISTS idx_folders_fs_id ON folders(root_id, fs_file_id);
    CREATE INDEX IF NOT EXISTS idx_assets_sha256 ON assets(sha256);
    CREATE INDEX IF NOT EXISTS idx_etv_property
      ON entity_tag_values(property_id, entity_type, val_num_min, val_num_max);
  `)
}

/**
 * Migrates a v3 database to v4 by adding per-document sort mode fields
 * (`documents.sort_mode`, `documents.manual_order_json`), the `sync_groups` table,
 * and `blocks.sync_group_id`.
 */
function migrateV3ToV4(db: MigrationSqliteHandle): void {
  ensureColumn(db, 'documents', 'sort_mode', "TEXT NOT NULL DEFAULT 'manual'")
  ensureColumn(db, 'documents', 'manual_order_json', 'TEXT')
  db.run(`
    CREATE TABLE IF NOT EXISTS sync_groups (
      id TEXT PRIMARY KEY,
      content_json TEXT NOT NULL,
      content_text TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `)
  ensureColumn(db, 'blocks', 'sync_group_id', 'TEXT REFERENCES sync_groups(id) ON DELETE SET NULL')
  db.run(`CREATE INDEX IF NOT EXISTS idx_blocks_sync_group ON blocks(sync_group_id);`)
}

/**
 * Migrates a v4 database to v5:
 * - documents.kind + indexes
 * - blocks.effective_at / effective_at_has_time + TS backfill from content_json.attrs.customCreatedAt
 * - assets created_at index
 * - tags & tag_presets profile fields (incl. tag_presets.aliases)
 * - tag_properties inheritable / visibility
 * - entity_tags is_primary + indexes + unique primary index + self-cleanup triggers
 * - daily_activity table + indexes + independent AFTER DELETE cleanup triggers
 * (No FTS5 table — Option B deferred.)
 */
function migrateV4ToV5(db: MigrationSqliteHandle): void {
  const hasEntityTags = tableExists(db, 'entity_tags')
  const hasEntityTagValues = tableExists(db, 'entity_tag_values')

  // 1. Documents
  if (tableExists(db, 'documents')) {
    ensureColumn(db, 'documents', 'kind', "TEXT NOT NULL DEFAULT 'note'")
    db.run(`
      CREATE INDEX IF NOT EXISTS idx_docs_kind_folder
        ON documents(kind, folder_id, sort_order) WHERE deleted_at IS NULL;
      CREATE INDEX IF NOT EXISTS idx_docs_created
        ON documents(created_at) WHERE deleted_at IS NULL;
    `)
  }

  // 2. Blocks
  if (tableExists(db, 'blocks')) {
    ensureColumn(db, 'blocks', 'effective_at', 'INTEGER NOT NULL DEFAULT 0')
    ensureColumn(db, 'blocks', 'effective_at_has_time', 'INTEGER NOT NULL DEFAULT 1')
    db.run(`UPDATE blocks SET effective_at = created_at WHERE effective_at = 0;`)

    const rows = db.exec('SELECT id, created_at, content_json FROM blocks;')
    if (rows.length > 0 && rows[0].values.length > 0) {
      const updateStmt = db.prepare(
        'UPDATE blocks SET effective_at = ?, effective_at_has_time = ? WHERE id = ?;'
      )
      try {
        for (const row of rows[0].values) {
          const id = String(row[0])
          const createdAt = Number(row[1]) || 0
          const contentJson = row[2] != null ? String(row[2]) : null
          const { effectiveAt, hasTime } = extractBlockEffectiveTime(contentJson, createdAt)
          if (effectiveAt !== createdAt || hasTime !== 1) {
            updateStmt.run([effectiveAt, hasTime, id])
          }
        }
      } finally {
        updateStmt.free()
      }
    }

    db.run(`
      CREATE INDEX IF NOT EXISTS idx_blocks_effective_at
        ON blocks(effective_at) WHERE deleted_at IS NULL;
      CREATE INDEX IF NOT EXISTS idx_blocks_created
        ON blocks(created_at) WHERE deleted_at IS NULL;
    `)
  }

  // 3. Assets
  if (tableExists(db, 'assets') && getTableColumns(db, 'assets').has('deleted_at')) {
    db.run(`
      CREATE INDEX IF NOT EXISTS idx_assets_created
        ON assets(created_at) WHERE deleted_at IS NULL;
    `)
  }

  // 4. Tags
  if (tableExists(db, 'tags')) {
    ensureColumn(db, 'tags', 'description', "TEXT NOT NULL DEFAULT ''")
    ensureColumn(db, 'tags', 'avatar_asset_id', 'TEXT REFERENCES assets(id) ON DELETE SET NULL')
    ensureColumn(db, 'tags', 'banner_asset_id', 'TEXT REFERENCES assets(id) ON DELETE SET NULL')
    ensureColumn(db, 'tags', 'badge_style_json', 'TEXT')
    ensureColumn(db, 'tags', 'instance_ui_json', 'TEXT')
    db.run(`
      CREATE INDEX IF NOT EXISTS idx_tags_created
        ON tags(created_at) WHERE deleted_at IS NULL;
    `)
    if (hasEntityTags && hasEntityTagValues) {
      db.run(`
        CREATE TRIGGER IF NOT EXISTS trg_tags_delete_self_entity_tags AFTER DELETE ON tags BEGIN
          DELETE FROM entity_tags WHERE entity_type = 'tag' AND entity_id = OLD.id;
          DELETE FROM entity_tag_values WHERE entity_type = 'tag' AND entity_id = OLD.id;
        END;
      `)
    }
  }

  // 5. Tag Presets
  if (tableExists(db, 'tag_presets')) {
    ensureColumn(db, 'tag_presets', 'aliases', 'TEXT')
    ensureColumn(db, 'tag_presets', 'description', "TEXT NOT NULL DEFAULT ''")
    ensureColumn(db, 'tag_presets', 'avatar_asset_id', 'TEXT REFERENCES assets(id) ON DELETE SET NULL')
    ensureColumn(db, 'tag_presets', 'banner_asset_id', 'TEXT REFERENCES assets(id) ON DELETE SET NULL')
    ensureColumn(db, 'tag_presets', 'badge_style_json', 'TEXT')
    if (hasEntityTags && hasEntityTagValues) {
      db.run(`
        CREATE TRIGGER IF NOT EXISTS trg_presets_delete_self_entity_tags AFTER DELETE ON tag_presets BEGIN
          DELETE FROM entity_tags WHERE entity_type = 'preset' AND entity_id = OLD.id;
          DELETE FROM entity_tag_values WHERE entity_type = 'preset' AND entity_id = OLD.id;
        END;
      `)
    }
  }

  // 6. Tag Properties
  if (tableExists(db, 'tag_properties')) {
    ensureColumn(db, 'tag_properties', 'inheritable', 'INTEGER NOT NULL DEFAULT 1')
    ensureColumn(db, 'tag_properties', 'visibility', "TEXT NOT NULL DEFAULT 'always'")
  }

  // 7. Entity Tags
  if (hasEntityTags) {
    ensureColumn(db, 'entity_tags', 'is_primary', 'INTEGER NOT NULL DEFAULT 0')
    db.run(`
      CREATE INDEX IF NOT EXISTS idx_et_tag_tagged_at
        ON entity_tags(tag_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_et_tagged_at
        ON entity_tags(created_at);
      CREATE INDEX IF NOT EXISTS idx_et_entity
        ON entity_tags(entity_type, entity_id);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_et_entity_primary
        ON entity_tags(entity_type, entity_id) WHERE is_primary = 1;
    `)
  }

  // 8. Daily Activity + independent cleanup triggers
  db.run(`
    CREATE TABLE IF NOT EXISTS daily_activity (
      day_key TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      action TEXT NOT NULL,
      last_at INTEGER NOT NULL,
      PRIMARY KEY (day_key, entity_type, entity_id, action)
    );
    CREATE INDEX IF NOT EXISTS idx_daily_activity_day_action
      ON daily_activity(day_key, action, entity_type);
    CREATE INDEX IF NOT EXISTS idx_daily_activity_entity
      ON daily_activity(entity_type, entity_id);
  `)

  if (tableExists(db, 'documents')) {
    db.run(`
      CREATE TRIGGER IF NOT EXISTS trg_documents_delete_activity AFTER DELETE ON documents BEGIN
        DELETE FROM daily_activity WHERE entity_type = 'document' AND entity_id = OLD.id;
      END;
    `)
  }
  if (tableExists(db, 'blocks')) {
    db.run(`
      CREATE TRIGGER IF NOT EXISTS trg_blocks_delete_activity AFTER DELETE ON blocks BEGIN
        DELETE FROM daily_activity WHERE entity_type = 'block' AND entity_id = OLD.id;
      END;
    `)
  }
  if (tableExists(db, 'assets')) {
    db.run(`
      CREATE TRIGGER IF NOT EXISTS trg_assets_delete_activity AFTER DELETE ON assets BEGIN
        DELETE FROM daily_activity WHERE entity_type = 'asset' AND entity_id = OLD.id;
      END;
    `)
  }
  if (tableExists(db, 'tags')) {
    db.run(`
      CREATE TRIGGER IF NOT EXISTS trg_tags_delete_activity AFTER DELETE ON tags BEGIN
        DELETE FROM daily_activity WHERE entity_type = 'tag' AND entity_id = OLD.id;
      END;
    `)
  }
}

/**
 * Runs PRAGMA user_version-based schema initialization or lossless sequential migrations.
 */
export async function runDatabaseMigrations(
  db: MigrationSqliteHandle,
  schemaSql: string,
  onBeforeMigrate?: BeforeMigrateCallback,
  onBeforeMigrateFile?: BeforeMigrateFileCallback
): Promise<MigrationResult> {
  const currentVersion = getUserVersion(db)

  if (currentVersion > LATEST_SCHEMA_VERSION) {
    throw new Error(
      `Unsupported database schema version ${currentVersion} (app supports up to v${LATEST_SCHEMA_VERSION}). Please update the application.`
    )
  }

  if (currentVersion === LATEST_SCHEMA_VERSION) {
    db.run('PRAGMA foreign_keys = ON;')
    db.run('PRAGMA recursive_triggers = ON;')
    ensureDefaultStorageRoot(db)
    return {
      fromVersion: currentVersion,
      toVersion: LATEST_SCHEMA_VERSION,
      migrated: false,
    }
  }

  // Fresh empty database -> execute latest baseline schema directly
  if (currentVersion === 0 && !hasAnyUserTables(db)) {
    db.run('PRAGMA foreign_keys = OFF;')
    db.run('BEGIN TRANSACTION;')
    try {
      db.run(schemaSql)
      ensureDefaultStorageRoot(db)
      verifyForeignKeys(db)
      db.run(`PRAGMA user_version = ${LATEST_SCHEMA_VERSION};`)
      db.run('COMMIT;')
    } catch (err) {
      try {
        db.run('ROLLBACK;')
      } catch {}
      db.run('PRAGMA foreign_keys = ON;')
      db.run('PRAGMA recursive_triggers = ON;')
      throw err
    }

    db.run('PRAGMA foreign_keys = ON;')
    db.run('PRAGMA recursive_triggers = ON;')
    return {
      fromVersion: 0,
      toVersion: LATEST_SCHEMA_VERSION,
      migrated: false,
    }
  }

  // Existing older database -> backup before migrating, then run atomic migration
  if (onBeforeMigrateFile && db.vacuumInto) {
    await onBeforeMigrateFile(currentVersion, LATEST_SCHEMA_VERSION, (destPath) =>
      db.vacuumInto!(destPath)
    )
  } else if (onBeforeMigrate && db.export) {
    const backupData = db.export()
    await onBeforeMigrate(backupData, currentVersion, LATEST_SCHEMA_VERSION)
  }

  db.run('PRAGMA foreign_keys = OFF;')
  db.run('BEGIN TRANSACTION;')
  try {
    if (currentVersion < 1) {
      migrateV0ToV1(db)
    }
    if (currentVersion < 2) {
      migrateV1ToV2(db)
    }
    if (currentVersion < 3) {
      migrateV2ToV3(db)
    }
    if (currentVersion < 4) {
      migrateV3ToV4(db)
    }
    if (currentVersion < 5) {
      migrateV4ToV5(db)
    }

    verifyForeignKeys(db)
    db.run(`PRAGMA user_version = ${LATEST_SCHEMA_VERSION};`)
    db.run('COMMIT;')
  } catch (err) {
    try {
      db.run('ROLLBACK;')
    } catch {}
    db.run('PRAGMA foreign_keys = ON;')
    db.run('PRAGMA recursive_triggers = ON;')
    throw err
  }

  db.run('PRAGMA foreign_keys = ON;')
  db.run('PRAGMA recursive_triggers = ON;')

  return {
    fromVersion: currentVersion,
    toVersion: LATEST_SCHEMA_VERSION,
    migrated: true,
  }
}
