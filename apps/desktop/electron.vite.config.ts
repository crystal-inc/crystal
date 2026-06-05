import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { aiProxy } from '@repo/ai/vite'

export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    root: resolve(__dirname, '../web'),
    // electron-vite defaults envDir to the electron project root (apps/desktop),
    // so it would miss apps/web/.env. Point it at the renderer root explicitly
    // so VITE_* keys (AI provider keys) load the same as in `pnpm web:dev`.
    envDir: resolve(__dirname, '../web'),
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
    // Vite 7's esbuild dep optimizer rewrites harfbuzzjs's internal
    // `new URL('harfbuzz.wasm', import.meta.url)` to point INSIDE
    // `.vite/deps/` without copying the .wasm there — the fetch then gets the
    // SPA index.html fallback and WebAssembly.instantiate aborts the font boot
    // (white screen). apps/web doesn't hit this because it runs rolldown-vite 8,
    // which serves the asset from the package's real location. Excluding the
    // package from pre-bundling restores that behavior here.
    optimizeDeps: {
      exclude: ['harfbuzzjs']
    },
    plugins: [
      tailwindcss(),
      react({
        babel: {
          plugins: ['babel-plugin-react-compiler']
        }
      }),
      aiProxy()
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
