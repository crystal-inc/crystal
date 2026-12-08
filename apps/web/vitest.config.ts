import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
// Keep this source import relative so Vite bundles the TypeScript config dependency.
import { viteExtensions } from '../../packages/tooling/platform-resolution/src/index';

export default defineConfig({
  resolve: {
    alias: { '@': resolve(__dirname, '../../packages/client/product/src') },
    extensions: viteExtensions({ host: 'web' }),
  },
  plugins: [react()],
  test: {
    testTimeout: 20_000,
    hookTimeout: 30_000,
    environment: 'jsdom',
    include: ['__tests__/**/*.test.{ts,tsx}'],
  },
});
