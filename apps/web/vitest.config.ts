import { defineConfig } from 'vitest/config';
import { resolve } from 'path';
import react from '@vitejs/plugin-react';

const include = ['__tests__/**/*.test.{ts,tsx}'];

const typesInclude = ['__tests__/**/*.types.test.ts'];

const aliasResolve = {
  alias: {
    '@': resolve(__dirname, 'src'),
    // Allow web tests to reuse engine __tests__ helpers (shared cases tables,
    // arbitraries) without a brittle relative climb across the monorepo.
    '@engine-test': resolve(__dirname, '../../packages/engine/__tests__'),
  },
};

/**
 * Three projects so the environment is assigned by file-name pattern,
 * without needing a `// @vitest-environment` directive at the top of
 * every test file.
 *
 *   - `unit`                  → node env, everything except `*.dom.test.tsx`
 *   - `dom`                   → jsdom env, only `*.dom.test.tsx`
 *   - `accessibility-browser` → real Chromium (Playwright), only `*.browser.test.ts`
 *
 * jsdom (not happy-dom): happy-dom drops keystrokes from
 * `@testing-library/user-event` on React 19 controlled inputs.
 *
 * The `accessibility-browser` project exists because the canvas accessibility
 * "spatial mirror" needs a REAL layout engine + accessibility-name computation:
 * `getBoundingClientRect()` and role/name queries that jsdom's style-only model
 * can't answer. It runs under Vitest browser mode with the Playwright provider.
 * The `*.browser.test.ts` glob is excluded from `unit` and `dom` so a browser
 * test never double-runs under node/jsdom.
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
          exclude: ['**/*.dom.test.tsx', '**/*.browser.test.ts', '**/*.types.test.ts'],
          // `WorkspaceDoc.open()` attaches y-indexeddb persistence; the unit
          // (node) env has no IndexedDB, so shim it. Tests that open in-memory
          // docs via `WorkspaceTesting.open` ignore it.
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
          // Some DOM tests drive the real import flow, which opens a
          // `WorkspaceDoc` (y-indexeddb persistence). jsdom has no IndexedDB,
          // so shim it — same rationale as the unit project above. The
          // localStorage setup gives every DOM test a working
          // `window.localStorage` (jsdom + Node 22+ experimental Web Storage
          // don't provide one), so persisted editor state doesn't crash.
          setupFiles: ['fake-indexeddb/auto', './__tests__/_setup/localStorage.ts'],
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
