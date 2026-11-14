import { afterAll, expect, it } from 'vitest';
import { WebImportLayerTreeSchema } from '@repo/api-contracts';
import { serializeNodesToHtml } from '@repo/engine/html-export';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
} from '@repo/engine/testing';
import { insertNodeForest } from '../../workspace/src/operations/insertNodeForest';
import { convertWebLayersToSourceIR } from '../../workspace/src/web-import/convertToSourceIR';
import { capturePage } from '../src';
import { closeBrowser, openPage } from './_chromium';
import { closeWebKit, openWebKitPage } from './_webkit';
import { playwrightTestHost } from './_playwrightHost';
import { settleCaptureViewport } from '../src/pipeline/settle-viewport';

afterAll(async () => {
  await closeBrowser();
  await closeWebKit();
});
it.each([
  ['Chromium', openPage],
  ['WebKit', openWebKitPage],
] as const)(
  'keeps negative sticky inset and release geometry in HTML preview (%s)',
  async (_engine, open) => {
    const page = await open(
      '<style>body{margin:0}h1{margin:0}.story{height:1800px}.stage{position:sticky;top:-10px;height:600px;width:800px}footer{height:600px}</style><main class="story"><div class="stage"><h1>Initial view</h1></div></main><footer>Normal continuation</footer><script>const label=document.querySelector("h1");addEventListener("scroll",()=>label.textContent=scrollY===0?"Initial view":"Scene "+Math.floor(scrollY/600));</script>',
    );
    try {
      const host = playwrightTestHost(page);
      const capture = await capturePage(host, {
        viewport: { width: 800, height: 600, pixelRatio: 1, fullHeight: true },
      });
      const ir = await convertWebLayersToSourceIR(
        WebImportLayerTreeSchema.parse(capture.layerTree),
      );
      const imported = ir.pages[0]!;
      const owner = imported.nodes.find(
        (node) => node.components.instance?.interactiveVariants,
      )!;
      const expected = [];
      for (const y of [0, 10, 600, 1400, 1800, 0]) {
        await settleCaptureViewport(host, { left: 0, top: y });
        expected.push(
          await page
            .locator('.stage')
            .evaluate((el) => el.getBoundingClientRect().top),
        );
      }
      const graph = createStandaloneSceneGraph();
      insertNodeForest(graph, imported.nodes);
      const exported = serializeNodesToHtml(graph, imported.rootIds, {
        layout: 'responsive',
        scene: { pageId: 'page', components: createTestComponentIndex(graph) },
        behavior: { host: 'standalone' },
      });
      if (!exported.ok) throw new Error(exported.error.kind);
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.setContent(exported.html);
      for (const [index, y] of [0, 10, 600, 1400, 1800, 0].entries()) {
        await settleCaptureViewport(host, { left: 0, top: y });
        expect(
          await page
            .locator(`[data-crystal-id="${owner.id}"] > .crystal-body`)
            .evaluate((el) => el.getBoundingClientRect().top),
        ).toBeCloseTo(expected[index]!, 1);
      }
      expect(
        await page.evaluate(() => document.documentElement.scrollHeight),
      ).toBe(2400);
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  },
);
