import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    testTimeout: 20_000,
    hookTimeout: 30_000,
    root: '.',
    include: ['__tests__/**/*.test.ts'],
    // *.types.test.ts files are typecheck-only (no runtime test blocks).
    // See .oneagent/rules/testing-conventions.md for the file-name convention.
    exclude: ['**/node_modules/**', '**/dist/**', '__tests__/**/*.types.test.ts'],
    setupFiles: ['fake-indexeddb/auto'],
    passWithNoTests: true,
    typecheck: {
      enabled: true,
      include: ['__tests__/**/*.types.test.ts'],
    },
  },
});
