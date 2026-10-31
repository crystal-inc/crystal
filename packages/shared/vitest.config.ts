import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['__tests__/**/*.test.{ts,tsx}'],
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      '__tests__/**/*.types.test.ts',
    ],
    typecheck: {
      enabled: true,
      include: ['__tests__/**/*.types.test.ts'],
    },
  },
});
