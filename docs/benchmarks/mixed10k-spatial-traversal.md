# Sparse tile queries and ordered paint traversal

## Problem and change

Native mixed-10k zoom captures showed 129–365 ms frames. Two sources of avoidable CPU work were shared by rendering and resource preparation: `TileGrid::ids_in_world` visited every cell in the query rectangle, including empty space; each tile then scanned every scene root to test membership in an already-computed candidate set. Native stack sampling placed about 47% of samples in one tile-raster branch at that root membership gate (development build, not whole-app CPU percentage).

The grid now stores occupied columns and rows in ordered maps. Every query follows the same range-query algorithm and returns the same union of canonical-cell memberships. It skips absent coordinate spans instead of changing the index scale or choosing a separate algorithm for large scenes. Point lookup and mutation use the same storage; no secondary spatial index or migration is introduced. Range cost still includes occupied columns in the x range and memberships in matching cells; this is not an O(log n + results) claim for arbitrary distributions.

Tile paint prepares an induced `PaintTree` from the existing relevant nodes and ancestors. It enumerates only these roots/children, sorted by the authoritative sibling positions owned by `ShapesPool`. Append, reparent, remove, reorder and clear maintain those positions. Each child order entry includes the parent, avoiding a second pool lookup; sorted siblings share a flat ID buffer indexed by parent ranges, avoiding a map operation per candidate during grouping. Ancestor scopes still apply transforms, clipping, opacity and effects. Inline instance fallback and snapshot/export traversal continue to use the complete variant subtree. Pinned scene readers retain their existing versioned hierarchy; the tile tree uses live state only.

## Controlled native measurements

Same mixed-10k binary fixture, existing `examples/bench.rs` camera script, offscreen Metal at 1600×1000, DPR 2, 16 ms frame budget, Rust development profile. Preserved old executable from `0437f8d7d`; new executable contains this change. Recording probes disabled. Six serial runs in order **before, after, after, before, before, after**, each stopped after frame 160. Values below are per-run medians, in milliseconds.

| Workload (frame range) | Before, three runs | After, three runs |
|---|---|---|
| Pan (31–90) | 0.201 / 0.195 / 0.201 | 0.196 / 0.190 / 0.196 |
| Drag at 100% (91–120) | 8.463 / 8.264 / 8.477 | 0.810 / 0.817 / 0.882 |
| Zoom sweep (121–145) | 19.452 / 19.463 / 20.340 | 17.993 / 17.951 / 18.094 |
| Extreme zoom-out (146–160) | 108.104 / 102.994 / 83.070 | 24.966 / 26.340 / 29.504 |

Extreme zoom-out maxima: **590.150 / 526.060 / 520.320 → 35.091 / 28.748 / 37.277 ms**. With only 15 frames per extreme run, nearest-rank p95 equals the maximum. Ordinary zoom maxima: **43.373 / 30.440 / 29.614 → 27.112 / 27.403 / 32.753 ms**; this change does not eliminate every stall. The extreme script goes below the normal UI minimum zoom, so that row is an algorithmic stress test, not a typical user gesture. Do not compare differing amounts of unfinished work as identical throughput: this camera replay is completion-paced and frame deadlines can change the number of tiles painted per frame.

Fixture apply time medians across runs were 126.680 → 133.175 ms; added hierarchy metadata and ordered index maintenance have a cost. This is a small six-run sample, not a statistically established loading regression. Pan is unchanged within run-to-run noise. In an earlier exploratory run the unbounded baseline was interrupted after frame 171 took 42.3 seconds at an extreme tiny camera scale; the first implementation completed all 269 frames. That exploratory result is excluded from this final controlled comparison.

An optimized isolated test of the actual grid primitive, holding returned membership fixed at 10,000 IDs while querying 1,000,000 canonical cells, measured **11.700 → 0.355 ms** (median of nine samples). Empty-space queries no longer grow with rectangle area. This characterizes query work, not release application frame latency.

Final controlled runs use the `crystal-zoom-v2-*` filenames and `crystal-run-bench-v2.py`; earlier `crystal-zoom-*` files are exploratory/first-implementation data. Local raw traces, benchmark runs, harness and original diagnosis are under ignored `docs/superpowers/mixed10k-zoom-2026-09-18/{self-check,spatial-fix}/`.

## Preparation cost and interactive limits

An optimized isolated preparation benchmark (21 samples, medians, 10,000 flat roots) compares the old root membership filter materialized into a vector with constructing the full induced tree:

| Relevant candidates | Root filter | Induced tree |
|---|---:|---:|
| 16 | 0.0914 ms | 0.0005 ms |
| 5,000 | 0.0940 ms | 0.1212 ms |
| 10,000 | 0.0888 ms | 0.2865 ms |

Dense preparation is still slower by about 0.20 ms for all 10,000 candidates in this optimized microbenchmark; this is not an assertion that every individual operation became faster. The initial implementation allocated a vector/map entry per parent using per-node map access and two metadata lookups; development preparation for 10,000 candidates was 13.44 ms, reduced to 7.90 ms by storing parent/order together and grouping into flat ranges. A packed integer sorting experiment gave only a small additional gain and was discarded in favor of explicit tuples. Shipping traversal uses one algorithm at every scene size.

Interactive captures of the first implementation still contained stalls: one fit-centered run reached 124.6 ms, and a run starting from a different camera origin reached 162.5 ms. Different camera anchors, gesture cadence, cache state and frame populations prevent treating these as controlled before/after comparisons. They confirm that this fix is partial, not that zoom is uniformly below budget.

Final-build interactive smoke check used two Cmd+0/eight-minus cycles from the initial camera (not a trackpad gesture). It produced 104 native frames, 103 with complete diagnostics, no analyzer-level issues: complete-frame median **86.651 ms**, nearest-rank p95 **93.548 ms**, maximum **102.805 ms**. Recording was enabled, the viewport was 2400×1600 device pixels, and the camera/input cadence differs from the offscreen benchmark, so these measurements are not interchangeable. The maximum's tile phase was 66.955 ms; raster self 41.572 ms, grid queries self 23.229 ms across the frame, resource visibility self 16.901 ms, fingerprint self 6.373 ms. These scopes overlap their inclusive parent phases and must not be added indiscriminately. Dense candidate processing remains material even after empty-cell scanning is removed. Capture: `native-v2.ndjson` with analysis `native-v2.json`. App left running with the final binary on mixed-10k, Fit canvas.

## Regression coverage

- 1,105 native library tests passed, seven ignored, with actual Metal access.
- 43 Metal golden/integration tests passed without updating expected images.
- Property-generated insert/update/remove sequences compare range results with the independent membership-range oracle, including negative and degenerate coordinates; empty/extreme queries and bucket cleanup are covered.
- Ordered subset tests exercise unrelated roots/siblings, forward references, reorder, reparent, recursive deletion, reinsertion and clear.
- Full RGBA comparison checks induced versus complete paint traversal before and after reorder/reparent/remove; existing component, clipping, effects and selection palette tests also pass.
- Native development build and optimized WASM build passed. Independent correctness/architecture review found no blocker.

## Remaining work

A single dense tile is still indivisible: the frame loop checks its deadline after painting it. Dense subtree drawing, resource preparation, fingerprints and occasional flush work can still exceed 16 ms. No scheduler changes, visual degradation, scene-size exceptions or stale-tile retention were added. The next optimization must be justified by a fresh profile of the remaining costs, with a matched optimized native build before making production-latency claims.
