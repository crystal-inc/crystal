import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import babel from '@rolldown/plugin-babel';
import tailwindcss from '@tailwindcss/vite';
import { aiProxy } from '@repo/ai/vite';
import { viteExtensions } from '@repo/platform-resolution';

export default defineConfig({
  server: { host: '127.0.0.1' },
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: {
      '@': resolve(__dirname, '../../packages/client/product/src'),
    },
    extensions: viteExtensions({ host: 'web' }),
  },
  plugins: [
    {
      name: 'glaze:e2e-build-flag',
      config: (_config, { mode }) => ({
        define: {
          'import.meta.env.VITE_E2E': JSON.stringify(
            mode === 'e2e' ? 'true' : 'false',
          ),
        },
      }),
    },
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
