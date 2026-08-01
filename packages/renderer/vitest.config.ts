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
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      '__tests__/**/*.types.test.ts',
    ],
    typecheck: {
      enabled: true,
      include: ['__tests__/**/*.types.test.ts'],
    },
    environment: 'jsdom',
  },
});
