import { afterAll, expect, it } from 'vitest';
import { webkit, type Browser } from 'playwright';
import { captureDomSnapshot } from '../src/dom-snapshot';
import { closeBrowser, evaluateClosure, openPage } from './_chromium';

let webkitBrowser: Browser | undefined;
afterAll(async () => {
  await closeBrowser();
  await webkitBrowser?.close();
});
async function open(browser: string, html: string) {
  if (browser === 'chromium') return openPage(html);
  const page = await (webkitBrowser ??= await webkit.launch()).newPage();
  await page.setContent(html);
  return page;
}

it.each(['chromium', 'webkit'])(
  '%s reads all generated styles from the original DOM before materializing any generated span',
  async (browser) => {
    const page = await open(
      browser,
      `<style>
    div::before { content:"Label"; color:rgb(20,30,40); }
    body:has(span) div::before { color:rgb(200,100,50); }
  </style><div id="first">First</div><div id="second">Second</div>`,
    );
    try {
      expect(
        await page
          .locator('div')
          .evaluateAll((elements) =>
            elements.map(
              (element) => getComputedStyle(element, '::before').color,
            ),
          ),
      ).toEqual(['rgb(20, 30, 40)', 'rgb(20, 30, 40)']);
      const snapshot = await evaluateClosure(page, captureDomSnapshot, {
        maxNodes: 100,
        maxHeight: 600,
        maxDepth: 20,
        maxSnapshotBytes: 1_000_000,
        stateKey: '__pseudo_style_snapshot',
      });
      expect(
        snapshot.layers
          .filter((layer) => layer.text?.characters === 'Label')
          .map((layer) => layer.text?.color),
      ).toEqual(['rgb(20, 30, 40)', 'rgb(20, 30, 40)']);
    } finally {
      await page.close();
    }
  },
);

it.each(['chromium', 'webkit'])(
  '%s preserves generated content and paint without one browser style mutation per inherited variable',
  async (browser) => {
    const variables = Array.from(
      { length: 300 },
      (_, index) => `--theme-${index}: ${index}px`,
    ).join(';');
    const page = await open(
      browser,
      `<style>
    body { margin:0; ${variables} }
    #label { font: 20px/30px Arial; }
    #label::before { content:"Before; "; color:rgb(20,30,40); font-weight:700; }
    #label::after { content:"; After"; color:rgb(50,60,70); font-style:italic; }
  </style><div id="label">Body</div>`,
    );
    try {
      const originalHtml = await page.content();
      await page.evaluate(() => {
        const original = CSSStyleDeclaration.prototype.setProperty;
        const counter = { count: 0 };
        Object.assign(window, { styleMutationCounter: counter });
        CSSStyleDeclaration.prototype.setProperty = function (...args) {
          counter.count += 1;
          return original.apply(this, args);
        };
      });
      const snapshot = await evaluateClosure(page, captureDomSnapshot, {
        maxNodes: 100,
        maxHeight: 600,
        maxDepth: 20,
        maxSnapshotBytes: 1_000_000,
        stateKey: '__pseudo_work',
      });
      const before = snapshot.layers.find(
        (layer) => layer.text?.characters.trim() === 'Before;',
      );
      const after = snapshot.layers.find(
        (layer) => layer.text?.characters.trim() === '; After',
      );
      expect(before?.text).toMatchObject({
        color: 'rgb(20, 30, 40)',
        fontWeight: 700,
      });
      expect(after?.text).toMatchObject({
        color: 'rgb(50, 60, 70)',
        fontStyle: 'italic',
      });
      expect(await page.content()).toBe(originalHtml);
      // Style work scales with generated elements, not a site's design-token count.
      expect(
        await page.evaluate(
          () =>
            (window as unknown as { styleMutationCounter: { count: number } })
              .styleMutationCounter.count,
        ),
      ).toBeLessThan(20);
    } finally {
      await page.close();
    }
  },
);
