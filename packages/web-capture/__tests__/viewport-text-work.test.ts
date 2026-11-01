import { afterAll, expect, it } from 'vitest';
import type { WebImportLayerNode } from '@repo/api-contracts';
import { IDENTITY_AFFINE } from '@repo/engine/geometry';
import { DEFAULT_CAPTURE_LIMITS, extractPageLayers } from '../src';
import { pruneViewport } from '../src/pipeline/clip-editable-layers';
import { closeBrowser, newPage } from './_chromium';
import { playwrightTestHost } from './_playwrightHost';
import { closeWebKit, newWebKitPage } from './_webkit';

afterAll(async () => {
  await closeBrowser();
  await closeWebKit();
});

for (const engine of ['Chromium', 'WebKit'] as const)
  it(`${engine} avoids offscreen glyph measurement while retaining transformed, shadowed and overflowing text`, async () => {
    const page = await (engine === 'Chromium' ? newPage() : newWebKitPage());
    try {
      await page.setViewportSize({ width: 800, height: 600 });
      await page.setContent(`<style>
body{margin:0;font:16px sans-serif;height:8000px}
#visible{position:absolute;top:20px;left:20px}
#long{position:absolute;top:2000px;width:600px}
#overflow{position:absolute;left:-1500px;top:200px;width:300px}
#overflow span{position:absolute;left:1520px;white-space:nowrap}
#shadow{position:absolute;top:650px;text-shadow:0 -400px 2px blue}
#moved{position:absolute;top:2100px;transform:translateY(-1800px)}
#host{position:absolute;top:2200px;transform:translateY(-1800px)}
</style><div id="visible">Visible heading</div><div id="long">${'Offscreen measured glyphs '.repeat(1800)}</div>
<div id="overflow"><span>Visible overflow</span></div><div id="shadow">Visible shadow</div><div id="moved">Visible transformed text</div><div id="host"></div>`);
      await page.evaluate(() => {
        const shadow = document
          .querySelector('#host')!
          .attachShadow({ mode: 'open' });
        shadow.innerHTML = '<span>Visible transformed shadow tree</span>';
      });
      const source = await page.content();
      await page.evaluate(() => {
        const original = Range.prototype.getBoundingClientRect;
        let count = 0;
        Range.prototype.getBoundingClientRect = function () {
          count++;
          return original.call(this);
        };
        Object.defineProperty(globalThis, '__captureRangeCount', {
          get: () => count,
        });
      });
      const readCount = () =>
        page.evaluate(
          () =>
            (globalThis as unknown as { __captureRangeCount: number })
              .__captureRangeCount,
        );
      const host = playwrightTestHost(page);
      const deps = { limits: DEFAULT_CAPTURE_LIMITS, pageHeight: 8000 };
      const complete = await extractPageLayers(host, deps);
      const fullCount = await readCount();
      const scoped = await extractPageLayers(host, {
        ...deps,
        viewport: { x: 0, y: 0, width: 800, height: 600 },
      });
      const scopedCount = (await readCount()) - fullCount;
      const kept = (node: WebImportLayerNode) =>
        pruneViewport(structuredClone(node), IDENTITY_AFFINE, 800, 600);
      expect(kept(scoped.layerTree.root)).toEqual(
        kept(complete.layerTree.root),
      );
      const text = (node: WebImportLayerNode): string[] =>
        node.kind === 'text'
          ? [node.text.characters]
          : node.kind === 'frame'
            ? node.children.flatMap(text)
            : [];
      expect(text(kept(scoped.layerTree.root)!)).toEqual(
        expect.arrayContaining([
          'Visible heading',
          'Visible overflow',
          'Visible transformed text',
          'Visible transformed shadow tree',
        ]),
      );
      expect(fullCount).toBeGreaterThan(40_000);
      expect(scopedCount).toBeLessThan(fullCount / 10);
      expect(await page.content()).toBe(source);
    } finally {
      await page.close();
    }
  });
