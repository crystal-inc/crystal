import { defineConfig } from 'vitest/config';
import { testTimeouts, typecheckOnlyTests } from '@repo/vitest-config';

export default defineConfig({
  test: {
    root: '.',
    include: ['__tests__/**/*.test.ts'],
    ...typecheckOnlyTests,
    environment: 'node',
    // Capture tests drive a real Chromium through Playwright.
    ...testTimeouts,
    testTimeout: 30_000,
  },
});
