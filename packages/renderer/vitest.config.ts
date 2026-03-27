import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  resolve: {
    alias: {
      'polyclip-ts': path.resolve(__dirname, '../engine/node_modules/polyclip-ts'),
    },
  },
  test: {
    root: '.',
    include: ['__tests__/**/*.test.ts'],
    environment: 'jsdom',
  },
});
