import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { testTimeouts } from '@repo/vitest-config';

export default defineConfig({
  plugins: [react()],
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
