# Native Text Workset Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make an unchanged warm native frame perform zero text-node scans and zero layouts, localize text edits and deferred work, and retain exact screen/export text semantics without keeping an additional cache that fails A/B evidence.

**Architecture:** First benchmark three implementations behind a test/bench-only policy seam: the current visible scan, a generation/invalidation workset, and a retained visible-membership candidate. Production then adopts the shallowest statistically winning policy. `TextWorksetState` accumulates precise invalidations from delta classification, font registration, viewport/bake visibility, modifiers, instance overrides, and deferred jobs. With an unchanged key and no pending jobs both base and override text pre-passes return in O(1); otherwise they consume targeted candidate IDs or one refreshed local visible query. Existing `text_layout` and occurrence caches remain authoritative.

**Tech Stack:** Rust 2021, Cargo/proptest, Skia/Metal tests, existing native bench NDJSON, TypeScript frame-metrics parser, Stage 0B analyzer/replay gates.

**Spec:** [`../specs/2026-08-25-canvas-performance-recovery-design.md`](../specs/2026-08-25-canvas-performance-recovery-design.md)

## Global Constraints

- Stages 0A–2 must be complete first.
- The target is no document or visible-set walk on an unchanged warm frame, not the existence of a new cache.
- Existing per-node `text_layout` and per-occurrence `text_override_layout` keys remain authoritative unless the A/B gate proves a replacement. This plan does not replace them.
- Text workset invalidation must cover scene/text content, layout box/stroke, fonts/fallback, effective modifiers, instance variants and `characters` overrides, viewport/bake visibility, overflow reindex, and deferred jobs.
- A warm skip is legal only when every input generation matches and deferred work is empty.
- Screen render, raster export, slice export, and PDF text projection must retain their current semantics and pixels.
- Never hide work by reducing layout progress, extending stale text, or delaying an input-triggered frame.
- Additional cache memory, invalidation cost, and cold/zoom regressions are part of the A/B decision.
- Preserve unrelated changes in the dirty worktree. Stage and commit only files listed by the current task.

---

### Task 1: Establish a three-arm text-workset A/B with a fail-closed selection rule

**Files:**

- Create: `packages/render-core/src/render/engine/text_workset_ab.rs`
- Create: `packages/render-core/tests/text_workset_ab_metal.rs`
- Modify: `packages/render-core/src/render/engine/mod.rs`
- Modify: `packages/render-core/src/render/engine/text_nodes.rs`
- Modify: `packages/render-core/src/render/engine/text_overrides.rs`
- Modify: `packages/render-core/examples/bench.rs`

**Interfaces:**

- Consumes: identical `RenderState`, scene fixture, viewport script, and frame deadlines.
- Produces: per-arm cold/warm/zoom/edit/memory/correctness NDJSON and a production-policy recommendation.

- [ ] Add a failing Metal test that requires these bench-only policies and refuses an unavailable arm instead of silently substituting another:

```rust
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum TextWorksetPolicy {
    CurrentVisibleScan,
    GenerationWorkset,
    RetainedVisibleMembership,
}
```

- [ ] Run `cargo test --manifest-path packages/render-core/Cargo.toml --features metal --test text_workset_ab_metal`; confirm the policy seam is absent.
- [ ] Factor current base/override candidate collection behind the bench-only policy seam without changing default production dispatch. Implement `GenerationWorkset` and `RetainedVisibleMembership` as complete experimental arms with the same layout/cache writer.
- [ ] Extend the native bench with `BENCH_TEXT_POLICY=current|workset|membership` and scenarios: cold load, 300 unchanged warm frames, continuous pan, zoom settle, one text edit, one unrelated shape edit, font arrival, instance characters override, and deferred-budget drain on `text-5k`, `real-file`, and `heavy-mixed`.
- [ ] Emit per frame: text scanned/laid out, override candidates/laid out, visible-query count, cache entries/estimated bytes, invalidation count, `text_layout_us`, `override_text_us`, total frame time, and pixel digest. Use identical warmups/order randomization for every arm.
- [ ] Implement the selection rule in the test: a candidate must have a warm p95 ratio upper 95% CI `< 0.95` versus current, no cold/zoom/frame p95 upper CI `> 1.05`, no memory increase `> 10%`, and identical pixels. Prefer `GenerationWorkset` unless membership beats it by the same 5% confidence margin.
- [ ] Run the release Metal benchmark on the named reference Mac and save machine JSON outside git. If neither candidate wins, stop this stage and report the evidence; do not change production dispatch.
- [ ] Commit only Task 1 files: `bench(text): compare native text workset policies`.

### Task 2: Classify text invalidations at native mutation boundaries

**Files:**

- Modify: `packages/render-core/src/scene/apply_delta_v2/mod.rs`
- Modify: `packages/render-core/src/scene/apply_delta_v2/upsert.rs`
- Modify: `packages/render-core/src/render/engine/delta.rs`
- Modify: `packages/render-core/src/render/engine/fonts.rs`
- Modify: `packages/render-core/src/render/engine/input.rs`
- Create: `packages/render-core/src/render/engine/text_workset.rs`
- Create: `packages/render-core/tests/text_workset_invalidation.rs`
- Modify: `packages/render-core/src/render/engine/mod.rs`

**Interfaces:**

- Consumes: decoded old/new shapes, `AppliedDelta`, successful font registration, accepted viewport/modifier changes, deferred sets.
- Produces: lossless `TextInvalidation` accumulated by `TextWorksetState`.

- [ ] Add failing table tests for every mutation class and assert the narrowest safe invalidation:

```rust
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum TextInvalidation {
    None,
    TextIds(BTreeSet<u32>),
    VariantIds(BTreeSet<u32>),
    Visibility,
    FontFamily(String),
    Full(TextFullReason),
}
```

- [ ] Run the invalidation test; confirm `AppliedDelta` currently exposes only broad `upserted/removed/bulk` sets.
- [ ] While decoding/upserting, compare the previous and new shape and classify: text content/style/layout-box/stroke changes as `TextIds`; parent/world bounds/visibility/kind changes as `Visibility`; instance variant/property/characters changes as `VariantIds`; removal of an attribution chain or bulk as `Full`.
- [ ] Accumulate classifications only after a successful delta. On a body-level partial failure, set `Full(PartialDeltaFailure)` because precise attribution is no longer trustworthy until the required bulk recovery.
- [ ] Have successful font registration return the affected family and feed `FontFamily`; preserve existing exact eviction and tile dirtying. Rejected registration emits no invalidation.
- [ ] Increment viewport visibility generation only when accepted x/y/scale/size/DPR values change. Increment modifier generation for set/box/corner/clean and attach the affected root IDs.
- [ ] Model deferred layout IDs explicitly in the workset state; adding/removing a deferred ID invalidates only that job unless its overflow changes visibility coverage.
- [ ] Add proptest sequences of deltas, viewport changes, modifiers, fonts, and deferrals; compare the incremental invalidation union with a conservative recomputation oracle and assert it never omits a changed text result.
- [ ] Run the focused test and `cargo test --manifest-path packages/render-core/Cargo.toml --lib render::engine`.
- [ ] Commit only Task 2 files: `feat(text): classify native text invalidations`.

### Task 3: Implement the selected generation/workset hot path

**Files:**

- Modify: `packages/render-core/src/render/engine/text_workset.rs`
- Modify: `packages/render-core/src/render/engine/text_nodes.rs`
- Modify: `packages/render-core/src/render/engine/text_overrides.rs`
- Modify: `packages/render-core/src/render/engine/frame.rs`
- Modify: `packages/render-core/src/render/engine/mod.rs`
- Create: `packages/render-core/tests/text_workset_metal.rs`
- Modify: `packages/render-core/tests/text_budget_metal.rs`
- Modify: `packages/render-core/tests/instance_text_occurrence_frame_metal.rs`

**Interfaces:**

- Consumes: accumulated invalidation, current visibility/variant facts, existing layout caches and deferred IDs.
- Produces: `HotSkip`, targeted base/override candidates, or one refreshed visible workset.

- [ ] Add failing tests for two consecutive warm frames and assert the second frame makes zero grid text queries, scans zero base/override candidates, lays out zero nodes, and does not prune caches.

```rust
pub enum TextWorksetDecision {
    HotSkip,
    Targeted {
        base_ids: Vec<u32>,
        variant_ids: Vec<u32>,
        prune: bool,
    },
    RefreshVisible {
        base_ids: Vec<u32>,
        variant_ids: Vec<u32>,
        visible_generation: u64,
    },
}
```

- [ ] Run `cargo test --manifest-path packages/render-core/Cargo.toml --features metal --test text_workset_metal`; confirm warm frames still rebuild the visible set.
- [ ] Implement `TextWorksetState::decide`. Return `HotSkip` only when the accepted scene/text, font, modifier, viewport/bake, variant/override, and deferred generations equal the last completed state.
- [ ] For `TextIds` with stable visibility, return only affected visible text IDs plus owning-variant/occurrence dependencies. For viewport/modifier/structural visibility changes, query the existing grid once, derive the new visible set, and compute entered/exited/still-visible work without walking `pool.text_ids()`.
- [ ] Move visibility-based cache pruning from every frame to `RefreshVisible` and full/bounded-memory maintenance. `Targeted` preserves unrelated cache entries.
- [ ] Pass the same decision to `layout_text_nodes` and `layout_override_text_nodes` so the second pre-pass cannot rewalk instances after the first decided `HotSkip`.
- [ ] Preserve layout budget, minimum progress, deferred wake, caught-up tile dirtying, overflow reindex, variant repaint, and occurrence-key logic exactly.
- [ ] If Task 1 selected retained membership, keep it inside `TextWorksetState` and enforce its measured memory bound. If generation workset won, remove the experimental membership storage and policy from production compilation while leaving the bench comparison source available under tests.
- [ ] Run the three focused Metal suites and `cargo test --manifest-path packages/render-core/Cargo.toml --lib`.
- [ ] Commit only Task 3 files: `perf(text): skip unchanged native text work`.

### Task 4: Prove screen and export correctness across invalidation boundaries

**Files:**

- Create: `packages/render-core/tests/text_workset_parity_metal.rs`
- Modify: `packages/render-core/tests/golden_metal.rs`
- Modify: `packages/render-core/tests/export_resumable_metal.rs`
- Modify: `packages/render-core/tests/slice_text_occurrence_geometry_metal.rs`
- Modify: `packages/render-core/tests/instance_text_occurrence_frame_metal.rs`

**Interfaces:**

- Consumes: identical mutation scripts executed with current-scan oracle and selected production workset.
- Produces: pixel/cache/deferred equivalence proof.

- [ ] Add a failing differential harness that renders every step with both policies and compares screen bytes, non-empty proof, export bytes/dimensions, layout cache keys, and deferred completion.
- [ ] Cover canonical scripts for viewport enter/exit, within-band pan, deep zoom and settle, text width/content/style edits, late font/fallback/emoji registration, multiline overflow, budget deferral, removal/reinsert, component variants, nested instances, and `characters` overrides.
- [ ] For each script, compare after every input step and after all deferred work drains, not only the final steady frame.
- [ ] Keep current-scan dispatch test-only as an independent oracle. Do not weaken equality by skipping antialiased text pixels; use the repository's existing platform-stable golden tolerance where exact bytes are not promised.
- [ ] Assert exports never depend on viewport culling or warm screen-cache membership and remain complete when screen workset is empty.
- [ ] Run the parity suite plus golden, export, slice, occurrence, and budget tests with Metal.
- [ ] Commit only Task 4 files: `test(text): prove workset screen and export parity`.

### Task 5: Surface workset evidence and enforce warm-frame gates

**Files:**

- Modify: `packages/render-core/src/metrics.rs`
- Modify: `packages/render-core/src/render/engine/metrics.rs`
- Modify: `packages/renderer/src/render-core/readback/FrameMetricsSnapshot.ts`
- Modify: `packages/renderer/__tests__/render-core/readback/frameMetricsSnapshot.test.ts`
- Modify: `packages/render-core/examples/bench.rs`
- Modify: `packages/client/product/src/features/editor/devtools/tabs/performance/profilerReducers.ts`
- Modify: `packages/client/product/__tests__/editor/devtools/performance/profilerReducers.test.ts`
- Modify: `packages/renderer/src/render-core/trace/CanvasTraceRecorder.ts`
- Modify: `package.json`

**Interfaces:**

- Consumes: `TextWorksetDecision`, base/override candidate counts, timing, Stage 0B metric IDs.
- Produces: trusted aggregate records and ordinary/reference gates.

- [ ] Add failing cross-language metrics tests for `textWorksetDecision`, visible queries, base candidates/scanned/laid-out, override candidates/laid-out, prune count, invalidation count, deferred count, and base/override duration.
- [ ] Append fixed-width metrics fields to Rust packing and TS parsing with exact byte-offset tests; maintain co-deployed length gates and zero semantics for a measured zero.
- [ ] Emit one aggregate frame trace observation at the cataloged native text site; never emit text content, font bytes, or per-node records.
- [ ] Extend release bench JSON for `text-5k` idle/pan, real-file, and heavy-mixed. Validate non-empty/pixel parity before timing.
- [ ] In ordinary CI require unchanged warm frames to report `visibleQueries=0`, `baseScanned=0`, `baseLaidOut=0`, `overrideCandidates=0`, and oracle equality. Report same-run workset/current ratios and A/B memory results.
- [ ] On the qualified reference Mac require warm text p95 `<= 1.0 ms`; cold/font/deferred scenarios have correctness and non-regression gates, not this warm SLO.
- [ ] Add `canvas:bench:text-workset` to root scripts and run metrics tests, all text parity suites, `pnpm profiler:test:recovery`, native replay, and the release benchmark.
- [ ] Commit only Task 5 files: `test(text): gate warm native text work`.
