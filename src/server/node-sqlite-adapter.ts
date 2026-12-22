import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import type { DatabaseAdapter } from '../db/adapter'
import {
  runDatabaseMigrations,
  type BeforeMigrateCallback,
  type BeforeMigrateFileCallback,
  type MigrationSqliteHandle,
  type MigrationStatementHandle,
} from '../db/migrations'

export interface NodeSqliteAdapterOptions {
  dbPath: string
  schemaSql?: string
  onBeforeMigrate?: BeforeMigrateCallback
  onBeforeMigrateFile?: BeforeMigrateFileCallback
}

function normalizeSqlParams(params: any[] = []): SQLInputValue[] {
  return params.map((v) => {
    if (v === undefined || v === null) return null
    if (typeof v === 'boolean') return v ? 1 : 0
    return v as SQLInputValue
  })
}

function toPlainObject<T>(row: Record<string, unknown>): T {
  return Object.assign({}, row) as T
}

function createMigrationHandle(db: DatabaseSync, dbPath?: string): MigrationSqliteHandle {
  return {
    exec(sql: string): Array<{ columns: string[]; values: any[][] }> {
      const stmt = db.prepare(sql)
      const rows = stmt.all() as Record<string, unknown>[]
      if (rows.length === 0) {
        return []
      }
      const columns = Object.keys(rows[0])
      const values = rows.map((row) => columns.map((col) => row[col]))
      return [{ columns, values }]
    },
    run(sql: string): void {
      db.exec(sql)
    },
    prepare(sql: string): MigrationStatementHandle {
      const stmt = db.prepare(sql)
      let boundParams: SQLInputValue[] = []
      return {
        bind(params: any[] = []): boolean {
          boundParams = normalizeSqlParams(params)
          return true
        },
        step(): boolean {
          const row = stmt.get(...boundParams)
          return row !== undefined
        },
        run(params: any[] = []): void {
          const effective = params.length > 0 ? normalizeSqlParams(params) : boundParams
          stmt.run(...effective)
        },
        free(): boolean {
          return true
        },
      }
    },
    export(): Uint8Array {
      if (!dbPath || dbPath === ':memory:' || !fs.existsSync(dbPath)) {
        return new Uint8Array()
      }
      return new Uint8Array(fs.readFileSync(dbPath))
    },
    vacuumInto(destPath: string): void {
      if (!dbPath || dbPath === ':memory:' || !fs.existsSync(dbPath)) {
        return
      }
      const escaped = destPath.replace(/'/g, "''")
      db.exec(`VACUUM INTO '${escaped}';`)
    },
  }
}

export class NodeSqliteAdapter implements DatabaseAdapter {
  private db: DatabaseSync
  private txDepth = 0

  constructor(db: DatabaseSync) {
    this.db = db
  }

  execute(sql: string, params: any[] = []): void {
    if (params.length === 0) {
      this.db.exec(sql)
    } else {
      const stmt = this.db.prepare(sql)
      stmt.run(...normalizeSqlParams(params))
    }
  }

  query<T = any>(sql: string, params: any[] = []): T[] {
    const stmt = this.db.prepare(sql)
    const rows = stmt.all(...normalizeSqlParams(params)) as Record<string, unknown>[]
    return rows.map((row) => toPlainObject<T>(row))
  }

  queryOne<T = any>(sql: string, params: any[] = []): T | null {
    const stmt = this.db.prepare(sql)
    const row = stmt.get(...normalizeSqlParams(params)) as Record<string, unknown> | undefined
    return row ? toPlainObject<T>(row) : null
  }

  transaction<T>(fn: () => T): T {
    const isOutermost = this.txDepth === 0
    this.txDepth++
    if (isOutermost) {
      this.db.exec('BEGIN IMMEDIATE;')
    } else {
      this.db.exec(`SAVEPOINT sp_${this.txDepth};`)
    }
    try {
      const result = fn()
      if (isOutermost) {
        this.db.exec('COMMIT;')
      } else {
        this.db.exec(`RELEASE SAVEPOINT sp_${this.txDepth};`)
      }
      return result
    } catch (err) {
      try {
        if (isOutermost) {
          this.db.exec('ROLLBACK;')
        } else {
          this.db.exec(`ROLLBACK TO SAVEPOINT sp_${this.txDepth};`)
        }
      } catch {
        // Ignore rollback failure when transaction already aborted
      }
      throw err
    } finally {
      this.txDepth--
    }
  }

  persistNow(): void {
    // WAL mode persists writes incrementally to disk; checkpoint passively if needed.
    try {
      this.db.exec('PRAGMA wal_checkpoint(PASSIVE);')
    } catch {
      // Ignore if in-memory or busy
    }
  }

  close(): void {
    try {
      this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);')
    } catch {
      // Ignore checkpoint error on close
    }
    this.db.close()
  }
}

export async function createNodeSqliteAdapter(options: NodeSqliteAdapterOptions): Promise<NodeSqliteAdapter> {
  const { dbPath } = options
  if (dbPath !== ':memory:') {
    const dir = path.dirname(dbPath)
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true })
    }
  }

  const schemaSql =
    options.schemaSql ??
    fs.readFileSync(path.resolve(process.cwd(), 'src/db/schema.sql'), 'utf-8')

  const db = new DatabaseSync(dbPath, {
    timeout: 5000,
    enableForeignKeyConstraints: false,
  })

  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;')
    db.exec('PRAGMA synchronous = NORMAL;')
    db.exec('PRAGMA busy_timeout = 5000;')
  }

  const migrationHandle = createMigrationHandle(db, dbPath)
  await runDatabaseMigrations(
    migrationHandle,
    schemaSql,
    options.onBeforeMigrate,
    options.onBeforeMigrateFile
  )

  db.exec('PRAGMA foreign_keys = ON;')
  db.exec('PRAGMA recursive_triggers = ON;')

  return new NodeSqliteAdapter(db)
}
