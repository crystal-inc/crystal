# Atomic Live-Edit Publication Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make one pointer move over any number of selected nodes produce one atomic live-edit publication and one downstream batch wake while preserving exact preview, transform-space, commit, undo, collaboration, and chrome semantics.

**Architecture:** Keep the generic `LiveEditSession` lifecycle unchanged and specialize `NodeLiveEditProjection` on `readonly NodeLiveEditIntent[]`. Public single preview wraps one intent; public batch preview validates and submits the whole array once. The projection merges duplicate IDs into temporary state, applies all LocalScene mutations inside its existing owner batch, and publishes one authored snapshot plus at most one local presence snapshot only after all validation succeeds. Drag call sites collect their overrides and call `previewBatch` once per routed pointer move.

**Tech Stack:** TypeScript 5, Vitest, fast-check, renderer interaction tests, existing `OwnedLocalScene.batch`, Stage 0B trace metrics and replay gates.

**Spec:** [`../specs/2026-08-25-canvas-performance-recovery-design.md`](../specs/2026-08-25-canvas-performance-recovery-design.md)

## Global Constraints

- Stages 0A and 0B must be complete first so publication/wake counts and latency are trustworthy.
- Do not debounce, coalesce across pointer moves, or skip input samples. The optimization boundary is one already-routed pointer move.
- Preserve array-order merge semantics for duplicate node IDs.
- A validation error leaves overrides, transform spaces, LocalScene, authored presence, and local presence exactly as they were before the batch.
- Authored presence publishes exactly once per successful non-empty batch. Local presence publishes at most once. LocalScene emits at most one owner `batch` change.
- Mixed presence-routed and LocalScene-routed keys remain valid in one batch.
- Same-frame content and chrome observe the same completed batch; no intermediate snapshot is externally visible.
- Production behavior must not depend on profiler mode.
- Preserve unrelated changes in the dirty worktree. Stage and commit only files listed by the current task.

---

### Task 1: Make the node projection consume an atomic readonly batch

**Files:**

- Modify: `packages/renderer/src/interactions/NodeLiveEditSession.ts`
- Modify: `packages/renderer/__tests__/interactions/NodeLiveEditSession.test.ts`

**Interfaces:**

- Consumes: `LiveEditSession<TIntent,...>` and `OwnedLocalScene.batch`.
- Produces: one atomic `NodeLiveEditProjection.preview(owner, intents)` transition.

- [ ] Extend `FakePresence` with `setLocalPresenceCalls`, authored-projection subscription count, and snapshots; subscribe to the owning `LocalScene` in the fixture. Add a failing 1,000-intent test:

```ts
session.previewBatch(intents);

expect(authoredSnapshots).toHaveLength(1);
expect(presence.setLocalPresenceCalls).toHaveLength(1);
expect(localSceneChanges).toEqual([
  expect.objectContaining({ kind: 'batch', affectedIds: expectedLocalIds }),
]);
expect(getActiveAuthoredEditProjection(presence)?.overrides.size).toBe(1_000);
```

- [ ] Run `pnpm --filter=@repo/renderer test -- NodeLiveEditSession.test.ts`; confirm current code emits one publication per intent.
- [ ] Change only the node specialization's generic type to `readonly NodeLiveEditIntent[]`:

```ts
class NodeLiveEditProjection implements LiveEditProjection<
  readonly NodeLiveEditIntent[],
  undefined,
  SceneGraphLike,
  NodeCommitPlan,
  SceneGraphLike
> {}
```

- [ ] Implement a pure `preparePreviewBatch(currentOverrides, currentSpaces, intents)` that validates every transform-space transition and returns new maps plus presence/local operation lists. It must not mutate projection or external state.
- [ ] In `preview`, commit the prepared maps, execute all LocalScene overrides inside one `this.localScene.batch(() => ...)`, then publish one authored snapshot and at most one local presence snapshot. Preserve first-insertion node order while later duplicate IDs merge over earlier patches.
- [ ] Ensure single `preview(intent)` calls `session.preview([intent])`; ensure `previewBatch([])` is a semantic no-op with no publications or wakes.
- [ ] Apply the already validated LocalScene operation list before either presence publication. The production `OwnedLocalScene` capability is non-throwing for valid, active-owner overrides; keep owner-lifecycle failures outside the semantic-validation contract.
- [ ] Run the focused tests and `pnpm --filter=@repo/renderer check-types`.
- [ ] Commit only Task 1 files: `perf(canvas): publish node previews atomically`.

### Task 2: Prove batch semantics against the repeated-preview oracle

**Files:**

- Create: `packages/renderer/__tests__/interactions/NodeLiveEditSession.invariants.test.ts`
- Modify: `packages/renderer/__tests__/interactions/NodeLiveEditSession.test.ts`

**Interfaces:**

- Consumes: public `NodeLiveEditSession.preview` and `previewBatch`.
- Produces: generated semantic-equivalence and atomic-failure proof.

- [ ] Write a slow test oracle that applies the generated intents to plain maps in array order and routes keys with the existing rule (`transform` to presence, other keys to LocalScene unless the overlay is forced).
- [ ] Add fast-check generators for 0–100 intents, repeated IDs, partial appearance/transform patches, world/local spaces, and forced/mixed backends.

```ts
fc.assert(
  fc.property(intentBatchArbitrary, (intents) => {
    const expected = applyRepeatedPreviewOracle(intents);
    const actual = runOneAtomicBatch(intents);
    expect(actual.finalOverrides).toEqual(expected.finalOverrides);
    expect(actual.localNodes).toEqual(expected.localNodes);
  }),
);
```

- [ ] Run the invariant test and confirm the batch implementation is not yet covered for duplicate/mixed generated cases.
- [ ] Assert final authored/local projections, node order, effective transforms, and effective LocalScene components equal the oracle. Compare only final state; intermediate oracle publications are deliberately not part of the new contract.
- [ ] Generate one invalid intent at every position in otherwise valid batches and assert zero observable change from the pre-batch snapshot.
- [ ] Re-run existing begin, commit, cancel, rejecting commit, newer-presence ownership, local transform, and seed-frame tests unchanged.
- [ ] Run `pnpm --filter=@repo/renderer test -- NodeLiveEditSession` three times with the same seed; confirm deterministic results.
- [ ] Commit only Task 2 files: `test(canvas): prove atomic live-edit equivalence`.

### Task 3: Publish one drag batch per pointer move

**Files:**

- Modify: `packages/renderer/src/interactions/gestures/NodeDragInteraction/_NodeDragInteraction.ts`
- Modify: `packages/renderer/__tests__/interactions/NodeDragInteraction.test.ts`
- Create: `packages/renderer/__tests__/render-core/wireInputAndWakeSources.test.ts`

**Interfaces:**

- Consumes: `collectOverrides()` and `NodeLiveEditSession.previewBatch`.
- Produces: one gesture transition and wake per routed drag move.

- [ ] Add a failing integration test with 1,000 selected nodes and one pointer move. Spy at the public session boundary and the presence wake subscription:

```ts
expect(previewBatch).toHaveBeenCalledTimes(1);
expect(preview).not.toHaveBeenCalled();
expect(previewBatch).toHaveBeenCalledWith(
  expect.arrayContaining([
    expect.objectContaining({ kind: 'node', id: primaryId }),
  ]),
);
expect(wakes.filter((source) => source === 'presence')).toHaveLength(1);
```

- [ ] Run the focused drag test; confirm `publishPresence` currently invokes `preview` inside a loop.
- [ ] Change `publishPresence` to materialize the collected map once and call:

```ts
ms.gesture.previewBatch(
  [...overrides].map(([id, patch]) => ({ kind: 'node', id, patch })),
);
```

- [ ] Preserve the current stable map order: primary, secondary selection, then displaced auto-layout siblings. Do not sort or remove duplicate resolution performed earlier by `Map`.
- [ ] Add pointer-move integration cases for one node, 100 nodes, 1,000 nodes, alt duplication, auto-layout sibling reflow, snap correction, axis lock, parent changes, cancel, and pointer loss.
- [ ] Assert content overrides and selection/snap chrome are derived from the same batch revision at each sampled move.
- [ ] Run `pnpm --filter=@repo/renderer test -- NodeDragInteraction wireInputAndWakeSources` and renderer type checking.
- [ ] Commit only Task 3 files: `perf(canvas): batch drag previews per pointer move`.

### Task 4: Emit aggregate batch evidence and enforce scaling gates

**Files:**

- Create: `packages/renderer/src/interactions/liveEditBatchMetrics.ts`
- Create: `packages/renderer/__tests__/interactions/liveEditBatchMetrics.test.ts`
- Modify: `packages/renderer/src/interactions/NodeLiveEditSession.ts`
- Modify: `packages/renderer/src/render-core/readback/renderCoreFrameMetrics.ts`
- Modify: `packages/renderer/src/render-core/trace/CanvasTraceRecorder.ts`
- Create: `packages/client/product/__tests__/editor/bench/largeSelectionLiveEdit.bench.test.ts`
- Modify: `package.json`

**Interfaces:**

- Consumes: one completed preview batch and the Stage 0B live-edit metric IDs.
- Produces: one aggregate trace observation per pointer move and structural/reference benchmark results.

- [ ] Add a failing metrics test that records selection size, intent count, authored publications, local publications, wakes, route duration, gesture identity, and one evidence ref without node IDs.
- [ ] Implement an injected DEV-only `LiveEditBatchMetricsSink`; keep the production default as a direct no-op. Emit after successful publication only.
- [ ] Add one bounded trace record per batch at the cataloged live-edit site. Do not emit per intent and do not serialize the override map.
- [ ] Build the benchmark through the existing product scene builder and production drag interaction for 1, 100, and 1,000 selected nodes. Each observation uses a fresh graph/session and validates semantic state before reading timing.
- [ ] Gate ordinary CI structurally: one authored publication, at most one local publication, one relevant wake, one aggregate trace record, and semantic-oracle equality per pointer move for all three sizes.
- [ ] Report same-run 100/1 and 1,000/1 routing ratios in ordinary CI without a machine-independent absolute cutoff. On the qualified reference Mac additionally require route p95 `<= 16.7 ms` and no frame `> 100 ms`.
- [ ] Add `canvas:bench:live-edit` to root scripts and make output stable JSON containing environment qualification and raw per-size samples.
- [ ] Run the focused metrics test, drag suite, `pnpm canvas:bench:live-edit`, `pnpm profiler:test:recovery`, and the replay parity gate.
- [ ] Commit only Task 4 files: `test(canvas): gate atomic live-edit scaling`.
