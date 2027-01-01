import {
  documentPreviewAssets,
  documentPreviewDependencies,
  documentPreviewPrebundle,
  documentPreviewRuntimes,
  documentPreviewSharedData,
} from './scripts/document-preview-assets.ts';
import { defineConfig } from 'vitest/config';
import { playwright } from '@vitest/browser-playwright';
import { excludeVendor, testTimeouts } from '@repo/vitest-config';
import { resolve } from 'node:path';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import babel from '@rolldown/plugin-babel';
import { previewNetworkCommands } from './__tests__/_setup/previewNetwork';
import { chatSelectionCommands } from './__tests__/_setup/chatSelection';

const include = ['__tests__/**/*.test.{ts,tsx}'];
const typesInclude = ['__tests__/**/*.types.test.ts'];
const includeProfilerBenchmarks =
  typeof (globalThis as { gc?: unknown }).gc === 'function';

// Browser globals and stand-ins every test in jsdom starts with.
const domSetupFiles = [
  'fake-indexeddb/auto',
  './__tests__/_setup/testingLibrary.ts',
  './__tests__/_setup/localStorage.ts',
  './__tests__/_setup/webLocks.ts',
  './__tests__/_setup/clientHost.ts',
  './__tests__/_setup/resizeObserver.ts',
  './__tests__/_setup/elementBox.ts',
  './__tests__/_setup/rangeGeometry.ts',
  './__tests__/_setup/selectionModify.ts',
  './__tests__/_setup/pointerEvents.ts',
  '@repo/vitest-config/livePointers',
  './__tests__/_setup/scrubPixels.ts',
  // jsdom ships no canvas, so the in-thread caret/selection layout
  // has nothing to measure with. The deterministic stand-in lives in
  // test setup rather than in production source.
  './__tests__/_setup/canvasTextMeasurement.ts',
];

// Both apps compile Product with the React Compiler, which keeps what a render
// read from a live object for as long as that object is the same one. Plain
// React reads it again, so a value nobody subscribes to is only found stale
// here. These files run in the `dom` project too.
const compiledInclude = [
  '__tests__/editor/core/hooks/useCanvasEffectiveGraph.dom.test.tsx',
  '__tests__/editor/ui/layers/stagedLayers.dom.test.tsx',
  '__tests__/editor/ui/properties/PropertiesPanel.componentRefresh.dom.test.tsx',
  '__tests__/editor/ui/properties/componentSection.dom.test.tsx',
  '__tests__/editor/ui/properties/sections/CanvasColorControl.dom.test.tsx',
  '__tests__/features/agent/queries/agentMetadataQueries.dom.test.tsx',
  '__tests__/features/comments/CommentLayer.anchors.dom.test.tsx',
];

// Every project below inherits this root config: the aliases, the React
// plugin and the timeouts. A project's own arrays (plugins, setupFiles,
// exclude) are appended to the inherited ones, so it lists only its additions.
export default defineConfig({
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: {
      '@': resolve(__dirname, 'src'),
      '@test': resolve(__dirname, '__tests__'),
      '@engine-test': resolve(__dirname, '../../engine/__tests__'),
    },
  },
  // Tests parse with the installed parsers, never the CDN copies the apps fetch.
  plugins: [react(), documentPreviewRuntimes({ source: 'local' })],
  test: {
    // The same budget for every project. DOM tests render React and drive
    // user-event, so they are the slower ones, and a busy machine running the
    // whole package at once can cross vitest's 5s default without anything
    // actually being wrong.
    ...testTimeouts,
    projects: [
      {
        test: {
          name: 'unit',
          environment: 'node',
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
              test: {
                name: 'profiler-bench',
                environment: 'node',
                include: ['__tests__/**/*.bench.test.ts'],
                exclude: excludeVendor,
              },
            },
          ]
        : []),
      {
        test: {
          name: 'dom',
          environment: 'jsdom',
          // `.tsx` for component tests, `.ts` for a test that needs browser
          // globals without rendering anything: the suffix says which
          // ENVIRONMENT a file needs, and the extension says whether it has JSX.
          include: ['__tests__/**/*.dom.test.{ts,tsx}'],
          exclude: [...excludeVendor, '**/*.browser.test.ts'],
          setupFiles: domSetupFiles,
        },
      },
      {
        plugins: [
          // The sources only, as in the apps: never the tests themselves.
          babel({
            exclude: [/[/\\]node_modules[/\\]/, /[/\\]__tests__[/\\]/],
            presets: [reactCompilerPreset()],
          }),
        ],
        test: {
          name: 'compiled',
          environment: 'jsdom',
          include: compiledInclude,
          setupFiles: domSetupFiles,
        },
      },
      {
        plugins: [documentPreviewAssets(), documentPreviewSharedData()],
        worker: { format: 'es' },
        test: {
          name: 'accessibility-browser',
          include: ['__tests__/**/*.browser.test.ts'],
          exclude: excludeVendor,
          browser: {
            enabled: true,
            provider: playwright(),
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
            // The background task worker's own imports.
            'kiwi-schema',
            'pako',
            'fzstd',
            // An HTML import's own, loaded once one starts.
            'acorn',
            '@sveltejs/acorn-typescript',
            '@paper-design/shaders',
            '@paper-design/shaders-react',
            'react-dom/server',
            '@repo/web-capture > wawoff2/decompress.js',
            ...documentPreviewPrebundle,
          ],
        },
      },
    ],
  },
});
