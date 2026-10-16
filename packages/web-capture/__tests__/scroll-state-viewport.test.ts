import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize } from 'node:path';
import type { Page } from 'playwright';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { WebImportLayerNode, WebImportLayerTree } from '@repo/api-contracts';
import { IDENTITY_AFFINE } from '@repo/engine/geometry';
import {
  capturePage,
  DEFAULT_CAPTURE_LIMITS,
  extractPageLayers,
  type CaptureHost,
  type VisualRegionRequest,
} from '../src';
import { pruneViewport } from '../src/pipeline/clip-editable-layers';
import { preparePageForCapture } from '../src/pipeline/prepare-page';
import { settleCaptureViewport } from '../src/pipeline/settle-viewport';
import { observeCaptureResources, type CaptureResources } from './_captureResources';
import { closeBrowser, newPage } from './_chromium';
import { playwrightTestHost } from './_playwrightHost';

const FIXTURES = join(__dirname, 'fixtures');
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.ttf': 'font/ttf',
};
const VIEWPORT = { width: 800, height: 600 };

let server: Server;
let origin = '';
const opened: { page: Page; resources: CaptureResources }[] = [];

beforeAll(async () => {
  server = createServer((request, response) => {
    const path = normalize(
      decodeURIComponent(new URL(request.url ?? '/', 'http://x').pathname),
    );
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

/**
 * The scroll story, with region grabs that stand for real pixels: one PNG-shaped data URL per
 * element (its name and size, the same wherever and whenever it is grabbed — or, with
 * `pixelsFollowScroll`, different at every scroll, as a `background-attachment: fixed` paint
 * is), and every grab recorded with the scroll it was made at.
 */
async function openStory(
  fixture = 'scroll-story.html',
  { pixelsFollowScroll = false }: { pixelsFollowScroll?: boolean } = {},
) {
  const page = await newPage(VIEWPORT);
  const resources = await observeCaptureResources(page, DEFAULT_CAPTURE_LIMITS);
  opened.push({ page, resources });
  await page.goto(`${origin}/pages/${fixture}`, {
    waitUntil: 'domcontentloaded',
  });
  const grabs: { name: string; documentY: number; scrollY: number }[] = [];
  const captureVisualRegion = async (request: VisualRegionRequest) => {
    const scrolled: number = await page.evaluate(() => window.scrollY);
    grabs.push({
      name: request.layer.name,
      documentY: request.documentRect.y,
      scrollY: scrolled,
    });
    const body = `${request.layer.name}:${request.documentRect.width}x${request.documentRect.height}${pixelsFollowScroll ? `@${scrolled}` : ''}`;
    return `data:image/png;base64,${Buffer.from(body).toString('base64')}`;
  };
  const host: CaptureHost = playwrightTestHost(page, resources, {
    captureVisualRegion,
  });
  return { page, host, grabs };
}

/** A tree with each asset reference replaced by the bytes it names, and the orphans gone. */
function byContent(tree: WebImportLayerTree): WebImportLayerNode {
  const data = new Map(tree.assets.map((asset) => [asset.id, asset.dataUrl]));
  const visit = (node: WebImportLayerNode): WebImportLayerNode => {
    const fills = node.fills.map((fill) =>
      fill.type === 'image'
        ? { ...fill, assetId: data.get(fill.assetId) ?? 'missing' }
        : fill,
    );
    if (node.kind === 'image')
      return { ...node, fills, assetId: data.get(node.assetId) ?? 'missing' };
    if (node.kind === 'frame')
      return { ...node, fills, children: node.children.map(visit) };
    return { ...node, fills };
  };
  return visit(tree.root);
}

describe('a scroll state keeps only its viewport', () => {
  it('extracts the same viewport without photographing what lies outside it', async () => {
    const { host, grabs } = await openStory();
    const limits = DEFAULT_CAPTURE_LIMITS;
    const { height } = await preparePageForCapture(host, true, limits);
    // Inside the pinned story: the scene is stuck to the top, the hero and the section after
    // the story are wholly out of view.
    const position = await settleCaptureViewport(host, { left: 0, top: 900 });
    const deps = { limits, pageHeight: height };
    const viewport = { x: position.x, y: position.y, ...VIEWPORT };
    const kept = (tree: WebImportLayerTree) => {
      const root = structuredClone(tree);
      root.root.rect.x -= viewport.x;
      root.root.rect.y -= viewport.y;
      const visible = pruneViewport(
        root.root,
        IDENTITY_AFFINE,
        viewport.width,
        viewport.height,
      );
      return visible && byContent({ root: visible, assets: root.assets });
    };

    const everything = await extractPageLayers(host, deps);
    const all = grabs.splice(0);
    const scoped = await extractPageLayers(host, { ...deps, viewport });
    const inView = grabs.splice(0);

    expect(kept(scoped.layerTree)).toEqual(kept(everything.layerTree));
    expect(all.map((grab) => grab.name)).toEqual(['top', 'scene', 'bottom']);
    // Only the scene's canvas, the one the viewport shows.
    expect(inView).toEqual([
      { name: 'scene', documentY: expect.any(Number), scrollY: 900 },
    ]);
    expect(inView[0]!.documentY).toBeGreaterThanOrEqual(900);
    expect(inView[0]!.documentY).toBeLessThan(900 + VIEWPORT.height);
  });

  it('unfolds a pinned story photographing only what each state shows', async () => {
    const { host, grabs } = await openStory();
    const result = await capturePage(host, {
      viewport: { ...VIEWPORT, pixelRatio: 1, fullHeight: true },
    });
    const states = result.layerTree.root.kind === 'frame'
      ? result.layerTree.root.children.filter((frame) =>
          frame.name.includes(' · scroll '),
        )
      : [];
    expect(states.length).toBeGreaterThan(0);
    // The page's three canvases once, then one canvas — the scene's — per state.
    const base = grabs.filter((grab) => grab.scrollY === 0);
    const unfolded = grabs.filter((grab) => grab.scrollY > 0);
    expect(base.map((grab) => grab.name)).toEqual(['top', 'scene', 'bottom']);
    expect(unfolded.map((grab) => grab.name)).toEqual(states.map(() => 'scene'));
    for (const grab of unfolded) {
      expect(grab.documentY).toBeGreaterThanOrEqual(grab.scrollY);
      expect(grab.documentY).toBeLessThan(grab.scrollY + VIEWPORT.height);
    }
    // Every state still shows the scene's canvas.
    const images = (node: WebImportLayerNode): WebImportLayerNode[] =>
      node.kind === 'image'
        ? [node]
        : node.kind === 'frame'
          ? node.children.flatMap(images)
          : [];
    for (const state of states) expect(images(state)).toHaveLength(1);
  });

  it('keeps only the assets a state still shows', async () => {
    const { host, grabs } = await openStory('scroll-orphans.html', { pixelsFollowScroll: true });
    const result = await capturePage(host, {
      viewport: { ...VIEWPORT, pixelRatio: 1, fullHeight: true },
    });
    const root = result.layerTree.root;
    expect(
      root.kind === 'frame' && root.children.some((frame) => frame.name.includes(' · scroll ')),
    ).toBe(true);
    // The states photographed the out-of-view backgrounds (a frame is never skipped)…
    expect(grabs.filter((grab) => grab.scrollY > 0).length).toBeGreaterThan(0);
    // …but carried none of them: every asset in the tree is one a node draws.
    const referenced = new Set<string>();
    const visit = (node: WebImportLayerNode): void => {
      if (node.kind === 'image') referenced.add(node.assetId);
      for (const fill of node.fills) if (fill.type === 'image') referenced.add(fill.assetId);
      if (node.kind === 'frame') node.children.forEach(visit);
    };
    visit(root);
    expect(result.layerTree.assets.map((asset) => asset.id).filter((id) => !referenced.has(id))).toEqual([]);
  });
});
