import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    testTimeout: 20_000,
    hookTimeout: 30_000,
    environment: 'node',
    include: ['__tests__/**/*.test.ts'],
    // These tests deliberately occupy and replace adjacent listening ports.
    fileParallelism: false,
  },
});
