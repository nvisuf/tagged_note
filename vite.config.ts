import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import fs from 'fs'
import crypto from 'crypto'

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

function resolveAssetExtension(contentTypeHeader: string | undefined, filenameHeader: string | string[] | undefined): {
  ext: string
  mimeType: string
} {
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

function localSqliteDbPlugin(): Plugin {
  const dbDir = path.resolve(__dirname, 'data')
  const dbPath = path.join(dbDir, 'tagged_note.db')
  const tmpPath = path.join(dbDir, 'tagged_note.db.tmp')
  const assetsDir = path.join(dbDir, 'assets')

  return {
    name: 'local-sqlite-db',
    configureServer(server) {
      server.middlewares.use('/api/db', (req, res, next) => {
        const rawUrl = req.url || '/'
        const [reqPath, rawQuery = ''] = rawUrl.split('?')

        if (req.method === 'POST' && reqPath === '/backup') {
          const chunks: Buffer[] = []
          req.on('data', (chunk: Buffer) => chunks.push(chunk))
          req.on('end', () => {
            try {
              const buffer = Buffer.concat(chunks)
              const params = new URLSearchParams(rawQuery)
              const rawVer = (params.get('fromVersion') || '0').replace(/[^0-9]/g, '') || '0'
              const backupsDir = path.join(dbDir, 'backups')
              if (!fs.existsSync(backupsDir)) {
                fs.mkdirSync(backupsDir, { recursive: true })
              }
              const filename = `tagged_note_backup_v${rawVer}_${Date.now()}.db`
              const backupPath = path.join(backupsDir, filename)
              const backupTmpPath = path.join(backupsDir, `${filename}.tmp`)
              fs.writeFileSync(backupTmpPath, buffer)
              fs.renameSync(backupTmpPath, backupPath)
              res.statusCode = 200
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify({ ok: true, filename, bytes: buffer.byteLength }))
            } catch (err: any) {
              res.statusCode = 500
              res.end(err?.message || 'Failed to write local db backup')
            }
          })
          return
        }

        if (req.method === 'GET' && (reqPath === '/' || reqPath === '')) {
          if (!fs.existsSync(dbPath)) {
            res.statusCode = 204
            res.end()
            return
          }
          const data = fs.readFileSync(dbPath)
          res.statusCode = 200
          res.setHeader('Content-Type', 'application/octet-stream')
          res.end(data)
          return
        }

        if (req.method === 'POST' && (reqPath === '/' || reqPath === '')) {
          const chunks: Buffer[] = []
          req.on('data', (chunk: Buffer) => chunks.push(chunk))
          req.on('end', () => {
            try {
              const buffer = Buffer.concat(chunks)
              if (!fs.existsSync(dbDir)) {
                fs.mkdirSync(dbDir, { recursive: true })
              }
              fs.writeFileSync(tmpPath, buffer)
              fs.renameSync(tmpPath, dbPath)
              res.statusCode = 200
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify({ ok: true, bytes: buffer.byteLength }))
            } catch (err: any) {
              res.statusCode = 500
              res.end(err?.message || 'Failed to write local db')
            }
          })
          return
        }

        next()
      })

      server.middlewares.use('/api/assets', (req, res, next) => {
        const reqPath = (req.url || '/').split('?')[0]

        if (req.method === 'POST' && (reqPath === '/' || reqPath === '')) {
          const chunks: Buffer[] = []
          req.on('data', (chunk: Buffer) => chunks.push(chunk))
          req.on('end', () => {
            try {
              const buffer = Buffer.concat(chunks)
              if (buffer.byteLength === 0) {
                res.statusCode = 400
                res.end('Empty asset body')
                return
              }

              const hash = crypto.createHash('sha256').update(buffer).digest('hex')
              const { ext, mimeType } = resolveAssetExtension(
                req.headers['content-type'],
                req.headers['x-filename']
              )
              const filename = `${hash}.${ext}`
              const filePath = path.join(assetsDir, filename)

              if (!fs.existsSync(assetsDir)) {
                fs.mkdirSync(assetsDir, { recursive: true })
              }
              if (!fs.existsSync(filePath)) {
                const assetTmpPath = path.join(assetsDir, `${filename}.${process.pid}.${Date.now()}.tmp`)
                fs.writeFileSync(assetTmpPath, buffer)
                fs.renameSync(assetTmpPath, filePath)
              }

              res.statusCode = 200
              res.setHeader('Content-Type', 'application/json')
              res.end(
                JSON.stringify({
                  ok: true,
                  id: filename,
                  hash,
                  ext,
                  mimeType,
                  bytes: buffer.byteLength,
                  url: `/api/assets/${filename}`,
                })
              )
            } catch (err: any) {
              res.statusCode = 500
              res.end(err?.message || 'Failed to write local asset')
            }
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

export default defineConfig({
  plugins: [react(), localSqliteDbPlugin()],
  server: {
    host: '127.0.0.1',
    port: 5173,
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
})
