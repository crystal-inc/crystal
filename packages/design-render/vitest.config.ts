import { defineConfig } from 'vitest/config';
import { testTimeouts, typecheckOnlyTests } from '@repo/vitest-config';

export default defineConfig({
  test: {
    ...testTimeouts,
    root: '.',
    include: ['__tests__/**/*.test.ts'],
    ...typecheckOnlyTests,
    setupFiles: ['fake-indexeddb/auto'],
    passWithNoTests: true,
  },
});
