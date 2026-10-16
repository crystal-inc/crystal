import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

// `@repo/product` is consumed as SOURCE and imports itself through the `@` alias, so every
// consumer has to supply it too (`apps/web`'s vite config does the same).
const PRODUCT_SRC = resolve(__dirname, '../../packages/client/product/src');

export default defineConfig({
  resolve: { alias: { '@': PRODUCT_SRC } },
  test: {
    // Each file boots real editors and large scenes. Competing workers can
    // exhaust memory and time out without changing the measured work.
    fileParallelism: false,
    environment: 'jsdom',
    include: ['__tests__/**/*.test.ts'],
    // Runs before `@repo/product` loads — closes environment gaps a per-boot stub reaches too late.
    setupFiles: ['./src/env/setupEnv.ts'],
    // Sized for the tests that boot a real editor and build a scene in-process, and
    // set package-wide rather than per-file because which tests those are keeps moving.
    testTimeout: 30_000,
  },
});
