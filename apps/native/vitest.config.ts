import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { viteExtensions } from '@repo/platform-resolution';
import { nativeTargetForMode } from './vite.config';

export default defineConfig(({ mode }) => {
  const target = nativeTargetForMode(mode);
  const resolution = {
    alias: { '@': resolve(__dirname, '../../packages/client/product/src') },
    extensions: viteExtensions(target),
  };
  const expectedPlatformProbe = target.os === 'ios' ? 'tauri-ios' : 'tauri';
  return {
    resolve: resolution,
    plugins: [react()],
    test: {
      projects: [
        {
          resolve: resolution,
          test: {
            name: 'unit',
            environment: 'node',
            env: { NATIVE_PLATFORM_PROBE: expectedPlatformProbe },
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
