import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    root: '.',
    include: ['__tests__/**/*.test.ts'],
    // *.types.test.ts files are typecheck-only (no runtime test blocks).
    // See .oneagent/rules/testing-conventions.md for the file-name convention.
    exclude: ['**/node_modules/**', '**/dist/**', '__tests__/**/*.types.test.ts'],
    environment: 'node',
    // Capture tests drive a real Chromium through Playwright.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
