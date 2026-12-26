import { readFile } from 'node:fs/promises';
import { webkit, type Browser, type Page } from 'playwright';
import type { WebImportLayerNode } from '@repo/api-contracts';
import { afterAll, afterEach, expect, it } from 'vitest';
import { capturePage, DEFAULT_CAPTURE_LIMITS, extractPageLayers } from '../src';
import { captureDomSnapshot } from '../src/dom-snapshot';
import { closeBrowser, evaluateClosure, newPage } from './_chromium';
import { playwrightTestHost } from './_playwrightHost';

let page: Page | undefined;
let webkitBrowser: Browser | undefined;
afterEach(async () => {
  await page?.close();
});
afterAll(async () => {
  await closeBrowser();
  await webkitBrowser?.close();
});

/** The last opaque captured box at a point, in Crystal's tree paint order. */
function topBox(node: WebImportLayerNode, x: number, y: number): string | null {
  x -= node.rect.x;
  y -= node.rect.y;
  const inside =
    x >= 0 && y >= 0 && x < node.rect.width && y < node.rect.height;
  if (node.kind === 'frame' && node.clipsContent && !inside) return null;
  let result =
    inside &&
    node.fills.some((fill) => fill.type === 'solid' && fill.color.a === 1)
      ? node.name
      : null;
  if (node.kind === 'frame')
    for (const child of node.children) result = topBox(child, x, y) ?? result;
  return result;
}

function headerCaseBatches<T>(variants: readonly T[]) {
  // Keep the existing per-test deadline while amortizing browser context setup.
  const variantsPerPage = 4;
  return (['chromium', 'webkit'] as const).flatMap((browser) =>
    Array.from(
      { length: Math.ceil(variants.length / variantsPerPage) },
      (_, index) => {
        const first = index * variantsPerPage;
        const entries = variants.slice(first, first + variantsPerPage);
        return {
          browser,
          first: first + 1,
          last: first + entries.length,
          entries,
        };
      },
    ),
  );
}

async function headerFixturePage(browser: 'chromium' | 'webkit') {
  const viewport = { width: 800, height: 600 };
  page =
    browser === 'webkit'
      ? await (webkitBrowser ??= await webkit.launch()).newPage({ viewport })
      : await newPage(viewport);
  const html = await readFile(
    new URL('./fixtures/pages/nested-fixed-header.html', import.meta.url),
    'utf8',
  );
  return { page, html };
}

async function verifyHeaderPaint(
  page: Page,
  expected: string,
  variant: string,
) {
  // The source browser supplies an independent stacking-order oracle.
  expect
    .soft(
      await page.evaluate(() => document.elementFromPoint(100, 20)?.id),
      `source paint order: ${variant}`,
    )
    .toBe(expected);
  const result = await capturePage(playwrightTestHost(page), {
    viewport: { width: 800, height: 600, pixelRatio: 1, fullHeight: true },
  });
  expect
    .soft(
      topBox(result.layerTree.root, 100, 20),
      `captured paint order: ${variant}`,
    )
    .toBe(expected);
}

const cases = [
  { style: '', expected: 'floating-nav' },
  { style: 'position:relative;z-index:auto', expected: 'floating-nav' },
  { style: 'overflow:hidden', expected: 'floating-nav' },
  { style: 'background:yellow', expected: 'floating-nav' },
  { style: 'isolation:isolate', expected: 'content' },
  { style: 'opacity:0.8', expected: 'content' },
  { style: 'transform:translateZ(0)', expected: 'content' },
  { style: 'position:relative;z-index:0', expected: 'content' },
  { style: 'contain:paint', expected: 'content' },
  { style: 'filter:blur(0px)', expected: 'content' },
  { style: 'will-change:transform', expected: 'content' },
  { style: 'content-visibility:auto', expected: 'content' },
  { style: 'will-change:isolation', expected: 'content' },
  { style: 'will-change:mix-blend-mode', expected: 'content' },
  { style: 'will-change:contain', expected: 'content' },
  { style: 'position:relative;will-change:z-index', expected: 'content' },
  {
    style: 'will-change:z-index',
    expected: 'floating-nav',
    webkitExpected: 'content',
  },
  { style: 'container-type:inline-size', expected: 'floating-nav' },
  { style: 'view-transition-name:sample', expected: 'content' },
  { style: 'view-transition-name:none', expected: 'floating-nav' },
];
it.each(headerCaseBatches(cases))(
  '$browser keeps nested fixed headers in their CSS stacking contexts ($first–$last)',
  async ({ browser, entries }) => {
    const { page, html } = await headerFixturePage(browser);
    for (const [index, entry] of entries.entries()) {
      // Navigation discards capture globals and DOM from the previous variant.
      if (index > 0) await page.goto('about:blank');
      await page.setContent(html);
      await page
        .locator('#shell')
        .evaluate(
          (element, value) => element.setAttribute('style', value),
          entry.style,
        );
      const expected =
        browser === 'webkit'
          ? (entry.webkitExpected ?? entry.expected)
          : entry.expected;
      await verifyHeaderPaint(page, expected, entry.style || 'unstyled shell');
    }
  },
);

const compositeCases = [
  { scenario: 'preserve-3d', expected: 'content' },
  { scenario: 'retained opacity animation', expected: 'content' },
  { scenario: 'paint-only animation', expected: 'floating-nav' },
  { scenario: 'retained WAAPI opacity animation', expected: 'content' },
  { scenario: 'WAAPI paint-only animation', expected: 'floating-nav' },
  { scenario: 'flex item through display:contents', expected: 'content' },
  {
    scenario: 'transform on non-replaced inline wrapper',
    expected: 'floating-nav',
  },
  { scenario: 'transform on inline-block wrapper', expected: 'content' },
  {
    scenario: 'inline will-change transform',
    expected: 'floating-nav',
    webkitExpected: 'content',
  },
  {
    scenario: 'inline will-change perspective',
    expected: 'floating-nav',
    webkitExpected: 'content',
  },
  {
    scenario: 'inline will-change rotate',
    expected: 'floating-nav',
    webkitExpected: 'content',
  },
  { scenario: 'inline will-change transform positioned', expected: 'content' },
  {
    scenario: 'inline will-change perspective positioned',
    expected: 'content',
  },
];
it.each(headerCaseBatches(compositeCases))(
  '$browser preserves the source header paint order with composite styles ($first–$last)',
  async ({ browser, entries }) => {
    const { page, html } = await headerFixturePage(browser);
    for (const [index, entry] of entries.entries()) {
      if (index > 0) await page.goto('about:blank');
      await page.setContent(html);
      const { scenario } = entry;
      await page.addStyleTag({
        content: `
          @keyframes retained-opacity { from { opacity: 1 } to { opacity: 1 } }
          @keyframes paint-only { from { background-color: yellow } to { background-color: yellow } }
        `,
      });
      await page.locator('#shell').evaluate((element, variant) => {
        const shell = element as HTMLElement;
        if (variant === 'preserve-3d')
          shell.style.transformStyle = 'preserve-3d';
        else if (variant.startsWith('transform on ')) {
          shell.style.display = variant.includes('inline-block')
            ? 'inline-block'
            : 'inline';
          shell.style.transform = 'translateX(0)';
          // A nonzero inline box must be retained so it can expose false contexts.
          shell.prepend('Shell text');
        } else if (variant.startsWith('inline will-change ')) {
          shell.style.display = 'inline';
          shell.style.willChange = variant
            .slice('inline will-change '.length)
            .replace(' positioned', '');
          if (variant.endsWith(' positioned'))
            shell.style.position = 'relative';
          shell.prepend('Shell text');
        } else if (variant === 'flex item through display:contents') {
          shell.style.zIndex = '0';
          const flex = document.createElement('div');
          flex.style.display = 'flex';
          const contents = document.createElement('div');
          contents.style.display = 'contents';
          shell.before(flex);
          flex.append(contents);
          contents.append(shell);
        } else if (variant.includes('WAAPI')) {
          shell
            .animate(
              variant === 'retained WAAPI opacity animation'
                ? { opacity: [0.5, 1] }
                : { backgroundColor: ['yellow', 'yellow'] },
              { duration: 1000, fill: 'forwards' },
            )
            .finish();
        } else {
          const name =
            variant === 'retained opacity animation'
              ? 'retained-opacity'
              : 'paint-only';
          shell.style.animation = `${name} 1s both paused`;
          // Keep a finished animation at an identity endpoint with its fill active.
          shell.getAnimations()[0]!.finish();
        }
      }, scenario);
      const expected =
        browser === 'webkit'
          ? (entry.webkitExpected ?? entry.expected)
          : entry.expected;
      await verifyHeaderPaint(page, expected, scenario);
    }
  },
);

it.each(
  ['chromium', 'webkit'].flatMap((browser) =>
    ['paused', 'finished'].flatMap((playState) =>
      [false, true].map((csp) => ({ browser, playState, csp })),
    ),
  ),
)(
  '$browser preserves the header boundary of an already-finished negative-delay CSS animation ($playState, CSP:$csp)',
  async ({ browser, playState, csp }) => {
    page =
      browser === 'webkit'
        ? await (webkitBrowser ??= await webkit.launch()).newPage({
            viewport: { width: 800, height: 600 },
          })
        : await newPage({ width: 800, height: 600 });
    await page.setContent(
      await readFile(
        new URL('./fixtures/pages/nested-fixed-header.html', import.meta.url),
        'utf8',
      ),
    );
    await page.addStyleTag({
      content:
        '@keyframes retained-opacity { from { opacity:1 } to { opacity:1 } } #shell { animation:retained-opacity 1s -2s both paused }',
    });
    await page.locator('#shell').evaluate((element, playState) => {
      if (playState === 'finished') element.getAnimations()[0]!.finish();
    }, playState);
    if (csp)
      await page.evaluate(() => {
        const meta = document.createElement('meta');
        meta.httpEquiv = 'Content-Security-Policy';
        meta.content = "style-src 'none'";
        document.head.append(meta);
      });
    const original = await page.content();
    const expected = await page.evaluate(
      () => document.elementFromPoint(100, 20)?.id,
    );
    expect(['floating-nav', 'content']).toContain(expected);
    const result = await extractPageLayers(playwrightTestHost(page), {
      limits: DEFAULT_CAPTURE_LIMITS,
      pageHeight: 600,
    });
    expect(topBox(result.layerTree.root, 100, 20)).toBe(expected);
    expect(await page.content()).toBe(original);
    expect(await page.locator('iframe').count()).toBe(0);
  },
);

it('keeps a selected root as the paint boundary for its fixed descendants', async () => {
  page = await newPage({ width: 800, height: 600 });
  await page.setContent(
    await readFile(
      new URL('./fixtures/pages/nested-fixed-header.html', import.meta.url),
      'utf8',
    ),
  );
  const result = await capturePage(playwrightTestHost(page), {
    viewport: { width: 800, height: 600, pixelRatio: 1, fullHeight: true },
    root: { selector: 'body > #shell' },
  });
  expect(result.layerTree.root.name).toBe('shell');
  expect(topBox(result.layerTree.root, 100, 20)).toBe('floating-nav');
});

it.each(['chromium', 'webkit'])(
  '%s restores the source after engine paint probes, including under a restrictive style CSP',
  async (browser) => {
    page =
      browser === 'webkit'
        ? await (webkitBrowser ??= await webkit.launch()).newPage({
            viewport: { width: 800, height: 600 },
          })
        : await newPage({ width: 800, height: 600 });
    await page.setContent(`<style>
    html { color:rgb(10,20,30) }
    html:has(iframe) { color:rgb(200,100,50) }
    .shell { will-change:z-index; height:30px }
    .header { position:fixed; top:0; width:800px; height:30px; z-index:999 }
  </style>${Array.from({ length: 20 }, (_, index) => `<div class="shell" id="shell-${index}"><div class="header">Header</div></div>`).join('')}`);
    await page.evaluate(() => {
      const meta = document.createElement('meta');
      meta.httpEquiv = 'Content-Security-Policy';
      meta.content = "style-src 'none'";
      document.head.append(meta);
      const counts = { frames: 0 };
      Object.assign(window, { probeCounts: counts });
      new MutationObserver((records) => {
        for (const record of records)
          for (const node of record.addedNodes)
            if (node instanceof HTMLIFrameElement) counts.frames++;
      }).observe(document.documentElement, { childList: true });
    });
    const original = await page.content();
    const snapshot = await evaluateClosure(page, captureDomSnapshot, {
      maxNodes: 200,
      maxHeight: 600,
      maxDepth: 20,
      maxSnapshotBytes: 1_000_000,
      stateKey: '__probe_cleanup',
    });
    expect(
      snapshot.layers
        .filter((layer) => layer.text?.characters === 'Header')
        .map((layer) => layer.text?.color),
    ).toEqual(Array.from({ length: 20 }, () => 'rgb(10, 20, 30)'));
    expect(await page.content()).toBe(original);
    expect(await page.locator('iframe').count()).toBe(0);
    expect(
      await page.evaluate(
        () =>
          (window as unknown as { probeCounts: { frames: number } }).probeCounts
            .frames,
      ),
    ).toBe(1);
  },
);

const box = (id: string, color: string, style: string, content = '') =>
  `<div id="${id}" style="background:${color};${style}">${content}</div>`;
const covered = (child: string, cover: string) =>
  `<div style="position:relative;z-index:0;height:100px">
    <div><div style="height:10px;overflow:hidden">
      ${box('child', '#f00', `position:absolute;left:0;top:0;width:200px;height:60px;${child}`)}
    </div></div>
    ${box('cover', '#00f', `width:200px;height:60px;${cover}`)}
  </div>`;
/** Pages of opaque boxes around a clip that does not apply to one of them. */
const SPARED_LAYOUTS: Record<string, string> = {
  'an absolute box over a later plain one': covered('', ''),
  'an absolute box under a later positioned one': covered(
    '',
    'position:relative',
  ),
  'an absolute box over a positioned one of lower z-index': covered(
    'z-index:2',
    'position:relative;z-index:1',
  ),
  'an absolute box under everything': covered('z-index:-1', ''),
  'a page wrapper with a backdrop under its content': `
    <div style="overflow-x:hidden;min-height:600px">
      ${box('backdrop', '#00f', 'position:absolute;left:0;top:0;width:800px;height:400px')}
      ${box('main', '#ff0', 'position:relative;z-index:10;width:300px;height:100px')}
    </div>`,
  'a card whose media reaches past the clip, under its label': `
    <article style="position:relative;width:200px;height:200px">
      <div style="overflow:hidden;height:100px">
        ${box('media', '#f00', 'position:absolute;inset:0')}
        ${box('label', '#0f0', 'position:relative;width:100px;height:40px')}
      </div>
    </article>`,
  'an absolute header under a later positioned hero': `
    <div style="overflow-x:hidden">
      ${box('header', '#f00', 'position:absolute;left:0;top:0;width:100%;height:60px')}
      ${box('hero', '#0f0', 'position:relative;height:300px')}
    </div>`,
  'a backdrop that starts above its clip, under an earlier nav': `
    <header>${box('nav', '#0f0', 'position:relative;z-index:10;height:40px')}</header>
    <main style="overflow:hidden;min-height:536px">
      ${box('sky', '#00f', 'position:absolute;left:0;top:0;width:800px;height:400px')}
      ${box('content', '#ff0', 'position:relative;z-index:10;height:40px')}
    </main>`,
  'a fixed button outside a section that hides a larger shape': `
    ${box('before', '#ddd', 'height:100px')}
    <section style="position:relative;z-index:1;overflow:hidden;height:200px">
      ${box('shape', '#00f', 'position:absolute;left:100px;top:-50px;width:300px;height:300px')}
      ${box('button', '#f00', 'position:fixed;left:700px;top:500px;width:50px;height:50px')}
    </section>
    ${box('after', '#ccc', 'height:300px')}`,
  'an absolute box outside a translucent clip': `
    <div style="position:relative;height:200px">
      <div style="width:100px;height:50px;overflow:hidden;opacity:0.9">
        ${box('wide', '#00f', 'width:300px;height:100px')}
        ${box('badge', '#f00', 'position:absolute;left:80px;top:30px;width:50px;height:50px')}
      </div>
    </div>`,
};
it.each(['chromium', 'webkit'] as const)(
  '%s paints a box its surrounding clip spares where the browser does',
  async (browser) => {
    ({ page } = await headerFixturePage(browser));
    const wrong: Record<string, string[]> = {};
    for (const [layout, html] of Object.entries(SPARED_LAYOUTS)) {
      await page.goto('about:blank');
      await page.setContent(
        `<!doctype html><style>body { margin: 0 }</style>${html}`,
      );
      const points = await page.evaluate(() =>
        Array.from({ length: 80 * 60 }, (_, index) => {
          const x = (index % 80) * 10 + 5;
          const y = Math.floor(index / 80) * 10 + 5;
          const top = document.elementsFromPoint(x, y).find(({ id }) => id);
          return { x, y, id: top?.id ?? 'Web page' };
        }),
      );
      const { layerTree } = await extractPageLayers(playwrightTestHost(page), {
        limits: DEFAULT_CAPTURE_LIMITS,
        pageHeight: 600,
      });
      // Each mismatch once, however many points show it.
      wrong[layout] = [
        ...new Set(
          points.flatMap(({ x, y, id }) => {
            const captured = topBox(layerTree.root, x, y);
            return captured === id ? [] : [`${captured} instead of ${id}`];
          }),
        ),
      ];
    }
    expect(wrong).toEqual(
      Object.fromEntries(Object.keys(SPARED_LAYOUTS).map((name) => [name, []])),
    );
  },
);

it('keeps a clip when the box it spares lies under what the clip holds', async () => {
  page = await newPage({ width: 800, height: 600 });
  await page.setContent(`<!doctype html><style>body { margin: 0 }</style>
    <article style="position:relative;width:200px;height:200px">
      <div style="overflow:hidden;height:100px">
        ${box('media', '#f00', 'position:absolute;inset:0')}
        ${box('label', '#0f0', 'position:relative;width:300px;height:40px')}
      </div>
    </article>`);
  const { layerTree } = await extractPageLayers(playwrightTestHost(page), {
    limits: DEFAULT_CAPTURE_LIMITS,
    pageHeight: 600,
  });
  const top = (x: number, y: number) => topBox(layerTree.root, x, y);
  expect([top(50, 20), top(50, 80), top(250, 20)]).toEqual([
    'label',
    'media',
    'Web page',
  ]);
});
