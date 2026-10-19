import { expect, it, vi } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';

it('does not allocate a dependency map per ordinary POSITION record', () => {
  const graph = createStandaloneSceneGraph();
  const ids = Array.from({ length: 400 }, (_, i) => `ordinary-${i}`);
  graph.batchUpdate(() => {
    for (const id of ids) graph.addNode({ ...createTestNode('rect'), id });
  });
  const serializer = new DeltaSerializerV2(graph, new LocalScene(graph));
  try {
    serializer.serializeBulk();
    graph.batchUpdate(() => {
      for (const id of ids)
        graph.updateComponent(id, 'transform', { x: 37, y: 41 });
    });
    const journal = graph.getRecentNodeChanges();
    const changes = {
      nodes: new Set(journal.keys()),
      nodeTouches: new Map(
        [...journal].flatMap(([id, row]) =>
          row.touched ? [[id, row.touched] as const] : [],
        ),
      ),
      transformPositionOnly: new Map(
        [...journal].flatMap(([id, row]) =>
          row.positionOnly === undefined
            ? []
            : [[id, row.positionOnly] as const],
        ),
      ),
    };
    let maps = 0;
    const observedMap = new Proxy(Map, {
      construct(target, args, newTarget) {
        maps += 1;
        return Reflect.construct(target, args, newTarget);
      },
    });
    vi.stubGlobal('Map', observedMap);
    let buffer: ArrayBuffer;
    try {
      buffer = serializer.serializeIncremental(changes.nodes, changes);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(new DataView(buffer).getUint32(6, true)).toBe(ids.length);
    // Scratch belongs to an actual foreign dependency closure, not every
    // ordinary node. Fixed packet bookkeeping may allocate a few maps.
    expect(maps).toBeLessThanOrEqual(8);
  } finally {
    serializer.dispose();
    graph.destroy();
  }
});
