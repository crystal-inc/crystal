import { afterAll, describe, expect, it } from 'vitest';
import { WebImportLayerTreeSchema } from '@repo/api-contracts';
import {
  DEFAULT_CAPTURE_LIMITS,
  extractPageLayers,
  CaptureLimitError,
} from '../src';
import { closeBrowser, openPage } from './_chromium';
import { playwrightTestHost } from './_playwrightHost';

afterAll(closeBrowser);
const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

describe('extractPageLayers', () => {
  it('builds a schema-valid tree with inlined assets', async () => {
    const page = await openPage(
      `<body style="margin:0"><h1>Hello</h1><img src="${PNG}" width="20" height="20"></body>`,
    );
    const out = await extractPageLayers(playwrightTestHost(page), {
      limits: DEFAULT_CAPTURE_LIMITS,
    });
    expect(WebImportLayerTreeSchema.safeParse(out.layerTree).success).toBe(
      true,
    );
    expect(out.layerTree.assets.length).toBe(1);
    expect(JSON.stringify(out.layerTree)).toContain('Hello');
  });

  it('captures only the element named by rootKey', async () => {
    const page = await openPage(
      `<body><p>outside</p><div id="c" style="width:120px;height:40px"><span>inside</span></div></body>`,
    );
    await page.evaluate(() => {
      (globalThis as Record<string, unknown>).__pick =
        document.getElementById('c');
    });
    const out = await extractPageLayers(playwrightTestHost(page), {
      limits: DEFAULT_CAPTURE_LIMITS,
      rootKey: '__pick',
    });
    const json = JSON.stringify(out.layerTree);
    expect(json).toContain('inside');
    expect(json).not.toContain('outside');
    expect(out.layerTree.root.rect).toMatchObject({ width: 120, height: 40 });
  });

  describe('a picked root taller than the capture is cut at the captured height', () => {
    const limits = { ...DEFAULT_CAPTURE_LIMITS, maxPageHeight: 300 };
    const pick = async (html: string) => {
      const page = await openPage(`<body style="margin:0">${html}</body>`);
      await page.evaluate(() => {
        (globalThis as Record<string, unknown>).__pick =
          document.getElementById('c');
      });
      const out = await extractPageLayers(playwrightTestHost(page), {
        limits,
        rootKey: '__pick',
      });
      expect(WebImportLayerTreeSchema.safeParse(out.layerTree).success).toBe(
        true,
      );
      return out.layerTree.root;
    };

    it('clips a frame root there', async () => {
      const root = await pick(
        '<div id="c" style="width:120px;height:1000px;background:#f00"></div>',
      );
      expect(root.kind).toBe('frame');
      expect(root.rect).toMatchObject({ width: 120, height: 300 });
      expect(root.kind === 'frame' && root.clipsContent).toBe(true);
    });

    it('clips an image root there without stretching its pixels', async () => {
      const root = await pick(
        `<img id="c" src="${PNG}" style="display:block;width:120px;height:1000px;border-radius:8px;box-shadow:0 4px 12px rgba(0,0,0,.25)">`,
      );
      expect(root.rect).toMatchObject({ x: 0, y: 0, width: 120, height: 300 });
      expect(root.kind).toBe('frame');
      if (root.kind !== 'frame') return;
      expect(root.clipsContent).toBe(true);
      // The element's own shadow and radius stay outside the cut, as a truncated frame's do.
      expect(root.effects).toEqual([
        expect.objectContaining({ type: 'drop-shadow' }),
      ]);
      expect(root.cornerRadius).toEqual([8, 8, 8, 8]);
      expect(root.children).toHaveLength(1);
      const image = root.children[0]!;
      expect(image.kind).toBe('image');
      expect(image.rect).toMatchObject({
        x: 0,
        y: 0,
        width: 120,
        height: 1000,
      });
      expect(image.effects ?? []).toEqual([]);
    });

    it('leaves a root that fits untouched', async () => {
      const root = await pick(
        `<img id="c" src="${PNG}" style="display:block;width:120px;height:200px">`,
      );
      expect(root.kind).toBe('image');
      expect(root.rect).toMatchObject({ width: 120, height: 200 });
    });
  });

  it('throws CaptureLimitError when the node budget is exceeded', async () => {
    const page = await openPage(`<body>${'<div>x</div>'.repeat(200)}</body>`);
    await expect(
      extractPageLayers(playwrightTestHost(page), {
        limits: { ...DEFAULT_CAPTURE_LIMITS, maxLayerNodes: 20 },
      }),
    ).rejects.toBeInstanceOf(CaptureLimitError);
  });
});
