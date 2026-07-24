import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';

const include = ['__tests__/**/*.test.{ts,tsx}'];
const typesInclude = ['__tests__/**/*.types.test.ts'];
const aliasResolve = {
  alias: {
    '@': resolve(__dirname, 'src'),
    '@engine-test': resolve(__dirname, '../../engine/__tests__'),
  },
};

export default defineConfig({
  resolve: aliasResolve,
  plugins: [react()],
  test: {
    projects: [
      {
        resolve: aliasResolve,
        plugins: [react()],
        test: {
          name: 'unit',
          environment: 'node',
          testTimeout: 15_000,
          include,
          exclude: ['**/*.dom.test.tsx', '**/*.browser.test.ts', '**/*.types.test.ts'],
          setupFiles: ['fake-indexeddb/auto'],
          typecheck: {
            enabled: true,
            include: typesInclude,
          },
        },
      },
      {
        resolve: aliasResolve,
        plugins: [react()],
        test: {
          name: 'dom',
          environment: 'jsdom',
          include: ['**/*.dom.test.tsx'],
          exclude: ['**/*.browser.test.ts'],
          setupFiles: [
            'fake-indexeddb/auto',
            './__tests__/_setup/localStorage.ts',
            './__tests__/_setup/clientHost.ts',
          ],
        },
      },
      {
        resolve: aliasResolve,
        plugins: [react()],
        test: {
          name: 'accessibility-browser',
          include: ['**/*.browser.test.ts'],
          browser: {
            enabled: true,
            provider: 'playwright',
            headless: true,
            instances: [{ browser: 'chromium' }],
          },
        },
      },
    ],
  },
});
