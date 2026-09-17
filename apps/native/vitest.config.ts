import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';
// Keep this source import relative so Vite bundles the TypeScript config dependency.
import { viteExtensions } from '../../packages/tooling/platform-resolution/src/index';
import { nativePlatformTarget } from './vite.config';

const resolution = {
  alias: {
    '@': resolve(__dirname, '../../packages/client/product/src'),
  },
  extensions: viteExtensions(nativePlatformTarget),
};

export default defineConfig({
  resolve: resolution,
  test: {
    projects: [
      {
        define: {
          __NATIVE_PLATFORM_PROBE__: JSON.stringify('tauri'),
        },
        resolve: resolution,
        test: {
          name: 'unit',
          environment: 'node',
          include: ['__tests__/**/*.test.ts'],
        },
      },
      {
        resolve: resolution,
        test: {
          name: 'dom',
          environment: 'jsdom',
          include: ['__tests__/**/*.dom.test.tsx'],
        },
      },
    ],
  },
});
