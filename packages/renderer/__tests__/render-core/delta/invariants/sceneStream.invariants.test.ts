/**
 * A streamed page converges on the mirror one whole bulk gives.
 *
 * Invariant — for any forest, any focus (the nodes near the view) or none (the
 * plain committed incremental path), any frame budget and any batch of edits
 * per frame made while the page is still streaming in (moves, removals, new
 * roots, component writes — including a node moved out of a subtree that is
 * removed in the same frame, and zero written over a negative zero): decoding
 * the streamed bulk plus
 * every incremental until nothing is owed yields the same pool — the same
 * nodes, parents, sibling order and wire content — as one full bulk of the
 * final graph. Interned ids are assigned in a different order by the two, so
 * both dumps are rewritten to node ids before comparing.
 */
import { describe, expect } from 'vitest';
import { it, fc } from '@fast-check/vitest';
import { LocalScene, type SceneGraph } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { DeltaSerializerV2 } from '../../../../src/render-core/delta/DeltaSerializerV2';
import { DecodedPoolV2, applyDeltaV2ToPool } from '../_deltaDecodeV2';
import { canonicalDump, fullBulkDump } from '../_poolDump';
import { buildGraphFromForestV2, nodeForestV2Arb } from './_arbitraries';

const forestArb = fc
  .array(nodeForestV2Arb, { minLength: 1, maxLength: 4 })
  .map((forests) => forests.flat());

type Edit =
  | { kind: 'move-x'; pick: number; x: number }
  | { kind: 'remove'; pick: number }
  | { kind: 'reparent'; pick: number; under: number }
  | { kind: 'evacuate'; pick: number; under: number }
  | { kind: 'add-root' };

const editArb: fc.Arbitrary<Edit> = fc.oneof(
  fc.record({
    kind: fc.constant('move-x' as const),
    pick: fc.nat(),
    // Zero over the forest's -0 (and back) must reach the mirror as a bulk
    // would encode it.
    x: fc.oneof(fc.integer({ min: 1, max: 500 }), fc.constantFrom(0, -0)),
  }),
  fc.record({ kind: fc.constant('remove' as const), pick: fc.nat() }),
  fc.record({
    kind: fc.constant('reparent' as const),
    pick: fc.nat(),
    under: fc.nat(),
  }),
  // Move a node out of its parent, then remove that old parent — in one frame.
  fc.record({
    kind: fc.constant('evacuate' as const),
    pick: fc.nat(),
    under: fc.nat(),
  }),
  fc.record({ kind: fc.constant('add-root' as const) }),
);

/** Whether `parentId` may hold `id` without closing a cycle. */
function canHold(graph: SceneGraph, parentId: string, id: string): boolean {
  if (parentId === id) return false;
  if (graph.getNode(parentId)?.components.children === undefined) return false;
  return !graph.getAncestors(parentId).some((n) => n.id === id);
}

function applyEdit(graph: SceneGraph, edit: Edit): void {
  const ids = [...graph.getAllNodes().keys()];
  if (edit.kind === 'add-root') {
    graph.addNode(
      createNode('rect', { transform: { x: 3, y: 4, width: 10, height: 10 } }),
    );
    return;
  }
  if (ids.length === 0) return;
  const id = ids[edit.pick % ids.length]!;
  if (edit.kind === 'move-x') {
    graph.updateComponent(id, 'transform', { x: edit.x });
  } else if (edit.kind === 'remove') {
    graph.removeNode(id);
  } else if (edit.kind === 'evacuate') {
    const oldParentId = graph.getNode(id)?.parentId ?? null;
    if (oldParentId === null) return;
    // Anywhere outside the old parent's subtree: another container, or root.
    const outside = ids.filter(
      (candidate) =>
        candidate !== oldParentId &&
        !graph.getAncestors(candidate).some((n) => n.id === oldParentId) &&
        canHold(graph, candidate, id),
    );
    const target =
      edit.under % (outside.length + 1) === outside.length
        ? null
        : outside[edit.under % (outside.length + 1)]!;
    graph.moveNode(id, target);
    graph.removeNode(oldParentId);
  } else {
    const parentId = ids[edit.under % ids.length]!;
    if (!canHold(graph, parentId, id)) return;
    graph.moveNode(id, parentId);
  }
}

describe('scene streaming', () => {
  it.prop(
    [
      forestArb,
      // `null`: no streaming — the plain committed incremental path.
      fc.option(fc.array(fc.nat(), { maxLength: 4 }), { nil: null }),
      fc.integer({ min: 1, max: 6 }),
      fc.array(fc.array(editArb, { maxLength: 4 }), { maxLength: 8 }),
    ],
    { numRuns: 200 },
  )(
    'converges on the mirror a whole bulk gives, edits included',
    (forest, focusPicks, nodesPerFrame, editsPerFrame) => {
      const graph = buildGraphFromForestV2(forest);
      const serializer = new DeltaSerializerV2(graph, new LocalScene(graph));
      const ids = [...graph.getAllNodes().keys()];
      if (focusPicks !== null) {
        serializer.setSceneStreamFocus(
          () => focusPicks.map((pick) => ids[pick % Math.max(ids.length, 1)]!),
          nodesPerFrame,
        );
      }
      const pool = new DecodedPoolV2();
      applyDeltaV2ToPool(pool, serializer.serializeBulk());
      let frames = 0;
      while (serializer.hasDeferredScene() || frames < editsPerFrame.length) {
        for (const edit of editsPerFrame[frames] ?? []) applyEdit(graph, edit);
        applyDeltaV2ToPool(pool, serializer.serializeIncremental());
        frames += 1;
        expect(frames).toBeLessThan(10_000);
      }
      expect(canonicalDump(pool, serializer, graph)).toEqual(
        fullBulkDump(graph),
      );
      serializer.dispose();
    },
    // ~1 s alone; a whole-package parallel run can stretch it past 5 s.
    30_000,
  );

  it.prop(
    [forestArb, fc.nat(), fc.nat(), fc.integer({ min: 1, max: 4 })],
    { numRuns: 100 },
  )(
    'the first bulk holds every component set, whole, and the way to it',
    (forest, hostPick, focusPick, nodesPerFrame) => {
      const graph = buildGraphFromForestV2(forest);
      const hosts = [...graph.getAllNodes().values()]
        .filter((node) => node.components.children !== undefined)
        .map((node) => node.id);
      fc.pre(hosts.length > 0);
      const set = createNode('frame', {
        transform: { x: 0, y: 0, width: 10, height: 10 },
        children: { clipContent: false },
        componentSet: { defaultVariantId: 'none', variantAxes: [] },
      });
      const variant = createNode('rect', {
        transform: { x: 0, y: 0, width: 10, height: 10 },
      });
      graph.addNode(set, hosts[hostPick % hosts.length]!);
      graph.addNode(variant, set.id);
      const ids = [...graph.getAllNodes().keys()];
      const serializer = new DeltaSerializerV2(graph, new LocalScene(graph));
      serializer.setSceneStreamFocus(
        () => [ids[focusPick % ids.length]!],
        nodesPerFrame,
      );
      const pool = new DecodedPoolV2();
      applyDeltaV2ToPool(pool, serializer.serializeBulk());
      const inPool = (id: string) => {
        const interned = serializer.internedId(id);
        return interned !== undefined && pool.get(interned) !== undefined;
      };
      for (const id of [
        set.id,
        variant.id,
        ...graph.getAncestors(set.id).map((node) => node.id),
      ])
        expect(inPool(id)).toBe(true);
      serializer.dispose();
    },
  );

  it.prop([forestArb, fc.integer({ min: 1, max: 4 })], { numRuns: 60 })(
    'the first bulk holds exactly the roots near the view',
    (forest, nodesPerFrame) => {
      const graph = buildGraphFromForestV2(forest);
      const roots = graph.getRootIds();
      fc.pre(graph.getAllNodes().size > nodesPerFrame && roots.length > 1);
      const serializer = new DeltaSerializerV2(graph, new LocalScene(graph));
      const focusRoot = roots[0]!;
      serializer.setSceneStreamFocus(() => [focusRoot], nodesPerFrame);
      const pool = new DecodedPoolV2();
      applyDeltaV2ToPool(pool, serializer.serializeBulk());
      const emittedRoots = pool
        .childrenOf(0)
        .map(
          (interned) =>
            roots.find((id) => serializer.internedId(id) === interned) ?? null,
        );
      expect(emittedRoots).toEqual([focusRoot]);
      expect(serializer.hasDeferredScene()).toBe(true);
      serializer.dispose();
    },
  );
});
