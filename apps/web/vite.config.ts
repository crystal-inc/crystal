import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import babel from '@rolldown/plugin-babel';
import tailwindcss from '@tailwindcss/vite';
// Keep this source import relative so Vite bundles the TypeScript config dependency.
import {
  e2eBuildFlagPlugin,
  viteExtensions,
} from '../../packages/tooling/platform-resolution/src/index';
import { currentDevStack } from '../../scripts/dev-stack.ts';

export default defineConfig({
  server: {
    host: 'localhost',
    port: currentDevStack().webPort,
    strictPort: true,
    // Match native development: macOS FSEvents can miss workspace edits.
    watch: { useFsEvents: false },
  },
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: {
      '@': resolve(__dirname, '../../packages/client/product/src'),
      '@repo/render-core': resolve(__dirname, '../../packages/render-core'),
    },
    extensions: viteExtensions({ host: 'web' }),
  },
  plugins: [
    e2eBuildFlagPlugin(),
    tailwindcss(),
    react(),
    babel({ presets: [reactCompilerPreset()] }),
  ],
  optimizeDeps: {
    include: ['kiwi-schema', 'pako', 'jszip'],
    // Keep the module beside its WASM, which it resolves using import.meta.url.
    exclude: ['harfbuzzjs'],
  },
  build: {
    rollupOptions: {
      output: {
        assetFileNames: (assetInfo) =>
          assetInfo.name?.endsWith('.wasm')
            ? 'assets/[name].[hash].wasm'
            : 'assets/[name].[hash][extname]',
      },
    },
  },
});
