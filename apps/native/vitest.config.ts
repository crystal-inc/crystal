import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { viteExtensions } from '@repo/platform-resolution';
import { tauriOsForMode, tauriTargetForMode } from './vite.config';

export default defineConfig(({ mode }) => {
  const expectedPlatformProbe = (() => {
    switch (mode) {
      case 'tauri-macos':
        return 'tauri';
      case 'tauri-ios':
        return 'tauri';
      default:
        throw new Error(`Unknown native Vitest mode: ${mode}`);
    }
  })();
  const target = tauriTargetForMode(mode);
  const resolution = {
    alias: {
      '@': resolve(__dirname, '../../packages/client/product/src'),
      '@native-target': resolve(__dirname, `./src/target.${tauriOsForMode(mode)}.ts`),
    },
    extensions: viteExtensions(target),
  };
  return {
    resolve: resolution,
    plugins: [react()],
    test: {
      projects: [
        {
          define: {
            __NATIVE_PLATFORM_PROBE__: JSON.stringify(expectedPlatformProbe),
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
          plugins: [react()],
          test: {
            name: 'dom',
            environment: 'jsdom',
            include: ['__tests__/**/*.dom.test.tsx'],
          },
        },
      ],
    },
  };
});
