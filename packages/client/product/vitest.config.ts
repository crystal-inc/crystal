import {
  documentPreviewAssets,
  documentPreviewDependencies,
  documentPreviewPrebundle,
} from './scripts/document-preview-assets.ts';
import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { previewNetworkCommands } from './__tests__/_setup/previewNetwork';
import { chatSelectionCommands } from './__tests__/_setup/chatSelection';

const include = ['__tests__/**/*.test.{ts,tsx}'];
const typesInclude = ['__tests__/**/*.types.test.ts'];
const includeProfilerBenchmarks =
  typeof (globalThis as { gc?: unknown }).gc === 'function';
// Every project sets its own `exclude`, which REPLACES vitest's default rather
// than extending it — so the node_modules skip has to be restated. Without it
// symlinked workspace dependencies get collected and
// their suites run here, under this package's setup files.
const excludeVendor = ['**/node_modules/**', '**/dist/**'];
const aliasResolve = {
  dedupe: ['react', 'react-dom'],
  alias: {
    '@': resolve(__dirname, 'src'),
    '@test': resolve(__dirname, '__tests__'),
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
          testTimeout: 20_000,
          hookTimeout: 30_000,
          include,
          exclude: [
            ...excludeVendor,
            // Deterministic profiler benchmarks have dedicated root scripts
            // that start Vitest with --expose-gc. The ordinary unit gate must
            // not collect them in workers that cannot satisfy that contract.
            '**/*.bench.test.ts',
            '**/*.dom.test.{ts,tsx}',
            '**/*.browser.test.ts',
            '**/*.types.test.ts',
          ],
          setupFiles: ['fake-indexeddb/auto'],
          typecheck: {
            enabled: true,
            include: typesInclude,
            tsconfig: './tsconfig.vitest.json',
          },
        },
      },
      ...(includeProfilerBenchmarks
        ? [
            {
              resolve: aliasResolve,
              plugins: [react()],
              test: {
                name: 'profiler-bench',
                environment: 'node',
                testTimeout: 20_000,
                hookTimeout: 30_000,
                include: ['__tests__/**/*.bench.test.ts'],
                exclude: excludeVendor,
              },
            },
          ]
        : []),
      {
        resolve: aliasResolve,
        plugins: [react()],
        test: {
          name: 'dom',
          environment: 'jsdom',
          // The same budget the unit project takes. These render React and
          // drive user-event, so they are the slower of the two, yet they were
          // the only ones left on vitest's 5s default — which a busy machine
          // running the whole project at once can cross without anything
          // actually being wrong.
          testTimeout: 20_000,
          hookTimeout: 30_000,
          // `.tsx` for component tests, `.ts` for a test that needs browser
          // globals without rendering anything — the suffix says which
          // ENVIRONMENT a file needs, and the extension says whether it has JSX.
          include: ['__tests__/**/*.dom.test.{ts,tsx}'],
          exclude: [...excludeVendor, '**/*.browser.test.ts'],
          setupFiles: [
            'fake-indexeddb/auto',
            './__tests__/_setup/testingLibrary.ts',
            './__tests__/_setup/localStorage.ts',
            './__tests__/_setup/webLocks.ts',
            './__tests__/_setup/clientHost.ts',
            './__tests__/_setup/resizeObserver.ts',
            './__tests__/_setup/elementBox.ts',
            './__tests__/_setup/pointerEvents.ts',
            './__tests__/_setup/scrubPixels.ts',
            // jsdom ships no canvas, so the in-thread caret/selection layout
            // has nothing to measure with. The deterministic stand-in lives in
            // test setup rather than in production source.
            './__tests__/_setup/canvasTextMeasurement.ts',
          ],
        },
      },
      {
        resolve: aliasResolve,
        plugins: [react(), documentPreviewAssets()],
        worker: { format: 'es' },
        test: {
          name: 'accessibility-browser',
          testTimeout: 20_000,
          hookTimeout: 30_000,
          include: ['__tests__/**/*.browser.test.ts'],
          exclude: excludeVendor,
          browser: {
            enabled: true,
            provider: 'playwright',
            commands: { ...previewNetworkCommands, ...chatSelectionCommands },
            headless: true,
            instances: [{ browser: 'chromium' }],
          },
        },
        // Exercise the same WASM asset loading as the apps' Vite dev servers.
        optimizeDeps: {
          exclude: ['harfbuzzjs', ...documentPreviewDependencies],
          // Pre-bundle the direct mount entry before test modules load,
          // avoiding late dependency discovery and mid-test page reloads.
          include: [
            '@testing-library/react',
            '@testing-library/user-event',
            'react-dom/client',
            'jszip',
            '@streamdown/cjk',
            ...documentPreviewPrebundle,
          ],
        },
      },
    ],
  },
});
