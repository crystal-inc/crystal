import { afterAll, describe, expect, it } from 'vitest';
import type { Page } from 'playwright';
import { serializeNodesToHtml } from '@repo/engine/html-export';
import { createNode } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import {
  DEFAULT_FLEX_LAYOUT,
  DEFAULT_FLEX_ITEM_LAYOUT,
} from '@repo/engine/layout';
import { createBrowserPreviewDocument } from '../../client/product/src/features/html-export/browserPreviewDocument';
import { closeBrowser, openPage } from './_chromium';
import { closeWebKit, openWebKitPage } from './_webkit';

afterAll(async () => {
  await closeBrowser();
  await closeWebKit();
});
const engines: [string, (html: string) => Promise<Page>][] = [
  ['Chromium', openPage],
  ['WebKit', openWebKitPage],
];
const source = `<!doctype html><style>body{margin:0}header{position:sticky;top:0;height:40px;background:red}main{height:2400px;background:linear-gradient(white,blue)}footer{position:fixed;bottom:0;height:20px;width:100%;background:green}</style><header><button id="counter">0</button></header><main></main><footer>Fixed footer</footer><script>let count=0;document.querySelector('button').onclick=()=>document.querySelector('button').textContent=String(++count);</script>`;

describe.each(engines)('Browser presentation (%s)', (_engine, open) => {
  it('scales a stable logical viewport without resetting click or scroll state', async () => {
    const page = await open('');
    await page.setViewportSize({ width: 800, height: 600 });
    await page.setContent(
      createBrowserPreviewDocument({
        html: source,
        title: 'Design',
        viewport: { width: 1200, height: 700 },
      }),
    );
    expect(await page.getByLabel('Preview scale').count()).toBe(1);
    const child = page.frameLocator('iframe');
    await child.locator('#counter').click();
    await expect.poll(() => child.locator('#counter').textContent()).toBe('1');
    const frame = page.frames().find((frame) => frame.parentFrame())!;
    // Fit width is the default; H applies in Fit viewport.
    expect(await page.getByLabel('Preview scale').inputValue()).toBe(
      'fit-width',
    );
    expect(await page.getByLabel('Preview height').isDisabled()).toBe(true);
    await page.getByLabel('Preview scale').selectOption('fit-viewport');
    await expect.poll(() => frame.evaluate(() => innerHeight)).toBe(700);
    await frame.evaluate(() => scrollTo(0, 300));
    for (const mode of ['actual', 'fit-viewport', 'fit-width']) {
      await page.getByLabel('Preview scale').selectOption(mode);
      for (const width of [500, 1000, 800]) {
        await page.setViewportSize({ width, height: 600 });
        await expect.poll(() => frame.evaluate(() => innerWidth)).toBe(1200);
        await expect
          .poll(() => child.locator('#counter').textContent())
          .toBe('1');
        await expect.poll(() => frame.evaluate(() => scrollY)).toBe(300);
        const header = await child
          .locator('header')
          .evaluate((el) => el.getBoundingClientRect().top);
        expect(header).toBe(0);
        const scale = await page
          .locator('iframe')
          .evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);
        const area = await page
          .locator('[data-preview-stage]')
          .evaluate((el) => ({
            width: el.clientWidth,
            height: el.clientHeight,
          }));
        const expected =
          mode === 'actual'
            ? 1
            : mode === 'fit-width'
              ? area.width / 1200
              : Math.min(1, area.width / 1200, area.height / 700);
        await expect
          .poll(async () =>
            page
              .locator('iframe')
              .evaluate(
                (el) => new DOMMatrix(getComputedStyle(el).transform).a,
              ),
          )
          .toBeCloseTo(expected, 4);
        expect(scale).toBeGreaterThan(0);
        if (mode === 'actual') {
          await expect
            .poll(() => frame.evaluate(() => innerHeight))
            .toBe(area.height);
          expect(
            await page
              .locator('[data-preview-stage]')
              .evaluate((el) => el.scrollHeight),
          ).toBe(area.height);
          expect(
            await child
              .locator('footer')
              .evaluate((el) => el.getBoundingClientRect().bottom),
          ).toBe(area.height);
          expect(await page.getByLabel('Preview height').isDisabled()).toBe(
            true,
          );
        }
      }
    }
    await page.close();
  });

  it('changes the logical viewport only through explicit width and height controls', async () => {
    const page = await open(
      createBrowserPreviewDocument({
        html: source,
        title: 'Design',
        viewport: { width: 1200, height: 700 },
      }),
    );
    expect(await page.getByLabel('Preview scale').count()).toBe(1);
    const frame = page.frames().find((frame) => frame.parentFrame())!;
    await page.getByLabel('Preview width').fill('640');
    await page.getByLabel('Preview width').press('Enter');
    await expect.poll(() => frame.evaluate(() => innerWidth)).toBe(640);
    await page.getByLabel('Preview scale').selectOption('fit-viewport');
    await page.getByLabel('Preview height').fill('480');
    await page.setViewportSize({ width: 700, height: 550 });
    await expect
      .poll(() =>
        page.locator('[data-preview-stage]').evaluate((el) => el.clientWidth),
      )
      .toBe(700);
    expect(await page.getByLabel('Preview height').inputValue()).toBe('480');
    await page.getByLabel('Preview height').press('Enter');
    await expect.poll(() => frame.evaluate(() => innerHeight)).toBe(480);
    await page.getByLabel('Preview scale').selectOption('actual');
    await page.setViewportSize({ width: 400, height: 600 });
    await expect
      .poll(() =>
        page
          .locator('[data-preview-stage]')
          .evaluate((el) => el.scrollWidth > el.clientWidth),
      )
      .toBe(true);
    expect(await frame.evaluate(() => innerWidth)).toBe(640);
    await page.close();
  });

  it('runs the exported Crystal layout and behaviors inside the isolated viewport', async () => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('frame', {
      transform: { width: 1200, height: 2400 },
      children: {
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          direction: 'vertical',
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
        },
      },
    });
    graph.addNode(root);
    const button = createNode('rect', {
      transform: { x: 0, y: 0, width: 1200, height: 100 },
      layoutChild: {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        sizing: { horizontal: 'fill', vertical: 'fixed' },
      },
      behavior: {
        entries: [
          {
            id: 'count',
            kind: 'always',
            title: 'Counter',
            enabled: true,
            js: 'let count=0;el.dataset.count="0";const click=()=>el.dataset.count=String(++count);el.addEventListener("click",click);return()=>el.removeEventListener("click",click);',
          },
        ],
      },
    });
    graph.addNode(button, root.id);
    const exported = serializeNodesToHtml(graph, [root.id], {
      layout: 'responsive',
    });
    if (!exported.ok) throw new Error(exported.error.kind);
    const page = await open(
      createBrowserPreviewDocument({
        html: exported.html,
        title: 'Crystal export',
        viewport: { width: 1200, height: 700 },
      }),
    );
    const body = page
      .frameLocator('iframe')
      .locator(`[data-crystal-id="${button.id}"] > .crystal-body`);
    await expect.poll(() => body.getAttribute('data-count')).toBe('0');
    await body.click();
    await expect.poll(() => body.getAttribute('data-count')).toBe('1');
    await page.getByLabel('Preview scale').selectOption('fit-viewport');
    await page.setViewportSize({ width: 393, height: 700 });
    await expect
      .poll(() => body.evaluate((el) => el.getBoundingClientRect().width))
      .toBe(1200);
    await page.getByLabel('Preview width').fill('640');
    await page.getByLabel('Preview width').press('Enter');
    await expect
      .poll(() => body.evaluate((el) => el.getBoundingClientRect().width))
      .toBe(640);
    expect(await body.getAttribute('data-count')).toBe('1');
    await page.close();
  });

  it('keeps document scripts and title data out of the player chrome', async () => {
    const malicious = `<body></iframe><script>window.playerEscaped=true</script><script>try{parent.document.body.dataset.compromised='true'}catch{document.body.dataset.isolated='true'}</script>`;
    const page = await open(
      createBrowserPreviewDocument({
        html: malicious,
        title: '<script>window.titleEscaped=true</script>',
        viewport: { width: 1200, height: 700 },
      }),
    );
    expect(await page.getByLabel('Preview scale').count()).toBe(1);
    await expect
      .poll(() =>
        page
          .frameLocator('iframe')
          .locator('body')
          .getAttribute('data-isolated'),
      )
      .toBe('true');
    expect(
      await page.locator('body').getAttribute('data-compromised'),
    ).toBeNull();
    expect(
      await page.evaluate(() => Reflect.get(window, 'playerEscaped')),
    ).toBeUndefined();
    expect(
      await page.evaluate(() => Reflect.get(window, 'titleEscaped')),
    ).toBeUndefined();
    expect(await page.title()).toBe(
      '<script>window.titleEscaped=true</script>',
    );
    await page.close();
  });

  it('allows authored external links to navigate inside the preview', async () => {
    const page = await open('');
    await page.route('https://example.com/destination', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<h1>Destination</h1>',
      }),
    );
    await page.setContent(
      createBrowserPreviewDocument({
        html: '<a href="https://example.com/destination">Visit site</a>',
        title: 'Linked design',
        viewport: { width: 1200, height: 700 },
      }),
    );
    await page.frameLocator('iframe').getByText('Visit site').click();
    await expect
      .poll(() =>
        page.frameLocator('iframe').getByRole('heading').textContent(),
      )
      .toBe('Destination');
    expect(await page.getByLabel('Preview scale').count()).toBe(1);
    await page.close();
  });
});
