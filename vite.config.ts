import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import fs from 'fs'

function localSqliteDbPlugin(): Plugin {
  const dbDir = path.resolve(__dirname, 'data')
  const dbPath = path.join(dbDir, 'tagged_note.db')
  const tmpPath = path.join(dbDir, 'tagged_note.db.tmp')

  return {
    name: 'local-sqlite-db',
    configureServer(server) {
      server.middlewares.use('/api/db', (req, res, next) => {
        if (req.method === 'GET') {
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

        if (req.method === 'POST') {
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
