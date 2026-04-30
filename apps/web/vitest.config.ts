import { defineConfig } from 'vitest/config';
import { resolve } from 'path';
import react from '@vitejs/plugin-react';

const include = [
  '__tests__/**/*.test.{ts,tsx}',
  'src/**/__tests__/**/*.test.{ts,tsx}',
];

const aliasResolve = {
  alias: {
    '@': resolve(__dirname, 'src'),
    // Allow web tests to reuse engine __tests__ helpers (shared cases tables,
    // arbitraries) without a brittle relative climb across the monorepo.
    '@engine-test': resolve(__dirname, '../../packages/engine/__tests__'),
  },
};

/**
 * Two projects so the DOM environment is assigned by file-name pattern,
 * without needing a `// @vitest-environment happy-dom` directive at the top
 * of every DOM test file.
 *
 *   - `unit`    → node env, everything except `*.dom.test.tsx`
 *   - `dom`     → happy-dom env, only `*.dom.test.tsx`
 *
 * (Replaces the deprecated `environmentMatchGlobs` option.)
 */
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
          include,
          exclude: ['**/*.dom.test.tsx'],
        },
      },
      {
        resolve: aliasResolve,
        plugins: [react()],
        test: {
          name: 'dom',
          environment: 'jsdom',
          include: ['**/*.dom.test.tsx'],
        },
      },
    ],
  },
});
