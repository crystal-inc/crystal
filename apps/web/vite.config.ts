import { defineConfig } from 'vite'
import { resolve } from 'path'
import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import babel from '@rolldown/plugin-babel'
import tailwindcss from '@tailwindcss/vite'
import { aiProxy } from '@repo/ai/vite'

// https://vite.dev/config/
export default defineConfig({
  // Bind IPv4 explicitly: on this system a bare `localhost` bind lands on
  // IPv6-only ([::1]), which the Tauri CLI's IPv4 devUrl poll never reaches
  // (apps/native waits forever on "Waiting for your frontend dev server").
  server: {
    host: '127.0.0.1',
  },
  resolve: {
    dedupe: ['react', 'react-dom'],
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
    // Pre-bundle the `.fig` importer's decode deps during the startup scan so
    // the first import doesn't trigger a dev page-reload for on-demand optimize.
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
})
