import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFile, execFileSync, spawn, type ChildProcessByStdio } from 'node:child_process'
import type { Readable, Writable } from 'node:stream'
import chokidar, { type FSWatcher } from 'chokidar'
import { DEFAULT_STORAGE_ROOT_ID } from '../types/domain'
import type { DatabaseAdapter } from '../db/adapter'
import type { AssetRepository } from '../db/repositories/asset-repo'
import type { FolderRepository } from '../db/repositories/folder-repo'
import type { StorageRootRepository } from '../db/repositories/storage-root-repo'
import type { Asset, AssetKind, Folder, StorageRoot, StorageRootType } from '../types/domain'
import { readImageDimensions } from './image-dimensions'

export const ROOT_MARKER_FILENAME = '.tagged_note_root.json'

export interface RootMarkerPayload {
  version: 1
  rootId: string
  volumeMarker: string
  createdAt: number
}

export interface ScanSummary {
  rootId: string
  online: boolean
  scannedFolders: number
  scannedFiles: number
  addedAssets: number
  movedAssets: number
  updatedAssets: number
  missingAssets: number
  addedFolders: number
  movedFolders: number
}

export type SyncChangeEvent =
  | { type: 'fs_synced'; rootId: string; summary: ScanSummary }
  | { type: 'roots_changed' }
  | { type: 'db_mutated'; scope: string }

export interface OsShellActions {
  trashToRecycleBin(absPath: string): Promise<void> | void
  restoreFromRecycleBin?(absPath: string): Promise<boolean> | boolean
  revealInExplorer(absPath: string): void
  pickFolder(): Promise<string | null> | string | null
  dispose?(): void
}

interface PsTask {
  resolve: (res: { ok: boolean; restored?: boolean; error?: string }) => void
  reject: (err: Error) => void
  timer: ReturnType<typeof setTimeout>
}

class PersistentPowerShellWorker {
  private proc: ChildProcessByStdio<Writable, Readable, null> | null = null
  private pending = new Map<number, PsTask>()
  private nextId = 1
  private stdoutBuf = ''

  private ensureStarted(): ChildProcessByStdio<Writable, Readable, null> {
    if (this.proc && !this.proc.killed && this.proc.exitCode === null) {
      return this.proc
    }

    const bootstrap = [
      '[Console]::InputEncoding = [System.Text.Encoding]::UTF8;',
      '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8;',
      'Add-Type -AssemblyName Microsoft.VisualBasic;',
      '$shell = New-Object -ComObject Shell.Application;',
      'while ($null -ne ($line = [Console]::In.ReadLine())) {',
      '  if ([string]::IsNullOrWhiteSpace($line)) { continue }',
      '  $id = 0;',
      '  try {',
      '    $cmd = $line | ConvertFrom-Json;',
      '    $id = [int]$cmd.id;',
      '    $p = [string]$cmd.path;',
      '    if ($cmd.action -eq "trash") {',
      '      if (Test-Path -LiteralPath $p -PathType Container) { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($p, "OnlyErrorDialogs", "SendToRecycleBin") }',
      '      elseif (Test-Path -LiteralPath $p -PathType Leaf) { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p, "OnlyErrorDialogs", "SendToRecycleBin") }',
      '      $out = @{ id = $id; ok = $true } | ConvertTo-Json -Compress;',
      '      [Console]::Out.WriteLine($out); [Console]::Out.Flush();',
      '    } elseif ($cmd.action -eq "restore") {',
      '      $restored = $false;',
      '      if (Test-Path -LiteralPath $p) { $restored = $true }',
      '      else {',
      '        $targetDir = [System.IO.Path]::GetDirectoryName($p).TrimEnd("\\");',
      '        $targetName = [System.IO.Path]::GetFileName($p);',
      '        $targetNoExt = [System.IO.Path]::GetFileNameWithoutExtension($p);',
      '        $targetExt = [System.IO.Path]::GetExtension($p);',
      '        $rb = $shell.NameSpace(10);',
      '        foreach ($item in $rb.Items()) {',
      '          $origDir = ($rb.GetDetailsOf($item, 1) -as [string]).TrimEnd("\\");',
      '          $itemName = ($item.Name -as [string]);',
      '          $itemExt = [System.IO.Path]::GetExtension($item.Path);',
      '          $matchesName = ($itemName -eq $targetName) -or (($itemName -eq $targetNoExt) -and ($itemExt -ieq $targetExt));',
      '          if (($origDir -ieq $targetDir) -and $matchesName) {',
      '            foreach ($verb in $item.Verbs()) {',
      '              $vName = ($verb.Name -as [string]);',
      '              if ($vName -match "Restore|还原") { $verb.DoIt(); $restored = $true; break }',
      '            }',
      '          }',
      '          if ($restored) { break }',
      '        }',
      '      }',
      '      $out = @{ id = $id; ok = $true; restored = $restored } | ConvertTo-Json -Compress;',
      '      [Console]::Out.WriteLine($out); [Console]::Out.Flush();',
      '    }',
      '  } catch {',
      '    $errMsg = $_.Exception.Message;',
      '    $out = @{ id = $id; ok = $false; error = $errMsg } | ConvertTo-Json -Compress;',
      '    [Console]::Out.WriteLine($out); [Console]::Out.Flush();',
      '  }',
      '}',
    ].join('\n')

    const encoded = Buffer.from(bootstrap, 'utf16le').toString('base64')
    const proc = spawn(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', encoded],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }
    )
    proc.unref()

    proc.stdout.setEncoding('utf-8')
    proc.stdout.on('data', (chunk: string) => {
      this.stdoutBuf += chunk
      let nlIdx: number
      while ((nlIdx = this.stdoutBuf.indexOf('\n')) !== -1) {
        const line = this.stdoutBuf.slice(0, nlIdx).trim()
        this.stdoutBuf = this.stdoutBuf.slice(nlIdx + 1)
        if (!line || !line.startsWith('{')) continue
        try {
          const msg = JSON.parse(line) as { id: number; ok: boolean; restored?: boolean; error?: string }
          const task = this.pending.get(msg.id)
          if (task) {
            this.pending.delete(msg.id)
            clearTimeout(task.timer)
            task.resolve(msg)
          }
        } catch {
          // Ignore non-JSON output
        }
      }
    })

    proc.on('exit', () => {
      if (this.proc === proc) this.proc = null
      for (const [id, task] of this.pending.entries()) {
        clearTimeout(task.timer)
        task.reject(new Error('PowerShell worker exited unexpectedly'))
        this.pending.delete(id)
      }
    })

    this.proc = proc
    return proc
  }

  run(action: 'trash' | 'restore', absPath: string): Promise<{ ok: boolean; restored?: boolean; error?: string }> {
    const proc = this.ensureStarted()
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`PowerShell ${action} timed out`))
      }, 15000)
      this.pending.set(id, { resolve, reject, timer })
      proc.stdin.write(JSON.stringify({ id, action, path: path.win32.resolve(absPath) }) + '\n', 'utf-8')
    })
  }

  dispose(): void {
    if (this.proc && !this.proc.killed) {
      try {
        this.proc.stdin.end()
        this.proc.kill()
      } catch {}
    }
    this.proc = null
  }
}

const psWorker = new PersistentPowerShellWorker()

const DEFAULT_OS_ACTIONS: OsShellActions = {
  async trashToRecycleBin(absPath: string): Promise<void> {
    if (!fs.existsSync(absPath)) return
    if (process.platform === 'win32') {
      const res = await psWorker.run('trash', absPath)
      if (!res.ok) {
        throw new Error(res.error || '移入系统回收站失败')
      }
      return
    }
    fs.rmSync(absPath, { recursive: true, force: true })
  },

  async restoreFromRecycleBin(absPath: string): Promise<boolean> {
    if (fs.existsSync(absPath)) return true
    if (process.platform !== 'win32') return false
    try {
      const res = await psWorker.run('restore', absPath)
      return Boolean(res.ok && res.restored && fs.existsSync(absPath))
    } catch {
      return false
    }
  },

  dispose(): void {
    psWorker.dispose()
  },

  revealInExplorer(absPath: string): void {
    if (process.platform === 'win32') {
      const normalized = path.win32.resolve(absPath)
      const child = spawn('explorer.exe', [`/select,"${normalized}"`], {
        detached: true,
        stdio: 'ignore',
        windowsVerbatimArguments: true,
      })
      child.unref()
      return
    }
    if (process.platform === 'darwin') {
      const child = spawn('open', ['-R', absPath], { detached: true, stdio: 'ignore' })
      child.unref()
    }
  },

  pickFolder(): Promise<string | null> {
    if (process.platform !== 'win32') return Promise.resolve(null)
    const script = [
      'Add-Type -AssemblyName System.Windows.Forms;',
      '$f = New-Object System.Windows.Forms.FolderBrowserDialog;',
      "$f.Description = '选择要同步到数据库的本地文件夹';",
      '$f.UseDescriptionForTitle = $true;',
      '$form = New-Object System.Windows.Forms.Form;',
      '$form.TopMost = $true;',
      '$res = $f.ShowDialog($form);',
      '$form.Dispose();',
      'if ($res -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($f.SelectedPath) }',
    ].join(' ')
    return new Promise((resolve) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-STA', '-Command', script],
        {
          encoding: 'utf-8',
          windowsHide: true,
        },
        (err, stdout) => {
          if (err) {
            resolve(null)
            return
          }
          const trimmed = (stdout || '').trim()
          resolve(trimmed.length > 0 ? trimmed : null)
        }
      )
    })
  },
}

const IMAGE_EXTS = new Set([
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'avif', 'bmp', 'ico',
  'tif', 'tiff', 'psd', 'psb', 'exr', 'hdr', 'tga', 'dng', 'raw', 'cr2', 'nef', 'arw',
])
const VIDEO_EXTS = new Set(['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v', 'wmv', 'flv', 'ts'])
const AUDIO_EXTS = new Set(['mp3', 'wav', 'flac', 'aac', 'ogg', 'm4a', 'opus', 'wma', 'aiff'])
const DOCUMENT_EXTS = new Set([
  'pdf', 'epub', 'md', 'txt', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'csv', 'json', 'rtf',
])
const MODEL_3D_EXTS = new Set(['glb', 'gltf', 'obj', 'fbx', 'stl', 'blend', 'usdz', 'ply', '3ds', 'dae'])

const EXT_TO_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  mkv: 'video/x-matroska',
  webm: 'video/webm',
  avi: 'video/x-msvideo',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  pdf: 'application/pdf',
  epub: 'application/epub+zip',
  md: 'text/markdown',
  txt: 'text/plain',
  json: 'application/json',
  csv: 'text/csv',
  glb: 'model/gltf-binary',
  gltf: 'model/gltf+json',
  obj: 'model/obj',
}

const IGNORED_NAMES = new Set([
  ROOT_MARKER_FILENAME,
  '.git',
  'node_modules',
  '$recycle.bin',
  'system volume information',
  'thumbs.db',
  'desktop.ini',
  '.ds_store',
])

export function isIgnoredEntryName(name: string): boolean {
  const lower = name.toLowerCase()
  if (IGNORED_NAMES.has(lower)) return true
  if (lower.startsWith('~$')) return true
  if (lower.endsWith('.tmp') || lower.endsWith('.crdownload') || lower.endsWith('.part')) return true
  return false
}

export function normalizeRelPath(relPath: string): string {
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  return normalized === '.' ? '' : normalized
}

export function validateSegmentName(name: string): string {
  const trimmed = name.trim()
  if (!trimmed || trimmed === '.' || trimmed === '..') {
    throw new Error('名称不能为空或为 . / ..')
  }
  if (/[/\\:*?"<>|\x00-\x1f]/.test(trimmed)) {
    throw new Error('名称包含系统不允许的非法字符 (/ \\ : * ? " < > |)')
  }
  return trimmed
}

export function classifyFile(filename: string): {
  ext: string
  mimeType: string
  assetKind: AssetKind
} {
  const dotIdx = filename.lastIndexOf('.')
  const rawExt = dotIdx !== -1 ? filename.slice(dotIdx + 1).toLowerCase() : ''
  const ext = /^[a-z0-9]{1,12}$/.test(rawExt) ? rawExt : ''
  const mimeType = EXT_TO_MIME[ext] || 'application/octet-stream'

  let assetKind: AssetKind = 'other'
  if (IMAGE_EXTS.has(ext)) assetKind = 'image'
  else if (VIDEO_EXTS.has(ext)) assetKind = 'video'
  else if (AUDIO_EXTS.has(ext)) assetKind = 'audio'
  else if (DOCUMENT_EXTS.has(ext)) assetKind = 'document'
  else if (MODEL_3D_EXTS.has(ext)) assetKind = 'model_3d'

  return { ext: ext || 'bin', mimeType, assetKind }
}

export function computeQuickHashFromBuffer(buffer: Buffer): string {
  const chunkSize = 65536
  const sizeBytes = buffer.byteLength
  const hash = crypto.createHash('sha256')
  const sizeBuf = Buffer.allocUnsafe(8)
  sizeBuf.writeBigUInt64LE(BigInt(Math.max(0, sizeBytes)))
  hash.update(sizeBuf)

  if (sizeBytes <= 0) {
    return hash.digest('hex').slice(0, 32)
  }

  if (sizeBytes <= chunkSize * 2) {
    hash.update(buffer)
  } else {
    hash.update(buffer.subarray(0, chunkSize))
    hash.update(buffer.subarray(sizeBytes - chunkSize))
  }

  return hash.digest('hex').slice(0, 32)
}

export function computeQuickHash(absPath: string, sizeBytes: number): string {
  const chunkSize = 65536
  const hash = crypto.createHash('sha256')
  const sizeBuf = Buffer.allocUnsafe(8)
  sizeBuf.writeBigUInt64LE(BigInt(Math.max(0, sizeBytes)))
  hash.update(sizeBuf)

  if (sizeBytes <= 0) {
    return hash.digest('hex').slice(0, 32)
  }

  const fd = fs.openSync(absPath, 'r')
  try {
    if (sizeBytes <= chunkSize * 2) {
      const buf = Buffer.allocUnsafe(sizeBytes)
      const bytesRead = fs.readSync(fd, buf, 0, sizeBytes, 0)
      hash.update(buf.subarray(0, bytesRead))
    } else {
      const head = Buffer.allocUnsafe(chunkSize)
      const headRead = fs.readSync(fd, head, 0, chunkSize, 0)
      hash.update(head.subarray(0, headRead))

      const tail = Buffer.allocUnsafe(chunkSize)
      const tailRead = fs.readSync(fd, tail, 0, chunkSize, sizeBytes - chunkSize)
      hash.update(tail.subarray(0, tailRead))
    }
  } finally {
    fs.closeSync(fd)
  }

  return hash.digest('hex').slice(0, 32)
}

function getFsFileMeta(absPath: string): {
  fsFileId: string
  sizeBytes: number
  isDir: boolean
  isFile: boolean
  mtimeMs: number
  birthtimeMs: number
} {
  const stat = fs.statSync(absPath, { bigint: true })
  const mtimeMs = Math.floor(Number(stat.mtimeMs))
  const birthtimeRaw = Math.floor(Number(stat.birthtimeMs))
  return {
    fsFileId: stat.ino > 0n ? String(stat.ino) : '',
    sizeBytes: Number(stat.size),
    isDir: stat.isDirectory(),
    isFile: stat.isFile(),
    mtimeMs,
    birthtimeMs: birthtimeRaw > 0 ? birthtimeRaw : mtimeMs,
  }
}

function hasImageDimensions(metaJson?: string): boolean {
  if (!metaJson) return false
  try {
    const parsed = JSON.parse(metaJson)
    return (
      typeof parsed?.width === 'number' &&
      parsed.width > 0 &&
      typeof parsed?.height === 'number' &&
      parsed.height > 0
    )
  } catch {
    return false
  }
}

function mergeDimensionsMeta(
  existingMetaJson: string | undefined,
  absPath: string,
  ext: string,
  assetKind: AssetKind,
  forceRefresh: boolean
): string {
  let meta: Record<string, any> = {}
  if (existingMetaJson) {
    try {
      const parsed = JSON.parse(existingMetaJson)
      if (parsed && typeof parsed === 'object') meta = { ...parsed }
    } catch {
      meta = {}
    }
  }
  if (assetKind === 'image' && (forceRefresh || !(meta.width > 0 && meta.height > 0))) {
    const dims = readImageDimensions(absPath, ext)
    if (dims) {
      meta.width = dims.width
      meta.height = dims.height
    }
  }
  return JSON.stringify(meta)
}

function movePathOnDisk(oldAbs: string, newAbs: string): void {
  try {
    fs.renameSync(oldAbs, newAbs)
  } catch (err: any) {
    if (err?.code === 'EXDEV') {
      fs.cpSync(oldAbs, newAbs, { recursive: true, preserveTimestamps: true })
      fs.rmSync(oldAbs, { recursive: true, force: true })
      return
    }
    throw err
  }
}

function pathsOverlap(a: string, b: string): boolean {
  const normA = path.resolve(a).toLowerCase()
  const normB = path.resolve(b).toLowerCase()
  if (normA === normB) return true
  const sep = path.sep.toLowerCase()
  return normA.startsWith(normB + sep) || normB.startsWith(normA + sep)
}

export class FileSyncService {
  private watchers = new Map<string, { close: () => Promise<void> | void }>()
  private debounceTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private suppressedPaths = new Map<string, number>()
  private listeners = new Set<(ev: SyncChangeEvent) => void>()
  private osActions: OsShellActions
  private dataDir: string

  constructor(
    private db: DatabaseAdapter,
    private storageRootRepo: StorageRootRepository,
    private folderRepo: FolderRepository,
    private assetRepo: AssetRepository,
    osActions?: OsShellActions,
    dataDir: string = path.resolve(process.cwd(), 'data')
  ) {
    this.osActions = osActions ?? DEFAULT_OS_ACTIONS
    this.dataDir = path.resolve(dataDir)
  }

  subscribe(listener: (ev: SyncChangeEvent) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  emitChange(ev: SyncChangeEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(ev)
      } catch (err) {
        console.error('Sync listener error:', err)
      }
    }
  }

  private suppressPath(absPath: string, ttlMs = 3000): void {
    const key = path.resolve(absPath).toLowerCase()
    this.suppressedPaths.set(key, Date.now() + ttlMs)
  }

  private isPathSuppressed(absPath: string): boolean {
    const now = Date.now()
    for (const [k, exp] of this.suppressedPaths.entries()) {
      if (exp < now) this.suppressedPaths.delete(k)
    }
    const target = path.resolve(absPath).toLowerCase()
    if (this.suppressedPaths.has(target)) return true
    for (const key of this.suppressedPaths.keys()) {
      if (target.startsWith(key + path.sep.toLowerCase())) return true
    }
    return false
  }

  private isParentOfSuppressed(absDirPath: string): boolean {
    const now = Date.now()
    const target = path.resolve(absDirPath).toLowerCase()
    const prefix = target + path.sep.toLowerCase()
    for (const [key, exp] of this.suppressedPaths.entries()) {
      if (exp < now) continue
      if (key.startsWith(prefix)) return true
    }
    return false
  }

  private readRootMarker(mountPath: string): RootMarkerPayload | null {
    const markerPath = path.join(mountPath, ROOT_MARKER_FILENAME)
    if (!fs.existsSync(markerPath)) return null
    try {
      const raw = JSON.parse(fs.readFileSync(markerPath, 'utf-8'))
      if (raw && typeof raw.rootId === 'string' && typeof raw.volumeMarker === 'string') {
        return raw as RootMarkerPayload
      }
    } catch {
      return null
    }
    return null
  }

  private writeRootMarker(mountPath: string, payload: RootMarkerPayload): void {
    const markerPath = path.join(mountPath, ROOT_MARKER_FILENAME)
    this.suppressPath(markerPath)
    fs.writeFileSync(markerPath, JSON.stringify(payload, null, 2), 'utf-8')
    if (process.platform === 'win32') {
      try {
        execFileSync('attrib', ['+h', markerPath], { windowsHide: true, stdio: 'ignore' })
      } catch {
        // Best-effort hidden flag on Windows
      }
    }
  }

  private checkRootOnline(root: StorageRoot): boolean {
    if (root.root_type === 'local_managed') return true
    if (!root.last_mount_path || !fs.existsSync(root.last_mount_path)) return false
    try {
      const stat = fs.statSync(root.last_mount_path)
      if (!stat.isDirectory()) return false
    } catch {
      return false
    }
    const marker = this.readRootMarker(root.last_mount_path)
    return marker !== null && marker.volumeMarker === root.volume_marker
  }

  private runTransaction<T>(fn: () => T): T {
    if (this.db.transaction) {
      return this.db.transaction(fn)
    }
    return fn()
  }

  pickFolderDialog(): Promise<string | null> {
    return Promise.resolve(this.osActions.pickFolder())
  }

  bindStorageRoot(
    dirPath: string,
    options?: { name?: string; rootType?: StorageRootType }
  ): { root: StorageRoot; summary: ScanSummary } {
    const resolved = path.resolve(dirPath.trim())
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      throw new Error(`文件夹不存在或不可访问: ${resolved}`)
    }

    const existingMarker = this.readRootMarker(resolved)
    const existingByMarker = existingMarker
      ? this.storageRootRepo.getStorageRootByVolumeMarker(existingMarker.volumeMarker)
      : null

    const allRoots = this.storageRootRepo.listStorageRoots(false)
    for (const r of allRoots) {
      if (existingByMarker && r.id === existingByMarker.id) continue
      if (r.last_mount_path && pathsOverlap(r.last_mount_path, resolved)) {
        throw new Error(`该目录与已挂载的根目录「${r.name}」存在嵌套或重复: ${r.last_mount_path}`)
      }
    }

    let root: StorageRoot
    const now = Date.now()

    if (existingByMarker) {
      root = this.storageRootRepo.updateStorageRoot(existingByMarker.id, {
        name: options?.name?.trim() || existingByMarker.name,
        root_type: options?.rootType ?? existingByMarker.root_type,
        last_mount_path: resolved,
        is_online: 1,
        last_seen_at: now,
      })!
    } else {
      const rootId = existingMarker?.rootId || `root_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`
      const volumeMarker = existingMarker?.volumeMarker || `vol_${crypto.randomUUID()}`
      const name = options?.name?.trim() || path.basename(resolved) || resolved

      root = this.storageRootRepo.createStorageRoot({
        id: rootId,
        name,
        root_type: options?.rootType ?? 'local',
        volume_marker: volumeMarker,
        last_mount_path: resolved,
        is_online: 1,
        last_seen_at: now,
      })

      if (!existingMarker) {
        this.writeRootMarker(resolved, {
          version: 1,
          rootId: root.id,
          volumeMarker: root.volume_marker,
          createdAt: now,
        })
      }
    }

    const summary = this.scanStorageRoot(root.id)
    this.startWatcher(root.id)
    this.emitChange({ type: 'roots_changed' })
    return { root: this.storageRootRepo.getStorageRoot(root.id)!, summary }
  }

  unbindStorageRoot(rootId: string): void {
    const root = this.storageRootRepo.getStorageRoot(rootId)
    if (!root) return
    if (root.root_type === 'local_managed') {
      throw new Error('默认内置资产库不能解绑')
    }

    this.stopWatcher(rootId)
    if (root.last_mount_path) {
      const markerPath = path.join(root.last_mount_path, ROOT_MARKER_FILENAME)
      try {
        if (fs.existsSync(markerPath)) {
          fs.rmSync(markerPath, { force: true })
        }
      } catch {
        // Ignore if offline or read-only
      }
    }

    this.storageRootRepo.deleteStorageRootAndIndexedData(rootId)
    this.emitChange({ type: 'roots_changed' })
  }

  scanStorageRoot(rootId: string): ScanSummary {
    const root = this.storageRootRepo.getStorageRoot(rootId)
    if (!root) {
      throw new Error(`找不到存储根目录: ${rootId}`)
    }
    if (root.root_type === 'local_managed' || !root.last_mount_path) {
      return {
        rootId,
        online: true,
        scannedFolders: 0,
        scannedFiles: 0,
        addedAssets: 0,
        movedAssets: 0,
        updatedAssets: 0,
        missingAssets: 0,
        addedFolders: 0,
        movedFolders: 0,
      }
    }

    const isOnline = this.checkRootOnline(root)
    const now = Date.now()
    if (!isOnline) {
      this.storageRootRepo.updateStorageRoot(rootId, { is_online: 0 })
      const offlineSummary: ScanSummary = {
        rootId,
        online: false,
        scannedFolders: 0,
        scannedFiles: 0,
        addedAssets: 0,
        movedAssets: 0,
        updatedAssets: 0,
        missingAssets: 0,
        addedFolders: 0,
        movedFolders: 0,
      }
      this.emitChange({ type: 'fs_synced', rootId, summary: offlineSummary })
      return offlineSummary
    }

    this.storageRootRepo.updateStorageRoot(rootId, { is_online: 1, last_seen_at: now })
    const mountPath = root.last_mount_path

    interface DiskDirInfo {
      relPath: string
      parentRelPath: string | null
      name: string
      fsFileId: string
      depth: number
    }
    interface DiskFileInfo {
      relPath: string
      parentRelPath: string
      absPath: string
      name: string
      fsFileId: string
      sizeBytes: number
      mtimeMs: number
      birthtimeMs: number
    }

    const rootMeta = getFsFileMeta(mountPath)
    const diskDirs: DiskDirInfo[] = [
      {
        relPath: '',
        parentRelPath: null,
        name: root.name,
        fsFileId: rootMeta.fsFileId,
        depth: 0,
      },
    ]
    const diskFiles: DiskFileInfo[] = []

    const walk = (absDir: string, relDir: string, depth: number) => {
      let entries: fs.Dirent[]
      try {
        entries = fs.readdirSync(absDir, { withFileTypes: true })
      } catch {
        return
      }
      for (const entry of entries) {
        if (isIgnoredEntryName(entry.name)) continue
        const childAbs = path.join(absDir, entry.name)
        const childRel = relDir ? `${relDir}/${entry.name}` : entry.name
        try {
          if (entry.isDirectory()) {
            const meta = getFsFileMeta(childAbs)
            diskDirs.push({
              relPath: childRel,
              parentRelPath: relDir,
              name: entry.name,
              fsFileId: meta.fsFileId,
              depth,
            })
            walk(childAbs, childRel, depth + 1)
          } else if (entry.isFile()) {
            const meta = getFsFileMeta(childAbs)
            diskFiles.push({
              relPath: childRel,
              parentRelPath: relDir,
              absPath: childAbs,
              name: entry.name,
              fsFileId: meta.fsFileId,
              sizeBytes: meta.sizeBytes,
              mtimeMs: meta.mtimeMs,
              birthtimeMs: meta.birthtimeMs,
            })
          }
        } catch {
          // Skip unreadable entry
        }
      }
    }

    walk(mountPath, '', 1)
    diskDirs.sort((a, b) => a.depth - b.depth || a.relPath.localeCompare(b.relPath))

    const summary = this.runTransaction<ScanSummary>(() => {
      let addedFolders = 0
      let movedFolders = 0
      let addedAssets = 0
      let movedAssets = 0
      let updatedAssets = 0
      let missingAssets = 0

      // 1. Reconcile folders (include trashed so Recycle Bin restore recovers original folder ID/tags)
      const allRootFolders = this.folderRepo.listFoldersByRoot(rootId, true)
      const dbFolders = allRootFolders.filter((f) => f.deleted_at === null || f.deleted_at === undefined)
      const trashedFoldersByRel = new Map<string, Folder>()
      const folderByRel = new Map<string, Folder>()
      const folderByFsId = new Map<string, Folder>()
      for (const f of allRootFolders) {
        const rel = normalizeRelPath(f.relative_path ?? '')
        if (f.deleted_at !== null && f.deleted_at !== undefined) {
          trashedFoldersByRel.set(rel, f)
        } else {
          folderByRel.set(rel, f)
          if (f.fs_file_id) folderByFsId.set(f.fs_file_id, f)
        }
      }

      const seenFolderIds = new Set<string>()
      const resolvedFolderIdByRel = new Map<string, string>()

      for (const d of diskDirs) {
        const parentId = d.parentRelPath === null ? null : (resolvedFolderIdByRel.get(d.parentRelPath) ?? null)
        let matched = folderByRel.get(d.relPath)
        if (!matched && d.fsFileId) {
          const byFs = folderByFsId.get(d.fsFileId)
          if (byFs && !seenFolderIds.has(byFs.id)) {
            matched = byFs
            this.folderRepo.updateFolder(byFs.id, {
              name: d.name,
              parent_id: parentId,
              relative_path: d.relPath,
              fs_file_id: d.fsFileId,
            })
            movedFolders++
          }
        }
        if (!matched) {
          const trashed = trashedFoldersByRel.get(d.relPath)
          if (trashed && !seenFolderIds.has(trashed.id)) {
            matched = this.folderRepo.updateFolder(trashed.id, {
              name: d.name,
              parent_id: parentId,
              relative_path: d.relPath,
              fs_file_id: d.fsFileId || trashed.fs_file_id,
              deleted_at: null,
            })!
          }
        }

        if (matched) {
          seenFolderIds.add(matched.id)
          resolvedFolderIdByRel.set(d.relPath, matched.id)
          const staleTrashed = trashedFoldersByRel.get(d.relPath)
          if (staleTrashed && staleTrashed.id !== matched.id) {
            this.folderRepo.deleteFolder(staleTrashed.id)
          }
          const needSync =
            matched.name !== d.name ||
            (matched.parent_id ?? null) !== parentId ||
            normalizeRelPath(matched.relative_path ?? '') !== d.relPath ||
            (d.fsFileId && matched.fs_file_id !== d.fsFileId)
          if (needSync) {
            this.folderRepo.updateFolder(matched.id, {
              name: d.name,
              parent_id: parentId,
              relative_path: d.relPath,
              fs_file_id: d.fsFileId || matched.fs_file_id,
            })
          }
        } else {
          const created = this.folderRepo.createFolder({
            root_id: rootId,
            parent_id: parentId,
            relative_path: d.relPath,
            fs_file_id: d.fsFileId || null,
            name: d.name,
          })
          seenFolderIds.add(created.id)
          resolvedFolderIdByRel.set(d.relPath, created.id)
          addedFolders++
        }
      }

      // Soft-trash DB folders in this root that disappeared on disk (except root '')
      for (const f of dbFolders) {
        if (!seenFolderIds.has(f.id) && normalizeRelPath(f.relative_path ?? '') !== '') {
          this.folderRepo.trashFolder(f.id)
        }
      }

      // 2. Reconcile assets (also recover trashed assets if restored from Recycle Bin)
      const allRootAssets = this.assetRepo.listAssetsByRoot(rootId, true, true)
      const dbAssets = allRootAssets.filter((a) => a.deleted_at === null || a.deleted_at === undefined)
      const trashedAssetByRel = new Map<string, Asset>()
      const assetByRel = new Map<string, Asset>()
      const assetByFsId = new Map<string, Asset>()
      for (const a of allRootAssets) {
        const rel = normalizeRelPath(a.relative_path)
        if (a.deleted_at !== null && a.deleted_at !== undefined) {
          trashedAssetByRel.set(rel, a)
        } else {
          assetByRel.set(rel, a)
          if (a.fs_file_id) assetByFsId.set(a.fs_file_id, a)
        }
      }

      const seenAssetIds = new Set<string>()
      const unmatchedFiles: DiskFileInfo[] = []

      // Pass A: exact path match (or restore previously trashed asset if file reappeared)
      for (const file of diskFiles) {
        let existing = assetByRel.get(file.relPath)
        if (!existing) {
          const trashed = trashedAssetByRel.get(file.relPath)
          if (trashed) {
            existing = trashed
          } else {
            unmatchedFiles.push(file)
            continue
          }
        }
        seenAssetIds.add(existing.id)
        const staleTrashedAsset = trashedAssetByRel.get(file.relPath)
        if (staleTrashedAsset && staleTrashedAsset.id !== existing.id) {
          this.assetRepo.deleteAsset(staleTrashedAsset.id)
        }
        const targetFolderId = resolvedFolderIdByRel.get(file.parentRelPath) ?? null
        const needsImageDims = existing.asset_kind === 'image' && !hasImageDimensions(existing.meta_json)
        const contentOrFileChanged =
          existing.deleted_at !== null ||
          existing.size_bytes !== file.sizeBytes ||
          (file.fsFileId && existing.fs_file_id !== file.fsFileId) ||
          !existing.quick_hash ||
          existing.missing_at !== null ||
          (existing.folder_id ?? null) !== targetFolderId ||
          existing.original_name !== file.name ||
          existing.updated_at !== file.mtimeMs ||
          needsImageDims

        if (contentOrFileChanged) {
          const { ext, mimeType, assetKind } = classifyFile(file.name)
          const sizeChanged = existing.size_bytes !== file.sizeBytes
          const quickHash =
            sizeChanged || !existing.quick_hash
              ? computeQuickHash(file.absPath, file.sizeBytes)
              : existing.quick_hash
          const nextMetaJson = mergeDimensionsMeta(
            existing.meta_json,
            file.absPath,
            ext,
            assetKind,
            sizeChanged
          )

          this.assetRepo.updateAsset(existing.id, {
            folder_id: targetFolderId,
            relative_path: file.relPath,
            fs_file_id: file.fsFileId || existing.fs_file_id,
            quick_hash: quickHash,
            original_name: file.name,
            ext,
            mime_type: mimeType,
            asset_kind: assetKind,
            size_bytes: file.sizeBytes,
            meta_json: nextMetaJson,
            created_at: file.birthtimeMs,
            updated_at: file.mtimeMs,
            missing_at: null,
            deleted_at: null,
          })
          updatedAssets++
        }
      }

      // Pass B & C: fs_file_id match then quick_hash match for moved/renamed files
      const diskRelSet = new Set(diskFiles.map((f) => f.relPath))
      for (const file of unmatchedFiles) {
        const targetFolderId = resolvedFolderIdByRel.get(file.parentRelPath) ?? null
        const { ext, mimeType, assetKind } = classifyFile(file.name)
        let matched: Asset | null = null

        if (file.fsFileId) {
          const candidate = assetByFsId.get(file.fsFileId)
          if (candidate && !seenAssetIds.has(candidate.id) && !diskRelSet.has(normalizeRelPath(candidate.relative_path))) {
            matched = candidate
          }
        }

        let computedQuickHash: string | null = null
        if (!matched) {
          computedQuickHash = computeQuickHash(file.absPath, file.sizeBytes)
          const hashCandidates = this.assetRepo.findAssetsByQuickHash(computedQuickHash, file.sizeBytes, rootId)
          for (const candidate of hashCandidates) {
            if (!seenAssetIds.has(candidate.id) && !diskRelSet.has(normalizeRelPath(candidate.relative_path))) {
              matched = candidate
              break
            }
          }
          // Cross-root reattachment for missing assets
          if (!matched) {
            const globalCandidates = this.assetRepo.findAssetsByQuickHash(computedQuickHash, file.sizeBytes)
            for (const candidate of globalCandidates) {
              if (!seenAssetIds.has(candidate.id) && candidate.missing_at !== null) {
                matched = candidate
                break
              }
            }
          }
        }

        if (matched) {
          seenAssetIds.add(matched.id)
          const nextMetaJson = mergeDimensionsMeta(
            matched.meta_json,
            file.absPath,
            ext,
            assetKind,
            false
          )
          this.assetRepo.updateAsset(matched.id, {
            root_id: rootId,
            folder_id: targetFolderId,
            relative_path: file.relPath,
            fs_file_id: file.fsFileId || matched.fs_file_id,
            quick_hash: computedQuickHash ?? matched.quick_hash,
            original_name: file.name,
            ext,
            mime_type: mimeType,
            asset_kind: assetKind,
            size_bytes: file.sizeBytes,
            meta_json: nextMetaJson,
            created_at: file.birthtimeMs,
            updated_at: file.mtimeMs,
            missing_at: null,
          })
          movedAssets++
        } else {
          const quickHash = computedQuickHash ?? computeQuickHash(file.absPath, file.sizeBytes)
          const nextMetaJson = mergeDimensionsMeta(undefined, file.absPath, ext, assetKind, true)
          const created = this.assetRepo.createAsset({
            root_id: rootId,
            folder_id: targetFolderId,
            relative_path: file.relPath,
            fs_file_id: file.fsFileId || null,
            quick_hash: quickHash,
            original_name: file.name,
            ext,
            mime_type: mimeType,
            asset_kind: assetKind,
            size_bytes: file.sizeBytes,
            meta_json: nextMetaJson,
            created_at: file.birthtimeMs,
            updated_at: file.mtimeMs,
          })
          seenAssetIds.add(created.id)
          addedAssets++
        }
      }

      // Pass D: mark disappeared assets as missing_at (preserve tags & properties!)
      for (const a of dbAssets) {
        if (!seenAssetIds.has(a.id) && a.missing_at === null) {
          this.assetRepo.updateAsset(a.id, { missing_at: now })
          missingAssets++
        }
      }

      return {
        rootId,
        online: true,
        scannedFolders: diskDirs.length,
        scannedFiles: diskFiles.length,
        addedAssets,
        movedAssets,
        updatedAssets,
        missingAssets,
        addedFolders,
        movedFolders,
      }
    })

    this.emitChange({ type: 'fs_synced', rootId, summary })
    return summary
  }

  scanAllRoots(): ScanSummary[] {
    const roots = this.storageRootRepo.listStorageRoots(false)
    return roots.map((r) => this.scanStorageRoot(r.id))
  }

  startWatcher(rootId: string): void {
    const root = this.storageRootRepo.getStorageRoot(rootId)
    if (!root || root.root_type === 'local_managed' || !root.last_mount_path) return
    if (!this.checkRootOnline(root)) return

    this.stopWatcher(rootId)
    const mountPath = root.last_mount_path

    if (process.platform === 'win32' || process.platform === 'darwin') {
      try {
        const nativeWatcher = fs.watch(mountPath, { recursive: true }, (eventType, filename) => {
          if (filename) {
            const relStr = String(filename)
            const segments = relStr.split(/[/\\]/).filter(Boolean)
            if (segments.some((seg) => isIgnoredEntryName(seg))) return
            const absPath = path.join(mountPath, relStr)
            if (this.isPathSuppressed(absPath)) return
            if (eventType === 'change' && this.isParentOfSuppressed(absPath)) return
          }
          this.scheduleRootReconcile(rootId, 100)
        })
        nativeWatcher.on('error', (err) => {
          console.error(`Native fs.watch error on root ${rootId}:`, err)
        })
        this.watchers.set(rootId, { close: () => nativeWatcher.close() })
        return
      } catch (err) {
        console.warn(`Native recursive fs.watch unavailable for ${mountPath}, falling back to chokidar:`, err)
      }
    }

    const watcher: FSWatcher = chokidar.watch(mountPath, {
      ignoreInitial: true,
      persistent: true,
      ignored: (targetPath: string) => isIgnoredEntryName(path.basename(targetPath)),
      awaitWriteFinish: {
        stabilityThreshold: 250,
        pollInterval: 100,
      },
    })

    const onFsEvent = (absPath: string) => {
      if (this.isPathSuppressed(absPath)) return
      this.scheduleRootReconcile(rootId)
    }

    watcher
      .on('add', onFsEvent)
      .on('change', onFsEvent)
      .on('unlink', onFsEvent)
      .on('addDir', onFsEvent)
      .on('unlinkDir', onFsEvent)
      .on('error', (err) => {
        console.error(`Watcher error on root ${rootId}:`, err)
      })

    this.watchers.set(rootId, watcher)
  }

  startAllWatchers(): void {
    const roots = this.storageRootRepo.listStorageRoots(false)
    for (const root of roots) {
      if (root.is_online === 1) {
        this.startWatcher(root.id)
      }
    }
  }

  private scheduleRootReconcile(rootId: string, delayMs = 100): void {
    const prev = this.debounceTimers.get(rootId)
    if (prev) clearTimeout(prev)
    const timer = setTimeout(() => {
      this.debounceTimers.delete(rootId)
      try {
        this.scanStorageRoot(rootId)
      } catch (err) {
        console.error(`Scheduled reconcile failed for ${rootId}:`, err)
      }
    }, delayMs)
    this.debounceTimers.set(rootId, timer)
  }

  stopWatcher(rootId: string): void {
    const timer = this.debounceTimers.get(rootId)
    if (timer) {
      clearTimeout(timer)
      this.debounceTimers.delete(rootId)
    }
    const watcher = this.watchers.get(rootId)
    if (watcher) {
      this.watchers.delete(rootId)
      Promise.resolve(watcher.close()).catch(() => {})
    }
  }

  stopAllWatchers(): void {
    for (const rootId of Array.from(this.watchers.keys())) {
      this.stopWatcher(rootId)
    }
    this.osActions.dispose?.()
  }

  resolveFolderAbsPath(folderId: string): { root: StorageRoot; folder: Folder; absPath: string } {
    const folder = this.folderRepo.getFolder(folderId, true)
    if (!folder) throw new Error('找不到目标文件夹')
    if (!folder.root_id) throw new Error('该文件夹是虚拟文件夹，未绑定本地磁盘目录')
    const root = this.storageRootRepo.getStorageRoot(folder.root_id)
    if (!root || !root.last_mount_path) throw new Error('找不到关联的存储根目录')
    if (!this.checkRootOnline(root)) throw new Error(`存储根目录「${root.name}」当前离线，无法操作磁盘文件`)
    const rel = normalizeRelPath(folder.relative_path ?? '')
    const absPath = rel ? path.join(root.last_mount_path, ...rel.split('/')) : root.last_mount_path
    return { root, folder, absPath }
  }

  resolveAssetAbsPath(assetId: string): { root: StorageRoot; asset: Asset; absPath: string } {
    const asset = this.assetRepo.getAsset(assetId, true)
    if (!asset) throw new Error('找不到目标文件记录')
    const root = this.storageRootRepo.getStorageRoot(asset.root_id)
    if (!root) throw new Error('找不到关联的存储根目录')

    if (asset.root_id === DEFAULT_STORAGE_ROOT_ID || root.root_type === 'local_managed') {
      const rel = normalizeRelPath(asset.relative_path)
      const resolvedDataDir = path.resolve(this.dataDir)
      const absPath = path.resolve(resolvedDataDir, ...rel.split('/'))
      if (absPath !== resolvedDataDir && !absPath.startsWith(resolvedDataDir + path.sep)) {
        throw new Error('非法本地托管文件路径')
      }
      return { root, asset, absPath }
    }

    if (!root.last_mount_path) throw new Error('该文件不属于已挂载的本地文件夹')
    if (!this.checkRootOnline(root)) throw new Error(`存储根目录「${root.name}」当前离线，无法操作磁盘文件`)
    const rel = normalizeRelPath(asset.relative_path)
    const absPath = path.join(root.last_mount_path, ...rel.split('/'))
    return { root, asset, absPath }
  }

  writeUploadedBufferToFolder(params: {
    buffer: Buffer
    targetFolderId: string
    originalName?: string
    ext: string
    mimeType: string
    sha256: string
    quickHash: string
    sourceUrl?: string | null
  }): Asset {
    const { root: dstRoot, folder: dstFolder, absPath: dstDirAbs } = this.resolveFolderAbsPath(
      params.targetFolderId
    )
    if (!fs.existsSync(dstDirAbs)) {
      fs.mkdirSync(dstDirAbs, { recursive: true })
    }

    const cleanExt = (params.ext || 'png').replace(/^\.+/, '').toLowerCase() || 'png'
    let baseRaw = params.originalName
      ? path.basename(params.originalName).replace(/[/\\:*?"<>|\x00-\x1f]/g, '_').trim()
      : ''
    if (!baseRaw || baseRaw === '.' || baseRaw === '..') {
      const now = new Date()
      const pad = (n: number) => String(n).padStart(2, '0')
      const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
      baseRaw = `img_${stamp}_${params.sha256.slice(0, 8)}.${cleanExt}`
    }

    const dotIdx = baseRaw.lastIndexOf('.')
    const hasValidExt = dotIdx > 0 && dotIdx < baseRaw.length - 1
    const stem = hasValidExt ? baseRaw.slice(0, dotIdx) : baseRaw
    const finalExt = hasValidExt ? baseRaw.slice(dotIdx + 1).toLowerCase() : cleanExt

    let candidateName = `${stem}.${finalExt}`
    let destAbs = path.join(dstDirAbs, candidateName)
    let suffixIdx = 1
    while (fs.existsSync(destAbs)) {
      candidateName = `${stem}_${suffixIdx}.${finalExt}`
      destAbs = path.join(dstDirAbs, candidateName)
      suffixIdx += 1
    }

    this.suppressPath(destAbs)
    const tmpAbs = path.join(
      dstDirAbs,
      `.${candidateName}.${process.pid}.${Date.now()}.tmp`
    )
    fs.writeFileSync(tmpAbs, params.buffer)
    fs.renameSync(tmpAbs, destAbs)

    const meta = getFsFileMeta(destAbs)
    const { ext, mimeType, assetKind } = classifyFile(candidateName)
    const dims = assetKind === 'image' ? readImageDimensions(destAbs, ext) : null
    const dstParentRel = normalizeRelPath(dstFolder.relative_path ?? '')
    const relative_path = dstParentRel ? `${dstParentRel}/${candidateName}` : candidateName

    const asset = this.assetRepo.createAsset({
      root_id: dstRoot.id,
      folder_id: dstFolder.id,
      relative_path,
      fs_file_id: meta.fsFileId || null,
      quick_hash: params.quickHash,
      sha256: params.sha256,
      original_name: candidateName,
      ext,
      mime_type: params.mimeType || mimeType,
      asset_kind: assetKind,
      size_bytes: meta.sizeBytes,
      preview_status: 'ready',
      source_url: params.sourceUrl ?? null,
      meta_json: dims ? JSON.stringify(dims) : '{}',
      created_at: meta.birthtimeMs,
      updated_at: meta.mtimeMs,
    })

    this.emitChange({ type: 'db_mutated', scope: 'assets' })
    return asset
  }

  createFolder(params: { name: string; parentId?: string | null }): Folder {
    const validName = validateSegmentName(params.name)
    const parentId = params.parentId ?? null

    if (!parentId) {
      return this.folderRepo.createFolder({ name: validName, parent_id: null })
    }

    const parent = this.folderRepo.getFolder(parentId)
    if (!parent) throw new Error('父文件夹不存在')
    if (!parent.root_id) {
      return this.folderRepo.createFolder({ name: validName, parent_id: parentId })
    }

    const { root, absPath: parentAbs } = this.resolveFolderAbsPath(parentId)
    const parentRel = normalizeRelPath(parent.relative_path ?? '')
    const newRel = parentRel ? `${parentRel}/${validName}` : validName
    const newAbs = path.join(parentAbs, validName)

    if (fs.existsSync(newAbs)) {
      throw new Error(`硬盘上已存在同名文件夹: ${validName}`)
    }

    this.suppressPath(newAbs)
    fs.mkdirSync(newAbs, { recursive: false })
    const meta = getFsFileMeta(newAbs)

    const folder = this.folderRepo.createFolder({
      name: validName,
      parent_id: parentId,
      root_id: root.id,
      relative_path: newRel,
      fs_file_id: meta.fsFileId || null,
    })
    this.emitChange({ type: 'db_mutated', scope: 'folders' })
    return folder
  }

  renameFolder(folderId: string, newName: string): Folder {
    const validName = validateSegmentName(newName)
    const folder = this.folderRepo.getFolder(folderId)
    if (!folder) throw new Error('文件夹不存在')

    if (!folder.root_id) {
      const updated = this.folderRepo.updateFolder(folderId, { name: validName })!
      this.emitChange({ type: 'db_mutated', scope: 'folders' })
      return updated
    }

    const oldRel = normalizeRelPath(folder.relative_path ?? '')
    if (oldRel === '') {
      // Root folder display name rename in DB only (doesn't rename mount root dir on disk)
      const updated = this.folderRepo.updateFolder(folderId, { name: validName })!
      this.storageRootRepo.updateStorageRoot(folder.root_id, { name: validName })
      this.emitChange({ type: 'db_mutated', scope: 'folders' })
      return updated
    }

    const { root, absPath: oldAbs } = this.resolveFolderAbsPath(folderId)
    const parentRel = oldRel.includes('/') ? oldRel.slice(0, oldRel.lastIndexOf('/')) : ''
    const newRel = parentRel ? `${parentRel}/${validName}` : validName
    const newAbs = path.join(path.dirname(oldAbs), validName)

    if (oldAbs.toLowerCase() !== newAbs.toLowerCase() && fs.existsSync(newAbs)) {
      throw new Error(`目标路径已存在同名文件夹: ${validName}`)
    }

    this.suppressPath(oldAbs)
    this.suppressPath(newAbs)
    movePathOnDisk(oldAbs, newAbs)
    const meta = getFsFileMeta(newAbs)

    const updated = this.runTransaction(() => {
      const res = this.folderRepo.updateFolder(folderId, {
        name: validName,
        relative_path: newRel,
        fs_file_id: meta.fsFileId || folder.fs_file_id,
      })!
      this.updateDescendantRelativePaths(root.id, oldRel, newRel)
      return res
    })

    this.emitChange({ type: 'db_mutated', scope: 'folders' })
    return updated
  }

  moveFolder(folderId: string, newParentId: string | null): Folder {
    const folder = this.folderRepo.getFolder(folderId)
    if (!folder) throw new Error('文件夹不存在')

    if (!folder.root_id) {
      if (newParentId) {
        const target = this.folderRepo.getFolder(newParentId)
        if (target?.root_id) {
          throw new Error('虚拟笔记文件夹不能直接拖入本地同步根目录')
        }
      }
      const moved = this.folderRepo.moveFolder(folderId, newParentId)!
      this.emitChange({ type: 'db_mutated', scope: 'folders' })
      return moved
    }

    const oldRel = normalizeRelPath(folder.relative_path ?? '')
    if (oldRel === '') {
      throw new Error('挂载根目录不能移动到其他文件夹下')
    }
    if (!newParentId) {
      throw new Error('硬盘同步文件夹必须位于某个已挂载的根目录内')
    }

    const { root: srcRoot, absPath: oldAbs } = this.resolveFolderAbsPath(folderId)
    const { root: dstRoot, folder: dstFolder, absPath: dstParentAbs } = this.resolveFolderAbsPath(newParentId)

    if (folderId === newParentId) {
      throw new Error('不能将文件夹移动到自身下')
    }
    const descendants = new Set(this.folderRepo.getDescendantFolderIds(folderId))
    if (descendants.has(newParentId)) {
      throw new Error('不能将文件夹移动到其子文件夹下')
    }
    if (srcRoot.id !== dstRoot.id) {
      throw new Error('暂不支持跨根目录移动文件夹，请先在同根目录下整理')
    }

    const dstParentRel = normalizeRelPath(dstFolder.relative_path ?? '')
    const newRel = dstParentRel ? `${dstParentRel}/${folder.name}` : folder.name
    const newAbs = path.join(dstParentAbs, folder.name)

    if (oldAbs.toLowerCase() === newAbs.toLowerCase()) {
      return folder
    }
    if (fs.existsSync(newAbs)) {
      throw new Error(`目标文件夹下已存在同名文件夹: ${folder.name}`)
    }

    this.suppressPath(oldAbs)
    this.suppressPath(newAbs)
    movePathOnDisk(oldAbs, newAbs)
    const meta = getFsFileMeta(newAbs)

    const updated = this.runTransaction(() => {
      const res = this.folderRepo.updateFolder(folderId, {
        parent_id: newParentId,
        relative_path: newRel,
        fs_file_id: meta.fsFileId || folder.fs_file_id,
      })!
      this.updateDescendantRelativePaths(srcRoot.id, oldRel, newRel)
      return res
    })

    this.emitChange({ type: 'db_mutated', scope: 'folders' })
    return updated
  }

  async trashFolder(folderId: string): Promise<void> {
    const folder = this.folderRepo.getFolder(folderId)
    if (!folder) return

    if (!folder.root_id) {
      this.folderRepo.trashFolder(folderId)
      this.emitChange({ type: 'db_mutated', scope: 'folders' })
      return
    }

    const rel = normalizeRelPath(folder.relative_path ?? '')
    if (rel === '') {
      throw new Error('挂载根目录请使用「解绑根目录」，不能直接移入系统回收站')
    }

    const { root, absPath } = this.resolveFolderAbsPath(folderId)
    if (fs.existsSync(absPath)) {
      this.suppressPath(absPath)
      await this.osActions.trashToRecycleBin(absPath)
    }

    const descendantIds = [folderId, ...this.folderRepo.getDescendantFolderIds(folderId)]
    this.runTransaction(() => {
      const now = Date.now()
      for (const id of descendantIds) {
        this.folderRepo.trashFolder(id)
      }
      const rootAssets = this.assetRepo.listAssetsByRoot(root.id, true, false)
      const idSet = new Set(descendantIds)
      for (const asset of rootAssets) {
        if (asset.folder_id && idSet.has(asset.folder_id)) {
          this.assetRepo.updateAsset(asset.id, { deleted_at: now })
        }
      }
    })

    this.emitChange({ type: 'db_mutated', scope: 'folders' })
  }

  renameAsset(assetId: string, newName: string): Asset {
    const validName = validateSegmentName(newName)
    const { asset, absPath: oldAbs } = this.resolveAssetAbsPath(assetId)
    if (!fs.existsSync(oldAbs)) {
      throw new Error('磁盘原文件不存在，无法重命名')
    }

    const oldRel = normalizeRelPath(asset.relative_path)
    const parentRel = oldRel.includes('/') ? oldRel.slice(0, oldRel.lastIndexOf('/')) : ''
    const newRel = parentRel ? `${parentRel}/${validName}` : validName
    const newAbs = path.join(path.dirname(oldAbs), validName)

    if (oldAbs.toLowerCase() !== newAbs.toLowerCase() && fs.existsSync(newAbs)) {
      throw new Error(`同目录下已存在同名文件: ${validName}`)
    }

    this.suppressPath(oldAbs)
    this.suppressPath(newAbs)
    movePathOnDisk(oldAbs, newAbs)

    const meta = getFsFileMeta(newAbs)
    const { ext, mimeType, assetKind } = classifyFile(validName)
    const updated = this.assetRepo.updateAsset(assetId, {
      relative_path: newRel,
      original_name: validName,
      ext,
      mime_type: mimeType,
      asset_kind: assetKind,
      fs_file_id: meta.fsFileId || asset.fs_file_id,
      missing_at: null,
    })!

    this.emitChange({ type: 'db_mutated', scope: 'assets' })
    return updated
  }

  moveAsset(assetId: string, targetFolderId: string): Asset {
    const { asset, absPath: oldAbs } = this.resolveAssetAbsPath(assetId)
    if (!fs.existsSync(oldAbs)) {
      throw new Error('磁盘原文件不存在，无法移动')
    }

    const { root: dstRoot, folder: dstFolder, absPath: dstDirAbs } = this.resolveFolderAbsPath(targetFolderId)
    const dstParentRel = normalizeRelPath(dstFolder.relative_path ?? '')
    const newRel = dstParentRel ? `${dstParentRel}/${asset.original_name}` : asset.original_name
    const newAbs = path.join(dstDirAbs, asset.original_name)

    if (oldAbs.toLowerCase() === newAbs.toLowerCase()) {
      return asset
    }
    if (fs.existsSync(newAbs)) {
      throw new Error(`目标文件夹下已存在同名文件: ${asset.original_name}`)
    }

    this.suppressPath(oldAbs)
    this.suppressPath(newAbs)
    movePathOnDisk(oldAbs, newAbs)

    const meta = getFsFileMeta(newAbs)
    const updated = this.assetRepo.updateAsset(assetId, {
      root_id: dstRoot.id,
      folder_id: dstFolder.id,
      relative_path: newRel,
      fs_file_id: meta.fsFileId || asset.fs_file_id,
      missing_at: null,
    })!

    this.emitChange({ type: 'db_mutated', scope: 'assets' })
    return updated
  }

  async trashAsset(assetId: string): Promise<void> {
    const asset = this.assetRepo.getAsset(assetId, true)
    if (!asset) return

    const root = this.storageRootRepo.getStorageRoot(asset.root_id)
    if (root && root.root_type !== 'local_managed' && root.last_mount_path && this.checkRootOnline(root)) {
      const rel = normalizeRelPath(asset.relative_path)
      const absPath = path.join(root.last_mount_path, ...rel.split('/'))
      if (fs.existsSync(absPath)) {
        this.suppressPath(absPath)
        await this.osActions.trashToRecycleBin(absPath)
      }
    }

    this.assetRepo.trashAsset(assetId)
    this.emitChange({ type: 'db_mutated', scope: 'assets' })
  }

  purgeMissingAsset(assetId: string): void {
    this.assetRepo.deleteAsset(assetId)
    this.emitChange({ type: 'db_mutated', scope: 'assets' })
  }

  async restoreTrashedFolder(folderId: string): Promise<Folder> {
    const folder = this.folderRepo.getFolder(folderId, true)
    if (!folder) {
      throw new Error('找不到该文件夹记录')
    }
    if (!folder.root_id) {
      this.folderRepo.restoreFolder(folderId)
      this.emitChange({ type: 'db_mutated', scope: 'folders' })
      return this.folderRepo.getFolder(folderId)!
    }

    if (folder.parent_id) {
      const parent = this.folderRepo.getFolder(folder.parent_id, true)
      if (parent && parent.deleted_at !== null && parent.deleted_at !== undefined) {
        await this.restoreTrashedFolder(parent.id)
      }
    }

    const { root, absPath } = this.resolveFolderAbsPath(folderId)
    const relPrefix = normalizeRelPath(folder.relative_path ?? '')

    const existingActive = this.folderRepo.getFolderByRootPath(root.id, relPrefix, false)
    if (existingActive && existingActive.id !== folder.id) {
      this.folderRepo.deleteFolder(folder.id)
      this.emitChange({ type: 'db_mutated', scope: 'folders' })
      return existingActive
    }

    if (!fs.existsSync(absPath)) {
      this.suppressPath(absPath)
      const restored = (await this.osActions.restoreFromRecycleBin?.(absPath)) ?? false
      if (!restored || !fs.existsSync(absPath)) {
        throw new Error(`Windows 系统回收站中未找到文件夹「${folder.name}」（可能已被系统清空）`)
      }
    }

    this.runTransaction(() => {
      this.folderRepo.restoreFolder(folderId)
      if (relPrefix) {
        const allFolders = this.folderRepo.listFoldersByRoot(root.id, true)
        for (const f of allFolders) {
          const fRel = normalizeRelPath(f.relative_path ?? '')
          if (f.deleted_at !== null && fRel.startsWith(`${relPrefix}/`)) {
            const subAbs = path.join(root.last_mount_path!, ...fRel.split('/'))
            const conflict = this.folderRepo.getFolderByRootPath(root.id, fRel, false)
            if (conflict && conflict.id !== f.id) {
              this.folderRepo.deleteFolder(f.id)
            } else if (fs.existsSync(subAbs)) {
              this.folderRepo.restoreFolder(f.id)
            }
          }
        }
        const allAssets = this.assetRepo.listAssetsByRoot(root.id, true, true)
        for (const a of allAssets) {
          const aRel = normalizeRelPath(a.relative_path)
          if (a.deleted_at !== null && aRel.startsWith(`${relPrefix}/`)) {
            const fileAbs = path.join(root.last_mount_path!, ...aRel.split('/'))
            const conflict = this.assetRepo.getAssetByRootPath(root.id, aRel)
            if (conflict && conflict.id !== a.id) {
              this.assetRepo.deleteAsset(a.id)
            } else if (fs.existsSync(fileAbs)) {
              this.assetRepo.restoreAsset(a.id)
            }
          }
        }
      }
    })

    this.emitChange({ type: 'db_mutated', scope: 'folders' })
    return this.folderRepo.getFolder(folderId)!
  }

  async restoreTrashedAsset(assetId: string): Promise<Asset> {
    const asset = this.assetRepo.getAsset(assetId, true)
    if (!asset) {
      throw new Error('找不到该素材记录')
    }
    const root = this.storageRootRepo.getStorageRoot(asset.root_id)
    if (!root || root.root_type === 'local_managed') {
      this.assetRepo.restoreAsset(assetId)
      this.emitChange({ type: 'db_mutated', scope: 'assets' })
      return this.assetRepo.getAsset(assetId)!
    }

    if (asset.folder_id) {
      const parentFolder = this.folderRepo.getFolder(asset.folder_id, true)
      if (parentFolder && parentFolder.deleted_at !== null && parentFolder.deleted_at !== undefined) {
        await this.restoreTrashedFolder(parentFolder.id)
      }
    }

    const relPath = normalizeRelPath(asset.relative_path)
    const existingActive = this.assetRepo.getAssetByRootPath(root.id, relPath)
    if (existingActive && existingActive.id !== asset.id) {
      this.assetRepo.deleteAsset(asset.id)
      this.emitChange({ type: 'db_mutated', scope: 'assets' })
      return existingActive
    }

    const { absPath } = this.resolveAssetAbsPath(assetId)
    if (!fs.existsSync(absPath)) {
      this.suppressPath(absPath)
      const restored = (await this.osActions.restoreFromRecycleBin?.(absPath)) ?? false
      if (!restored || !fs.existsSync(absPath)) {
        throw new Error(`Windows 系统回收站中未找到文件「${asset.original_name}」（可能已被系统清空）`)
      }
    }

    this.assetRepo.restoreAsset(assetId)
    this.emitChange({ type: 'db_mutated', scope: 'assets' })
    return this.assetRepo.getAsset(assetId)!
  }

  revealInExplorer(targetType: 'folder' | 'asset', targetId: string): void {
    const absPath =
      targetType === 'folder'
        ? this.resolveFolderAbsPath(targetId).absPath
        : this.resolveAssetAbsPath(targetId).absPath
    if (!fs.existsSync(absPath)) {
      throw new Error('磁盘上找不到该路径，可能已被移动或删除')
    }
    this.osActions.revealInExplorer(absPath)
  }

  private updateDescendantRelativePaths(rootId: string, oldPrefix: string, newPrefix: string): void {
    const prefixSlash = `${oldPrefix}/`
    const allFolders = this.folderRepo.listFoldersByRoot(rootId, true)
    for (const f of allFolders) {
      const rel = normalizeRelPath(f.relative_path ?? '')
      if (rel.startsWith(prefixSlash)) {
        const suffix = rel.slice(prefixSlash.length)
        this.folderRepo.updateFolder(f.id, {
          relative_path: `${newPrefix}/${suffix}`,
        })
      }
    }

    const allAssets = this.assetRepo.listAssetsByRoot(rootId, true, true)
    for (const a of allAssets) {
      const rel = normalizeRelPath(a.relative_path)
      if (rel.startsWith(prefixSlash)) {
        const suffix = rel.slice(prefixSlash.length)
        this.assetRepo.updateAsset(a.id, {
          relative_path: `${newPrefix}/${suffix}`,
        })
      }
    }
  }
}
