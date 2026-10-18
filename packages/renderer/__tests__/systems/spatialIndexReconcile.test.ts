import { describe, it, expect, beforeEach } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { SpatialIndex, type Bounds } from '@repo/engine/geometry';
import { setIdGenerator } from '@repo/shared';
import { LocalScene } from '@repo/engine/scene';
import {
  reconcileSpatialIndex,
  settledSceneGraph,
} from '../../src/systems/SpatialIndexSystem';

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
    const a = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const b = createNode('rect', { transform: { x: 500, y: 500, width: 100, height: 100, rotation: 0 } });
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
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 400, height: 400, rotation: 0 } });
    g.addNode(frame);
    // Child at local (10,10) → world (10,10) while the frame sits at origin.
    const child = createNode('rect', { transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 } });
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
    const a = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const b = createNode('rect', { transform: { x: 500, y: 500, width: 100, height: 100, rotation: 0 } });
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
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 400, height: 400, rotation: 0 } });
    g.addNode(frame);
    const child = createNode('rect', { transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 } });
    g.addNode(child, frame.id);
    const grandchild = createNode('rect', { transform: { x: 5, y: 5, width: 20, height: 20, rotation: 0 } });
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

  it('indexes derived geometry at its settled bounds, never at previews', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    g.addNode(frame);
    const child = createNode('rect', { transform: { x: 10, y: 10, width: 20, height: 20, rotation: 0 } });
    g.addNode(child, frame.id);
    const local = new LocalScene(g);
    local
      .forOwner('geometry', { role: 'derived-background' })
      .overrideNode(frame.id, { transform: { width: 400, x: 1000 } });
    local.forOwner('drag').overrideNode(child.id, { transform: { x: 5000 } });

    const index = new SpatialIndex();
    reconcileSpatialIndex(settledSceneGraph(g, local), index, new Set(['__all__']));

    // The frame is where derived geometry settled it, and its child moved with it.
    expect(index.search(pointRect(1350, 50))).toEqual([frame.id]);
    expect(index.search(pointRect(1015, 15)).sort()).toEqual([frame.id, child.id].sort());
    // A gesture preview is not part of the index: drawn-scene search covers it.
    expect(index.search(pointRect(6015, 15))).toEqual([]);
    expect(settledSceneGraph(g, new LocalScene(g))).toBe(g);
  });
});
