import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as Y from 'yjs';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { drainNodeChanges } from '../_nodeChanges';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import {
  SpatialIndex,
  getNodeRotatedVisualBounds,
  type Bounds,
} from '@repo/engine/geometry';
import { setIdGenerator } from '@repo/shared';
import { LocalScene, SceneGraph } from '@repo/engine/scene';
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

  it('walks no subtree that is outside the index (a staged landing)', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 400, height: 400, rotation: 0 } });
    g.addNode(frame);
    const child = createNode('rect', { transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 } });
    g.addNode(child, frame.id);
    const staged = new Set([frame.id, child.id]);
    const index = new SpatialIndex();
    const descendants = vi.spyOn(g, 'getDescendants');
    const derived: string[] = [];
    reconcileSpatialIndex(
      g,
      index,
      new Set([frame.id]),
      (id) => {
        derived.push(id);
        return getNodeRotatedVisualBounds(g, id);
      },
      (id) => !staged.has(id),
      undefined,
      (id) => staged.has(id),
    );
    expect(descendants).not.toHaveBeenCalled();
    expect(derived).toEqual([]);
    expect(index.size).toBe(0);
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

  it('removing a subtree journals and drops every removed descendant', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 400, height: 400, rotation: 0 } });
    g.addNode(frame);
    const child = createNode('rect', { transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 } });
    g.addNode(child, frame.id);
    const grandchild = createNode('rect', { transform: { x: 5, y: 5, width: 20, height: 20, rotation: 0 } });
    g.addNode(grandchild, child.id);

    const index = new SpatialIndex();
    reconcileSpatialIndex(g, index, new Set(['__all__']));
    g.getRecentNodeChanges();
    expect(index.size).toBe(3);

    // removeNode is recursive and deletes each victim: the journal names all three.
    g.removeNode(frame.id);
    const { nodes, nodeTouches } = drainNodeChanges(g);
    expect(nodes).toEqual(new Set([frame.id, child.id, grandchild.id]));
    const search = vi.spyOn(index, 'search');
    reconcileSpatialIndex(g, index, nodes, undefined, undefined, nodeTouches);

    expect(index.size).toBe(0);
    // No world-spanning sweep over the remaining index.
    expect(search).not.toHaveBeenCalled();
  });

  it('a remote recursive removal journals every removed descendant', () => {
    const local = new Y.Doc();
    const remote = new Y.Doc();
    const g = new SceneGraph(local, local.getMap('nodes'), { kind: 'test' });
    const peer = new SceneGraph(remote, remote.getMap('nodes'), { kind: 'peer' });
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 400, height: 400, rotation: 0 } });
    const child = createNode('rect', { transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 } });
    peer.addNode(frame);
    peer.addNode(child, frame.id);
    Y.applyUpdate(local, Y.encodeStateAsUpdate(remote));
    const index = new SpatialIndex();
    reconcileSpatialIndex(g, index, new Set(['__all__']));
    g.getRecentNodeChanges();
    expect(index.size).toBe(2);

    const before = Y.encodeStateVector(local);
    peer.removeNode(frame.id);
    Y.applyUpdate(local, Y.encodeStateAsUpdate(remote, before));
    const { nodes, nodeTouches } = drainNodeChanges(g);
    expect(nodes).toEqual(new Set([frame.id, child.id]));
    reconcileSpatialIndex(g, index, nodes, undefined, undefined, nodeTouches);
    expect(index.size).toBe(0);
  });

  it('undoing an added subtree journals every node it takes away', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
    try {
      const g = doc.getPages()[0]!.sceneGraph;
      const index = new SpatialIndex();
      reconcileSpatialIndex(g, index, new Set(['__all__']));
      g.getRecentNodeChanges();
      doc.undo.clear();
      const frame = createNode('frame', { transform: { x: 0, y: 0, width: 400, height: 400, rotation: 0 } });
      const child = createNode('rect', { transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 } });
      await doc.atomic('Add', () => {
        g.addNode(frame);
        g.addNode(child, frame.id);
      });
      let changes = drainNodeChanges(g);
      reconcileSpatialIndex(g, index, changes.nodes, undefined, undefined, changes.nodeTouches);
      expect(index.has(child.id)).toBe(true);

      await doc.undo.undoAsync();
      changes = drainNodeChanges(g);
      expect(changes.nodes).toEqual(new Set([frame.id, child.id]));
      reconcileSpatialIndex(g, index, changes.nodes, undefined, undefined, changes.nodeTouches);
      expect(index.has(frame.id)).toBe(false);
      expect(index.has(child.id)).toBe(false);
    } finally {
      doc.destroy();
    }
  });

  it('cascades to descendants only for changes that can move them', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 400, height: 400, rotation: 0 } });
    g.addNode(frame);
    for (let i = 0; i < 20; i++)
      g.addNode(createNode('rect', { transform: { x: i, y: i, width: 5, height: 5, rotation: 0 } }), frame.id);
    const index = new SpatialIndex();
    reconcileSpatialIndex(g, index, new Set(['__all__']));
    g.getRecentNodeChanges();
    const bounds = vi.fn((id: string) => getNodeRotatedVisualBounds(g, id));

    g.updateComponent(frame.id, 'appearance', { opacity: 0.5 });
    let changes = drainNodeChanges(g);
    reconcileSpatialIndex(g, index, changes.nodes, bounds, undefined, changes.nodeTouches);
    expect(bounds).toHaveBeenCalledTimes(1);

    bounds.mockClear();
    g.updateComponent(frame.id, 'transform', { x: 50 });
    changes = drainNodeChanges(g);
    reconcileSpatialIndex(g, index, changes.nodes, bounds, undefined, changes.nodeTouches);
    expect(bounds).toHaveBeenCalledTimes(21);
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
