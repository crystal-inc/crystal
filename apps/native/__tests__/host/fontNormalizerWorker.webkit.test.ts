import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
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
import {
  createFontNormalizer,
  type NormalizedFont,
  type NormalizeFontRequest,
} from '@repo/web-capture';
import { createNodeFontWasmLoaders } from '@repo/web-capture/fonts/node';

/**
 * The app's REAL font normalizer — the client, the worker and the wasm hand-off exactly as
 * `vite.config.ts` builds or serves them — driven in WebKit from a page on ANOTHER origin than
 * the one serving the modules. That is how `native:dev` runs (a `tauri://localhost` document,
 * modules from Vite over `http://localhost`), and where a module worker loaded by URL cannot
 * start. It must give the Node normalizer's bytes, byte for byte.
 */

const APP = resolve(__dirname, '../..');
const ENTRY = resolve(__dirname, '_fontWorkerPage.ts');
const FONTS = resolve(
  APP,
  '../../packages/web-capture/__tests__/fixtures/fonts',
);
const BUDGET = 5_000_000;

const CASES: { name: string; file: string; request: NormalizeFontRequest }[] = [
  {
    name: 'WOFF2 decode (wawoff2, bundled into the worker)',
    file: 'Inter-Regular.woff2',
    request: { family: 'Inter', variations: {}, maxBytes: BUDGET },
  },
  {
    name: 'decode then pin (harfbuzz, from the bytes the main thread fetched)',
    file: 'Inter-Regular.woff2',
    request: { family: 'Inter', variations: { opsz: 20 }, maxBytes: BUDGET },
  },
];

const nodeNormalize = createFontNormalizer(createNodeFontWasmLoaders());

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

/** The page's own origin: one HTML document loading `moduleUrl` from elsewhere. */
function pageServer(moduleUrl: () => string): Server {
  return createServer((_request, response) => {
    response
      .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      .end(
        `<!doctype html><script type="module" crossorigin src="${moduleUrl()}"></script>`,
      );
  });
}

type Wire =
  | { font: (Omit<NormalizedFont, 'bytes'> & { bytes: string }) | null }
  | { error: string };

async function normalizeInWebKit(
  browser: Browser,
  pageOrigin: string,
  file: string,
  request: NormalizeFontRequest,
): Promise<Wire> {
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await page.goto(pageOrigin);
    await page
      .waitForFunction(() => '__normalizeFont' in globalThis, undefined, {
        timeout: 30_000,
      })
      .catch((error: unknown) => {
        throw new Error(`the module never ran: ${errors.join('; ')}`, {
          cause: error,
        });
      });
    const bytes = readFileSync(join(FONTS, file)).toString('base64');
    return await page.evaluate(
      ([base64, req]) =>
        (
          globalThis as unknown as {
            __normalizeFont(b: string, r: NormalizeFontRequest): Promise<Wire>;
          }
        ).__normalizeFont(base64, req),
      [bytes, request] as const,
    );
  } finally {
    await page.close();
  }
}

async function expectNodeBytes(
  actual: Wire,
  file: string,
  request: NormalizeFontRequest,
) {
  const expected = await nodeNormalize(
    new Uint8Array(readFileSync(join(FONTS, file))),
    request,
  );
  expect(actual).not.toHaveProperty('error');
  const font = 'font' in actual ? actual.font : null;
  expect(expected).not.toBeNull();
  expect(font).not.toBeNull();
  expect(font!.format).toBe(expected!.format);
  expect(font!.family).toBe(expected!.family);
  expect(
    Buffer.from(font!.bytes, 'base64').equals(Buffer.from(expected!.bytes)),
  ).toBe(true);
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
  let assetOrigin: string;

  beforeAll(async () => {
    outDir = mkdtempSync(join(tmpdir(), 'native-font-worker-'));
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
    // Two origins, as in dev: the page on 127.0.0.1, every module and asset on localhost.
    assetOrigin = await listen(assets, 'localhost');
    page = pageServer(() => `${assetOrigin}/entry.js`);
    pageOrigin = await listen(page, '127.0.0.1');
    // `vite build` builds for production; under vitest NODE_ENV is `test`, which would leave
    // `import.meta.env.DEV` true and build the dev branch instead.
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
        rollupOptions: {
          input: ENTRY,
          output: { entryFileNames: 'entry.js' },
        },
      },
    }).finally(() => {
      process.env.NODE_ENV = nodeEnv;
    });
  }, 180_000);

  afterAll(async () => {
    await closeServer(page);
    await closeServer(assets);
    if (outDir) rmSync(outDir, { recursive: true, force: true });
  });

  it('inlines the worker into the entry, with no worker or wawoff2 chunk to load', async () => {
    const entry = await readFile(join(outDir, 'entry.js'), 'utf8');
    // The dev branch, which imports the worker module by URL, is not in the build.
    expect(entry).not.toContain('fontNormalizer.worker');
    const scripts = (
      readdirSync(outDir, { recursive: true }) as string[]
    ).filter((name) => name.endsWith('.js'));
    expect(scripts).toEqual(['entry.js']);
  });

  it.each(CASES)(
    '$name matches Node byte for byte',
    async ({ file, request }) => {
      await expectNodeBytes(
        await normalizeInWebKit(browser, pageOrigin, file, request),
        file,
        request,
      );
    },
  );
});

describe('the dev server (a Blob worker importing the served module)', () => {
  let vite: ViteDevServer;
  let page: Server;
  let pageOrigin: string;

  beforeAll(async () => {
    let devOrigin = '';
    page = pageServer(() => `${devOrigin}/__tests__/host/_fontWorkerPage.ts`);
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
      cacheDir: mkdtempSync(join(tmpdir(), 'font-normalizer-dev-cache-')),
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
    // Compile the page module and optimize its dependencies here, inside this
    // hook's budget, so the first case measures the worker rather than the build.
  }, 180_000);

  afterAll(async () => {
    const cache = vite?.config.cacheDir;
    await vite?.close();
    if (cache) rmSync(cache, { recursive: true, force: true });
    await closeServer(page);
  });

  it.each(CASES)(
    '$name matches Node byte for byte',
    async ({ file, request }) => {
      await expectNodeBytes(
        await normalizeInWebKit(browser, pageOrigin, file, request),
        file,
        request,
      );
    },
  );
});
