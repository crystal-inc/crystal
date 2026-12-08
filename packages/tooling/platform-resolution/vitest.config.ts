import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    testTimeout: 20_000,
    hookTimeout: 30_000,
    root: '.',
    include: ['__tests__/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**', '__tests__/**/*.types.test.ts'],
    typecheck: {
      enabled: true,
      include: ['__tests__/**/*.types.test.ts'],
    },
  },
});
