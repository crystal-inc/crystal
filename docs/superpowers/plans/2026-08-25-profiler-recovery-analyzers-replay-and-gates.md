# Profiler Recovery Analyzers, Replay, and Gates Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn trusted raw trace records into deterministic findings for the three canvas incident families needed by the recovery, replay exact live-boundary bytes through the production renderer seam, and enforce correctness plus same-run profiler-overhead gates.

**Architecture:** `CanvasTraceAnalyzer` remains a pure layer over `parseProfileTrace`, `analyzeProfilerHealth`, and `qualifyCapture`. A deterministic episode builder groups by explicit gesture/cause/frame identity, never by timestamp alone. Three narrowly scoped rules emit stable JSON findings; Markdown is a render of that JSON. The benchmark layer supports generated `BENCH_SCENES` and exact captured frame-commit bytes, verifies non-empty intended output and pixel identity, and applies structural gates in ordinary CI while reserving absolute SLOs for a qualified reference Mac.

**Tech Stack:** TypeScript 5, Vitest, fast-check, Rust render-core boundary fixtures, NDJSON, existing canvas diagnostic harness, bootstrap confidence intervals.

**Spec:** [`../specs/2026-08-25-canvas-performance-recovery-design.md`](../specs/2026-08-25-canvas-performance-recovery-design.md)

## Global Constraints

- Stage 0A must be complete first. Analyzer confidence is capped by `CaptureQualification` and affected loss sources.
- Raw parsed records are immutable source evidence. Episodes and findings are derived views with stable evidence references.
- Implement exactly three performance rule families: live-edit fanout, no-op geometry projection, and native-frame root. Do not grow this into a general query engine.
- Do not group independent events by temporal proximity when gesture, input, commit, incident, or native frame identities exist.
- Every finding contains evidence refs/lines, measured consequence, confidence, missing evidence, root site when known, contributing sites, and a concrete next experiment.
- An unavailable metric is `missingEvidence`; it is never encoded as numeric zero.
- Replay must prove both legs rendered non-empty intended content before comparing them. Invalid comparisons produce no verdict.
- Ordinary CI enforces structural counts, parity, and same-run ratios. Absolute latency gates execute only on the named, qualified reference-Mac lane.
- Preserve unrelated changes in the dirty worktree. Stage and commit only files listed by the current task.

---

### Task 1: Add the bounded recovery metric and source-site vocabulary

**Files:**

- Modify: `packages/render-core/schema/profiler-trace-v2.json`
- Modify: `scripts/generate-profiler-trace.ts`
- Modify: `packages/renderer/src/render-core/trace/generated/profilerTraceV2.ts` (generated)
- Modify: `packages/render-core/src/trace/generated_schema_v2.rs` (generated)
- Modify: `packages/renderer/src/render-core/trace/traceTypes.ts`
- Modify: `packages/renderer/__tests__/render-core/trace/profilerTraceSchema.test.ts`
- Modify: `packages/render-core/tests/trace_schema_v2.rs`

**Interfaces:**

- Consumes: the Stage 0A generated compatibility scheme.
- Produces: durable metric IDs and source sites consumed by recovery producers and rules.

- [ ] Add a failing drift test for generated `TRACE_METRICS` and these stable metric keys:

```ts
const RECOVERY_METRICS = [
  'selection-size', 'preview-count', 'authored-publications',
  'local-publications', 'wake-count', 'route-ms',
  'geometry-invocations', 'geometry-affected', 'geometry-passes',
  'geometry-patches', 'geometry-orderings', 'geometry-ms',
  'text-scanned', 'text-laid-out', 'text-ms',
  'interaction-resolves', 'native-cpu-ms', 'gpu-ms',
  'command-count', 'pass-count', 'driver-encode-ms',
  'submit-ms', 'queue-wait-ms', 'present-ms', 'timestamp-lag-frames',
] as const;
```

- [ ] Run the TS and Rust schema tests; confirm the metric catalog is absent.
- [ ] Add `metrics`, `metricIds`, and compatibility entries. Generate `TraceMetricKey`, `TRACE_METRICS`, and reverse lookup helpers while preserving `TraceMetricId` on the wire.
- [ ] Add source catalog entries for batch live edit, geometry workset/projection, native text workset, interaction resolution, native frame attribution, GPU timing, and present confirmation. Point each at the production symbol that will emit aggregate facts; no node-specific site is allowed.
- [ ] Extend the generator to reject metric removal/renumbering and duplicate semantic keys.
- [ ] Regenerate, run `--check`, the TS fixture round-trip, and Rust fixture round-trip.
- [ ] Commit only Task 1 files: `feat(profiler): catalog recovery metrics and sites`.

### Task 2: Build deterministic causal episodes

**Files:**

- Create: `packages/renderer/src/render-core/trace/analyzer/traceEpisode.ts`
- Create: `packages/renderer/src/render-core/trace/analyzer/traceEpisodeBuilder.ts`
- Create: `packages/renderer/__tests__/render-core/trace/traceEpisodeBuilder.test.ts`
- Create: `packages/renderer/__tests__/render-core/trace/traceEpisodeBuilder.invariants.test.ts`
- Modify: `packages/renderer/src/render-core/trace/analyzer/index.ts`

**Interfaces:**

- Consumes: `ProfileTraceParseResult.analysisRecords` and graph edges.
- Produces: immutable `TraceEpisode[]` keyed by explicit causal scope.

- [ ] Add failing examples for interleaved gestures, queue-coalesced commits, a gesture spanning multiple native frames, adjacent independent slow frames, an interrupted incident, and records with lost causal refs.

```ts
export interface TraceEpisode {
  readonly id: string;
  readonly kind: 'gesture' | 'geometry' | 'native-frame';
  readonly identity: EpisodeIdentity;
  readonly records: readonly ParsedProfileTraceRecord[];
  readonly evidenceRefs: readonly ProfileTraceRef[];
  readonly missingEvidence: readonly string[];
  readonly startedAtMs: number;
  readonly endedAtMs: number;
}
```

- [ ] Run `pnpm --filter=@repo/renderer test -- traceEpisodeBuilder`; confirm the modules are missing.
- [ ] Implement identity priority as `gestureSeq`, then explicit commit/cause lineage, then `nativeFrameId`; use an incident boundary only as a container. Timestamp adjacency may order records inside an identified episode but may not merge identities.
- [ ] Produce stable episode IDs from session plus typed identity, sort records by producer-local sequence with line number as a deterministic persistence tie-breaker, and freeze all returned collections.
- [ ] Add fast-check properties: input permutation does not change episode membership; records never appear in two episodes of the same kind; different explicit identities never merge; missing edges add `missingEvidence` rather than guessed membership.
- [ ] Run both tests and `pnpm --filter=@repo/renderer check-types`.
- [ ] Commit only Task 2 files: `feat(profiler): build deterministic canvas episodes`.

### Task 3: Implement the three recovery rules and deterministic reports

**Files:**

- Create: `packages/renderer/src/render-core/trace/analyzer/canvasTraceAnalyzer.ts`
- Create: `packages/renderer/src/render-core/trace/analyzer/canvasPerformanceFinding.ts`
- Create: `packages/renderer/src/render-core/trace/analyzer/rules/liveEditFanoutRule.ts`
- Create: `packages/renderer/src/render-core/trace/analyzer/rules/geometryNoopRule.ts`
- Create: `packages/renderer/src/render-core/trace/analyzer/rules/nativeFrameRootRule.ts`
- Create: `packages/renderer/src/render-core/trace/analyzer/renderCanvasTraceMarkdown.ts`
- Create: `packages/renderer/__tests__/render-core/trace/canvasTraceAnalyzer.test.ts`
- Create: `packages/renderer/__tests__/render-core/trace/renderCanvasTraceMarkdown.test.ts`
- Create: `packages/renderer/__tests__/render-core/trace/fixtures/recovery-findings.ndjson`
- Modify: `packages/renderer/src/render-core/trace/analyzer/index.ts`
- Modify: `packages/renderer/src/render-core/trace/index.ts`

**Interfaces:**

- Consumes: Stage 0A qualification, health findings, Stage 0B episodes, cataloged metric facts.
- Produces: stable JSON `CanvasTraceAnalysis` and Markdown.

- [ ] Add the failing golden fixture assertion for this public seam:

```ts
export interface CanvasTraceAnalysis {
  readonly health: readonly ProfilerHealthFinding[];
  readonly episodes: readonly TraceEpisode[];
  readonly findings: readonly CanvasPerformanceFinding[];
  readonly qualification: CaptureQualification;
}

export function analyzeCanvasTrace(
  result: ProfileTraceParseResult,
): CanvasTraceAnalysis;
```

- [ ] Run `pnpm --filter=@repo/renderer test -- canvasTraceAnalyzer.test.ts`; confirm the API is missing.
- [ ] Implement `canvas.live-edit-fanout` with selection size, preview count, authored/local publications, wakes, route distribution, publications per preview, root/contributing sites, and the explicit next experiment “batch all intents before publication.” Confidence is at most `suspected` if publication or wake metrics are missing.
- [ ] Implement `canvas.geometry-noop` with invocation cause, affected count, passes, independent ordering count, duration, patches, and empty-plan ratio. Report only when work ran and patch output is zero; distinguish a valid no-op skip from an expensive empty projection.
- [ ] Implement `canvas.native-frame-root` with CPU/GPU distributions, text scanned/laid-out, interaction resolutions, command/pass counts, driver/submit/queue/present attribution, and timestamp trust/lag. It may call GPU dominant only when GPU timestamps are trusted and CPU plus present attribution span the whole frame.
- [ ] Centralize confidence capping: corrupt evidence, affected loss, unsupported probe, or disqualified absolute timing adds named `missingEvidence` and can only lower confidence. No rule may promote health-analyzer confidence.
- [ ] Render deterministic Markdown from the JSON object, including capture status first, then findings in stable ID/episode order. The renderer contains no independent inference.
- [ ] Add tests for absent metrics, explicit zero, affected/unaffected loss, corrupt facts, root-site lookup, stable evidence order, and byte-identical JSON/Markdown across repeated runs.
- [ ] Run the focused tests and `pnpm --filter=@repo/renderer check-types`.
- [ ] Commit only Task 3 files: `feat(profiler): analyze canvas recovery incidents`.

### Task 4: Add exact production-boundary replay and pixel oracles

**Files:**

- Create: `packages/renderer/src/render-core/trace/profileReplay.ts`
- Create: `packages/renderer/src/render-core/trace/profileReplayGate.ts`
- Create: `packages/renderer/__tests__/render-core/trace/profileReplay.test.ts`
- Create: `apps/native/__tests__/host/profileFrameReplay.test.ts`
- Create: `packages/client/product/__tests__/editor/bench/fixtures/real-file-frame-commits.bin`
- Create: `packages/client/product/__tests__/editor/bench/profileReplayParity.test.ts`
- Modify: `packages/renderer/src/render-core/trace/index.ts`

**Interfaces:**

- Consumes: exact `frame_commit` byte arrays or a deterministic `BENCH_SCENES` producer, and the existing render-core host boundary.
- Produces: replay frames, non-empty proof, profiled/unprofiled parity, periodic incremental/full parity.

- [ ] Add failing tests for an empty/corrupt capture, a non-empty matching replay, one altered byte that changes pixels, profiled/unprofiled mismatch, and an incremental/full mismatch.

```ts
export interface ProfileReplayResult {
  readonly frameCount: number;
  readonly nonEmptyFrameCount: number;
  readonly intendedContentDigest: string;
  readonly finalPixelDigest: string;
  readonly sampledFullOracleDigests: readonly string[];
  readonly timingsMs: readonly number[];
}

export function assertComparableReplay(
  off: ProfileReplayResult,
  light: ProfileReplayResult,
): ReplayComparison;
```

- [ ] Run the renderer, native-host, and product replay tests; confirm the replay seam is absent.
- [ ] Capture exact production `frame_commit` bytes after serialization and before host invocation. The fixture format must include length framing and a SHA-256 digest; it must not contain user paths, text payloads beyond the approved benchmark fixture, or nondeterministic timestamps.
- [ ] Replay every byte block through the same `RenderCoreHost.frameCommit`/native codec boundary used live. Do not decode and reconstruct a semantically similar command in the harness.
- [ ] Require `frameCount > 0`, `nonEmptyFrameCount > 0`, matching intended-content digest, and a non-background pixel sample before any timing comparison.
- [ ] Run OFF and LIGHT on fresh hosts. Compare final pixels byte-for-byte; at fixed intervals replay the same scene/camera/live-edit state through the existing authoritative full render and compare pixel digests plus SSIM where platform color conversion requires tolerance.
- [ ] Add a deterministic generated-scene adapter for all `BENCH_SCENES` without duplicating scene builders in renderer tests.
- [ ] Run all three focused tests and `pnpm profiler:test:foundation`.
- [ ] Commit only Task 4 files: `test(profiler): replay exact renderer boundary bytes`.

### Task 5: Wire CLI analysis and CI/reference gates

**Files:**

- Create: `scripts/analyze-profile.ts`
- Create: `packages/renderer/__tests__/render-core/trace/analyzeProfileCli.test.ts`
- Create: `packages/client/product/__tests__/editor/bench/causalProfilerReplay.bench.test.ts`
- Modify: `packages/renderer/src/render-core/trace/canvasTraceDiagnosticHarness.ts`
- Modify: `packages/renderer/src/render-core/trace/recorderCoreOverheadGate.ts`
- Modify: `packages/client/product/__tests__/editor/bench/causalProfilerCanvasDiagnostic.bench.test.ts`
- Modify: `packages/client/product/__tests__/editor/bench/causalProfilerFoundation.bench.test.ts`
- Modify: `package.json`

**Interfaces:**

- Consumes: qualified analysis, generated-scene and exact-byte replay results.
- Produces: deterministic reports and fail-closed ordinary-CI/reference-Mac verdicts.

- [ ] Add failing CLI tests for `--format json`, `--format markdown`, an incomplete trace, and `--gate ci` versus `--gate reference-mac`.
- [ ] Implement `pnpm profiler:analyze -- <file> --format json|markdown`. The command writes the report to stdout, diagnostics to stderr, and never rewrites the input.
- [ ] Extend the diagnostic harness to compute same-run LIGHT/OFF ratios from adjacent randomized pairs and a 95% bootstrap upper confidence bound. The CI gate passes only when the upper bound is `<= 1.05`.
- [ ] Keep the existing recorder-core gate separate and at `<= 2%` of 16.7 ms. Do not let a fast core-only microbenchmark mask an expensive end-to-end profiled replay.
- [ ] Add fail-closed predicates for: valid qualification, non-empty comparable legs, pixel equality, incremental/full equality, zero unexplained broken refs, zero unreported loss, and no fabricated prefix gap.
- [ ] Make `--gate reference-mac` require a release capture whose recorded hardware/build identity matches the configured reference identity before enforcing absolute SLOs. Any mismatch yields `unverifiable`, not pass or fail.
- [ ] Add root scripts `profiler:test:recovery`, `profiler:bench:replay`, and `profiler:gate:recovery` using the exact test files above.
- [ ] Run `pnpm profiler:test:integrity`, `pnpm profiler:test:recovery`, `pnpm profiler:test:foundation`, `pnpm profiler:bench:foundation`, `pnpm profiler:bench:canvas-diagnostic`, and `pnpm profiler:bench:replay`. Save machine JSON in the implementation handoff; do not commit machine-specific timing output.
- [ ] Commit only Task 5 files: `test(profiler): gate recovery evidence and replay`.
