/**
 * The committed child order, the node snapshot and the in-transaction child
 * order are all maintained incrementally. Each must equal what a full
 * recomputation answers, after every write and every published batch.
 */
import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import type { SceneGraph } from '../../../src/scene/SceneGraph';
import { readHierarchyIndex } from '../../../src/scene/hierarchyPlacement';
import { compareChildEntries } from '../../../src/scene/childOrder';
import { applyOps, arbOpSequence, freshGraph, type Op } from './_arbitraries';

/** Children of every parent, sorted from scratch out of the node map. */
function recomputedChildren(
  graph: SceneGraph,
  nodes: ReadonlyMap<string, { readonly parentId: string | null }>,
): Map<string | null, string[]> {
  const yNodes = (
    graph as unknown as {
      yNodes: import('yjs').Map<import('yjs').Map<unknown>>;
    }
  ).yNodes;
  const groups = new Map<string | null, { id: string; index: string }[]>([
    [null, []],
  ]);
  for (const [id, node] of nodes) {
    const list = groups.get(node.parentId) ?? [];
    list.push({ id, index: readHierarchyIndex(yNodes.get(id)) ?? '' });
    groups.set(node.parentId, list);
  }
  return new Map(
    [...groups].map(([parent, list]) => [
      parent,
      list.sort(compareChildEntries).map(({ id }) => id),
    ]),
  );
}

function expectOrdersMatch(graph: SceneGraph): void {
  const nodes = graph.getAllNodes();
  for (const [parent, ids] of recomputedChildren(graph, nodes))
    expect(graph.getChildIds(parent)).toEqual(ids);
}

it.prop(
  [fc.array(fc.tuple(fc.boolean(), arbOpSequence(6)), { maxLength: 12 })],
  {
    numRuns: 120,
  },
)(
  '[I-INC-1] child order, node snapshot and pending child order equal a full recomputation',
  (batches: [boolean, Op[]][]) => {
    const { graph } = freshGraph();
    const shadow = (graph as unknown as { shadow: Map<string, unknown> })
      .shadow;
    const published: [ReadonlyMap<string, unknown>, [string, unknown][]][] = [];
    for (const [inTransaction, ops] of batches) {
      if (inTransaction) {
        graph.batchUpdate(() => {
          for (const op of ops) {
            applyOps(graph, [op]);
            expectOrdersMatch(graph);
          }
        });
      } else {
        applyOps(graph, ops);
      }
      expectOrdersMatch(graph);
      const snapshot = graph.getAllNodes();
      expect([...snapshot]).toEqual([...shadow]);
      expect(snapshot.size).toBe(shadow.size);
      published.push([snapshot, [...snapshot]]);
    }
    // A published snapshot never changes under later batches.
    for (const [snapshot, entries] of published)
      expect([...snapshot]).toEqual(entries);
  },
);
