import initSqlJs, { Database, SqlJsStatic } from 'sql.js'
import type { DatabaseAdapter } from './adapter'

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

// Initial DDL for creating all tables
export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS documents (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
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

CREATE INDEX IF NOT EXISTS idx_blocks_doc_order ON blocks(document_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_blocks_parent ON blocks(parent_block_id);

CREATE TABLE IF NOT EXISTS tags (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    icon TEXT,
    color TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tags_name ON tags(name);

CREATE TABLE IF NOT EXISTS block_tags (
    block_id TEXT NOT NULL,
    tag_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (block_id, tag_id),
    FOREIGN KEY(block_id) REFERENCES blocks(id) ON DELETE CASCADE,
    FOREIGN KEY(tag_id) REFERENCES tags(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_block_tags_tag ON block_tags(tag_id);

CREATE TABLE IF NOT EXISTS tag_properties (
    id TEXT PRIMARY KEY,
    tag_id TEXT NOT NULL,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    options_json TEXT,
    FOREIGN KEY(tag_id) REFERENCES tags(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_tag_props_tag ON tag_properties(tag_id);

CREATE TABLE IF NOT EXISTS block_tag_values (
    block_id TEXT NOT NULL,
    tag_id TEXT NOT NULL,
    property_id TEXT NOT NULL,
    val_json TEXT NOT NULL,
    val_num_min REAL,
    val_num_max REAL,
    PRIMARY KEY (block_id, tag_id, property_id),
    FOREIGN KEY(block_id) REFERENCES blocks(id) ON DELETE CASCADE,
    FOREIGN KEY(tag_id) REFERENCES tags(id) ON DELETE CASCADE,
    FOREIGN KEY(property_id) REFERENCES tag_properties(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_btv_query ON block_tag_values(tag_id, property_id, val_num_min, val_num_max);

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

CREATE INDEX IF NOT EXISTS idx_tag_rel_source ON tag_relations(source_tag_id);
CREATE INDEX IF NOT EXISTS idx_tag_rel_target ON tag_relations(target_tag_id);
`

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
  
  // Enable foreign keys
  db.run('PRAGMA foreign_keys = ON;')
  // Apply schema
  db.run(SCHEMA_SQL)

  return new SqliteAdapter(db, options.onPersist)
}

export type { DatabaseAdapter } from './adapter'
