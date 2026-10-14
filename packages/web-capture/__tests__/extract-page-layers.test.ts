import { afterAll, describe, expect, it } from 'vitest';
import { WebImportLayerTreeSchema } from '@repo/api-contracts';
import { DEFAULT_CAPTURE_LIMITS, extractPageLayers, CaptureLimitError } from '../src';
import { closeBrowser, openPage } from './_chromium';
import { playwrightTestHost } from './_playwrightHost';

afterAll(closeBrowser);
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

describe('extractPageLayers', () => {
  it('builds a schema-valid tree with inlined assets', async () => {
    const page = await openPage(`<body style="margin:0"><h1>Hello</h1><img src="${PNG}" width="20" height="20"></body>`);
    const out = await extractPageLayers(playwrightTestHost(page), { limits: DEFAULT_CAPTURE_LIMITS });
    expect(WebImportLayerTreeSchema.safeParse(out.layerTree).success).toBe(true);
    expect(out.layerTree.assets.length).toBe(1);
    expect(JSON.stringify(out.layerTree)).toContain('Hello');
  });

  it('captures only the element named by rootKey', async () => {
    const page = await openPage(`<body><p>outside</p><div id="c" style="width:120px;height:40px"><span>inside</span></div></body>`);
    await page.evaluate(() => { (globalThis as Record<string, unknown>).__pick = document.getElementById('c'); });
    const out = await extractPageLayers(playwrightTestHost(page), { limits: DEFAULT_CAPTURE_LIMITS, rootKey: '__pick' });
    const json = JSON.stringify(out.layerTree);
    expect(json).toContain('inside');
    expect(json).not.toContain('outside');
    expect(out.layerTree.root.rect).toMatchObject({ width: 120, height: 40 });
  });

  it('throws CaptureLimitError when the node budget is exceeded', async () => {
    const page = await openPage(`<body>${'<div>x</div>'.repeat(200)}</body>`);
    await expect(
      extractPageLayers(playwrightTestHost(page), { limits: { ...DEFAULT_CAPTURE_LIMITS, maxLayerNodes: 20 } }),
    ).rejects.toBeInstanceOf(CaptureLimitError);
  });
});
