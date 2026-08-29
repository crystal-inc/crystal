# GPU and Driver Evidence Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Produce trusted, frame-joined evidence that distinguishes CPU scene work, command encoding/driver submission, GPU execution, drawable/queue backpressure, presentation, coverage/bandwidth proxies, and readback lag, then select one evidence-supported Stage 5B direction without changing renderer output policy.

**Architecture:** Keep the existing whole-frame Metal command-buffer timer and native present recorder, but describe their trust and perturbation honestly and add a separate versioned native frame-evidence appendix. Renderer-counted operations and coverage are labeled proxies; unsupported pass timestamps or queue clocks remain explicit. A test/bench-only ablation policy runs identical exact-byte/generated scenes with text, chrome, tile raster, composition, effects, and submit controls. A pure decision function requires agreement between whole-frame attribution, operation/coverage correlations, and ablation deltas before naming an optimization family. This plan ends with evidence and a Stage 5B design input, not an optimization.

**Tech Stack:** Rust 2021, Metal/Skia, Cargo tests and native release bench, TypeScript/Vitest frame-metrics decoding, Stage 0A qualification, Stage 0B analyzer/replay and confidence gates.

**Spec:** [`../specs/2026-08-25-canvas-performance-recovery-design.md`](../specs/2026-08-25-canvas-performance-recovery-design.md)

## Global Constraints

- Stages 0A–4 must be complete first.
- Do not choose, implement, or partially ship a renderer/GPU optimization in Stage 5A.
- Never report unsupported pass timing, queue wait, present confirmation, or operation counts as zero. Carry state and trust with every value.
- The current Metal timer commits two marker command buffers; mark it as perturbing and measure its on/off overhead. Do not describe it as free.
- `GPUStartTime`/`GPUEndTime` provide a measured whole-frame span for the marker bracket. They do not by themselves prove per-pass time or queue wait.
- Renderer-counted draw/pass/coverage/byte values are proxies unless the backend exposes a direct counter. Their names and trust must say so.
- Controlled ablations are test/bench-only and never alter production dispatch. A visual ablation is diagnostic and cannot participate in pixel-parity pass verdicts.
- A GPU finding requires exact frame identity and bounded readback lag; a late sample is joined backward, never attached to the poll frame.
- Unsupported or contradictory evidence returns `unverifiable` and a next experiment.
- Preserve unrelated changes in the dirty worktree. Stage and commit only files listed by the current task.

---

### Task 1: Define honest GPU/driver evidence and trust types

**Files:**

- Modify: `packages/renderer/src/render-core/gpu/gpuFrameTiming.ts`
- Modify: `packages/renderer/src/render-core/readback/FrameMetricsSnapshot.ts`
- Create: `packages/renderer/src/render-core/gpu/nativeFrameEvidence.ts`
- Create: `packages/renderer/__tests__/render-core/gpu/nativeFrameEvidence.test.ts`
- Modify: `packages/renderer/__tests__/render-core/gpu/GpuTimingChannel.test.ts`
- Modify: `apps/native/src/host/render-core/nativeGpuMetrics.ts`
- Modify: `apps/native/__tests__/host/nativeGpuMetrics.test.ts`

**Interfaces:**

- Consumes: current `GpuFrameTiming`, `NativeGpuMetrics`, `NativePresentMetrics`.
- Produces: explicit trust/capability vocabulary and joined `NativeFrameCostAttribution`.

- [ ] Add failing tests for measured, proxy, warming-up, unsupported, invalid, lagged, and perturbing evidence. Pin this public shape:

```ts
export type EvidenceState =
  | 'measured'
  | 'bounded'
  | 'proxy'
  | 'warming-up'
  | 'unsupported'
  | 'invalid';

export interface QualifiedMeasurement<T> {
  readonly state: EvidenceState;
  readonly value: T | null;
  readonly source: string;
  readonly perturbs: boolean;
  readonly missingEvidence: readonly string[];
}

export interface NativeFrameCostAttribution {
  readonly frameId: number;
  readonly cpu: NativeCpuPhaseEvidence;
  readonly driver: NativeDriverEvidence;
  readonly gpu: QualifiedMeasurement<number>;
  readonly queue: QualifiedMeasurement<number>;
  readonly present: NativePresentationEvidence;
  readonly operations: RendererOperationEvidence;
  readonly coverage: RendererCoverageEvidence;
  readonly readbackLagFrames: number;
}
```

- [ ] Run the GPU/native decoder tests; confirm the evidence/trust model is absent and the descriptor currently claims the Metal marker timer does not perturb.
- [ ] Change the `metal-command-buffer` descriptor to `perturbs: true` and explain the two marker command buffers. Keep WebGL timer-query and loop-bound distinctions intact.
- [ ] Define pass timestamp, queue wait, actual-display present, renderer operation, pixels/bytes, and backdrop-read capabilities independently. A target may measure whole GPU time while pass/queue/present remain unsupported.
- [ ] Implement a pure join by exact `frameId`. Reject mismatched IDs, impossible negative durations, phase sums outside the fixed rounding tolerance, and lag beyond the configured bounded window as `invalid`.
- [ ] Add serialization tests proving absent/warming/unsupported values remain `null` and cannot be converted into `GpuFrameTiming`.
- [ ] Run focused tests and renderer/native type checking.
- [ ] Commit only Task 1 files: `feat(profiler): qualify native frame cost evidence`.

### Task 2: Append native CPU/driver/operation/coverage evidence with exact frame identity

**Files:**

- Create: `packages/render-core/src/native_api/frame_evidence.rs`
- Modify: `packages/render-core/src/native_api/mod.rs`
- Modify: `packages/render-core/src/native_api/loop.rs`
- Modify: `packages/render-core/src/native_api/present_metrics.rs`
- Modify: `packages/render-core/src/native_api/gpu_metrics.rs`
- Modify: `packages/render-core/src/platform/metal.rs`
- Modify: `packages/render-core/Cargo.toml`
- Modify: `packages/render-core/src/metrics.rs`
- Modify: `packages/render-core/src/render/engine/metrics.rs`
- Create: `packages/render-core/tests/frame_evidence_metal.rs`
- Modify: `packages/render-core/tests/frame_timing_attribution_metal.rs`
- Modify: `packages/render-core/tests/gpu_timing_metal.rs`
- Create: `apps/native/src/host/render-core/nativeFrameEvidence.ts`
- Modify: `apps/native/src/host/render-core/NativeReadCache.ts`
- Create: `apps/native/__tests__/host/nativeFrameEvidence.test.ts`

**Interfaces:**

- Consumes: render-loop phase instants, `FrameMetrics`, Metal timer drain, presented-frame identity.
- Produces: magic/versioned `NFE1` appendix and exact-frame joined TS evidence.

- [ ] Add failing Rust/TS fixture tests for a fixed little-endian `NFE1` block, wrong magic/version, short buffers, unsupported fields, saturated counters, and a frame-ID mismatch with NGP/NPM blocks.
- [ ] Define a fixed block with frame ID, delta/apply CPU, render CPU, `flush_and_submit` CPU, present-call CPU, renderer-counted screen/offscreen passes, draw operations, tile/texture uploads, save layers, pixels touched, estimated bytes touched, backdrop-read count, capability bits, and trust bits.
- [ ] Keep direct facts and proxies separate: CPU durations are measured by the render-loop monotonic clock; renderer operation/coverage fields are `proxy`; Metal GPU duration is `measured`; pass GPU and queue wait are `unsupported` unless a same-clock backend measurement is added and tested.
- [ ] Count operations at existing production aggregation points once per frame. Do not instrument individual draw calls with trace records or heap allocations.
- [ ] Split `end_frame` CPU timing into Skia `flush_and_submit`, drawable present command encoding, and the remaining driver-call glue. These are CPU wall times, not GPU times.
- [ ] Extend `GpuFrameSpan` with the exact ended-frame ordinal rather than deriving only from `frames_ago`; retain lag for diagnostics and join every block by the same ordinal.
- [ ] Where Metal exposes actual drawable presentation completion on the deployed SDK, attach the callback/timestamp and mark it measured with the same frame ID. If the callback is unavailable, emit `unsupported`; do not reuse `end_frame` return as display confirmation.
- [ ] Append blocks in the documented order `[shared][NGP1][NFE1][NPM1]`, keeping NPM last for tail recovery. Make decoders find blocks by magic and refuse plausible positional noise.
- [ ] Run frame-evidence, frame-attribution, GPU-timing, native decoder, and native host read-cache tests.
- [ ] Commit only Task 2 files: `feat(profiler): attribute native frame driver and GPU evidence`.

### Task 3: Measure the profiler's native GPU-timing perturbation

**Files:**

- Modify: `packages/render-core/tests/gpu_timing_metal.rs`
- Modify: `packages/render-core/examples/bench.rs`
- Create: `packages/render-core/tests/gpu_timing_overhead_metal.rs`
- Modify: `packages/renderer/src/render-core/trace/canvasTraceDiagnosticHarness.ts`
- Modify: `package.json`

**Interfaces:**

- Consumes: identical workloads with native GPU markers disabled/enabled.
- Produces: same-run overhead ratio and confidence interval used in capture qualification.

- [ ] Add a failing test that proves disabled mode commits zero marker command buffers and enabled mode commits exactly two markers per measured frame, both surfaced as counters.
- [ ] Add adjacent randomized OFF/ON pairs for 300 warm frames across `flat-2k`, `text-5k`, `real-file`, and `heavy-mixed`. Preserve identical scene bytes, camera script, render target, warmups, and read cadence.
- [ ] Validate non-empty/pixel equality before comparing CPU/present cadence. GPU measurements exist only on the ON leg; compare end-to-end frame/present time across both legs.
- [ ] Compute a 95% bootstrap upper confidence bound for ON/OFF p95 and record marker buffer count, dropped samples, lag distribution, and thermal/environment qualification.
- [ ] Feed the measured overhead into capture qualification. A run whose active GPU probe exceeds the ordinary LIGHT end-to-end `1.05` upper bound remains analyzable but cannot establish an unperturbed absolute GPU SLO.
- [ ] Add `profiler:bench:gpu-overhead` and run it in release mode on the reference Mac. Do not run absolute timing as an ordinary heterogeneous CI gate.
- [ ] Commit only Task 3 files: `bench(profiler): quantify native GPU timing overhead`.

### Task 4: Add controlled native frame ablations

**Files:**

- Create: `packages/render-core/src/render/engine/frame_ablation.rs`
- Modify: `packages/render-core/src/render/engine/frame.rs`
- Modify: `packages/render-core/src/render/engine/compose.rs`
- Modify: `packages/render-core/src/render/paint/mod.rs`
- Modify: `packages/render-core/examples/bench.rs`
- Create: `packages/render-core/tests/frame_ablation_metal.rs`

**Interfaces:**

- Consumes: identical scene/frame script and one test/bench-only ablation policy.
- Produces: whole-frame CPU/GPU/present deltas plus validity classification.

- [ ] Add failing compile/runtime tests for this non-production policy:

```rust
#[cfg(any(test, feature = "test-seams"))]
pub enum FrameAblation {
    None,
    Text,
    Chrome,
    TileRaster,
    Composition,
    Effects,
    SubmitBaseline,
}
```

- [ ] Run the ablation Metal test; confirm the policy is absent from production frame dispatch.
- [ ] Implement each visual ablation at one named production pass boundary while keeping upstream scene/candidate work unchanged. `Effects` bypasses effect application but retains shape coverage; `SubmitBaseline` submits a marker-only frame and is explicitly non-visual.
- [ ] Mark `None` as parity-valid; all visual/submit ablations as diagnostic-only. Never let an ablated leg satisfy the profiler's pixel-equivalence gate.
- [ ] Extend the release bench to run `None` and every ablation on exact-byte `real-file` and generated `heavy-mixed`, with randomized blocks, fixed warmups, whole-frame GPU timing, operation/coverage proxies, and presentation evidence.
- [ ] Report deltas with confidence intervals and verify the intended counter drops for each ablation. If disabling a named pass leaves its counters nonzero, invalidate that observation.
- [ ] Run the ablation tests and release benchmark; save raw machine JSON outside git.
- [ ] Commit only Task 4 files: `bench(renderer): isolate native frame cost families`.

### Task 5: Select an evidence-supported Stage 5B direction and produce the decision artifact

**Files:**

- Create: `packages/renderer/src/render-core/trace/analyzer/gpuOptimizationDirection.ts`
- Create: `packages/renderer/__tests__/render-core/trace/gpuOptimizationDirection.test.ts`
- Modify: `packages/renderer/src/render-core/trace/analyzer/rules/nativeFrameRootRule.ts`
- Modify: `packages/renderer/src/render-core/trace/analyzer/canvasPerformanceFinding.ts`
- Create: `scripts/analyze-gpu-evidence.ts`
- Create: `packages/renderer/__tests__/render-core/trace/analyzeGpuEvidenceCli.test.ts`
- Modify: `package.json`

**Interfaces:**

- Consumes: qualified baseline capture, profiler-overhead result, ablation blocks, exact replay parity.
- Produces: one selected direction or `unverifiable`, with evidence and a Stage 5B design brief.

- [ ] Add failing decision-table tests for these outcomes:

```ts
export type GpuOptimizationDirection =
  | 'driver-operation-count'
  | 'bandwidth-or-coverage'
  | 'dominant-gpu-pass'
  | 'queue-or-present-scheduling'
  | 'unverifiable';
```

- [ ] Require at least two independent signals for any non-unverifiable result: measured whole-frame attribution plus either a controlled ablation delta or a strong operation/coverage correlation with stable counter movement.
- [ ] Select `driver-operation-count` only when CPU driver/submit share and renderer operation counts move together and GPU/pass evidence does not explain the interval better.
- [ ] Select `bandwidth-or-coverage` only when pixels/bytes/backdrop proxies correlate with measured GPU and a coverage-changing ablation reduces it.
- [ ] Select `dominant-gpu-pass` only when one named ablation produces a materially larger measured GPU delta than other arms with bounded confidence and valid counters.
- [ ] Select `queue-or-present-scheduling` only when drawable/queue/present evidence dominates while measured renderer GPU work is within budget. Unsupported queue/present evidence cannot select it.
- [ ] Contradiction, excessive marker overhead, missing frame joins, untrusted timestamps, dropped/lagged samples beyond bounds, or invalid capture yields `unverifiable` with the exact missing probe/experiment.
- [ ] Implement deterministic JSON/Markdown CLI output containing raw evidence refs, distributions, correlations, ablation deltas, selected direction, rejected alternatives, confidence, and the narrow question Stage 5B must design around.
- [ ] Add `profiler:analyze:gpu` and run focused tests plus the recovery analyzer suite.
- [ ] Commit only Task 5 files: `feat(profiler): select GPU optimization direction from evidence`.

### Task 6: Run the reference captures and close Stage 5A without speculating Stage 5B

**Files:**

- Create: `docs/research/2026-08-25-native-gpu-driver-evidence.md`
- Modify: `docs/superpowers/specs/2026-08-25-canvas-performance-recovery-design.md`

**Interfaces:**

- Consumes: release `real-file` and `heavy-mixed` exact replays, all evidence/ablation outputs, reference hardware qualification.
- Produces: reviewed evidence record and a go/no-go for a separate Stage 5B design.

- [ ] Capture OFF and profiled baseline replays plus every ablation on the named reference Mac. Record build/git identity, CPU/GPU/backend, viewport/DPR/refresh, clocks, probe states, thermal/power state, raw sample counts, loss/lag, and overhead qualification.
- [ ] Require exact non-empty intended content and OFF/LIGHT pixel parity for baseline legs, zero unexplained trace breaks/loss, and trusted frame joins. Ablated visual legs remain clearly labeled non-parity diagnostic evidence.
- [ ] Report baseline native CPU p95, GPU p95, present cadence, and confirmed input-to-present p95 against final targets (`16.7/16.7/33.4 ms`) without claiming Stage 5A fixed a failure.
- [ ] Run `pnpm profiler:test:integrity`, `pnpm profiler:test:recovery`, all Stage 1–4 structural/benchmark gates, `pnpm profiler:bench:gpu-overhead`, the native ablation bench, and `pnpm profiler:analyze:gpu`.
- [ ] Write the evidence document with the selected direction or `unverifiable`, rejected alternatives, trust limits, raw command lines, machine-result digests, and the exact Stage 5B design question.
- [ ] If the direction changes renderer topology, caching, tiling, scheduling, or visual policy, update only the umbrella spec's Stage 5A evidence reference and create a new Stage 5B design in a later review. Do not add an implementation plan in this task.
- [ ] Commit the reviewed evidence/spec link only after a human approves the Stage 5A conclusion: `docs(perf): record native GPU driver evidence`.
