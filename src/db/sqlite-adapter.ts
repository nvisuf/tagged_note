import initSqlJs, { Database, SqlJsStatic } from 'sql.js'
import type { DatabaseAdapter } from './adapter'
import schemaSql from './schema.sql?raw'

export interface SqliteAdapterOptions {
  inMemory?: boolean
  initialData?: Uint8Array
  onPersist?: (data: Uint8Array) => void
}

export class SqliteAdapter implements DatabaseAdapter {
  private db: Database
  private onPersist?: (data: Uint8Array) => void
  private persistTimeout: any = null

  constructor(db: Database, onPersist?: (data: Uint8Array) => void) {
    this.db = db
    this.onPersist = onPersist
  }

  execute(sql: string, params: any[] = []): void {
    if (params.length === 0) {
      this.db.run(sql)
    } else {
      const stmt = this.db.prepare(sql)
      try {
        stmt.run(params)
      } finally {
        stmt.free()
      }
    }
    this.schedulePersist()
  }

  schedulePersist(): void {
    if (!this.onPersist) return
    if (this.persistTimeout) clearTimeout(this.persistTimeout)
    this.persistTimeout = setTimeout(() => {
      this.persistNow()
    }, 200)
  }

  persistNow(): void {
    if (!this.onPersist) return
    if (this.persistTimeout) {
      clearTimeout(this.persistTimeout)
      this.persistTimeout = null
    }
    try {
      const data = this.exportData()
      this.onPersist(data)
    } catch (err) {
      console.error('Failed to export SQLite data:', err)
    }
  }

  query<T = any>(sql: string, params: any[] = []): T[] {
    const stmt = this.db.prepare(sql)
    const results: T[] = []
    try {
      stmt.bind(params)
      while (stmt.step()) {
        results.push(stmt.getAsObject() as T)
      }
    } finally {
      stmt.free()
    }
    return results
  }

  queryOne<T = any>(sql: string, params: any[] = []): T | null {
    const list = this.query<T>(sql, params)
    return list.length > 0 ? list[0] : null
  }

  exportData(): Uint8Array {
    return this.db.export()
  }

  close(): void {
    this.db.close()
  }
}

// Single Source of Truth from schema.sql
export const SCHEMA_SQL = schemaSql

let sqlPromise: Promise<SqlJsStatic> | null = null

export async function createSqliteAdapter(options: SqliteAdapterOptions = {}): Promise<DatabaseAdapter> {
  if (!sqlPromise) {
    const isNode = typeof process !== 'undefined' && Boolean(process.versions?.node)
    if (!isNode) {
      sqlPromise = initSqlJs({
        locateFile: (file) => `/${file}`,
      })
    } else {
      sqlPromise = initSqlJs()
    }
  }
  const SQL = await sqlPromise
  const db = options.initialData ? new SQL.Database(options.initialData) : new SQL.Database()
  
  // Disable foreign keys during startup migrations and schema initialization
  db.run('PRAGMA foreign_keys = OFF;')

  // Check and perform migration if loaded database has legacy tag_properties table
  try {
    const tableInfo = db.exec("PRAGMA table_info(tag_properties);")
    const hasOldColumns = tableInfo.length > 0 && tableInfo[0].values.some((col: any[]) => col[1] === 'name')
    if (hasOldColumns) {
      db.run(`
        CREATE TABLE IF NOT EXISTS properties (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          type TEXT NOT NULL,
          options_json TEXT,
          created_at INTEGER NOT NULL
        );
        INSERT OR IGNORE INTO properties (id, name, type, options_json, created_at)
        SELECT id, name, type, options_json, CAST(strftime('%s', 'now') AS INTEGER) * 1000 FROM tag_properties;

        CREATE TABLE IF NOT EXISTS tag_properties_new (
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
    }
  } catch (err) {
    console.error('Migration error for tag_properties:', err)
  }

  // Check and perform migration if block_tag_values still has legacy foreign key referencing tag_properties
  try {
    const btvFkInfo = db.exec("PRAGMA foreign_key_list(block_tag_values);")
    const hasLegacyBtvFk = btvFkInfo.length > 0 && btvFkInfo[0].values.some((row: any[]) => row[2] === 'tag_properties')
    const btvMaster = db.exec("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'block_tag_values';")
    const ddl = btvMaster.length > 0 && btvMaster[0].values.length > 0 ? String(btvMaster[0].values[0][0]) : ''
    const ddlHasLegacyFk = ddl.toLowerCase().includes('references tag_properties')

    if (hasLegacyBtvFk || ddlHasLegacyFk) {
      db.run(`
        CREATE TABLE IF NOT EXISTS block_tag_values_new (
          block_id TEXT NOT NULL,
          tag_id TEXT NOT NULL,
          property_id TEXT NOT NULL,
          val_json TEXT NOT NULL,
          val_num_min REAL,
          val_num_max REAL,
          PRIMARY KEY (block_id, tag_id, property_id),
          FOREIGN KEY(block_id) REFERENCES blocks(id) ON DELETE CASCADE,
          FOREIGN KEY(tag_id) REFERENCES tags(id) ON DELETE CASCADE,
          FOREIGN KEY(property_id) REFERENCES properties(id) ON DELETE CASCADE
        );
        INSERT OR IGNORE INTO block_tag_values_new (block_id, tag_id, property_id, val_json, val_num_min, val_num_max)
        SELECT block_id, tag_id, property_id, val_json, val_num_min, val_num_max FROM block_tag_values;

        DROP TABLE block_tag_values;
        ALTER TABLE block_tag_values_new RENAME TO block_tag_values;
        CREATE INDEX IF NOT EXISTS idx_btv_query ON block_tag_values(tag_id, property_id, val_num_min, val_num_max);
      `)
    }
  } catch (err) {
    console.error('Migration error for block_tag_values:', err)
  }

  // Check and perform migration for legacy tag_presets with preset_values_json column
  try {
    const presetTableInfo = db.exec("PRAGMA table_info(tag_presets);")
    const hasPresetValuesJson = presetTableInfo.length > 0 && presetTableInfo[0].values.some((col: any[]) => col[1] === 'preset_values_json')
    if (hasPresetValuesJson) {
      // 1. Ensure tag_preset_values table exists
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

      // 2. Extract values and insert into tag_preset_values
      const oldRows = db.exec("SELECT id, preset_values_json FROM tag_presets;")
      if (oldRows.length > 0 && oldRows[0].values.length > 0) {
        for (const row of oldRows[0].values) {
          const presetId = row[0] as string
          const jsonStr = (row[1] as string) || '{}'
          try {
            const valuesObj = JSON.parse(jsonStr)
            if (valuesObj && typeof valuesObj === 'object') {
              for (const [propId, val] of Object.entries(valuesObj)) {
                if (val !== undefined) {
                  const propCheck = db.prepare("SELECT 1 FROM properties WHERE id = ?;")
                  let propExists = false
                  try {
                    propCheck.bind([propId])
                    propExists = propCheck.step()
                  } finally {
                    propCheck.free()
                  }

                  if (propExists) {
                    const stmt = db.prepare("INSERT OR REPLACE INTO tag_preset_values (preset_id, property_id, val_json) VALUES (?, ?, ?);")
                    try {
                      stmt.run([presetId, propId, JSON.stringify(val)])
                    } finally {
                      stmt.free()
                    }
                  }
                }
              }
            }
          } catch (e) {
            console.error('Error migrating preset_values_json for preset ' + presetId, e)
          }
        }
      }

      // 3. Rebuild tag_presets table without preset_values_json column
      db.run(`
        CREATE TABLE tag_presets_new (
          id TEXT PRIMARY KEY,
          tag_id TEXT NOT NULL,
          name TEXT NOT NULL,
          icon TEXT,
          color TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          FOREIGN KEY(tag_id) REFERENCES tags(id) ON DELETE CASCADE
        );
        INSERT INTO tag_presets_new (id, tag_id, name, icon, color, created_at, updated_at)
        SELECT id, tag_id, name, icon, color, created_at, updated_at FROM tag_presets;

        DROP TABLE tag_presets;
        ALTER TABLE tag_presets_new RENAME TO tag_presets;
        CREATE INDEX IF NOT EXISTS idx_tag_presets_tag ON tag_presets(tag_id);
        CREATE INDEX IF NOT EXISTS idx_tag_presets_name ON tag_presets(name);
      `)
    }
  } catch (err) {
    console.error('Migration error for tag_presets:', err)
  }

  // Safe migration for existing DBs lacking deleted_at (must run before indexes on deleted_at are applied)
  try {
    db.run("ALTER TABLE documents ADD COLUMN deleted_at INTEGER;")
  } catch {}
  try {
    db.run("ALTER TABLE tags ADD COLUMN deleted_at INTEGER;")
  } catch {}
  try {
    db.run("ALTER TABLE properties ADD COLUMN deleted_at INTEGER;")
  } catch {}
  try {
    db.run("ALTER TABLE tag_presets ADD COLUMN deleted_at INTEGER;")
  } catch {}
  try {
    db.run("ALTER TABLE tags ADD COLUMN aliases TEXT;")
  } catch {}

  // Safe migration for block_tags & block_tag_values to support multiple tag instances (instance_id)
  try {
    const btInfo = db.exec("PRAGMA table_info(block_tags);")
    const btExists = btInfo.length > 0 && btInfo[0].values.length > 0
    const btHasInstanceId = btExists && btInfo[0].values.some((col: any[]) => col[1] === 'instance_id')
    if (btExists && !btHasInstanceId) {
      db.run(`
        CREATE TABLE IF NOT EXISTS block_tags_new (
          block_id TEXT NOT NULL,
          tag_id TEXT NOT NULL,
          instance_id TEXT NOT NULL DEFAULT '',
          created_at INTEGER NOT NULL,
          PRIMARY KEY (block_id, tag_id, instance_id),
          FOREIGN KEY(block_id) REFERENCES blocks(id) ON DELETE CASCADE,
          FOREIGN KEY(tag_id) REFERENCES tags(id) ON DELETE CASCADE
        );
        INSERT OR IGNORE INTO block_tags_new (block_id, tag_id, instance_id, created_at)
        SELECT block_id, tag_id, '', created_at FROM block_tags;
        DROP TABLE block_tags;
        ALTER TABLE block_tags_new RENAME TO block_tags;
        CREATE INDEX IF NOT EXISTS idx_block_tags_tag ON block_tags(tag_id);
      `)
    }
  } catch (err) {
    console.error('Migration error for block_tags instance_id:', err)
  }

  // Safe migration for block_tags.preset_id
  try {
    db.run("ALTER TABLE block_tags ADD COLUMN preset_id TEXT;")
  } catch {}

  try {
    const btvInfo = db.exec("PRAGMA table_info(block_tag_values);")
    const btvExists = btvInfo.length > 0 && btvInfo[0].values.length > 0
    const btvHasInstanceId = btvExists && btvInfo[0].values.some((col: any[]) => col[1] === 'instance_id')
    if (btvExists && !btvHasInstanceId) {
      db.run(`
        CREATE TABLE IF NOT EXISTS block_tag_values_v2 (
          block_id TEXT NOT NULL,
          tag_id TEXT NOT NULL,
          instance_id TEXT NOT NULL DEFAULT '',
          property_id TEXT NOT NULL,
          val_json TEXT NOT NULL,
          val_num_min REAL,
          val_num_max REAL,
          PRIMARY KEY (block_id, tag_id, instance_id, property_id),
          FOREIGN KEY(block_id) REFERENCES blocks(id) ON DELETE CASCADE,
          FOREIGN KEY(tag_id) REFERENCES tags(id) ON DELETE CASCADE,
          FOREIGN KEY(property_id) REFERENCES properties(id) ON DELETE CASCADE
        );
        INSERT OR IGNORE INTO block_tag_values_v2 (block_id, tag_id, instance_id, property_id, val_json, val_num_min, val_num_max)
        SELECT block_id, tag_id, '', property_id, val_json, val_num_min, val_num_max FROM block_tag_values;
        DROP TABLE block_tag_values;
        ALTER TABLE block_tag_values_v2 RENAME TO block_tag_values;
        CREATE INDEX IF NOT EXISTS idx_btv_query ON block_tag_values(tag_id, property_id, val_num_min, val_num_max);
      `)
    }
  } catch (err) {
    console.error('Migration error for block_tag_values instance_id:', err)
  }

  // Apply schema
  db.run(SCHEMA_SQL)

  // Cleanup any legacy orphan records left behind from deleted tags or properties
  try {
    db.run(`
      DELETE FROM block_tags WHERE tag_id NOT IN (SELECT id FROM tags);
      UPDATE block_tags SET preset_id = NULL WHERE preset_id IS NOT NULL AND preset_id NOT IN (SELECT id FROM tag_presets);
      DELETE FROM block_tag_values WHERE tag_id NOT IN (SELECT id FROM tags);
      DELETE FROM block_tag_values WHERE property_id NOT IN (SELECT id FROM properties);
      DELETE FROM block_tag_values WHERE (tag_id, property_id) NOT IN (SELECT tag_id, property_id FROM tag_properties);
      DELETE FROM block_tag_values WHERE property_id IN (SELECT id FROM properties WHERE deleted_at IS NOT NULL);
      DELETE FROM tag_properties WHERE tag_id NOT IN (SELECT id FROM tags);
      DELETE FROM tag_properties WHERE property_id NOT IN (SELECT id FROM properties);
      DELETE FROM tag_preset_values WHERE preset_id NOT IN (SELECT id FROM tag_presets);
      DELETE FROM tag_preset_values WHERE property_id NOT IN (SELECT id FROM properties);
      DELETE FROM tag_preset_values WHERE property_id IN (SELECT id FROM properties WHERE deleted_at IS NOT NULL);
      DELETE FROM tag_presets WHERE tag_id NOT IN (SELECT id FROM tags);
      DELETE FROM tag_relations WHERE source_tag_id NOT IN (SELECT id FROM tags) OR target_tag_id NOT IN (SELECT id FROM tags);
    `)
  } catch (err) {
    console.error('Error during orphan cleanup:', err)
  }

  // Re-enable foreign keys for runtime
  db.run('PRAGMA foreign_keys = ON;')

  return new SqliteAdapter(db, options.onPersist)
}

export type { DatabaseAdapter } from './adapter'
