import {
  documentPreviewAssets,
  documentPreviewDependencies,
  documentPreviewPrebundle,
  documentPreviewRuntimes,
  documentPreviewSharedData,
  documentPreviewSingleEngine,
  documentPreviewSplitWorkers,
} from '../../packages/client/product/scripts/document-preview-assets.ts';
import { agentFunctionTimings } from './scripts/dev/agentFunctionTimings';
import { agentCanvasCapture } from './scripts/dev/agentCanvasCapture';
import { devApiProxy } from '../../scripts/dev-api-proxy.ts';
import { analyticsSymbolsPlugin } from '../../scripts/analytics-symbols.ts';
import { benchWorkspaceFilesPlugin } from '../../scripts/bench-workspace-files.ts';
import { watchWorkspaceSourcesPlugin } from '../../scripts/watch-workspace-sources.ts';
import { buildAssetFileNames } from '../../scripts/build-asset-names.ts';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import babel from '@rolldown/plugin-babel';
import tailwindcss from '@tailwindcss/vite';
import { nativeDevOrigin, nativeDevServer } from './scripts/dev/devFrontend';
// Bundle this TypeScript helper with the config instead of externalizing it to Node.
import { harfbuzzjsDist, nativePlatformTarget } from './nativeResolution';
import {
  e2eBuildFlagPlugin,
  viteExtensions,
} from '../../packages/tooling/platform-resolution/src/index';
import {
  currentDevStack,
  DEV_CLIENT_CATALOG_ENV,
  nativeDevAuthScheme,
} from '../../scripts/dev-stack.ts';

const devStack = currentDevStack();
const workspaceRoot = resolve(__dirname, '../..');

/**
 * Browser preview talks to its own origin (the proxy below) and to server
 * documents through the server's catalog. A Teams (catalog v2) account can
 * open only files that catalog owns, so the device-local catalog would leave
 * every new or imported file unopenable: the hosted release pairs the same
 * two settings.
 */
export const browserPreviewEnv = {
  VITE_API_URL: devStack.nativeOrigin,
  VITE_PUBLIC_APP_URL: devStack.webOrigin,
  ...DEV_CLIENT_CATALOG_ENV,
} as const;

// Defaults only for `vite` dev serving: process env and .env files still win,
// and builds (native.ts passes its own env) never see them.
function browserPreviewEnvPlugin(): Plugin {
  return {
    name: 'crystal-native-browser-preview-env',
    config(config, { command, mode }) {
      if (command !== 'serve' || mode !== 'development') return;
      const loaded = loadEnv(mode, config.envDir || __dirname, 'VITE_');
      for (const [key, value] of Object.entries(browserPreviewEnv)) {
        if (key === 'VITE_PUBLIC_APP_URL' && loaded.VITE_API_URL !== undefined)
          continue;
        if (loaded[key] === undefined) process.env[key] = value;
      }
    },
  };
}

export default defineConfig({
  define: {
    'import.meta.env.VITE_MCP_WEB_ORIGIN':
      JSON.stringify(
        process.env.VITE_MCP_WEB_ORIGIN ??
          (!process.env.VITE_API_URL ||
          process.env.VITE_API_URL.startsWith('http://localhost:')
            ? devStack.webOrigin
            : undefined),
      ) ?? 'undefined',
  },
  server: {
    ...nativeDevServer,
    // FSEvents misses edits in macOS worktrees; Node's event watcher also
    // invalidates shared modules without polling the filesystem. Polling is
    // refused explicitly: chokidar turns `useFsEvents: false` into stat polling
    // of every watched file on macOS, which keeps the dev server busy.
    watch: {
      useFsEvents: false,
      usePolling: false,
      // Packaging replaces the helper's bundled npm docs. They are not frontend inputs.
      ignored: ['**/src-tauri/target/**', '**/src-tauri/resources/local-ai/**'],
    },
    // The development apps keep their packaged document origin (macOS/Linux
    // `tauri://localhost`, Windows `http(s)://tauri.localhost`) and load modules
    // from Vite. Restrict cross-origin asset access to those apps and this preview.
    origin: nativeDevOrigin,
    cors: {
      origin: [
        nativeDevOrigin,
        'tauri://localhost',
        'http://tauri.localhost',
        'https://tauri.localhost',
      ],
    },
    fs: {
      // Worktrees link node_modules and render-core/dist to the main checkout.
      // Vite checks real paths, including the WASM URL emitted by Emscripten.
      allow: [
        workspaceRoot,
        realpathSync(resolve(workspaceRoot, 'node_modules/.pnpm')),
        realpathSync(resolve(workspaceRoot, 'packages/render-core/dist')),
      ],
    },
    // Keep auth on the app origin, including the callback's relative redirect.
    proxy: devApiProxy(devStack.apiOrigin, devStack.nativeOrigin),
  },
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: {
      '@': resolve(__dirname, '../../packages/client/product/src'),
      '@repo/render-core': resolve(__dirname, '../../packages/render-core'),
      '@harfbuzzjs-dist': harfbuzzjsDist,
    },
    extensions: viteExtensions(nativePlatformTarget),
  },
  plugins: [
    {
      name: 'early-native-close-listener',
      apply: 'build',
      transformIndexHtml(_html, { bundle }) {
        const close = Object.values(bundle ?? {}).find(
          (chunk) =>
            chunk.type === 'chunk' &&
            Object.keys(chunk.modules).some((id) =>
              id
                .replaceAll('\\', '/')
                .endsWith('/apps/native/src/earlyClose.ts'),
            ),
        );
        // Other builds (e.g. isolated worker and test entries) do not use this owner.
        if (!close) return;
        return [
          {
            tag: 'script',
            attrs: { type: 'module', async: true, src: '/' + close.fileName },
            injectTo: 'head',
          },
        ];
      },
    },
    watchWorkspaceSourcesPlugin(workspaceRoot),
    agentFunctionTimings(workspaceRoot),
    agentCanvasCapture(),
    analyticsSymbolsPlugin(),
    documentPreviewAssets(),
    documentPreviewSharedData(),
    documentPreviewSingleEngine(),
    documentPreviewRuntimes({ source: 'cdn' }),
    benchWorkspaceFilesPlugin(),
    browserPreviewEnvPlugin(),
    {
      name: 'crystal:native-dev-profile',
      config(_config, { command }) {
        if (command !== 'serve') return;
        return {
          define: {
            'import.meta.env.VITE_NATIVE_AUTH_SCHEME': JSON.stringify(
              nativeDevAuthScheme(devStack),
            ),
          },
        };
      },
    },
    e2eBuildFlagPlugin(),
    tailwindcss(),
    react(),
    babel({ presets: [reactCompilerPreset()] }),
  ],
  // Module workers. The capture font worker is inlined as a single Blob. It cannot
  // load a chunk relative to a `blob:` URL, so worker bundles do not split:
  // a dependency's dynamic import (a Node-only branch, an on-demand module) is inlined. The
  // spreadsheet worker starts from a file URL and splits (`documentPreviewSplitWorkers`).
  worker: {
    format: 'es',
    plugins: () => [
      documentPreviewSharedData(),
      documentPreviewRuntimes({ source: 'cdn' }),
      documentPreviewSplitWorkers(),
    ],
    rolldownOptions: {
      output: { codeSplitting: false, assetFileNames: buildAssetFileNames },
    },
  },
  optimizeDeps: {
    // Product owns these dependencies; apps only depend on the product package.
    include: [
      ...[
        'kiwi-schema',
        'pako',
        'jszip',
        'acorn',
        '@sveltejs/acorn-typescript',
        '@paper-design/shaders-react',
        'react-dom/server',
        ...documentPreviewPrebundle,
      ].map((dependency) => `@repo/product > ${dependency}`),
      // Found only once a capture's font worker runs; a late find reloads the page mid-import.
      '@repo/web-capture > wawoff2/decompress.js',
    ],
    // HarfBuzz resolves its WASM beside import.meta.url. Prebundling moves the
    // module into Vite's cache without moving that binary.
    exclude: ['harfbuzzjs', ...documentPreviewDependencies],
  },
  build: {
    rollupOptions: { output: { assetFileNames: buildAssetFileNames } },
  },
});
