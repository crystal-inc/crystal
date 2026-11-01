import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { WebImportLayerNode } from '@repo/api-contracts';
import { serializeTwin } from '@repo/engine/html-export';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { convertWebLayersToSourceIR } from '../../workspace/src/web-import/convertToSourceIR';
import {
  capturePage,
  createFontNormalizer,
  DEFAULT_CAPTURE_LIMITS,
} from '../src';
import { createNodeFontWasmLoaders } from '../src/fonts/node-font-loaders';
import { createWebViewCaptureHost } from '../src/hosts/webview';
import { observeCaptureResources } from './_captureResources';
import { closeBrowser, newPage } from './_chromium';
import { playwrightTestHost } from './_playwrightHost';
import { closeWebKit, newWebKitPage } from './_webkit';
import { captureSessionInvoke, pngSize } from './_webviewSession';

const font = readFileSync(
  new URL('./fixtures/fonts/Inter-Regular.woff2', import.meta.url),
);
const normalizeFont = createFontNormalizer(createNodeFontWasmLoaders());
let origin = '',
  cdn = '';
const server = createServer((request, response) => {
  const path = new URL(request.url ?? '/', 'http://example.test').pathname;
  if (path === '/') {
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end(`<meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src ${cdn} 'nonce-test';font-src ${cdn}">
<style nonce="test">@layer base,brand;@layer base{#card{display:inline-block;margin:20px;padding:10px;font:24px ProtectedInter,monospace;background:red}}@layer brand{#card:hover{opacity:.8!important}}</style>
<link rel="stylesheet" href="${cdn}/css/main.css"><style nonce="test">@layer brand{#card:hover{opacity:.2!important}}</style><div id="card">Wide W letters iii</div>`);
  } else if (path === '/css/main.css') {
    response.writeHead(200, { 'content-type': 'text/css' });
    response.end(`@font-face{font-family:ProtectedInter;src:url(../fonts/inter.woff2) format('woff2')}
@layer brand{@supports(display:grid){@media(min-width:400px){#card:hover{opacity:.5!important;background-color:blue;transform:translateY(6px)}}}}`);
  } else if (path === '/fonts/inter.woff2') {
    response.writeHead(200, {
      'content-type': 'font/woff2',
      'access-control-allow-origin': '*',
    });
    response.end(font);
  } else {
    response.writeHead(404);
    response.end();
  }
});
beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('Missing fixture listener');
  origin = `http://127.0.0.1:${address.port}`;
  cdn = `http://localhost:${address.port}`;
});
afterAll(async () => {
  await closeBrowser();
  await closeWebKit();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
function walk(node: WebImportLayerNode): WebImportLayerNode[] {
  return [node, ...(node.kind === 'frame' ? node.children.flatMap(walk) : [])];
}
for (const engine of ['Chromium', 'WebKit'] as const)
  it(`${engine} captures protected stylesheet states and exact source fonts through capturePage into the Focus twin`, async () => {
    const page = await (engine === 'Chromium' ? newPage() : newWebKitPage());
    const resources =
      engine === 'Chromium'
        ? await observeCaptureResources(page, DEFAULT_CAPTURE_LIMITS)
        : undefined;
    try {
      await page.goto(origin);
      await page.evaluate(() => document.fonts.ready);
      expect(
        await page.evaluate(() => document.fonts.check('24px ProtectedInter')),
      ).toBe(true);
      expect(
        await page.evaluate(() => {
          try {
            void document.styleSheets[1]!.cssRules;
            return false;
          } catch {
            return true;
          }
        }),
      ).toBe(true);
      await page.locator('#card').hover();
      const source = await page.locator('#card').evaluate((element) => ({
        opacity: getComputedStyle(element).opacity,
        fill: getComputedStyle(element).backgroundColor,
        top: element.getBoundingClientRect().top,
        width: element.getBoundingClientRect().width,
      }));
      await page.mouse.move(799, 599);
      const host =
        engine === 'Chromium'
          ? playwrightTestHost(page, resources)
          : createWebViewCaptureHost(
              captureSessionInvoke(page),
              'protected-css',
              normalizeFont,
              {
                raster: {
                  size: async (dataUrl) => pngSize(dataUrl),
                  compose: async () => {
                    throw new Error('Fixture has no oversized raster region');
                  },
                },
              },
            );
      const capture = await capturePage(host, {
        viewport: { width: 800, height: 600, pixelRatio: 1, fullHeight: false },
      });
      const captured = walk(capture.layerTree.root).find(
        (node) => node.name === 'card',
      )!;
      expect(captured.interaction?.states).toContainEqual(
        expect.objectContaining({
          hover: true,
          active: false,
          focusVisible: false,
          opacity: 0.2,
          transform: [1, 0, 0, 1, 0, 6],
        }),
      );
      expect(
        capture.layerTree.fonts?.map((font) => ({
          family: font.family,
          embedded: /^data:font\/ttf;base64,/.test(font.dataUrl),
        })),
      ).toContainEqual({ family: 'ProtectedInter [opsz 24]', embedded: true });
      expect(
        capture.warnings.filter((warning) => /CSS|font/i.test(warning.message)),
      ).toEqual([]);
      const ir = await convertWebLayersToSourceIR(capture.layerTree);
      const imported = ir.pages[0]!;
      const card = imported.nodes.find((node) => node.name === 'card')!;
      expect(
        card.components.behavior?.entries.some(
          (entry) => entry.title === 'Imported CSS states',
        ),
      ).toBe(true);
      const graph = createStandaloneSceneGraph();
      for (const node of imported.nodes) graph.addNode(node, node.parentId);
      const twin = serializeTwin(graph, imported.rootIds[0]!, {
        viewport: { width: 800, height: 600 },
      });
      if (!twin.ok) throw new Error(twin.error.kind);
      const preview = await (engine === 'Chromium'
        ? newPage()
        : newWebKitPage());
      try {
        await preview.setContent(twin.html);
        await preview.evaluate(() => document.fonts.ready);
        const body = preview
          .locator(`[data-crystal-id="${card.id}"] > .crystal-body`)
          .first();
        await body.hover();
        expect(
          await body.evaluate((element) => getComputedStyle(element).opacity),
        ).toBe(source.opacity);
        expect(
          await body
            .locator(':scope > .crystal-paint')
            .first()
            .evaluate((element) => getComputedStyle(element).backgroundColor),
        ).toBe(source.fill);
        const box = await body.boundingBox();
        expect(box?.y).toBeCloseTo(source.top, 1);
        // Imported geometry uses Crystal's pixel grid, including intrinsic font widths.
        expect(Math.abs(box!.width - source.width)).toBeLessThan(1);
      } finally {
        await preview.close();
      }
    } finally {
      resources?.dispose();
      await page.close();
    }
  });
