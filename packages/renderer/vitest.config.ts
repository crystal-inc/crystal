import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  resolve: {
    alias: {
      'polyclip-ts': path.resolve(__dirname, '../engine/node_modules/polyclip-ts'),
    },
  },
  test: {
    testTimeout: 20_000,
    hookTimeout: 30_000,
    root: '.',
    include: ['__tests__/**/*.test.ts'],
    // *.types.test.ts files are typecheck-only (no runtime test blocks).
    // See .oneagent/rules/testing-conventions.md for the file-name convention.
    exclude: ['**/node_modules/**', '**/dist/**', '__tests__/**/*.types.test.ts'],
    environment: 'jsdom',
    // jsdom ships no canvas, so the in-thread text pipeline would have nothing
    // to measure with. The deterministic stand-in lives in test setup rather
    // than in production source.
    setupFiles: ['./__tests__/_setup/canvasTextMeasurement.ts'],
    // Match engine / workspace / product: a green `test` run also means the
    // package typechecks. Without this a test file can assert against a type it
    // does not actually satisfy and still pass.
    typecheck: {
      enabled: true,
      include: ['__tests__/**/*.types.test.ts'],
    },
  },
});
