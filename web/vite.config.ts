import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'

// Two separate builds so the company app never contains the Super Admin console.
const target = process.env.TARGET === 'console' ? 'console' : 'app'
const apiPort = target === 'console' ? 8090 : 8080

export default defineConfig({
  root: path.resolve(__dirname, target),
  plugins: [react()],
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  css: { postcss: path.resolve(__dirname) },
  build: { outDir: path.resolve(__dirname, 'dist', target), emptyOutDir: true, chunkSizeWarningLimit: 1200 },
  server: { fs: { allow: [__dirname] }, port: target === 'console' ? 5174 : 5173, proxy: { '/api': `http://127.0.0.1:${apiPort}` } },
})
