import { describe, expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import * as Y from 'yjs';
import {
  SceneGraph,
  SYS_PLACEMENT,
  readHierarchyPlacement,
} from '../../../src/scene';
import { createTestNode } from '../../../src/testing';

// A small fixed forest: two frames with three leaves each, plus a root leaf.
const FRAMES = ['f1', 'f2', 'f3'] as const;
const LEAVES = ['l1', 'l2', 'l3', 'l4', 'l5', 'l6', 'l7'] as const;

function graphOn(doc: Y.Doc): SceneGraph {
  return new SceneGraph(doc, doc.getMap<Y.Map<unknown>>('nodes'), {
    kind: 'test',
  });
}

function seed(): Uint8Array {
  const doc = new Y.Doc();
  doc.clientID = 1_000_000;
  const graph = graphOn(doc);
  graph.addNode({ ...createTestNode('frame'), id: 'f1' });
  graph.addNode({ ...createTestNode('frame'), id: 'f2' });
  graph.addNode({ ...createTestNode('frame'), id: 'f3' }, 'f1');
  LEAVES.forEach((id, i) =>
    graph.addNode(
      { ...createTestNode('rect'), id },
      i === 6 ? null : FRAMES[i % 3],
    ),
  );
  return Y.encodeStateAsUpdate(doc);
}

type Op =
  | { kind: 'move'; parent: string | null; index: number }
  | { kind: 'reorder'; rotate: number };

const opArb: fc.Arbitrary<Op> = fc.oneof(
  fc.record({
    kind: fc.constant('move' as const),
    parent: fc.constantFrom<string | null>(null, ...FRAMES),
    index: fc.nat({ max: 4 }),
  }),
  fc.record({
    kind: fc.constant('reorder' as const),
    rotate: fc.nat({ max: 4 }),
  }),
);

/** Apply `op` to `target`; a reorder rotates the target's current siblings. */
function apply(graph: SceneGraph, target: string, op: Op): void {
  if (op.kind === 'move') {
    graph.moveNode(target, op.parent, op.index);
    return;
  }
  const parent = graph.getNode(target)?.parentId ?? null;
  if (parent === null) {
    // reorderChildren takes a container; a root target is moved in place.
    graph.moveNode(target, null, op.rotate);
    return;
  }
  const siblings = [...graph.getChildIds(parent)];
  const k = op.rotate % siblings.length;
  graph.reorderChildren(parent, [
    ...siblings.slice(k),
    ...siblings.slice(0, k),
  ]);
}

function hierarchyOf(graph: SceneGraph) {
  const out: Record<string, unknown> = { root: graph.getChildIds(null) };
  for (const [id, node] of graph.getAllNodes())
    out[id] = { parent: node.parentId, children: graph.getChildIds(id) };
  return out;
}

describe('hierarchy placement invariants', () => {
  const update = seed();

  it.prop([
    fc.constantFrom(...LEAVES, 'f3'),
    opArb,
    opArb,
    fc.uniqueArray(fc.integer({ min: 1, max: 999_999 }), {
      minLength: 2,
      maxLength: 2,
    }),
  ])(
    'concurrent placements of one node never pair one writer’s parent with the other’s index',
    (target, opA, opB, [clientA, clientB]) => {
      const a = new Y.Doc();
      a.clientID = clientA!;
      Y.applyUpdate(a, update);
      const b = new Y.Doc();
      b.clientID = clientB!;
      Y.applyUpdate(b, update);
      const graphA = graphOn(a);
      const graphB = graphOn(b);
      const yA = () => a.getMap<Y.Map<unknown>>('nodes').get(target)!;
      const yB = () => b.getMap<Y.Map<unknown>>('nodes').get(target)!;
      const before = readHierarchyPlacement(yA());

      apply(graphA, target, opA);
      apply(graphB, target, opB);
      const placedA = readHierarchyPlacement(yA());
      const placedB = readHierarchyPlacement(yB());

      Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
      Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
      const merged = readHierarchyPlacement(yA());

      // Whole placements only: the merge is A's, B's, or (when neither write
      // touched the target) the original — never a mix of their fields.
      expect([placedA, placedB, before]).toContainEqual(merged);
      // Composite and legacy pair agree after the merge.
      expect(yA().get(SYS_PLACEMENT)).toEqual(merged);
      expect(readHierarchyPlacement(yB())).toEqual(merged);
      expect(hierarchyOf(graphA)).toEqual(hierarchyOf(graphB));
    },
  );

  it.prop([
    fc.array(fc.tuple(fc.constantFrom(...LEAVES, 'f3'), opArb), {
      maxLength: 12,
    }),
  ])('a document whose nodes lack the composite reads identically', (ops) => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, update);
    const graph = graphOn(doc);
    for (const [target, op] of ops) apply(graph, target, op);

    const legacy = new Y.Doc();
    Y.applyUpdate(legacy, Y.encodeStateAsUpdate(doc));
    legacy.transact(() => {
      for (const yNode of legacy.getMap<Y.Map<unknown>>('nodes').values())
        yNode.delete(SYS_PLACEMENT);
    });
    expect(hierarchyOf(graphOn(legacy))).toEqual(hierarchyOf(graph));
  });
});
