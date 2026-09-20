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
    // Every test here boots a real editor, so the budget is a package property, not a per-file one.
    // 30s = ~10x the measured 3.1s worst no-override test; the hosted-runner factor in that is
    // assumed, not measured. `timeout-minutes` on the CI job is the hang backstop.
    testTimeout: 30_000,
  },
});
