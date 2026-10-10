import { expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { SpatialIndex } from '@repo/engine/geometry';
import {
  reconcileSpatialIndex,
  reconcileInsertionIndex,
} from '../../../src/systems/SpatialIndexSystem';

it('reads visual reach separately for insertion even if an effect alias changes without a graph revision', () => {
  const graph = createStandaloneSceneGraph();
  const spatialIndex = new SpatialIndex();
  const insertionIndex = new SpatialIndex();
  try {
    const node = createNode('frame', {
      effects: { effects: [{ type: 'blur', visible: true, radius: 4 }] },
    });
    graph.addNode(node);
    reconcileSpatialIndex(graph, spatialIndex, new Set(['__all__']));
    reconcileInsertionIndex(graph, insertionIndex, new Set(['__all__']));
    const revision = graph.getVersion();
    let reads = 0;
    const effect = graph.getNode(node.id)!.components.effects!.effects[0]!;
    Object.defineProperty(effect, 'offset', {
      enumerable: true,
      get: () => ({ x: ++reads === 1 ? 0 : 300, y: 0 }),
    });
    const dirty = new Set([node.id]);
    reconcileSpatialIndex(graph, spatialIndex, dirty);
    reconcileInsertionIndex(graph, insertionIndex, dirty);
    expect(graph.getVersion()).toBe(revision);
    const outsideFirstReach = { x: -299, y: 0, width: 1, height: 1 };
    expect(spatialIndex.search(outsideFirstReach)).toEqual([]);
    expect(insertionIndex.search(outsideFirstReach)).toEqual([node.id]);
  } finally {
    graph.destroy();
  }
});
