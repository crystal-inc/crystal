import { fc, it } from '@fast-check/vitest';
import { expect, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { unmovedIds } from '../../../src/diff/reorder';
import { childrenOf, withNode } from '../../../src/model/document';
import type { CrystalDocument } from '../../../src/model/types';
import { diff } from '../../../src/diff/diff';
import { applyPatch } from '../../../src/scene/applyPatch';
import { fromWorkspace } from '../../../src/scene/fromWorkspace';

let counter = 0;

const permutationArb = fc.integer({ min: 0, max: 9 }).chain((n) =>
  fc.shuffledSubarray(
    Array.from({ length: n }, (_, i) => i),
    { minLength: n, maxLength: n },
  ),
);

it.prop([permutationArb], { numRuns: 30 })(
  'a reorder lands exactly the target order with the fewest moveNode calls',
  async (permutation) => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `reorder-inv-${counter++}`,
    });
    try {
      const page = doc.getPages()[0]!.id;
      const empty = fromWorkspace(doc);
      let seeded: CrystalDocument = empty;
      for (let i = 0; i < permutation.length; i += 1) {
        seeded = withNode(seeded, {
          id: `n${i}`,
          type: 'rect',
          pageId: page,
          parentId: null,
          attrs: { name: `n${i}`, x: 0, y: 0, w: 1, h: 1 },
          text: null,
        });
      }
      await applyPatch(doc, diff(empty, seeded), { label: 'seed' });
      const current = childrenOf(fromWorkspace(doc), `page:${page}`);
      const order = permutation.map((i) => current[i]!);
      const moveNode = vi.spyOn(doc.getPage(page)!.sceneGraph, 'moveNode');
      const result = await applyPatch(
        doc,
        [{ op: 'reorder', pageId: page, parentId: null, order }],
        { label: 'reorder' },
      );
      expect(result.rejected).toEqual([]);
      expect(childrenOf(fromWorkspace(doc), `page:${page}`)).toEqual(order);
      expect(moveNode).toHaveBeenCalledTimes(
        order.length - unmovedIds(current, order).size,
      );
    } finally {
      await doc.destroy();
    }
  },
);
