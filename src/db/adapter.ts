export interface QueryResult {
  columns: string[]
  values: any[][]
}

export interface DatabaseAdapter {
  execute(sql: string, params?: any[]): void
  query<T = any>(sql: string, params?: any[]): T[]
  queryOne<T = any>(sql: string, params?: any[]): T | null
  transaction?<T>(fn: () => T): T
  persistNow?(): void
  close?(): void
}

export function runInTransaction<T>(db: DatabaseAdapter, fn: () => T): T {
  if (typeof db.transaction === 'function') {
    return db.transaction(fn)
  }
  db.execute('BEGIN TRANSACTION;')
  try {
    const result = fn()
    db.execute('COMMIT;')
    return result
  } catch (err) {
    try {
      db.execute('ROLLBACK;')
    } catch {
      // Ignore rollback failure
    }
    throw err
  }
}
