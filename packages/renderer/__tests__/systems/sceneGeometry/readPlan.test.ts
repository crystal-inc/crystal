import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { SceneGraph } from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import {
  createPatchedGeometryViews,
  orderedGeometryIds,
  writeGeometryPlan,
} from '../../../src/systems/sceneGeometry/readPlan';
import type { GeometryReadView } from '../../../src/systems/sceneGeometry/types';

/** `chains` independent parent chains, each `depth` nodes deep: c<chain>-<level>. */
function chainForest(chains: number, depth: number) {
  const parents = new Map<string, string | null>();
  for (let chain = 0; chain < chains; chain += 1)
    for (let level = 0; level < depth; level += 1)
      parents.set(
        `c${chain}-${level}`,
        level === 0 ? null : `c${chain}-${level - 1}`,
      );
  let parentReads = 0;
  const read: GeometryReadView = {
    getNode: () => undefined,
    getParentId(id) {
      parentReads += 1;
      return parents.get(id);
    },
    getChildIds: () => [],
    getRootIds: () => [],
  };
  return { read, ids: new Set(parents.keys()), reads: () => parentReads };
}

const levelOf = (id: string) => Number(id.split('-')[1]);

describe('orderedGeometryIds', () => {
  it('orders by depth, then by id, in both directions', () => {
    const { read, ids } = chainForest(3, 4);
    const compare = (left: string, right: string) =>
      left < right ? -1 : left > right ? 1 : 0;
    const topDown = orderedGeometryIds(read, ids, 'top-down', compare);
    expect(topDown).toEqual(
      [...ids].sort((a, b) => levelOf(a) - levelOf(b) || compare(a, b)),
    );
    expect(orderedGeometryIds(read, ids, 'bottom-up', compare)).toEqual(
      [...ids].sort((a, b) => levelOf(b) - levelOf(a) || compare(a, b)),
    );
  });

  it('reads each ancestor link once rather than once per comparison', () => {
    // Large imported deep trees: the comparator used to walk to the root on every
    // comparison, O(n log n × depth) parent reads per stage and pass.
    const { read, ids, reads } = chainForest(40, 50);
    orderedGeometryIds(read, ids, 'bottom-up');
    expect(reads()).toBeLessThanOrEqual(ids.size);
  });
});

describe('geometry stage views', () => {
  it('reuses an unchanged merge and keeps each view bound to its own patch and current base', () => {
    let node = createTestNode('rect');
    const { id } = node;
    const views = createPatchedGeometryViews({
      getNode: () => node,
      getParentId: () => null,
      getChildIds: () => [],
      getRootIds: () => [id],
    });
    const firstPatch = { transform: { x: 12 } };
    const first = views(new Map([[id, firstPatch]]));
    const same = views(new Map([[id, firstPatch]]));
    const next = views(new Map([[id, { transform: { x: 24 } }]]));
    expect(same.getNode(id)).toBe(first.getNode(id));
    expect(next.getNode(id)?.components.transform.x).toBe(24);
    expect(first.getNode(id)?.components.transform.x).toBe(12);
    node = { ...node, name: 'updated base' };
    expect(same.getNode(id)?.name).toBe('updated base');
  });
});

describe('writeGeometryPlan', () => {
  it('writes a whole plan as one document update', () => {
    const doc = new Y.Doc();
    const graph = new SceneGraph(doc, doc.getMap('nodes'), {});
    const ids = Array.from({ length: 20 }, () => {
      const node = createTestNode('rect');
      graph.addNode(node);
      return node.id;
    });
    let updates = 0;
    doc.on('update', () => {
      updates += 1;
    });
    writeGeometryPlan(
      graph,
      new Map(
        ids.map((id, index) => [id, { transform: { width: 10 + index } }]),
      ),
    );
    // A relayout after deleting a large frame wrote hundreds of nodes; each
    // separate update was queued, inspected and sent on its own.
    expect(updates).toBe(1);
    expect(graph.getNode(ids[19]!)!.components.transform.width).toBe(29);
  });
});
