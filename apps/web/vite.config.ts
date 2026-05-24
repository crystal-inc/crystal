import { defineConfig } from 'vite'
import { resolve } from 'path'
import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import babel from '@rolldown/plugin-babel'
import tailwindcss from '@tailwindcss/vite'
import { aiProxy } from '@repo/ai/vite'

// https://vite.dev/config/
export default defineConfig({
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
  },
  plugins: [
    tailwindcss(),
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    aiProxy(),
  ],
  optimizeDeps: {
    include: ['kiwi-schema', 'pako', 'jszip'],
  },
  build: {
    rollupOptions: {
      output: {
        // WASM gets content-hashed filename so we can serve with
        // `Cache-Control: public, max-age=31536000, immutable` from CDN — see
        // Vite docs https://vitejs.dev/guide/build.html#asset-handling
        assetFileNames: (assetInfo) => {
          if (assetInfo.name?.endsWith('.wasm')) return 'assets/[name].[hash].wasm';
          return 'assets/[name].[hash][extname]';
        },
      },
    },
  },
  // The SDF prewarm worker (packages/renderer/src/shapes/text/sdf/sdfWorker.ts)
  // is loaded via `new Worker(new URL('@repo/renderer/sdfWorker', import.meta.url),
  // { type: 'module' })`. Its harfbuzzjs dependency uses top-level `await`, which
  // requires the worker bundle to be emitted as an ES module — Vite's default
  // `iife` worker format rejects TLA at build time.
  worker: {
    format: 'es',
  },
})
