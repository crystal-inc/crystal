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

  it('captures a raster region whole when an ancestor fades it', async () => {
    const page = await openRegionPage();
    await page.evaluate(() => {
      document.getElementById('wrap')!.style.maskImage =
        'linear-gradient(#000, transparent 40px)';
    });
    await evaluateClosure(page, isolateVisualRegion, {
      stateKey: KEY,
      savedKey: SAVED,
      index: 0,
      backgroundOnly: false,
    });
    const at = await pixels(page, { x: 0, y: 0, width: 200, height: 100 });
    expect(at(110, 22)).toEqual([255, 0, 0, 255]);
    expect(at(110, 78)).toEqual([255, 0, 0, 255]);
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

// A perpetual transform animation held at its start (a capture's frozen pose), around the target.
const HELD_PAGE = `<!doctype html><html><head><style>
  body { margin: 0; }
  .cursor { position: absolute; left: 500.4px; top: 200.8px; display: flex;
    animation: drift 13s ease-in-out -3s infinite; }
  .cursor svg { width: 38px; height: 38px; filter: drop-shadow(0 2px 2px #25283812); }
  @keyframes drift {
    0%, 100% { transform: translate(0, 0); }
    35% { transform: translate(22px, -18px); opacity: .9; }
  }
</style></head><body>
  <div class="cursor"><svg id="target" viewBox="0 0 38 38"><rect width="38" height="38" fill="#3578ed"/></svg></div>
</body></html>`;

async function openHeldPage(): Promise<Page> {
  const page = await openPage(HELD_PAGE);
  await page.evaluate((key) => {
    const cursor = document.querySelector('.cursor')!;
    for (const animation of cursor.getAnimations()) {
      animation.pause();
      animation.currentTime = 0;
    }
    const state = globalThis as unknown as Record<string, unknown>;
    state[key] = [document.getElementById('target')];
    state[`${key}_transforms`] = [cursor];
  }, KEY);
  return page;
}

/** The compositing reasons of the layers Chromium made for `.cursor`. */
async function cursorLayerReasons(page: Page): Promise<string[][]> {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('DOM.getDocument', { depth: -1 });
    // The first tree can predate the frame that gives the cursor its layer, so
    // the answer is the last one reported once that frame is out.
    let layers: { layerId: string; backendNodeId?: number }[] = [];
    let report = () => {};
    cdp.on('LayerTree.layerTreeDidChange', (event) => {
      if (!event.layers) return;
      layers = event.layers;
      report();
    });
    await cdp.send('LayerTree.enable');
    // the tree is reported on its next change: a frame that paints something makes one
    for (let frame = 0; frame < 2; frame++) {
      const reported = new Promise<void>((done) => (report = done));
      await page.evaluate(async () => {
        const dot = document.body.appendChild(document.createElement('i'));
        dot.style.cssText =
          'position:fixed;left:0;top:0;width:1px;height:1px;background:#000;will-change:transform';
        await new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(done)),
        );
        dot.remove();
      });
      await reported;
    }
    const reasons: string[][] = [];
    for (const layer of layers) {
      if (!layer.backendNodeId) continue;
      const { node } = await cdp.send('DOM.describeNode', {
        backendNodeId: layer.backendNodeId,
      });
      if (!(node.attributes ?? []).includes('cursor')) continue;
      const { compositingReasonIds } = await cdp.send(
        'LayerTree.compositingReasons',
        { layerId: layer.layerId },
      );
      reasons.push(compositingReasonIds ?? []);
    }
    return reasons;
  } finally {
    await cdp.detach();
  }
}

describe('a region under a held transform animation', () => {
  // A held transform animation keeps its element on a compositor layer whose raster keeps the
  // subpixel phase of what that layer showed before: two captures of one pose could differ.
  it('is photographed with no layer kept by the animation', async () => {
    const page = await openHeldPage();
    // Control: the held animation does keep its element on a layer of its own.
    expect((await cursorLayerReasons(page)).flat()).toContain(
      'ActiveTransformAnimation',
    );
    await evaluateClosure(page, isolateVisualRegion, {
      stateKey: KEY,
      savedKey: SAVED,
      index: 0,
      backgroundOnly: false,
    });
    expect((await cursorLayerReasons(page)).flat()).not.toContain(
      'ActiveTransformAnimation',
    );
  });

  it('gets its animation back exactly as it was: keyframes, time and play state', async () => {
    const page = await openHeldPage();
    const read = () =>
      page.evaluate(() =>
        document
          .querySelector('.cursor')!
          .getAnimations()
          .map((a) => ({
            keyframes: (a.effect as KeyframeEffect).getKeyframes(),
            playState: a.playState,
            currentTime: a.currentTime,
          })),
      );
    const before = await read();
    await evaluateClosure(page, isolateVisualRegion, {
      stateKey: KEY,
      savedKey: SAVED,
      index: 0,
      backgroundOnly: false,
    });
    await evaluateClosure(page, restoreVisualRegion, { savedKey: SAVED });
    expect(await read()).toEqual(before);
    expect((await cursorLayerReasons(page)).flat()).toContain(
      'ActiveTransformAnimation',
    );
    expect(
      await page.evaluate(
        (key) =>
          `${key}_keyframes` in
          (globalThis as unknown as Record<string, unknown>),
        SAVED,
      ),
    ).toBe(false);
  });

  // An engine may refuse keyframes its own `getKeyframes` printed. The capture is shared with
  // Import from web and the native Insert: losing the photo's determinism beats failing it.
  it('keeps an animation whose keyframes cannot be set as it was, and still isolates and restores', async () => {
    const page = await openHeldPage();
    const read = () =>
      page.evaluate(() =>
        document
          .querySelector('.cursor')!
          .getAnimations()
          .map((a) => ({
            keyframes: (a.effect as KeyframeEffect).getKeyframes(),
            playState: a.playState,
            currentTime: a.currentTime,
          })),
      );
    const before = await read();
    await page.evaluate(() => {
      KeyframeEffect.prototype.setKeyframes = () => {
        throw new TypeError('refused');
      };
    });
    const moved = await evaluateClosure(page, isolateVisualRegion, {
      stateKey: KEY,
      savedKey: SAVED,
      index: 0,
      backgroundOnly: false,
    });
    expect(moved).toEqual({ x: 0, y: 0 });
    expect(await read()).toEqual(before);
    // isolation took effect: the target's ancestor is neutralized
    expect(
      await page.evaluate(
        () =>
          (document.querySelector('.cursor') as HTMLElement).style.transform,
      ),
    ).toBe('matrix(1, 0, 0, 1, 0, 0)');
    await evaluateClosure(page, restoreVisualRegion, { savedKey: SAVED });
    expect(await read()).toEqual(before);
    expect(
      await page.evaluate(
        () =>
          (document.querySelector('.cursor') as HTMLElement).style.transform,
      ),
    ).toBe('');
  });

  // The refusal that matters is the one that would strand an animation: an engine accepting the
  // keyframes without the transform but refusing the full ones it printed. Isolation then takes
  // nothing off, so restore has nothing to give back and the page is as it was.
  it('leaves an animation alone when its own full keyframes cannot be given back, though its stripped ones would be taken', async () => {
    const page = await openHeldPage();
    const read = () =>
      page.evaluate(() =>
        document
          .querySelector('.cursor')!
          .getAnimations()
          .map((a) => ({
            keyframes: (a.effect as KeyframeEffect).getKeyframes(),
            playState: a.playState,
            currentTime: a.currentTime,
          })),
      );
    const before = await read();
    expect(
      before.some(({ keyframes }) =>
        keyframes.some((frame) => 'transform' in frame || 'translate' in frame),
      ),
    ).toBe(true);
    await page.evaluate(() => {
      const set = KeyframeEffect.prototype.setKeyframes;
      KeyframeEffect.prototype.setKeyframes = function (frames) {
        const list = (Array.isArray(frames) ? frames : []) as Keyframe[];
        if (
          list.some((frame) =>
            ['transform', 'translate', 'rotate', 'scale'].some(
              (name) => name in frame,
            ),
          )
        )
          throw new TypeError('refused');
        return set.call(this, frames);
      };
    });
    await evaluateClosure(page, isolateVisualRegion, {
      stateKey: KEY,
      savedKey: SAVED,
      index: 0,
      backgroundOnly: false,
    });
    await evaluateClosure(page, restoreVisualRegion, { savedKey: SAVED });
    expect(await read()).toEqual(before);
  });

  it('restores every style even when an animation refuses its keyframes back', async () => {
    const page = await openHeldPage();
    await evaluateClosure(page, isolateVisualRegion, {
      stateKey: KEY,
      savedKey: SAVED,
      index: 0,
      backgroundOnly: false,
    });
    await page.evaluate(() => {
      KeyframeEffect.prototype.setKeyframes = () => {
        throw new TypeError('refused');
      };
    });
    await evaluateClosure(page, restoreVisualRegion, { savedKey: SAVED });
    expect(
      await page.evaluate(
        () =>
          (document.querySelector('.cursor') as HTMLElement).style.transform,
      ),
    ).toBe('');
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
