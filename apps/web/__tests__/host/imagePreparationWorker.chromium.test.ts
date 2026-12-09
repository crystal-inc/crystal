// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { chromium, type Browser } from '@playwright/test';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PreparedSummary } from './_imagePreparationWorkerPage';

/**
 * The canvas's REAL image preparation worker — the module worker the web build
 * emits beside the app, running render-core's wasm — driven in headless
 * Chromium from a page on the app's own origin. It brings a 1600 × 1200 photo
 * down to the size asked, prepares it again from the source it kept, and
 * decodes a WebP photo as it does a PNG one.
 */

const APP = resolve(__dirname, '../..');
const ENTRY = resolve(__dirname, '_imagePreparationWorkerPage.ts');


const CONTENT_TYPES: Record<string, string> = {
  '.js': 'text/javascript',
  '.wasm': 'application/wasm',
};

let outDir: string;
let server: Server;
let origin: string;
let browser: Browser;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), 'web-image-preparation-worker-'));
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
  it('prepares a photo at the size asked, again from the source it kept, and a WebP one', async () => {
    const page = await browser.newPage();
    const messages: string[] = [];
    page.on('pageerror', (error) => messages.push(error.message));
    try {
      await page.goto(origin);
      await page.waitForFunction(() => '__prepare' in globalThis, undefined, {
        timeout: 60_000,
      });
      const prepared = await page.evaluate(() =>
        (
          globalThis as unknown as {
            __prepare(): Promise<(PreparedSummary | null)[]>;
          }
        ).__prepare(),
      );
      expect(messages).toEqual([]);
      expect(prepared).toEqual([
        {
          native: [1600, 1200],
          size: [400, 300],
          pixelBytes: 400 * 300 * 4,
          middle: [200, 40, 40],
        },
        {
          native: [1600, 1200],
          size: [160, 120],
          pixelBytes: 160 * 120 * 4,
          middle: [200, 40, 40],
        },
        {
          native: [1600, 1200],
          size: [400, 300],
          pixelBytes: 400 * 300 * 4,
          middle: [200, 40, 40],
        },
      ]);
    } finally {
      await page.close();
    }
  }, 120_000);
});
