import { defineConfig, loadEnv, type Plugin } from 'vite';
import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import babel from '@rolldown/plugin-babel';
import tailwindcss from '@tailwindcss/vite';
import { nativeDevOrigin, nativeDevServer } from './scripts/dev/devFrontend';
// Bundle this TypeScript helper with the config instead of externalizing it to Node.
import {
  e2eBuildFlagPlugin,
  viteExtensions,
  type PlatformTarget,
} from '../../packages/tooling/platform-resolution/src/index';
import {
  currentDevStack,
  DEV_CLIENT_CATALOG_ENV,
  nativeDevAuthScheme,
} from '../../scripts/dev-stack.ts';

const devStack = currentDevStack();
export const nativePlatformTarget: PlatformTarget = { host: 'tauri' };
export { nativeDevServer };
const nativeDevAuthority = `${nativeDevServer.host}:${nativeDevServer.port}`;
const workspaceRoot = resolve(__dirname, '../..');
// The harfbuzzjs build `@repo/web-capture` instances fonts with (its Node loaders read the same
// `harfbuzz-subset.wasm`). harfbuzzjs exports no subpath for the wasm, so the font normalizer
// host imports it through this directory alias.
export const harfbuzzjsDist = dirname(
  createRequire(
    resolve(workspaceRoot, 'packages/web-capture/package.json'),
  ).resolve('harfbuzzjs'),
);

/**
 * Browser preview talks to its own origin (the proxy below) and to server
 * documents through the server's catalog. A Teams (catalog v2) account can
 * open only files that catalog owns, so the device-local catalog would leave
 * every new or imported file unopenable — the hosted release pairs the same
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
    // invalidates shared modules without polling the filesystem.
    watch: {
      useFsEvents: false,
      ignored: ['**/src-tauri/target/**'],
    },
    // The signed dev app keeps its native document origin and loads modules
    // from Vite. Restrict cross-origin asset access to that app and this preview.
    origin: nativeDevOrigin,
    cors: { origin: [nativeDevOrigin, 'tauri://localhost'] },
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
    proxy: {
      '/auth': {
        target: devStack.apiOrigin,
        configure(proxy) {
          proxy.on('proxyReq', (proxyRequest, request) => {
            // Same-origin GET fetches omit Origin. Supply it only with the browser's
            // same-origin fetch metadata; keep missing/cross-site origins untrusted.
            if (
              request.headers.host === nativeDevAuthority &&
              !request.headers.origin &&
              request.headers['sec-fetch-site'] === 'same-origin'
            ) {
              proxyRequest.setHeader('Origin', `http://${nativeDevAuthority}`);
            }
          });
          proxy.on('proxyRes', (response, request) => {
            // Older macOS WebKit rejects Secure cookies on HTTP localhost. This
            // loopback-only dev proxy keeps HttpOnly/SameSite; the API stays Secure.
            const cookies = response.headers['set-cookie'];
            if (request.headers.host === nativeDevAuthority && cookies) {
              response.headers['set-cookie'] = cookies.map((cookie) =>
                cookie.replace(/;\s*Secure(?=;|$)/gi, ''),
              );
            }
          });
        },
      },
      '/rpc': { target: devStack.apiOrigin },
      '/mcp': { target: devStack.apiOrigin },
      '/realtime': { target: devStack.apiOrigin, ws: true },
    },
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
  // Module workers (the plugin runtime's). The capture font worker is inlined as a single Blob
  // bundle, so it must not split: it imports wawoff2 statically.
  worker: { format: 'es' },
  optimizeDeps: {
    include: ['kiwi-schema', 'pako', 'jszip'],
    // HarfBuzz resolves its WASM beside import.meta.url. Prebundling moves the
    // module into Vite's cache without moving that binary.
    exclude: ['harfbuzzjs'],
  },
  build: {
    rollupOptions: {
      output: {
        assetFileNames: (assetInfo) =>
          assetInfo.name?.endsWith('.wasm')
            ? 'assets/[name].[hash].wasm'
            : 'assets/[name].[hash][extname]',
      },
    },
  },
});
