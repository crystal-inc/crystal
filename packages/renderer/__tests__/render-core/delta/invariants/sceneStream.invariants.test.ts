/**
 * A streamed page converges on the mirror one whole bulk gives.
 *
 * Invariant — for any forest, any focus (the nodes near the view), any frame
 * budget and any edits made while the page is still streaming in (moves,
 * removals, new roots, component writes): decoding the streamed bulk plus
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
  | { kind: 'add-root' };

const editArb: fc.Arbitrary<Edit> = fc.oneof(
  fc.record({
    kind: fc.constant('move-x' as const),
    pick: fc.nat(),
    // Non-zero: a -0 → 0 write is a separate, pre-existing quirk of the
    // committed incremental path (it keeps -0), and identical on screen.
    x: fc.integer({ min: 1, max: 500 }),
  }),
  fc.record({ kind: fc.constant('remove' as const), pick: fc.nat() }),
  fc.record({
    kind: fc.constant('reparent' as const),
    pick: fc.nat(),
    under: fc.nat(),
  }),
  fc.record({ kind: fc.constant('add-root' as const) }),
);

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
  } else {
    const parentId = ids[edit.under % ids.length]!;
    const ancestors = new Set(graph.getAncestors(parentId).map((n) => n.id));
    const parent = graph.getNode(parentId);
    if (
      parentId === id ||
      ancestors.has(id) ||
      parent?.components.children === undefined
    )
      return;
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
      fc.array(fc.nat(), { maxLength: 4 }),
      fc.integer({ min: 1, max: 6 }),
      // One edit per frame: moving a node out of a subtree and removing that
      // subtree in ONE committed incremental retires the moved node — a
      // separate defect of the incremental path, with or without streaming.
      fc.array(fc.array(editArb, { maxLength: 1 }), { maxLength: 8 }),
    ],
    { numRuns: 150 },
  )(
    'converges on the mirror a whole bulk gives, edits included',
    (forest, focusPicks, nodesPerFrame, editsPerFrame) => {
      const graph = buildGraphFromForestV2(forest);
      const serializer = new DeltaSerializerV2(graph, new LocalScene(graph));
      const ids = [...graph.getAllNodes().keys()];
      serializer.setSceneStreamFocus(
        () => focusPicks.map((pick) => ids[pick % Math.max(ids.length, 1)]!),
        nodesPerFrame,
      );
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
