import { afterAll, expect, it } from 'vitest';
import type { Page } from 'playwright';
import { captureCssStates } from '../src/capture-css-states';
import { closeBrowser, evaluateClosure, newPage, openPage } from './_chromium';
import { closeWebKit, newWebKitPage, openWebKitPage } from './_webkit';

afterAll(async () => {
  await closeBrowser();
  await closeWebKit();
});

const options = {
  stateKey: '__nestedStates',
  maxCssBytes: 100_000,
  maxRules: 200,
  maxScannedRules: 2000,
  maxSelectors: 200,
  maxSamples: 128,
  maxMs: 500,
};
const css = `@layer palette, controls;
  @layer controls {
    .card { width:100px;height:50px;margin:20px;opacity:.9;background:red }
    .card, #unmatched {
      &:hover { opacity:.4;background:blue }
      @media(min-width:400px) { &:active { opacity:.2!important } }
      @supports(display:grid) { &:focus-visible { transform:translateX(3px) } }
      @media(min-width:5000px) { &:hover { opacity:.01 } }
      @supports(display:crystal-unsupported) { &:hover { background:green } }
    }
    .card:hover { opacity:.8 }
  }
  @layer palette { .card:active { opacity:.3!important } }`;

async function prepare(page: Page) {
  await page.mouse.move(799, 599);
  await page.evaluate(() =>
    Reflect.set(globalThis, '__nestedStates', [
      document.getElementById('card'),
    ]),
  );
}

/** Reuse the page/context with a fresh document and JavaScript realm for each input. */
async function loadCase(page: Page, source: string, markup: string) {
  await page.goto('about:blank');
  await page.setContent(`<style>${source}</style>${markup}`);
  expect(
    await page.evaluate(() => ({
      alreadySampled: Reflect.has(globalThis, '__nestedStates'),
      authoredCss: document.querySelector('style')?.textContent,
    })),
  ).toEqual({ alreadySampled: false, authoredCss: source });
  await prepare(page);
}

async function sourceState(page: Page) {
  return page.evaluate(() => ({
    css: [...document.styleSheets].flatMap((sheet) => {
      try {
        return [...sheet.cssRules].map((rule) => rule.cssText);
      } catch {
        return [];
      }
    }),
    disabled: [...document.styleSheets].map((sheet) => sheet.disabled),
    adopted: document.adoptedStyleSheets.length,
    html: document.body.innerHTML,
  }));
}

/** Ordinary classes keep native nesting/specificity, independently of sampler markers. */
async function exhaustive(page: Page, source: string) {
  return page.evaluate((source) => {
    for (const sheet of document.styleSheets) sheet.disabled = true;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(
      source
        .replace(/:hover/g, '.oracle-hover')
        .replace(/:active/g, '.oracle-active')
        .replace(/:focus-visible/g, '.oracle-focus-visible'),
    );
    document.adoptedStyleSheets = [sheet];
    const card = document.getElementById('card')!;
    const base = getComputedStyle(card);
    const opacity = Number(base.opacity),
      backgroundColor = base.backgroundColor;
    return Array.from({ length: 7 }, (_, index) => {
      const bits = index + 1;
      const hover = !!(bits & 1),
        active = !!(bits & 2),
        focusVisible = !!(bits & 4);
      card.className = [
        'card',
        hover && 'oracle-hover',
        active && 'oracle-active',
        focusVisible && 'oracle-focus-visible',
      ]
        .filter(Boolean)
        .join(' ');
      const style = getComputedStyle(card);
      const state: {
        hover: boolean;
        active: boolean;
        focusVisible: boolean;
        opacity?: number;
        backgroundColor?: string;
        transform?: number[];
        transformOrigin?: number[];
      } = { hover, active, focusVisible };
      if (Number(style.opacity) !== opacity)
        state.opacity = Number(style.opacity);
      if (style.backgroundColor !== backgroundColor)
        state.backgroundColor = style.backgroundColor;
      if (style.transform !== 'none') {
        const matrix = new DOMMatrixReadOnly(style.transform);
        state.transform = [
          matrix.a,
          matrix.b,
          matrix.c,
          matrix.d,
          matrix.e,
          matrix.f,
        ];
        state.transformOrigin = style.transformOrigin
          .split(' ')
          .slice(0, 2)
          .map(parseFloat);
      }
      return state;
    });
  }, source);
}

for (const [engine, open, createPage] of [
  ['Chromium', openPage, newPage],
  ['WebKit', openWebKitPage, newWebKitPage],
] as const) {
  it(`${engine} samples terminal nested states with native parent-list specificity and conditions`, async () => {
    const page = await open(
      `<style>${css}</style><div id="card" class="card"></div>`,
    );
    await prepare(page);
    const before = await sourceState(page);
    const result = await evaluateClosure(page, captureCssStates, options);
    expect(await sourceState(page)).toEqual(before);
    const expected = await exhaustive(page, css);
    expect(expected[0]).toMatchObject({
      opacity: 0.4,
      backgroundColor: 'rgb(0, 0, 255)',
    });
    expect(expected[1]).toMatchObject({ opacity: 0.3 });
    expect(result.warnings).toEqual([]);
    expect(result.layers[0]?.states).toEqual(expected);
    await page.close();
  });

  it(`${engine} samples nested states from protected reconstructed stylesheets and restores them`, async () => {
    const page = await open('');
    const cssUrl = 'https://cdn.example.test/nested.css';
    await page.route('https://app.example.test/', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: `<meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src https://cdn.example.test"><link rel="stylesheet" href="${cssUrl}"><div id="card" class="card"></div>`,
      }),
    );
    await page.route(cssUrl, (route) =>
      route.fulfill({ contentType: 'text/css', body: css }),
    );
    await page.goto('https://app.example.test/');
    await prepare(page);
    const before = await sourceState(page);
    const result = await evaluateClosure(page, captureCssStates, {
      ...options,
      styleSheets: [{ url: cssUrl, text: css }],
    });
    expect(await sourceState(page)).toEqual(before);
    expect(result.warnings).toEqual([]);
    expect(result.layers[0]?.states).toEqual(await exhaustive(page, css));
    await page.close();
  });

  it(`${engine} reports each unsupported nested selector without changing source rules`, async () => {
    const page = await createPage();
    try {
      for (const [name, source] of [
        ['dynamic ancestors', '.card:hover { &:active { opacity:.2 } }'],
        ['functional parents', ':is(.card,.other) { &:hover { opacity:.2 } }'],
        [
          'relative nested paths',
          '.group { .card { &:hover { opacity:.2 } } }',
        ],
        [
          'relative state descendants',
          '.card { &:hover > .child { opacity:.2 } }',
        ],
        ['combined state children', '.card { &:hover:active { opacity:.2 } }'],
      ] as const) {
        await loadCase(
          page,
          source,
          `<div class="group"><div id="card" class="card"><div class="child"></div></div></div>`,
        );
        const before = await sourceState(page);
        const result = await evaluateClosure(page, captureCssStates, options);
        expect(
          result.layers.flatMap((layer) => layer.states),
          name,
        ).toEqual([]);
        expect(
          [
            ...result.warnings,
            ...result.layers.flatMap((layer) => layer.unsupported),
          ],
          name,
        ).toContain('Complex CSS state selector was not captured');
        expect(await sourceState(page), name).toEqual(before);
      }
    } finally {
      await page.close();
    }
  });

  it(`${engine} includes nested rules in each budget and restores incomplete samples`, async () => {
    const page = await createPage();
    try {
      for (const [name, limits, source] of [
        [
          'scanned-rules',
          { maxScannedRules: 1 },
          '.card { &:hover { opacity:.5 } }',
        ],
        [
          'state-rules',
          { maxRules: 1 },
          '.card { &:hover { opacity:.5 } &:active { opacity:.2 } }',
        ],
        [
          'selectors',
          { maxSelectors: 1 },
          '.card, #other { &:hover { opacity:.5 } }',
        ],
        [
          'samples',
          { maxSamples: 2 },
          '.card { &:hover { opacity:.5 } &:active { opacity:.2 } }',
        ],
        [
          'nesting-depth',
          {},
          `.card { ${'@media(all) {'.repeat(13)} &:hover { opacity:.5 } ${'}'.repeat(13)} }`,
        ],
      ] as const) {
        await loadCase(page, source, `<div id="card" class="card"></div>`);
        const before = await sourceState(page);
        const result = await evaluateClosure(page, captureCssStates, {
          ...options,
          ...limits,
        });
        expect(result.layers, name).toEqual([]);
        expect(result.warnings, name).toContainEqual(
          expect.stringContaining(`budget ${name} exceeded`),
        );
        expect(await sourceState(page), name).toEqual(before);
      }
    } finally {
      await page.close();
    }
  });
}
