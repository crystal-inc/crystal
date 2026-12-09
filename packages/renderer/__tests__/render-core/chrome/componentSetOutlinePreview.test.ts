import { describe, expect, it, vi } from 'vitest';
import { WorldTransformCache } from '@repo/engine/geometry';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import type { PresenceProvider } from '../../../src/core/PresenceProvider';
import {
  collectComponentSetOutlines,
  updateComponentSetOutlines,
} from '../../../src/render-core/chrome/collectComponentSetOutlinesChrome';

describe('Component Set outlines under a large preview', () => {
  it('finds the sets above many carried nodes without walking a set subtree', () => {
    const graph = createStandaloneSceneGraph();
    const add = (
      id: string,
      parentId: string | null,
      init: Parameters<typeof createTestNode>[1],
    ) => {
      const node = createTestNode('frame', init);
      node.id = id;
      graph.addNode(node, parentId ?? undefined);
    };
    graph.batchUpdate(() => {
      add('set', null, {
        transform: { x: 0, y: 0, width: 400, height: 300 },
        componentSet: { defaultVariantId: 'v0', variantAxes: [] },
      });
      for (const v of [0, 1])
        add(`v${v}`, 'set', {
          transform: { x: 20 + v * 90, y: 20, width: 80, height: 60 },
          componentVariant: { coordinates: {} },
        });
      add('other', null, {
        transform: { x: 1000, y: 0, width: 400, height: 300 },
        componentSet: { defaultVariantId: 'o0', variantAxes: [] },
      });
      for (const v of [0, 1])
        add(`o${v}`, 'other', {
          transform: { x: 20 + v * 90, y: 20, width: 80, height: 60 },
          componentVariant: { coordinates: {} },
        });
      for (let i = 0; i < 400; i++)
        add(`loose${i}`, null, {
          transform: { x: 3000 + i, y: 0, width: 1, height: 1 },
        });
    });
    const overrides = new Map<string, { transform: { x: number } }>();
    const presence = {
      getLocalPresence: () => ({ kind: 'move', overrides }),
    } as unknown as PresenceProvider;
    const inputs = () => ({
      graph,
      presence,
      worldTransformCache: new WorldTransformCache(),
    });
    const before = collectComponentSetOutlines(inputs());
    for (let i = 0; i < 400; i++)
      overrides.set(`loose${i}`, { transform: { x: 3000 + i } });
    overrides.set('v1', { transform: { x: 300 } });
    const descendants = vi.spyOn(graph, 'getDescendants');
    const next = updateComponentSetOutlines(before, overrides, inputs(), {
      previewOnly: true,
    })!;
    expect(descendants).not.toHaveBeenCalled();
    expect(next.get('set')).not.toEqual(before.get('set'));
    expect(next.get('other')).toBe(before.get('other'));
    graph.destroy();
  });
});
