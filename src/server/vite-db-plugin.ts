import path from 'node:path'
import fs from 'node:fs'
import type { Plugin } from 'vite'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { getNodeDbContext, type NodeDbContext } from './node-db-service'
import { ThumbnailService } from './thumbnail-service'
import { ingestUploadedImageAsset } from './asset-ingestion'
import { fetchImageBufferFromUrl } from './url-image-import'
import type { Asset } from '../types/domain'

const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
  'image/avif': 'avif',
  'image/bmp': 'bmp',
  'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico',
}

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
}

const ALLOWED_RPC_TARGETS = new Set([
  'docRepo',
  'blockRepo',
  'tagRepo',
  'queryRepo',
  'folderRepo',
  'assetRepo',
  'storageRootRepo',
  'snapshotRepo',
  'documentSync',
  'backupService',
  'fileSync',
  'tagSchemaCache',
])

const ALLOWED_DOCUMENT_SYNC_METHODS = new Set(['syncDocumentBoxes'])

const ALLOWED_BACKUP_METHODS = new Set([
  'listBackups',
  'getStatus',
  'createBackup',
  'openBackupsFolder',
])

const ALLOWED_FILE_SYNC_METHODS = new Set([
  'pickFolderDialog',
  'bindStorageRoot',
  'unbindStorageRoot',
  'scanStorageRoot',
  'scanAllRoots',
  'createFolder',
  'renameFolder',
  'moveFolder',
  'trashFolder',
  'restoreTrashedFolder',
  'renameAsset',
  'moveAsset',
  'trashAsset',
  'restoreTrashedAsset',
  'purgeMissingAsset',
  'revealInExplorer',
])

function resolveAssetExtension(
  contentTypeHeader: string | undefined,
  filenameHeader: string | string[] | undefined
): { ext: string; mimeType: string } {
  const rawMime = (contentTypeHeader || '').split(';')[0].trim().toLowerCase()
  if (rawMime && MIME_TO_EXT[rawMime]) {
    return { ext: MIME_TO_EXT[rawMime], mimeType: rawMime }
  }

  const rawHeaderName = Array.isArray(filenameHeader) ? filenameHeader[0] : filenameHeader
  if (rawHeaderName) {
    try {
      const decoded = decodeURIComponent(rawHeaderName)
      const dotIdx = decoded.lastIndexOf('.')
      if (dotIdx !== -1) {
        const candidate = decoded.slice(dotIdx + 1).trim().toLowerCase()
        if (/^[a-z0-9]{1,8}$/.test(candidate)) {
          const ext = candidate === 'jpeg' ? 'jpg' : candidate
          return { ext, mimeType: EXT_TO_MIME[ext] || rawMime || 'application/octet-stream' }
        }
      }
    } catch {
      // Ignore malformed X-Filename header
    }
  }

  return { ext: 'bin', mimeType: rawMime || 'application/octet-stream' }
}

function readRequestBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  res.statusCode = statusCode
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify(payload))
}

function resolveAssetDiskPath(
  ctx: NodeDbContext,
  dataDir: string,
  asset: Asset
): { absPath: string } | { status: number; error: string } {
  if (asset.root_id === 'root_local_managed') {
    const safeRel = asset.relative_path.replace(/\\/g, '/').replace(/^\/+/, '')
    const absPath = path.resolve(dataDir, safeRel)
    if (!absPath.startsWith(dataDir + path.sep)) {
      return { status: 403, error: 'Forbidden path' }
    }
    return { absPath }
  }
  return { absPath: ctx.fileSync.resolveAssetAbsPath(asset.id).absPath }
}

function streamDiskFile(
  req: IncomingMessage,
  res: ServerResponse,
  absPath: string,
  contentType: string,
  cacheControl: string
): void {
  const stat = fs.statSync(absPath)
  const total = stat.size
  const etag = `"${total}-${Math.floor(stat.mtimeMs)}"`
  const rangeHeader = req.headers.range

  if (!rangeHeader && req.headers['if-none-match'] === etag) {
    res.statusCode = 304
    res.setHeader('ETag', etag)
    res.setHeader('Cache-Control', cacheControl)
    res.end()
    return
  }

  if (rangeHeader && total > 0) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader)
    if (match) {
      const start = match[1] ? parseInt(match[1], 10) : 0
      const end = match[2] ? Math.min(parseInt(match[2], 10), total - 1) : total - 1
      if (start <= end && start < total) {
        res.statusCode = 206
        res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`)
        res.setHeader('Accept-Ranges', 'bytes')
        res.setHeader('Content-Length', String(end - start + 1))
        res.setHeader('Content-Type', contentType)
        res.setHeader('ETag', etag)
        res.setHeader('Cache-Control', cacheControl)
        fs.createReadStream(absPath, { start, end }).pipe(res)
        return
      }
    }
  }

  res.statusCode = 200
  res.setHeader('Accept-Ranges', 'bytes')
  res.setHeader('Content-Length', String(total))
  res.setHeader('Content-Type', contentType)
  res.setHeader('ETag', etag)
  res.setHeader('Cache-Control', cacheControl)
  fs.createReadStream(absPath).pipe(res)
}

export function localSqliteDbPlugin(): Plugin {
  const dataDir = path.resolve(process.cwd(), 'data')
  const assetsDir = path.join(dataDir, 'assets')
  let cachedThumbService: ThumbnailService | null = null

  return {
    name: 'local-sqlite-db',
    configureServer(server) {
      // Eagerly initialize Node SQLite & file watchers when dev server starts
      getNodeDbContext().catch((err) => {
        console.error('Failed to initialize Node SQLite DB context:', err)
      })

      server.httpServer?.once('close', () => {
        getNodeDbContext()
          .then((ctx) => {
            ctx.backupService.stopAutoBackup()
            ctx.fileSync.stopAllWatchers()
            ctx.adapter.close()
          })
          .catch(() => {})
      })

      // 1. RPC endpoint for Node SQLite repositories & FileSyncService
      server.middlewares.use('/api/rpc', async (req, res, next) => {
        if (req.method !== 'POST') {
          next()
          return
        }
        try {
          const rawBody = await readRequestBody(req)
          const parsed = JSON.parse(rawBody.toString('utf-8') || '{}') as {
            target?: string
            method?: string
            args?: unknown[]
          }
          const targetName = parsed.target || ''
          const methodName = parsed.method || ''
          const args = Array.isArray(parsed.args) ? parsed.args : []

          if (!ALLOWED_RPC_TARGETS.has(targetName)) {
            sendJson(res, 400, { ok: false, error: `Disallowed RPC target: ${targetName}` })
            return
          }
          if (
            !methodName ||
            methodName.startsWith('_') ||
            methodName === 'constructor' ||
            methodName === '__proto__'
          ) {
            sendJson(res, 400, { ok: false, error: `Invalid RPC method: ${methodName}` })
            return
          }
          if (targetName === 'documentSync' && !ALLOWED_DOCUMENT_SYNC_METHODS.has(methodName)) {
            sendJson(res, 403, { ok: false, error: `Disallowed documentSync method: ${methodName}` })
            return
          }
          if (targetName === 'fileSync' && !ALLOWED_FILE_SYNC_METHODS.has(methodName)) {
            sendJson(res, 403, { ok: false, error: `Disallowed fileSync method: ${methodName}` })
            return
          }
          if (targetName === 'backupService' && !ALLOWED_BACKUP_METHODS.has(methodName)) {
            sendJson(res, 403, { ok: false, error: `Disallowed backupService method: ${methodName}` })
            return
          }
          if (targetName === 'tagSchemaCache' && methodName !== 'getSnapshot' && methodName !== 'reload') {
            sendJson(res, 403, { ok: false, error: `Disallowed tagSchemaCache method: ${methodName}` })
            return
          }

          const ctx = await getNodeDbContext()
          const targetObj = ctx[targetName as keyof NodeDbContext] as Record<string, any>
          if (!targetObj || !Object.prototype.hasOwnProperty.call(Object.getPrototypeOf(targetObj), methodName)) {
            if (typeof targetObj?.[methodName] !== 'function') {
              sendJson(res, 404, { ok: false, error: `Unknown RPC method: ${targetName}.${methodName}` })
              return
            }
          }

          const fn = targetObj[methodName]
          if (typeof fn !== 'function') {
            sendJson(res, 404, { ok: false, error: `Method not callable: ${targetName}.${methodName}` })
            return
          }

          const result = await fn.apply(targetObj, args)
          sendJson(res, 200, { ok: true, result: result === undefined ? null : result })
        } catch (err: any) {
          sendJson(res, 500, { ok: false, error: err?.message || 'RPC execution failed' })
        }
      })

      // 2. SSE live sync events endpoint
      server.middlewares.use('/api/events', async (req, res, next) => {
        if (req.method !== 'GET') {
          next()
          return
        }
        res.statusCode = 200
        res.setHeader('Content-Type', 'text/event-stream')
        res.setHeader('Cache-Control', 'no-cache, no-transform')
        res.setHeader('Connection', 'keep-alive')
        res.flushHeaders?.()

        let unsubscribe: (() => void) | null = null
        let closed = false

        const heartbeat = setInterval(() => {
          if (!closed) {
            res.write(': ping\n\n')
          }
        }, 25000)

        req.on('close', () => {
          closed = true
          clearInterval(heartbeat)
          unsubscribe?.()
        })

        try {
          const ctx = await getNodeDbContext()
          if (closed) return
          res.write(`data: ${JSON.stringify({ type: 'connected' })}\n\n`)
          unsubscribe = ctx.fileSync.subscribe((ev) => {
            if (!closed) {
              res.write(`data: ${JSON.stringify(ev)}\n\n`)
            }
          })
        } catch (err) {
          console.error('SSE /api/events error:', err)
        }
      })

      // 3. Stream local synced files (images, videos with Range support, PDFs, etc.)
      server.middlewares.use('/api/fs-file', async (req, res, next) => {
        if (req.method !== 'GET') {
          next()
          return
        }
        try {
          const url = new URL(req.url || '/', 'http://127.0.0.1')
          const assetId = url.searchParams.get('assetId') || ''
          if (!assetId) {
            res.statusCode = 400
            res.end('Missing assetId')
            return
          }

          const ctx = await getNodeDbContext()
          const asset = ctx.assetRepo.getAsset(assetId, true)
          if (!asset) {
            res.statusCode = 404
            res.end('Asset not found')
            return
          }

          const resolved = resolveAssetDiskPath(ctx, dataDir, asset)
          if ('error' in resolved) {
            res.statusCode = resolved.status
            res.end(resolved.error)
            return
          }

          if (!fs.existsSync(resolved.absPath)) {
            res.statusCode = 404
            res.end('File missing on disk')
            return
          }

          const contentType = asset.mime_type || 'application/octet-stream'
          const cacheControl = url.searchParams.has('v')
            ? 'private, max-age=31536000, immutable'
            : 'private, max-age=300'
          streamDiskFile(req, res, resolved.absPath, contentType, cacheControl)
        } catch (err: any) {
          res.statusCode = 500
          res.end(err?.message || 'Failed to read file')
        }
      })

      // 3.5. Stream cached WebP thumbnails (generated on-demand by sharp in data/thumbnails/)
      server.middlewares.use('/api/fs-thumb', async (req, res, next) => {
        if (req.method !== 'GET') {
          next()
          return
        }
        try {
          const url = new URL(req.url || '/', 'http://127.0.0.1')
          const assetId = url.searchParams.get('assetId') || ''
          if (!assetId) {
            res.statusCode = 400
            res.end('Missing assetId')
            return
          }
          const widthParam = Number(url.searchParams.get('w') || '640')

          const ctx = await getNodeDbContext()
          const asset = ctx.assetRepo.getAsset(assetId, true)
          if (!asset) {
            res.statusCode = 404
            res.end('Asset not found')
            return
          }

          const resolved = resolveAssetDiskPath(ctx, dataDir, asset)
          if ('error' in resolved) {
            res.statusCode = resolved.status
            res.end(resolved.error)
            return
          }

          if (!fs.existsSync(resolved.absPath)) {
            res.statusCode = 404
            res.end('File missing on disk')
            return
          }

          if (!cachedThumbService) {
            cachedThumbService = new ThumbnailService(dataDir, ctx.assetRepo)
          }

          const cacheControl = url.searchParams.has('v')
            ? 'private, max-age=31536000, immutable'
            : 'private, max-age=300'

          const thumb = await cachedThumbService.getOrCreateThumbnail({
            asset,
            absPath: resolved.absPath,
            requestedWidth: Number.isFinite(widthParam) ? widthParam : 640,
          })

          if (thumb) {
            streamDiskFile(req, res, thumb.absThumbPath, thumb.mimeType, cacheControl)
            return
          }

          // Graceful fallback to original file for SVG/ICO/corrupt images
          streamDiskFile(
            req,
            res,
            resolved.absPath,
            asset.mime_type || 'application/octet-stream',
            cacheControl
          )
        } catch (err: any) {
          res.statusCode = 500
          res.end(err?.message || 'Failed to generate thumbnail')
        }
      })

      // 4. Keep /api/assets for note pasted/uploaded SHA-256 & mounted-folder-aware images
      server.middlewares.use('/api/assets', (req, res, next) => {
        const reqPath = (req.url || '/').split('?')[0]

        if (req.method === 'POST' && reqPath === '/import-url') {
          readRequestBody(req)
            .then(async (buffer) => {
              let body: { url?: string; targetFolderId?: string | null }
              try {
                body = JSON.parse(buffer.toString('utf-8') || '{}') as {
                  url?: string
                  targetFolderId?: string | null
                }
              } catch {
                sendJson(res, 400, { ok: false, error: '请求参数 JSON 无效' })
                return
              }

              const fetched = await fetchImageBufferFromUrl(String(body.url ?? ''))
              if (!fetched.ok) {
                sendJson(res, fetched.status, { ok: false, error: fetched.error })
                return
              }

              const ctx = await getNodeDbContext()
              const result = ingestUploadedImageAsset({
                buffer: fetched.buffer,
                ext: fetched.ext,
                mimeType: fetched.mimeType,
                originalName: fetched.originalName,
                sourceUrl: fetched.sourceUrl,
                targetFolderId:
                  typeof body.targetFolderId === 'string' && body.targetFolderId.trim()
                    ? body.targetFolderId.trim()
                    : null,
                dataDir,
                ctx,
              })

              sendJson(res, 200, {
                ok: true,
                id: result.asset.id,
                assetId: result.asset.id,
                matched: result.matchedExisting,
                hash: result.sha256,
                ext: fetched.ext,
                mimeType: fetched.mimeType,
                bytes: fetched.buffer.byteLength,
                url: result.url,
                originalName: result.asset.original_name,
                sourceUrl: fetched.sourceUrl,
              })
            })
            .catch((err: any) => {
              sendJson(res, 500, { ok: false, error: err?.message || '从 URL 导入图片失败' })
            })
          return
        }

        if (req.method === 'POST' && (reqPath === '/' || reqPath === '')) {
          readRequestBody(req)
            .then(async (buffer) => {
              if (buffer.byteLength === 0) {
                res.statusCode = 400
                res.end('Empty asset body')
                return
              }

              const { ext, mimeType } = resolveAssetExtension(
                req.headers['content-type'],
                req.headers['x-filename']
              )

              let decodedFilename: string | undefined
              const rawHeaderName = Array.isArray(req.headers['x-filename'])
                ? req.headers['x-filename'][0]
                : req.headers['x-filename']
              if (rawHeaderName) {
                try {
                  decodedFilename = decodeURIComponent(rawHeaderName)
                } catch {
                  decodedFilename = rawHeaderName
                }
              }

              const rawTargetFolder = req.headers['x-target-folder-id']
              const targetFolderId = Array.isArray(rawTargetFolder)
                ? rawTargetFolder[0]
                : rawTargetFolder

              const ctx = await getNodeDbContext()
              const result = ingestUploadedImageAsset({
                buffer,
                ext,
                mimeType,
                originalName: decodedFilename,
                targetFolderId: targetFolderId?.trim() || null,
                dataDir,
                ctx,
              })

              sendJson(res, 200, {
                ok: true,
                id: result.asset.id,
                assetId: result.asset.id,
                matched: result.matchedExisting,
                hash: result.sha256,
                ext,
                mimeType,
                bytes: buffer.byteLength,
                url: result.url,
              })
            })
            .catch((err: any) => {
              res.statusCode = 500
              res.end(err?.message || 'Failed to write local asset')
            })
          return
        }

        if (req.method === 'GET') {
          const filename = reqPath.replace(/^\/+/, '')
          if (!/^[a-f0-9]{64}\.[a-z0-9]{1,8}$/.test(filename)) {
            res.statusCode = 400
            res.end('Invalid asset filename')
            return
          }
          const filePath = path.join(assetsDir, filename)
          if (!fs.existsSync(filePath)) {
            res.statusCode = 404
            res.end('Asset not found')
            return
          }
          const ext = filename.slice(filename.lastIndexOf('.') + 1)
          const contentType = EXT_TO_MIME[ext] || 'application/octet-stream'
          const data = fs.readFileSync(filePath)
          res.statusCode = 200
          res.setHeader('Content-Type', contentType)
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
          res.end(data)
          return
        }

        next()
      })
    },
  }
}
