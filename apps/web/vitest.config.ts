import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { viteExtensions } from '@repo/platform-resolution';

export default defineConfig({
  resolve: {
    alias: { '@': resolve(__dirname, '../../packages/client/product/src') },
    extensions: viteExtensions({ host: 'web' }),
  },
  plugins: [react()],
  test: {
    environment: 'jsdom',
    include: ['__tests__/**/*.test.{ts,tsx}'],
  },
});
