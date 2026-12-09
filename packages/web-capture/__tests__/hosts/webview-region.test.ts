import {
  webkit,
  type Browser,
  type BrowserContext,
  type Page,
} from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_CAPTURE_LIMITS,
  extractPageLayers,
  type DomLayer,
} from '../../src';
import {
  createWebViewCaptureHost,
  type NativeInvoke,
} from '../../src/hosts/webview';
import {
  captureSessionInvoke,
  pngPixels,
  scratchPageRaster,
} from '../_webviewSession';

/**
 * Region grabs through `createWebViewCaptureHost` in real WebKit — the engine the native capture
 * session runs — with the session's commands answered the way `capture_session.rs` answers them:
 * a snapshot photographs only what is in the viewport at the page's own scroll, and never
 * scrolls. Each region below is taller than the 800 × 600 viewport and sits below the fold, so
 * it is grabbed as two tiles, neither of which is in view where the page was left.
 */

const VIEWPORT = { width: 800, height: 600 };
const BLUE = [0, 0, 255, 255];
const GREEN = [0, 160, 0, 255];
const RED = [255, 0, 0, 255];

/** Counts the page's scroll events on the body, as a scroll-driven page would react to them. */
const COUNT_SCROLLS = `<script>let scrolls=0;addEventListener('scroll',()=>{document.body.dataset.scrolls=String(++scrolls)})</script>`;

/**
 * A positioned card whose overlay (`inset: 0`, a green border) and badge (`bottom: 0`, red) are
 * laid out against the card itself. The card's own `translate` transition is the page's.
 */
const POSITIONED = `<!doctype html><body style="margin:0">
<div style="height:2000px"></div>
<div id="card" style="position:relative;width:200px;height:900px;background:rgb(0,0,255);transition:translate 10s linear">
  <div style="position:absolute;inset:0;border:10px solid rgb(0,160,0)"></div>
  <div style="position:absolute;left:0;bottom:0;width:40px;height:40px;background:rgb(255,0,0)"></div>
</div>
<div style="height:1000px"></div>${COUNT_SCROLLS}</body>`;

/**
 * A static card whose overlay and badge have no positioned ancestor: they are laid out against
 * the initial containing block, at the top of the page, far from the card. A translate on the
 * card — or on `<html>` — would make it their containing block and pull them onto the card.
 */
const STATIC = `<!doctype html><body style="margin:0">
<div style="height:2000px"></div>
<div id="card" style="width:200px;height:900px;background:rgb(0,0,255)">
  <div style="position:absolute;inset:0;background:rgb(255,0,0)"></div>
  <div style="position:absolute;left:0;bottom:0;width:40px;height:40px;background:rgb(255,0,0)"></div>
</div>
${COUNT_SCROLLS}</body>`;

/**
 * A static card whose `::before` bar (`position: absolute`, `top: 0`, full width, red) has no
 * positioned ancestor: it is laid out against the initial containing block, at the top of the
 * page. A translate on the card would make the card its containing block and draw it on top.
 */
const STATIC_PSEUDO_BAR = `<!doctype html><head><style>
#card::before{content:"";position:absolute;top:0;left:0;width:100%;height:40px;background:rgb(255,0,0)}
</style></head><body style="margin:0">
<div style="height:2000px"></div>
<div id="card" style="width:200px;height:900px;background:rgb(0,0,255)"></div>
<div style="height:1000px"></div>${COUNT_SCROLLS}</body>`;

/**
 * A positioned card (no stacking context of its own) with a red `::before` glow at
 * `z-index: -1`. The glow paints in the page's stacking context, beneath the card's background;
 * a translate would make the card a stacking context and paint the glow over its background.
 */
const NEGATIVE_Z_GLOW = `<!doctype html><head><style>
#card::before{content:"";position:absolute;inset:-10px;z-index:-1;background:rgb(255,0,0)}
</style></head><body style="margin:0">
<div style="height:2000px"></div>
<div id="card" style="position:relative;width:200px;height:900px;background:rgb(0,0,255)"></div>
<div style="height:1000px"></div>${COUNT_SCROLLS}</body>`;

/**
 * The control: a positioned card whose `::before` bar is laid out against the card itself, so a
 * translate on the card changes nothing and the card is shifted, not scrolled to.
 */
const POSITIONED_PSEUDO_BAR = STATIC_PSEUDO_BAR.replace(
  'id="card" style="',
  'id="card" style="position:relative;',
);

/** A positioned card whose background is attached to the viewport, which a transform undoes. */
const FIXED_BACKGROUND = `<!doctype html><body style="margin:0">
<div style="height:2000px"></div>
<div id="card" style="position:relative;width:200px;height:900px;background:linear-gradient(rgb(0,0,255),rgb(0,160,0)) fixed"></div>
<div style="height:1000px"></div>${COUNT_SCROLLS}</body>`;

let browser: Browser;
let context: BrowserContext;
let scratch: Page;

beforeAll(async () => {
  browser = await webkit.launch();
  context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: 1,
  });
  scratch = await context.newPage();
});

afterAll(async () => {
  await browser?.close();
});

async function loadCard(page: Page, html: string) {
  await page.setContent(html);
  await page.evaluate(() => {
    (globalThis as unknown as Record<string, unknown>).__s = [
      document.getElementById('card'),
    ];
  });
}

async function openCard(html: string): Promise<Page> {
  const page = await context.newPage();
  await loadCard(page, html);
  return page;
}

async function reloadCard(page: Page, html: string) {
  await page.goto('about:blank');
  await loadCard(page, html);
}

/** Everything a region grab must leave as it found it. */
function pageState(page: Page) {
  return page.evaluate(() => ({
    scrollX: window.scrollX,
    scrollY: window.scrollY,
    scrolls: document.body.dataset.scrolls ?? null,
    styles: Array.from(document.querySelectorAll('*')).map((el) =>
      el.getAttribute('style'),
    ),
    animations: document.getAnimations().length,
    leftovers: Object.keys(globalThis).filter(
      (key) => key.startsWith('__s_') || key.startsWith('__crystalCapture_'),
    ),
  }));
}

function grab(page: Page, invoke: NativeInvoke = captureSessionInvoke(page)) {
  const host = createWebViewCaptureHost(invoke, 'region', async () => null, {
    raster: scratchPageRaster(scratch),
  });
  return host.captureVisualRegion({
    stateKey: '__s',
    index: 0,
    layer: {
      rect: { x: 0, y: 2000, width: 200, height: 900 },
    } as DomLayer,
    documentRect: { x: 0, y: 2000, width: 200, height: 900 },
    backgroundOnly: false,
    extent: VIEWPORT,
    timeoutMs: DEFAULT_CAPTURE_LIMITS.maxEvaluateMs,
  });
}

describe('webview visual region sessions', () => {
  it('leaves the next extraction viewport in place after restoring native region styles', async () => {
    const page = await context.newPage();
    try {
      await page.setContent(
        '<body style="margin:0"><canvas width="80" height="80"></canvas><div style="height:2000px"></div></body>',
      );
      const before = await pageState(page);
      const host = createWebViewCaptureHost(
        captureSessionInvoke(page),
        'handoff',
        async () => null,
        { raster: scratchPageRaster(scratch) },
      );
      const result = await extractPageLayers(host, {
        limits: DEFAULT_CAPTURE_LIMITS,
        nextViewport: { x: 0, y: 600 },
      });
      expect(result.layerTree.assets).toHaveLength(1);
      expect(await pageState(page)).toEqual({ ...before, scrollY: 600 });
    } finally {
      await page.close();
    }
  });

  it('preserves the positioned region pixels and isolates repeated tiled grabs', async () => {
    const page = await openCard(POSITIONED);
    const before = await pageState(page);
    const invoke = captureSessionInvoke(page);
    const host = createWebViewCaptureHost(invoke, 'regions', async () => null, {
      raster: scratchPageRaster(scratch),
    });
    const request = {
      stateKey: '__s',
      index: 0,
      layer: { rect: { x: 0, y: 2000, width: 200, height: 900 } } as DomLayer,
      documentRect: { x: 0, y: 2000, width: 200, height: 900 },
      backgroundOnly: false,
      extent: VIEWPORT,
      timeoutMs: DEFAULT_CAPTURE_LIMITS.maxEvaluateMs,
    };
    const standalone = await host.captureVisualRegion(request);
    expect(standalone).toBeTruthy();
    const { width, height, at } = await pngPixels(scratch, standalone!);
    expect({ width, height }).toEqual({ width: 200, height: 900 });
    // The overlay's border runs round the whole card, across both tiles…
    expect(at(100, 5)).toEqual(GREEN);
    expect(at(5, 450)).toEqual(GREEN);
    expect(at(195, 700)).toEqual(GREEN);
    expect(at(100, 895)).toEqual(GREEN);
    // …the card shows through it, and the badge sits on the card's own bottom edge.
    expect(at(100, 300)).toEqual(BLUE);
    expect(at(100, 750)).toEqual(BLUE);
    expect(at(25, 875)).toEqual(RED);
    expect(at(25, 855)).toEqual(BLUE);
    // The page never scrolled, and every style is back — with no transition started by it.
    expect(await pageState(page)).toEqual(before);
    expect(before).toMatchObject({ scrollY: 0, scrolls: null, animations: 0 });
    const session = host.createVisualRegionSession!();
    try {
      for (let index = 0; index < 8; index++) {
        expect(await session.capture(request)).toBe(standalone);
        expect((await pageState(page)).scrollY).toBe(before.scrollY);
        expect(
          await page
            .locator('body > div')
            .first()
            .evaluate((el) => getComputedStyle(el).visibility),
        ).toBe('hidden');
      }
    } finally {
      await session.dispose();
    }
    await session.dispose();
    expect(await pageState(page)).toEqual(before);
    await expect(session.capture(request)).rejects.toThrow('disposed');
    await page.close();
  });

  it('restores a failed or cancelled session after each snapshot rejection', async () => {
    const page = await openCard(POSITIONED);
    try {
      const failures = ['snapshot failed', 'capture cancelled'];
      for (const [index, message] of failures.entries()) {
        if (index > 0) await reloadCard(page, POSITIONED);
        const before = await pageState(page);
        const invokePage = captureSessionInvoke(page);
        const host = createWebViewCaptureHost(
          async (command, args) => {
            if (command === 'capture_session_snapshot')
              throw new Error(message);
            return invokePage(command, args);
          },
          'regions',
          async () => null,
          { raster: scratchPageRaster(scratch) },
        );
        const session = host.createVisualRegionSession!();
        try {
          await expect(
            session.capture({
              stateKey: '__s',
              index: 0,
              layer: {
                rect: { x: 0, y: 2000, width: 200, height: 900 },
              } as DomLayer,
              documentRect: { x: 0, y: 2000, width: 200, height: 900 },
              backgroundOnly: false,
              extent: VIEWPORT,
              timeoutMs: DEFAULT_CAPTURE_LIMITS.maxEvaluateMs,
            }),
          ).rejects.toThrow(message);
        } finally {
          await session.dispose();
        }
        expect(await pageState(page)).toEqual(before);
      }
    } finally {
      await page.close();
    }
  });
});

describe('webview region grabs below the fold', () => {
  it('keeps out what is laid out against the page, not against the region', async () => {
    const page = await openCard(STATIC);
    const before = await pageState(page);
    const dataUrl = await grab(page);
    expect(dataUrl).toBeTruthy();
    const { at } = await pngPixels(scratch, dataUrl!);
    // The overlay and the badge belong to the top of the page; none of the card is red.
    for (const [x, y] of [
      [100, 5],
      [100, 450],
      [5, 590],
      [100, 610],
      [25, 875],
      [190, 895],
    ] as const)
      expect(at(x, y), `(${x}, ${y})`).toEqual(BLUE);
    const after = await pageState(page);
    // Such a region cannot be moved under the viewport without moving those elements onto it,
    // so it is scrolled to instead — and the scroll put back.
    expect({ ...after, scrolls: null }).toEqual(before);
    await page.close();
  });

  it('puts the page back when a tile fails or the session goes away mid-grab', async () => {
    for (const failure of ['empty', 'closed'] as const) {
      const page = await openCard(POSITIONED);
      const before = await pageState(page);
      const native = captureSessionInvoke(page);
      let snapshots = 0;
      const invoke: NativeInvoke = async (command, args) => {
        if (command === 'capture_session_snapshot' && ++snapshots === 2) {
          // Native answers '' past its deadline, and rejects once the session has closed.
          if (failure === 'empty') return '';
          throw 'capture-session-closed';
        }
        return native(command, args);
      };
      if (failure === 'empty')
        await expect(grab(page, invoke)).resolves.toBeNull();
      else
        await expect(grab(page, invoke)).rejects.toBe('capture-session-closed');
      expect(snapshots, failure).toBe(2);
      expect(await pageState(page), failure).toEqual(before);
      await page.close();
    }
  });
  it('keeps the pseudo-element bar only when it belongs to the captured region', async () => {
    const page = await openCard(STATIC_PSEUDO_BAR);
    try {
      {
        const before = await pageState(page);
        const dataUrl = await grab(page);
        expect(dataUrl).toBeTruthy();
        const { at } = await pngPixels(scratch, dataUrl!);
        // The bar belongs to the top of the page; the card's own top edge is blue, in both tiles.
        for (const [x, y] of [
          [100, 5],
          [5, 30],
          [195, 30],
          [100, 610],
          [100, 640],
        ] as const)
          expect(at(x, y), `(${x}, ${y})`).toEqual(BLUE);
        const after = await pageState(page);
        // The shift was refused: the region was scrolled to, and the scroll put back.
        expect(after.scrolls).not.toBeNull();
        expect({ ...after, scrolls: null }).toEqual(before);
      }

      await reloadCard(page, POSITIONED_PSEUDO_BAR);
      {
        const before = await pageState(page);
        const dataUrl = await grab(page);
        expect(dataUrl).toBeTruthy();
        const { at } = await pngPixels(scratch, dataUrl!);
        expect(at(100, 5)).toEqual(RED);
        expect(at(100, 45)).toEqual(BLUE);
        expect(at(100, 610)).toEqual(BLUE);
        expect(await pageState(page)).toEqual(before);
        expect(before.scrolls).toBeNull();
      }
    } finally {
      await page.close();
    }
  });

  it('scrolls to a region with a negative z-index glow, which stays beneath its background', async () => {
    const page = await openCard(NEGATIVE_Z_GLOW);
    const before = await pageState(page);
    const dataUrl = await grab(page);
    expect(dataUrl).toBeTruthy();
    const { at } = await pngPixels(scratch, dataUrl!);
    for (const [x, y] of [
      [100, 5],
      [100, 450],
      [5, 590],
      [100, 610],
      [190, 895],
    ] as const)
      expect(at(x, y), `(${x}, ${y})`).toEqual(BLUE);
    const after = await pageState(page);
    expect(after.scrolls).not.toBeNull();
    expect({ ...after, scrolls: null }).toEqual(before);
    await page.close();
  });

  it('scrolls to a region with a fixed background instead of shifting it', async () => {
    const page = await openCard(FIXED_BACKGROUND);
    const before = await pageState(page);
    expect(await grab(page)).toBeTruthy();
    const after = await pageState(page);
    expect(after.scrolls).not.toBeNull();
    expect({ ...after, scrolls: null }).toEqual(before);
    await page.close();
  });

  it('scrolls and restores instantly on a page with smooth scrolling', async () => {
    const page = await openCard(
      STATIC.replace(
        '<body',
        '<style>html{scroll-behavior:smooth}</style><body',
      ),
    );
    await page.evaluate(() => scrollTo({ top: 300, behavior: 'instant' }));
    const before = await pageState(page);
    expect(before.scrollY).toBe(300);
    const dataUrl = await grab(page);
    // The scroll is exactly back the moment the grab answers, before anything else can wait…
    const after = await pageState(page);
    expect(after.scrolls).not.toBeNull();
    expect({ ...after, scrolls: null }).toEqual({ ...before, scrolls: null });
    // …and both tiles were photographed where the scroll landed, not mid-animation.
    expect(dataUrl).toBeTruthy();
    const { at } = await pngPixels(scratch, dataUrl!);
    expect(at(100, 300)).toEqual(BLUE);
    expect(at(100, 750)).toEqual(BLUE);
    await page.close();
  });
});
