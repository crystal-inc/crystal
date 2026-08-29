# Geometry Workset Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make geometry work proportional to the touched geometric neighborhood, skip non-geometric/no-op changes entirely, and preserve bit-for-bit final geometry against the authoritative full projection.

**Architecture:** Replace ambiguous optional invalidated IDs with an explicit `GeometryInvalidation` union built from `DirtyFlags.nodeTouches`. `GeometryWorkset.prepare` expands dependencies once, computes depth once per affected node, and publishes immutable stage-specific stable orders. Projection stages consume those prepared arrays and a bounded next-pass workset rather than rescanning/sorting a shared full set. The existing full projection remains the differential oracle. Container-size baselines are read only for relevant workset containers except on graph rebind.

**Tech Stack:** TypeScript 5, Vitest, fast-check, renderer geometry systems, Stage 0B aggregate metrics and benchmark gates.

**Spec:** [`../specs/2026-08-25-canvas-performance-recovery-design.md`](../specs/2026-08-25-canvas-performance-recovery-design.md)

## Global Constraints

- Stages 0A, 0B, and 1 must be complete first.
- `none` means no geometry projection. `full` is explicit and carries a reason. An empty touch map must never silently become full-scene work.
- Component-touch precision comes from `DirtyFlags.nodeTouches`; absence for a dirty node means full semantics for that node, not full-scene semantics.
- Dependencies expand only in the semantic direction required by a stage. Downward and upward closure are not interchangeable.
- Compute each affected node's depth at most once per projection attempt. No stage independently sorts the same workset.
- A patch can schedule another bounded pass for the patched IDs/components; it cannot silently widen the next pass to the full scene.
- Preserve deterministic ordering, max-pass non-convergence behavior, text creation properties, constraint tokens, LocalScene projection, and layout commit semantics.
- Full projection remains available as a test oracle until reference/replay validation is complete.
- Preserve unrelated changes in the dirty worktree. Stage and commit only files listed by the current task.

---

### Task 1: Make geometry invalidation explicit and skip irrelevant changes before all scene walks

**Files:**

- Modify: `packages/renderer/src/systems/sceneGeometry/types.ts`
- Create: `packages/renderer/src/systems/sceneGeometry/geometryInvalidation.ts`
- Create: `packages/renderer/__tests__/systems/geometryInvalidation.test.ts`
- Modify: `packages/renderer/src/systems/SceneGeometryProjection.ts`
- Modify: `packages/renderer/__tests__/systems/SceneGeometrySystem.frameStats.test.ts`
- Modify: `packages/renderer/__tests__/systems/SceneGeometryPipeline.test.ts`

**Interfaces:**

- Consumes: `DirtyFlags`, graph rebind/version state, editing state.
- Produces: explicit `GeometryInvalidation` and a zero-work return path.

- [ ] Add failing unit cases for empty dirty flags, fills-only, effects-only, transform, text, children/layout, structural dirty without touches, `__all__`, editing-only, and graph rebind.

```ts
export type TouchedKeys = ReadonlySet<keyof NodeComponents> | 'all';

export type GeometryInvalidation =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'full';
      readonly reason: 'graph-rebind' | 'all-sentinel' | 'explicit-oracle';
    }
  | {
      readonly kind: 'touches';
      readonly nodes: ReadonlyMap<string, TouchedKeys>;
    };
```

- [ ] Run `pnpm --filter=@repo/renderer test -- geometryInvalidation SceneGeometrySystem.frameStats`; confirm fills-only version changes currently enter projection and empty IDs imply full invalidation.
- [ ] Implement `geometryInvalidationFromDirty(dirty, { graphRebound, editingNodeId })`. Maintain an explicit set of geometry-relevant component keys; include synthetic editing-node text invalidation without widening unrelated nodes.
- [ ] Replace `GeometryProjectionOptions.invalidatedIds` with required `invalidation`. Test-only callers requesting the old full behavior pass `{ kind: 'full', reason: 'explicit-oracle' }`.
- [ ] In `SceneGeometrySystem.update`, return with zero frame stats before `captureContainerSizes` when invalidation is `none`. Keep `version` synchronized so the same irrelevant graph version does not retrigger.
- [ ] On graph rebind and `__all__`, use explicit full invalidation. A dirty ID missing from `nodeTouches` becomes `'all'` for that node.
- [ ] Run the focused system/pipeline tests and renderer type checking.
- [ ] Commit only Task 1 files: `perf(geometry): skip non-geometric invalidations`.

### Task 2: Prepare one immutable dependency-aware `GeometryWorkset`

**Files:**

- Create: `packages/renderer/src/systems/sceneGeometry/GeometryWorkset.ts`
- Create: `packages/renderer/src/systems/sceneGeometry/geometryDependencies.ts`
- Create: `packages/renderer/src/systems/sceneGeometry/fullGeometryOracle.ts`
- Create: `packages/renderer/__tests__/systems/GeometryWorkset.test.ts`
- Modify: `packages/renderer/src/systems/sceneGeometry/types.ts`
- Modify: `packages/renderer/src/systems/sceneGeometry/readPlan.ts`

**Interfaces:**

- Consumes: `GeometryReadView`, `GeometryInvalidation`, stable ID comparator.
- Produces: affected set, single depth map, top-down/bottom-up orders, stage-specific orders and reason counters.

- [ ] Add failing table tests that pin dependency propagation for the five production stages: `text-intrinsic`, `auto-layout`, `group-resize`, `constraints`, and `auto-fit`.

```ts
export type GeometryStageName =
  | 'text-intrinsic'
  | 'auto-layout'
  | 'group-resize'
  | 'constraints'
  | 'auto-fit';

export interface GeometryWorkset {
  readonly kind: 'none' | 'work';
  readonly affectedIds: ReadonlySet<string>;
  readonly depthById: ReadonlyMap<string, number>;
  readonly topDownIds: readonly string[];
  readonly bottomUpIds: readonly string[];
  readonly idsByStage: ReadonlyMap<GeometryStageName, readonly string[]>;
  readonly reasonsByStage: ReadonlyMap<GeometryStageName, GeometryWorkReasonCounts>;
}
```

- [ ] Run `pnpm --filter=@repo/renderer test -- GeometryWorkset.test.ts`; confirm the workset does not exist.
- [ ] Encode dependency rules as data plus named expansion functions, not conditionals scattered through stages. At minimum cover: text intrinsic ownership, auto-layout parent/participating children, boxless group descendants, constraining container/children, and auto-fit ancestors/direct children.
- [ ] Traverse each needed ancestor/descendant edge once per prepare call, deduplicate by nearest semantic seed, and ignore missing/cyclic IDs safely while preserving deterministic diagnostics.
- [ ] Compute depth during dependency traversal and cache it in `depthById`; stable sort each direction once using depth plus `environment.compareCodeUnits`.
- [ ] Derive every stage list by filtering the prepared direction, never by calling `geometryDepth` during comparison. Freeze returned maps, sets, and arrays.
- [ ] Instrument a test-only counter seam and assert `depthComputations <= affectedIds.size`, two global sorts per workset, and zero sorts for `none`.
- [ ] Remove `collectGeometryInvalidation` and limit `orderedGeometryIds` to the full-oracle helper so production imports cannot call them.
- [ ] Run the focused tests and renderer type checking.
- [ ] Commit only Task 2 files: `feat(geometry): prepare dependency-aware worksets`.

### Task 3: Make all stages consume prepared orders and bounded subsequent passes

**Files:**

- Modify: `packages/renderer/src/systems/sceneGeometry/types.ts`
- Modify: `packages/renderer/src/systems/sceneGeometry/defaultStages.ts`
- Modify: `packages/renderer/src/systems/sceneGeometry/readPlan.ts`
- Modify: `packages/renderer/src/systems/SceneGeometryProjection.ts`
- Modify: `packages/renderer/__tests__/systems/SceneGeometryProjection.test.ts`
- Modify: `packages/renderer/__tests__/systems/SceneGeometrySystem.autoLayout.test.ts`
- Modify: `packages/renderer/__tests__/systems/SceneGeometrySystem.constraints.test.ts`
- Modify: `packages/renderer/__tests__/systems/SceneGeometrySystem.autoFit.test.ts`
- Modify: `packages/renderer/__tests__/systems/SceneGeometrySystem.text.test.ts`

**Interfaces:**

- Consumes: one initial `GeometryWorkset` and patches from each fixpoint pass.
- Produces: exact `SceneGeometryPlan`, bounded subsequent worksets, deterministic diagnostics.

- [ ] Add failing stage spies that throw if `geometryDepth`, `Array.prototype.sort`, or a full-root traversal occurs after `GeometryWorkset.prepare`. Assert each stage sees only its named `idsByStage` array.
- [ ] Replace `GeometryStageContext.affectedIds` with:

```ts
interface GeometryStageContext {
  readonly baseRead: GeometryReadView;
  readonly read: GeometryReadView;
  readonly workset: GeometryWorkset;
  readonly ids: readonly string[];
  // existing previousContainerSizes/environment/activeTextCreationProperties
}
```

- [ ] Update all five stages to iterate `context.ids`. Change `projectAutoLayout` to accept an already bottom-up ordered array and remove its independent sort/depth calls.
- [ ] Prepare previous-container sizes only for the workset's relevant constraint/auto-fit containers. Keep the full baseline initialization on rebind, then update only touched/patched containers after a local pass.
- [ ] After a pass changes patches, convert the actual patch component keys into a new `touches` invalidation and prepare the next bounded workset. Stop when the patch plan is equal; preserve the eight-pass maximum and deterministic changing-stage list.
- [ ] Keep read semantics authoritative: every pass reads `patchedGeometryRead(base, patches)`, and desired values equal to the base remove patches exactly as before.
- [ ] Add tests for stage-produced parent changes, child reflow refeed, constraint token coordination, active text creation, and a deliberate non-converging custom stage.
- [ ] Run the focused geometry suites and renderer type checking.
- [ ] Commit only Task 3 files: `perf(geometry): run stages on prepared worksets`.

### Task 4: Prove incremental/full geometry equivalence with generated trees

**Files:**

- Create: `packages/renderer/__tests__/systems/GeometryWorkset.invariants.test.ts`
- Modify: `packages/renderer/src/systems/sceneGeometry/fullGeometryOracle.ts`
- Modify: `packages/renderer/__tests__/systems/SceneGeometryProjection.test.ts`

**Interfaces:**

- Consumes: generated valid scene trees and touch sets.
- Produces: patch/final-state equivalence proof and a retained full oracle used only in tests/reference checks.

- [ ] Implement a generated-tree fixture with nested frames/groups, auto-layout modes, constraints, auto-fit, fixed and intrinsic text, stable IDs, and valid component combinations. Keep maximum size bounded for shrinking.
- [ ] Add a failing differential property:

```ts
fc.assert(
  fc.property(sceneAndTouches, ({ read, invalidation }) => {
    const incremental = projection.project(read, { invalidation });
    const full = projectFullGeometryOracle(read);
    expect(applyPlan(read, incremental.patches)).toEqual(
      applyPlan(read, full.patches),
    );
  }),
  { numRuns: 500 },
);
```

- [ ] Run the invariant test and record the first minimal dependency rule missed by the initial workset.
- [ ] Compare both final geometry and normalized patch sets. Normalize only map iteration representation; do not round numeric values or weaken equality.
- [ ] Add metamorphic properties: stable ID renaming preserves topology/result mapping; unrelated fill/effect changes produce no work; input map insertion order does not change output/diagnostics.
- [ ] Keep `projectFullGeometryOracle` out of the production export surface. It may use full traversal and independent ordering specifically as an independent oracle.
- [ ] Run the invariant test with the fixed seed in CI and a larger local run documented in the handoff.
- [ ] Commit only Task 4 files: `test(geometry): prove workset projection equivalence`.

### Task 5: Emit geometry work evidence and gate no-op/scaling behavior

**Files:**

- Modify: `packages/renderer/src/systems/sceneGeometry/types.ts`
- Modify: `packages/renderer/src/systems/SceneGeometryProjection.ts`
- Modify: `packages/renderer/__tests__/systems/SceneGeometrySystem.frameStats.test.ts`
- Create: `packages/client/product/__tests__/editor/bench/geometryWorkset.bench.test.ts`
- Modify: `packages/renderer/src/render-core/trace/CanvasTraceRecorder.ts`
- Modify: `package.json`

**Interfaces:**

- Consumes: workset reason counters, projection passes/patches/timings, Stage 0B geometry metric IDs.
- Produces: one aggregate geometry record per invocation and structural/reference gates.

- [ ] Extend failing frame-stats tests to require invalidation kind, affected count, per-stage admitted counts, dependency expansions, depth computations, ordering count, passes, patches, and projection duration. A skipped frame drains exact zeros and `invalidationKind: 'none'`.
- [ ] Emit one bounded trace observation per actual invocation. Do not emit node IDs; use counts plus existing stable bounded samples only in DEEP mode.
- [ ] Build benchmark cases from authoritative `mixed-10k` and `real-file` scenes: unchanged frame, fills-only change, one local transform, one intrinsic-text edit, and explicit full oracle.
- [ ] Before timing, assert intended scene non-empty and incremental/full final geometry equal. For unchanged/fills-only cases assert zero stage calls, zero patches, zero depth computations, and zero ordering calls.
- [ ] In ordinary CI gate structural zeros and report local/full ratios with same-run confidence intervals. On the qualified reference Mac require no-op projection p95 `<= 16.7 ms`.
- [ ] Add `canvas:bench:geometry-workset` to root scripts with stable JSON output and capture qualification.
- [ ] Run all geometry suites, `pnpm canvas:bench:geometry-workset`, `pnpm profiler:test:recovery`, and replay parity.
- [ ] Commit only Task 5 files: `test(geometry): gate local workset performance`.
