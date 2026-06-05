import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    root: resolve(__dirname, '../web'),
    resolve: {
      alias: {
        '@': resolve(__dirname, '../web/src')
      }
    },
    build: {
      rollupOptions: {
        input: resolve(__dirname, '../web/index.html')
      }
    },
    plugins: [
      tailwindcss(),
      react({
        babel: {
          plugins: ['babel-plugin-react-compiler']
        }
      })
    ],
    // The SDF prewarm worker (packages/renderer/src/shapes/text/sdf/sdfWorker.ts)
    // is loaded via `new Worker(new URL(...), { type: 'module' })`. Its harfbuzzjs
    // dependency uses top-level `await`, which requires the worker bundle to be
    // emitted as an ES module — Vite's default `iife` worker format rejects TLA
    // at build time. Mirrors apps/web/vite.config.ts.
    worker: {
      format: 'es'
    }
  }
})
