import { defineConfig } from 'vitest/config';
import { testTimeouts, typecheckOnlyTests } from '@repo/vitest-config';

export default defineConfig({
  test: {
    ...testTimeouts,
    root: '.',
    include: ['__tests__/**/*.test.{ts,tsx}'],
    ...typecheckOnlyTests,
    environment: 'jsdom',
    setupFiles: ['@repo/vitest-config/livePointers'],
    globals: true,
  },
});
