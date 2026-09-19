import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

// `@repo/product` is consumed as SOURCE, and its source imports itself through
// the `@` alias. Every consumer of that package therefore has to supply the
// alias — `apps/web`'s vite config does the same thing for the same reason.
const PRODUCT_SRC = resolve(__dirname, '../../packages/client/product/src');

export default defineConfig({
  resolve: { alias: { '@': PRODUCT_SRC } },
  test: {
    environment: 'jsdom',
    include: ['__tests__/**/*.test.ts'],
    // Runs before the test module graph — and so before `@repo/product` — is
    // imported. `setupEnv` closes environment gaps that a per-boot stub would
    // reach too late to fix; see the file for why `localStorage` is one.
    setupFiles: ['./src/env/setupEnv.ts'],
  },
});
