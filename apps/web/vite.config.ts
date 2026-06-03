import { defineConfig, loadEnv } from 'vite'
import { resolve } from 'path'
import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import babel from '@rolldown/plugin-babel'
import tailwindcss from '@tailwindcss/vite'
import { aiProxy } from '@repo/ai/vite'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // Read VITE_ env (incl. .env files) so the dev-proxy can target Vertex with
  // the project/location when VITE_GOOGLE_VERTEX_PROJECT is set.
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const vertexProject = env.VITE_GOOGLE_VERTEX_PROJECT;
  return {
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
  },
  plugins: [
    tailwindcss(),
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    aiProxy(
      vertexProject
        ? { vertex: { project: vertexProject, location: env.VITE_GOOGLE_VERTEX_LOCATION || 'global' } }
        : {},
    ),
  ],
  optimizeDeps: {
    // `msdfgen-wasm` is imported only inside the SDF worker
    // (`packages/renderer/.../sdf/sdfWorker.ts`, loaded via
    // `new Worker(new URL('@repo/renderer/sdfWorker', import.meta.url))`) — the
    // main thread only references `msdfgen-wasm/wasm?url` (a URL string, not the
    // module). Vite's startup dep scanner doesn't traverse into that worker
    // graph, so it discovers `msdfgen-wasm` only at RUNTIME — the first time a
    // dynamic SDF bake constructs the worker (e.g. typing a Cyrillic / Greek /
    // latin-ext char that needs a not-yet-baked subset). Runtime discovery
    // forces a one-time full PAGE RELOAD in dev ("[vite] new dependencies
    // optimized → reload"). Listing it here pre-bundles it during the startup
    // scan instead, so the worker's first construction hits a warm cache and
    // the page doesn't reload. Dev-only — the production Rollup build has no
    // optimizer. (harfbuzzjs is NOT listed: it's also a worker dep but the
    // main-thread font loader imports it at boot, so the startup scan already
    // optimizes it; adding it here only warns — it isn't a direct apps/web dep.)
    include: ['kiwi-schema', 'pako', 'jszip', 'msdfgen-wasm'],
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
  };
})
