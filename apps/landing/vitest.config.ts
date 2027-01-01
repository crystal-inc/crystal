import mdx from '@mdx-js/rollup';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { testTimeouts } from '@repo/vitest-config';
import { MDX_OPTIONS } from './src/lib/mdx/options.mjs';

export default defineConfig({
  // The docs' and the blog's bodies, compiled as the site compiles them.
  plugins: [{ enforce: 'pre', ...mdx(MDX_OPTIONS) }, react()],
  resolve: {
    dedupe: ['react', 'react-dom'],
    // Scenes import product modules as the editor does (scenes/kit/build.mjs).
    alias: [
      {
        find: /^@\//,
        replacement: fileURLToPath(
          new URL('../../packages/client/product/src/', import.meta.url),
        ),
      },
    ],
  },
  test: {
    ...testTimeouts,
    environment: 'jsdom',
    include: ['__tests__/**/*.test.{ts,tsx}'],
    setupFiles: ['__tests__/_setup.ts'],
  },
});
