import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

// `@repo/product` is consumed as SOURCE and imports itself through the `@` alias, so every
// consumer has to supply it too (`apps/web`'s vite config does the same).
const PRODUCT_SRC = resolve(__dirname, '../../packages/client/product/src');

export default defineConfig({
  resolve: { alias: { '@': PRODUCT_SRC } },
  test: {
    environment: 'jsdom',
    include: ['__tests__/**/*.test.ts'],
    // Runs before `@repo/product` loads — closes environment gaps a per-boot stub reaches too late.
    setupFiles: ['./src/env/setupEnv.ts'],
    // Every test boots a real editor, so this is a package property, not per-file.
    testTimeout: 30_000,
  },
});
