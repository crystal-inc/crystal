import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';
// Bundle this TypeScript helper with the config instead of externalizing it to Node.
import { viteExtensions } from '../../packages/tooling/platform-resolution/src/index';
import { harfbuzzjsDist, nativePlatformTarget } from './nativeResolution';

const resolution = {
  alias: {
    '@': resolve(__dirname, '../../packages/client/product/src'),
    // The app's own alias for harfbuzz-subset's wasm (`fontNormalizerHost.ts`).
    '@harfbuzzjs-dist': harfbuzzjsDist,
  },
  extensions: viteExtensions(nativePlatformTarget),
};

export default defineConfig({
  envDir: false,
  resolve: resolution,
  test: {
    projects: [
      {
        envDir: false,
        define: {
          __NATIVE_PLATFORM_PROBE__: JSON.stringify('tauri'),
        },
        resolve: resolution,
        test: {
          name: 'unit',
          testTimeout: 20_000,
          hookTimeout: 30_000,
          environment: 'node',
          include: ['__tests__/**/*.test.ts'],
        },
      },
      {
        envDir: false,
        resolve: resolution,
        test: {
          name: 'dom',
          testTimeout: 20_000,
          hookTimeout: 30_000,
          environment: 'jsdom',
          setupFiles: [
            '../../packages/client/product/__tests__/_setup/webLocks.ts',
          ],
          include: ['__tests__/**/*.dom.test.tsx'],
        },
      },
    ],
  },
});
