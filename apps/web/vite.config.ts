import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import babel from '@rolldown/plugin-babel';
import tailwindcss from '@tailwindcss/vite';
import { aiProxy } from '@repo/ai/vite';
import { e2eBuildFlagPlugin, viteExtensions } from '@repo/platform-resolution';

export default defineConfig({
  server: { host: '127.0.0.1' },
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
