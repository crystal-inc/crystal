# Canvas Performance Recovery Design

**Status:** Approved

**Date:** 2026-08-25

## Summary

Recover interactive canvas performance without replacing Crystal's renderer or
profiler architecture. The work first makes the existing profile evidence
trustworthy enough to gate decisions, then removes the five demonstrated cost
roots in dependency order:

1. large-selection live-edit publication;
2. scene-geometry projection;
3. warm native text layout;
4. hit-testing while a large subtree is moving;
5. the dominant native GPU/driver cost identified by measurement.

The profiler remains an existing subsystem that is completed narrowly, not
rewritten. Its first performance analyzers cover only the incidents required by
this recovery. Raw trace records remain the source of truth; analyzer findings
are derived, reproducible views.

## Evidence

The primary capture is
`crystal-profile-1787581303505.ndjson` (76.404 seconds, 9,046 records,
5,106,097 bytes). It is physically complete: one session start and stop, a final
newline, matching v1 record counts, and no reported persistence rejection or
write failure. The current parser produces 5,194 graph nodes and 6,196 graph
edges.

The capture proves the following performance problems:

- dragging a selection of about 925 nodes publishes a growing presence snapshot
  once per node; representative route times are 510, 581, and 670 ms, with
  925-926 wakes;
- scene-geometry projection runs 21 times without producing patches; projection
  time is approximately p50 288 ms, p95 356 ms, and max 372 ms;
- native frame time is approximately p50 18.119 ms and p95 22.841 ms, with
  68.55% of frames above 16.7 ms;
- the native text pre-pass reaches approximately p95 12.7 ms and commonly scans
  396 text nodes while laying out none;
- idle hover reaches approximately p95 21 ms; the worst observation performs
  15,008 scene-target resolutions in about 40 ms;
- GPU timing reaches approximately p95 19.46 ms, but the capture cannot yet
  distinguish pass execution from driver, encode, submit, queue, and readback
  effects with sufficient confidence.

The capture also proves limits in the instrument:

- four missing TS producer records create 104 unresolved causal references;
- 21 causal-overflow records omit 165 causal references;
- the parser fabricates an initial native sequence gap because it assumes a
  session producer begins at sequence one;
- five heartbeat-missing incidents do not prove a WebContent freeze because the
  heartbeat is single-flight and queue/transport/present capabilities are
  incomplete;
- `staleContentTiles` is observed, but the pixel probe did not run, so stale
  pixels are not proven;
- the implemented analyzer reports profiler health only. It does not yet derive
  the performance findings above.

The source-backed Brilliant.design comparison is recorded in
[`../research/brilliant-design-canvas-profiling.md`](../../research/brilliant-design-canvas-profiling.md).
It supports delta-scoped work, real-session replay, ratio-based CI gates,
explicit measurement trust, and correctness oracles. It does not justify
copying Brilliant's proprietary implementation or assuming that another cache
is beneficial.

## Goals

- Make common interaction cost depend on changed and visible work, not document
  size.
- Preserve selection, hover, transform-space, undo, snapping, chrome, and
  collaboration semantics exactly.
- Make every optimization prove semantic or pixel equivalence against an
  authoritative path.
- Produce a machine-readable, confidence-qualified verdict for the three
  incident families needed during this recovery.
- Use structural and same-run ratio gates in ordinary CI; use absolute latency
  targets only on named reference hardware.
- Keep LIGHT recorder-core overhead within its existing 2% frame-budget gate and
  prevent end-to-end profiling from changing rendered output.

## Non-goals

- Do not replace the NDJSON container, the v2 schema, the live performance panel,
  or the native renderer.
- Do not implement the complete causal-profiler design in this recovery.
- Do not add arbitrary per-node records on every frame.
- Do not build a second spatial index for live gestures.
- Do not select a text cache or GPU optimization before an A/B measurement.
- Do not debounce, pace, or suppress live interaction feedback to improve a
  benchmark.
- Do not delete tiling, retained pixels, or an existing renderer path based only
  on a competitor's architecture.
- Do not treat fingerprints, timestamps, or temporal proximity as proof of pixel
  correctness or causation.

## Rendering and measurement contract

Every stage is governed by six invariants:

1. **Truth:** a presented frame represents the current document, live edit, and
   camera. Incremental output must match an authoritative full path.
2. **Immediate feedback:** input is not delayed or sampled less often to buy
   frame time.
3. **Same-frame chrome:** content, camera, selection, hover, and snap chrome use
   one presented frame identity and compatible live transforms.
4. **Local cost:** per-frame work is proportional to a changed or visible
   neighborhood. A document-wide walk on an unchanged frame is a defect.
5. **Honest evidence:** unsupported, dropped, corrupt, or untrusted measurements
   produce `unverifiable`, never a pass or a causal claim.
6. **Enforceability:** each invariant lands with a structural, differential,
   replay, or reference-hardware gate.

## Delivery order

The stages are sequential because each later decision depends on evidence or
semantics established earlier:

```text
trustworthy evidence
  -> atomic live-edit publication
  -> local geometry workset
  -> warm text workset
  -> indexed live hit-testing
  -> measured GPU/driver optimization
```

Each stage must leave the suite green and produce its own before/after artifact.
A later stage may refine profiler coverage but may not reinterpret an earlier
baseline silently.

This is an umbrella architecture, not one monolithic implementation change. It
is decomposed into independently executable plans:

1. Stage 0A: [trace integrity and capture qualification](../plans/2026-08-25-profiler-trace-integrity-and-capture-qualification.md);
2. Stage 0B: [recovery analyzers, replay, and gates](../plans/2026-08-25-profiler-recovery-analyzers-replay-and-gates.md);
3. Stage 1: [atomic live-edit publication](../plans/2026-08-25-atomic-live-edit-publication.md);
4. Stage 2: [`GeometryWorkset`](../plans/2026-08-25-geometry-workset.md);
5. Stage 3: [native text workset](../plans/2026-08-25-native-text-workset.md);
6. Stage 4: [live-gesture candidate indexing](../plans/2026-08-25-live-gesture-candidate-indexing.md);
7. Stage 5A: [GPU/driver evidence](../plans/2026-08-25-gpu-driver-evidence.md);
8. Stage 5B: a separate design and plan for the optimization selected by Stage
   5A if it changes renderer topology or visual policy.

Plans may be executed separately, but they must follow this dependency order.
Stage 5B is intentionally not speculated in this document.

## Stage 0: trustworthy evidence and gates

### Scope

Stage 0 completes only the profiler functions needed to measure this recovery.
It has four parts: transport truth, capture qualification, three rule families,
and reproducible gates.

### Transport truth

The trace schema gains additive session-local sequence-base evidence for each
producer. A parser reports a prefix gap only when an advertised base proves that
records are missing. Gaps between two observed records remain errors.

Every bounded causal list reports the exact number of omitted references. A
producer that cannot persist the corresponding loss record carries the count to
the next successful health record and to session stop. TS queue loss, native
recorder loss, causal-reference overflow, and writer rejection remain separate
sources; a single aggregate must not hide which layer lost evidence.

Heartbeat findings are renamed in meaning, not necessarily in their durable ID:
they prove a missed event-loop heartbeat window, not a UI freeze. Freeze,
queue-stall, transport-stall, GPU-stall, and present-stall conclusions require
their own capability evidence. Missing capabilities lower confidence.

### Capture qualification

Each session records at least:

- build mode and git/build identity;
- platform, CPU class, GPU/adapter, and renderer backend;
- viewport device size, DPR, and observed refresh interval;
- profiler mode and enabled probes;
- clock sources and synchronization support;
- capability and trust state for TS routing, native CPU, GPU timestamps, queue,
  present, pixel verification, and input-to-present.

Debug or otherwise disqualified captures remain parseable, but their absolute
latency findings are `unverifiable`.

### Input-to-present

The latency probe assigns an input identity at the event boundary, carries it
through commit and native-frame context, and resolves it only against a frame
that confirms presentation of the corresponding visual change. Temporal
proximity without explicit identity is not input-to-present evidence. Unpainted,
coalesced, superseded, timed-out, and unsupported samples remain distinct.

### Recovery analyzers

`CanvasTraceAnalyzer` is introduced as a pure composition over the existing
parser and health analyzer. This recovery implements exactly three performance
rule families:

1. **Large live-edit fanout:** cluster a gesture episode; report selection size,
   preview count, presence/authored publications, wakes, route time, root site,
   and whether publication count scales with intents rather than pointer moves.
2. **No-op geometry projection:** report invocations, invalidation cause,
   affected count, stage/phase time, patch output, repeated ordering work, and
   the proportion of time ending in an empty plan.
3. **Native frame root:** report native CPU and GPU distributions, text nodes
   scanned versus laid out, interaction resolutions, pass attribution, and
   missing driver/queue/present evidence. It may name GPU as dominant only when
   timestamp trust and whole-frame attribution support that conclusion.

Rules group adjacent slow frames into gesture- or cause-scoped episodes. Each
finding contains stable evidence references, a root site when known, contributing
sites, measured consequence, confidence, missing evidence, and a concrete next
experiment. Rules never mutate raw records.

No report UI is required in Stage 0. Deterministic JSON plus a concise Markdown
render is sufficient.

### Replay and gates

The benchmark harness supports two inputs:

- deterministic generated scenes from `BENCH_SCENES`;
- exact bytes captured at the live renderer boundary and replayed through that
  same boundary.

Every comparison proves that both legs rendered non-empty intended content.
Profiled and unprofiled legs must produce identical pixels. Incremental output
is periodically compared with a from-scratch render for the same scene, camera,
and live-edit state.

Ordinary CI gates:

- structural counts and semantic/pixel oracles;
- same-run ratios against a reference workload;
- ratio upper confidence bound no greater than 1.05 for LIGHT profiled versus
  unprofiled end-to-end replay;
- existing recorder-core 2% frame-budget gate;
- zero unexplained broken references and zero unreported losses;
- no verdict from an invalid, empty, or untrusted comparison.

Reference-Mac reports additionally enforce the absolute targets in the final
acceptance matrix.

## Stage 1: atomic node live-edit publication

### Problem

`NodeLiveEditSession.previewBatch` validates the array and then calls
`preview` once per intent. Each preview merges one patch, clones the growing
override map, publishes authored presence, may publish local presence, and wakes
consumers. This turns one pointer move over `N` selected nodes into `N`
publications containing growing `O(N)` snapshots.

### Design

Make the node specialization's projection intent a readonly batch while leaving
the generic `LiveEditSession` lifecycle unchanged:

- public `preview(intent)` submits `[intent]`;
- public `previewBatch(intents)` submits the complete array once;
- projection validation runs against a temporary transform-space map;
- all patches merge into temporary override state before any observable publish;
- successful validation commits the new override and transform-space maps;
- authored presence publishes once;
- local presence publishes at most once;
- LocalScene receives the required per-node overrides without causing
  intermediate authored snapshots.

Validation failure is atomic: override state, LocalScene, authored presence, and
local presence remain unchanged. Duplicate IDs in a batch merge in array order,
matching repeated single-preview semantics. Mixed presence and LocalScene
backends remain supported.

### Gates

- one public batch call produces one authored publication and at most one local
  presence publication, independent of selected-node count;
- one pointer move produces one downstream wake attributable to the batch;
- final preview state equals the current repeated-preview oracle for generated
  batches, including duplicate IDs and mixed patch keys;
- invalid transform-space batches have no observable partial effect;
- begin, commit, cancel, undo, remote presence, and per-parent selection tests
  remain unchanged.

## Stage 2: `GeometryWorkset`

### Problem

Geometry invalidation currently loses component-touch precision, treats an empty
ID list like a full invalidation, recomputes node depth during sorting, and lets
five stages independently order overlapping sets. The measured projection can
spend hundreds of milliseconds and still return no patches.

### Design

Replace the ambiguous optional ID array at the projection boundary with an
explicit invalidation union:

```ts
type GeometryInvalidation =
  | { readonly kind: 'none' }
  | { readonly kind: 'full'; readonly reason: string }
  | { readonly kind: 'touches'; readonly nodes: ReadonlyMap<string, TouchedKeys> };
```

`GeometryWorkset.prepare(read, invalidation)` returns one immutable plan:

- affected IDs;
- depth computed once per affected node;
- stable top-down and bottom-up orders;
- stage-specific ID views derived from touched component keys and dependency
  propagation;
- counters describing why each stage received work.

Dependencies are expanded once. Descendants are included only for changes whose
semantics propagate downward; ancestors are included only for stages that need
upward intrinsic or container propagation. A non-geometric touch returns
`kind: none` without entering the fixpoint.

The existing full projection remains an oracle, not a hot path. Stages consume
the prepared order and must not independently call `geometryDepth` or sort the
same workset. A produced patch can schedule a subsequent bounded pass; it cannot
silently widen every pass to the full scene. Existing non-convergence handling
remains.

### Gates

- property tests compare patch sets and final geometry between incremental and
  full projection over generated trees, touched keys, layout modes, constraints,
  text intrinsic sizes, and stable ID orders;
- a no-op or non-geometric change enters no geometry stage;
- each affected node has depth computed once per projection attempt;
- every stage receives a prepared order and performs no independent full-set
  sort;
- output ordering and non-convergence diagnostics stay deterministic.

## Stage 3: warm native text workset

### Problem

Native render state already caches laid-out text, but each frame rebuilds the
visible text set, prunes caches against it, constructs candidates, and checks
staleness. The measured common case scans hundreds of nodes and lays out zero.
Adding another cache without measuring may add invalidation and rebake cost.

### Design

The target is "no document or visible-set walk on an unchanged warm frame," not
"add a cache." Benchmark three legs through the same renderer:

1. current visible-set scan;
2. generation-based hot skip plus targeted workset;
3. any proposed additional cache.

Implement the shallowest winning leg. The generation-based design tracks the
inputs that can change the text workset or a layout result: scene/text versions,
font registry, effective modifiers and instance overrides, viewport/bake
visibility, and deferred jobs. If none changed and no deferred work exists,
`layout_text_nodes` returns in O(1) without scanning or pruning.

When invalidated, the workset is derived from changed text IDs, affected
instances/variants, visibility changes, newly available fonts, and deferred IDs.
Cache retention moves from unconditional per-frame visible-set pruning to
invalidation- or bounded-memory-driven maintenance. Existing per-node and
occurrence layout keys remain authoritative unless an A/B proves a replacement.

### Gates

- unchanged warm frames scan and lay out zero text nodes;
- editing one text node does not walk unrelated text nodes;
- viewport entry/exit, deep zoom, font registration/fallback, overflow reindex,
  deferred layouts, component variants, and `characters` overrides match the
  current renderer and export oracle;
- screen and export remain pixel-identical for canonical text scenes;
- each A/B reports cold, warm, zoom, memory, and correctness results; a cache
  that does not win is not retained.

## Stage 4: indexed live-gesture candidates

### Problem

The committed spatial index is stale for moved content during a gesture. The
current correctness bridge expands every overridden node to all descendants and
linearly computes live bounds for the entire moved subtree on each query. This
preserves hits but makes a large container expensive to point at.

### Design

Keep the existing `UnindexedNodeSearch(rect) -> ids` seam. For a rigidly moved
override root:

1. compute the committed-to-live transform once for the current presence
   revision;
2. inverse-map the live query rect to the root's committed space;
3. query the existing committed spatial index once;
4. retain candidates belonging to that override root's subtree;
5. map/filter their live bounds, deduplicate, and return them to the unchanged
   narrow phase.

The cost is proportional to overridden roots and local candidates, not subtree
size. A node governed by the nearest overridden ancestor is returned once.

Gestures whose transform cannot be represented by the proven rigid mapping use
the current linear oracle until a dedicated mapping is designed. This recovery
does not generalize the fast path to resize or reparent by assumption.

### Gates

- fast and slow candidate paths produce identical click, hover, marquee, hidden,
  locked, mask, ancestor-wins, selected-box, and per-parent results;
- the index is correct after every sampled mid-gesture step, not only after
  commit;
- a container with hundreds of descendants performs one committed index query
  per overridden root and does not scan the subtree;
- idle behavior remains branch-free through the existing `undefined` seam.

## Stage 5: evidence-selected GPU/driver optimization

### Problem

The capture shows GPU time above budget but cannot prove whether the dominant
cost is GPU execution, driver/command overhead, queueing, bandwidth, or delayed
timestamp readback. Optimizing a named pass now would be guesswork.

### Design

First extend native frame evidence to separate:

- CPU scene/delta application;
- command encode and driver preparation;
- command/pass count;
- submit call and queue wait where supported;
- pass-level GPU execution with timestamp trust state;
- pixels, bytes, coverage, and backdrop-read proxies;
- readback delay and sample/frame identity;
- presentation confirmation.

Run the real-file and heavy-mixed captures with controlled ablations for text,
chrome, tile raster, composition, effects, and submit. Select the optimization
only after independent evidence agrees:

- driver/operation dominant -> reduce or batch command/pass count;
- bandwidth dominant -> reduce touched coverage or redundant reads without
  reusing stale pixels;
- one GPU pass dominant -> optimize that pass's algorithm or locality;
- queue/present dominant -> correct scheduling or synchronization rather than
  shader work.

The chosen optimization receives its own bounded design review if it changes
renderer topology or visual quality. No default path may present stale or
lower-resolution pixels to satisfy the performance gate.

## Acceptance matrix

Absolute values below are reference-Mac SLOs. Ordinary CI uses the structural
gate and same-run ratio for the same scenario.

| Scenario | Structural/correctness gate | Reference-Mac SLO |
| --- | --- | --- |
| Drag 1/100/1000 selected nodes | one batch publication and wake per pointer move; semantic oracle equal | TS route p95 <= 16.7 ms; no frame > 100 ms |
| No-op geometry on `mixed-10k` and `real-file` | no stage work and no patches | projection p95 <= 16.7 ms |
| Warm `text-5k` idle/pan | zero scanned and zero laid-out when inputs are unchanged; pixel oracle equal | text-layout p95 <= 1.0 ms |
| Large moved container pointing | one index query per override root; slow-oracle hits equal | p95 <= 1.25x the one-node control at matched local candidate density |
| Native `real-file` and `heavy-mixed` | trusted attribution; profiled/unprofiled and incremental/full parity | CPU p95 <= 16.7 ms; GPU p95 <= 16.7 ms |
| Confirmed interaction | explicit input and presented-frame identity | input-to-present p95 <= 33.4 ms |
| Trace health | zero unexplained broken refs, zero unreported loss, no false prefix gap | analyzer verdict is trusted |

The 100 ms ceiling is a catastrophic-jank guard, not the target. A stage that
meets wall-clock SLOs by violating a semantic, pixel, or feedback invariant
fails.

## Testing strategy

### Unit and property tests

- batch validation, merge order, publication count, and atomic failure;
- geometry invalidation dependency expansion, stable ordering, and
  incremental/full equivalence;
- text generation invalidation and cache/workset key completeness;
- inverse-transform candidate mapping and fast/slow hit equivalence;
- parser sequence-base, loss accounting, capability trust, episode grouping,
  and deterministic findings.

### Integration tests

- pointer event -> live-edit batch -> authored/local presence -> render wake;
- dirty tracker -> geometry workset -> patches -> next pass;
- delta/font/viewport change -> native text workset -> screen and export;
- gesture presence -> committed index query -> unchanged exact hit-test;
- input identity -> TS commit -> native frame -> presented latency sample.

### Replay and reference tests

- exact live-boundary bytes through the production renderer seam;
- real-file plus deterministic stress scenes;
- profiled/unprofiled pixel parity;
- incremental/full render parity with non-empty assertions;
- same-run ratio gates in CI and absolute reports on the named Mac.

## Failure handling

- A truncated trace is analyzed through its last complete record and marked
  incomplete.
- Dropped or overflowed evidence is counted exactly and lowers affected finding
  confidence.
- Unsupported GPU, queue, present, or pixel capabilities produce
  `unverifiable`; the analyzer recommends the missing probe.
- An invalid benchmark environment produces no performance verdict.
- An optimization that fails its oracle is reverted or kept behind an explicit
  experiment switch; it is not partially enabled.
- A cache or fast path that loses its A/B remains absent, even if it appears
  architecturally attractive.

## Rollout and ownership

Each stage is independently reviewable and keeps old authoritative behavior
available as an oracle until the new path has passed reference capture and CI.
The old hot path may be removed only after the field/reference run confirms the
new path and the corresponding differential tests no longer require production
dispatch to it.

The existing performance profiler remains DEV-only for this recovery. Renderer
behavior changes are production behavior and must not depend on the profiler
being enabled.

Relevant coordination issues:

- CRY-156 is the umbrella performance investigation;
- CRY-130 owns the live-gesture indexing direction;
- CRY-125 and CRY-126 pin live pointing and chrome semantics;
- CRY-132 owns the broader profiler-completeness roadmap beyond this recovery.

## Expected outcome

After this recovery, the same large-drag session should produce both a smooth
interaction and a concise trusted explanation of its cost. The profiler should
be able to state whether the live-edit fanout, geometry, text, interaction, or
native/GPU path dominated, cite the causal evidence, and refuse unsupported
claims. The canvas should reach its reference targets through less work, not by
showing fewer updates or weaker pixels.
