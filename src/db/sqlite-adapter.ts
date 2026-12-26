import initSqlJs, { Database, SqlJsStatic } from 'sql.js'
import type { DatabaseAdapter } from './adapter'
import schemaSql from './schema.sql?raw'
import {
  DEFAULT_STORAGE_ROOT_ID,
  LATEST_SCHEMA_VERSION,
  runDatabaseMigrations,
  type BeforeMigrateCallback,
} from './migrations'

export interface SqliteAdapterOptions {
  inMemory?: boolean
  initialData?: Uint8Array
  onPersist?: (data: Uint8Array) => void
  onBeforeMigrate?: BeforeMigrateCallback
}

export class SqliteAdapter implements DatabaseAdapter {
  private db: Database
  private onPersist?: (data: Uint8Array) => void
  private persistTimeout: any = null
  private txDepth = 0

  constructor(db: Database, onPersist?: (data: Uint8Array) => void) {
    this.db = db
    this.onPersist = onPersist
  }

  transaction<T>(fn: () => T): T {
    const isOutermost = this.txDepth === 0
    this.txDepth++
    if (isOutermost) {
      this.db.run('BEGIN TRANSACTION;')
    } else {
      this.db.run(`SAVEPOINT sp_${this.txDepth};`)
    }
    try {
      const result = fn()
      if (isOutermost) {
        this.db.run('COMMIT;')
        this.schedulePersist()
      } else {
        this.db.run(`RELEASE SAVEPOINT sp_${this.txDepth};`)
      }
      return result
    } catch (err) {
      try {
        if (isOutermost) {
          this.db.run('ROLLBACK;')
        } else {
          this.db.run(`ROLLBACK TO SAVEPOINT sp_${this.txDepth};`)
          this.db.run(`RELEASE SAVEPOINT sp_${this.txDepth};`)
        }
      } catch {
        // Ignore rollback failure when transaction already aborted
      }
      throw err
    } finally {
      this.txDepth--
    }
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
export { DEFAULT_STORAGE_ROOT_ID, LATEST_SCHEMA_VERSION }
export type { BeforeMigrateCallback }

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

  const migrationResult = await runDatabaseMigrations(db, SCHEMA_SQL, options.onBeforeMigrate)

  const adapter = new SqliteAdapter(db, options.onPersist)
  if (migrationResult.migrated && options.onPersist) {
    adapter.persistNow()
  }

  return adapter
}

export type { DatabaseAdapter } from './adapter'
