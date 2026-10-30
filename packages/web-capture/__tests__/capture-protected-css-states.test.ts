import { readFileSync } from 'node:fs';
import { afterAll, expect, it } from 'vitest';
import { captureCssStates } from '../src/capture-css-states';
import { captureDomSnapshot } from '../src/dom-snapshot';
import { closeBrowser, evaluateClosure, newPage } from './_chromium';
import { closeWebKit, newWebKitPage } from './_webkit';

afterAll(async () => {
  await closeBrowser();
  await closeWebKit();
});
const font = readFileSync(
  new URL('./fixtures/fonts/Inter-Regular.woff2', import.meta.url),
);
const snapshotOptions = {
  maxNodes: 1000,
  maxDepth: 64,
  maxHeight: 20_000,
  maxSnapshotBytes: 5_000_000,
  stateKey: '__states',
};
const options = {
  stateKey: '__states',
  maxCssBytes: 100_000,
  maxRules: 200,
  maxSelectors: 200,
  maxSamples: 128,
  maxMs: 500,
};
const cssUrl = 'https://cdn.example.test/css/main.css';
const css = `@font-face{font-family:ProtectedInter;src:url(../fonts/inter.woff2) format('woff2')}
@layer brand{@supports(display:grid){@media(min-width:400px){#card:hover{opacity:.5!important;background-color:rgb(0,0,255);transform:translateY(6px)}}}}`;

for (const [engine, create] of [
  ['Chromium', newPage],
  ['WebKit', newWebKitPage],
] as const)
  for (const layer of ['named', 'anonymous'] as const) {
    const protectedCss =
      layer === 'named' ? css : css.replace('@layer brand{', '@layer{');
    const beforeRule =
      layer === 'named'
        ? '@layer brand{#card:hover{opacity:.8!important}}'
        : '@layer{#card{opacity:.9!important}#card:hover{opacity:.7!important}}';
    const afterRule =
      layer === 'named'
        ? '@layer brand{#card:hover{opacity:.2!important}}'
        : '@layer{#card:hover{opacity:.2!important}}';
    const expectedOpacity = layer === 'named' ? 0.2 : 0.7;
    it(`${engine} captures protected CSS with ${layer} layers under strict CSP and restores fonts and sheets`, async () => {
      const page = await create();
      await page.route('https://app.example.test/', (route) =>
        route.fulfill({
          contentType: 'text/html',
          body: `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src https://cdn.example.test 'nonce-test'; font-src https://cdn.example.test">
<style nonce="test">@layer reset,brand;@layer reset{#card{display:inline-block;margin:20px;padding:10px;font:24px ProtectedInter,monospace;background:red}}${beforeRule}</style>
<link rel="stylesheet" href="${cssUrl}">
<style nonce="test">${afterRule}</style>
<style nonce="test">#card:hover{transform:translateY(100px)!important}</style>
<button id="card">Wide W letters iii</button>`,
        }),
      );
      await page.route(cssUrl, (route) =>
        route.fulfill({ contentType: 'text/css', body: protectedCss }),
      );
      await page.route('https://cdn.example.test/fonts/inter.woff2', (route) =>
        route.fulfill({
          contentType: 'font/woff2',
          body: font,
          headers: { 'Access-Control-Allow-Origin': '*' },
        }),
      );
      await page.goto('https://app.example.test/');
      await page.evaluate(() => {
        document.styleSheets[3]!.disabled = true;
        const sheet = new CSSStyleSheet();
        sheet.replaceSync('#card:focus-visible{opacity:.1}');
        document.adoptedStyleSheets = [sheet];
      });
      await page.evaluate(() => document.fonts.ready);
      await page.mouse.move(799, 599);
      await evaluateClosure(page, captureDomSnapshot, snapshotOptions);
      const read = () =>
        page.evaluate(() => {
          const card = document.getElementById('card')!;
          const rect = card.getBoundingClientRect();
          const style = getComputedStyle(card);
          return {
            width: rect.width,
            height: rect.height,
            top: rect.top,
            opacity: Number(style.opacity),
            color: style.backgroundColor,
            transform: style.transform,
            origin: style.transformOrigin
              .split(' ')
              .slice(0, 2)
              .map(Number.parseFloat),
            inline: card.getAttribute('style'),
            marker: card.getAttribute('data-crystal-capture-css-state'),
            disabled: [...document.styleSheets].map((sheet) => sheet.disabled),
            adopted: document.adoptedStyleSheets.length,
            selectors: [...document.styleSheets].flatMap((sheet) => {
              try {
                return [...sheet.cssRules].map((rule) => rule.cssText);
              } catch {
                return [];
              }
            }),
            adoptedRules: document.adoptedStyleSheets.flatMap((sheet) =>
              [...sheet.cssRules].map((rule) => rule.cssText),
            ),
            protected: (() => {
              try {
                return !document.styleSheets[1]!.cssRules;
              } catch {
                return true;
              }
            })(),
          };
        });
      const before = await read();
      expect(before.protected).toBe(true);
      await page.locator('#card').hover();
      const source = await read();
      expect(source.opacity).toBe(expectedOpacity);
      expect(source.color).toBe('rgb(0, 0, 255)');
      expect(source.top - before.top).toBe(6);
      await page.mouse.move(799, 599);
      expect(await read()).toEqual(before);
      const result = await evaluateClosure(page, captureCssStates, {
        ...options,
        styleSheets: [{ url: cssUrl, text: protectedCss }],
      });
      const hover = result.layers
        .flatMap((layer) => layer.states)
        .find((state) => state.hover && !state.active && !state.focusVisible);
      expect(hover).toEqual({
        hover: true,
        active: false,
        focusVisible: false,
        opacity: expectedOpacity,
        backgroundColor: 'rgb(0, 0, 255)',
        transform: [1, 0, 0, 1, 0, 6],
        transformOrigin: source.origin,
      });
      expect(result.warnings).toEqual([]);
      expect(await read()).toEqual(before);
      await page.locator('#card').hover();
      expect(await read()).toEqual(source);
      await page.close();
    });
  }

for (const [engine, create] of [
  ['Chromium', newPage],
  ['WebKit', newWebKitPage],
] as const)
  it(`${engine} restores protected sheets when reconstruction cannot preserve imports or source geometry`, async () => {
    const page = await create();
    const sourceCss =
      '#card{display:block;width:100px;height:50px;margin:20px}#card:hover{opacity:.5}';
    await page.route('https://app.example.test/', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: `<link rel="stylesheet" href="${cssUrl}"><div id="card">Card</div>`,
      }),
    );
    await page.route(cssUrl, (route) =>
      route.fulfill({ contentType: 'text/css', body: sourceCss }),
    );
    await page.goto('https://app.example.test/');
    await page.mouse.move(799, 599);
    await evaluateClosure(page, captureDomSnapshot, snapshotOptions);
    const read = () =>
      page.evaluate(() => ({
        disabled: document.styleSheets[0]!.disabled,
        adopted: document.adoptedStyleSheets.length,
        style: document.getElementById('card')!.getAttribute('style'),
        width: document.getElementById('card')!.getBoundingClientRect().width,
        opacity: getComputedStyle(document.getElementById('card')!).opacity,
        markers: document.querySelectorAll('[data-crystal-capture-css-state]')
          .length,
      }));
    const before = await read();
    const imported = await evaluateClosure(page, captureCssStates, {
      ...options,
      styleSheets: [
        {
          url: cssUrl,
          text: `@import url('./theme.css') layer(theme) supports(display:grid) screen;${sourceCss}`,
        },
      ],
    });
    expect(imported.layers).toEqual([]);
    expect(imported.warnings).toContain(
      'Protected stylesheet CSS state reconstruction was skipped: CSS @import requires its original network cascade',
    );
    expect(await read()).toEqual(before);
    const geometry = await evaluateClosure(page, captureCssStates, {
      ...options,
      styleSheets: [
        { url: cssUrl, text: sourceCss.replace('width:100px', 'width:200px') },
      ],
    });
    expect(geometry.layers).toEqual([]);
    expect(geometry.warnings).toContain(
      'Protected stylesheet CSS state reconstruction changed source geometry or reached its font budget',
    );
    expect(await read()).toEqual(before);
    const limited = await evaluateClosure(page, captureCssStates, {
      ...options,
      maxCssBytes: 10,
      styleSheets: [{ url: cssUrl, text: sourceCss }],
    });
    expect(limited.layers).toEqual([]);
    expect(limited.warnings).toContain(
      'Protected stylesheet CSS state reconstruction was skipped: Stylesheet reconstruction budget',
    );
    expect(await read()).toEqual(before);
    await page.evaluate(() =>
      Object.defineProperty(document.fonts, 'ready', {
        configurable: true,
        get: () => new Promise(() => {}),
      }),
    );
    const timedOut = await evaluateClosure(page, captureCssStates, {
      ...options,
      maxMs: 50,
      styleSheets: [{ url: cssUrl, text: sourceCss }],
    });
    await page.evaluate(() => Reflect.deleteProperty(document.fonts, 'ready'));
    expect(timedOut.layers).toEqual([]);
    expect(timedOut.warnings).toContain(
      'Protected stylesheet CSS state reconstruction exceeded its font budget or could not be activated',
    );
    expect(await read()).toEqual(before);
    await page.locator('#card').hover();
    expect((await read()).opacity).toBe('0.5');
    await page.close();
  });

for (const [engine, create] of [
  ['Chromium', newPage],
  ['WebKit', newWebKitPage],
] as const) {
  it(`${engine} preserves repeated adopted stylesheet occurrence order when protected CSS is reconstructed`, async () => {
    const page = await create();
    const body =
      '#card{display:block;width:100px;height:50px;margin:20px}#card:hover{background-color:blue}';
    await page.route('https://app.example.test/', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: `<link rel="stylesheet" href="${cssUrl}"><div id="card">Card</div>`,
      }),
    );
    await page.route(cssUrl, (route) =>
      route.fulfill({ contentType: 'text/css', body }),
    );
    await page.goto('https://app.example.test/');
    await page.evaluate(() => {
      const a = new CSSStyleSheet(),
        b = new CSSStyleSheet();
      a.replaceSync('#card:hover{opacity:.25}');
      b.replaceSync('#card:hover{opacity:.75}');
      document.adoptedStyleSheets = [a, b, a];
    });
    await page.locator('#card').hover();
    expect(
      await page
        .locator('#card')
        .evaluate((element) => getComputedStyle(element).opacity),
    ).toBe('0.25');
    await page.mouse.move(799, 599);
    await evaluateClosure(page, captureDomSnapshot, snapshotOptions);
    const captured = await evaluateClosure(page, captureCssStates, {
      ...options,
      styleSheets: [{ url: cssUrl, text: body }],
    });
    expect(captured.layers.flatMap((layer) => layer.states)).toContainEqual(
      expect.objectContaining({
        hover: true,
        active: false,
        focusVisible: false,
        opacity: 0.25,
      }),
    );
    expect(captured.warnings).toEqual([]);
    expect(
      await page.evaluate(() => ({
        count: document.adoptedStyleSheets.length,
        same: document.adoptedStyleSheets[0] === document.adoptedStyleSheets[2],
        rules: document.adoptedStyleSheets.map(
          (sheet) => sheet.cssRules[0]!.cssText,
        ),
      })),
    ).toEqual({
      count: 3,
      same: true,
      rules: [
        '#card:hover { opacity: 0.25; }',
        '#card:hover { opacity: 0.75; }',
        '#card:hover { opacity: 0.25; }',
      ],
    });
    await page.locator('#card').hover();
    expect(
      await page
        .locator('#card')
        .evaluate((element) => getComputedStyle(element).opacity),
    ).toBe('0.25');
    await page.close();
  });
  it(`${engine} reports stylesheet-set activation as a capture gap without enabling an inactive alternate`, async () => {
    const page = await create();
    const main =
      '#card{display:block;width:100px;height:50px;margin:20px}#card:hover{opacity:.5}';
    const alternate = '#card:hover{opacity:.25}';
    const alternateUrl = 'https://cdn.example.test/css/alternate.css';
    await page.route('https://app.example.test/', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: `<link rel="stylesheet" href="${cssUrl}"><link rel="alternate stylesheet" title="Other" href="${alternateUrl}"><div id="card">Card</div>`,
      }),
    );
    await page.route(cssUrl, (route) =>
      route.fulfill({ contentType: 'text/css', body: main }),
    );
    await page.route(alternateUrl, (route) =>
      route.fulfill({ contentType: 'text/css', body: alternate }),
    );
    await page.goto('https://app.example.test/');
    await page.locator('#card').hover();
    expect(
      await page
        .locator('#card')
        .evaluate((element) => getComputedStyle(element).opacity),
    ).toBe('0.5');
    await page.mouse.move(799, 599);
    await evaluateClosure(page, captureDomSnapshot, snapshotOptions);
    const before = await page.evaluate(() =>
      [...document.styleSheets].map((sheet) => sheet.disabled),
    );
    const captured = await evaluateClosure(page, captureCssStates, {
      ...options,
      styleSheets: [
        { url: cssUrl, text: main },
        { url: alternateUrl, text: alternate },
      ],
    });
    expect(captured.layers).toEqual([]);
    expect(captured.warnings).toContain(
      'Protected stylesheet CSS state reconstruction was skipped: Titled or alternate stylesheet activation could not be preserved',
    );
    expect(
      await page.evaluate(() =>
        [...document.styleSheets].map((sheet) => sheet.disabled),
      ),
    ).toEqual(before);
    await page.locator('#card').hover();
    expect(
      await page
        .locator('#card')
        .evaluate((element) => getComputedStyle(element).opacity),
    ).toBe('0.5');
    await page.close();
  });
}
