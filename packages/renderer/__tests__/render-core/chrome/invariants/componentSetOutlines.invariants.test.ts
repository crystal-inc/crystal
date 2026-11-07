import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { WorldTransformCache } from '@repo/engine/geometry';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import type { PresenceProvider } from '../../../../src/core/PresenceProvider';
import {
  collectComponentSetOutlines,
  updateComponentSetOutlines,
} from '../../../../src/render-core/chrome/collectComponentSetOutlinesChrome';

const presence: PresenceProvider = {
  getLocalPresence: () => null,
  setLocalPresence: () => {},
  getRemotePresences: () => new Map(),
  subscribe: () => () => {},
  setLocalKey: () => {},
  setSharedKey: () => {},
  getKeyedPresences: () => new Map(),
  subscribeKeyed: () => () => {},
};

/**
 * Updating only the sets at, above or below the edited nodes gives exactly
 * the outlines a full page walk gives, wherever the edits land.
 */
it.prop(
  [
    fc.array(
      fc.record({
        target: fc.nat(),
        x: fc.integer({ min: -200, max: 200 }),
        width: fc.integer({ min: 1, max: 300 }),
        rotation: fc.constantFrom(0, 0, 15, -40),
      }),
      { minLength: 1, maxLength: 6 },
    ),
  ],
  { numRuns: 120, seed: 20261106 },
)('incremental Component Set outlines match a full walk', (edits) => {
  const graph = createStandaloneSceneGraph();
  try {
    const add = (
      id: string,
      parentId: string | null,
      init: Parameters<typeof createTestNode>[1],
    ) => {
      const node = createTestNode('frame', init);
      node.id = id;
      graph.addNode(node, parentId ?? undefined);
    };
    add('page', null, { transform: { x: 0, y: 0, width: 2000, height: 2000 } });
    for (const outer of ['a', 'b']) {
      add(outer, 'page', {
        transform: { x: 40, y: 60, width: 900, height: 900, rotation: 0 },
      });
      for (const set of ['1', '2']) {
        const setId = `${outer}${set}`;
        add(setId, outer, {
          transform: { x: 10, y: 20, width: 400, height: 300 },
          componentSet: { defaultVariantId: `${setId}v0`, variantAxes: [] },
        });
        for (const v of [0, 1, 2])
          add(`${setId}v${v}`, setId, {
            transform: { x: 20 + v * 90, y: 20, width: 80, height: 60 },
            componentVariant: { coordinates: {} },
          });
      }
    }
    const ids = [...graph.getAllNodes().keys()];
    const inputs = () => ({
      graph,
      presence,
      worldTransformCache: new WorldTransformCache(),
    });
    let outlines = collectComponentSetOutlines(inputs());
    for (const edit of edits) {
      const id = ids[edit.target % ids.length]!;
      graph.updateComponent(id, 'transform', {
        x: edit.x,
        width: edit.width,
        rotation: edit.rotation,
      });
      const next = updateComponentSetOutlines(
        outlines,
        new Set([id]),
        inputs(),
      );
      expect(next).not.toBeNull();
      outlines = next!;
      expect([...outlines]).toEqual([...collectComponentSetOutlines(inputs())]);
    }
    // A node turning into a Component Set cannot be updated in place.
    graph.updateComponent('a', 'componentSet', {
      defaultVariantId: 'a1',
      variantAxes: [],
    });
    expect(
      updateComponentSetOutlines(outlines, new Set(['a']), inputs()),
    ).toBeNull();
  } finally {
    graph.destroy();
  }
});
