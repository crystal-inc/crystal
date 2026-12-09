import type { Page } from 'playwright';
import { afterAll, describe, expect, it } from 'vitest';
import {
  isolateVisualRegion,
  restoreVisualRegion,
  visualRegionClip,
} from '../src';
import { closeBrowser, evaluateClosure, openPage } from './_chromium';

// A translucent, clipping ancestor holding the target and a sibling that overlaps it.
const PAGE = `<!doctype html><body style="margin:0;background:rgb(0,0,255)">
<div id="wrap" style="position:absolute;left:0;top:0;width:200px;height:100px;
  background:rgb(0,255,0);opacity:.5;overflow:hidden">
  <div id="target" style="position:absolute;left:20px;top:20px;width:100px;height:60px;
    background:rgb(255,0,0);opacity:.5;color:rgb(0,0,0);font:bold 48px/60px sans-serif">MW</div>
  <div id="sibling" style="position:absolute;left:60px;top:20px;width:60px;height:60px;
    background:rgb(255,255,0)"></div>
</div></body>`;

const KEY = '__region';
const SAVED = '__region_saved';

async function openRegionPage(): Promise<Page> {
  const page = await openPage(PAGE);
  await page.evaluate(
    (key) =>
      ((globalThis as unknown as Record<string, unknown>)[key] = [
        document.getElementById('target'),
      ]),
    KEY,
  );
  return page;
}

/** RGBA pixels of a transparent-background screenshot of `clip`, decoded in the page. */
async function pixels(
  page: Page,
  clip: { x: number; y: number; width: number; height: number },
): Promise<(x: number, y: number) => [number, number, number, number]> {
  const png = await page.screenshot({ clip, omitBackground: true });
  const data = await page.evaluate(
    async ([base64, w, h]) => {
      const bitmap = await createImageBitmap(
        await (await fetch(`data:image/png;base64,${base64}`)).blob(),
      );
      const canvas = new OffscreenCanvas(w, h);
      const context = canvas.getContext('2d')!;
      context.drawImage(bitmap, 0, 0);
      return Array.from(context.getImageData(0, 0, w, h).data);
    },
    [png.toString('base64'), clip.width, clip.height] as const,
  );
  return (x, y) => {
    const at = (y * clip.width + x) * 4;
    return [data[at]!, data[at + 1]!, data[at + 2]!, data[at + 3]!];
  };
}

afterAll(closeBrowser);

describe('visual region isolation', () => {
  it('captures a raster region without its sibling, ancestor background or baked opacity', async () => {
    const page = await openRegionPage();
    await evaluateClosure(page, isolateVisualRegion, {
      stateKey: KEY,
      savedKey: SAVED,
      index: 0,
      backgroundOnly: false,
    });
    const at = await pixels(page, { x: 0, y: 0, width: 200, height: 100 });
    // Under the overlapping sibling: the target's own red, fully opaque.
    expect(at(110, 70)).toEqual([255, 0, 0, 255]);
    // Inside the ancestor but outside the target: nothing (no green, no blue body).
    expect(at(5, 5)[3]).toBe(0);
    expect(at(150, 90)[3]).toBe(0);
  });

  it('keeps only the background of a background-only region', async () => {
    const page = await openRegionPage();
    const clip = { x: 20, y: 20, width: 100, height: 60 };
    const before = await pixels(page, clip);
    const background = before(2, 2);
    let glyphPixels = 0;
    for (let y = 0; y < 60; y++)
      for (let x = 0; x < 40; x++) {
        const pixel = before(x, y);
        const distance = pixel.reduce(
          (sum, channel, i) => sum + Math.abs(channel - background[i]!),
          0,
        );
        if (distance > 30) glyphPixels++;
      }
    // Control: the glyphs are really there before isolation.
    expect(glyphPixels).toBeGreaterThan(50);

    await evaluateClosure(page, isolateVisualRegion, {
      stateKey: KEY,
      savedKey: SAVED,
      index: 0,
      backgroundOnly: true,
    });
    const after = await pixels(page, clip);
    for (let y = 0; y < 60; y++)
      for (let x = 0; x < 100; x++)
        expect(after(x, y)).toEqual([255, 0, 0, 255]);
  });

  it('restores every inline style it changed', async () => {
    const page = await openRegionPage();
    const styles = () =>
      page.evaluate(() =>
        ['wrap', 'target', 'sibling'].map((id) =>
          document.getElementById(id)!.getAttribute('style'),
        ),
      );
    const original = await styles();
    await evaluateClosure(page, isolateVisualRegion, {
      stateKey: KEY,
      savedKey: SAVED,
      index: 0,
      backgroundOnly: true,
    });
    expect(await styles()).not.toEqual(original);
    await evaluateClosure(page, restoreVisualRegion, { savedKey: SAVED });
    expect(await styles()).toEqual(original);
    expect(
      await page.evaluate(
        (key) => key in (globalThis as unknown as Record<string, unknown>),
        SAVED,
      ),
    ).toBe(false);
  });

  it('refuses a region whose element is gone', async () => {
    const page = await openPage(PAGE);
    await expect(
      evaluateClosure(page, isolateVisualRegion, {
        stateKey: KEY,
        savedKey: SAVED,
        index: 0,
        backgroundOnly: false,
      }),
    ).rejects.toThrow('Source element is unavailable');
  });
});

describe('visualRegionClip', () => {
  it('keeps a region inside the document whole', () => {
    expect(visualRegionClip({ x: 10, y: 20, width: 30, height: 40 })).toEqual({
      clip: { x: 10, y: 20, width: 30, height: 40 },
      padLeft: 0,
      padTop: 0,
    });
  });

  it('cuts what lies before the document origin and returns it as padding', () => {
    expect(
      visualRegionClip({ x: -5.5, y: -10, width: 30, height: 40 }),
    ).toEqual({
      clip: { x: 0, y: 0, width: 24.5, height: 30 },
      padLeft: 6,
      padTop: 10,
    });
  });

  it('answers null when nothing of the region is in the document', () => {
    expect(
      visualRegionClip({ x: -30, y: 0, width: 30, height: 40 }),
    ).toBeNull();
    expect(visualRegionClip({ x: 0, y: 0, width: 0, height: 40 })).toBeNull();
  });
});
