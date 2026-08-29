# Profiler Trace Integrity and Capture Qualification Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every captured session state exactly where evidence was lost, avoid fabricated producer-prefix gaps, qualify whether absolute latency conclusions are admissible, and resolve input-to-present latency only against the explicitly corresponding presented visual update.

**Architecture:** Extend the existing additive v2 trace contract instead of replacing NDJSON. Each producer advertises its session-local sequence base before performance records; exact loss ledgers remain separated by transport layer and are repeated at session stop. A pure capture-qualification pass turns environment, capability, trust, completeness, and loss evidence into `qualified`, `disqualified`, or `incomplete`. The input identity already carried by the compact frame context is joined to an explicit presented-frame identity; pixel-confirmed and frame-presented confirmation remain distinguishable.

**Tech Stack:** TypeScript 5, Vitest, Rust 2021, Cargo tests, Tauri 2, generated JSON/TypeScript/Rust trace schema, NDJSON.

**Spec:** [`../specs/2026-08-25-canvas-performance-recovery-design.md`](../specs/2026-08-25-canvas-performance-recovery-design.md)

## Global Constraints

- Preserve v1 parsing and all existing numeric IDs. All schema changes are additive and checked against the compatibility map.
- A producer prefix is missing only when an advertised `sequenceBase` proves it. The first observed record is not implicitly compared with sequence `1`.
- Track TS pending-queue loss, native recorder loss, runtime/sink loss, causal-reference overflow, and writer rejection as separate counters. Never use one aggregate as a substitute for a layer-specific count.
- Every bounded causal list records the exact number omitted, including counts larger than `u32`.
- Debug, unsupported, corrupt, incomplete, or unsynchronized captures remain parseable but are ineligible for absolute-latency pass verdicts.
- A missed heartbeat means a missed event-loop heartbeat window. It is not renamed or upgraded to a UI freeze without queue, transport, render, and present evidence.
- Input latency resolves only with explicit `inputSeq` identity and either pixel confirmation or a native presented-frame record that carries the exact committed visual revision. Timestamp proximity is never sufficient.
- Keep recorder work bounded and DEV-only. Do not add per-node records to the normal frame path.
- Preserve unrelated changes in the dirty worktree. Stage and commit only files listed by the current task.

---

### Task 1: Extend the generated trace contract with sequence and qualification evidence

**Files:**

- Modify: `packages/render-core/schema/profiler-trace-v2.json`
- Modify: `scripts/generate-profiler-trace.ts`
- Modify: `packages/renderer/src/render-core/trace/generated/profilerTraceV2.ts` (generated)
- Modify: `packages/render-core/src/trace/generated_schema_v2.rs` (generated)
- Modify: `packages/renderer/src/render-core/trace/traceTypes.ts`
- Modify: `packages/renderer/__tests__/render-core/trace/profilerTraceSchema.test.ts`
- Modify: `packages/render-core/tests/trace_schema_v2.rs`

**Interfaces:**

- Consumes: existing `TraceCapabilitiesV2`, v2 compatibility map, compact frame context.
- Produces: generated `TraceProbeId`, `TraceClockId`, additive capability/session fields, exact loss-source vocabulary.

- [ ] Add failing schema tests that prove existing IDs do not move and the generated fixture round-trips these exact shapes:

```ts
interface TraceCapabilitiesV2 {
  readonly v: 2;
  readonly producerId: TraceProducerId;
  readonly sequenceBase: TraceProducerSeq;
  readonly recordKinds: readonly TraceRecordKind[];
  readonly actions: readonly TraceAction[];
  readonly subjects: readonly TraceSubject[];
  readonly reasons: readonly TraceReason[];
}

type TraceLossSource =
  | 'ts-pending-queue'
  | 'native-recorder'
  | 'native-runtime'
  | 'causal-overflow'
  | 'session-writer';
```

- [ ] Run `pnpm --filter=@repo/renderer test -- profilerTraceSchema.test.ts` and `cargo test --manifest-path packages/render-core/Cargo.toml --test trace_schema_v2`; confirm the new fields and IDs are absent.
- [ ] Add durable `probeIds`, `clockIds`, and `lossSourceIds` maps to the schema and compatibility block. Include probes for `ts-routing`, `native-cpu`, `gpu-timestamps`, `queue`, `present`, `pixel-verification`, and `input-to-present`; include clocks for `performance-now`, `rust-instant`, `metal-gpu`, and `display-present`.
- [ ] Generate branded TS IDs and Rust constants without changing the compact frame-context wire layout. `sequenceBase` belongs to the JSON capability record, not every record.
- [ ] Make the generator reject removal or renumbering of probe, clock, loss-source, producer, record, action, subject, reason, confidence, priority, and site IDs.
- [ ] Run `pnpm gen:profiler-trace`, both focused tests, and `pnpm exec tsx scripts/generate-profiler-trace.ts --check`; confirm deterministic output.
- [ ] Commit only Task 1 files: `feat(profiler): extend trace qualification contract`.

### Task 2: Advertise producer bases and persist exact layer-specific loss ledgers

**Files:**

- Modify: `packages/renderer/src/render-core/trace/CanvasTraceRecorder.ts`
- Modify: `packages/renderer/src/render-core/trace/traceTypes.ts`
- Modify: `packages/renderer/__tests__/render-core/trace/CanvasTraceRecorder.test.ts`
- Modify: `packages/client/product/src/features/editor/devtools/tabs/performance/ContinuousProfileRecorder.ts`
- Modify: `packages/client/product/src/features/editor/devtools/tabs/performance/profileSessionRecords.ts`
- Modify: `packages/client/product/__tests__/editor/devtools/performance/ContinuousProfileRecorder.test.ts`
- Modify: `packages/render-core/src/trace/record.rs`
- Modify: `packages/render-core/src/trace/recorder.rs`
- Modify: `packages/render-core/src/trace/sink.rs`
- Modify: `packages/render-core/src/native_api/loop.rs`
- Modify: `packages/render-core/tests/trace_recorder.rs`
- Modify: `packages/render-core/tests/trace_sink.rs`
- Modify: `packages/render-core/tests/trace_frame_commit.rs`
- Modify: `apps/native/src-tauri/src/native_profile_trace.rs`
- Modify: `apps/native/src-tauri/tests/native_profile_trace.rs`
- Modify: `apps/native/src-tauri/plugins/tauri-plugin-crystal-dev-profile/src/lib.rs`

**Interfaces:**

- Consumes: recorder admission/drop counters and session coordinator persistence health.
- Produces: one capability record per active producer, retryable loss records, terminal per-source loss totals.

- [ ] Add failing TS and Rust tests for non-one sequence bases, recorder rejection, native sink full/closed, causal overflow above `u32::MAX`, writer rejection, and a stop immediately after a failed health-record write.

```ts
expect(drain.records[0]).toMatchObject({
  kind: 'trace-capabilities',
  producerId: 2,
  sequenceBase: 41,
});
expect(drain.sessionStop.losses).toEqual([
  { source: 'native-runtime', count: 3, reported: 2 },
  { source: 'session-writer', count: 1, reported: 0 },
]);
```

- [ ] Run the focused recorder, sink, frame-commit, and native-profile tests; confirm they fail because bases and terminal loss totals are not represented.
- [ ] Emit `trace-capabilities` as the first admitted record for every TS and native producer and set `sequenceBase` to that record's actual sequence. A recorder restored with a later initial sequence must advertise that later base.
- [ ] Replace transient aggregate-only loss bookkeeping with a `LossLedger` keyed by `TraceLossSource`, storing `occurred`, `reported`, and `carriedToStop` as JSON-safe `u64`/number values. Successful health emission advances only the matching source's `reported` count.
- [ ] Keep causal overflow exact through the existing bounded sample field and repeat its terminal total in the ledger. Do not infer omitted count from `maxCauseRefs`.
- [ ] Make TS pending-queue loss survive retry-batch failure and appear in the v1 terminal `droppedCount` and v2 terminal ledger without double counting. Keep v1 compatibility unchanged.
- [ ] Make the native coordinator append the final loss ledger before closing the session. If final append fails, encode the writer rejection in the session coordinator's terminal persistence health returned to the host.
- [ ] Run all focused tests, then `pnpm profiler:test:foundation`; confirm zero unreported loss in clean fixtures and exact nonzero counts in fault-injection fixtures.
- [ ] Commit only Task 2 files: `fix(profiler): account for every trace loss source`.

### Task 3: Parse advertised bases and qualify capture trust

**Files:**

- Create: `packages/renderer/src/render-core/trace/analyzer/captureQualification.ts`
- Create: `packages/renderer/__tests__/render-core/trace/captureQualification.test.ts`
- Modify: `packages/client/product/src/platform/ClientHost.ts`
- Modify: `packages/client/product/src/features/editor/devtools/tabs/performance/usePerformanceTab.ts`
- Modify: `packages/client/product/__tests__/editor/devtools/performance/ContinuousProfileRecorder.test.ts`
- Modify: `apps/native/src-tauri/plugins/tauri-plugin-crystal-dev-profile/src/lib.rs`
- Modify: `apps/native/__tests__/profileRecording.architecture.test.ts`
- Modify: `packages/renderer/src/render-core/trace/analyzer/profileTraceParser.ts`
- Modify: `packages/renderer/src/render-core/trace/analyzer/profilerHealthAnalyzer.ts`
- Modify: `packages/renderer/src/render-core/trace/analyzer/index.ts`
- Modify: `packages/renderer/__tests__/render-core/trace/profileTraceParser.test.ts`
- Modify: `packages/renderer/__tests__/render-core/trace/profilerHealthAnalyzer.test.ts`

**Interfaces:**

- Consumes: parsed v1/v2 records, capability inventory, per-source loss totals.
- Produces: `CaptureQualification` and correctly scoped sequence/heartbeat findings.

- [ ] Add failing parser cases for: first observed native sequence `81` with no advertisement; advertised base `81`; advertised base `80` with first observation `81`; a gap between `81` and `83`; and conflicting capability records.

```ts
expect(parse(unadvertised81).issues).not.toContainEqual(
  expect.objectContaining({ kind: 'sequence-gap' }),
);
expect(parse(advertised80Starts81).issues).toContainEqual(
  expect.objectContaining({ kind: 'sequence-gap', missingCount: 1 }),
);
```

- [ ] Run `pnpm --filter=@repo/renderer test -- profileTraceParser.test.ts`; confirm the current parser fabricates the unadvertised prefix gap.
- [ ] Change `validateProducerSequences` so the first observed value is compared only with the unique advertised base. Continue treating every interior gap and duplicate/conflicting sequence as a parse issue.
- [ ] Implement this pure qualification seam:

```ts
export interface CaptureQualification {
  readonly status: 'qualified' | 'disqualified' | 'incomplete';
  readonly absoluteLatencyEligible: boolean;
  readonly reasons: readonly CaptureQualificationReason[];
  readonly environment: CaptureEnvironment;
  readonly probes: ReadonlyMap<TraceProbeId, ProbeQualification>;
  readonly clocks: readonly ClockQualification[];
  readonly losses: readonly QualifiedLossSource[];
}

export function qualifyCapture(
  result: ProfileTraceParseResult,
): CaptureQualification;
```

- [ ] Extend `ProfileRecordingStart` and the v2 session-start record with build mode, build/git identity, viewport device size, DPR, observed refresh interval, profiler mode, and enabled probes. Populate them at `usePerformanceTab` from build constants and the active canvas/renderer host; no analyzer may infer them from filenames or user-agent strings.
- [ ] Have the native session coordinator add OS/CPU class, GPU/adapter, renderer backend, native clock sources, and synchronization support from the host that owns those facts. Add architecture tests that every v2 session-start contains the full qualification object while v1 output remains byte-compatible.
- [ ] Record and validate all qualification facts from session-start/capability records. Unknown required fields yield `incomplete`; debug mode, corrupt identity, untrusted clock, or explicit unsupported required probes yield `disqualified` for absolute latency.
- [ ] Change the heartbeat finding text and test vocabulary to `event-loop-heartbeat-missed`. Its `missingEvidence` must list queue, transport, render, and present probes independently; it must never emit `freeze` as a conclusion.
- [ ] Add tests proving corrupt/incomplete captures remain analyzable, but `absoluteLatencyEligible` is false and any absolute SLO consumer must return `unverifiable`.
- [ ] Run the three focused test files and `pnpm --filter=@repo/renderer check-types`.
- [ ] Commit only Task 3 files: `feat(profiler): qualify capture trust and completeness`.

### Task 4: Carry input identity to explicit presentation confirmation

**Files:**

- Modify: `packages/renderer/src/render-core/latency/inputLatency.ts`
- Modify: `packages/renderer/src/render-core/latency/InputLatencyProbe.ts`
- Modify: `packages/renderer/src/render-core/latency/index.ts`
- Create: `packages/renderer/__tests__/render-core/latency/InputLatencyProbe.test.ts`
- Modify: `packages/renderer/src/render-core/trace/causalFrameContext.ts`
- Modify: `apps/native/src/host/render-core/nativeFrameCodec.ts`
- Modify: `apps/native/src/host/tauriRenderCoreHost.ts`
- Modify: `apps/native/__tests__/host/frameCommitParity.test.ts`
- Modify: `apps/native/__tests__/host/tauriRenderCoreHost.test.ts`
- Modify: `packages/render-core/src/native_api/loop.rs`
- Modify: `packages/render-core/src/trace/record.rs`
- Modify: `packages/render-core/tests/trace_frame_commit.rs`

**Interfaces:**

- Consumes: `inputSeq`, committed scene/viewport revisions, native presented frame identity, optional pixel sampler.
- Produces: confirmed, superseded, unpainted, timed-out, and unsupported latency samples with explicit confirmation kind.

- [ ] Add failing tests for the full lifecycle: matching pixel confirmation, matching native presented-frame confirmation, a later unrelated present, coalesced/superseded input, unpainted input, timeout, and a host with neither sampler nor present identity.

```ts
expect(samples).toEqual([
  {
    kind: 'confirmed',
    confirmation: 'presented-frame',
    inputSeq: 7,
    frameId: 44,
    sceneRevision: 12,
    viewportRevision: 3,
    latencyMs: 18,
  },
]);
```

- [ ] Run the focused latency and frame-commit tests; confirm temporal frame arrival cannot currently satisfy the explicit identity assertion.
- [ ] Replace timestamp-only probe inputs with:

```ts
interface InputVisualIdentity {
  readonly inputSeq: number;
  readonly sceneRevision: number;
  readonly viewportRevision: number;
}

interface PresentedVisualIdentity extends InputVisualIdentity {
  readonly frameId: number;
  readonly presentedAtMs: number;
}
```

- [ ] Carry the identity through `CausalContextStore`, the existing compact frame context, native frame commit, render summary, and present record. The native host may resolve `presented-frame` only after `end_frame` succeeds for the matching context.
- [ ] Keep the web pixel sampler's stronger `pixel` confirmation. A fingerprint without sampled changed pixels cannot emit `confirmation: 'pixel'`.
- [ ] On queue coalescing, resolve older pending inputs as `superseded`; on a matching commit that produces no visual work, resolve as `unpainted`; on missing capability, emit `unsupported` instead of a numeric latency.
- [ ] Add an integration test from input mark through encoded `frame_commit` to the decoded native present record. Assert that changing only timestamps cannot alter which input resolves.
- [ ] Run all focused tests, `pnpm profiler:test:foundation`, and the recorder overhead benchmark. Confirm the existing recorder-core upper bound remains at or below 2% of a 16.7 ms frame budget.
- [ ] Commit only Task 4 files: `feat(profiler): confirm input latency at presentation`.

### Task 5: Add release/reference capture qualification gates

**Files:**

- Create: `scripts/qualify-profile.ts`
- Create: `packages/renderer/__tests__/render-core/trace/fixtures/qualified-session.ndjson`
- Create: `packages/renderer/__tests__/render-core/trace/fixtures/disqualified-debug-session.ndjson`
- Create: `packages/renderer/__tests__/render-core/trace/fixtures/interrupted-session.ndjson`
- Create: `packages/renderer/__tests__/render-core/trace/qualifyProfileCli.test.ts`
- Modify: `package.json`

**Interfaces:**

- Consumes: one NDJSON file and the pure parser/qualification APIs.
- Produces: deterministic JSON qualification and process status for structural gates.

- [ ] Add a failing CLI test that runs the three fixtures and asserts stable JSON, exit `0` for structurally valid but disqualified captures, and exit `2` only for failed required gates.
- [ ] Run `pnpm --filter=@repo/renderer test -- qualifyProfileCli.test.ts`; confirm the command is missing.
- [ ] Implement `pnpm profiler:qualify -- <file> [--require-absolute]`. Default mode reports qualification without rejecting debug evidence; `--require-absolute` exits `2` when `absoluteLatencyEligible` is false.
- [ ] Include counts for unexplained broken references, interior gaps, proven prefix gaps, unreported losses by source, malformed/interrupted records, and unavailable probes. Output must be stable under identical input.
- [ ] Add `profiler:test:integrity` to root `package.json` and make it run schema drift, parser, health, qualification, latency, TS/native loss fault tests, and the three CLI fixtures.
- [ ] Run `pnpm profiler:test:integrity`, `pnpm profiler:test:foundation`, and `pnpm profiler:bench:foundation`; record the exact results in the implementation handoff.
- [ ] Commit only Task 5 files: `test(profiler): gate trace integrity and qualification`.
