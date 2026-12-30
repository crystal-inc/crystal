import {
  documentPreviewAssets,
  documentPreviewDependencies,
  documentPreviewPrebundle,
  documentPreviewRuntimes,
  documentPreviewSharedData,
  documentPreviewSingleEngine,
} from '../../packages/client/product/scripts/document-preview-assets.ts';
import { devApiProxy } from '../../scripts/dev-api-proxy.ts';
import { analyticsSymbolsPlugin } from '../../scripts/analytics-symbols.ts';
import { benchWorkspaceFilesPlugin } from '../../scripts/bench-workspace-files.ts';
import { watchWorkspaceSourcesPlugin } from '../../scripts/watch-workspace-sources.ts';
import { buildAssetFileNames } from '../../scripts/build-asset-names.ts';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { resolve } from 'node:path';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import babel from '@rolldown/plugin-babel';
import tailwindcss from '@tailwindcss/vite';
// Keep this source import relative so Vite bundles the TypeScript config dependency.
import {
  e2eBuildFlagPlugin,
  viteExtensions,
} from '../../packages/tooling/platform-resolution/src/index';
import {
  currentDevStack,
  DEV_CLIENT_CATALOG_ENV,
} from '../../scripts/dev-stack.ts';

// Defaults only for `vite` dev serving: process env and .env files still win,
// and builds (E2E, release) keep the env they are given.
function devClientCatalogEnvPlugin(): Plugin {
  return {
    name: 'crystal-web-dev-client-catalog-env',
    config(config, { command, mode }) {
      if (command !== 'serve' || mode !== 'development') return;
      const loaded = loadEnv(mode, config.envDir || __dirname, 'VITE_');
      for (const [key, value] of Object.entries({
        VITE_API_URL: currentDevStack().webOrigin,
        ...DEV_CLIENT_CATALOG_ENV,
      })) {
        if (loaded[key] === undefined) process.env[key] = value;
      }
    },
  };
}

export default defineConfig({
  server: {
    proxy: devApiProxy(
      currentDevStack().apiOrigin,
      currentDevStack().webOrigin,
    ),
    host: 'localhost',
    port: currentDevStack().webPort,
    strictPort: true,
    // Match native development: macOS FSEvents can miss workspace edits.
    // Polling refused explicitly: chokidar turns `useFsEvents: false` into stat polling on macOS.
    watch: { useFsEvents: false, usePolling: false },
  },
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: {
      '@': resolve(__dirname, '../../packages/client/product/src'),
      '@repo/render-core': resolve(__dirname, '../../packages/render-core'),
    },
    extensions: viteExtensions({ host: 'web' }),
  },
  plugins: [
    watchWorkspaceSourcesPlugin(resolve(__dirname, '../..')),
    analyticsSymbolsPlugin(),
    documentPreviewAssets(),
    documentPreviewSharedData(),
    documentPreviewSingleEngine(),
    documentPreviewRuntimes({ source: 'cdn' }),
    benchWorkspaceFilesPlugin(),
    devClientCatalogEnvPlugin(),
    e2eBuildFlagPlugin(),
    tailwindcss(),
    react(),
    babel({ presets: [reactCompilerPreset()] }),
  ],
  optimizeDeps: {
    // Product owns these dependencies; apps only depend on the product package.
    include: [
      'kiwi-schema',
      'pako',
      'jszip',
      // Found only once an import starts; a late find reloads the page mid-import.
      'acorn',
      '@sveltejs/acorn-typescript',
      '@paper-design/shaders-react',
      'react-dom/server',
      '@repo/web-capture > wawoff2/decompress.js',
      ...documentPreviewPrebundle,
    ].map((dependency) => `@repo/product > ${dependency}`),
    // Keep the module beside its WASM, which it resolves using import.meta.url.
    exclude: ['harfbuzzjs', ...documentPreviewDependencies],
  },
  worker: {
    format: 'es',
    plugins: () => [
      documentPreviewSharedData(),
      documentPreviewRuntimes({ source: 'cdn' }),
    ],
    rolldownOptions: { output: { assetFileNames: buildAssetFileNames } },
  },
  build: {
    // CRYSTAL_BUILD_READABLE=1 keeps names for a CPU profile of a built app.
    ...(process.env.CRYSTAL_BUILD_READABLE === '1' ? { minify: false } : {}),
    rollupOptions: {
      output: { assetFileNames: buildAssetFileNames },
    },
  },
});
