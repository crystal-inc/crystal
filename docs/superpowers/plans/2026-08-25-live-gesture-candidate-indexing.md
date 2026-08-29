# Live-Gesture Candidate Indexing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Find nodes carried by a large rigid drag with one existing committed-index query per overridden root and local candidate filtering, while preserving exact pointing results and the current slow path for unproven gesture transforms.

**Architecture:** Keep the existing `UnindexedNodeSearch(rect) -> ids` seam and do not build a second index. `drawnScene` passes the committed graph, projected graph, current presence frame, and existing `SpatialIndex` into a gesture-search factory. For each top-level rigid drag override, the factory computes one committed-to-live translation and its inverse. Each search inverse-maps the live query, searches the committed index once, retains candidates governed by that nearest override root, verifies their live bounds, and deduplicates. Resize, reparent, singular, or otherwise non-rigid cases dispatch to the retained linear oracle.

**Tech Stack:** TypeScript 5, Vitest, fast-check, RBush-backed existing `SpatialIndex`, renderer hit-test integration and Stage 0B interaction metrics.

**Spec:** [`../specs/2026-08-25-canvas-performance-recovery-design.md`](../specs/2026-08-25-canvas-performance-recovery-design.md)

## Global Constraints

- Stages 0A–3 must be complete first.
- Keep `UnindexedNodeSearch` unchanged so `hitTestGrab` and its narrow phase do not gain a second semantic path.
- Do not create or incrementally maintain another spatial index.
- The fast path is valid only for proven rigid translation. Resize, rotate/scale box overrides, reparent, creation, singular, or ambiguous ownership use the slow oracle.
- A node belongs to the nearest overridden ancestor root and is returned at most once.
- Candidate generation may over-admit locally, but the unchanged exact hit-test remains authoritative; it may never under-admit a moved hit.
- Idle behavior remains structurally identical: `undefined` search and no extra index query/branch inside the idle narrow path.
- Hidden, locked, inert, masks, slices, selected boxes, per-parent selection, z-order, and ancestor-wins semantics remain in existing hit-test code.
- Preserve unrelated changes in the dirty worktree. Stage and commit only files listed by the current task.

---

### Task 1: Represent and validate rigid override-root mappings

**Files:**

- Create: `packages/renderer/src/rendering/helpers/liveGestureRootMappings.ts`
- Create: `packages/renderer/__tests__/rendering/helpers/liveGestureRootMappings.test.ts`
- Create: `packages/renderer/__tests__/rendering/helpers/liveGestureRootMappings.invariants.test.ts`
- Modify: `packages/renderer/src/rendering/helpers/liveGestureCandidates.ts`

**Interfaces:**

- Consumes: committed graph, drawn graph, `GesturePresence`.
- Produces: immutable rigid root mappings or an explicit slow-path reason.

- [ ] Add failing examples for one dragged root, selected siblings, nested overridden ancestor/descendant, deleted root, affine committed parent, resize, local transform, reparent-like topology mismatch, and singular matrices.

```ts
export interface RigidGestureRootMapping {
  readonly rootId: string;
  readonly committedToLive: Affine2D;
  readonly liveToCommitted: Affine2D;
}

export type LiveGestureMappingPlan =
  | { readonly kind: 'none' }
  | { readonly kind: 'rigid'; readonly roots: readonly RigidGestureRootMapping[] }
  | { readonly kind: 'slow'; readonly reason: LiveGestureSlowReason };
```

- [ ] Run `pnpm --filter=@repo/renderer test -- liveGestureRootMappings`; confirm the mapping planner is absent.
- [ ] Select top-level override roots by removing an overridden ID whose committed ancestor is also overridden. Cache nearest-root ownership lazily by candidate ID; do not enumerate descendants while planning.
- [ ] Compute committed and drawn world affines with separate `WorldTransformCache` instances and compose `drawn * inverse(committed)`. Accept the fast path only when the linear part is identity within the geometry layer's established affine tolerance and translation is finite.
- [ ] Require `presence.kind === 'drag'`, unchanged topology/parent chain, and an invertible committed affine. Return a named slow reason on every failed precondition.
- [ ] Add fast-check properties over nested affine parents and finite translations: mapping committed corners forward equals drawn corners; inverse mapping round-trips; nearest overridden ancestor ownership is unique; input override-map order does not affect roots.
- [ ] Run both tests and renderer type checking.
- [ ] Commit only Task 1 files: `feat(canvas): derive rigid gesture root mappings`.

### Task 2: Query the committed index through inverse root mappings

**Files:**

- Modify: `packages/renderer/src/rendering/helpers/liveGestureCandidates.ts`
- Modify: `packages/renderer/src/rendering/helpers/presenceSceneGraph.ts`
- Modify: `packages/renderer/src/interactions/handlers/SelectionHandler.ts`
- Modify: `packages/renderer/src/interactions/gestures/NodeDragInteraction/_NodeDragInteraction.ts`
- Modify: `packages/renderer/__tests__/rendering/helpers/liveGestureCandidates.test.ts`
- Create: `packages/renderer/__tests__/rendering/helpers/liveGestureCandidates.invariants.test.ts`

**Interfaces:**

- Consumes: existing committed `SpatialIndex`, rigid root mappings, unchanged drawn graph.
- Produces: fast `UnindexedNodeSearch` with one index query per root.

- [ ] Add a failing test with a 1,000-descendant frame. Spy on `SpatialIndex.search`, `graph.getDescendants`, and live-bound calculations:

```ts
const search = liveGestureCandidates({
  committedGraph,
  drawnGraph,
  presence,
  spatialIndex,
});

expect(new Set(search!(liveRect))).toEqual(expectedIds);
expect(spatialIndex.search).toHaveBeenCalledTimes(1);
expect(committedGraph.getDescendants).not.toHaveBeenCalled();
expect(liveBoundsReads).toBeLessThanOrEqual(localCandidates.length);
```

- [ ] Run the focused candidate test; confirm the current factory expands and scans the complete moved subtree.
- [ ] Change `liveGestureCandidates` to accept an options object with committed/drawn graphs and the existing index. Preserve `undefined` when no gesture/overrides exist.
- [ ] For each rigid root, translate the live query rectangle through `liveToCommitted` and call `spatialIndex.search` once. Because the proven mapping is a translation, rectangle mapping remains exact; reject other affine linear parts before this point.
- [ ] Filter returned IDs by cached nearest overridden ancestor, then intersect `getNodeRotatedVisualBounds(drawnGraph, id)` with the original live rect. Deduplicate IDs across roots while preserving root order and index result order.
- [ ] Keep the current descendant-expanding linear scan as `slowLiveGestureCandidates` and dispatch to it only for `plan.kind === 'slow'`.
- [ ] Change `drawnScene` to receive the existing `SpatialIndex` and create the graph/search from one presence snapshot. Update SelectionHandler and NodeDragInteraction callers.
- [ ] Add fast-check equivalence between fast and slow candidate sets across generated trees, translations, query rectangles, nested selected roots, and deleted IDs.
- [ ] Run focused helper tests, SelectionHandler tests, NodeDragInteraction tests, and renderer type checking.
- [ ] Commit only Task 2 files: `perf(canvas): inverse-query moved gesture roots`.

### Task 3: Prove exact pointing equivalence at every mid-gesture step

**Files:**

- Create: `packages/renderer/__tests__/interactions/liveGesturePointingParity.test.ts`
- Modify: `packages/renderer/__tests__/interactions/hitTestGrab.test.ts`
- Modify: `packages/renderer/__tests__/interactions/NodeDragInteraction.test.ts`
- Modify: `packages/renderer/__tests__/interactions/SelectionHandler.test.ts`

**Interfaces:**

- Consumes: fast and slow `UnindexedNodeSearch` implementations passed into unchanged `hitTestGrab`/selection flows.
- Produces: exact click/hover/marquee/selection target parity.

- [ ] Build a dual-run harness that applies the same presence sequence and pointer samples to fast and slow candidate providers, then compares the final scene target, raw deepest hit, hover, and selection mutation after every sample.
- [ ] Add failing scripts for plain body hits, padded-outline hits, rotated/path/slice nodes, hidden/locked/inert nodes, masks, overlapping z-order, ancestor-wins, selected-box drag, marquee, drill-in, per-parent selection, alt duplicate, and a moved container whose child leaves the committed footprint.
- [ ] Sample start, quarter, half, three-quarter, and end translations plus pointer points around both old and live footprints. The fast path must be correct before commit, not only after the spatial index updates.
- [ ] Assert resize/rotate/reparent scripts choose the slow path and still match exact results.
- [ ] Assert no-gesture runs return the original graph object, `unindexed === undefined`, and perform no additional spatial-index query.
- [ ] Run `pnpm --filter=@repo/renderer test -- liveGesturePointingParity hitTestGrab NodeDragInteraction SelectionHandler`.
- [ ] Commit only Task 3 files: `test(canvas): prove indexed live pointing parity`.

### Task 4: Emit candidate-work evidence and gate large-container scaling

**Files:**

- Modify: `packages/renderer/src/interactions/interactionCost.ts`
- Modify: `packages/renderer/src/rendering/helpers/liveGestureCandidates.ts`
- Modify: `packages/renderer/src/render-core/readback/renderCoreFrameMetrics.ts`
- Create: `packages/renderer/__tests__/render-core/readback/renderCoreFrameMetrics.test.ts`
- Create: `packages/client/product/__tests__/editor/bench/liveGestureCandidates.bench.test.ts`
- Modify: `packages/renderer/src/render-core/trace/CanvasTraceRecorder.ts`
- Modify: `package.json`

**Interfaces:**

- Consumes: planner kind, root/query/candidate/live-bound counts, Stage 0B interaction metrics.
- Produces: aggregate per-event evidence and structural/reference performance gates.

- [ ] Add failing counters for `gestureCandidateMode`, override roots, committed index queries, committed candidates, live bounds checked, subtree nodes scanned, and final unindexed candidates.
- [ ] Record counters in the existing per-pointer interaction-cost aggregation. Do not add a trace record per candidate/root; emit one aggregate interaction record per routed event.
- [ ] Build benchmark scenes with one moved node and one moved container containing 100, 400, and 1,000 descendants. Match local candidate density by querying equivalent sparse/dense regions.
- [ ] Before timing, assert fast/slow candidate and exact hit results equal for every query. For rigid drag assert index queries equal override-root count and subtree scan count is zero.
- [ ] In ordinary CI gate those structural counts and report same-run large-container/one-node ratios. On the qualified reference Mac require large-container p95 `<= 1.25x` the one-node control at matched local candidate density.
- [ ] Keep fallback observations separate; do not combine resize/reparent slow-path timings with rigid-drag SLOs.
- [ ] Add `canvas:bench:live-gesture-index` to root scripts and run helper/property/parity tests, benchmark, profiler recovery analysis, and replay parity.
- [ ] Commit only Task 4 files: `test(canvas): gate indexed live gesture candidates`.
