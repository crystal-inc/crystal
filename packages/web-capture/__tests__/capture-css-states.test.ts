import { afterAll, expect, it } from 'vitest';
import { captureCssStates } from '../src/capture-css-states';
import { captureDomSnapshot } from '../src/dom-snapshot';
import { closeBrowser, evaluateClosure, openPage } from './_chromium';
import { closeWebKit, openWebKitPage } from './_webkit';

afterAll(async () => {
  await closeBrowser();
  await closeWebKit();
});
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

it('restores selectors and inline styles exactly after native cascade sampling', async () => {
  const page =
    await openPage(`<style>.card:hover{opacity:.5}.card:active{opacity:.2!important}</style>
    <div id="card" class="card" style="width:100px;height:50px;margin:20px;transition:opacity 1s!important"></div>`);
  await page.mouse.move(799, 599);
  await evaluateClosure(page, captureDomSnapshot, snapshotOptions);
  const read = () =>
    page.evaluate(() => ({
      selectors: [...document.styleSheets[0]!.cssRules].map(
        (rule) => (rule as CSSStyleRule).selectorText,
      ),
      style: document.getElementById('card')!.getAttribute('style'),
      marker: document
        .getElementById('card')!
        .getAttribute('data-crystal-capture-css-state'),
    }));
  const before = await read();
  const result = await evaluateClosure(page, captureCssStates, options);
  expect(result.layers[0]!.states).toContainEqual(
    expect.objectContaining({
      hover: true,
      active: true,
      focusVisible: false,
      opacity: 0.2,
    }),
  );
  expect(await read()).toEqual(before);
});

it('restores partially rewritten rules when the rule budget runs out', async () => {
  const page = await openPage(
    `<style>.card:hover{opacity:.5}.card:active{opacity:.2}</style><div class="card" style="width:100px;height:50px;margin:20px"></div>`,
  );
  await page.mouse.move(799, 599);
  await evaluateClosure(page, captureDomSnapshot, snapshotOptions);
  const result = await evaluateClosure(page, captureCssStates, {
    ...options,
    maxRules: 1,
  });
  expect(result.warnings).toContain(
    'CSS interaction capture reached its bounded rule, selector or sampling budget',
  );
  expect(
    await page.evaluate(
      () => (document.styleSheets[0]!.cssRules[0] as CSSStyleRule).selectorText,
    ),
  ).toBe('.card:hover');
  expect(await page.locator('[data-crystal-capture-css-state]').count()).toBe(
    0,
  );
});

it('reports complex descendant selectors and unmapped inherited colors as capture gaps', async () => {
  const page =
    await openPage(`<style>.group:hover .child{opacity:.5}.child:hover{color:#f00}</style>
    <div class="group" style="margin:20px"><span id="child" class="child">Label</span></div>`);
  await page.mouse.move(799, 599);
  const snapshot = await evaluateClosure(
    page,
    captureDomSnapshot,
    snapshotOptions,
  );
  const result = await evaluateClosure(page, captureCssStates, options);
  const layer = result.layers.find(
    (layer) => snapshot.layers[layer.index]!.name === 'child',
  )!;
  expect(layer.unsupported).toContain(
    'Complex CSS state selector was not captured',
  );
  expect(layer.unsupported).toContain(
    'CSS state descendant text color mapping was not captured',
  );
});

for (const [engine, open] of [
  ['Chromium', openPage],
  ['WebKit', openWebKitPage],
] as const)
  for (const [name, css] of [
    [
      'functional comma groups',
      '.card:hover,:is(.card,.other):active{opacity:.5}',
    ],
    [
      'ancestor and multiple state conditions',
      '.group:hover .card{opacity:.5}.card:hover:active{background-color:blue}',
    ],
    [
      'namespace prefixes unavailable to native document queries',
      '@namespace svg url(http://www.w3.org/2000/svg);.card:hover,svg|a:hover{opacity:.5}',
    ],
  ] as const)
    it(`${engine} leaves ${name} intact and reports them without sampling a partial selector list`, async () => {
      const page = await open(
        `<style>${css}</style><div class="group"><div id="card" class="card" style="width:100px;height:50px;margin:20px">Card</div></div>`,
      );
      await page.locator('#card').hover();
      expect(
        await page
          .locator('#card')
          .evaluate((element) => getComputedStyle(element).opacity),
      ).toBe('0.5');
      await page.mouse.move(799, 599);
      await evaluateClosure(page, captureDomSnapshot, snapshotOptions);
      const before = await page.evaluate(() => ({
        css: [...document.styleSheets[0]!.cssRules].map((rule) => rule.cssText),
        style: document.getElementById('card')!.getAttribute('style'),
      }));
      const result = await evaluateClosure(page, captureCssStates, options);
      expect(
        result.layers
          .flatMap((layer) => layer.states)
          .some(
            (state) =>
              state.opacity !== undefined ||
              state.backgroundColor !== undefined ||
              state.transform !== undefined,
          ),
      ).toBe(false);
      expect([
        ...result.warnings,
        ...result.layers.flatMap((layer) => layer.unsupported),
      ]).toContain('Complex CSS state selector was not captured');
      expect(
        await page.evaluate(() => ({
          css: [...document.styleSheets[0]!.cssRules].map(
            (rule) => rule.cssText,
          ),
          style: document.getElementById('card')!.getAttribute('style'),
        })),
      ).toEqual(before);
      expect(
        await page.locator('[data-crystal-capture-css-state]').count(),
      ).toBe(0);
      await page.locator('#card').hover();
      expect(
        await page
          .locator('#card')
          .evaluate((element) => getComputedStyle(element).opacity),
      ).toBe('0.5');
      await page.close();
    });

for (const [engine, open] of [
  ['Chromium', openPage],
  ['WebKit', openWebKitPage],
] as const) {
  it(`${engine} derives all seven states from relevant masks like an independent exhaustive cascade`, async () => {
    const css = `.card{opacity:.9;background:red;width:100px;height:50px;margin:20px}
      .card:hover,.unused:hover{--paint-opacity:.4;opacity:var(--paint-opacity)}
      @media(min-width:400px){#card:active{background:blue;transform:translateY(6px)}}
      @supports(display:grid){#card:focus-visible{opacity:.2!important;transform:translateX(3px)}}`;
    const page = await open(
      `<style>${css}</style><div id="card" class="card">Card</div>`,
    );
    await page.mouse.move(799, 599);
    await page.evaluate(() =>
      Reflect.set(globalThis, '__states', [document.getElementById('card')]),
    );
    const read = () =>
      page.evaluate(() => ({
        css: [...document.querySelector('style')!.sheet!.cssRules].map(
          (rule) => rule.cssText,
        ),
        style: document.getElementById('card')!.getAttribute('style'),
        markers: [...document.getElementById('card')!.attributes]
          .filter((attribute) =>
            attribute.name.startsWith('data-crystal-capture-css-state'),
          )
          .map((attribute) => [attribute.name, attribute.value]),
      }));
    const before = await read();
    const result = await evaluateClosure(page, captureCssStates, {
      ...options,
      maxSamples: 7,
    });
    expect(result.warnings).toEqual([]);
    expect(await read()).toEqual(before);
    // Independent oracle: ordinary class selectors, no sampler markers or mask
    // reduction, and native cascade evaluation for every flag combination.
    const exhaustive = await page.evaluate((css) => {
      const card = document.getElementById('card')!;
      document.querySelector('style')!.textContent = css
        .replace(/:hover/g, '.oracle-hover')
        .replace(/:active/g, '.oracle-active')
        .replace(/:focus-visible/g, '.oracle-focus-visible');
      const base = getComputedStyle(card);
      const opacity = Number(base.opacity),
        color = base.backgroundColor;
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
        if (style.backgroundColor !== color)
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
    }, css);
    expect(result.layers[0]!.states).toEqual(exhaustive);
    await page.close();
  });

  it(`${engine} recovers earlier selector masks for late admitted candidates and skips native poses before charging samples`, async () => {
    const hidden = Array.from(
      { length: 130 },
      () => '<div class="target" hidden></div>',
    ).join('');
    const page = await open(
      `<style>.target:active{opacity:.2}#card:hover{background:blue}#native:focus-visible{opacity:.4}</style>${hidden}<div id="card" class="target" style="width:100px;height:50px;margin:20px"></div><input id="native" style="width:100px;height:50px;margin:20px">`,
    );
    await page.mouse.move(799, 599);
    await page.locator('#native').focus();
    expect(
      await page
        .locator('#native')
        .evaluate((element) => element.matches(':focus-visible')),
    ).toBe(true);
    await page.evaluate(() =>
      Reflect.set(globalThis, '__states', [
        document.getElementById('card'),
        document.getElementById('native'),
      ]),
    );
    const result = await evaluateClosure(page, captureCssStates, {
      ...options,
      maxSamples: 4,
    });
    const card = result.layers.find((layer) => layer.index === 0)!;
    expect(card.states).toHaveLength(7);
    expect(card.states).toContainEqual({
      hover: false,
      active: true,
      focusVisible: false,
      opacity: 0.2,
    });
    expect(card.states).toContainEqual({
      hover: true,
      active: true,
      focusVisible: true,
      opacity: 0.2,
      backgroundColor: 'rgb(0, 0, 255)',
    });
    expect(
      result.layers.find((layer) => layer.index === 1)!.unsupported,
    ).toContain('CSS states were captured from an already active source pose');
    expect(
      result.warnings.some((warning) => warning.includes('budget samples')),
    ).toBe(false);
    expect(
      result.warnings.some((warning) =>
        warning.includes('budget query-matches'),
      ),
    ).toBe(true);
    expect(
      await page.evaluate(() =>
        [...document.querySelectorAll('*')].some((element) =>
          [...element.attributes].some((attribute) =>
            attribute.name.startsWith('data-crystal-capture-css-state'),
          ),
        ),
      ),
    ).toBe(false);
    await page.close();
  });

  it(`${engine} reports distinct scan, state-rule and endpoint budgets without sampling incomplete cascades`, async () => {
    const page = await open(
      '<style>.unused{color:red}.card:hover{opacity:.5}.card:active{opacity:.2}</style><div id="card" class="card"></div>',
    );
    await page.evaluate(() =>
      Reflect.set(globalThis, '__states', [document.getElementById('card')]),
    );
    const scanned = await evaluateClosure(page, captureCssStates, {
      ...options,
      maxScannedRules: 1,
    });
    expect(scanned.layers).toEqual([]);
    expect(scanned.warnings).toContainEqual(
      expect.stringMatching(
        /scanned-rules exceeded in discovery: 2\/1; scanned=2, stateRules=0/,
      ),
    );
    const stateRules = await evaluateClosure(page, captureCssStates, {
      ...options,
      maxRules: 1,
      maxScannedRules: 10,
    });
    expect(stateRules.layers).toEqual([]);
    expect(stateRules.warnings).toContainEqual(
      expect.stringMatching(
        /state-rules exceeded in discovery: 2\/1; scanned=3, stateRules=2/,
      ),
    );
    const sampled = await evaluateClosure(page, captureCssStates, {
      ...options,
      maxSamples: 2,
    });
    expect(sampled.layers).toEqual([]);
    expect(sampled.warnings).toContainEqual(
      expect.stringMatching(
        /samples exceeded in sampling: 3\/2; scanned=3, stateRules=2, selectors=2, samples=0/,
      ),
    );
    expect(
      await page.evaluate(() =>
        [...document.querySelector('style')!.sheet!.cssRules].map(
          (rule) => rule.cssText,
        ),
      ),
    ).toEqual([
      '.unused { color: red; }',
      '.card:hover { opacity: 0.5; }',
      '.card:active { opacity: 0.2; }',
    ]);
    await page.close();
  });
}

for (const [engine, open] of [
  ['Chromium', openPage],
  ['WebKit', openWebKitPage],
] as const)
  it(`${engine} reserves sampled candidates for supported rules and promotes matching diagnostic entries`, async () => {
    const children = Array.from(
      { length: 130 },
      (_, index) => `<div id="child${index}" class="child"></div>`,
    ).join('');
    const page = await open(
      `<style>.group:hover .child{opacity:.2}.other:hover .other-child{opacity:.3}#child0:hover{opacity:.6}#late:hover{opacity:.4;background:blue}</style><div class="group">${children}</div><div class="other"><div id="other" class="other-child"></div></div><div id="late" style="width:100px;height:50px;margin:20px"></div>`,
    );
    await page.mouse.move(799, 599);
    await page.evaluate(() =>
      Reflect.set(globalThis, '__states', [
        ...document.querySelectorAll('.child,#other,#late'),
      ]),
    );
    const before = await page.evaluate(() => ({
      css: [...document.querySelector('style')!.sheet!.cssRules].map(
        (rule) => rule.cssText,
      ),
      html: document.body.innerHTML,
    }));
    const result = await evaluateClosure(page, captureCssStates, options);
    const promoted = result.layers.find((layer) => layer.index === 0)!;
    expect(promoted.states).toHaveLength(7);
    expect(promoted.states).toContainEqual({
      hover: true,
      active: false,
      focusVisible: false,
      opacity: 0.6,
    });
    expect(promoted.unsupported).toContain(
      'Complex CSS state selector was not captured',
    );
    const late = result.layers.find((layer) => layer.index === 131)!;
    expect(late.states).toHaveLength(7);
    expect(late.states).toContainEqual({
      hover: true,
      active: false,
      focusVisible: false,
      opacity: 0.4,
      backgroundColor: 'rgb(0, 0, 255)',
    });
    expect(result.layers).toHaveLength(129);
    expect(result.warnings).toContainEqual(
      expect.stringContaining('diagnostic-candidates'),
    );
    expect(
      await page.evaluate(() => ({
        css: [...document.querySelector('style')!.sheet!.cssRules].map(
          (rule) => rule.cssText,
        ),
        html: document.body.innerHTML,
      })),
    ).toEqual(before);
    await page.close();
  });

for (const [engine, open] of [
  ['Chromium', openPage],
  ['WebKit', openWebKitPage],
] as const)
  it(`${engine} discovers static declarations without charging their unnecessary serialization to the CSS budget`, async () => {
    const staticCss = Array.from(
      { length: 20 },
      (_, index) =>
        `.unused-${index}{--static-payload:"${'x'.repeat(10_000)}"}`,
    ).join('');
    const page = await open(
      `<style>${staticCss}#card:hover{opacity:.5}</style><div id="card" style="width:100px;height:50px;margin:20px"></div>`,
    );
    await page.mouse.move(799, 599);
    await page.evaluate(() =>
      Reflect.set(globalThis, '__states', [document.getElementById('card')]),
    );
    const result = await evaluateClosure(page, captureCssStates, {
      ...options,
      maxRules: 1,
      maxScannedRules: 100,
      maxCssBytes: 2000,
      maxSamples: 1,
    });
    expect(result.warnings).toEqual([]);
    expect(result.layers[0]!.states).toHaveLength(7);
    expect(result.layers[0]!.states).toContainEqual({
      hover: true,
      active: false,
      focusVisible: false,
      opacity: 0.5,
    });
    await page.close();
  });
