import { defineConfig } from 'vitest/config';
import { testTimeouts } from '@repo/vitest-config';
import { resolve } from 'node:path';
// Bundle this TypeScript helper with the config instead of externalizing it to Node.
import { viteExtensions } from '../../packages/tooling/platform-resolution/src/index';
import { harfbuzzjsDist, nativePlatformTarget } from './nativeResolution';

// Both projects inherit this root config: the env directory, the resolution
// and the timeouts.
export default defineConfig({
  envDir: false,
  resolve: {
    alias: {
      '@': resolve(__dirname, '../../packages/client/product/src'),
      // The app's own alias for harfbuzz-subset's wasm (`fontNormalizerHost.ts`).
      '@harfbuzzjs-dist': harfbuzzjsDist,
    },
    extensions: viteExtensions(nativePlatformTarget),
  },
  test: {
    ...testTimeouts,
    projects: [
      {
        define: {
          __NATIVE_PLATFORM_PROBE__: JSON.stringify('tauri'),
        },
        test: {
          name: 'unit',
          environment: 'node',
          include: ['__tests__/**/*.test.ts'],
        },
      },
      {
        test: {
          name: 'dom',
          environment: 'jsdom',
          setupFiles: [
            '../../packages/client/product/__tests__/_setup/testingLibrary.ts',
            '../../packages/client/product/__tests__/_setup/webLocks.ts',
          ],
          include: ['__tests__/**/*.dom.test.tsx'],
        },
      },
    ],
  },
});
