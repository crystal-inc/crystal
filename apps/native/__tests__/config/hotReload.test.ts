import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { createServer } from 'vite';
import { describe, expect, it, vi } from 'vitest';

describe('development hot reload of shared workspace modules', () => {
  it.each(['native', 'web'])(
    '%s invalidates edits outside its app root and publishes an update',
    async (host) => {
      const fixture = await realpath(
        await mkdtemp(resolve(tmpdir(), 'crystal-hmr-')),
      );
      const file = resolve(fixture, 'shared.js');
      const url = `/@fs${file}`;
      const root = resolve(__dirname, '../../..', host);
      const module = (value: string) =>
        `export const value = '${value}';\nif (import.meta.hot) import.meta.hot.accept();\n`;
      await writeFile(file, module('first-value'));
      const server = await createServer({
        root,
        configFile: resolve(root, 'vite.config.ts'),
        // A fixture server must never replace the running app's optimized modules.
        cacheDir: resolve(fixture, 'vite-cache'),
        server: {
          port: 0,
          // Vite treats zero as its default port; an isolated fixture can move
          // to a free port when a developer's app is already listening there.
          strictPort: false,
          open: false,
          fs: { allow: [fixture] },
        },
        logLevel: 'silent',
        // This fixture has no dependencies; avoid starting the app's prebundle.
        optimizeDeps: { noDiscovery: true, include: [] },
      });
      try {
        await server.listen();
        // chokidar turns `useFsEvents: false` into stat POLLING on macOS unless polling is
        // refused explicitly; polling every module kept the dev server busy enough to time
        // out the renderer's 11 MB WASM load.
        expect(
          (server.watcher as unknown as { options: { usePolling?: boolean } })
            .options.usePolling,
        ).toBe(false);
        const send = vi.spyOn(server.ws, 'send');
        expect((await server.transformRequest(url))?.code).toContain(
          'first-value',
        );
        await vi.waitFor(() =>
          expect(server.watcher.getWatched()[fixture]).toContain('shared.js'),
        );

        await writeFile(file, module('second-value'));

        await vi.waitFor(
          async () => {
            expect((await server.transformRequest(url))?.code).toContain(
              'second-value',
            );
          },
          { timeout: 2000 },
        );
        expect(send).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'update',
            updates: expect.arrayContaining([
              expect.objectContaining({ path: url }),
            ]),
          }),
        );
      } finally {
        await server.close();
        await rm(fixture, { recursive: true, force: true });
      }
    },
    15_000,
  );
});
