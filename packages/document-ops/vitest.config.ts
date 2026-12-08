import { defineConfig } from 'vitest/config';
import { testTimeouts } from '@repo/vitest-config';

export default defineConfig({
  test: {
    ...testTimeouts,
    include: ['__tests__/**/*.test.ts'],
    environment: 'node',
  },
});
