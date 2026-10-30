import { mkdtempSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { webkit, type Browser } from 'playwright';
import {
  build,
  createServer as createViteServer,
  type ViteDevServer,
} from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const APP = resolve(__dirname, '../..');
const ENTRY = resolve(
  APP,
  '../../packages/client/product/__tests__/shared/media/_docxImportPage.ts',
);

function listen(server: Server): Promise<string> {
  return new Promise((done) =>
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string')
        throw new Error('no address');
      done(`http://127.0.0.1:${address.port}`);
    }),
  );
}

function close(server: Server): Promise<void> {
  return new Promise((done) => server.close(() => done()));
}

let browser: Browser;
beforeAll(async () => {
  browser = await webkit.launch();
});
afterAll(async () => {
  await browser?.close();
});

// Native dev has a tauri:// document and http:// Vite modules. Different ports
// exercise that worker-origin restriction in WebKit without requiring Tauri.
for (const mode of ['development', 'production'] as const) {
  describe(`DOCX import in ${mode}`, () => {
    let pageServer: Server;
    let assets: Server | undefined;
    let vite: ViteDevServer | undefined;
    let outDir: string | undefined;
    let pageOrigin: string;

    beforeAll(async () => {
      let moduleUrl = '';
      pageServer = createServer((_request, response) => {
        response
          .writeHead(200, { 'content-type': 'text/html' })
          .end(
            `<!doctype html><script type="module" crossorigin src="${moduleUrl}"></script>`,
          );
      });
      pageOrigin = await listen(pageServer);
      if (mode === 'development') {
        const probe = createServer();
        const origin = await listen(probe);
        const port = Number(new URL(origin).port);
        await close(probe);
        vite = await createViteServer({
          configFile: resolve(APP, 'vite.config.ts'),
          root: APP,
          // Avoid racing the running app's dependency optimizer cache.
          cacheDir: mkdtempSync(join(tmpdir(), 'docx-dev-cache-')),
          logLevel: 'silent',
          server: {
            host: '127.0.0.1',
            port,
            strictPort: true,
            origin,
            hmr: false,
            watch: null,
            cors: { origin: [pageOrigin] },
          },
        });
        await vite.listen();
        moduleUrl = `${vite.resolvedUrls!.local[0]}@fs${ENTRY}`;
      } else {
        outDir = mkdtempSync(join(tmpdir(), 'docx-build-'));
        assets = createServer(async (request, response) => {
          try {
            const path = new URL(request.url ?? '/', 'http://x').pathname;
            const body = await readFile(join(outDir!, path));
            response
              .writeHead(200, {
                'access-control-allow-origin': pageOrigin,
                'content-type':
                  extname(path) === '.wasm'
                    ? 'application/wasm'
                    : 'text/javascript',
              })
              .end(body);
          } catch {
            response.writeHead(404).end();
          }
        });
        const origin = await listen(assets);
        const nodeEnv = process.env.NODE_ENV;
        process.env.NODE_ENV = 'production';
        try {
          await build({
            configFile: resolve(APP, 'vite.config.ts'),
            root: APP,
            base: `${origin}/`,
            logLevel: 'silent',
            build: {
              outDir,
              emptyOutDir: true,
              rollupOptions: {
                input: ENTRY,
                output: { entryFileNames: 'entry.js' },
              },
            },
          });
        } finally {
          process.env.NODE_ENV = nodeEnv;
        }
        moduleUrl = `${origin}/entry.js`;
      }
    }, 180_000);

    afterAll(async () => {
      const cache = vite?.config.cacheDir;
      await vite?.close();
      if (cache) rmSync(cache, { recursive: true, force: true });
      if (assets) await close(assets);
      if (pageServer) await close(pageServer);
      if (outDir) rmSync(outDir, { recursive: true, force: true });
    });

    it('imports a local DOCX when the document and modules have different origins', async () => {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      try {
        await page.goto(pageOrigin);
        await page
          .waitForFunction(() => '__importDocx' in globalThis)
          .catch((error: unknown) => {
            throw new Error(`DOCX module failed: ${errors.join('; ')}`, {
              cause: error,
            });
          });
        const model = await page.evaluate(() =>
          (
            globalThis as unknown as { __importDocx(): Promise<string> }
          ).__importDocx(),
        );
        expect(model).toContain('Preview document');
      } finally {
        await page.close();
      }
    }, 60_000);
  });
}
