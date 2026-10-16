import { webkit, type Browser, type BrowserContext, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_CAPTURE_LIMITS, type DomLayer } from '../../src';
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

async function openCard(html: string): Promise<Page> {
  const page = await context.newPage();
  await page.setContent(html);
  await page.evaluate(() => {
    (globalThis as unknown as Record<string, unknown>).__s = [
      document.getElementById('card'),
    ];
  });
  return page;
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
    leftovers: Object.keys(globalThis).filter((key) => key.startsWith('__s_')),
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

describe('webview region grabs below the fold', () => {
  it('photographs a positioned region as it is laid out, without scrolling the page', async () => {
    const page = await openCard(POSITIONED);
    const before = await pageState(page);
    const dataUrl = await grab(page);
    expect(dataUrl).toBeTruthy();
    const { width, height, at } = await pngPixels(scratch, dataUrl!);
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
    await page.close();
  });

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
      if (failure === 'empty') await expect(grab(page, invoke)).resolves.toBeNull();
      else await expect(grab(page, invoke)).rejects.toBe('capture-session-closed');
      expect(snapshots, failure).toBe(2);
      expect(await pageState(page), failure).toEqual(before);
      await page.close();
    }
  });
});
