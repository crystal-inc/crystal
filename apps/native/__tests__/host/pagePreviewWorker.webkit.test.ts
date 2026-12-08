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

/**
 * The app's REAL page preview worker — started exactly as `vite.config.ts`
 * builds or serves it (an inlined Blob worker in a build, a Blob module worker
 * importing the served module in dev) — driven in WebKit from a page on ANOTHER
 * origin than the one serving the modules, as `native:dev` runs. It renders a
 * two-page document on an `OffscreenCanvas` with render-core's wasm handed in
 * by the page, and each page comes back as a 720 × 450 JPEG with something on it.
 */

const APP = resolve(__dirname, '../..');
const ENTRY = resolve(
  APP,
  '../../packages/client/product/__tests__/editor/core/page-previews/_pagePreviewWorkerPage.ts',
);

interface BakeOutcome {
  timedOut: boolean;
  replies: string[];
  pageIds: string[];
  ready: { type: 'ready'; webgl2: boolean } | null;
  failed: { pageId: string; message: string }[];
  baked: {
    pageId: string;
    incomplete: boolean;
    width: number;
    height: number;
    distinctColors: number;
  }[];
}

function listen(server: Server, host: string): Promise<string> {
  return new Promise((done) =>
    server.listen(0, host, () => {
      const address = server.address();
      if (!address || typeof address === 'string')
        throw new Error('no address');
      done(`http://${host}:${address.port}`);
    }),
  );
}

function closeServer(server: Server | undefined): Promise<void> {
  return new Promise((done) => (server ? server.close(() => done()) : done()));
}

function pageServer(moduleUrl: () => string): Server {
  return createServer((_request, response) => {
    response
      .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      .end(
        `<!doctype html><script type="module" crossorigin src="${moduleUrl()}"></script>`,
      );
  });
}

async function bakeInWebKit(
  browser: Browser,
  pageOrigin: string,
): Promise<BakeOutcome> {
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) =>
    errors.push(`${message.type()}: ${message.text()}`),
  );
  try {
    // The dev server transforms the editor's module graph on first request.
    await page.goto(pageOrigin, { waitUntil: 'commit' });
    await page
      .waitForFunction(() => '__bakePagePreviews' in globalThis, undefined, {
        timeout: 150_000,
      })
      .catch((error: unknown) => {
        throw new Error(`the module never ran: ${errors.join('; ')}`, {
          cause: error,
        });
      });
    const outcome = await page.evaluate(() =>
      (
        globalThis as unknown as { __bakePagePreviews(): Promise<BakeOutcome> }
      ).__bakePagePreviews(),
    );
    if (outcome.timedOut)
      throw new Error(
        `the worker stopped answering after ${outcome.replies.join(', ')}`,
      );
    return outcome;
  } catch (error) {
    throw new Error(`${String(error)}\n${errors.join('\n')}`, { cause: error });
  } finally {
    await page.close();
  }
}

function expectTwoPictures(outcome: BakeOutcome): void {
  expect(outcome.ready).toEqual({ type: 'ready', webgl2: true });
  expect(outcome.failed).toEqual([]);
  expect(outcome.baked.map((baked) => baked.pageId).sort()).toEqual(
    [...outcome.pageIds].sort(),
  );
  for (const baked of outcome.baked) {
    expect(baked).toMatchObject({ width: 720, height: 450, incomplete: false });
    // The shape and the page background: not one uniform colour.
    expect(baked.distinctColors).toBeGreaterThan(1);
  }
}

let browser: Browser;

beforeAll(async () => {
  browser = await webkit.launch();
}, 60_000);

afterAll(async () => {
  await browser?.close();
});

describe('the built app (an inlined Blob worker)', () => {
  let outDir: string;
  let assets: Server;
  let page: Server;
  let pageOrigin: string;

  beforeAll(async () => {
    outDir = mkdtempSync(join(tmpdir(), 'native-page-preview-worker-'));
    assets = createServer(async (request, response) => {
      try {
        const path = new URL(request.url ?? '/', 'http://x').pathname;
        const body = await readFile(join(outDir, path));
        response
          .writeHead(200, {
            'access-control-allow-origin': '*',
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
    const assetOrigin = await listen(assets, 'localhost');
    page = pageServer(() => `${assetOrigin}/entry.js`);
    pageOrigin = await listen(page, '127.0.0.1');
    // Under vitest NODE_ENV is `test`, which would build the dev branch.
    const nodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    await build({
      configFile: resolve(APP, 'vite.config.ts'),
      root: APP,
      base: `${assetOrigin}/`,
      logLevel: 'silent',
      build: {
        outDir,
        emptyOutDir: true,
        rollupOptions: { input: ENTRY, output: { entryFileNames: 'entry.js' } },
      },
    }).finally(() => {
      process.env.NODE_ENV = nodeEnv;
    });
  }, 300_000);

  afterAll(async () => {
    await closeServer(page);
    await closeServer(assets);
    if (outDir) rmSync(outDir, { recursive: true, force: true });
  });

  it('renders every page to a 720 × 450 picture', async () => {
    expectTwoPictures(await bakeInWebKit(browser, pageOrigin));
  }, 120_000);
});

describe('the dev server (a Blob worker importing the served module)', () => {
  let vite: ViteDevServer;
  let page: Server;
  let pageOrigin: string;

  beforeAll(async () => {
    let devOrigin = '';
    page = pageServer(() => `${devOrigin}/@fs${ENTRY}`);
    pageOrigin = await listen(page, '127.0.0.1');
    const probe = createServer();
    devOrigin = await listen(probe, 'localhost');
    const port = Number(new URL(devOrigin).port);
    await closeServer(probe);
    vite = await createViteServer({
      configFile: resolve(APP, 'vite.config.ts'),
      root: APP,
      // Its own optimizer cache: the other worker tests start dev servers on
      // this app at the same time, and a shared cache makes them wait on each other.
      cacheDir: mkdtempSync(join(tmpdir(), 'page-preview-dev-cache-')),
      logLevel: 'silent',
      server: {
        host: 'localhost',
        port,
        strictPort: true,
        origin: devOrigin,
        cors: { origin: [pageOrigin] },
        hmr: false,
        watch: null,
      },
    });
    await vite.listen();
  }, 180_000);

  afterAll(async () => {
    const cache = vite?.config.cacheDir;
    await vite?.close();
    if (cache) rmSync(cache, { recursive: true, force: true });
    await closeServer(page);
  });

  it('renders every page to a 720 × 450 picture', async () => {
    expectTwoPictures(await bakeInWebKit(browser, pageOrigin));
  }, 180_000);
});
