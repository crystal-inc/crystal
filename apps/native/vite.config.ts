import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import babel from '@rolldown/plugin-babel';
import tailwindcss from '@tailwindcss/vite';
import { aiProxy } from '@repo/ai/vite';
import {
  e2eBuildFlagPlugin,
  viteExtensions,
  type PlatformTarget,
} from '@repo/platform-resolution';

export const nativePlatformTarget: PlatformTarget = { host: 'tauri' };
export const nativeDevServer = {
  host: '127.0.0.1',
  port: 5172,
  strictPort: true,
} as const;

export default defineConfig({
  server: nativeDevServer,
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: {
      '@': resolve(__dirname, '../../packages/client/product/src'),
      '@repo/render-core': resolve(__dirname, '../../packages/render-core'),
    },
    extensions: viteExtensions(nativePlatformTarget),
  },
  plugins: [
    e2eBuildFlagPlugin(),
    tailwindcss(),
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    aiProxy(),
  ],
  optimizeDeps: { include: ['kiwi-schema', 'pako', 'jszip'] },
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
