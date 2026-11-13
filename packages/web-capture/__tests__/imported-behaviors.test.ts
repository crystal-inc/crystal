import { readFile } from 'node:fs/promises';
import { afterAll, describe, expect, it } from 'vitest';
import type { Page } from 'playwright';
import { WebImportLayerTreeSchema } from '@repo/api-contracts';
import { serializeNodesToHtml, serializeTwin } from '@repo/engine/html-export';
import { createNode } from '@repo/engine/nodes';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
} from '@repo/engine/testing';
import { convertWebLayersToSourceIR } from '../../workspace/src/web-import/convertToSourceIR';
import { DEFAULT_CAPTURE_LIMITS, extractPageLayers } from '../src';
import { closeBrowser, openPage } from './_chromium';
import { playwrightTestHost } from './_playwrightHost';
import { closeWebKit, openWebKitPage } from './_webkit';

afterAll(async () => {
  await closeBrowser();
  await closeWebKit();
});

async function htmlPreview(
  html: string,
  open: (html: string) => Promise<Page>,
  screenshotRaster = false,
) {
  const page = await open(html);
  const captured = await extractPageLayers(
    playwrightTestHost(
      page,
      undefined,
      screenshotRaster
        ? {
            captureVisualRegion: async ({ documentRect }) =>
              `data:image/png;base64,${(await page.screenshot({ clip: documentRect, omitBackground: true })).toString('base64')}`,
          }
        : {},
    ),
    {
      limits: DEFAULT_CAPTURE_LIMITS,
    },
  );
  const ir = await convertWebLayersToSourceIR(captured.layerTree);
  const imported = ir.pages[0]!;
  const graph = createStandaloneSceneGraph();
  for (const node of imported.nodes) graph.addNode(node, node.parentId);
  const twin = serializeTwin(graph, imported.rootIds[0]!, {
    viewport: { width: 800, height: 600 },
  });
  if (!twin.ok) throw new Error(twin.error.kind);
  await page.setContent(twin.html);
  return { page, imported, ir };
}

const ENGINES: [string, (html: string) => Promise<Page>][] = [
  ['Chromium', openPage],
  ['WebKit', openWebKitPage],
];
describe.each(ENGINES)('imported HTML behaviors (%s)', (_engine, open) => {
  async function pinMotion(page: Page, nodeId: string, top: number, start = 0) {
    await page.evaluate((start) => scrollTo(0, start), start);
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
    );
    await page.evaluate(
      ({ nodeId, top }) => {
        const samples: number[] = [];
        Object.assign(window, { pinMotionErrors: samples });
        window.addEventListener(
          'scroll',
          () => {
            const placement = [
              ...document.querySelectorAll<HTMLElement>('[data-crystal-id]'),
            ].find((element) => element.dataset.crystalId === nodeId)!;
            const body = placement.querySelector<HTMLElement>(
              ':scope > .crystal-body',
            )!;
            samples.push(Math.abs(body.getBoundingClientRect().top - top));
          },
          { capture: true, passive: true },
        );
      },
      { nodeId, top },
    );
    await page.mouse.move(700, 300);
    for (const delta of [90, 90, 90, -90, -90]) {
      await page.mouse.wheel(0, delta);
      await page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          ),
      );
    }
    return page.evaluate<number[]>(() =>
      Reflect.get(window, 'pinMotionErrors'),
    );
  }

  it('holds pin geometry before scroll callbacks for a sticky header inside page clipping', async () => {
    const { page, imported } = await htmlPreview(
      '<style>body{margin:0}main{height:2400px}header{position:sticky;top:12px;height:64px;background:red}</style><main><header id="sticky">Navigation</header></main>',
      open,
    );
    const header = imported.nodes.find((node) => node.name === 'sticky')!;
    const errors = await pinMotion(page, header.id, 12);
    expect(errors.length).toBeGreaterThanOrEqual(5);
    expect(Math.max(...errors)).toBeLessThan(0.1);
    await page.close();
  });

  it('keeps a sticky header pinned when a live patch moves its ancestor', async () => {
    const page = await open('');
    const tree = WebImportLayerTreeSchema.parse({
      root: {
        kind: 'frame',
        name: 'page',
        rect: { x: 0, y: 0, width: 800, height: 3000 },
        children: [
          {
            kind: 'frame',
            name: 'section',
            rect: { x: 0, y: 100, width: 800, height: 1500 },
            interaction: { sourceKey: 2 },
            children: [
              {
                kind: 'rect',
                name: 'sticky',
                rect: { x: 0, y: 0, width: 800, height: 64 },
                interaction: {
                  sourceKey: 3,
                  position: { kind: 'sticky', top: 12, containerSourceKey: 2 },
                },
              },
            ],
          },
        ],
      },
    });
    const ir = await convertWebLayersToSourceIR(tree, {
      inferAutoLayout: false,
    });
    const imported = ir.pages[0]!;
    const graph = createStandaloneSceneGraph();
    for (const node of imported.nodes) graph.addNode(node, node.parentId);
    const initial = serializeTwin(graph, imported.rootIds[0]!, {
      viewport: { width: 800, height: 600 },
    });
    if (!initial.ok) throw new Error(initial.error.kind);
    await page.setContent(initial.html);
    const section = imported.nodes.find((node) => node.name === 'section')!;
    const header = imported.nodes.find((node) => node.name === 'sticky')!;
    const body = page
      .locator(`[data-crystal-id="${header.id}"] > .crystal-body`)
      .first();
    await page.evaluate(() => scrollTo(0, 400));
    await expect
      .poll(() =>
        body.evaluate((element) => element.getBoundingClientRect().top),
      )
      .toBe(12);
    graph.updateComponent(section.id, 'transform', { y: 200 });
    const next = serializeTwin(graph, imported.rootIds[0]!, {
      viewport: { width: 800, height: 600 },
    });
    if (!next.ok) throw new Error(next.error.kind);
    await page.evaluate(
      (patch) =>
        Reflect.get(
          window,
          Symbol.for('crystal.document-runtime'),
        ).runtime.twin.applyPatch(patch),
      next.patch,
    );
    await expect
      .poll(() =>
        body.evaluate((element) => element.getBoundingClientRect().top),
      )
      .toBe(12);
    await page.close();
  });

  it.each(['snapshot', 'responsive'] as const)(
    'keeps viewport pinning in standalone %s exports with a bounded outer viewport',
    async (layout) => {
      const { page, imported } = await htmlPreview(
        '<style>body{margin:0;height:2400px}header{position:fixed;top:12px;width:300px;height:64px;background:red}</style><header id="fixed">Navigation</header>',
        open,
      );
      const graph = createStandaloneSceneGraph();
      for (const node of imported.nodes) graph.addNode(node, node.parentId);
      const rootIds = [...imported.rootIds];
      if (layout === 'responsive') {
        const sibling = createNode('frame', {
          transform: { x: 900, y: 0, width: 100, height: 100 },
        });
        graph.addNode(sibling, null);
        rootIds.push(sibling.id);
      }
      const exported = serializeNodesToHtml(graph, rootIds, {
        layout,
        behavior: { host: 'standalone' },
      });
      if (!exported.ok) throw new Error(exported.error.kind);
      await page.goto('about:blank');
      await page.setContent(exported.html);
      const header = imported.nodes.find((node) => node.name === 'fixed')!;
      const errors = await pinMotion(page, header.id, 12);
      expect(errors.length).toBeGreaterThanOrEqual(5);
      expect(Math.max(...errors)).toBeLessThan(0.1);
      await page.close();
    },
  );

  it.each([
    { y: 0, top: 0 },
    { y: 800, top: 20 },
    { y: 800, top: -120 },
  ])(
    'holds pin geometry before scroll callbacks while a retained scene changes variants at $y / $top',
    async ({ y, top }) => {
      const page = await open('');
      const tree = WebImportLayerTreeSchema.parse({
        root: {
          kind: 'frame',
          name: 'page',
          rect: { x: 0, y: 0, width: 800, height: 3000 },
          children: [
            {
              kind: 'frame',
              name: 'section',
              rect: { x: 0, y: 0, width: 800, height: 2600 },
              children: [
                {
                  kind: 'frame',
                  name: 'story',
                  rect: { x: 0, y, width: 800, height: 400 },
                  interaction: {
                    sourceKey: 10,
                    scrollScene: {
                      start: y - top,
                      activeEnd: y - top + 1200,
                      end: y - top + 1600,
                      top,
                      initialIndex: 0,
                      states: [
                        { sourceKey: 11, from: 0 },
                        { sourceKey: 12, from: y - top + 180 },
                      ],
                      controls: [],
                    },
                  },
                  children: [11, 12].map((sourceKey) => ({
                    kind: 'frame',
                    name: `state ${sourceKey}`,
                    rect: { x: 0, y: 0, width: 800, height: 400 },
                    interaction: { sourceKey },
                    children: [
                      {
                        kind: 'rect',
                        name: `paint ${sourceKey}`,
                        rect: { x: 0, y: 0, width: 800, height: 400 },
                        fills: [
                          {
                            type: 'solid',
                            color: {
                              r: sourceKey === 11 ? 1 : 0,
                              g: 0,
                              b: 0,
                              a: 1,
                            },
                          },
                        ],
                      },
                    ],
                  })),
                },
              ],
            },
          ],
        },
      });
      const ir = await convertWebLayersToSourceIR(tree, {
        inferAutoLayout: false,
      });
      const imported = ir.pages[0]!;
      const owner = imported.nodes.find((node) => node.name === 'story')!;
      const graph = createStandaloneSceneGraph();
      for (const node of imported.nodes) graph.addNode(node, node.parentId);
      const twin = serializeTwin(graph, imported.rootIds[0]!, {
        viewport: { width: 800, height: 600 },
        scene: { pageId: 'page', components: createTestComponentIndex(graph) },
      });
      if (!twin.ok) throw new Error(twin.error.kind);
      await page.setContent(twin.html);
      const errors = await pinMotion(page, owner.id, top, y - top);
      expect(errors.length).toBeGreaterThanOrEqual(5);
      expect(Math.max(...errors)).toBeLessThan(0.1);
      const body = page
        .locator(`[data-crystal-id="${owner.id}"] > .crystal-body`)
        .first();
      await page.evaluate((y) => scrollTo(0, y), y + 1500);
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(resolve)),
      );
      expect(
        await body.evaluate((element) => element.getBoundingClientRect().top),
      ).toBeCloseTo(-300, 1);
      await page.evaluate((y) => scrollTo(0, y), y - top + 180);
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(resolve)),
      );
      expect(
        await body.evaluate((element) => element.getBoundingClientRect().top),
      ).toBeCloseTo(top, 1);
      const refs = owner.components.behavior!.entries.find(
        (entry) => entry.title === 'Imported scroll scene',
      )!.nodeRefs!;
      await expect
        .poll(() =>
          page
            .locator('[data-crystal-variant-id]:not([hidden])')
            .getAttribute('data-crystal-variant-id'),
        )
        .toBe(refs.variant1);
      const section = imported.nodes.find((node) => node.name === 'section')!;
      graph.updateComponent(section.id, 'transform', { y: 100 });
      const moved = serializeTwin(graph, imported.rootIds[0]!, {
        viewport: { width: 800, height: 600 },
        scene: { pageId: 'page', components: createTestComponentIndex(graph) },
      });
      if (!moved.ok) throw new Error(moved.error.kind);
      await page.evaluate(
        (patch) =>
          Reflect.get(
            window,
            Symbol.for('crystal.document-runtime'),
          ).runtime.twin.applyPatch(patch),
        moved.patch,
      );
      await expect
        .poll(() =>
          body.evaluate((element) => element.getBoundingClientRect().top),
        )
        .toBe(top);
      await expect
        .poll(() =>
          page
            .locator('[data-crystal-variant-id]:not([hidden])')
            .getAttribute('data-crystal-variant-id'),
        )
        .toBe(refs.variant0);
      await page.close();
    },
  );

  it('imports a late valid hover control after more than 128 complex-selector matches', async () => {
    const children = Array.from(
      { length: 130 },
      (_, index) => `<span class="child">${index}</span>`,
    ).join('');
    const { page, imported } = await htmlPreview(
      `<style>.group:hover .child{opacity:.2}#late{width:140px;height:60px;margin:20px;background:red}#late:hover{opacity:.4;background:blue}</style><div class="group">${children}</div><div id="late">Late control</div>`,
      open,
    );
    const late = imported.nodes.find((node) => node.name === 'late')!;
    expect(
      late.components.behavior?.entries.some(
        (entry) => entry.title === 'Imported CSS states',
      ),
    ).toBe(true);
    const body = page
      .locator(`[data-crystal-id="${late.id}"] > .crystal-body`)
      .first();
    await body.hover();
    expect(
      await body.evaluate((element) => getComputedStyle(element).opacity),
    ).toBe('0.4');
    expect(
      await body
        .locator(':scope > .crystal-paint')
        .first()
        .evaluate((element) => getComputedStyle(element).backgroundColor),
    ).toBe('rgb(0, 0, 255)');
  });
  it('preserves late hover rules after a large static stylesheet', async () => {
    const staticCss = Array.from(
      { length: 5000 },
      (_, index) => `.unused-${index}{color:red}`,
    ).join('');
    const { page, imported } = await htmlPreview(
      `<style>${staticCss}#card{background:red}#card:hover{opacity:.4;background:blue}</style><div id="card" style="margin:20px;width:140px;height:60px">Card</div>`,
      open,
    );
    const card = imported.nodes.find((node) => node.name === 'card')!;
    expect(
      card.components.behavior?.entries.some(
        (entry) => entry.title === 'Imported CSS states',
      ),
    ).toBe(true);
    const body = page
      .locator(`[data-crystal-id="${card.id}"] > .crystal-body`)
      .first();
    await body.hover();
    expect(
      await body.evaluate((element) => getComputedStyle(element).opacity),
    ).toBe('0.4');
    expect(
      await body
        .locator(':scope > .crystal-paint')
        .first()
        .evaluate((element) => getComputedStyle(element).backgroundColor),
    ).toBe('rgb(0, 0, 255)');
  });
  it('imports every hover-only endpoint beyond the eighteenth candidate', async () => {
    const cards = Array.from(
      { length: 25 },
      (_, index) => `<div id="card${index}" class="card">${index}</div>`,
    ).join('');
    const { page, imported } = await htmlPreview(
      `<style>.card{display:inline-block;margin:2px;width:60px;height:30px;background:red}.card:hover{opacity:.4;background:blue}</style>${cards}`,
      open,
    );
    const stateNodes = imported.nodes.filter((node) =>
      node.components.behavior?.entries.some(
        (entry) => entry.title === 'Imported CSS states',
      ),
    );
    expect(stateNodes).toHaveLength(25);
    const last = stateNodes.find((node) => node.name === 'card24')!;
    const body = page
      .locator(`[data-crystal-id="${last.id}"] > .crystal-body`)
      .first();
    await body.hover();
    expect(
      await body.evaluate((element) => getComputedStyle(element).opacity),
    ).toBe('0.4');
    expect(
      await body
        .locator(':scope > .crystal-paint')
        .first()
        .evaluate((element) => getComputedStyle(element).backgroundColor),
    ).toBe('rgb(0, 0, 255)');
  });
  it('imports static ancestor chains and escaped utility selectors through HTML preview while restoring the source cascade', async () => {
    const html = String.raw`<style>
      .button{display:inline-block;width:140px;height:60px;margin:20px;background:red}
      .unused:hover,.nav[data-label="nav,cta:hover"] > .toolbar > .button:hover{opacity:.4;transform:translateY(6px)}
      .hover\:bg-blue:hover{background-color:blue}
    </style><div class="nav" data-label="nav,cta:hover"><div class="toolbar"><div id="card" class="button hover:bg-blue">Card</div></div></div><div id="outside" class="button">Outside</div>`;
    const page = await open(html);
    await page.locator('#card').hover();
    const original = await page.locator('#card').evaluate((element) => ({
      opacity: getComputedStyle(element).opacity,
      fill: getComputedStyle(element).backgroundColor,
      top: element.getBoundingClientRect().top,
    }));
    expect(original.opacity).toBe('0.4');
    expect(original.fill).toBe('rgb(0, 0, 255)');
    await page.mouse.move(799, 599);
    const selectors = await page.evaluate(() =>
      [...document.styleSheets[0]!.cssRules].map((rule) => rule.cssText),
    );
    const captured = await extractPageLayers(playwrightTestHost(page), {
      limits: DEFAULT_CAPTURE_LIMITS,
    });
    expect(
      await page.evaluate(() =>
        [...document.styleSheets[0]!.cssRules].map((rule) => rule.cssText),
      ),
    ).toEqual(selectors);
    expect(await page.locator('[data-crystal-capture-css-state]').count()).toBe(
      0,
    );
    await page.locator('#card').hover();
    expect(
      await page
        .locator('#card')
        .evaluate((element) => getComputedStyle(element).opacity),
    ).toBe(original.opacity);
    const ir = await convertWebLayersToSourceIR(captured.layerTree);
    const imported = ir.pages[0]!;
    const card = imported.nodes.find((node) => node.name === 'card')!;
    const outside = imported.nodes.find((node) => node.name === 'outside')!;
    expect(
      card.components.behavior?.entries.some(
        (entry) => entry.title === 'Imported CSS states',
      ),
    ).toBe(true);
    expect(outside.components.behavior).toBeUndefined();
    const graph = createStandaloneSceneGraph();
    for (const node of imported.nodes) graph.addNode(node, node.parentId);
    const twin = serializeTwin(graph, imported.rootIds[0]!, {
      viewport: { width: 800, height: 600 },
    });
    if (!twin.ok) throw new Error(twin.error.kind);
    await page.setContent(twin.html);
    const body = page
      .locator(`[data-crystal-id="${card.id}"] > .crystal-body`)
      .first();
    await body.hover();
    expect(
      await body.evaluate((element) => getComputedStyle(element).opacity),
    ).toBe(original.opacity);
    expect(
      await body
        .locator(':scope > .crystal-paint')
        .first()
        .evaluate((element) => getComputedStyle(element).backgroundColor),
    ).toBe(original.fill);
    expect(
      await body.evaluate((element) => element.getBoundingClientRect().top),
    ).toBeCloseTo(original.top, 1);
  });
  it('does not invent transforms that native CSS ignores on non-replaced inline boxes', async () => {
    const html = `<style>#link:hover{transform:translateY(6px)}</style><p style="margin:20px"><a id="link">Label</a></p>`;
    const source = await open(html);
    await source.locator('#link').hover();
    const sourceTop = await source
      .locator('#link')
      .evaluate((element) => element.getBoundingClientRect().top);
    await source.close();
    const { page, imported } = await htmlPreview(html, open);
    const link = imported.nodes.find((node) => node.name === 'link')!;
    const body = page
      .locator(`[data-crystal-id="${link.id}"] > .crystal-body`)
      .first();
    await body.hover();
    expect(
      await body.evaluate((element) => element.getBoundingClientRect().top),
    ).toBeCloseTo(sourceTop, 1);
  });

  it('reports background recoloring baked into raster pixels while retaining independent opacity states', async () => {
    const { page, imported, ir } = await htmlPreview(
      `<style>
      #card{margin:20px;width:100px;height:50px;background:red;clip-path:circle(50%)}
      #card:hover{background:blue;opacity:.5}
    </style><div id="card"></div>`,
      open,
      true,
    );
    const card = imported.nodes.find((node) => node.name === 'card')!;
    const css = card.components.behavior?.entries.find(
      (entry) => entry.title === 'Imported CSS states',
    )?.css;
    expect(css).toContain('opacity:0.5');
    expect(css).not.toContain('--crystal-fill');
    expect(css).not.toContain('background-color');
    expect(ir.warnings).toContainEqual(
      expect.objectContaining({
        nodeId: card.id,
        feature: 'Interaction',
        reason: expect.stringContaining('rasterized content'),
      }),
    );
    const body = page
      .locator(`[data-crystal-id="${card.id}"] > .crystal-body`)
      .first();
    await body.hover();
    expect(
      await body.evaluate((element) => getComputedStyle(element).opacity),
    ).toBe('0.5');
  });
  it('imports own-layer CSS states from public constructed stylesheets', async () => {
    const { page, imported } = await htmlPreview(
      `<button id="card" style="margin:20px;width:140px;height:60px">Card</button>
      <script>const sheet = new CSSStyleSheet();sheet.replaceSync('#card:hover{opacity:.4}');document.adoptedStyleSheets = [sheet];</script>`,
      open,
    );
    const card = imported.nodes.find((node) => node.name === 'card')!;
    expect(
      card.components.behavior?.entries.some(
        (entry) => entry.title === 'Imported CSS states',
      ),
    ).toBe(true);
    const body = page
      .locator(`[data-crystal-id="${card.id}"] > .crystal-body`)
      .first();
    await body.hover();
    expect(
      await body.evaluate((element) => getComputedStyle(element).opacity),
    ).toBe('0.4');
  });
  it.each(['contain:layout', 'will-change:transform'])(
    'keeps a fixed header in the %s containing block at its captured position',
    async (containingStyle) => {
      const html = `<body style="margin:0"><div style="${containingStyle};height:1000px">
      <header id="header" style="position:fixed;top:12px;width:800px;height:64px;background:#eee">Navigation</header>
    </div><div style="height:1800px"></div></body>`;
      const source = await open(html);
      await source.evaluate(() => scrollTo(0, 400));
      const sourceTop = await source
        .locator('#header')
        .evaluate((element) => element.getBoundingClientRect().top);
      await source.close();
      const { page, imported, ir } = await htmlPreview(html, open);
      const header = imported.nodes.find((node) => node.name === 'header')!;
      expect(header.components.behavior).toBeUndefined();
      expect(ir.warnings).toContainEqual(
        expect.objectContaining({
          nodeId: header.id,
          feature: 'Interaction',
          reason: expect.stringContaining('captured position'),
        }),
      );
      const body = page
        .locator(`[data-crystal-id="${header.id}"] > .crystal-body`)
        .first();
      await page.evaluate(() => scrollTo(0, 400));
      await expect
        .poll(() =>
          body.evaluate((element) => element.getBoundingClientRect().top),
        )
        .toBeCloseTo(sourceTop, 1);
    },
  );
  it('preserves explicit own-layer CSS state cascade and active media/supports conditions', async () => {
    const html = `<style>
      body{margin:0}button{margin:20px;border:0;width:140px;height:60px;background:#f00;opacity:1}
      .card:hover{background:#00f;opacity:.8;transform:translateY(6px)}
      #card:hover{opacity:.65!important}
      .card:hover{opacity:.6}
      @media(min-width:700px){#card:active{opacity:.3!important;translate:4px 0}}
      @media(max-width:300px){.card:hover{opacity:.1}}
      @supports(display:grid){.card:focus-visible{background:#0f0}}
    </style><button id="card" class="card">Card</button>`;
    const page = await open(html);
    await page.locator('#card').hover();
    const original = await page.locator('#card').evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        opacity: style.opacity,
        fill: style.backgroundColor,
        top: element.getBoundingClientRect().top,
      };
    });
    await page.mouse.down();
    const pressed = await page.locator('#card').evaluate((element) => ({
      opacity: getComputedStyle(element).opacity,
      left: element.getBoundingClientRect().left,
      top: element.getBoundingClientRect().top,
    }));
    await page.mouse.up();
    await page.mouse.move(799, 599);
    const captured = await extractPageLayers(playwrightTestHost(page), {
      limits: DEFAULT_CAPTURE_LIMITS,
    });
    expect(await page.locator('#card').getAttribute('style')).toBeFalsy();
    expect(
      await page
        .locator('#card')
        .getAttribute('data-crystal-capture-css-state'),
    ).toBeNull();
    await page.locator('#card').hover();
    expect(
      await page
        .locator('#card')
        .evaluate((element) => getComputedStyle(element).opacity),
    ).toBe(original.opacity);
    const ir = await convertWebLayersToSourceIR(captured.layerTree);
    const imported = ir.pages[0]!;
    const card = imported.nodes.find((node) => node.name === 'card')!;
    expect(
      card.components.behavior?.entries.some(
        (entry) => entry.title === 'Imported CSS states',
      ),
    ).toBe(true);
    const graph = createStandaloneSceneGraph();
    for (const node of imported.nodes) graph.addNode(node, node.parentId);
    const twin = serializeTwin(graph, imported.rootIds[0]!, {
      viewport: { width: 800, height: 600 },
    });
    if (!twin.ok) throw new Error(twin.error.kind);
    await page.setContent(twin.html);
    const body = page
      .locator(`[data-crystal-id="${card.id}"] > .crystal-body`)
      .first();
    await body.hover();
    expect(
      await body.evaluate((element) => getComputedStyle(element).opacity),
    ).toBe(original.opacity);
    expect(
      await body
        .locator(':scope > .crystal-paint')
        .first()
        .evaluate((element) => getComputedStyle(element).backgroundColor),
    ).toBe(original.fill);
    expect(
      await body.evaluate((element) => element.getBoundingClientRect().top),
    ).toBeCloseTo(original.top, 1);
    await page.mouse.down();
    expect(
      await body.evaluate((element) => getComputedStyle(element).opacity),
    ).toBe(pressed.opacity);
    expect(
      await body.evaluate((element) => element.getBoundingClientRect().left),
    ).toBeCloseTo(pressed.left, 1);
    expect(
      await body.evaluate((element) => element.getBoundingClientRect().top),
    ).toBeCloseTo(pressed.top, 1);
    await page.mouse.up();
    await page.mouse.move(799, 599);
    expect(
      await body.evaluate((element) => getComputedStyle(element).opacity),
    ).toBe('1');
    await page.evaluate(() => {
      document.body.tabIndex = -1;
      document.body.focus();
    });
    await page.keyboard.press('Tab');
    expect(
      await body
        .locator(':scope > .crystal-paint')
        .first()
        .evaluate((element) => getComputedStyle(element).backgroundColor),
    ).toBe('rgb(0, 255, 0)');
  });
  it('recognizes stylesheet-authored fixed top anchoring in both capture engines', async () => {
    const { page, imported } = await htmlPreview(
      `<style>header{position:fixed;top:12px;width:100%;height:64px;background:#eee}</style><body style="margin:0">
      <header id="header">Navigation</header><div style="height:1800px"></div>
    </body>`,
      open,
    );
    const header = imported.nodes.find((node) => node.name === 'header')!;
    expect(header.components.behavior?.entries).toHaveLength(1);
    const body = page
      .locator(`[data-crystal-id="${header.id}"] > .crystal-body`)
      .first();
    await page.evaluate(() => scrollTo(0, 400));
    await expect
      .poll(() =>
        body.evaluate((element) => element.getBoundingClientRect().top),
      )
      .toBeCloseTo(12, 1);
  });
  it('keeps a viewport-fixed overlay outside an ordinary clipping ancestor', async () => {
    const { page, imported } = await htmlPreview(
      `<body style="margin:0"><main style="overflow:hidden;height:1800px"><header id="overlay" style="position:fixed;top:12px;width:300px;height:64px;background:red">Navigation</header></main></body>`,
      open,
    );
    const overlay = imported.nodes.find((node) => node.name === 'overlay')!;
    expect(overlay.components.behavior?.entries).toHaveLength(1);
    const body = page
      .locator(`[data-crystal-id="${overlay.id}"] > .crystal-body`)
      .first();
    await page.evaluate(() => scrollTo(0, 400));
    await expect
      .poll(() =>
        body.evaluate((element) => element.getBoundingClientRect().top),
      )
      .toBeCloseTo(12, 1);
    await page.close();
  });

  it('keeps a bottom-fixed narrow overlay visible after scrolling and viewport resize', async () => {
    const { page, imported } = await htmlPreview(
      `<body style="margin:0;height:1800px"><aside id="cookie" style="position:fixed;bottom:24px;left:20px;width:300px;height:100px;background:black;color:white;transform:matrix(1,0,0,1,0,0)">Cookie notice</aside></body>`,
      open,
    );
    const cookie = imported.nodes.find((node) => node.name === 'cookie')!;
    expect(cookie.components.behavior?.entries).toHaveLength(1);
    const body = page
      .locator(`[data-crystal-id="${cookie.id}"] > .crystal-body`)
      .first();
    await page.evaluate(() => scrollTo(0, 400));
    await expect
      .poll(() =>
        body.evaluate(
          (element) => innerHeight - element.getBoundingClientRect().bottom,
        ),
      )
      .toBeCloseTo(24, 1);
    await page.setViewportSize({ width: 800, height: 700 });
    await expect
      .poll(() =>
        body.evaluate(
          (element) => innerHeight - element.getBoundingClientRect().bottom,
        ),
      )
      .toBeCloseTo(24, 1);
    await page.close();
  });
  it('keeps a document sticky header when the root clips horizontal overflow', async () => {
    const { page, imported } = await htmlPreview(
      `<style>html{overflow-x:clip}body{margin:0}main{height:1800px}header{position:sticky;top:0;width:800px;height:64px;background:black;color:white}</style><main><header id="sticky">Navigation</header></main>`,
      open,
    );
    const header = imported.nodes.find((node) => node.name === 'sticky')!;
    expect(header.components.behavior?.entries).toHaveLength(1);
    const body = page
      .locator(`[data-crystal-id="${header.id}"] > .crystal-body`)
      .first();
    await page.evaluate(() => scrollTo(0, 400));
    await expect
      .poll(() =>
        body.evaluate((element) => element.getBoundingClientRect().top),
      )
      .toBeCloseTo(0, 1);
    await page.close();
  });
  it('imports a same-document inline anchor that scrolls in the HTML preview and releases its listeners', async () => {
    const html = await readFile(
      new URL('./fixtures/pages/imported-behaviors.html', import.meta.url),
      'utf8',
    );
    const { page, imported } = await htmlPreview(html, open);
    const link = imported.nodes.find((node) => node.name === 'pricing-link');
    const target = imported.nodes.find((node) => node.name === 'pricing');
    expect(link?.components.behavior?.entries).toHaveLength(1);
    expect(target).toBeDefined();
    const linkBody = page
      .locator(`[data-crystal-id="${link!.id}"] > .crystal-body`)
      .first();
    await expect.poll(() => linkBody.getAttribute('role')).toBe('link');
    const label = linkBody.locator('.crystal-text').first();
    await label.evaluate((element) =>
      element.addEventListener('click', (event) => event.preventDefault(), {
        once: true,
      }),
    );
    await label.click();
    expect(await page.evaluate(() => scrollY)).toBe(0);
    await linkBody.click();
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(800);
    await page.evaluate(() => scrollTo(0, 0));
    await linkBody.focus();
    await page.keyboard.press('Enter');
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(800);
    await page.evaluate(() => {
      const slot = window as unknown as {
        [key: symbol]: { runtime: { dispose(): void } };
      };
      slot[Symbol.for('crystal.document-runtime')]!.runtime.dispose();
      scrollTo(0, 0);
    });
    await linkBody.dispatchEvent('click');
    expect(await page.evaluate(() => scrollY)).toBe(0);
    expect(await linkBody.getAttribute('role')).toBeNull();
  });

  it('scrolls document anchors without scrolling nested clipped scene contents', async () => {
    const ir = await convertWebLayersToSourceIR(
      WebImportLayerTreeSchema.parse({
        root: {
          kind: 'frame',
          name: 'unfolded page',
          rect: { x: 0, y: 0, width: 800, height: 2600 },
          children: [
            {
              kind: 'rect',
              name: 'demo link',
              rect: { x: 20, y: 20, width: 120, height: 40 },
              interaction: {
                sourceKey: 1,
                href: 'https://example.test/#demo',
                documentUrl: 'https://example.test/',
              },
            },
            {
              kind: 'frame',
              name: 'outer scene',
              rect: { x: 0, y: 600, width: 800, height: 800 },
              clipsContent: true,
              children: [
                {
                  kind: 'frame',
                  name: 'inner scene',
                  rect: { x: 0, y: 100, width: 800, height: 500 },
                  clipsContent: true,
                  children: [
                    {
                      kind: 'rect',
                      name: 'demo target',
                      rect: { x: 0, y: 150, width: 120, height: 40 },
                      interaction: { sourceKey: 2, domId: 'demo' },
                    },
                    {
                      kind: 'rect',
                      name: 'inner clipped overflow',
                      rect: { x: 0, y: 1200, width: 20, height: 20 },
                    },
                  ],
                },
                {
                  kind: 'rect',
                  name: 'outer clipped overflow',
                  rect: { x: 0, y: 1600, width: 20, height: 20 },
                },
              ],
            },
          ],
        },
      }),
    );
    const imported = ir.pages[0]!;
    const graph = createStandaloneSceneGraph();
    for (const node of imported.nodes) graph.addNode(node, node.parentId);
    const twin = serializeTwin(graph, imported.rootIds[0]!, {
      viewport: { width: 800, height: 600 },
    });
    if (!twin.ok) throw new Error(twin.error.kind);
    const page = await open(twin.html);
    const link = imported.nodes.find((node) => node.name === 'demo link')!;
    const target = imported.nodes.find((node) => node.name === 'demo target')!;
    const linkBody = page.locator(
      `[data-crystal-id="${link.id}"] > .crystal-body`,
    );
    const targetBody = page.locator(
      `[data-crystal-id="${target.id}"] > .crystal-body`,
    );
    const geometry = async () => ({
      documentTop: await targetBody.evaluate(
        (element) => element.getBoundingClientRect().top + scrollY,
      ),
      clipOffsets: await page
        .locator('.crystal-children')
        .evaluateAll((elements) =>
          elements.map((element) => element.scrollTop),
        ),
    });
    await expect.poll(() => linkBody.getAttribute('role')).toBe('link');
    const before = await geometry();
    expect(before.documentTop).toBe(850);
    expect(before.clipOffsets.every((offset) => offset === 0)).toBe(true);

    await linkBody.click();
    expect(await page.evaluate(() => scrollY)).toBe(850);
    expect(await geometry()).toEqual(before);
    await page.evaluate(() => scrollTo(0, 0));
    await linkBody.focus();
    await page.keyboard.press('Enter');
    expect(await page.evaluate(() => scrollY)).toBe(850);
    expect(await geometry()).toEqual(before);

    await page.evaluate(() => {
      const slot = window as unknown as {
        [key: symbol]: { runtime: { dispose(): void } };
      };
      slot[Symbol.for('crystal.document-runtime')]!.runtime.dispose();
      scrollTo(0, 0);
    });
    await linkBody.dispatchEvent('click');
    expect(await page.evaluate(() => scrollY)).toBe(0);
    expect(await geometry()).toEqual(before);
    expect(await linkBody.getAttribute('role')).toBeNull();
    await page.close();
  });

  it('cleans up anchor focus attributes when the same node also owns CSS states', async () => {
    const { page, imported } = await htmlPreview(
      `<style>#link:hover{opacity:.7}</style><body style="margin:0">
      <a id="link" href="#target" style="display:block;margin:20px;width:140px;height:50px">Jump</a>
      <div style="height:1000px"></div><div id="target" style="height:600px">Target</div>
    </body>`,
      open,
    );
    const link = imported.nodes.find((node) => node.name === 'link')!;
    expect(link.components.behavior?.entries).toHaveLength(2);
    const body = page
      .locator(`[data-crystal-id="${link.id}"] > .crystal-body`)
      .first();
    await expect.poll(() => body.getAttribute('tabindex')).toBe('0');
    await page.evaluate(() => {
      const slot = window as unknown as {
        [key: symbol]: { runtime: { dispose(): void } };
      };
      slot[Symbol.for('crystal.document-runtime')]!.runtime.dispose();
    });
    expect(await body.getAttribute('tabindex')).toBeNull();
    expect(await body.getAttribute('role')).toBeNull();
  });

  it.each(['fixed', 'sticky'])(
    'keeps a simple %s top header visible without changing solver geometry and restores it on disposal',
    async (position) => {
      const { page, imported } = await htmlPreview(
        `<body style="margin:0">
      <header id="header" style="position:${position};top:12px;width:100%;height:64px;background:#eee;z-index:10;contain:layout;will-change:transform"><span id="header-label" style="display:block;line-height:64px">Navigation</span></header>
    <div style="height:1800px;background:#cdf"></div>
  </body>`,
        open,
      );
      const header = imported.nodes.find((node) => node.name === 'header')!;
      expect(header.components.behavior?.entries).toHaveLength(1);
      const body = page
        .locator(`[data-crystal-id="${header.id}"] > .crystal-body`)
        .first();
      const label = imported.nodes.find(
        (node) => node.name === 'header-label',
      )!;
      const labelBody = page
        .locator(`[data-crystal-id="${label.id}"] > .crystal-body`)
        .first();
      const wrapperTransform = await body.evaluate(
        (element) => element.parentElement!.style.transform,
      );
      await page.evaluate(() => scrollTo(0, 400));
      await expect
        .poll(() =>
          body.evaluate((element) => element.getBoundingClientRect().top),
        )
        .toBeCloseTo(12, 1);
      await expect
        .poll(() =>
          labelBody.evaluate((element) => element.getBoundingClientRect().top),
        )
        .toBeCloseTo(12, 1);
      expect(
        await body.evaluate(
          (element) => element.parentElement!.style.transform,
        ),
      ).toBe(wrapperTransform);
      await page.evaluate(() => {
        const slot = window as unknown as {
          [key: symbol]: { runtime: { dispose(): void } };
        };
        slot[Symbol.for('crystal.document-runtime')]!.runtime.dispose();
      });
      expect(
        await body.evaluate(
          (element) => (element as HTMLElement).style.translate,
        ),
      ).toBe('');
      await page.evaluate(() => scrollTo(0, 600));
      await page.waitForTimeout(30);
      expect(
        await body.evaluate(
          (element) => (element as HTMLElement).style.translate,
        ),
      ).toBe('');
    },
  );

  it('releases a sticky header at its captured containing block boundary', async () => {
    const { page, imported } = await htmlPreview(
      `<body style="margin:0">
    <section id="header-container" style="height:420px">
      <header id="header" style="position:sticky;top:12px;width:100%;height:64px;background:#eee">Navigation</header>
    </section>
    <div style="height:1800px"></div>
  </body>`,
      open,
    );
    const header = imported.nodes.find((node) => node.name === 'header')!;
    const body = page
      .locator(`[data-crystal-id="${header.id}"] > .crystal-body`)
      .first();
    await page.evaluate(() => scrollTo(0, 480));
    await expect
      .poll(() =>
        body.evaluate((element) => element.getBoundingClientRect().bottom),
      )
      .toBeCloseTo(-60, 1);
  });

  it('retains resolved base URLs and reports unsupported controls without importing their handlers', async () => {
    const { imported, ir } = await htmlPreview(
      `<head><base href="https://other.test/page"></head><body>
    <a id="external" href="#target">Other page</a>
    <a id="unsafe" href="javascript:alert('not imported')">Script</a>
    <button id="menu" aria-expanded="false">Menu</button>
    <details id="disclosure"><summary>Details</summary><div hidden>Hidden panel</div></details>
    <form id="form"><input id="input"></form>
    <canvas id="webgl" width="40" height="40"></canvas>
  </body>`,
      open,
    );
    for (const name of [
      'external',
      'unsafe',
      'menu',
      'disclosure',
      'form',
      'input',
      'webgl',
    ]) {
      const node = imported.nodes.find((candidate) => candidate.name === name)!;
      expect(node.components.behavior).toBeUndefined();
      expect(ir.warnings).toContainEqual(
        expect.objectContaining({ nodeId: node.id, feature: 'Interaction' }),
      );
    }
    expect(ir.warnings).toContainEqual(
      expect.objectContaining({
        reason: expect.stringContaining('External or cross-page'),
      }),
    );
    expect(ir.warnings).toContainEqual(
      expect.objectContaining({
        reason: expect.stringContaining('Unsafe or unsupported'),
      }),
    );
  });
});
