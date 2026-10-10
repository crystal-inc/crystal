import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import {
  SpatialIndex,
  getNodeRotatedVisualBounds,
  type Bounds,
} from '@repo/engine/geometry';
import { setIdGenerator } from '@repo/shared';
import { reconcileSpatialIndex } from '../../src/systems/SpatialIndexSystem';

let counter = 0;
beforeEach(() => {
  counter = 0;
  setIdGenerator(() => `n${++counter}`);
});

/** A point-sized search rect — returns ids whose AABB contains (x, y). */
function pointRect(x: number, y: number): Bounds {
  return { x, y, width: 0, height: 0 };
}

describe('reconcileSpatialIndex', () => {
  it('full rebuild (__all__) indexes every node', () => {
    const g = createStandaloneSceneGraph();
    const a = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const b = createNode('rect', {
      transform: { x: 500, y: 500, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(a);
    g.addNode(b);

    const index = new SpatialIndex();
    reconcileSpatialIndex(g, index, new Set(['__all__']));

    expect(index.size).toBe(2);
    // Wide rect over the whole scene finds both.
    const all = index.search({ x: -1000, y: -1000, width: 5000, height: 5000 });
    expect(new Set(all)).toEqual(new Set([a.id, b.id]));
    // Point queries land on the right node.
    expect(index.search(pointRect(50, 50))).toEqual([a.id]);
    expect(index.search(pointRect(550, 550))).toEqual([b.id]);
  });

  it('descendant cascade: moving a parent frame updates a child node AABB', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 400, rotation: 0 },
    });
    g.addNode(frame);
    // Child at local (10,10) → world (10,10) while the frame sits at origin.
    const child = createNode('rect', {
      transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 },
    });
    g.addNode(child, frame.id);

    const index = new SpatialIndex();
    reconcileSpatialIndex(g, index, new Set(['__all__']));

    // Child is at its original world position.
    expect(index.search(pointRect(30, 30))).toContain(child.id);

    // Move the frame by (1000, 1000). Only the FRAME id is marked dirty —
    // the engine fires no per-descendant change, so reconcile's cascade must
    // re-derive the child's world AABB.
    g.updateComponent(frame.id, 'transform', { x: 1000, y: 1000 });
    reconcileSpatialIndex(g, index, new Set([frame.id]));

    // Child's NEW world position (1010,1010) area finds it.
    expect(index.search(pointRect(1030, 1030))).toContain(child.id);
    // Child's OLD world position no longer finds it.
    expect(index.search(pointRect(30, 30))).not.toContain(child.id);
  });

  it('removing a node drops it from the index', () => {
    const g = createStandaloneSceneGraph();
    const a = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const b = createNode('rect', {
      transform: { x: 500, y: 500, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(a);
    g.addNode(b);

    const index = new SpatialIndex();
    reconcileSpatialIndex(g, index, new Set(['__all__']));
    expect(index.size).toBe(2);

    g.removeNode(a.id);
    reconcileSpatialIndex(g, index, new Set([a.id]));

    expect(index.has(a.id)).toBe(false);
    expect(index.has(b.id)).toBe(true);
    expect(index.search(pointRect(50, 50))).not.toContain(a.id);
  });

  it('removing a subtree leaves no ghost descendant entries', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 400, rotation: 0 },
    });
    g.addNode(frame);
    const child = createNode('rect', {
      transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 },
    });
    g.addNode(child, frame.id);
    const grandchild = createNode('rect', {
      transform: { x: 5, y: 5, width: 20, height: 20, rotation: 0 },
    });
    g.addNode(grandchild, child.id);

    const index = new SpatialIndex();
    reconcileSpatialIndex(g, index, new Set(['__all__']));
    expect(index.size).toBe(3);

    // removeNode is recursive — child + grandchild vanish too, but only the
    // frame id is reported dirty here. The ghost sweep must clean up the
    // descendants that never surfaced as their own removed ids.
    g.removeNode(frame.id);
    reconcileSpatialIndex(g, index, new Set([frame.id]));

    expect(index.has(frame.id)).toBe(false);
    expect(index.has(child.id)).toBe(false);
    expect(index.has(grandchild.id)).toBe(false);
    expect(index.size).toBe(0);
  });
});

it('reconciles overlapping dirty ancestors once, while preserving rotated descendant bounds', () => {
  const graph = createStandaloneSceneGraph();
  const frame = createNode('frame', {
    transform: { x: 20, y: 30, width: 200, height: 200, rotation: 35 },
  });
  const nested = createNode('frame', {
    transform: { x: 10, y: 15, width: 120, height: 120, rotation: -15 },
  });
  const rect = createNode('rect', {
    transform: { x: 20, y: 25, width: 40, height: 45, rotation: 20 },
  });
  graph.addNode(frame);
  graph.addNode(nested, frame.id);
  graph.addNode(rect, nested.id);
  const index = new SpatialIndex();
  reconcileSpatialIndex(graph, index, new Set(['__all__']));
  graph.updateComponent(frame.id, 'transform', { x: 600, y: 500 });
  const bounds = vi.fn((id: string) => getNodeRotatedVisualBounds(graph, id));
  reconcileSpatialIndex(
    graph,
    index,
    new Set([rect.id, frame.id, nested.id]),
    bounds,
  );
  expect(bounds.mock.calls.map(([id]) => id).sort()).toEqual(
    [frame.id, nested.id, rect.id].sort(),
  );
  const full = new SpatialIndex();
  reconcileSpatialIndex(graph, full, new Set(['__all__']));
  for (const id of [frame.id, nested.id, rect.id]) {
    const area = getNodeRotatedVisualBounds(graph, id);
    expect(index.search(area).sort()).toEqual(full.search(area).sort());
  }
});

it('drops recursively removed indexed descendants beyond the old ghost-sweep boundary', () => {
  const graph = createStandaloneSceneGraph();
  const frame = createNode('frame');
  const child = createNode('rect');
  graph.addNode(frame);
  graph.addNode(child, frame.id);
  const index = new SpatialIndex();
  const bounds = () => ({ x: 4e9, y: -4e9, width: 10, height: 10 });
  reconcileSpatialIndex(graph, index, new Set(['__all__']), bounds);
  graph.removeNode(frame.id);
  reconcileSpatialIndex(graph, index, new Set([frame.id]), bounds);
  expect(index.size).toBe(0);
  expect(index.search(bounds())).toEqual([]);
});

it.each(['full', 'incremental'])(
  'snapshots each callback result when a %s bounds reader reuses its scratch object',
  (mode) => {
    const graph = createStandaloneSceneGraph();
    const a = createNode('rect');
    const b = createNode('rect');
    graph.addNode(a);
    graph.addNode(b);
    const index = new SpatialIndex();
    const scratch = { x: 0, y: 0, width: 10, height: 10 };
    reconcileSpatialIndex(
      graph,
      index,
      new Set(mode === 'full' ? ['__all__'] : [a.id, b.id]),
      (id) => {
        scratch.x = id === a.id ? 0 : 200;
        return scratch;
      },
    );
    expect(index.search(pointRect(5, 5))).toEqual([a.id]);
    expect(index.search(pointRect(205, 5))).toEqual([b.id]);
  },
);
