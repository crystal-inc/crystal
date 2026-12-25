import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize } from 'node:path';
import type { Page } from 'playwright';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type {
  WebImportLayerNode,
  WebImportLayerTree,
} from '@repo/api-contracts';
import {
  capturePage,
  preparePageCapture,
  CaptureRootNotFoundError,
  CaptureTimeoutError,
  DEFAULT_CAPTURE_LIMITS,
  type CaptureHost,
  type CapturePageOptions,
} from '../src';
import {
  observeCaptureResources,
  type CaptureResources,
} from './_captureResources';
import { closeBrowser, newPage } from './_chromium';
import { playwrightTestHost } from './_playwrightHost';

const FIXTURES = join(__dirname, 'fixtures');
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};
const V: CapturePageOptions['viewport'] = {
  width: 800,
  height: 600,
  pixelRatio: 1,
  fullHeight: true,
};

let server: Server;
let origin = '';
const opened: { page: Page; resources: CaptureResources }[] = [];

beforeAll(async () => {
  server = createServer((request, response) => {
    const path = normalize(
      decodeURIComponent(new URL(request.url ?? '/', 'http://x').pathname),
    );
    if (path === '/pixel.png') {
      response.writeHead(200, { 'content-type': 'image/png' });
      response.end(PNG);
      return;
    }
    readFile(join(FIXTURES, path)).then(
      (body) => {
        response.writeHead(200, {
          'content-type': TYPES[extname(path)] ?? 'application/octet-stream',
        });
        response.end(body);
      },
      () => {
        response.writeHead(404);
        response.end();
      },
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  for (const { page, resources } of opened.splice(0)) {
    resources.dispose();
    await page.close();
  }
});

afterAll(async () => {
  await closeBrowser();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

/** A fresh load of a fixture, observed the way the server host observes its page. */
async function open(
  fixture: string,
  overrides?: Partial<CaptureHost>,
): Promise<{ page: Page; host: CaptureHost }> {
  const page = await newPage({ width: V.width, height: V.height });
  const resources = await observeCaptureResources(page, DEFAULT_CAPTURE_LIMITS);
  opened.push({ page, resources });
  await page.goto(`${origin}/pages/${fixture}`, {
    waitUntil: 'domcontentloaded',
  });
  return { page, host: playwrightTestHost(page, resources, overrides) };
}

function walk(
  tree: WebImportLayerTree,
): { node: WebImportLayerNode; x: number; y: number }[] {
  const out: { node: WebImportLayerNode; x: number; y: number }[] = [];
  const visit = (node: WebImportLayerNode, x: number, y: number) => {
    const at = { x: x + node.rect.x, y: y + node.rect.y };
    out.push({ node, ...at });
    if (node.kind === 'frame')
      for (const child of node.children) visit(child, at.x, at.y);
  };
  visit(tree.root, 0, 0);
  return out;
}

const textRuns = (tree: WebImportLayerTree) =>
  walk(tree).flatMap(({ node }) => (node.kind === 'text' ? [node.text] : []));

describe('capturePage', () => {
  it('keeps the end of a long finite page, fixed and sticky geometry and a late image in one tree', async () => {
    const { page, host } = await open('region-root.html');
    await page.setContent(`
      <style>
        body { margin: 0 }
        section { height: 12500px }
        #top { position: fixed; top: 0; left: 0; width: 100%; height: 24px }
        #outline { position: sticky; top: 24px; height: 20px; background: white }
        #last { height: 20px; margin: 0 }
      </style>
      <header id="top"><a href="#last">Jump to the end</a></header>
      <main>
        <section><aside id="outline">Outline</aside></section>
        <section>Middle chapter</section>
        <section></section>
        <section>
          <h2 id="last">Final chapter</h2>
          <img id="late-image" loading="lazy" src="${origin}/pixel.png" width="32" height="32">
        </section>
      </main>
    `);
    const finalChapterTop = await page
      .locator('#last')
      .evaluate((element) => element.getBoundingClientRect().top + scrollY);
    const result = await capturePage(host, {
      viewport: V,
      probeControls: false,
    });
    const rows = walk(result.layerTree);
    expect(result.layerTree.root.rect.height).toBe(50_000);
    expect(result.metrics.pageHeight).toBe(50_000);
    expect(result.warnings.map((warning) => warning.code)).not.toContain(
      'PAGE_TRUNCATED',
    );
    expect(rows.find(({ node }) => node.interaction?.domId === 'last')?.y).toBe(
      finalChapterTop,
    );
    expect(textRuns(result.layerTree).map((text) => text.characters)).toContain(
      'Final chapter',
    );
    expect(
      rows.filter(({ node }) => node.interaction?.domId === 'top'),
    ).toEqual([
      expect.objectContaining({
        y: 0,
        node: expect.objectContaining({
          interaction: expect.objectContaining({
            position: expect.objectContaining({ kind: 'fixed' }),
          }),
        }),
      }),
    ]);
    expect(
      rows.find(({ node }) => node.interaction?.domId === 'outline')?.node
        .interaction?.position,
    ).toMatchObject({ kind: 'sticky' });
    const lateImage = rows.find(
      ({ node }) => node.interaction?.domId === 'late-image',
    )?.node;
    expect(lateImage?.kind).toBe('image');
    expect(result.layerTree.assets).toContainEqual(
      expect.objectContaining({
        id: lateImage?.kind === 'image' ? lateImage.assetId : undefined,
      }),
    );
    expect(await page.evaluate(() => scrollY)).toBe(0);
  });

  it('retains local virtualized content without waiting for offscreen lazy images', async () => {
    const { page, host } = await open('offscreen-lazy.html');
    expect(
      await page
        .locator('img')
        .evaluate((image: HTMLImageElement) => image.complete),
    ).toBe(false);
    const result = await capturePage(host, {
      viewport: V,
      limits: { maxEvaluateMs: 1_200, maxCaptureMs: 8_000 },
    });
    const texts = walk(result.layerTree)
      .filter(({ node }) => node.kind === 'text')
      .map(({ node }) => (node.kind === 'text' ? node.text.characters : ''));
    expect(texts).toContain('Card 2');
    expect(
      result.warnings.filter((warning) =>
        /readiness|prepare visual capture/i.test(warning.message),
      ),
    ).toEqual([]);
    expect(
      await page.evaluate(() => document.getElementById('cards')!.scrollLeft),
    ).toBe(0);
  });
  it('keeps a label drawn in the system face as the one line the browser drew', async () => {
    // A system face is no web font: the capture cannot read its bytes, so the
    // editor draws the text in another face. What the browser measured — one
    // line, at its width — is what the tree must carry.
    const { host } = await open('system-face.html');
    const r = await capturePage(host, { viewport: V });
    const lines = (characters: string) =>
      walk(r.layerTree).filter(
        ({ node }) =>
          node.kind === 'text' && node.text.characters === characters,
      );
    for (const label of ['Log in to Crystal', 'Log in', '⌘K'])
      expect(lines(label)).toHaveLength(1);
    expect(r.layerTree.fonts ?? []).toEqual([]);
  });
  it('keeps a region the page paints itself as one image of its box', async () => {
    // A canvas (and a video, a frame) draws pixels no element describes: it is
    // one image of its measured box, holding what it painted.
    const { page, host } = await open('system-face.html');
    const r = await capturePage(
      {
        ...host,
        captureVisualRegion: async ({ documentRect }) =>
          `data:image/png;base64,${(await page.screenshot({ clip: documentRect, omitBackground: true })).toString('base64')}`,
      },
      { viewport: V },
    );
    const painted = walk(r.layerTree).filter(
      ({ node }) => node.kind === 'image' && node.name === 'paint',
    );
    expect(painted).toHaveLength(1);
    const { node, x, y } = painted[0]!;
    expect({ x, y, width: node.rect.width, height: node.rect.height }).toEqual({
      x: 400,
      y: 40,
      width: 120,
      height: 80,
    });
    const assetId = node.kind === 'image' ? node.assetId : '';
    expect(assetId).not.toMatch(/^missing:/);
    expect(r.layerTree.assets.some((asset) => asset.id === assetId)).toBe(true);
  });
  it('embeds the page webfont and rewrites fontFamily', async () => {
    const { host } = await open('webfont.html');
    const r = await capturePage(host, { viewport: V });
    expect(r.layerTree.fonts?.map((f) => f.family)).toContain('Satoshi');
    expect(r.layerTree.fonts?.[0]?.dataUrl).toMatch(/^data:font\/ttf;base64,/);
    expect(textRuns(r.layerTree).length).toBeGreaterThan(0);
    expect(
      textRuns(r.layerTree).every((t) => !t.fontFamily.includes(',')),
    ).toBe(true);
    expect(r.metrics).toMatchObject({
      fonts: r.layerTree.fonts?.length,
      pageHeight: 600,
    });
  });

  it('loads lazy images through the full-height scroll pass', async () => {
    const { host } = await open('lazy.html');
    const r = await capturePage(host, { viewport: V });
    const image = walk(r.layerTree).find(
      ({ node }) => node.kind === 'image',
    )?.node;
    expect(
      image?.kind === 'image' &&
        r.layerTree.assets.some((a) => a.id === image.assetId),
    ).toBe(true);
    expect(r.metrics.pageHeight).toBeGreaterThan(4000);
  });

  it('captures fixed headers at the top even when the page was scrolled', async () => {
    const { page, host } = await open('fixed-header.html');
    await page.evaluate(() => scrollTo(0, 600));
    const r = await capturePage(host, { viewport: V });
    const header = walk(r.layerTree).find(
      ({ node }) =>
        node.kind === 'text' && node.text.characters.includes('Fixed header'),
    );
    expect(header).toBeDefined();
    expect(header!.y).toBeLessThan(50);
  });

  it('retains a native scroll region without extending the document', async () => {
    const { host } = await open('scroll-region.html');
    const height = await host.evaluate(
      () => document.documentElement.scrollHeight,
      undefined,
    );
    const r = await capturePage(host, { viewport: V });
    const scrolls = walk(r.layerTree).filter(
      ({ node }) => node.interaction?.scrollContainer,
    );
    expect(scrolls).toHaveLength(1);
    expect(
      scrolls[0]!.node.interaction!.scrollContainer!.stops.length,
    ).toBeGreaterThan(1);
    expect(r.layerTree.root.rect.height).toBe(height);
    expect(
      walk(r.layerTree).some(({ node }) => node.name.includes(' · scroll ')),
    ).toBe(false);
  });

  it('captures a standalone SVG file, which has no body, as one vector layer', async () => {
    const { host } = await open('logo.svg');
    const r = await capturePage(host, { viewport: V });
    const vectors = walk(r.layerTree).filter(({ node }) => node.kind === 'svg');
    expect(vectors).toHaveLength(1);
    expect(vectors[0]!.node.rect).toMatchObject({ width: 240, height: 120 });
  });

  it('captures only the element root.selector names', async () => {
    const { host } = await open('webfont.html');
    const r = await capturePage(host, {
      viewport: V,
      root: { selector: 'main > section:nth-of-type(2)' },
    });
    expect(r.layerTree.root.rect).toMatchObject({ width: 320, height: 140 });
    const text = textRuns(r.layerTree)
      .map((t) => t.characters)
      .join(' ');
    expect(text).toContain('The second section');
    expect(text).not.toContain('The third section');
  });

  describe('an element capture is rooted at the picked element itself', () => {
    it('gives an element that paints no box of its own a transparent, unclipped root', async () => {
      const { host } = await open('element-root.html');
      const r = await capturePage(host, {
        viewport: V,
        root: { selector: 'body > div' },
      });
      const root = r.layerTree.root;
      expect(root.kind).toBe('frame');
      expect(root.fills).toEqual([]);
      expect(root.kind === 'frame' && root.clipsContent).toBe(false);
      expect(textRuns(r.layerTree).map((t) => t.characters)).toEqual([
        'Shown inside a hidden box',
      ]);
    });
  });

  it('embeds the weight a page asks for and says when the page synthesizes it', async () => {
    const { host } = await open('synthetic-weight.html');
    const r = await capturePage(host, { viewport: V });
    const runs = textRuns(r.layerTree).filter((t) => t.characters.trim());
    // Every heading keeps the weight the page asked for, set in a real instance of the face:
    // Crystal cannot paint a synthesized bold, and the face's own wght axis covers 600.
    const families = [
      'Declared 600',
      'Ranged 600',
      'Pinned 600',
      'Unsynthesized 600',
    ];
    expect(new Set(runs.map((t) => `${t.fontFamily} ${t.fontWeight}`))).toEqual(
      new Set(families),
    );
    expect(
      new Set(r.layerTree.fonts?.map((f) => `${f.family} ${f.weight}`)),
    ).toEqual(new Set(families));
    // Chromium reads an undeclared range from the font, so only the face pinned to 400 is faked;
    // the page forbids faking the other one.
    const synthesized = r.warnings.filter((w) =>
      w.message.includes('synthesize'),
    );
    expect(synthesized).toHaveLength(1);
    expect(synthesized[0]).toMatchObject({
      code: 'STYLE_UNSUPPORTED',
      path: ['Pinned'],
    });
    expect(synthesized[0]!.message).toContain('up to weight 400');
    expect(synthesized[0]!.message).toContain('600');
  });

  it('warns about a face with no declared weight on an engine that fakes its bold', async () => {
    const { host } = await open('synthetic-weight.html', {
      fontFaceAutoWeight: 'normal',
    });
    const r = await capturePage(host, { viewport: V });
    const paths = r.warnings
      .filter((w) => w.message.includes('synthesize'))
      .map((w) => w.path?.[0]);
    expect(paths.sort()).toEqual(['Declared', 'Pinned']);
  });

  it('throws CaptureRootNotFoundError for a selector that matches nothing', async () => {
    const { host } = await open('webfont.html');
    await expect(
      capturePage(host, { viewport: V, root: { selector: 'main > aside' } }),
    ).rejects.toBeInstanceOf(CaptureRootNotFoundError);
  });

  it('never touches the page when the signal is already aborted', async () => {
    const { host } = await open('webfont.html');
    let calls = 0;
    const counted: CaptureHost = {
      ...host,
      evaluate: (fn, arg) => {
        calls += 1;
        return host.evaluate(fn, arg);
      },
    };
    const reason = new Error('cancelled');
    await expect(
      capturePage(counted, { viewport: V, signal: AbortSignal.abort(reason) }),
    ).rejects.toBe(reason);
    expect(calls).toBe(0);
  });

  it('degrades a host whose readLoadedAsset rejects to a missing font with a warning', async () => {
    const { host } = await open('webfont.html', {
      readLoadedAsset: () =>
        Promise.reject(new Error('host broke its contract')),
    });
    const r = await capturePage(host, { viewport: V });
    expect(r.layerTree.fonts).toBeUndefined();
    expect(
      r.warnings.some(
        (w) => w.code === 'EXTRACTOR_PARTIAL' && w.path?.[0] === 'Satoshi',
      ),
    ).toBe(true);
  });

  it('degrades the fonts step on its own timeout instead of failing the capture', async () => {
    const maxEvaluateMs = 1_500;
    const { host } = await open('webfont.html', {
      readLoadedAsset: (_url, kind) =>
        kind === 'Font' ? new Promise<never>(() => {}) : Promise.resolve(null),
    });
    let fontsStepStarted = 0;
    const timed: CaptureHost = {
      ...host,
      readStyleSheets: () => {
        fontsStepStarted = Date.now();
        return host.readStyleSheets();
      },
    };
    const r = await capturePage(timed, {
      viewport: V,
      limits: { maxEvaluateMs, maxSourceFontCaptureMs: maxEvaluateMs },
    });
    expect(Date.now() - fontsStepStarted).toBeLessThan(maxEvaluateMs + 1_000);
    expect(r.layerTree.fonts).toBeUndefined();
    expect(
      textRuns(r.layerTree).every((t) => t.fontFamily.includes('Satoshi')),
    ).toBe(true);
    expect(
      r.warnings.some(
        (w) =>
          w.code === 'EXTRACTOR_PARTIAL' &&
          w.message.includes('Source font capture'),
      ),
    ).toBe(true);
  });

  it('keeps editable text when pre-raster font metadata times out without reading the page again', async () => {
    const { host } = await open('webfont.html');
    let metadataReads = 0;
    const timed: CaptureHost = {
      ...host,
      evaluate: (fn, arg) => {
        if (
          arg &&
          typeof arg === 'object' &&
          'maxFaces' in arg &&
          'families' in arg
        ) {
          metadataReads++;
          return Promise.reject(
            new CaptureTimeoutError('font metadata timed out'),
          );
        }
        return host.evaluate(fn, arg);
      },
    };
    const result = await capturePage(timed, { viewport: V });
    expect(metadataReads).toBe(1);
    expect(result.layerTree.fonts).toBeUndefined();
    expect(
      textRuns(result.layerTree).every((text) =>
        text.fontFamily.includes('Satoshi'),
      ),
    ).toBe(true);
    expect(
      result.warnings.some(
        (warning) =>
          warning.code === 'EXTRACTOR_PARTIAL' &&
          warning.message.includes('Source font metadata'),
      ),
    ).toBe(true);
  });

  it('gives up preparing a page that never settles and still captures with a warning', async () => {
    const { host } = await open('never-settles.html');
    const r = await capturePage(host, {
      viewport: V,
      limits: { maxCaptureMs: 15_000, maxEvaluateMs: 3_000 },
    });
    expect(r.warnings.some((w) => w.code === 'EXTRACTOR_PARTIAL')).toBe(true);
    expect(textRuns(r.layerTree).length).toBeGreaterThan(0);
  });

  it('captures the page as it stands when the prepare step outlives its deadline', async () => {
    const { host } = await open('webfont.html');
    const hung: CaptureHost = {
      ...host,
      // The readiness closure is the one call that receives a `budgetMs`; it never answers.
      evaluate: (fn, arg) =>
        arg && typeof arg === 'object' && 'budgetMs' in arg
          ? new Promise<never>(() => {})
          : host.evaluate(fn, arg),
    };
    const r = await capturePage(hung, {
      viewport: V,
      limits: { maxEvaluateMs: 1_000 },
    });
    expect(
      r.warnings.some(
        (w) =>
          w.code === 'EXTRACTOR_PARTIAL' &&
          w.message.includes('"prepare visual capture"'),
      ),
    ).toBe(true);
    expect(textRuns(r.layerTree).length).toBeGreaterThan(0);
    expect(r.metrics.pageHeight).toBe(600);
  });

  it('refuses to report a full page when neither readiness nor its height can be read', async () => {
    const { host } = await open('region-root.html');
    const timed: CaptureHost = {
      ...host,
      evaluate: (fn, arg) =>
        (arg && typeof arg === 'object' && 'budgetMs' in arg) ||
        (arg === undefined && /^\(\)\s*=>\s*Math\.max\(/.test(fn.toString()))
          ? Promise.reject(
              new CaptureTimeoutError('read page height timed out'),
            )
          : host.evaluate(fn, arg),
    };
    await expect(capturePage(timed, { viewport: V })).rejects.toThrow(
      'read page height timed out',
    );
  });

  it('keeps the CSS family and warns when a font cannot be normalized', async () => {
    const { host } = await open('webfont.html', {
      normalizeFont: async () => null,
    });
    const r = await capturePage(host, { viewport: V });
    expect(r.layerTree.fonts).toBeUndefined();
    expect(
      textRuns(r.layerTree).some((t) => t.fontFamily.includes('Satoshi')),
    ).toBe(true);
    expect(
      r.warnings.some(
        (w) => w.code === 'EXTRACTOR_PARTIAL' && w.path?.[0] === 'Satoshi',
      ),
    ).toBe(true);
  });
});

describe('capturePage: font jobs', () => {
  it('stops the font jobs it handed the host when the font step outlives its budget', async () => {
    const signals: (AbortSignal | undefined)[] = [];
    const { host } = await open('webfont.html', {
      normalizeFont: (_bytes, _request, options) => {
        signals.push(options?.signal);
        return new Promise(() => {});
      },
    });
    const r = await capturePage(host, {
      viewport: V,
      limits: { maxSourceFontCaptureMs: 2_000 },
    });
    expect(
      r.warnings.some((w) =>
        w.message.includes('Source font capture exceeded'),
      ),
    ).toBe(true);
    expect(signals.length).toBeGreaterThan(0);
    expect(signals.every((signal) => signal?.aborted)).toBe(true);
  });
});

describe('preparePageCapture', () => {
  const PILL = { selector: 'body > nav > a' };
  const CARD = { selector: 'body > section > article' };
  /** Frames that would paint a square: no radius, a visible fill. */
  const squareFilledFrames = (tree: WebImportLayerTree) =>
    walk(tree).filter(
      ({ node }) =>
        node.kind === 'frame' &&
        (Array.isArray(node.cornerRadius)
          ? node.cornerRadius.every((r) => r === 0)
          : !node.cornerRadius) &&
        node.fills?.some((fill) => fill.type !== 'solid' || fill.color.a > 0),
    );

  /** A capture's answer without its wall-clock time. */
  const answer = ({
    layerTree,
    warnings,
    metrics,
  }: Awaited<ReturnType<typeof capturePage>>) => ({
    layerTree,
    warnings,
    metrics: { ...metrics, elapsedMs: 0 },
  });
  const fresh = async (root: { selector: string }) =>
    answer(
      await capturePage((await open('element-root.html')).host, {
        viewport: V,
        root,
      }),
    );

  it('captures each root as a fresh element capture of the same page does, as often as asked', async () => {
    const prepared = await preparePageCapture(
      (await open('element-root.html')).host,
      {
        viewport: V,
      },
    );
    const pill = answer(await prepared.captureRoot(PILL));
    const card = answer(await prepared.captureRoot(CARD));
    const pillAgain = answer(await prepared.captureRoot(PILL));
    const freshPill = await fresh(PILL);
    expect(pill).toEqual(freshPill);
    const pillRoot = freshPill.layerTree.root;
    expect(pillRoot.kind).toBe('frame');
    expect(pillRoot.cornerRadius).toEqual([22, 22, 22, 22]);
    expect(pillRoot.fills).toEqual([
      {
        type: 'solid',
        color: { r: 11 / 255, g: 11 / 255, b: 11 / 255, a: 1 },
      },
    ]);
    expect(pillRoot.effects).toEqual([
      expect.objectContaining({ type: 'drop-shadow' }),
    ]);
    expect(pillRoot.kind === 'frame' && pillRoot.clipsContent).toBe(false);
    expect(textRuns(freshPill.layerTree).map((t) => t.characters)).toEqual([
      'Join the waitlist',
    ]);
    expect(squareFilledFrames(freshPill.layerTree)).toEqual([]);

    const freshCard = await fresh(CARD);
    expect(card).toEqual(freshCard);
    const cardRoot = freshCard.layerTree.root;
    expect(cardRoot.rect).toMatchObject({ width: 266, height: 160 });
    expect(cardRoot.cornerRadius).toEqual([14, 14, 14, 14]);
    expect(cardRoot.effects).toHaveLength(1);
    expect(squareFilledFrames(freshCard.layerTree)).toEqual([]);

    expect(pillAgain).toEqual(pill);
  });

  it('runs roots asked for at once one after another, each answering its own', async () => {
    const prepared = await preparePageCapture(
      (await open('element-root.html')).host,
      {
        viewport: V,
      },
    );
    const [pill, card] = await Promise.all([
      prepared.captureRoot(PILL),
      prepared.captureRoot(CARD),
    ]);
    expect(answer(pill)).toEqual(await fresh(PILL));
    expect(answer(card)).toEqual(await fresh(CARD));
  });

  it('refuses a root the page does not have and keeps capturing the next one', async () => {
    const prepared = await preparePageCapture(
      (await open('element-root.html')).host,
      {
        viewport: V,
      },
    );
    await expect(
      prepared.captureRoot({ selector: 'body > aside' }),
    ).rejects.toBeInstanceOf(CaptureRootNotFoundError);
    expect(answer(await prepared.captureRoot(PILL))).toEqual(await fresh(PILL));
  });

  it('ends one root with its own signal, leaving the prepared page usable', async () => {
    const prepared = await preparePageCapture(
      (await open('element-root.html')).host,
      {
        viewport: V,
      },
    );
    const controller = new AbortController();
    const reason = new Error('the user moved on');
    controller.abort(reason);
    await expect(
      prepared.captureRoot(PILL, { signal: controller.signal }),
    ).rejects.toBe(reason);
    expect(answer(await prepared.captureRoot(PILL))).toEqual(await fresh(PILL));
  });

  /**
   * A host whose first region grab is held until the test lets it go, recording the page-state
   * steps each root issues, so the order roots touch the shared page is observable.
   */
  async function heldGrabHost(): Promise<{
    host: CaptureHost;
    events: string[];
    letGo: () => void;
  }> {
    const { host } = await open('region-root.html');
    const events: string[] = [];
    let held = true;
    let letGo = (): void => {};
    const gate = new Promise<void>((resolve) => (letGo = resolve));
    return {
      events,
      letGo,
      host: {
        ...host,
        evaluate: (fn, arg) => {
          if (
            fn.name === 'resolveCaptureRoot' ||
            fn.name === 'releaseCaptureState'
          )
            events.push(fn.name);
          return host.evaluate(fn, arg);
        },
        captureVisualRegion: async () => {
          if (!held) return null;
          held = false;
          events.push('grab');
          await gate;
          events.push('grab done');
          return null;
        },
      },
    };
  }
  const BADGE = { selector: 'body > section' };
  /** Consecutive repeats collapsed: a root releases its snapshot state and its root key. */
  const runs = (events: string[]) =>
    events.filter((event, i) => event !== events[i - 1]);
  const settle = (ms: number) =>
    new Promise((resolve) => setTimeout(resolve, ms));

  it('starts the next root only once a root abandoned at its deadline has released the page', async () => {
    const { host, events, letGo } = await heldGrabHost();
    const prepared = await preparePageCapture(host, {
      viewport: V,
      limits: { maxCaptureMs: 3_000 },
    });
    await expect(prepared.captureRoot(BADGE)).rejects.toBeInstanceOf(
      CaptureTimeoutError,
    );
    const next = prepared.captureRoot(BADGE);
    await settle(200);
    // The abandoned root still holds the page: the next one has not touched it.
    expect(events).toEqual(['resolveCaptureRoot', 'grab']);
    letGo();
    await next;
    expect(runs(events)).toEqual([
      'resolveCaptureRoot',
      'grab',
      'grab done',
      'releaseCaptureState',
      'resolveCaptureRoot',
      'releaseCaptureState',
    ]);
  });

  it('rejects a root cancelled while queued at once, without disturbing the queue', async () => {
    const { host, events, letGo } = await heldGrabHost();
    const prepared = await preparePageCapture(host, { viewport: V });
    const first = prepared.captureRoot(BADGE);
    while (!events.includes('grab')) await settle(10);
    const controller = new AbortController();
    const queued = prepared.captureRoot(BADGE, { signal: controller.signal });
    const reason = new Error('the user moved on');
    controller.abort(reason);
    await expect(queued).rejects.toBe(reason);
    const third = prepared.captureRoot(BADGE);
    letGo();
    await first;
    await third;
    // The cancelled root never reached the page; the third ran after the first released it.
    expect(runs(events)).toEqual([
      'resolveCaptureRoot',
      'grab',
      'grab done',
      'releaseCaptureState',
      'resolveCaptureRoot',
      'releaseCaptureState',
    ]);
  });
});
