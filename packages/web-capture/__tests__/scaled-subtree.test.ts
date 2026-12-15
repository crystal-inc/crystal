import { afterAll, describe, expect, it } from 'vitest';
import type {
  WebImportLayerNode,
  WebImportLayerTree,
} from '@repo/api-contracts';
import type { BaseNode } from '@repo/engine/nodes';
import { parseSvg } from '@repo/engine/svg-import';
import { capturePage } from '../src';
import { closeBrowser, newPage } from './_chromium';
import { playwrightTestHost } from './_playwrightHost';
import { closeWebKit, newWebKitPage } from './_webkit';

/**
 * An editor mock (the landing's hero editor scene): a clipped stage holding a world that
 * is translated and scaled down (`translate(40px, 30px) scale(0.25)`, origin 0 0). The
 * world itself is a 0×0 box that paints nothing; its content sits at world coordinates
 * far outside the viewport, yet after the scale everything is painted inside the
 * 1440×900 screen. The inline SVG declares no viewBox, so its path is drawn in CSS
 * pixels and only the ancestor scale makes it smaller.
 */
const SCALED_WORLD_PAGE = `<!doctype html><html><head><style>
  html, body { margin: 0; height: 100%; overflow: hidden; font: 40px/48px sans-serif; }
  #stage { position: absolute; inset: 0; overflow: hidden; background: #eee; }
  #world { position: absolute; left: 0; top: 0; transform-origin: 0 0;
    transform: translate(40px, 30px) scale(0.25); }
  .frame { position: absolute; background: #fff; overflow: hidden; }
  .frame p { position: absolute; margin: 0; left: 40px; }
  #icon { position: absolute; left: 40px; top: 300px; }
</style></head><body>
  <div id="stage"><div id="world">
    <div class="frame" style="left:0;top:0;width:1440px;height:3000px">
      <p id="top" style="top:100px">Top copy</p>
      <svg id="icon" width="200" height="100"><path d="M0 0H200V100H0Z" fill="#3578ed"/></svg>
      <p id="deep" style="top:2600px">Deep copy</p>
    </div>
    <div class="frame" style="left:2070px;top:3200px;width:1440px;height:400px">
      <p id="far" style="top:100px">Far frame</p>
    </div>
  </div></div>
</body></html>`;

const VIEWPORT = { width: 1440, height: 900, pixelRatio: 1, fullHeight: true };

afterAll(async () => {
  await closeBrowser();
  await closeWebKit();
});

type Placed = { node: WebImportLayerNode; x: number; y: number };

/** The first node `match` accepts, with its position in the root's space. */
function findPlaced(
  tree: WebImportLayerTree,
  match: (node: WebImportLayerNode) => boolean,
): Placed | undefined {
  const visit = (
    node: WebImportLayerNode,
    x: number,
    y: number,
  ): Placed | undefined => {
    const at = { x: x + node.rect.x, y: y + node.rect.y };
    if (match(node)) return { node, ...at };
    if (node.kind === 'frame')
      for (const child of node.children) {
        const found = visit(child, at.x, at.y);
        if (found) return found;
      }
    return undefined;
  };
  return visit(tree.root, 0, 0);
}

const hasText = (characters: string) => (node: WebImportLayerNode) =>
  (node.kind === 'text' && node.text.characters.includes(characters)) ||
  (node.kind === 'frame' && !!node.textFlow?.characters.includes(characters));

describe.each([
  ['chromium', newPage],
  ['webkit', newWebKitPage],
] as const)('a translated and scaled subtree (%s)', (_engine, openPage) => {
  it('lands where the page paints it, at the painted size, none culled', async () => {
    const page = await openPage({
      width: VIEWPORT.width,
      height: VIEWPORT.height,
    });
    try {
      await page.setContent(SCALED_WORLD_PAGE);
      const painted = await page.evaluate(() =>
        Object.fromEntries(
          ['top', 'deep', 'far', 'icon'].map((id) => {
            const r = document.getElementById(id)!.getBoundingClientRect();
            return [id, { x: r.x, y: r.y, width: r.width, height: r.height }];
          }),
        ),
      );
      const { layerTree } = await capturePage(playwrightTestHost(page), {
        viewport: VIEWPORT,
      });
      const near = (actual: number, expected: number, label: string) =>
        expect(Math.abs(actual - expected), label).toBeLessThanOrEqual(2);
      for (const [id, chars] of [
        ['top', 'Top copy'],
        ['deep', 'Deep copy'],
        ['far', 'Far frame'],
      ] as const) {
        const found = findPlaced(layerTree, hasText(chars));
        expect(found, `${chars} is captured`).toBeDefined();
        near(found!.x, painted[id]!.x, `${chars} x`);
        near(found!.y, painted[id]!.y, `${chars} y`);
        near(found!.node.rect.height, painted[id]!.height, `${chars} height`);
      }

      const icon = findPlaced(layerTree, (node) => node.kind === 'svg');
      expect(icon, 'the SVG is captured').toBeDefined();
      near(icon!.x, painted.icon!.x, 'SVG x');
      near(icon!.y, painted.icon!.y, 'SVG y');
      near(icon!.node.rect.width, painted.icon!.width, 'SVG width');
      near(icon!.node.rect.height, painted.icon!.height, 'SVG height');
      // The import decodes the markup into the captured box: the path's vertices end up
      // scaled with it, not drawn at their CSS-pixel coordinates.
      const { tree } = await parseSvg(
        (icon!.node as Extract<WebImportLayerNode, { kind: 'svg' }>).svg,
        { size: icon!.node.rect },
      );
      const path = (tree as BaseNode & { _children?: BaseNode[] })
        ._children?.[0]?.components.transform;
      expect(path, 'the SVG path is decoded').toBeDefined();
      near(path!.width, painted.icon!.width, 'SVG path width');
      near(path!.height, painted.icon!.height, 'SVG path height');
    } finally {
      await page.close();
    }
  });
});
