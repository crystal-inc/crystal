import { afterAll, describe, expect, it } from 'vitest';
import type { Page } from 'playwright';
import { serializeNodesToHtml, serializeTwin } from '@repo/engine/html-export';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { convertWebLayersToSourceIR } from '../../workspace/src/web-import/convertToSourceIR';
import { DEFAULT_CAPTURE_LIMITS, extractPageLayers } from '../src';
import { closeBrowser, openPage } from './_chromium';
import { playwrightTestHost } from './_playwrightHost';
import { closeWebKit, openWebKitPage } from './_webkit';

afterAll(async () => {
  await closeBrowser();
  await closeWebKit();
});

const engines: [string, (html: string) => Promise<Page>][] = [
  ['Chromium', openPage],
  ['WebKit', openWebKitPage],
];
const widths = [1440, 800, 393, 1440];
async function settle(page: Page) {
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
}

describe.each(engines)('imported responsive flow (%s)', (_engine, open) => {
  it.each(['focus', 'standalone'] as const)(
    'keeps centered, bounded siblings with unequal margins in normal flow in %s',
    async (mode) => {
      const page = await open(`<style>
        *{box-sizing:border-box}body{margin:0;font-family:Arial}
        main{display:flex;flex-direction:column;align-items:center;width:100%;padding:32px}
        section{width:100%;max-width:1000px}
        h1,p{margin:0;width:100%;text-align:center}h1{font-size:64px;line-height:1.125}
        p{font-size:24px;line-height:1.5;max-width:600px;margin:24px auto 0}
        nav{width:100%;margin-top:80px;height:48px;background:#ddd}
      </style><main><section><h1>Less repetition. More imagination.</h1><p>Bring your team onto the same canvas so you can explore, create, and build together.</p><nav></nav></section></main>`);
      const sourceBoxes = new Map<
        number,
        { x: number; y: number; width: number; height: number }[]
      >();
      for (const width of widths) {
        await page.setViewportSize({ width, height: 900 });
        sourceBoxes.set(
          width,
          await page.locator('h1,p,nav').evaluateAll((elements) =>
            elements.map((el) => {
              const { x, y, width, height } = el.getBoundingClientRect();
              return { x, y, width, height };
            }),
          ),
        );
      }
      const captured = await extractPageLayers(playwrightTestHost(page), {
        limits: DEFAULT_CAPTURE_LIMITS,
      });
      const ir = await convertWebLayersToSourceIR(captured.layerTree);
      const imported = ir.pages[0]!;
      const graph = createStandaloneSceneGraph();
      for (const node of imported.nodes) graph.addNode(node, node.parentId);
      const result =
        mode === 'focus'
          ? serializeTwin(graph, imported.rootIds[0]!, {
              viewport: { width: 1440, height: 900 },
            })
          : serializeNodesToHtml(graph, imported.rootIds, {
              layout: 'responsive',
            });
      if (!result.ok) throw new Error(result.error.kind);
      const nodes = ['h1 text', 'p text', 'nav'].map(
        (name) => imported.nodes.find((node) => node.name === name)!,
      );
      await page.goto('about:blank');
      await page.setContent(result.html);
      await page.evaluate(() => document.fonts.ready);
      for (const width of widths) {
        await page.setViewportSize({ width, height: 900 });
        await settle(page);
        for (const [index, node] of nodes.entries()) {
          const actual = (await page
            .locator(`[data-crystal-id="${node.id}"]`)
            .first()
            .boundingBox())!;
          const expected = sourceBoxes.get(width)![index]!;
          for (const key of ['x', 'y', 'width', 'height'] as const)
            expect(
              Math.abs(actual[key] - expected[key]),
              `${node.name}.${key} at ${width}`,
            ).toBeLessThan(0.05);
        }
      }
      await page.close();
    },
  );

  it('keeps vertical centering as text grows without freezing min-height free space into padding', async () => {
    const page = await open(`<style>
      body{margin:0;font:24px/36px Arial}main{display:flex;flex-direction:column;justify-content:center;height:600px}
      p{margin:0;width:100%;text-align:center}footer{min-height:400px}footer p{max-width:840px;margin:auto}
    </style><main><p>A centered column follows the growing text, while the surrounding frame keeps its height and alignment.</p></main><footer><p>A minimum height reserves space, but does not add permanent bottom padding when the text grows.</p></footer>`);
    const expected = new Map<number, { y: number; height: number }[]>();
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      expected.set(
        width,
        await page.locator('main p,footer').evaluateAll((elements) =>
          elements.map((element) => {
            const { y, height } = element.getBoundingClientRect();
            return { y, height };
          }),
        ),
      );
    }
    const captured = await extractPageLayers(playwrightTestHost(page), {
      limits: DEFAULT_CAPTURE_LIMITS,
    });
    const imported = (await convertWebLayersToSourceIR(captured.layerTree))
      .pages[0]!;
    const graph = createStandaloneSceneGraph();
    for (const node of imported.nodes) graph.addNode(node, node.parentId);
    const result = serializeTwin(graph, imported.rootIds[0]!, {});
    if (!result.ok) throw new Error(result.error.kind);
    const nodes = [
      imported.nodes.find((node) => node.name === 'p text')!,
      imported.nodes.find((node) => node.name === 'footer')!,
    ];
    await page.goto('about:blank');
    await page.setContent(result.html);
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      await settle(page);
      for (const [index, node] of nodes.entries()) {
        const actual = (await page
          .locator(`[data-crystal-id="${node.id}"]`)
          .first()
          .boundingBox())!;
        for (const key of ['y', 'height'] as const)
          expect(
            Math.abs(actual[key] - expected.get(width)![index]![key]),
            `${node.name}.${key} at ${width}`,
          ).toBeLessThan(0.05);
      }
    }
    await page.close();
  });

  it('shrinks a bounded intrinsic content column while retaining an explicit fixed-width sibling', async () => {
    const page = await open(`<style>
      body{margin:0}main{display:flex;align-items:center;justify-content:center;min-height:900px;padding:0 28px}
      section{max-width:840px}h2,p{margin:0}h2{font:64px/1.125 Arial}p{font:24px/1.5 Arial;margin-top:24px}
      footer{display:flex;flex-direction:column;align-items:center}aside{width:640px;height:40px}
    </style><main><section><h2>Great ideas happen together.</h2><p>Bring your team onto the same canvas, with room to explore and create together.</p></section></main><footer><aside></aside></footer>`);
    await page.setViewportSize({ width: 1440, height: 900 });
    const captured = await extractPageLayers(playwrightTestHost(page), {
      limits: DEFAULT_CAPTURE_LIMITS,
    });
    const ir = await convertWebLayersToSourceIR(captured.layerTree);
    const imported = ir.pages[0]!;
    const graph = createStandaloneSceneGraph();
    for (const node of imported.nodes) graph.addNode(node, node.parentId);
    const result = serializeTwin(graph, imported.rootIds[0]!, {});
    if (!result.ok) throw new Error(result.error.kind);
    const column = imported.nodes.find((node) => node.name === 'section')!;
    const fixed = imported.nodes.find((node) => node.name === 'aside')!;
    await page.goto('about:blank');
    await page.setContent(result.html);
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      await settle(page);
      const columnBox = (await page
        .locator(`[data-crystal-id="${column.id}"]`)
        .first()
        .boundingBox())!;
      expect(columnBox.width).toBeCloseTo(Math.min(840, width - 56), 2);
      expect(columnBox.x).toBeCloseTo((width - columnBox.width) / 2, 2);
      expect(
        (await page
          .locator(`[data-crystal-id="${fixed.id}"]`)
          .first()
          .boundingBox())!.width,
      ).toBe(640);
    }
    await page.close();
  });
});
