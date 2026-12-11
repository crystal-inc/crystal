import { afterAll, expect, it } from 'vitest';
import { convertWebLayersToSourceIR } from '../../workspace/src/web-import/convertToSourceIR';
import { DEFAULT_CAPTURE_LIMITS, extractPageLayers } from '../src';
import { closeBrowser, newPage } from './_chromium';
import { playwrightTestHost } from './_playwrightHost';

afterAll(async () => {
  await closeBrowser();
});

it.each(['raster', 'SVG', 'SVG meet'])(
  'captures painted %s images and reports responsive aspect-fit limits',
  async (kind) => {
    const source = await newPage({ width: 300, height: 200 });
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
      expect(owner.type).toBe('frame');
      expect(imported.nodes.some((node) => node.parentId === owner.id)).toBe(
        true,
      );
      expect(
        ir.warnings.some(
          (warning) =>
            warning.nodeId === owner.id &&
            warning.feature === 'Web import' &&
            warning.reason.includes('SVG image aspect-fit when resized'),
        ),
      ).toBe(kind !== 'raster');
    } finally {
      await source.close();
    }
  },
);
