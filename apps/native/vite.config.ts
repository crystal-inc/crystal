import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import babel from '@rolldown/plugin-babel';
import tailwindcss from '@tailwindcss/vite';
import { aiProxy } from '@repo/ai/vite';
import {
  viteExtensions,
  type PlatformTarget,
} from '@repo/platform-resolution';

export const nativePlatformTarget: PlatformTarget = { host: 'tauri' };

export default defineConfig({
  resolve: {
    alias: {
      '@': resolve(__dirname, '../../packages/client/product/src'),
    },
    extensions: viteExtensions(nativePlatformTarget),
  },
  plugins: [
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
