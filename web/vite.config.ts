import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'
import type { Plugin } from 'vite'

/** Lists every file of the build in asset-manifest.json, so the service worker can save the whole
 *  app for offline use on the first visit (pages not opened yet included). */
const assetManifest = (): Plugin => ({
  name: 'coreops-asset-manifest',
  apply: 'build',
  generateBundle(_, bundle) {
    const files = Object.keys(bundle).filter((f) => !f.endsWith('.map') && f !== 'index.html').map((f) => `/${f}`)
    this.emitFile({ type: 'asset', fileName: 'asset-manifest.json', source: JSON.stringify(files) })
  },
})

// Two separate builds so the company app never contains the Super Admin console.
const target = process.env.TARGET === 'console' ? 'console' : 'app'
const apiPort = target === 'console' ? 8090 : 8080

export default defineConfig({
  root: path.resolve(__dirname, target),
  plugins: [react(), assetManifest()],
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  css: { postcss: path.resolve(__dirname) },
  build: { outDir: path.resolve(__dirname, 'dist', target), emptyOutDir: true, chunkSizeWarningLimit: 1200 },
  server: { fs: { allow: [__dirname] }, port: target === 'console' ? 5174 : 5173, proxy: { '/api': `http://127.0.0.1:${apiPort}` } },
})
