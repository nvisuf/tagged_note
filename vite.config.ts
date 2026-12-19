import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import { localSqliteDbPlugin } from './src/server/vite-db-plugin'

const dataDir = path.resolve(__dirname, 'data').replace(/\\/g, '/')

export default defineConfig({
  plugins: [react(), localSqliteDbPlugin()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    watch: {
      ignored: [dataDir, `${dataDir}/**`],
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
})
