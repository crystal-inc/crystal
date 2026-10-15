import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize } from 'node:path';
import type { Page } from 'playwright';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { WebImportLayerNode, WebImportLayerTree } from '@repo/api-contracts';
import {
  capturePage,
  CaptureRootNotFoundError,
  DEFAULT_CAPTURE_LIMITS,
  type CaptureHost,
  type CapturePageOptions,
} from '../src';
import { observeCaptureResources, type CaptureResources } from './_captureResources';
import { closeBrowser, newPage } from './_chromium';
import { playwrightTestHost } from './_playwrightHost';

const FIXTURES = join(__dirname, 'fixtures');
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};
const V: CapturePageOptions['viewport'] = { width: 800, height: 600, pixelRatio: 1, fullHeight: true };

let server: Server;
let origin = '';
const opened: { page: Page; resources: CaptureResources }[] = [];

beforeAll(async () => {
  server = createServer((request, response) => {
    const path = normalize(decodeURIComponent(new URL(request.url ?? '/', 'http://x').pathname));
    if (path === '/pixel.png') {
      response.writeHead(200, { 'content-type': 'image/png' });
      response.end(PNG);
      return;
    }
    readFile(join(FIXTURES, path)).then(
      (body) => {
        response.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' });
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
async function open(fixture: string, overrides?: Partial<CaptureHost>): Promise<{ page: Page; host: CaptureHost }> {
  const page = await newPage({ width: V.width, height: V.height });
  const resources = await observeCaptureResources(page, DEFAULT_CAPTURE_LIMITS);
  opened.push({ page, resources });
  await page.goto(`${origin}/pages/${fixture}`, { waitUntil: 'domcontentloaded' });
  return { page, host: playwrightTestHost(page, resources, overrides) };
}

function walk(tree: WebImportLayerTree): { node: WebImportLayerNode; x: number; y: number }[] {
  const out: { node: WebImportLayerNode; x: number; y: number }[] = [];
  const visit = (node: WebImportLayerNode, x: number, y: number) => {
    const at = { x: x + node.rect.x, y: y + node.rect.y };
    out.push({ node, ...at });
    if (node.kind === 'frame') for (const child of node.children) visit(child, at.x, at.y);
  };
  visit(tree.root, 0, 0);
  return out;
}

const textRuns = (tree: WebImportLayerTree) =>
  walk(tree).flatMap(({ node }) => (node.kind === 'text' ? [node.text] : []));

describe('capturePage', () => {
  it('embeds the page webfont and rewrites fontFamily', async () => {
    const { host } = await open('webfont.html');
    const r = await capturePage(host, { viewport: V });
    expect(r.layerTree.fonts?.map((f) => f.family)).toContain('Satoshi');
    expect(r.layerTree.fonts?.[0]?.dataUrl).toMatch(/^data:font\/ttf;base64,/);
    expect(textRuns(r.layerTree).length).toBeGreaterThan(0);
    expect(textRuns(r.layerTree).every((t) => !t.fontFamily.includes(','))).toBe(true);
    expect(r.metrics).toMatchObject({ fonts: r.layerTree.fonts?.length, pageHeight: 600 });
  });

  it('loads lazy images through the full-height scroll pass', async () => {
    const { host } = await open('lazy.html');
    const r = await capturePage(host, { viewport: V });
    const image = walk(r.layerTree).find(({ node }) => node.kind === 'image')?.node;
    expect(image?.kind === 'image' && r.layerTree.assets.some((a) => a.id === image.assetId)).toBe(true);
    expect(r.metrics.pageHeight).toBeGreaterThan(4000);
  });

  it('captures fixed headers at the top even when the page was scrolled', async () => {
    const { page, host } = await open('fixed-header.html');
    await page.evaluate(() => scrollTo(0, 600));
    const r = await capturePage(host, { viewport: V });
    const header = walk(r.layerTree).find(
      ({ node }) => node.kind === 'text' && node.text.characters.includes('Fixed header'),
    );
    expect(header).toBeDefined();
    expect(header!.y).toBeLessThan(50);
  });

  it('captures scroll-region states', async () => {
    const { host } = await open('scroll-region.html');
    const r = await capturePage(host, { viewport: V });
    const states = walk(r.layerTree).filter(({ node }) => node.name.includes(' · scroll '));
    expect(states.length).toBeGreaterThan(1);
  });

  it('captures only the element at root.path', async () => {
    const { host } = await open('webfont.html');
    const r = await capturePage(host, { viewport: V, root: { path: 'main > section:nth-of-type(2)' } });
    expect(r.layerTree.root.rect).toMatchObject({ width: 320, height: 140 });
    const text = textRuns(r.layerTree).map((t) => t.characters).join(' ');
    expect(text).toContain('The second section');
    expect(text).not.toContain('The third section');
  });

  it('throws CaptureRootNotFoundError for a missing path', async () => {
    const { host } = await open('webfont.html');
    await expect(capturePage(host, { viewport: V, root: { path: 'main > aside' } })).rejects.toBeInstanceOf(
      CaptureRootNotFoundError,
    );
  });

  it('gives up preparing a page that never settles and still captures with a warning', async () => {
    const { host } = await open('never-settles.html');
    const r = await capturePage(host, { viewport: V, limits: { maxCaptureMs: 15_000, maxEvaluateMs: 3_000 } });
    expect(r.warnings.some((w) => w.code === 'EXTRACTOR_PARTIAL')).toBe(true);
    expect(textRuns(r.layerTree).length).toBeGreaterThan(0);
  });

  it('keeps the CSS family and warns when a font cannot be normalized', async () => {
    const { host } = await open('webfont.html', { normalizeFont: async () => null });
    const r = await capturePage(host, { viewport: V });
    expect(r.layerTree.fonts).toBeUndefined();
    expect(textRuns(r.layerTree).some((t) => t.fontFamily.includes('Satoshi'))).toBe(true);
    expect(
      r.warnings.some((w) => w.code === 'EXTRACTOR_PARTIAL' && w.path?.[0] === 'Satoshi'),
    ).toBe(true);
  });
});
