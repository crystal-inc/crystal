import { defineConfig } from 'vitest/config';
import { testTimeouts } from '@repo/vitest-config';

export default defineConfig({
  test: {
    ...testTimeouts,
    environment: 'node',
    include: ['__tests__/**/*.test.ts'],
    // These tests deliberately occupy and replace adjacent listening ports.
    fileParallelism: false,
  },
});
