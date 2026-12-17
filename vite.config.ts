import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import { localSqliteDbPlugin } from './src/server/vite-db-plugin'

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
