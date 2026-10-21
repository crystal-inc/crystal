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
import {
  DecodedPoolV2,
  applyDeltaV2ToPool,
  dumpPoolJsonV2,
} from '../_deltaDecodeV2';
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

/** Rewrite a pool dump's interned ids to node ids (`0` stays the root). */
function canonicalDump(
  pool: DecodedPoolV2,
  serializer: DeltaSerializerV2,
  graph: SceneGraph,
): unknown {
  const nodeIdOf = new Map<number, string>([[0, 'root']]);
  for (const id of graph.getAllNodes().keys()) {
    const interned = serializer.internedId(id);
    if (interned !== undefined) nodeIdOf.set(interned, id);
  }
  const name = (id: number | null): string | null =>
    id === null ? null : (nodeIdOf.get(id) ?? `unknown:${id}`);
  const dump = JSON.parse(dumpPoolJsonV2(pool)) as {
    roots: number[];
    shapes: (Record<string, unknown> & {
      id: number;
      parent: number;
      children: number[];
      instance_variant: number | null;
    })[];
  };
  const shapes = dump.shapes
    .map((shape) => ({
      ...shape,
      id: name(shape.id),
      parent: name(shape.parent),
      children: shape.children.map(name),
      instance_variant: name(shape.instance_variant),
    }))
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  return renumberResourceIds({ roots: dump.roots.map(name), shapes });
}

/**
 * Asset and font ids are interned on first sight and never reset, so the two
 * serializers number them in different orders. Renumber both dumps by first
 * appearance in the same (node-id sorted) traversal: equal dumps then mean the
 * same resources referenced in the same places.
 */
function renumberResourceIds(dump: unknown): unknown {
  const numbering = new Map<string, Map<unknown, number>>();
  const visit = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(visit);
    if (value === null || typeof value !== 'object') return value;
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value)) {
      if (key === 'asset_id' || key === 'font_id') {
        let ids = numbering.get(key);
        if (!ids) numbering.set(key, (ids = new Map()));
        if (!ids.has(inner)) ids.set(inner, ids.size + 1);
        out[key] = ids.get(inner);
      } else out[key] = visit(inner);
    }
    return out;
  };
  return visit(dump);
}

function fullBulkDump(graph: SceneGraph): unknown {
  const serializer = new DeltaSerializerV2(graph, new LocalScene(graph));
  const pool = new DecodedPoolV2();
  applyDeltaV2ToPool(pool, serializer.serializeBulk());
  const dump = canonicalDump(pool, serializer, graph);
  serializer.dispose();
  return dump;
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
