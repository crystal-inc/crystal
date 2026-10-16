import { afterAll, describe, expect, it } from 'vitest';
import { captureDomSnapshot, type DomLayer } from '../src/dom-snapshot';
import type { Page } from 'playwright';
import { closeBrowser, evaluateClosure, openPage } from './_chromium';
import { closeWebKit, openWebKitPage } from './_webkit';

const base = {
  maxNodes: 1000,
  maxHeight: 20_000,
  maxDepth: 64,
  maxSnapshotBytes: 5_000_000,
  stateKey: '__t',
};
const HTML = `<body style="margin:0">
  <div style="height:300px"></div>
  <section id="card" style="margin-left:40px;width:200px;height:120px;background:rgb(255,0,0)">
    <button style="margin:10px;width:80px;height:30px">Go</button>
  </section>
  <div data-crystal-capture-ignore style="position:fixed;inset:0"><b>overlay</b></div>
</body>`;

afterAll(async () => {
  await closeBrowser();
  await closeWebKit();
});

describe('captureDomSnapshot', () => {
  it('captures from body by default and skips ignored subtrees', async () => {
    const page = await openPage(HTML);
    const snap = await evaluateClosure(page, captureDomSnapshot, base);
    expect(snap.width).toBe(800);
    expect(snap.layers.some((l) => l.text?.characters === 'overlay')).toBe(false);
  });

  it('captures a sub-element relative to its own box', async () => {
    const page = await openPage(HTML);
    await page.evaluate(() => {
      (globalThis as Record<string, unknown>).__root = document.getElementById('card');
    });
    const snap = await evaluateClosure(page, captureDomSnapshot, { ...base, rootKey: '__root' });
    expect(snap.width).toBe(200);
    expect(snap.height).toBe(120);
    const root = snap.layers.find((l) => l.parent === -1)!;
    expect(root.rect).toMatchObject({ x: 0, y: 0, width: 200, height: 120 });
    const button = snap.layers.find(
      (l) => l.name.toLowerCase().includes('button') || l.text?.characters === 'Go',
    );
    expect(button!.rect.x).toBeGreaterThanOrEqual(10);
    expect(button!.rect.y).toBeLessThan(120);
    // Text runs are measured from glyph ranges, not element boxes; same origin.
    const label = snap.layers.find((l) => l.text?.characters === 'Go')!;
    expect(label.rect.x).toBeGreaterThanOrEqual(10);
    expect(label.rect.y).toBeGreaterThanOrEqual(10);
    expect(label.rect.y).toBeLessThan(120);
  });

  it('rejects a detached root instead of capturing the body', async () => {
    const page = await openPage(HTML);
    await page.evaluate(() => {
      const el = document.getElementById('card')!;
      el.remove();
      (globalThis as Record<string, unknown>).__root = el;
    });
    await expect(
      evaluateClosure(page, captureDomSnapshot, { ...base, rootKey: '__root' }),
    ).rejects.toThrow('CRYSTAL_CAPTURE_ROOT_DETACHED');
  });
});

/** Both engines a capture runs in: the server's Chromium and the native app's WebKit. */
const ENGINES: [string, (html: string) => Promise<Page>][] = [
  ['chromium', openPage],
  ['webkit', openWebKitPage],
];

describe.each(ENGINES)('captureDomSnapshot (%s)', (_engine, open) => {
  const layerNamed = (layers: DomLayer[], name: string) =>
    layers.find((layer) => layer.name === name);

  it('resolves corner radii to the finite values CSS paints', async () => {
    const page = await open(`<body style="margin:0">
      <div id="pill" style="width:148px;height:44px;border-radius:9999px;background:#000"></div>
      <div id="infinite" style="width:148px;height:44px;border-radius:calc(infinity * 1px);background:#000"></div>
      <div id="tall" style="width:100px;height:50px;border-radius:80px 80px 0 0;background:#000"></div>
      <div id="plain" style="width:100px;height:50px;border-radius:12px 4px 0 8px;background:#000"></div>
    </body>`);
    const snap = await evaluateClosure(page, captureDomSnapshot, base);
    // A pill and Tailwind's `rounded-full` (33554400 in Chromium, f32 max in WebKit) both
    // paint as a capsule of half the short side.
    expect(layerNamed(snap.layers, 'pill')!.radius).toEqual([22, 22, 22, 22]);
    expect(layerNamed(snap.layers, 'infinite')!.radius).toEqual([22, 22, 22, 22]);
    // CSS scales every radius by one factor until no side is overfull: 50 / (80 + 0) here.
    expect(layerNamed(snap.layers, 'tall')!.radius).toEqual([50, 50, 0, 0]);
    // Radii that already fit stay exactly as authored.
    expect(layerNamed(snap.layers, 'plain')!.radius).toEqual([12, 4, 0, 8]);
    for (const layer of snap.layers)
      expect(layer.radius.every((value) => Number.isFinite(value))).toBe(true);
  });

  it('skips the content of a closed details element and keeps its summary', async () => {
    const page = await open(`<body style="margin:0">
      <details id="contact" style="position:relative">
        <summary>Contact us</summary>
        <div id="card" style="position:absolute;top:24px;left:0;width:300px;height:84px;border-radius:16px;background:#fff;box-shadow:0 8px 24px rgba(0,0,0,.2)">
          <p>hello@crystal.design</p>
        </div>
      </details>
      <details id="faq" open><summary>Open question</summary><p>Visible answer</p></details>
    </body>`);
    const snap = await evaluateClosure(page, captureDomSnapshot, base);
    const texts = snap.layers.flatMap((layer) => layer.text?.characters ?? []);
    expect(texts).toContain('Contact us');
    expect(texts.some((text) => text.includes('hello@crystal.design'))).toBe(false);
    expect(layerNamed(snap.layers, 'card')).toBeUndefined();
    // An open disclosure keeps its content.
    expect(texts).toContain('Visible answer');
  });

  it('skips content under an author content-visibility: hidden box', async () => {
    const page = await open(`<body style="margin:0">
      <div id="panel" style="content-visibility:hidden;width:300px;height:80px;background:#eee">
        <div id="hiddenCard" style="width:200px;height:40px;background:#f00"><p>Skipped copy</p></div>
      </div>
      <div id="shown" style="width:200px;height:40px;background:#00f"><p>Shown copy</p></div>
    </body>`);
    const snap = await evaluateClosure(page, captureDomSnapshot, base);
    const texts = snap.layers.flatMap((layer) => layer.text?.characters ?? []);
    expect(texts).toContain('Shown copy');
    expect(texts).not.toContain('Skipped copy');
    expect(layerNamed(snap.layers, 'hiddenCard')).toBeUndefined();
    // The box carrying content-visibility still paints its own background.
    expect(layerNamed(snap.layers, 'panel')).toBeDefined();
  });

  // MEASURED (Playwright Chromium + WebKit, 2026-10-16): both engines support
  // `until-found` — the element computes `display: block; content-visibility: hidden`, so
  // `display` alone would let its content through and only `checkVisibility` drops it.
  it('skips the content of a hidden="until-found" element', async () => {
    const page = await open(`<body style="margin:0">
      <div id="found" hidden="until-found">
        <div id="foundCard" style="width:200px;height:40px;background:#f00"><p>Until found copy</p></div>
      </div>
      <div id="shown" style="width:200px;height:40px;background:#00f"><p>Shown copy</p></div>
    </body>`);
    const snap = await evaluateClosure(page, captureDomSnapshot, base);
    const texts = snap.layers.flatMap((layer) => layer.text?.characters ?? []);
    expect(texts).toContain('Shown copy');
    expect(texts).not.toContain('Until found copy');
    expect(layerNamed(snap.layers, 'foundCard')).toBeUndefined();
  });
});
