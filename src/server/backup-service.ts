import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import type { DatabaseAdapter } from '../db/adapter'

export type BackupKind = 'auto' | 'manual' | 'migration'

export interface BackupEntry {
  filename: string
  absPath: string
  sizeBytes: number
  createdAt: number
  kind: BackupKind
}

export interface BackupStatus {
  lastBackupAt: number | null
  autoIntervalMs: number
  backupDir: string
  count: number
  totalBytes: number
}

export interface BackupServiceOptions {
  adapter: DatabaseAdapter
  dbPath: string
  backupsDir: string
  openFolder?: (dir: string) => void
  now?: () => number
}

const DEFAULT_AUTO_INTERVAL_MS = 15 * 60 * 1000
const STARTUP_BACKUP_STALE_MS = 30 * 60 * 1000
const KEEP_RECENT_AUTO_COUNT = 12
const KEEP_DAILY_DAYS = 7
const KEEP_WEEKLY_WEEKS = 4
const DAY_MS = 24 * 60 * 60 * 1000

const AUTO_BACKUP_RE = /^tagged_note_auto_(\d+)\.db$/
const MANUAL_BACKUP_RE = /^tagged_note_manual_(\d+)\.db$/
const MIGRATION_BACKUP_RE = /^tagged_note_backup_v\d+_(\d+)\.db$/

function defaultOpenFolder(dir: string): void {
  if (process.platform === 'win32') {
    const normalized = path.win32.resolve(dir)
    const child = spawn('explorer.exe', [normalized], {
      detached: true,
      stdio: 'ignore',
    })
    child.unref()
    return
  }
  if (process.platform === 'darwin') {
    const child = spawn('open', [dir], { detached: true, stdio: 'ignore' })
    child.unref()
    return
  }
  const child = spawn('xdg-open', [dir], { detached: true, stdio: 'ignore' })
  child.unref()
}

function getLocalDayKey(ts: number): string {
  const d = new Date(ts)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function getIsoWeekKey(ts: number): string {
  const d = new Date(ts)
  const utc = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
  const dayNum = utc.getUTCDay() || 7
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum)
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1))
  const weekNo = Math.ceil(((utc.getTime() - yearStart.getTime()) / DAY_MS + 1) / 7)
  return `${utc.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`
}

function parseFileEntry(absPath: string, filename: string, kind: BackupKind, fallbackTs: number): BackupEntry | null {
  try {
    const stat = fs.statSync(absPath)
    if (!stat.isFile()) return null
    let createdAt = fallbackTs
    if (!Number.isFinite(createdAt) || createdAt <= 0) {
      createdAt = stat.mtimeMs
    }
    return {
      filename,
      absPath,
      sizeBytes: stat.size,
      createdAt,
      kind,
    }
  } catch {
    return null
  }
}

export class BackupService {
  private readonly adapter: DatabaseAdapter
  private readonly dbPath: string
  private readonly backupsDir: string
  private readonly autoDir: string
  private readonly openFolderFn: (dir: string) => void
  private readonly now: () => number

  private autoIntervalMs = DEFAULT_AUTO_INTERVAL_MS
  private startupTimer: ReturnType<typeof setTimeout> | null = null
  private intervalTimer: ReturnType<typeof setInterval> | null = null
  private lastBackedUpSig: string | null = null

  constructor(options: BackupServiceOptions) {
    this.adapter = options.adapter
    this.dbPath = options.dbPath
    this.backupsDir = options.backupsDir
    this.autoDir = path.join(options.backupsDir, 'auto')
    this.openFolderFn = options.openFolder ?? defaultOpenFolder
    this.now = options.now ?? (() => Date.now())
  }

  private getChangeSignature(): string {
    const parts: string[] = []
    try {
      const row = this.adapter.queryOne<{ data_version: number }>('PRAGMA data_version;')
      parts.push(`dv:${row?.data_version ?? 0}`)
    } catch {
      parts.push('dv:err')
    }
    try {
      const row = this.adapter.queryOne<{ c: number }>('SELECT total_changes() AS c;')
      parts.push(`tc:${row?.c ?? 0}`)
    } catch {
      parts.push('tc:na')
    }
    if (this.dbPath && this.dbPath !== ':memory:') {
      for (const suffix of ['', '-wal']) {
        const p = `${this.dbPath}${suffix}`
        try {
          const st = fs.statSync(p)
          parts.push(`${suffix || 'db'}:${st.size}:${Math.trunc(st.mtimeMs)}`)
        } catch {
          parts.push(`${suffix || 'db'}:none`)
        }
      }
    }
    return parts.join('|')
  }

  hasChangesSinceLastBackup(): boolean {
    if (this.lastBackedUpSig === null) return true
    return this.getChangeSignature() !== this.lastBackedUpSig
  }

  createBackup(kind: 'auto' | 'manual' = 'manual'): BackupEntry {
    if (!fs.existsSync(this.autoDir)) {
      fs.mkdirSync(this.autoDir, { recursive: true })
    }

    const ts = this.now()
    const prefix = kind === 'auto' ? 'tagged_note_auto' : 'tagged_note_manual'
    let filename = `${prefix}_${ts}.db`
    let finalPath = path.join(this.autoDir, filename)
    let suffix = 1
    while (fs.existsSync(finalPath)) {
      filename = `${prefix}_${ts}_${suffix++}.db`
      finalPath = path.join(this.autoDir, filename)
    }

    const tmpPath = `${finalPath}.tmp`
    if (fs.existsSync(tmpPath)) {
      fs.rmSync(tmpPath, { force: true })
    }

    const escapedTmp = tmpPath.replace(/'/g, "''")
    try {
      this.adapter.execute(`VACUUM INTO '${escapedTmp}';`)
      fs.renameSync(tmpPath, finalPath)
    } catch (err) {
      if (fs.existsSync(tmpPath)) {
        try {
          fs.rmSync(tmpPath, { force: true })
        } catch {
          // Ignore temp cleanup errors
        }
      }
      throw err
    }

    this.lastBackedUpSig = this.getChangeSignature()

    if (kind === 'auto') {
      this.pruneAutoBackups()
    }

    const stat = fs.statSync(finalPath)
    return {
      filename,
      absPath: finalPath,
      sizeBytes: stat.size,
      createdAt: ts,
      kind,
    }
  }

  pruneAutoBackups(): number {
    if (!fs.existsSync(this.autoDir)) return 0

    const autoEntries: BackupEntry[] = []
    for (const filename of fs.readdirSync(this.autoDir)) {
      const m = AUTO_BACKUP_RE.exec(filename)
      if (!m) continue
      const entry = parseFileEntry(
        path.join(this.autoDir, filename),
        filename,
        'auto',
        Number(m[1])
      )
      if (entry) autoEntries.push(entry)
    }

    autoEntries.sort((a, b) => b.createdAt - a.createdAt || b.filename.localeCompare(a.filename))

    const nowTs = this.now()
    const keepSet = new Set<string>()
    const keptDays = new Set<string>()
    const keptWeeks = new Set<string>()

    autoEntries.forEach((entry, index) => {
      if (index < KEEP_RECENT_AUTO_COUNT) {
        keepSet.add(entry.filename)
      }

      const ageMs = nowTs - entry.createdAt
      if (ageMs <= KEEP_DAILY_DAYS * DAY_MS) {
        const dayKey = getLocalDayKey(entry.createdAt)
        if (!keptDays.has(dayKey)) {
          keptDays.add(dayKey)
          keepSet.add(entry.filename)
        }
      }

      if (ageMs <= KEEP_WEEKLY_WEEKS * 7 * DAY_MS) {
        const weekKey = getIsoWeekKey(entry.createdAt)
        if (!keptWeeks.has(weekKey)) {
          keptWeeks.add(weekKey)
          keepSet.add(entry.filename)
        }
      }
    })

    let removed = 0
    for (const entry of autoEntries) {
      if (keepSet.has(entry.filename)) continue
      try {
        fs.rmSync(entry.absPath, { force: true })
        removed++
      } catch {
        // Ignore deletion error
      }
    }
    return removed
  }

  listBackups(): BackupEntry[] {
    const entries: BackupEntry[] = []

    if (fs.existsSync(this.autoDir)) {
      for (const filename of fs.readdirSync(this.autoDir)) {
        const autoMatch = AUTO_BACKUP_RE.exec(filename)
        if (autoMatch) {
          const entry = parseFileEntry(
            path.join(this.autoDir, filename),
            filename,
            'auto',
            Number(autoMatch[1])
          )
          if (entry) entries.push(entry)
          continue
        }
        const manualMatch = MANUAL_BACKUP_RE.exec(filename)
        if (manualMatch) {
          const entry = parseFileEntry(
            path.join(this.autoDir, filename),
            filename,
            'manual',
            Number(manualMatch[1])
          )
          if (entry) entries.push(entry)
        }
      }
    }

    if (fs.existsSync(this.backupsDir)) {
      for (const filename of fs.readdirSync(this.backupsDir)) {
        const migMatch = MIGRATION_BACKUP_RE.exec(filename)
        if (!migMatch) continue
        const entry = parseFileEntry(
          path.join(this.backupsDir, filename),
          filename,
          'migration',
          Number(migMatch[1])
        )
        if (entry) entries.push(entry)
      }
    }

    entries.sort((a, b) => b.createdAt - a.createdAt || b.filename.localeCompare(a.filename))
    return entries
  }

  getStatus(): BackupStatus {
    const list = this.listBackups()
    const totalBytes = list.reduce((sum, e) => sum + e.sizeBytes, 0)
    return {
      lastBackupAt: list.length > 0 ? list[0].createdAt : null,
      autoIntervalMs: this.autoIntervalMs,
      backupDir: this.autoDir,
      count: list.length,
      totalBytes,
    }
  }

  openBackupsFolder(): void {
    if (!fs.existsSync(this.autoDir)) {
      fs.mkdirSync(this.autoDir, { recursive: true })
    }
    this.openFolderFn(this.autoDir)
  }

  startAutoBackup(intervalMs: number = DEFAULT_AUTO_INTERVAL_MS): void {
    this.stopAutoBackup()
    this.autoIntervalMs = intervalMs

    // Record baseline only if we already have a recent backup; otherwise schedule startup backup.
    const existing = this.listBackups()
    const newest = existing[0] ?? null
    const isStale = !newest || this.now() - newest.createdAt > STARTUP_BACKUP_STALE_MS

    if (isStale) {
      this.startupTimer = setTimeout(() => {
        this.startupTimer = null
        try {
          this.createBackup('auto')
        } catch (err) {
          console.error('Startup auto-backup failed:', err)
        }
      }, 1000)
      this.startupTimer.unref?.()
    } else {
      this.lastBackedUpSig = this.getChangeSignature()
    }

    this.intervalTimer = setInterval(() => {
      if (!this.hasChangesSinceLastBackup()) return
      try {
        this.createBackup('auto')
      } catch (err) {
        console.error('Scheduled auto-backup failed:', err)
      }
    }, intervalMs)
    this.intervalTimer.unref?.()
  }

  stopAutoBackup(): void {
    if (this.startupTimer) {
      clearTimeout(this.startupTimer)
      this.startupTimer = null
    }
    if (this.intervalTimer) {
      clearInterval(this.intervalTimer)
      this.intervalTimer = null
    }
  }
}
