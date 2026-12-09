/**
 * A landing converges on the mirror a one-shot insert gives.
 *
 * Invariant — for any scene, any large arrival (on the page root or inside a
 * plain frame, with or without an explicit scope) and any edits made while it
 * is staged (moves, removals, reparenting into and out of the landing, its
 * roots removed as an undo would): every frame's mirror is wire-legal and
 * shows no staged node, and once every landing settled the mirror equals one
 * whole bulk of the final graph, and the spatial index (whose boxes a landing
 * prepares ahead of its reveal) equals one built from the final graph — also
 * when the edits land after the boxes were prepared, while the reveal is held.
 */
import { afterAll, describe, expect } from 'vitest';
import { it, fc } from '@fast-check/vitest';
import {
  LocalScene,
  type ComponentIndexReader,
  type SceneGraph,
} from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import {
  SpatialIndex,
  getNodeRotatedVisualBounds,
} from '@repo/engine/geometry';
import { createTestComponentIndex } from '@repo/engine/testing';
import type { SharedEngineContext } from '../../../../src/core/EnginePlugin';
import { SpatialIndexSystem } from '../../../../src/systems/SpatialIndexSystem';
import type { DirtyFlags } from '../../../../src/types';
import type { LandingHandle } from '../../../../src/core/arrivalStaging/types';
import {
  addForestV2,
  buildGraphFromForestV2,
  nodeForestV2Arb,
} from '../../../render-core/delta/invariants/_arbitraries';
import {
  canonicalDump,
  fullBulkDump,
} from '../../../render-core/delta/_poolDump';
import { createStagingHarness, type StagingHarness } from '../_stagingHarness';

type Edit =
  | { kind: 'move-x'; pick: number; x: number }
  | { kind: 'remove'; pick: number }
  | { kind: 'reparent'; pick: number; under: number }
  | { kind: 'undo-arrival' }
  | { kind: 'add-root' }
  | { kind: 'add-child'; pick: number }
  | { kind: 'rename'; pick: number };

const editArb: fc.Arbitrary<Edit> = fc.oneof(
  fc.record({
    kind: fc.constant('move-x' as const),
    pick: fc.nat(),
    x: fc.integer({ min: -500, max: 500 }),
  }),
  fc.record({ kind: fc.constant('remove' as const), pick: fc.nat() }),
  fc.record({
    kind: fc.constant('reparent' as const),
    pick: fc.nat(),
    under: fc.nat(),
  }),
  fc.record({ kind: fc.constant('undo-arrival' as const) }),
  fc.record({ kind: fc.constant('add-root' as const) }),
  fc.record({ kind: fc.constant('add-child' as const), pick: fc.nat() }),
  fc.record({ kind: fc.constant('rename' as const), pick: fc.nat() }),
);

const arrivalForestArb = fc
  .array(nodeForestV2Arb, { minLength: 1, maxLength: 3 })
  .map((forests) => forests.flat())
  .filter((forest) => forest.length > 0);

function canHold(graph: SceneGraph, parentId: string, id: string): boolean {
  if (parentId === id) return false;
  if (graph.getNode(parentId)?.components.children === undefined) return false;
  return !graph.getAncestors(parentId).some((n) => n.id === id);
}

function applyEdit(graph: SceneGraph, edit: Edit, arrivals: string[]): void {
  if (edit.kind === 'add-root') {
    graph.addNode(
      createNode('rect', { transform: { x: 1, y: 2, width: 10, height: 10 } }),
    );
    return;
  }
  if (edit.kind === 'undo-arrival') {
    for (const id of arrivals) if (graph.getNode(id)) graph.removeNode(id);
    return;
  }
  const ids = [...graph.getAllNodes().keys()];
  if (ids.length === 0) return;
  const id = ids[edit.pick % ids.length]!;
  if (edit.kind === 'add-child') {
    const holders = ids.filter(
      (candidate) => graph.getNode(candidate)?.components.children,
    );
    if (holders.length === 0) return;
    graph.addNode(
      createNode('rect', { transform: { x: 3, y: 4, width: 7, height: 5 } }),
      holders[edit.pick % holders.length]!,
    );
  } else if (edit.kind === 'rename') {
    graph.updateNode(id, { name: `Renamed ${edit.pick}` });
  } else if (edit.kind === 'move-x') {
    graph.updateComponent(id, 'transform', { x: edit.x });
  } else if (edit.kind === 'remove') {
    graph.removeNode(id);
  } else {
    const parentId = ids[edit.under % ids.length]!;
    if (canHold(graph, parentId, id)) graph.moveNode(id, parentId);
  }
}

/**
 * A spatial index kept by the system. With a harness it follows the frames
 * the harness runs (landings prepared and revealed); without one it is built
 * once from the graph as it stands.
 */
function spatialConsumer(graph: SceneGraph) {
  const spatialIndex = new SpatialIndex();
  const context = {
    state: {
      getGraph: () => graph,
      getActivePageId: () => 'page',
      getComponentIndex: () =>
        createTestComponentIndex(
          graph,
          'page',
        ) as unknown as ComponentIndexReader,
    },
    localScene: new LocalScene(graph),
    spatialIndex,
    insertionIndex: new SpatialIndex(),
    insertionIndexGraph: null,
    insertionIndexVersion: -1,
    dirtyTracker: { markNode: () => {} },
    requestRender: () => {},
  } as unknown as SharedEngineContext;
  const system = new SpatialIndexSystem();
  return {
    spatialIndex,
    system,
    onSystems: (flags: DirtyFlags) => system.update(flags),
    init(harness?: StagingHarness) {
      if (harness) context.staging = harness.staging;
      system.init(context);
    },
  };
}

/** The live index answers every node's box as one built from `graph` does. */
function expectSpatialIndexOf(graph: SceneGraph, live: SpatialIndex): void {
  const reference = spatialConsumer(graph);
  reference.init();
  expect(live.size).toBe(reference.spatialIndex.size);
  for (const id of graph.getAllNodes().keys()) {
    expect(live.has(id)).toBe(reference.spatialIndex.has(id));
    const box = getNodeRotatedVisualBounds(graph, id);
    const probes = [
      box,
      {
        x: box.x + box.width / 2,
        y: box.y + box.height / 2,
        width: 0,
        height: 0,
      },
    ];
    for (const probe of probes)
      expect(new Set(live.search(probe))).toEqual(
        new Set(reference.spatialIndex.search(probe)),
      );
  }
  reference.system.destroy();
}

/** Runs in which a staged root was on the wire, hidden: the property bites. */
let hiddenOnWire = 0;

/** Every mirrored node hangs off the root or a mirrored parent; no staged node shows. */
function expectFrameInvariants(harness: StagingHarness): void {
  const { pool, serializer, staging, graph } = harness;
  const hiddenRoots = new Set<number>();
  for (const root of staging.stagedRoots()) {
    const interned = serializer.internedId(root);
    if (interned === undefined) continue;
    const shape = pool.get(interned);
    if (shape === undefined) continue;
    expect(shape.visible).toBe(false);
    hiddenRoots.add(interned);
    hiddenOnWire += 1;
  }
  for (const id of graph.getAllNodes().keys()) {
    const interned = serializer.internedId(id);
    if (interned === undefined) continue;
    const shape = pool.get(interned);
    if (shape === undefined) continue;
    expect(shape.parent === 0 || pool.get(shape.parent) !== undefined).toBe(
      true,
    );
    if (!staging.isStaged(id)) continue;
    // A staged node on the wire sits under its landing's hidden root.
    let cursor: number | undefined = interned;
    while (cursor !== undefined && cursor !== 0 && !hiddenRoots.has(cursor))
      cursor = pool.get(cursor)?.parent;
    expect(cursor !== undefined && hiddenRoots.has(cursor)).toBe(true);
  }
}

describe('arrival staging', () => {
  afterAll(() => {
    expect(hiddenOnWire).toBeGreaterThan(0);
  });

  it.prop(
    [
      nodeForestV2Arb,
      arrivalForestArb,
      fc.nat(),
      fc.boolean(),
      fc.integer({ min: 0, max: 4 }),
      fc.integer({ min: 1, max: 6 }),
      fc.array(fc.array(editArb, { maxLength: 3 }), { maxLength: 8 }),
    ],
    { numRuns: 200 },
  )(
    'a landing converges on a one-shot insert, edits included',
    (
      scene,
      arrival,
      parentPick,
      explicit,
      endAfter,
      sliceNodes,
      editsPerFrame,
    ) => {
      const graph = buildGraphFromForestV2(scene);
      const spatial = spatialConsumer(graph);
      const harness = createStagingHarness(graph, {
        threshold: 3,
        sliceNodes,
        onSystems: spatial.onSystems,
      });
      spatial.init(harness);
      // On the page root, or inside an existing plain frame.
      const frames = [...graph.getAllNodes().values()].filter(
        (node) => node.type === 'frame',
      );
      const parentId =
        frames.length === 0 || parentPick % 2 === 0
          ? null
          : frames[parentPick % frames.length]!.id;
      let scope: LandingHandle | null = explicit
        ? harness.staging.beginLanding({ pageId: 'page' })
        : null;
      const arrivals = addForestV2(graph, arrival, parentId);
      scope?.claim(arrivals);
      for (let frame = 0; frame < editsPerFrame.length + 1; frame += 1) {
        if (scope && frame >= endAfter) {
          scope.end();
          scope = null;
        }
        for (const edit of editsPerFrame[frame] ?? [])
          applyEdit(graph, edit, arrivals);
        harness.frame();
        expectFrameInvariants(harness);
      }
      scope?.end();
      harness.settle();
      expectFrameInvariants(harness);
      expect(harness.staging.hasLandings()).toBe(false);
      expect(canonicalDump(harness.pool, harness.serializer, graph)).toEqual(
        fullBulkDump(graph),
      );
      expectSpatialIndexOf(graph, spatial.spatialIndex);
      spatial.system.destroy();
      harness.dispose();
    },
    30_000,
  );

  it.prop(
    [
      nodeForestV2Arb,
      arrivalForestArb,
      fc.array(fc.array(editArb, { maxLength: 3 }), { maxLength: 6 }),
    ],
    { numRuns: 150 },
  )(
    'a held landing edited after its boxes were prepared indexes as it stands',
    async (scene, arrival, editsPerFrame) => {
      const graph = buildGraphFromForestV2(scene);
      const spatial = spatialConsumer(graph);
      const harness = createStagingHarness(graph, {
        threshold: 3,
        sliceNodes: 4,
        onSystems: spatial.onSystems,
      });
      spatial.init(harness);
      const scope = harness.staging.beginLanding({
        pageId: 'page',
        holdReveal: true,
      });
      const arrivals = addForestV2(graph, arrival, null);
      scope.claim(arrivals);
      harness.frame();
      scope.end();
      let ready: boolean | null = null;
      scope.ready.then((value) => (ready = value));
      for (let i = 0; i < 200 && ready === null; i += 1) {
        harness.frame();
        await Promise.resolve();
      }
      for (const edits of editsPerFrame) {
        for (const edit of edits) applyEdit(graph, edit, arrivals);
        harness.frame();
        expectFrameInvariants(harness);
      }
      scope.release();
      harness.settle();
      expect(harness.staging.hasLandings()).toBe(false);
      expectSpatialIndexOf(graph, spatial.spatialIndex);
      spatial.system.destroy();
      harness.dispose();
    },
    30_000,
  );
});
