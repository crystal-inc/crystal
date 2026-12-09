import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

/** One self-contained IIFE the native browser embeds with `include_str!` (see README). */
export default defineConfig({
  build: {
    lib: {
      entry: fileURLToPath(new URL('src/bridge/bundle.ts', import.meta.url)),
      formats: ['iife'],
      name: 'CrystalWebCapture',
      fileName: () => 'webCapture.js',
    },
    outDir: fileURLToPath(
      new URL('../../apps/native/src-tauri/src/browser', import.meta.url),
    ),
    emptyOutDir: false,
    minify: true,
    target: 'safari15',
  },
});
