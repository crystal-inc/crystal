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
      outlines = next;
      expect([...outlines]).toEqual([...collectComponentSetOutlines(inputs())]);
    }
    // A node turning into a Component Set joins the outlines in place.
    graph.updateComponent('a', 'componentSet', {
      defaultVariantId: 'a1',
      variantAxes: [],
    });
    expect(
      new Map(
        updateComponentSetOutlines(outlines, new Set(['a']), inputs(), {
          structuralIds: new Set(['a']),
        }),
      ),
    ).toEqual(collectComponentSetOutlines(inputs()));
  } finally {
    graph.destroy();
  }
});

type Op =
  | { kind: 'set'; parent: number }
  | { kind: 'variant'; parent: number; x: number }
  | { kind: 'rect'; parent: number }
  | { kind: 'move'; node: number; parent: number }
  | { kind: 'remove'; node: number }
  | { kind: 'nudge'; node: number; x: number };

const op: fc.Arbitrary<Op> = fc.oneof(
  fc.record({ kind: fc.constant('set' as const), parent: fc.nat() }),
  fc.record({
    kind: fc.constant('variant' as const),
    parent: fc.nat(),
    x: fc.integer({ min: 0, max: 400 }),
  }),
  fc.record({ kind: fc.constant('rect' as const), parent: fc.nat() }),
  fc.record({
    kind: fc.constant('move' as const),
    node: fc.nat(),
    parent: fc.nat(),
  }),
  fc.record({ kind: fc.constant('remove' as const), node: fc.nat() }),
  fc.record({
    kind: fc.constant('nudge' as const),
    node: fc.nat(),
    x: fc.integer({ min: -100, max: 300 }),
  }),
);

/** Additions, moves and removals refresh the known sets, never walking the page. */
it.prop([fc.array(op, { minLength: 1, maxLength: 24 })], {
  numRuns: 200,
  seed: 20261130,
})(
  'structural changes keep incremental outlines equal to a full walk',
  (ops) => {
    const graph = createStandaloneSceneGraph();
    const reader = graph.createChangeReader();
    try {
      let next = 0;
      const live = () => [...graph.getAllNodes().keys()];
      const add = (
        type: 'frame' | 'rect',
        parentId: string | null,
        init: Parameters<typeof createTestNode>[1],
      ) => {
        const node = createTestNode(type, init);
        node.id = `n${next++}`;
        graph.addNode(node, parentId ?? undefined);
      };
      add('frame', null, {
        transform: { x: 0, y: 0, width: 1000, height: 1000 },
      });
      const inputs = () => ({
        graph,
        presence,
        worldTransformCache: new WorldTransformCache(),
      });
      let outlines = collectComponentSetOutlines(inputs());
      reader.read();
      for (const step of ops) {
        const ids = live();
        const at = (n: number) => (ids.length ? ids[n % ids.length]! : null);
        if (step.kind === 'set')
          add('frame', at(step.parent), {
            transform: { x: 10, y: 10, width: 300, height: 200 },
            componentSet: { defaultVariantId: 'none', variantAxes: [] },
          });
        else if (step.kind === 'variant')
          add('frame', at(step.parent), {
            transform: { x: step.x, y: 20, width: 80, height: 60 },
            componentVariant: { coordinates: {} },
          });
        else if (step.kind === 'rect')
          add('rect', at(step.parent), {
            transform: { x: 5, y: 5, width: 20, height: 20 },
          });
        else if (step.kind === 'move') {
          const node = at(step.node);
          const parent = at(step.parent);
          if (!node || node === parent) continue;
          if (parent && graph.getAncestors(parent).some((a) => a.id === node))
            continue;
          graph.moveNode(node, parent);
        } else if (step.kind === 'remove') {
          const node = at(step.node);
          if (!node || node === 'n0') continue;
          graph.removeNode(node);
        } else {
          const node = at(step.node);
          if (node) graph.updateComponent(node, 'transform', { x: step.x });
        }
        const changes = reader.read();
        const structuralIds = new Set(
          [...changes]
            .filter(([, row]) => !row.touched?.size)
            .map(([id]) => id),
        );
        outlines = updateComponentSetOutlines(outlines, changes, inputs(), {
          structuralIds,
        });
        expect(new Map(outlines)).toEqual(
          collectComponentSetOutlines(inputs()),
        );
      }
    } finally {
      reader.dispose();
      graph.destroy();
    }
  },
);
