// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { chromium, type Browser } from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * The browser's REAL page preview worker — the module worker the web build
 * emits beside the app (`startPagePreviewWorker.ts`, `worker.format: 'es'`) —
 * driven in headless Chromium from a page on the app's own origin. It renders
 * a two-page document on an `OffscreenCanvas`, and each page comes back as a
 * 720 × 450 JPEG with something on it.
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

const CONTENT_TYPES: Record<string, string> = {
  '.js': 'text/javascript',
  '.wasm': 'application/wasm',
  '.ttf': 'font/ttf',
};

let outDir: string;
let server: Server;
let origin: string;
let browser: Browser;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), 'web-page-preview-worker-'));
  // Under vitest NODE_ENV is `test`, which would build the dev branch.
  const nodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  await build({
    configFile: resolve(APP, 'vite.config.ts'),
    root: APP,
    base: '/',
    logLevel: 'silent',
    build: {
      outDir,
      emptyOutDir: true,
      rollupOptions: { input: ENTRY, output: { entryFileNames: 'entry.js' } },
    },
  }).finally(() => {
    process.env.NODE_ENV = nodeEnv;
  });
  // One origin, as the app is served: the page, its modules and the worker.
  server = createServer(async (request, response) => {
    const path = new URL(request.url ?? '/', 'http://x').pathname;
    if (path === '/') {
      response
        .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        .end('<!doctype html><script type="module" src="/entry.js"></script>');
      return;
    }
    try {
      const body = await readFile(join(outDir, path));
      response
        .writeHead(200, {
          'content-type':
            CONTENT_TYPES[extname(path)] ?? 'application/octet-stream',
        })
        .end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  origin = await new Promise<string>((done) =>
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string')
        throw new Error('no address');
      done(`http://127.0.0.1:${address.port}`);
    }),
  );
  browser = await chromium.launch();
}, 300_000);

afterAll(async () => {
  await browser?.close();
  await new Promise<void>((done) =>
    server ? server.close(() => done()) : done(),
  );
  if (outDir) rmSync(outDir, { recursive: true, force: true });
});

describe('the web build (a module worker beside the app)', () => {
  it('renders every page to a 720 × 450 picture', async () => {
    const page = await browser.newPage();
    const messages: string[] = [];
    page.on('pageerror', (error) => messages.push(error.message));
    page.on('console', (message) =>
      messages.push(`${message.type()}: ${message.text()}`),
    );
    try {
      await page.goto(origin);
      await page.waitForFunction(
        () => '__bakePagePreviews' in globalThis,
        undefined,
        {
          timeout: 60_000,
        },
      );
      const outcome = await page.evaluate(() =>
        (
          globalThis as unknown as {
            __bakePagePreviews(): Promise<BakeOutcome>;
          }
        ).__bakePagePreviews(),
      );
      if (outcome.timedOut)
        throw new Error(
          `the worker stopped answering after ${outcome.replies.join(', ')}\n${messages.join('\n')}`,
        );
      expect(outcome.ready).toEqual({ type: 'ready', webgl2: true });
      expect(outcome.failed).toEqual([]);
      expect(outcome.baked.map((baked) => baked.pageId).sort()).toEqual(
        [...outcome.pageIds].sort(),
      );
      for (const baked of outcome.baked) {
        expect(baked).toMatchObject({
          width: 720,
          height: 450,
          incomplete: false,
        });
        expect(baked.distinctColors).toBeGreaterThan(1);
      }
    } finally {
      await page.close();
    }
  }, 120_000);
});
