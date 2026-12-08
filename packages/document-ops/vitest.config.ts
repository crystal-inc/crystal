import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    testTimeout: 20_000,
    hookTimeout: 30_000,
    include: ['__tests__/**/*.test.ts'],
    environment: 'node',
  },
});
