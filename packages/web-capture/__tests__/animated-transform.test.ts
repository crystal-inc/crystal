import type { Page } from 'playwright';
import { afterAll, describe, expect, it } from 'vitest';
import type {
  WebImportLayerNode,
  WebImportLayerTree,
} from '@repo/api-contracts';
import {
  capturePage,
  isolateVisualRegion,
  restoreVisualRegion,
  visualRegionClip,
  type CaptureHost,
} from '../src';
import { closeBrowser, newPage } from './_chromium';
import { playwrightTestHost } from './_playwrightHost';
import { closeWebKit, newWebKitPage } from './_webkit';

/**
 * A perpetual CSS animation on `transform` (crystal.design's teamwork cursors). The capture
 * freezes it, then measures with the transform set to identity and grabs the raster with it
 * set again — so the box it measures and the pixels it grabs must come from the same pose.
 */
const DRIFT_PAGE = `<!doctype html><html><head><style>
  body { margin: 0; }
  .cursor {
    position: absolute; left: 500px; top: 200px; display: flex;
    animation: teamwork-drift 13s ease-in-out -3s infinite;
  }
  .cursor svg { width: 38px; height: 38px; filter: drop-shadow(0 2px 2px #25283812); }
  @keyframes teamwork-drift {
    0%, 100% { transform: translate(0, 0); }
    35% { transform: translate(22px, -18px); }
    70% { transform: translate(-14px, 12px); }
  }
</style></head><body>
  <div class="cursor"><svg id="arrow" viewBox="0 0 38 38"><rect width="38" height="38" fill="#3578ed"/></svg></div>
</body></html>`;

const VIEWPORT = { width: 800, height: 600, pixelRatio: 1, fullHeight: false };

afterAll(async () => {
  await closeBrowser();
  await closeWebKit();
});

/** The server's region grab: isolate, screenshot the document rect, restore. */
function screenshotHost(page: Page): CaptureHost {
  const host: CaptureHost = playwrightTestHost(page, undefined, {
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
  return host;
}

function findPlaced(
  tree: WebImportLayerTree,
  match: (node: WebImportLayerNode) => boolean,
): { node: WebImportLayerNode; x: number; y: number } | undefined {
  const visit = (
    node: WebImportLayerNode,
    x: number,
    y: number,
  ): { node: WebImportLayerNode; x: number; y: number } | undefined => {
    const at = { x: x + node.rect.x, y: y + node.rect.y };
    if (match(node)) return { node, ...at };
    if (node.kind === 'frame')
      for (const child of node.children) {
        const found = visit(child, at.x, at.y);
        if (found) return found;
      }
    return undefined;
  };
  return visit(tree.root, 0, 0);
}

/** RGBA of the given raster pixels, decoded by the page's own canvas. */
function pixelsAt(page: Page, dataUrl: string, points: [number, number][]) {
  return page.evaluate(
    async ({ dataUrl, points }) => {
      const image = new Image();
      image.src = dataUrl;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      return points.map(([x, y]) =>
        Array.from(context.getImageData(x, y, 1, 1).data),
      );
    },
    { dataUrl, points },
  );
}

describe.each([
  ['chromium', newPage],
  ['webkit', newWebKitPage],
] as const)('a paused transform animation (%s)', (_engine, openPage) => {
  it('measures and grabs the raster at the same pose', async () => {
    const page = await openPage({
      width: VIEWPORT.width,
      height: VIEWPORT.height,
    });
    try {
      await page.setContent(DRIFT_PAGE);
      const { layerTree } = await capturePage(screenshotHost(page), {
        viewport: VIEWPORT,
      });
      const raster = findPlaced(layerTree, (node) => node.kind === 'image');
      expect(raster).toBeDefined();
      const { node, x, y } = raster!;
      // The pose the capture froze is where the page now draws the arrow.
      const drawn = await page.evaluate(() => {
        const box = document.getElementById('arrow')!.getBoundingClientRect();
        return { x: box.x, y: box.y };
      });
      expect(Math.abs(x - drawn.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(y - drawn.y)).toBeLessThanOrEqual(1);
      // And the pixels grabbed for that box are the arrow, edge to edge.
      const asset = layerTree.assets.find(
        (candidate) => node.kind === 'image' && candidate.id === node.assetId,
      );
      expect(asset).toBeDefined();
      const inset = 3;
      const far = 38 - 1 - inset;
      const samples = await pixelsAt(page, asset!.dataUrl, [
        [inset, inset],
        [far, inset],
        [inset, far],
        [far, far],
        [19, 19],
      ]);
      for (const [r, g, b, a] of samples) {
        expect(a).toBeGreaterThan(250);
        expect(Math.abs(r! - 0x35)).toBeLessThanOrEqual(6);
        expect(Math.abs(g! - 0x78)).toBeLessThanOrEqual(6);
        expect(Math.abs(b! - 0xed)).toBeLessThanOrEqual(6);
      }
    } finally {
      await page.close();
    }
  });
});

/**
 * crystal.design's tour heading: a delayed entrance animation of `opacity` AND
 * `transform`, `fill: both`, finished by the time the capture measures. WebKit's
 * `commitStyles()` on such an animation writes its FROM keyframe (`opacity: 0`,
 * `translateY(24px)`) although the element computes the end values; Chromium writes
 * the end values. Committing it turned the heading invisible, and it dropped out of
 * the capture. Retiring a transform animation must keep what the page draws.
 */
const ENTRANCE_PAGE = `<!doctype html><html><head><style>
  body { margin: 0; font: 32px/40px sans-serif; }
  #heading { position: absolute; left: 100px; top: 100px; margin: 0;
    animation: scene-in 420ms cubic-bezier(0.22, 1, 0.36, 1) 140ms both; }
  @keyframes scene-in {
    from { opacity: 0; transform: translateY(24px); }
    to { opacity: 0.8; transform: translateY(0); }
  }
</style></head><body><h1 id="heading">Explore. Prototype.</h1></body></html>`;

function findText(tree: WebImportLayerTree, characters: string) {
  return findPlaced(
    tree,
    (node) =>
      (node.kind === 'text' && node.text.characters.includes(characters)) ||
      (node.kind === 'frame' &&
        !!node.textFlow?.characters.includes(characters)),
  );
}

describe.each([
  ['chromium', newPage],
  ['webkit', newWebKitPage],
] as const)('a finished entrance animation (%s)', (_engine, openPage) => {
  it('keeps the element at its final opacity with its transform settled', async () => {
    const page = await openPage({
      width: VIEWPORT.width,
      height: VIEWPORT.height,
    });
    try {
      await page.setContent(ENTRANCE_PAGE);
      const { layerTree } = await capturePage(screenshotHost(page), {
        viewport: VIEWPORT,
      });
      const heading = findText(layerTree, 'Explore');
      expect(
        heading,
        'the heading is captured, not skipped as invisible',
      ).toBeDefined();
      expect(heading!.y).toBeCloseTo(100, 0);
      const after = await page.evaluate(() => {
        const el = document.getElementById('heading')!;
        const style = getComputedStyle(el);
        return {
          opacity: style.opacity,
          transform: style.transform,
          animations: el.getAnimations().length,
        };
      });
      expect(after.opacity).toBe('0.8');
      expect(['none', 'matrix(1, 0, 0, 1, 0, 0)']).toContain(after.transform);
      expect(after.animations).toBe(0);
    } finally {
      await page.close();
    }
  });
});

/**
 * A transform animation that also drives a vendor-prefixed property (keyframe key
 * `webkitTextFillColor`), on an element whose inline `transform` is `!important` and outranks
 * a stylesheet `!important` — so retiring the animation must write `-webkit-text-fill-color`
 * under its real name, and keep the inline declaration's rank.
 */
const PREFIXED_PAGE = `<!doctype html><html><head><style>
  body { margin: 0; font: 32px/40px sans-serif; }
  #label { position: absolute; left: 100px; top: 100px; margin: 0;
    -webkit-text-fill-color: rgb(0, 128, 0);
    animation: tint 10s linear infinite; }
  #pinned { position: absolute; left: 100px; top: 300px; width: 40px; height: 40px;
    background: #3578ed; animation: slide 10s linear infinite; }
  #pinned { transform: translateX(40px) !important; }
  @keyframes tint {
    from, to { -webkit-text-fill-color: rgb(255, 0, 0); transform: translateX(0); }
  }
  @keyframes slide { from, to { transform: translateX(80px); } }
</style></head><body>
  <h1 id="label">Tinted</h1>
  <div id="pinned" style="transform: translateX(5px) !important"></div>
</body></html>`;

describe.each([
  ['chromium', newPage],
  ['webkit', newWebKitPage],
] as const)('retiring a transform animation (%s)', (_engine, openPage) => {
  it('keeps a vendor-prefixed property it drove and the rank of an inline !important', async () => {
    const page = await openPage({
      width: VIEWPORT.width,
      height: VIEWPORT.height,
    });
    try {
      await page.setContent(PREFIXED_PAGE);
      await capturePage(screenshotHost(page), { viewport: VIEWPORT });
      const after = await page.evaluate(() => {
        const label = document.getElementById('label')!;
        const pinned = document.getElementById('pinned')!;
        return {
          fill: getComputedStyle(label).getPropertyValue(
            '-webkit-text-fill-color',
          ),
          animations: document.getAnimations().length,
          transform: getComputedStyle(pinned).transform,
          priority: pinned.style.getPropertyPriority('transform'),
        };
      });
      expect(after.animations).toBe(0);
      // The page still draws the frame the animation showed.
      expect(after.fill).toBe('rgb(255, 0, 0)');
      expect(after.transform).toBe('matrix(1, 0, 0, 1, 5, 0)');
      expect(after.priority).toBe('important');
    } finally {
      await page.close();
    }
  });
});
