import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  chromium,
  webkit,
  type Browser,
  type BrowserType,
  type Page,
} from 'playwright';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createFontNormalizer,
  type NormalizedFont,
  type NormalizeFontRequest,
} from '../../src/fonts/font-normalizer';
import { type BrowserFontWasmLoaderOptions } from '../../src/fonts/browser-font-loaders';
import { createNodeFontWasmLoaders } from '../../src/fonts/node-font-loaders';
import { fontFixture, VARIABLE_TTF_URL, WOFF2_URL } from './_fontFixtures';

const nodeNormalize = createFontNormalizer(createNodeFontWasmLoaders());
const BUDGET = 5_000_000;

/**
 * The same inputs the Node suite covers; each must come out of a browser byte-for-byte, or fail
 * the same way (an over-cap font throws CaptureLimitError on both sides).
 */
const CASES: Array<{
  name: string;
  bytes: Uint8Array;
  request: NormalizeFontRequest;
}> = [
  {
    name: 'WOFF2 decode',
    bytes: fontFixture(WOFF2_URL),
    request: { family: 'Inter', variations: {}, maxBytes: BUDGET },
  },
  {
    name: 'corrupt bytes',
    bytes: new Uint8Array([1, 2, 3, 4, 5]),
    request: { family: 'X', variations: {}, maxBytes: BUDGET },
  },
  {
    name: 'unsupported container',
    bytes: new Uint8Array([0x77, 0x4f, 0x46, 0x46, ...new Array(60).fill(0)]),
    request: { family: 'X', variations: {}, maxBytes: BUDGET },
  },
  {
    name: 'over the byte cap',
    bytes: fontFixture(WOFF2_URL),
    request: { family: 'Inter', variations: {}, maxBytes: 10 },
  },
  {
    name: 'pin opsz, keep wght',
    bytes: fontFixture(VARIABLE_TTF_URL),
    request: {
      family: 'Inter',
      variations: { opsz: 32, wght: 650 },
      maxBytes: BUDGET,
    },
  },
  {
    name: 'decode then pin',
    bytes: fontFixture(WOFF2_URL),
    request: { family: 'Inter', variations: { opsz: 20 }, maxBytes: BUDGET },
  },
];

let server: Server;
let flakyRequests = 0;
let origin: string;

async function bundleBrowserLoaders(): Promise<string> {
  const outDir = mkdtempSync(join(tmpdir(), 'web-capture-fonts-'));
  await build({
    configFile: false,
    logLevel: 'silent',
    build: {
      lib: {
        entry: join(__dirname, '_browserFontEntry.ts'),
        formats: ['iife'],
        name: 'CrystalFontNormalizerTest',
        fileName: () => 'fonts.js',
      },
      outDir,
      emptyOutDir: true,
      minify: false,
      target: 'safari15',
    },
  });
  return readFile(join(outDir, 'fonts.js'), 'utf8');
}

beforeAll(async () => {
  const script = await bundleBrowserLoaders();
  const wasm = await readFile(
    join(
      dirname(createRequire(import.meta.url).resolve('harfbuzzjs')),
      'harfbuzz-subset.wasm',
    ),
  );
  server = createServer((request, response) => {
    if (request.url?.startsWith('/flaky-harfbuzz.wasm')) {
      // Fails the first fetch only: a transient outage the loader must recover from.
      if (flakyRequests++ === 0) response.writeHead(503).end();
      else
        response
          .writeHead(200, { 'content-type': 'application/wasm' })
          .end(wasm);
    } else if (request.url === '/fonts.js') {
      response
        .writeHead(200, { 'content-type': 'text/javascript' })
        .end(script);
    } else if (request.url === '/octet-stream-harfbuzz.wasm') {
      // A host scheme that does not label wasm (the native app's own asset protocol may not).
      response
        .writeHead(200, { 'content-type': 'application/octet-stream' })
        .end(wasm);
    } else if (request.url === '/harfbuzz-subset.wasm') {
      response.writeHead(200, { 'content-type': 'application/wasm' }).end(wasm);
    } else {
      response
        .writeHead(200, { 'content-type': 'text/html' })
        .end('<!doctype html><script src="/fonts.js"></script>');
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('No server address');
  origin = `http://127.0.0.1:${address.port}`;
}, 60_000);

afterAll(async () => {
  await new Promise((resolve) => server?.close(resolve));
});

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

type Outcome = { font: NormalizedFont | null } | { error: string };

async function nodeOutcome(
  bytes: Uint8Array,
  request: NormalizeFontRequest,
): Promise<Outcome> {
  try {
    return { font: await nodeNormalize(bytes, request) };
  } catch (error) {
    return { error: error instanceof Error ? error.name : String(error) };
  }
}

async function browserOutcome(
  page: Page,
  bytes: Uint8Array,
  request: NormalizeFontRequest,
  options?: BrowserFontWasmLoaderOptions,
): Promise<Outcome> {
  type Wire =
    | { font: (Omit<NormalizedFont, 'bytes'> & { bytes: string }) | null }
    | { error: string };
  const out = await page.evaluate(
    ([base64, req, opts]) =>
      (
        globalThis as unknown as {
          __normalizeFont(
            b: string,
            r: NormalizeFontRequest,
            o?: BrowserFontWasmLoaderOptions,
          ): Promise<Wire>;
        }
      ).__normalizeFont(base64, req, opts ?? undefined),
    [toBase64(bytes), request, options ?? null] as const,
  );
  if ('error' in out) return out;
  return {
    font: out.font && {
      ...out.font,
      bytes: new Uint8Array(Buffer.from(out.font.bytes, 'base64')),
    },
  };
}

describe.each<[string, BrowserType]>([
  ['chromium', chromium],
  ['webkit', webkit],
])('font normalizer (%s)', (_name, browserType) => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await browserType.launch();
    page = await browser.newPage();
    await page.goto(origin);
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
  });

  it.each(CASES)(
    '$name matches the Node normalizer byte-for-byte',
    async ({ bytes, request }) => {
      const expected = await nodeOutcome(bytes, request);
      const actual = await browserOutcome(page, bytes, request);
      if ('error' in expected) {
        expect(actual).toEqual(expected);
        return;
      }
      expect('font' in actual).toBe(true);
      const font = 'font' in actual ? actual.font : undefined;
      expect(font?.family).toBe(expected.font?.family);
      expect(font?.format).toBe(expected.font?.format);
      expect(font === null).toBe(expected.font === null);
      if (expected.font && font) {
        expect(font.bytes.byteLength).toBe(expected.font.bytes.byteLength);
        expect(
          Buffer.from(font.bytes).equals(Buffer.from(expected.font.bytes)),
        ).toBe(true);
      }
    },
  );

  type InstanceWire = { bytes: string | null } | { error: string };
  const instanceAxes = (
    bytes: Uint8Array,
    pins: Record<string, number>,
    maxBytes: number,
    url: string,
  ): Promise<InstanceWire> =>
    page.evaluate(
      ([base64, p, max, u]) =>
        (
          globalThis as unknown as {
            __instanceAxes(
              b: string,
              p: Record<string, number>,
              m: number,
              u: string,
            ): Promise<InstanceWire>;
          }
        ).__instanceAxes(base64, p, max, u),
      [toBase64(bytes), pins, maxBytes, url] as const,
    );

  it("caps the copy-out at the caller's maxBytes", async () => {
    const ttf = fontFixture(VARIABLE_TTF_URL);
    const pins = { opsz: 32 };
    const full = await instanceAxes(ttf, pins, BUDGET, '/harfbuzz-subset.wasm');
    if (!('bytes' in full) || !full.bytes) throw new Error('instancing failed');
    const size = Buffer.from(full.bytes, 'base64').byteLength;
    await expect(
      instanceAxes(ttf, pins, size, '/harfbuzz-subset.wasm'),
    ).resolves.toEqual(full);
    await expect(
      instanceAxes(ttf, pins, size - 1, '/harfbuzz-subset.wasm'),
    ).resolves.toEqual({
      error: 'CaptureLimitError',
    });
  });

  it('retries the wasm after a transient load failure', async () => {
    const ttf = fontFixture(VARIABLE_TTF_URL);
    const url = `/flaky-harfbuzz.wasm?${_name}`;
    flakyRequests = 0;
    await expect(instanceAxes(ttf, { opsz: 32 }, BUDGET, url)).resolves.toEqual(
      { bytes: null },
    );
    const retried = await instanceAxes(ttf, { opsz: 32 }, BUDGET, url);
    expect('bytes' in retried && retried.bytes).toBeTruthy();
    expect(flakyRequests).toBe(2);
  });

  it('compiles the wasm when it is not served as application/wasm', async () => {
    const ttf = fontFixture(VARIABLE_TTF_URL);
    const expected = await instanceAxes(
      ttf,
      { opsz: 32 },
      BUDGET,
      '/harfbuzz-subset.wasm',
    );
    await expect(
      instanceAxes(ttf, { opsz: 32 }, BUDGET, '/octet-stream-harfbuzz.wasm'),
    ).resolves.toEqual(expected);
    expect('bytes' in expected && expected.bytes).toBeTruthy();
  });

  it('resolves null when instancing misses its deadline', async () => {
    const ttf = fontFixture(VARIABLE_TTF_URL);
    const request = {
      family: 'Inter',
      variations: { opsz: 32 },
      maxBytes: BUDGET,
    };
    await expect(
      browserOutcome(page, ttf, request, { instanceTimeoutMs: 1 }),
    ).resolves.toEqual({
      font: null,
    });
  });
});
