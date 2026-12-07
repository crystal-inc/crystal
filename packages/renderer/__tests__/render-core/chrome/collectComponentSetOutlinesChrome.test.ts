import { describe, expect, it } from 'vitest';
import { WorldTransformCache } from '@repo/engine/geometry';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import type {
  GesturePresence,
  PresenceProvider,
} from '../../../src/core/PresenceProvider';
import {
  collectComponentSetOutlines,
  collectComponentSetOutlinesChrome,
  updateComponentSetOutlines,
} from '../../../src/render-core/chrome/collectComponentSetOutlinesChrome';

function presenceProvider(local: GesturePresence | null): PresenceProvider {
  return {
    getLocalPresence: () => local,
    setLocalPresence: (next) => {
      local = next;
    },
    getRemotePresences: () => new Map(),
    subscribe: () => () => {},
    setLocalKey: () => {},
    setSharedKey: () => {},
    getKeyedPresences: () => new Map(),
    subscribeKeyed: () => () => {},
  };
}

function fittedSet() {
  const graph = createStandaloneSceneGraph();
  const set = createTestNode('frame', {
    transform: { x: 10, y: 20, width: 320, height: 240, rotation: 0 },
    componentSet: { defaultVariantId: 'first', variantAxes: [] },
  });
  graph.addNode(set);
  const variants = [
    { id: 'first', x: 20, y: 20, width: 100, height: 80 },
    { id: 'last', x: 200, y: 140, width: 100, height: 80 },
    { id: 'interior', x: 140, y: 90, width: 40, height: 40 },
  ].map(({ id, ...transform }) => {
    const node = createTestNode('frame', {
      transform: { ...transform, rotation: 0 },
      componentVariant: { coordinates: {} },
    });
    node.id = id;
    graph.addNode(node, set.id);
    return graph.getNode(id)!;
  });
  return { graph, set, interior: variants[2]! };
}

describe('persistent Component Set outlines during a variant drag', () => {
  it('keeps the fitted outline through zero and positive interior variant displacement', () => {
    const { graph, set, interior } = fittedSet();
    try {
      const presence = presenceProvider(null);
      const worldTransformCache = new WorldTransformCache();
      const collect = () =>
        collectComponentSetOutlinesChrome({
          graph,
          presence,
          worldTransformCache,
        });
      const expected = [{ x: 10, y: 20, w: 320, h: 240 }];
      const canonical = graph.getAllNodes();
      const version = graph.getVersion();

      for (const dx of [0, 10]) {
        presence.setLocalPresence(null);
        expect(collect()).toEqual(expected);

        presence.setLocalPresence({
          gestureId: `interior-variant-drag-${dx}`,
          kind: 'drag',
          nodeIds: [interior.id],
          overrides: new Map([
            [
              interior.id,
              {
                transform: {
                  ...interior.components.transform,
                  x:
                    set.components.transform.x +
                    interior.components.transform.x +
                    dx,
                  y:
                    set.components.transform.y +
                    interior.components.transform.y,
                },
              },
            ],
          ]),
        });
        expect(collect(), `interior displacement ${dx}`).toEqual(expected);
        expect(graph.getAllNodes()).toEqual(canonical);
        expect(graph.getVersion()).toBe(version);
      }
    } finally {
      graph.destroy();
    }
  });

  it('still omits the outline for a non-finite live variant transform', () => {
    const { graph, interior } = fittedSet();
    try {
      const presence = presenceProvider({
        gestureId: 'invalid-interior-variant-drag',
        kind: 'drag',
        nodeIds: [interior.id],
        overrides: new Map([
          [
            interior.id,
            {
              transform: {
                ...interior.components.transform,
                x: Number.POSITIVE_INFINITY,
              },
            },
          ],
        ]),
      });

      expect(
        collectComponentSetOutlinesChrome({
          graph,
          presence,
          worldTransformCache: new WorldTransformCache(),
        }),
      ).toEqual([]);
    } finally {
      graph.destroy();
    }
  });
});

describe('Component Set outlines after a removal', () => {
  it.each([['first'], ['interior'], ['first', 'interior'], ['set']])(
    'refresh the known sets alone and match a page walk (removing %s)',
    (...removed) => {
      const { graph, set } = fittedSet();
      const other = createTestNode('frame', {
        transform: { x: 500, y: 0, width: 50, height: 50, rotation: 0 },
      });
      graph.addNode(other);
      try {
        const inputs = {
          graph,
          presence: presenceProvider(null),
          worldTransformCache: new WorldTransformCache(),
        };
        const before = collectComponentSetOutlines(inputs);
        const ids = removed.map((id) => (id === 'set' ? set.id : id));
        for (const id of ids) graph.removeNode(id);
        inputs.worldTransformCache.clear?.();
        const updated = updateComponentSetOutlines(
          before,
          new Set(ids),
          inputs,
        );
        expect(updated).not.toBeNull();
        expect(updated).toEqual(collectComponentSetOutlines(inputs));
      } finally {
        graph.destroy();
      }
    },
  );
});
