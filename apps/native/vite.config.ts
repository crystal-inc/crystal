import { defineConfig } from 'vite';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import babel from '@rolldown/plugin-babel';
import tailwindcss from '@tailwindcss/vite';
// Bundle this TypeScript helper with the config instead of externalizing it to Node.
import {
  e2eBuildFlagPlugin,
  viteExtensions,
  type PlatformTarget,
} from '../../packages/tooling/platform-resolution/src/index';

export const nativePlatformTarget: PlatformTarget = { host: 'tauri' };
export const nativeDevServer = {
  host: 'localhost',
  port: 5172,
  strictPort: true,
} as const;
const nativeDevAuthority = `${nativeDevServer.host}:${nativeDevServer.port}`;
const workspaceRoot = resolve(__dirname, '../..');

export default defineConfig({
  server: {
    ...nativeDevServer,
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
        target: 'http://localhost:3011',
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
      '/rpc': { target: 'http://localhost:3011' },
      '/realtime': { target: 'http://localhost:3011', ws: true },
    },
  },
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: {
      '@': resolve(__dirname, '../../packages/client/product/src'),
      '@repo/render-core': resolve(__dirname, '../../packages/render-core'),
    },
    extensions: viteExtensions(nativePlatformTarget),
  },
  plugins: [
    e2eBuildFlagPlugin(),
    tailwindcss(),
    react(),
    babel({ presets: [reactCompilerPreset()] }),
  ],
  optimizeDeps: { include: ['kiwi-schema', 'pako', 'jszip'] },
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
