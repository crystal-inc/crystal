import { defineConfig } from 'vitest/config';
import { testTimeouts, typecheckOnlyTests } from '@repo/vitest-config';
import path from 'path';

export default defineConfig({
  resolve: {
    alias: {
      'polyclip-ts': path.resolve(
        __dirname,
        '../engine/node_modules/polyclip-ts',
      ),
    },
  },
  test: {
    ...testTimeouts,
    root: '.',
    include: ['__tests__/**/*.test.ts'],
    ...typecheckOnlyTests,
    environment: 'jsdom',
    // jsdom ships no canvas, so the in-thread text pipeline would have nothing
    // to measure with. The deterministic stand-in lives in test setup rather
    // than in production source.
    setupFiles: ['./__tests__/_setup/canvasTextMeasurement.ts'],
  },
});
