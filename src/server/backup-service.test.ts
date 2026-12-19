import { describe, it, expect, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createNodeSqliteAdapter } from './node-sqlite-adapter'
import { BackupService } from './backup-service'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tn-backup-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('BackupService', () => {
  it('creates a valid standalone SQLite backup via VACUUM INTO', async () => {
    const dir = makeTempDir()
    const dbPath = path.join(dir, 'tagged_note.db')
    const backupsDir = path.join(dir, 'backups')
    const adapter = await createNodeSqliteAdapter({ dbPath })

    try {
      adapter.execute(
        `INSERT INTO documents (id, title, sort_order, created_at, updated_at)
         VALUES ('doc_1', '备份测试文档', 'a0', 1000, 1000)`
      )

      const service = new BackupService({ adapter, dbPath, backupsDir })
      const entry = service.createBackup('manual')

      expect(entry.kind).toBe('manual')
      expect(fs.existsSync(entry.absPath)).toBe(true)
      expect(entry.sizeBytes).toBeGreaterThan(0)

      const verifyDb = new DatabaseSync(entry.absPath, { readOnly: true })
      try {
        const doc = verifyDb.prepare(`SELECT id, title FROM documents WHERE id = 'doc_1'`).get() as {
          id: string
          title: string
        }
        expect(doc).toEqual({ id: 'doc_1', title: '备份测试文档' })
      } finally {
        verifyDb.close()
      }

      const status = service.getStatus()
      expect(status.count).toBe(1)
      expect(status.lastBackupAt).toBe(entry.createdAt)
    } finally {
      adapter.close()
    }
  })

  it('prunes auto backups with GFS retention while never deleting manual or migration backups', async () => {
    const dir = makeTempDir()
    const dbPath = path.join(dir, 'tagged_note.db')
    const backupsDir = path.join(dir, 'backups')
    const autoDir = path.join(backupsDir, 'auto')
    fs.mkdirSync(autoDir, { recursive: true })

    const adapter = await createNodeSqliteAdapter({ dbPath })
    try {
      const DAY = 24 * 60 * 60 * 1000
      const now = Date.UTC(2026, 11, 19, 12, 0, 0) // 2026-12-19T12:00:00Z

      // 15 recent backups (all within 4 hours) -> newest 12 kept unconditionally
      const recentTimestamps: number[] = []
      for (let i = 0; i < 15; i++) {
        const ts = now - i * 15 * 60 * 1000
        recentTimestamps.push(ts)
        fs.writeFileSync(path.join(autoDir, `tagged_note_auto_${ts}.db`), 'x')
      }

      // 2 backups on each of days 2..6 ago -> 1 newest per day kept
      const dailyKeep: number[] = []
      const dailyDrop: number[] = []
      for (let d = 2; d <= 6; d++) {
        const newer = now - d * DAY + 3600 * 1000
        const older = now - d * DAY
        dailyKeep.push(newer)
        dailyDrop.push(older)
        fs.writeFileSync(path.join(autoDir, `tagged_note_auto_${newer}.db`), 'x')
        fs.writeFileSync(path.join(autoDir, `tagged_note_auto_${older}.db`), 'x')
      }

      // 1 very old backup (60 days ago) -> deleted
      const veryOld = now - 60 * DAY
      fs.writeFileSync(path.join(autoDir, `tagged_note_auto_${veryOld}.db`), 'x')

      // Manual & migration backups -> never deleted
      const manualTs = now - 90 * DAY
      const migTs = now - 100 * DAY
      fs.writeFileSync(path.join(autoDir, `tagged_note_manual_${manualTs}.db`), 'm')
      fs.writeFileSync(path.join(backupsDir, `tagged_note_backup_v0_${migTs}.db`), 'g')

      const service = new BackupService({
        adapter,
        dbPath,
        backupsDir,
        now: () => now,
      })

      const removed = service.pruneAutoBackups()
      expect(removed).toBeGreaterThan(0)

      const remaining = service.listBackups()
      const names = new Set(remaining.map((e) => e.filename))

      // Newest 12 auto backups must survive
      for (const ts of recentTimestamps.slice(0, 12)) {
        expect(names.has(`tagged_note_auto_${ts}.db`)).toBe(true)
      }
      // Manual and migration backups must survive
      expect(names.has(`tagged_note_manual_${manualTs}.db`)).toBe(true)
      expect(names.has(`tagged_note_backup_v0_${migTs}.db`)).toBe(true)
      // Daily newest kept, older dropped
      for (const ts of dailyKeep) {
        expect(names.has(`tagged_note_auto_${ts}.db`)).toBe(true)
      }
      for (const ts of dailyDrop) {
        expect(names.has(`tagged_note_auto_${ts}.db`)).toBe(false)
      }
      // 60-day-old backup dropped
      expect(names.has(`tagged_note_auto_${veryOld}.db`)).toBe(false)
    } finally {
      adapter.close()
    }
  })

  it('detects DB changes since last backup and skips when unchanged', async () => {
    const dir = makeTempDir()
    const dbPath = path.join(dir, 'tagged_note.db')
    const backupsDir = path.join(dir, 'backups')
    const adapter = await createNodeSqliteAdapter({ dbPath })

    try {
      const service = new BackupService({ adapter, dbPath, backupsDir })
      expect(service.hasChangesSinceLastBackup()).toBe(true)

      service.createBackup('auto')
      expect(service.hasChangesSinceLastBackup()).toBe(false)

      adapter.execute(
        `INSERT INTO documents (id, title, sort_order, created_at, updated_at)
         VALUES ('doc_2', '改动后文档', 'a1', 2000, 2000)`
      )
      expect(service.hasChangesSinceLastBackup()).toBe(true)
    } finally {
      adapter.close()
    }
  })
})
