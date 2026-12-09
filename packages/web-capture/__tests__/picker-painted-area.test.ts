import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { closeWebKit, newWebKitPage } from './_webkit';

/**
 * The picker as the native browser injects it: the committed bundle, which
 * `bundle-freshness.test.ts` holds equal to the sources.
 */
const BUNDLE = readFileSync(
  join(__dirname, '../../../apps/native/src-tauri/src/browser/webCapture.js'),
  'utf8',
);

/**
 * crystal.design's hero: a card with rounded corners that clips, holding a square background
 * laid absolutely over its whole box. The page paints only the rounded card, so that is all the
 * highlight may tint.
 */
const CARD_PAGE = `<!doctype html><html><head><style>
  body { margin: 0; background: #ffffff; }
  #card { position: absolute; left: 100px; top: 100px; width: 400px; height: 300px;
    border-radius: 48px; overflow: hidden; }
  #bg { position: absolute; inset: 0; background: #ffffff; }
</style></head><body><div id="card"><div id="bg"></div></div></body></html>`;

afterAll(closeWebKit);

describe('the picker highlight in WebKit', () => {
  it('tints only what a rounded clipping ancestor lets the element paint', async () => {
    const page = await newWebKitPage({ width: 800, height: 600 });
    try {
      await page.setContent(CARD_PAGE);
      await page.addScriptTag({ content: BUNDLE });
      await page.evaluate(() =>
        (
          globalThis as unknown as {
            __crystalWebCapture: { setPicking(on: boolean): void };
          }
        ).__crystalWebCapture.setPicking(true),
      );
      await page.mouse.move(300, 250);
      await page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          ),
      );
      const png = await page.screenshot({ type: 'png' });
      const [corner, centre] = await page.evaluate(
        async ({ dataUrl }) => {
          const image = new Image();
          image.src = dataUrl;
          await image.decode();
          const canvas = document.createElement('canvas');
          canvas.width = image.naturalWidth;
          canvas.height = image.naturalHeight;
          const context = canvas.getContext('2d')!;
          context.drawImage(image, 0, 0);
          // Inside the square background, outside the card's 48px corner (≥ 10px from the
          // curve and the halo around it); and the middle of the card.
          return [
            [104, 104],
            [300, 250],
          ].map(([x, y]) =>
            Array.from(context.getImageData(x!, y!, 1, 1).data),
          );
        },
        { dataUrl: `data:image/png;base64,${png.toString('base64')}` },
      );
      // The corner the card cuts away keeps the page's white; the card itself is tinted.
      expect(corner).toEqual([255, 255, 255, 255]);
      expect(centre![2]! - centre![1]!).toBeGreaterThan(20);
    } finally {
      await page.close();
    }
  });
});
