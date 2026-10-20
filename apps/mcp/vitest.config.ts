import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['__tests__/**/*.test.ts'],
    // These tests deliberately occupy and replace adjacent listening ports.
    fileParallelism: false,
  },
});
