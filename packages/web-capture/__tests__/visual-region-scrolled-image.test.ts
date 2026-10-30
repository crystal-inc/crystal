import { afterAll, expect, it, vi } from 'vitest';
import type { Page } from 'playwright';
import { createPlaywrightCaptureHost } from '../../../apps/server/src/features/capture/adapters/outbound/playwright-capture-host';
import {
  captureDomSnapshot,
  DEFAULT_CAPTURE_LIMITS,
  type CaptureHost,
  type VisualRegionRequest,
} from '../src';
import { createWebViewCaptureHost } from '../src/hosts/webview';
import { closeBrowser, newPage } from './_chromium';
import { closeWebKit, newWebKitPage } from './_webkit';
import {
  captureSessionInvoke,
  pngPixels,
  scratchPageRaster,
} from './_webviewSession';

const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="30" viewBox="0 0 60 30"><path d="M4 3h45v9H15v15H4z" fill="blue"/></svg>';
afterAll(async () => {
  await closeBrowser();
  await closeWebKit();
});

async function fixture(page: Page, axis: 'x' | 'y' | 'rtl') {
  await page.route('https://fixture.test/arrow.svg', (route) =>
    route.fulfill({ contentType: 'image/svg+xml', body: SVG }),
  );
  await page.setContent(
    `<style>body{margin:0;background:lime}#port{position:absolute;left:40px;top:30px;width:240px;height:120px;display:flex;flex-direction:${axis === 'y' ? 'column' : 'row'};direction:${axis === 'rtl' ? 'rtl' : 'ltr'};gap:24px;overflow:auto}.card{position:relative;flex:none;width:240px;height:160px}img{display:block;position:absolute;left:20px;top:20px;width:60px;height:30px;rotate:90deg;scale:1 -1}#neighbor{position:absolute;inset:0;background:red;z-index:3}</style><div id="port"><div class="card"></div><div class="card"><img id="arrow" src="https://fixture.test/arrow.svg"><div id="neighbor"></div></div><div class="card"></div></div><img id="other-arrow" style="left:315px;top:150px" src="https://fixture.test/arrow.svg">`,
  );
  await page
    .locator('#arrow')
    .evaluate((image) => (image as HTMLImageElement).decode());
  await page.locator('#port').evaluate((port, axis) => {
    if (axis === 'y') port.scrollTop = 184;
    else port.scrollLeft = axis === 'rtl' ? -264 : 264;
  }, axis);
}

async function state(page: Page) {
  return page.evaluate(() => {
    const port = document.getElementById('port')!;
    const box = document.getElementById('arrow')!.getBoundingClientRect();
    return {
      scroll: [port.scrollLeft, port.scrollTop],
      box: { x: box.x, y: box.y, width: box.width, height: box.height },
      styles: [...document.querySelectorAll('*')].map((el) =>
        el.getAttribute('style'),
      ),
    };
  });
}

for (const [engine, open] of [
  ['Chromium', newPage],
  ['WebKit', newWebKitPage],
] as const)
  for (const axis of ['x', 'y', 'rtl'] as const)
    it(`${engine} captures a mirrored rotated external SVG inside a ${axis}-scrolled ancestor without baking neighbors`, async () => {
      const page = await open({ width: 400, height: 300 });
      const scratch = await open({ width: 400, height: 300 });
      try {
        await fixture(page, axis);
        const host: CaptureHost =
          engine === 'Chromium'
            ? createPlaywrightCaptureHost(page, {
                resources: {
                  readDataUrl: async () => null,
                  readStyleSheets: async () => [],
                },
                normalizeFont: async () => null,
              })
            : createWebViewCaptureHost(
                captureSessionInvoke(page),
                'arrow',
                async () => null,
                { raster: scratchPageRaster(scratch) },
              );
        const snapshot = await host.evaluate(captureDomSnapshot, {
          maxNodes: 100,
          maxDepth: 20,
          maxHeight: 1000,
          maxSnapshotBytes: 1_000_000,
          stateKey: '__arrow',
        });
        const index = await host.evaluate(
          () =>
            (
              globalThis as unknown as Record<string, Element[]>
            ).__arrow!.indexOf(document.getElementById('arrow')!),
          undefined,
        );
        const layer = snapshot.layers[index]!;
        expect(layer.rasterReason).toContain('transform');
        const request: VisualRegionRequest = {
          stateKey: '__arrow',
          index,
          layer,
          documentRect: layer.rect,
          backgroundOnly: false,
          extent: { width: snapshot.width, height: snapshot.height },
          timeoutMs: DEFAULT_CAPTURE_LIMITS.maxEvaluateMs,
        };
        const otherIndex = await host.evaluate(
          () =>
            (
              globalThis as unknown as Record<string, Element[]>
            ).__arrow!.indexOf(document.getElementById('other-arrow')!),
          undefined,
        );
        const otherRequest = {
          ...request,
          index: otherIndex,
          layer: snapshot.layers[otherIndex]!,
          documentRect: snapshot.layers[otherIndex]!.rect,
        };
        const before = await state(page);
        const assertPixels = async (data: string | null) => {
          expect(data).not.toBeNull();
          const pixels = await pngPixels(scratch, data!);
          expect(pixels.width).toBe(30);
          expect(pixels.height).toBe(60);
          let alpha = 0,
            blue = 0,
            contamination = 0;
          for (let y = 0; y < pixels.height; y++)
            for (let x = 0; x < pixels.width; x++) {
              const [r, g, b, a] = pixels.at(x, y);
              alpha += a;
              if (a && b > 200 && r < 20 && g < 20) blue++;
              if (a && (r > 100 || g > 100)) contamination++;
            }
          expect(alpha).toBeGreaterThan(0);
          expect(blue).toBeGreaterThan(100);
          expect(contamination).toBe(0);
        };
        await assertPixels(await host.captureVisualRegion(request));
        expect(await state(page)).toEqual(before);
        const session = host.createVisualRegionSession!();
        try {
          for (let count = 0; count < 2; count++) {
            await assertPixels(await session.capture(request));
            await assertPixels(await session.capture(otherRequest));
          }
        } finally {
          await session.dispose();
        }
        expect(await state(page)).toEqual(before);
        if (axis === 'x') {
          const failed = host.createVisualRegionSession!();
          const screenshot = vi
            .spyOn(page, 'screenshot')
            .mockRejectedValueOnce(new Error('pixel grab failed'));
          try {
            await expect(failed.capture(request)).rejects.toThrow(
              'pixel grab failed',
            );
          } finally {
            screenshot.mockRestore();
            await failed.dispose();
          }
          expect(await state(page)).toEqual(before);
        }
      } finally {
        await page.close();
        await scratch.close();
      }
    });
