# Causal Canvas Profiler Design

**Status:** Review requested

**Date:** 2026-08-23

## Summary

Turn Crystal's existing frame-metrics panel and continuous NDJSON recorder into a
causal canvas profiler. The profiler must identify not only that a frame was slow
or incorrect, but also:

- the affected canvas region, tile, node, scene, and gesture;
- the pipeline stage where the work occurred;
- the stable source site that initiated the work;
- the causal chain from input or state change through TS, native render-core, GPU,
  and presentation;
- the measured consequence and its change relative to a compatible baseline;
- which evidence is missing when a conclusion cannot be proven.

The design uses a lightweight continuous flight recorder, automatically promoted
to a bounded deep capture around incidents. Raw, versioned trace records remain
the source of truth. A pure analyzer derives ranked findings with evidence and
confidence from those records. The same trace format powers the live panel,
offline analysis, CI benchmarks, and performance comparisons.

## Context

Crystal already records React commits, render-frame snapshots, TS stage timings,
native transport, native presentation, GPU samples, wake attribution, tile-health
counters, paint breakdowns, and correctness probes. These measurements can show
that a pass was expensive, but they cannot consistently answer why it ran or
which runtime location caused the work.

The current capture also has structural limitations:

- the native fixed-layout metrics block is repeatedly sampled, so one native
  frame can appear in several JS records;
- TS and native records are correlated primarily by time, despite asynchronous
  queues and command coalescing;
- fixed counters lose per-tile invalidation, cache, allocation, and generation
  lineage;
- scene identity, scenario markers, gesture identity, and environment facts are
  incomplete;
- interaction counters can include work performed outside the measured event;
- the WebContent process cannot persist new JS evidence while its event loop is
  blocked;
- heuristic conclusions are not stored separately from the raw measurements;
- the profiler does not produce a repeatable scorecard or performance backlog.

One representative native trace demonstrated the consequence: it exposed high
GPU times, exact-scale tile churn, stale-content signals, unconditional text
scans, VRAM growth, and expensive idle pointer routing, but could not name the
benchmark scene or reconstruct input-to-present latency. The profiler must close
those attribution gaps without materially changing the workload it measures.

## Goals

- Preserve a causal chain from input/state/resource change to presented frame.
- Locate every supported finding in canvas space, pipeline space, and source
  space whenever those locations exist.
- Provide full tile lineage for invalidation, scheduling, cache, surface,
  rasterization, composition, and final correctness.
- Cover text, chrome, geometry, interaction, memory, transport, GPU, and React
  through the same trace model.
- Record lightweight evidence continuously and automatically capture bounded
  detail around anomalies.
- Persist native evidence independently of WebContent responsiveness.
- Derive findings through deterministic, testable analyzer rules.
- Express confidence and missing evidence instead of reporting false certainty.
- Support compatible baseline comparisons and deterministic benchmark scenarios.
- Keep the LIGHT recorder-core append/encode/admission path within 2% of a
  60 Hz frame budget, and report the complete reference canvas workload as a
  separate end-to-end diagnostic without overstating its statistical power.

## Non-goals

- Do not reproduce Instruments, Chrome Performance, or the React DevTools tree.
- Do not record arbitrary user text, image bytes, font bytes, or document payloads.
- Do not emit one detailed record per node on every frame.
- Do not make heuristic findings the source of truth.
- Do not infer competitor internals; competitor comparisons cover observable
  outcomes only.
- Do not replace the existing fixed frame summary with a variable event stream.
- Do not ship profiler instrumentation in production builds in this iteration.
- Do not claim that the recorder-core budget proves relative reference-scene or
  end-to-end application overhead.

## Design principles

### Raw evidence before diagnosis

The capture stores neutral measurements and causal relationships. Findings are a
derived view that can be regenerated after analyzer rules change.

### Three-dimensional location

"Where" has three independent meanings:

1. **Canvas location:** scene, node, tile, world rect, and screen rect.
2. **Pipeline location:** invalidation, scheduling, lookup, allocation, raster,
   composition, submit, present, or verification.
3. **Source location:** a stable site ID mapped to a module and symbol.

A finding reports every dimension supported by its evidence and explicitly marks
missing dimensions.

### Bounded detail

LIGHT mode records summaries and inexpensive causal breadcrumbs. DEEP mode adds
subject-level detail only around an incident. Every buffer is bounded by both time
and bytes, and every loss is recorded.

### Causal identity over timestamp proximity

Cross-runtime joins use explicit IDs. Timestamps remain useful for duration and
timeline placement, but an analyzer never claims causation only because two
records occurred close together.

### The profiler measures itself

Captures contain profiler CPU time, bytes, record counts, probe costs, buffer
evictions, persistence cost, and dropped records. Analyzer confidence is reduced
when measurement overhead could explain the observed problem.

## Architecture

The architecture adds two deep modules while preserving the existing live frame
summary:

```text
TS instrumentation ---------+
                            +--> CanvasTraceRecorder --> NDJSON
native render instrumentation+
                                               |
                                               v
                                      CanvasTraceAnalyzer
                                               |
                          findings + evidence graph + scorecard
```

### CanvasTraceRecorder

`CanvasTraceRecorder` owns capture policy and storage mechanics behind a small
interface. Instrumented call sites submit typed facts; they do not know whether a
ring buffer, deep incident, native sink, or NDJSON writer is active.

Its responsibilities are:

- allocate producer-local event sequences;
- attach the current frame, scene, input, gesture, and commit context;
- aggregate LIGHT-mode counters and histograms;
- retain bounded causal breadcrumbs;
- detect local trigger predicates and promote a capture to DEEP;
- cluster overlapping triggers into one incident;
- enforce time, byte, subject, and event limits;
- report dropped detail and recorder overhead;
- deliver normalized records to the active profile session.

TS and Rust have native implementations of the same conceptual interface. The
external persisted schema is shared; their internal storage does not have to be.

### CanvasTraceAnalyzer

`CanvasTraceAnalyzer` is a pure module:

```text
analyze(profile records) -> findings + evidence graph + scorecard
```

It performs schema validation, capability discovery, causal joining, incident
clustering, invariant checks, budget checks, efficiency analysis, baseline
comparison, and confidence calculation. It has no dependency on React, Tauri,
Skia, the editor store, or UI state.

The analyzer interface is the shared test surface for live, offline, and CI use.

### Existing frame summary

The fixed `FrameMetricsSnapshot` remains the low-cost live summary and continues
to drive existing frame bars and counters. It is not extended with arbitrary
subject-level arrays. Repeated native snapshots are identified by `nativeFrameId`
and represented as a previous-frame observation rather than a new renderer frame.

Variable causal detail travels through the trace stream described below.

## Trace identity and time

There is no global atomic event sequence shared between JS and Rust. A trace
reference is the tuple:

```text
producerId + producerSequence
```

Every producer sequence is strictly monotonic. A `causeRef` points to another
trace reference when the immediate cause is known.

The causal envelope contains the identities relevant to a record:

- profile session ID;
- producer ID and producer sequence;
- incident ID when promoted to DEEP;
- scene ID, page ID, and scene revision;
- viewport revision;
- input ID and gesture ID;
- TS commit ID;
- native frame ID;
- scenario ID and scenario step ID;
- producer-local monotonic timestamp;
- wall-clock synchronization marker reference.

Each TS `frame_commit` sent to native carries the compact subset needed by the
render thread: commit ID, cause reference, scene revision, viewport revision,
input ID, gesture ID, and scenario step ID. Coalescing records both the surviving
commit and the superseded commit IDs. The render thread copies the envelope to the
frame it actually renders and adds `nativeFrameId`.

Producer clocks remain separate. Periodic clock synchronization markers provide
timeline alignment. Causal ordering comes from references and queue records, not
from assuming equal clocks.

## Record schema

The current profile container remains NDJSON. Version 2 adds sparse causal record
kinds while retaining the existing session and frame records:

- `trace-capabilities`;
- `trace-context`;
- `scenario-marker`;
- `gesture-marker`;
- `frame-summary`;
- `canvas-event`;
- `incident-start`;
- `incident-stop`;
- `profiler-health`;
- `records-dropped`;
- `session-stop`.

Every record is independently parseable. A truncated file is a valid interrupted
capture up to its last complete line.

`packages/render-core/schema/profiler-trace-v2.json` is the source of truth for:

- record and event discriminants;
- causal envelope layout;
- producer IDs;
- site IDs;
- subject kinds;
- action kinds;
- reason enums;
- binary native block magic and version;
- maximum encoded lengths.

Code generation emits TS and Rust definitions plus round-trip fixtures. Schema
changes are additive within a major version. Unknown additive event payloads are
preserved by offline tooling and displayed as unsupported rather than rejected.

## Event model

The common action vocabulary is deliberately small:

```text
signal, invalidate, schedule, lookup, allocate, process,
reuse, drop, submit, present, verify
```

An event contains:

- causal envelope;
- stable `siteId`;
- action;
- typed subject;
- typed reason;
- result/outcome;
- optional duration and byte delta;
- mode (`light` or `deep`);
- typed subsystem payload.

Reasons are closed generated enums, not free-form strings. A new reason therefore
requires an intentional schema change and becomes visible to analyzers and UI.

### Source site catalog

Stable site IDs identify semantic call sites, for example:

```text
tile.invalidate.scene-delta
tile.invalidate.lod-change
tile.schedule.visible-uncached
tile.surface.allocate
tile.surface.recycle
tile.paint.walk
tile.drop.budget
tile.drop.ghost-generation
text.layout.visible-prepass
chrome.labels.scale-change
interaction.hit-test.spatial-query
```

The generated catalog maps each ID to subsystem, action, module, symbol, source
path, semantic description, allowed reasons, and allowed subject types. Line
numbers are not identities because they drift during refactors. The profile also
stores the git revision so developer tooling can resolve the recorded source
version.

An unattributed site ID is legal only as an explicit health failure. Analyzer and
CI report it as missing instrumentation.

## Capture policy

### States

The recorder has three explicit states:

- `OFF`: no profiler work beyond a compile-time development guard;
- `LIGHT`: summaries, histograms, and causal breadcrumbs;
- `DEEP`: bounded subject-level detail for an active incident.

Starting a continuous recording enters LIGHT. A manual deep-capture action or an
automatic trigger enters DEEP.

### Initial bounds

The initial development defaults are:

- TS LIGHT ring: 2,000 ms and 8 MiB, whichever limit is reached first;
- native LIGHT ring: 2,000 ms and 16 MiB, whichever limit is reached first;
- post-trigger capture: 1,000 ms;
- repeated-trigger extension: up to 5,000 ms total incident duration;
- persisted incident detail: 32 MiB maximum;
- LIGHT top subjects: eight per subsystem and reason;
- bounded node samples: sixteen IDs plus total count and stable digest.

Reaching any limit preserves summaries, emits `records-dropped` with the exact
scope and count, and stops adding lower-value detail. Correctness and profiler
health records have higher admission priority than performance samples.

### Trigger classes

#### Invariants

These are hardware-independent and produce confirmed findings when fully
observed:

- stale content when the canvas becomes idle;
- blank visible tiles after settle completion;
- phantom pixel mismatch;
- a Partial schedule that does not drain;
- rejected scene delta;
- broken or missing causal lineage;
- dropped profiler records.

#### Deadline and latency

These use the recorded display refresh and target budget:

- CPU or GPU deadline miss;
- input-to-present budget miss;
- native queue wait or coalescing burst;
- unexplained presented-frame gap;
- missing WebContent heartbeat.

#### Non-proportional work

- large scanned count with zero changed/laid-out output;
- whole-scene invalidation from a local change;
- excessive hit-test candidates for one input;
- cache misses dominated by one scale generation;
- surface allocations while recyclable capacity exists;
- raster work with unchanged content;
- awake frames with no useful work;
- high unattributed frame share.

#### Memory

- a large single-pool byte step;
- sustained positive memory slope;
- failure to return near the warm baseline after settle and cooldown;
- approach to a soft or hard budget;
- high purgeable memory without policy action.

Trigger thresholds that depend on hardware are stored in a named benchmark
policy and recorded in `trace-context`; they are never implicit analyzer globals.

## Native independence

Native render trace persistence must not depend on the WebContent event loop.

The render-core crate exposes a narrow native trace-sink interface. It does not
depend on Tauri or filesystem paths. The native host installs a bounded channel
adapter connected to the active profile-session coordinator. The coordinator
serializes JS batches and native batches into the same session file while
preserving producer-local order.

The native side maintains its own ring buffer and heartbeat watchdog. When JS
heartbeat expires, native emits an incident trigger containing:

- last acknowledged heartbeat and TS causal envelope;
- native queue state;
- active command and service duration;
- most recent render, GPU, and present state;
- native ring-buffer pre-window.

When WebContent recovers, TS and native records join through commit, cause, and
heartbeat references. A process crash can still truncate the final batch, but
previously flushed native evidence remains readable.

WASM uses a drain adapter into the TS recorder. The two real adapters justify the
trace-sink seam.

## Tiling lineage

A tile subject contains tile coordinates, generation ID, bake factor, world rect,
screen rect, and visibility class. Its causal lineage covers seven stages.

### 1. Invalidation

Record source site, reason, originating node sample or region, scene revision,
old generation, and intended dirty region. Supported reasons include scene delta,
LOD change, zoom settle, font ready, asset ready, fast-mode settle, stale retry,
bulk reset, and correctness recovery.

### 2. Coordinate conversion

Record canonical dirty cells, bake-space conversion, generated tile count, live
scale, bake scale, DPR, and clipping to visible/interest ranges.

### 3. Scheduling

Record visible or interest class, cached or uncached classification, priority,
distance from viewport center, queue position, schedule generation, and any reason
a dirty tile was omitted.

### 4. Cache and surface

Record cache hit/miss, miss reason, resident generation, allocation versus recycle,
pool occupancy, byte budget, recycled/evicted victim, and allocation failure.

### 5. Raster

Record candidate count, relevant count, bounded node sample/digest, shape-kind and
paint-operation breakdown, bleed bucket, effect cost, text/glyph participation,
fast-mode state, CPU duration, and budget stop reason. LIGHT mode stores aggregate
histograms and the eight highest-cost tiles; DEEP stores every admitted incident
tile.

### 6. Composition

Record live/bake scale, stretch, current and retained generations, blit order,
coverage status, blank region, and GPU submit association.

### 7. Finalization

Record content-staleness result, phantom result when run, replacement coverage,
idle state, retained lifetime, and drop reason. A stale tile at idle links back to
the invalidation/schedule chain that failed to replace it.

## Other subsystem lineage

### Text

Visible query -> candidate set -> layout-cache lookup -> layout -> glyph/atlas
allocation -> tile invalidation. Record scanned, cache-hit, laid-out, deferred,
atlas page/byte delta, and the source site that requested work.

### Chrome

Dirty source -> collector -> scanned nodes -> cache hit/rebuild -> output count ->
encoding -> native blit. Collectors are separate subjects so container labels,
layout grids, selection chrome, and transient gestures are distinguishable.

### Geometry

Dirty source -> invalidated nodes -> read plan -> ordered stages and passes ->
patch/writeback -> refeed. Whole-scene sentinels retain their originating site and
reason.

### Interaction

Input -> route phases -> spatial query -> candidate filtering -> precise hit tests
-> chosen handler/target -> requested state/render work. Counters are scoped to
the interaction span with guaranteed cleanup, so background system work cannot be
charged to the next pointer event.

### Memory

Allocation site -> pool -> byte delta -> owning generation/resource -> lifetime ->
purge/eviction/drop reason. Ground-truth total and attributed estimates remain
distinct. Residual memory is labelled residual rather than attributed to text.

### Transport, GPU, and presentation

Commit -> enqueue -> coalescing -> dispatch -> native render -> submit -> GPU
completion -> drawable -> present. Queue and frame identities survive command
coalescing. Missing GPU availability is a capability, not a zero-duration sample.

### React and product state

Existing coarse React profiler boundaries remain. Nested boundary records are
grouped into one React commit identity rather than counted as independent commits.
State signal/wake records link the commit or canvas work they caused when known.

## Analyzer and findings

Analyzer rule modules are independently testable:

- correctness;
- latency;
- tiling;
- text;
- geometry;
- interaction;
- memory;
- transport;
- GPU;
- profiler health.

A finding contains:

- stable finding type and incident ID;
- severity;
- confidence;
- affected scene, scenario, gesture, frames, subjects, and region;
- root site ID and contributing site IDs;
- evidence record references;
- observed value and expected invariant or policy;
- missing evidence;
- next diagnostic action;
- optimization direction, phrased as a direction rather than an unproven fix.

### Confidence

- `confirmed`: a directly measured invariant was violated or a direct result was
  observed;
- `high-confidence`: a complete causal chain supports the conclusion;
- `suspected`: the data is correlated but one required causal measurement is
  absent;
- `unverifiable`: the capture cannot answer the question.

Missing data never becomes a clean result. For example, stale content with no
phantom probe is a high-confidence stale-content risk, not confirmed pixel
corruption.

### Incident clustering

Findings sharing gesture, causal root, scene revision, and overlapping time are
clustered. Eight tile misses caused by one zoom settle produce one root finding
with eight tile evidence subjects, not eight top-level findings.

The analyzer orders top-level findings by correctness, latency, memory, and then
throughput/efficiency. Duplicate symptoms caused by a stronger root finding are
displayed as consequences.

## User experience

### Overview

The default view shows ranked incident findings, confidence, affected scenario,
gesture, cost, consequence, and root site. Profiler-health failures are always
visible.

### Evidence

Selecting a finding opens its causal chain. Every displayed step links to raw
records and its source catalog entry. The UI does not synthesize unsupported
intermediate steps.

### Timeline

The timeline has aligned lanes for input, React/state, TS systems, native queue,
native render CPU, tiles, GPU, present, and memory. Explicit causal edges are
rendered separately from chronological proximity.

### Canvas map

The map replays recorded world/screen rectangles and overlays expensive tiles,
cache misses, invalidation regions, retained/stale generations, blank/phantom
regions, and candidate counts. Hovering a subject opens its lineage. The map works
after the incident because it uses recorded geometry, not live renderer state.

### Comparison

Compatible baseline and candidate captures show absolute and relative deltas for
latency, CPU/GPU percentiles, deadline misses, cache efficiency, tile correctness,
memory peak/settled values, and profiler overhead. Hardware, build, viewport, DPR,
refresh, scene manifest, and scenario policy mismatches are shown before metrics.

## Benchmark harness

The foundation uses two intentionally different instruments.

### Recorder-core gate

The blocking foundation gate measures the actual `CanvasTraceRecorder`
append/encode/admission path against an absolute budget. At 60 Hz the frame
budget is `1000 / 60 ms`; the exact 2% recorder-core budget is therefore
`1 / 3 ms` per synthetic frame containing one breadcrumb and one frame summary.
This narrow timing scope is named `recorder-core-batch-mean-per-frame-v1`.
Recorder construction, start/stop, identical pre-observation full GC, and
long-session eviction are excluded and must be reported as such.

Each mode observation executes 512 frames. OFF performs the same deterministic
non-optimizable control operation without constructing a recorder. LIGHT keeps
one real recorder session and runs the same control operation plus two real
records per frame through the real JSON/TextEncoder path. A measured independent
unit is one adjacent four-observation crossover superblock, oriented `ABBA` or
`BAAB`; its value averages the two `(LIGHT - OFF) / 512` deltas to cancel linear
temporal drift. Eight warm-up superblocks are excluded, followed by one fixed
look at exactly 128 measured superblocks with a seeded balanced 64/64 orientation
permutation.

The estimand is `p95BatchMeanPerFrameDeltaMs`, not single-frame tail latency. Its
two-sided 95% distribution-free order-statistic interval uses conservative
one-based ranks `[116,127]` for `n=128`, `p=0.95`, and equal-tail alpha 0.05.
The gate passes iff the interval upper bound is at most `1 / 3 ms`, fails iff the
lower bound is greater than `1 / 3 ms`, and is otherwise inconclusive. Validity
also requires zero drops, exactly 1024 admitted records per LIGHT batch, exact
encoded-byte accounting, and maximum session occupancy strictly below the 8 MiB
ring bound. The result explicitly excludes session lifecycle, long-session
eviction/GC, relative reference-scene overhead, and end-to-end application
overhead.

### Canvas trace diagnostic

The complete existing 12-scene `BENCH_SCENES`/`buildBenchScene` workload remains
an unchanged heavy diagnostic implemented by the dedicated
`canvasTraceDiagnosticHarness` module with timing scope
`inner-scene-build-v1`. It runs
one fixed eight-sweep pilot, preserves adjacent crossover pairs as four raw
superblocks, reports `independentUnitCount`, exact bytes/drops, and labels its
existing ratio as a marginal p95 regression from a paired crossover design. It
emits no pass/fail status and does not block the recorder-core gate.

The development canvas project owns a versioned manifest with at least these
scene classes:

- empty control;
- flat 1k and 10k shapes;
- text-heavy;
- nested auto-layout;
- instances and variants;
- effects and blur;
- images;
- realistic mixed document.

Deterministic scenario steps cover cold load, warm repeat, pan, continuous zoom,
zoom settle, hover sweep, selection, drag, resize, rotate, text edit, and scene
switch. Every step emits start/stop markers and expected scene metadata.

The scorecard includes:

- input-to-present p50/p95/p99;
- JS, render CPU, and GPU p50/p95/p99;
- deadline misses at the recorded refresh rate;
- stalls above 50 ms;
- cache hit/miss and generation churn;
- blank, stale, and phantom correctness;
- peak and post-cooldown memory by pool;
- native queue/coalescing;
- profiler overhead and dropped evidence.

Competitor runs on the same hardware and equivalent document/gesture can compare
observable outcomes: input-to-visible-result, cadence, missed frames, cold/warm
behavior, peak/retained memory, and visual correctness. Crystal-only causal data
explains internal causes but is never presented as competitor telemetry.

## Performance and privacy constraints

- The LIGHT recorder-core p95 batch-mean-per-frame delta must remain at or below
  `1 / 3 ms`, exactly 2% of a 60 Hz frame budget, with the fixed order-statistic
  interval upper bound at or below the budget. This does not certify relative
  reference-scene or end-to-end application overhead.
- The complete canvas suite remains a raw fixed diagnostic; it is not repeated
  until a desired verdict and does not publish pass/fail status.
- LIGHT does not add clocks inside per-node paint or layout loops.
- Detailed per-subject duration reads occur only in DEEP or for admitted top
  subjects through already-available pass clocks.
- Persistence remains batched and never performs filesystem I/O on a render
  thread or React profiler callback.
- User text, names, image/font bytes, and document payloads are excluded.
- Node IDs are bounded samples accompanied by counts and stable digests.
- Development-only source paths and git revision are permitted; absolute user
  filesystem paths are not persisted in site records.

## Error handling and recovery

- Unsupported native or GPU capabilities produce explicit capability records.
- Unknown site/reason values are preserved and flagged, not silently mapped.
- Ring overflow preserves higher-priority correctness/health records and reports
  exact dropped scope/count.
- A failed native sink keeps its bounded ring and reports degraded persistence.
- A terminal writer failure stops persistence but does not crash the canvas.
- An interrupted session remains analyzable up to the final complete record.
- Analyzer corruption errors include sequence and producer, then continue at the
  next independently parseable NDJSON record when safe.
- Comparison refuses a definitive regression verdict when environments are
  incompatible or profiler health is insufficient.

## Testing and verification

### Schema and transport

- TS/Rust generated discriminants and layouts round-trip every record kind.
- Contract drift tests fail when schema outputs are stale.
- Producer sequence, cause references, and coalesced commit identity survive
  native transport.
- Unknown additive payloads remain readable.

### Recorder

- OFF produces no records.
- LIGHT aggregation and top-subject admission are deterministic.
- Time and byte ring limits are enforced.
- Trigger pre-window, post-window, extension, and incident clustering are exact.
- Record priority under overflow preserves correctness and health.
- Dropped counts and recorder overhead are accurate.
- Native heartbeat incidents persist while simulated JS heartbeat is stopped.

### Analyzer

- Golden fixtures cover every finding and confidence level.
- Missing evidence produces suspected/unverifiable, never false confirmed/clean.
- Repeated native snapshots are deduplicated by native frame identity.
- One zoom incident with multiple tile misses becomes one root finding.
- A synthetic tile fixture resolves canvas, pipeline, and source location.
- Baseline incompatibility is detected before comparison.
- Truncated and mixed-version sessions remain partially analyzable.

### Integration and correctness

- A controlled scene-delta incident links input/state through tile invalidation,
  raster, native frame, and present.
- A controlled exact-scale retiling incident reports generation-driven misses and
  allocation/recycle behavior.
- A stale-at-idle fixture links the stale tile to its failed replacement chain.
- Interaction operation counts exclude background spatial-index work.
- Canvas map geometry matches the recorded frame's viewport and DPR.

### Overhead gate

- Run the fixed 512-frame OFF/LIGHT recorder-core observations under identical
  exposed-GC stabilization with 8 excluded warm-up and 128 measured balanced
  crossover superblocks.
- Use the exact distribution-free p95 order-statistic interval and block
  foundation completion unless its upper bound is at or below `1 / 3 ms` with
  zero-loss, exact-record, exact-byte, and ring-headroom validity.
- Run the complete reference scenes separately as an adjacent-superblock
  diagnostic without a verdict.
- DEEP overhead is not required to stay below 2%, but is recorded and displayed
  as part of every incident.

## Rollout sequence

1. Introduce schema, causal identities, capabilities, and recorder health without
   new analyzer findings.
2. Add TS/native ring buffers, native sink, heartbeat, and frame-commit envelope.
3. Add tile lineage and the tiling/correctness analyzer rules.
4. Add text, chrome, geometry, interaction, memory, transport, and GPU lineage.
5. Add findings overview, evidence timeline, source links, and canvas map.
6. Add deterministic scenarios, baseline comparison, scorecards, and CI gates.

Each step preserves readable prior records and is independently useful. New
analyzer rules only land with a fixture demonstrating their evidence and missing-
evidence behavior.

## Acceptance criteria

- A captured problem identifies canvas, pipeline, and source location whenever
  those locations exist.
- Tile findings reconstruct invalidation through finalization and link every step
  through explicit causal identity.
- TS and native frames correlate correctly through queueing and coalescing.
- A WebContent stall leaves independently persisted native evidence.
- Findings cite raw evidence, state confidence, and list missing measurements.
- Missing capabilities never appear as zero cost or clean correctness.
- The same profile can be analyzed live, offline, and in CI.
- Compatible captures produce a deterministic performance scorecard.
- The benchmark manifest identifies every scene and gesture in the profile.
- The narrow LIGHT recorder-core gate passes the exact `1 / 3 ms` budget and
  every loss is visible; the result explicitly does not claim relative-scene or
  end-to-end overhead coverage.
- The complete canvas diagnostic emits all 12 scenes as raw adjacent crossover
  superblocks with no pass/fail status.
- Production builds contain no active profiler recording path.
