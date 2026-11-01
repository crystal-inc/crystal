import { afterAll, expect, it, vi } from 'vitest';
import type { WebImportLayerNode } from '@repo/api-contracts';
import { DEFAULT_CAPTURE_LIMITS, extractPageLayers } from '../src';
import { closeBrowser, openPage } from './_chromium';
import { playwrightTestHost } from './_playwrightHost';
import { discoverCaptureScrollRegions } from '../src/pipeline/scroll-regions';
import { observeLocalScrollComponents } from '../src/pipeline/local-scroll-components';
import { restoreCaptureScrollState } from '../src/pipeline/restore-scroll-state';

const pixels =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="red"/></svg>',
  );
const nodes = (root: WebImportLayerNode): WebImportLayerNode[] => [
  root,
  ...(root.kind === 'frame' ? root.children.flatMap(nodes) : []),
];
afterAll(closeBrowser);
it('retains offscreen image reads inside an observed native scroll subtree of a local extraction', async () => {
  const page = await openPage('');
  await page.route('https://example.test/card.svg', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: decodeURIComponent(pixels.split(',')[1]!),
    }),
  );
  await page.setContent(
    `<style>body{margin:0}#stage{width:200px;height:100px}.port{display:flex;width:200px;height:100px;overflow:auto}.port>*{flex:none;width:200px;height:100px}</style><section id="stage"><div class="port"><img src="https://example.test/card.svg"><article>Second card</article></div></section><script>document.querySelector('.port').scrollLeft=200;window.__stage=document.querySelector('#stage');</script>`,
  );
  const read = vi.fn(async () => pixels);
  const host = playwrightTestHost(page, undefined, { readLoadedAsset: read });
  try {
    await discoverCaptureScrollRegions(
      host,
      '__localAssets',
      DEFAULT_CAPTURE_LIMITS.maxLayerNodes,
    );
    const components = await observeLocalScrollComponents(
      host,
      '__localAssets',
    );
    expect(components).toHaveLength(1);
    const capture = await extractPageLayers(host, {
      limits: DEFAULT_CAPTURE_LIMITS,
      rootKey: '__stage',
      identityKey: '__localAssets_identity',
      viewport: { x: 0, y: 0, width: 200, height: 100 },
      retainSourceSubtrees: components.map((component) => component.sourceKey),
    });
    const image = nodes(capture.layerTree.root).find(
      (node) => node.kind === 'image',
    );
    expect(image?.kind).toBe('image');
    expect(capture.layerTree.assets).toHaveLength(1);
    expect(read).toHaveBeenCalledTimes(1);
    expect(capture.missingImages).toBe(0);
  } finally {
    await host.evaluate(restoreCaptureScrollState, {
      stateKey: '__localAssets',
      initial: { x: 0, y: 0 },
    });
    await page.close();
  }
});
