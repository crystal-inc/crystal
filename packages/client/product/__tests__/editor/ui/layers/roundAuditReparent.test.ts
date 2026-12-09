import { it, expect } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { parseSvg, attachTransientChildren } from '@repo/engine/svg-import';
import { fromWorkspace, collectAssets } from '@repo/crystal-format';
import { collectAssets as baselineCollect } from './roundAuditBaselineAssets';
it.each(['https://example.org/logo.png', '../media/logo.png'])(
  'preserves linked image %s',
  async (src) => {
    const doc = await WorkspaceTesting.open({
      workspaceId: crypto.randomUUID(),
    });
    try {
      const graph = doc.getPages()[0]!.sceneGraph;
      const { tree } = await parseSvg(
        '<svg width="100" height="100"><image width="100" height="100" href="' +
          src +
          '"/></svg>',
      );
      graph.addNode(tree);
      attachTransientChildren(graph, tree, tree.id);
      expect(
        [...graph.getAllNodes().values()].some(
          (n) => n.components.image?.src === src,
        ),
      ).toBe(true);
      expect(await doc.loadImage(src)).toEqual(null);
      expect((await baselineCollect(doc, fromWorkspace(doc))).images.size).toBe(
        0,
      );
      const results = await Promise.allSettled([
        collectAssets(doc, fromWorkspace(doc)),
        doc.captureRecoverySnapshot(),
      ]);
      console.log(
        results.map((x) =>
          x.status === 'fulfilled' ? 'ok' : x.reason.message,
        ),
      );
      expect(results.map((x) => x.status)).toEqual(['fulfilled', 'fulfilled']);
    } finally {
      await doc.destroy();
    }
  },
);
