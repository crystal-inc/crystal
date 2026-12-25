import { afterAll, describe, expect, it } from 'vitest';
import { captureDomSnapshot, type DomLayer } from '../src/dom-snapshot';
import type { Page } from 'playwright';
import { closeBrowser, evaluateClosure, newPage, openPage } from './_chromium';
import { closeWebKit, newWebKitPage, openWebKitPage } from './_webkit';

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
    expect(snap.layers.some((l) => l.text?.characters === 'overlay')).toBe(
      false,
    );
  });

  it('captures a sub-element relative to its own box', async () => {
    const page = await openPage(HTML);
    await page.evaluate(() => {
      (globalThis as Record<string, unknown>).__root =
        document.getElementById('card');
    });
    const snap = await evaluateClosure(page, captureDomSnapshot, {
      ...base,
      rootKey: '__root',
    });
    expect(snap.width).toBe(200);
    expect(snap.height).toBe(120);
    const root = snap.layers.find((l) => l.parent === -1)!;
    expect(root.rect).toMatchObject({ x: 0, y: 0, width: 200, height: 120 });
    const button = snap.layers.find(
      (l) =>
        l.name.toLowerCase().includes('button') || l.text?.characters === 'Go',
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

const red = (style = '', width = 50, height = 50) =>
  `<div style="width:${width}px;height:${height}px;background:#f00;${style}"></div>`;
const RED_ABSOLUTE = red('position:absolute;left:0;top:0');
const RED_FIXED = red('position:fixed;left:0;top:0');
/** Layouts by what the browser shows of their red box; the page is 800×600. */
const CLIPPED_LAYOUTS: Record<string, [visible: string, html: string]> = {
  'a collapsed panel': [
    'nothing',
    `<div style="display:flex"><div style="width:0;height:40px;overflow:hidden;flex-shrink:0"><div style="display:flex">${red('flex-shrink:0')}</div></div></div>`,
  ],
  'in-flow content of a clipped box': [
    '30x20',
    `<div style="width:30px;height:20px;overflow:hidden">${red()}</div>`,
  ],
  'an absolute child of a positioned clipped box without height': [
    'nothing',
    `<div style="position:relative;height:0;overflow:hidden">${RED_ABSOLUTE}</div>`,
  ],
  'a fixed child of a transformed clipped box': [
    '50x20',
    `<div style="transform:translate(0,0);height:20px;overflow:hidden">${RED_FIXED}</div>`,
  ],
  'an absolute child held outside a clipped box without height': [
    '50x50',
    `<div style="position:relative;height:100px"><div style="height:0;overflow:hidden">${RED_ABSOLUTE}</div></div>`,
  ],
  'an absolute child held outside two clipped boxes': [
    '50x50',
    `<div style="position:relative;height:100px"><div style="height:20px;overflow:hidden"><div style="height:10px;overflow:hidden">${RED_ABSOLUTE}</div></div></div>`,
  ],
  'an absolute child whose holder clips too': [
    '50x30',
    `<div style="position:relative;height:30px;overflow:hidden"><div style="height:20px;overflow:hidden">${RED_ABSOLUTE}</div></div>`,
  ],
  'the content of an absolute box without a size of its own': [
    '50x50',
    `<div style="position:relative;height:100px"><div style="height:20px;overflow:hidden"><div style="position:absolute;left:0;top:0;width:0;height:0">${red()}</div></div></div>`,
  ],
  'an absolute child that cannot leave the stacking context of a clipped box': [
    '50x50',
    `<div style="position:relative;height:100px"><div style="height:20px;overflow:hidden;isolation:isolate">${RED_ABSOLUTE}</div></div>`,
  ],
  'a fixed child of a clipped stacking context without height': [
    '50x50',
    `<div style="position:relative;z-index:1;height:0;overflow:hidden">${RED_FIXED}</div>`,
  ],
  'clipped content beside words for screen readers held outside': [
    '30x20',
    `<div style="position:relative;height:100px"><div style="width:30px;height:20px;overflow:hidden;isolation:isolate">${red()}<span style="position:absolute;left:200px;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)">Next slide</span></div></div>`,
  ],
  'a floated child of an inline link': [
    '50x50',
    `<a style="overflow:hidden">${red('float:left')}</a>`,
  ],
  'an absolute child of an inline link': [
    '50x50',
    `<div style="position:relative"><a style="overflow:hidden">${RED_ABSOLUTE}</a></div>`,
  ],
  'the content of a table row': [
    '50x50',
    `<table cellspacing="0"><tr style="overflow:hidden"><td style="padding:0"><div style="width:20px;height:20px">${red()}</div></td></tr></table>`,
  ],
  'content past a body whose overflow is the page’s': [
    '50x50',
    `<style>body{height:20px;overflow-x:hidden}</style>${red()}`,
  ],
  'content past the open axis of a box without height': [
    '50x50',
    `<div style="height:0;overflow-x:clip">${red()}</div>`,
  ],
  'content past both axes of a box that clips one': [
    '30x50',
    `<div style="width:30px;height:20px;overflow-x:clip">${red()}</div>`,
  ],
  'content past both axes of a box that clips one, in a transformed page': [
    '50x20',
    `<div style="transform:translate(0,0)"><div style="width:30px;height:20px;overflow-y:clip">${red()}</div></div>`,
  ],
  'content past the clipped axis alone': [
    '30x50',
    `<div style="width:30px;height:60px;overflow-x:clip">${red()}</div>`,
  ],
};

/** The size of the area a page paints red. */
async function visibleRed(page: Page): Promise<string> {
  const png = (await page.screenshot()).toString('base64');
  return page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes]));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d')!;
    context.drawImage(bitmap, 0, 0);
    const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
    const xs: number[] = [];
    const ys: number[] = [];
    for (let at = 0; at < data.length; at += 4)
      if (data[at]! > 200 && data[at + 1]! < 60 && data[at + 2]! < 60) {
        xs.push((at / 4) % bitmap.width);
        ys.push(Math.floor(at / 4 / bitmap.width));
      }
    if (!xs.length) return 'nothing';
    const extent = (values: number[]) =>
      values.reduce((a, b) => Math.max(a, b)) -
      values.reduce((a, b) => Math.min(a, b)) +
      1;
    return `${extent(xs)}x${extent(ys)}`;
  }, png);
}

/** The size of the red layer left by the clips of the frames around it. */
function importedRed(layers: DomLayer[]): string {
  const layer = layers.find((l) => l.backgroundColor === 'rgb(255, 0, 0)');
  if (!layer) return 'nothing';
  let { x: left, y: top } = layer.rect;
  let right = left + layer.rect.width;
  let bottom = top + layer.rect.height;
  for (let at = layer.parent; at >= 0; at = layers[at]!.parent) {
    const { clipsContent, rect } = layers[at]!;
    if (!clipsContent) continue;
    left = Math.max(left, rect.x);
    top = Math.max(top, rect.y);
    right = Math.min(right, rect.x + rect.width);
    bottom = Math.min(bottom, rect.y + rect.height);
  }
  return right > left && bottom > top
    ? `${right - left}x${bottom - top}`
    : 'nothing';
}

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
    expect(layerNamed(snap.layers, 'infinite')!.radius).toEqual([
      22, 22, 22, 22,
    ]);
    // CSS scales every radius by one factor until no side is overfull: 50 / (80 + 0) here.
    expect(layerNamed(snap.layers, 'tall')!.radius).toEqual([50, 50, 0, 0]);
    // Radii that already fit stay exactly as authored.
    expect(layerNamed(snap.layers, 'plain')!.radius).toEqual([12, 4, 0, 8]);
    for (const layer of snap.layers)
      expect(layer.radius.every((value) => Number.isFinite(value))).toBe(true);
  });

  it('keeps visible content and skips closed disclosure and hidden panel contents', async () => {
    const page = await open(`<body style="margin:0">
      <details id="contact" style="position:relative">
        <summary>Contact us</summary>
        <div id="card" style="position:absolute;top:24px;left:0;width:300px;height:84px;border-radius:16px;background:#fff;box-shadow:0 8px 24px rgba(0,0,0,.2)">
          <p>hello@crystal.design</p>
        </div>
      </details>
      <details id="faq" open><summary>Open question</summary><p>Visible answer</p></details>
      <div id="panel" style="content-visibility:hidden;width:300px;height:80px;background:#eee">
        <div id="hiddenCard" style="width:200px;height:40px;background:#f00"><p>Skipped copy</p></div>
      </div>
      <div id="found" hidden="until-found">
        <div id="foundCard" style="width:200px;height:40px;background:#f00"><p>Until found copy</p></div>
      </div>
      <div id="shown" style="width:200px;height:40px;background:#00f"><p>Shown copy</p></div>
    </body>`);
    const snap = await evaluateClosure(page, captureDomSnapshot, base);
    const texts = snap.layers.flatMap((layer) => layer.text?.characters ?? []);

    expect(texts).toContain('Contact us');
    expect(texts.some((text) => text.includes('hello@crystal.design'))).toBe(
      false,
    );
    expect(layerNamed(snap.layers, 'card')).toBeUndefined();
    expect(texts).toContain('Visible answer');

    expect(texts).toContain('Shown copy');
    expect(texts).not.toContain('Skipped copy');
    expect(layerNamed(snap.layers, 'hiddenCard')).toBeUndefined();
    // The box carrying content-visibility still paints its own background.
    expect(layerNamed(snap.layers, 'panel')).toBeDefined();

    // Both engines resolve hidden="until-found" to a box whose contents are hidden.
    expect(texts).not.toContain('Until found copy');
    expect(layerNamed(snap.layers, 'foundCard')).toBeUndefined();
  });

  it('draws a text field as its frame and its text, never as pixels', async () => {
    const page = await openPage(`<body style="margin:0">
      <input id="email" type="email" placeholder="Email address" style="width:240px;height:40px;padding:0 12px;border:1px solid rgb(0,0,255);border-radius:8px;background:rgb(250,250,250);font:16px Arial;color:rgb(10,10,10)">
      <input id="name" value="Ada Lovelace" style="width:240px;height:40px;font:16px Arial">
      <input id="secret" type="password" value="hunter2" style="width:240px;height:40px;font:16px Arial">
      <textarea id="note" style="width:240px;height:80px;font:14px Arial">Line one</textarea>
      <style>#email::placeholder{color:rgb(150,150,150)}</style>
      <input id="agree" type="checkbox">
    </body>`);
    const snap = await evaluateClosure(page, captureDomSnapshot, base);
    const text = (chars: string) =>
      snap.layers.find(
        (l) => l.kind === 'text' && l.text?.characters === chars,
      );
    // no text field is a picture any more; a checkbox still is (the system draws it)
    expect(
      snap.layers.filter(
        (l) => l.rasterReason === 'Form control imported as pixels',
      ),
    ).toHaveLength(1);
    const placeholder = text('Email address');
    expect(placeholder?.text?.color).toBe('rgb(150, 150, 150)');
    expect(placeholder?.text?.fontSize).toBe(16);
    // the text sits inside the field's padding, centred on its line
    const frame = snap.layers.find(
      (l) => l.kind !== 'text' && l.backgroundColor === 'rgb(250, 250, 250)',
    );
    expect(frame).toBeTruthy();
    expect(frame!.kind).not.toBe('image');
    expect(placeholder!.rect.x).toBeCloseTo(frame!.rect.x + 13, 0);
    expect(placeholder!.rect.y + placeholder!.rect.height / 2).toBeCloseTo(
      frame!.rect.y + frame!.rect.height / 2,
      0,
    );
    expect(text('Ada Lovelace')?.text?.color).toBe('rgb(0, 0, 0)');
    expect(text('•••••••')).toBeTruthy();
    expect(text('hunter2')).toBeUndefined();
    expect(text('Line one')).toBeTruthy();
  });

  it('keeps the alignment a text field gives its text', async () => {
    const page = await openPage(`<body style="margin:0">
      <input value="420" style="width:80px;height:24px;font:12px Arial;text-align:right">
      <input value="Centre" style="width:80px;height:24px;font:12px Arial;text-align:center">
      <input value="End" style="width:80px;height:24px;font:12px Arial;text-align:end">
      <input value="Start" style="width:80px;height:24px;font:12px Arial">
    </body>`);
    const snap = await evaluateClosure(page, captureDomSnapshot, base);
    const align = (chars: string) =>
      snap.layers.find((l) => l.kind === 'text' && l.text?.characters === chars)
        ?.text?.textAlign ?? 'left';
    expect(['420', 'Centre', 'End', 'Start'].map(align)).toEqual([
      'right',
      'center',
      'right',
      'left',
    ]);
  });

  it('shows as much of a clipped layout as the browser does', async () => {
    const page = await open('');
    const browser: Record<string, string> = {};
    const imported: Record<string, string> = {};
    const expected: Record<string, string> = {};
    for (const [name, [visible, html]] of Object.entries(CLIPPED_LAYOUTS)) {
      await page.setContent(
        `<!doctype html><style>body{margin:0}</style>${html}`,
      );
      expected[name] = visible;
      browser[name] = await visibleRed(page);
      const snap = await evaluateClosure(page, captureDomSnapshot, base);
      imported[name] = importedRed(snap.layers);
    }
    expect(browser).toEqual(expected);
    expect(imported).toEqual(expected);
  });

  it('keeps the clip of a box that paints nothing itself', async () => {
    // A collapsed overflow box (width 0) hides what it holds; a hidden one
    // still cuts its visible content to its own box.
    const page = await openPage(`<body style="margin:0">
      <div style="display:flex">
        <div style="width:0;height:40px;overflow:hidden;flex-shrink:0">
          <div style="display:flex"><div id="collapsed" style="width:30px;height:30px;flex-shrink:0;background:#f00"></div></div>
        </div>
      </div>
      <div style="visibility:hidden;width:40px;height:40px;overflow:hidden">
        <div id="hidden" style="visibility:visible;width:80px;height:80px;background:#00f"></div>
      </div>
    </body>`);
    const snap = await evaluateClosure(page, captureDomSnapshot, base);
    const clipAbove = (color: string) => {
      let layer = snap.layers.find(
        (l) => l.backgroundColor === color && l.kind === 'frame',
      );
      while (layer && layer.parent >= 0) {
        layer = snap.layers[layer.parent];
        if (layer?.clipsContent) return layer.rect.width;
      }
      return null;
    };
    expect([clipAbove('rgb(255, 0, 0)'), clipAbove('rgb(0, 0, 255)')]).toEqual([
      0, 40,
    ]);
  });
});

const SVG_DOCUMENT = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120" viewBox="0 0 240 120">
  <rect width="240" height="120" fill="#1d4ed8"/>
  <circle cx="60" cy="60" r="40" fill="#ffffff"/>
</svg>`;

describe.each([
  ['chromium', newPage],
  ['webkit', newWebKitPage],
] as const)(
  'captureDomSnapshot of a bare SVG document (%s)',
  (_engine, open) => {
    it('captures the document element as one SVG layer', async () => {
      const page = await open();
      await page.goto(
        `data:image/svg+xml;charset=utf-8,${encodeURIComponent(SVG_DOCUMENT)}`,
      );
      const snap = await evaluateClosure(page, captureDomSnapshot, base);
      const root = snap.layers.find((layer) => layer.parent === -1)!;
      expect(root.kind).toBe('svg');
      expect(root.svg).toContain('<circle');
      expect(root.rect).toMatchObject({ width: 240, height: 120 });
    });
  },
);
