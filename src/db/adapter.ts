export interface QueryResult<T = any> {
  columns: string[]
  values: any[][]
}

export interface DatabaseAdapter {
  execute(sql: string, params?: any[]): void
  query<T = any>(sql: string, params?: any[]): T[]
  queryOne<T = any>(sql: string, params?: any[]): T | null
  close?(): void
}
