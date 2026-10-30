import { afterAll, expect, it } from 'vitest';
import type { Page } from 'playwright';
import { serializeNodesToHtml } from '@repo/engine/html-export';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { convertWebLayersToSourceIR } from '../../workspace/src/web-import/convertToSourceIR';
import { DEFAULT_CAPTURE_LIMITS, extractPageLayers } from '../src';
import { closeBrowser, newPage } from './_chromium';
import { closeWebKit, newWebKitPage } from './_webkit';
import { playwrightTestHost } from './_playwrightHost';

afterAll(async () => {
  await Promise.all([closeBrowser(), closeWebKit()]);
});

async function samples(page: Page, width: number) {
  const png = await page.screenshot();
  return page.evaluate(
    async ({ base64, width }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${base64}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      return [0.1, 0.45, 0.55, 0.9].map((x) =>
        Array.from(context.getImageData(Math.floor(width * x), 50, 1, 1).data),
      );
    },
    { base64: png.toString('base64'), width },
  );
}

it.each(['raster', 'SVG', 'SVG meet'])(
  'preserves captured painted %s images and reports responsive aspect-fit limits',
  async (kind) => {
    const source = await newPage({ width: 300, height: 200 });
    const targets: Page[] = [];
    try {
      const dataUrl =
        kind !== 'raster'
          ? `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100" viewBox="0 0 300 100" ${kind === 'SVG' ? 'preserveAspectRatio="none"' : ''}><g><rect width="150" height="100" fill="red"/><rect x="150" width="150" height="100" fill="blue"/></g></svg>`)}`
          : await source.evaluate(() => {
              const canvas = document.createElement('canvas');
              canvas.width = 300;
              canvas.height = 100;
              const context = canvas.getContext('2d')!;
              context.fillStyle = 'red';
              context.fillRect(0, 0, 150, 100);
              context.fillStyle = 'blue';
              context.fillRect(150, 0, 150, 100);
              return canvas.toDataURL();
            });
      await source.setContent(
        `<style>body{margin:0;height:200px}img{display:block;width:100%;height:100px;object-fit:fill;background:white}</style><img id="fluid-image" src="${dataUrl}">`,
      );
      await source
        .locator('img')
        .evaluate((image: HTMLImageElement) => image.decode());
      const capture = await extractPageLayers(playwrightTestHost(source), {
        limits: DEFAULT_CAPTURE_LIMITS,
      });
      const ir = await convertWebLayersToSourceIR(capture.layerTree);
      const imported = ir.pages[0]!;
      const owner = imported.nodes.find((node) => node.name === 'fluid-image')!;
      const pixels = imported.nodes.find((node) => node.parentId === owner.id)!;
      expect(owner.type).toBe('frame');
      expect(
        ir.warnings.some(
          (warning) =>
            warning.nodeId === owner.id &&
            warning.feature === 'Web import' &&
            warning.reason.includes('SVG image aspect-fit when resized'),
        ),
      ).toBe(kind !== 'raster');
      const graph = createStandaloneSceneGraph();
      for (const node of imported.nodes) graph.addNode(node, node.parentId);
      const exported = serializeNodesToHtml(graph, imported.rootIds, {
        layout: 'responsive',
      });
      if (!exported.ok) throw new Error(exported.error.kind);
      for (const open of [newPage, newWebKitPage]) {
        const target = await open({ width: 300, height: 200 });
        targets.push(target);
        await target.setContent(exported.html);
        for (const width of [300, 600]) {
          await source.setViewportSize({ width, height: 200 });
          await target.setViewportSize({ width, height: 200 });
          await target.evaluate(
            () =>
              new Promise<void>((resolve) => {
                requestAnimationFrame(() =>
                  requestAnimationFrame(() => resolve()),
                );
              }),
          );
          for (const node of [owner, pixels])
            expect(
              await target
                .locator(`[data-crystal-id="${node.id}"]`)
                .evaluate((element) => element.getBoundingClientRect().width),
              `${kind} ${node.name} at ${width}px`,
            ).toBe(width);
          // A default SVG meet/slice fit couples the axes. Native constraints
          // retain the captured view and diagnose that resize limitation.
          if (kind !== 'SVG meet' || width === 300)
            expect(await samples(target, width)).toEqual(
              await samples(source, width),
            );
        }
      }
    } finally {
      await Promise.all([
        source.close(),
        ...targets.map((page) => page.close()),
      ]);
    }
  },
);
