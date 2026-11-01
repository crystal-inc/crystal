import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize } from 'node:path';
import { webkit, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  WebImportLayerNode,
  WebImportLayerTree,
} from '@repo/api-contracts';
import {
  createWebViewCaptureHost,
  type RegionRaster,
} from '../../src/hosts/webview';
import {
  capturePage,
  createFontNormalizer,
  DEFAULT_CAPTURE_LIMITS,
  isolateVisualRegion,
  restoreVisualRegion,
  visualRegionClip,
  type CaptureResult,
} from '../../src';
import { createNodeFontWasmLoaders } from '../../src/fonts/node-font-loaders';
import { observeCaptureResources } from '../_captureResources';
import { closeBrowser, newPage } from '../_chromium';
import { playwrightTestHost } from '../_playwrightHost';
import { captureSessionInvoke, pngSize } from '../_webviewSession';

/**
 * The server and the app's hidden capture session run the SAME `capturePage`; only the host
 * differs. This pins that two hosts on two engines produce the same design from one page:
 * (a) Chromium driven like the server (CDP response reader), and
 * (b) WebKit driven through `createWebViewCaptureHost` (`src/hosts/webview.ts`, the host the
 *     native app installs), with its session commands (`capture_session_evaluate` / `_fetch` /
 *     `_snapshot`) answered by Playwright the way `capture_session.rs` answers them
 *     (`__tests__/_webviewSession.ts`: a snapshot never scrolls).
 * With only declared font weights in play, WebKit and Chromium place every text box within
 * 0.92 px of each other (measured); the tolerance leaves 1 px of headroom on that.
 */

const FIXTURES = join(__dirname, '..', 'fixtures');
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};
const VIEWPORT = { width: 800, height: 600, pixelRatio: 1, fullHeight: true };
const BOX_TOLERANCE_PX = 2;

let server: Server;
let origin = '';
let webkitBrowser: Browser | null = null;

beforeAll(async () => {
  server = createServer((request, response) => {
    const path = normalize(
      decodeURIComponent(new URL(request.url ?? '/', 'http://x').pathname),
    );
    if (path === '/pixel.png') {
      response.writeHead(200, { 'content-type': 'image/png' });
      response.end(PNG);
      return;
    }
    readFile(join(FIXTURES, path)).then(
      (body) => {
        response.writeHead(200, {
          'content-type': TYPES[extname(path)] ?? 'application/octet-stream',
        });
        response.end(body);
      },
      () => {
        response.writeHead(404);
        response.end();
      },
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await closeBrowser();
  await webkitBrowser?.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const fixtureUrl = (fixture: string) => `${origin}/pages/${fixture}`;
const normalizeFont = createFontNormalizer(createNodeFontWasmLoaders());

/** (a) The server's way: Chromium, a CDP reader of what the page loaded. */
async function captureLikeServer(
  fixture = 'parity.html',
): Promise<CaptureResult> {
  const page = await newPage({
    width: VIEWPORT.width,
    height: VIEWPORT.height,
  });
  const resources = await observeCaptureResources(page, DEFAULT_CAPTURE_LIMITS);
  try {
    await page.goto(fixtureUrl(fixture), { waitUntil: 'load' });
    const host = playwrightTestHost(page, resources, {
      // The server's region capture (`capture-visual-region.ts`) without its out-of-document
      // padding, which this fixture never needs: isolate, screenshot the document rect, restore.
      async captureVisualRegion({
        stateKey,
        index,
        documentRect,
        backgroundOnly,
      }) {
        const framed = visualRegionClip(documentRect);
        if (!framed) return null;
        const savedKey = `${stateKey}_styles`;
        try {
          await host.evaluate(isolateVisualRegion, {
            stateKey,
            savedKey,
            index,
            backgroundOnly,
          });
          const png = await page.screenshot({
            type: 'png',
            clip: framed.clip,
            fullPage: true,
            omitBackground: true,
          });
          return `data:image/png;base64,${png.toString('base64')}`;
        } finally {
          await host.evaluate(restoreVisualRegion, { savedKey });
        }
      },
    });
    return await capturePage(host, {
      viewport: VIEWPORT,
      ...(fixture === 'offscreen-lazy.html'
        ? { limits: { maxEvaluateMs: 1_200, maxCaptureMs: 8_000 } }
        : {}),
    });
  } finally {
    resources.dispose();
    await page.close();
  }
}

/** PNG size from its IHDR; tiles are composed only for regions larger than the viewport. */
const nodeRaster: RegionRaster = {
  size: async (dataUrl) => pngSize(dataUrl),
  async compose() {
    throw new Error(
      'the parity fixture has no region larger than the viewport',
    );
  },
};

/** (b) The app's way: WebKit, driven through the app's own capture host. */
async function captureLikeApp(fixture = 'parity.html'): Promise<CaptureResult> {
  webkitBrowser ??= await webkit.launch();
  const context = await webkitBrowser.newContext({
    viewport: { width: VIEWPORT.width, height: VIEWPORT.height },
    deviceScaleFactor: VIEWPORT.pixelRatio,
  });
  try {
    const page = await context.newPage();
    await page.goto(fixtureUrl(fixture), { waitUntil: 'load' });
    const host = {
      ...createWebViewCaptureHost(
        captureSessionInvoke(page),
        'parity',
        normalizeFont,
        { raster: nodeRaster },
      ),
      // The app reads image sizes with createImageBitmap, which Node lacks; the Chromium test
      // host answers the same fixed size, and the size is not what this test compares.
      imageSize: async () => ({ width: 10, height: 10 }),
    };
    return await capturePage(host, {
      viewport: VIEWPORT,
      ...(fixture === 'offscreen-lazy.html'
        ? { limits: { maxEvaluateMs: 1_200, maxCaptureMs: 8_000 } }
        : {}),
    });
  } finally {
    await context.close();
  }
}

interface TextBox {
  characters: string;
  fontFamily: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

function textBoxes(tree: WebImportLayerTree): TextBox[] {
  const out: TextBox[] = [];
  const visit = (
    node: WebImportLayerNode,
    x: number,
    y: number,
    isRoot: boolean,
  ) => {
    const at = isRoot
      ? { x: 0, y: 0 }
      : { x: x + node.rect.x, y: y + node.rect.y };
    if (node.kind === 'text')
      out.push({
        characters: node.text.characters,
        fontFamily: node.text.fontFamily,
        ...at,
        width: node.rect.width,
        height: node.rect.height,
      });
    if (node.kind === 'frame')
      for (const child of node.children) visit(child, at.x, at.y, false);
  };
  visit(tree.root, 0, 0, true);
  return out;
}

const families = (tree: WebImportLayerTree) =>
  new Set((tree.fonts ?? []).map((font) => font.family));

describe('server and app capture parity', () => {
  it('retains the same local editable carousel through both hosts without waiting for offscreen lazy images', async () => {
    const server = await captureLikeServer('offscreen-lazy.html');
    const app = await captureLikeApp('offscreen-lazy.html');
    for (const result of [server, app]) {
      const texts = textBoxes(result.layerTree).map((text) => text.characters);
      expect(texts).toContain('Card 2');
      expect(
        result.warnings.filter((warning) =>
          /readiness|prepare visual capture/i.test(warning.message),
        ),
      ).toEqual([]);
    }
    expect(textBoxes(app.layerTree).map((text) => text.characters)).toEqual(
      textBoxes(server.layerTree).map((text) => text.characters),
    );
  }, 30_000);

  it('captures the same design from one page through both hosts', async () => {
    const server = await captureLikeServer();
    const app = await captureLikeApp();

    const serverTexts = textBoxes(server.layerTree);
    const appTexts = textBoxes(app.layerTree);
    expect(serverTexts.length).toBeGreaterThan(5);
    expect(new Set(appTexts.map((t) => t.characters))).toEqual(
      new Set(serverTexts.map((t) => t.characters)),
    );

    expect(families(server.layerTree)).toContain('Satoshi');
    expect(families(app.layerTree)).toEqual(families(server.layerTree));
    // Every run names one embedded family, never a CSS fallback list.
    for (const text of [...serverTexts, ...appTexts])
      expect(text.fontFamily).not.toContain(',');

    // The lazy image and the conic swatch's pixels.
    expect(server.layerTree.assets.length).toBe(2);
    expect(app.layerTree.assets.length).toBe(server.layerTree.assets.length);

    expect(app.layerTree.root.rect.width).toBe(
      server.layerTree.root.rect.width,
    );
    expect(app.layerTree.root.rect.height).toBe(
      server.layerTree.root.rect.height,
    );

    // Runs pair up in document order; the same characters may appear more than once.
    const appByCharacters = new Map<string, TextBox[]>();
    for (const text of appTexts)
      appByCharacters.set(text.characters, [
        ...(appByCharacters.get(text.characters) ?? []),
        text,
      ]);
    for (const [characters, runs] of appByCharacters)
      expect(runs.length, `runs of "${characters.slice(0, 24)}"`).toBe(
        serverTexts.filter((t) => t.characters === characters).length,
      );
    for (const expected of serverTexts) {
      const actual = appByCharacters.get(expected.characters)!.shift()!;
      for (const key of ['x', 'y', 'width', 'height'] as const)
        expect(
          Math.abs(actual[key] - expected[key]),
          `${key} of "${expected.characters.slice(0, 24)}"`,
        ).toBeLessThanOrEqual(BOX_TOLERANCE_PX);
    }
  }, 90_000);
});
