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
    // Match engine / workspace / product: a green `test` run also means the
    // package typechecks. Without this a test file can assert against a type it
    // does not actually satisfy and still pass.
    typecheck: {
      enabled: true,
      include: ['__tests__/**/*.types.test.ts'],
    },
  },
});
