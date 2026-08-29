# Causal Canvas Profiler Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Establish a versioned causal trace, bounded TS and native flight recorders, a native persistence path independent of WebContent, frame-commit correlation, heartbeat/watchdog evidence, and profiler-health analysis without adding domain-specific canvas findings yet.

**Architecture:** `profiler-trace-v2.json` is the only hand-edited cross-runtime vocabulary. Generated TS and Rust modules expose the same record IDs, producer IDs, binary layouts, and bounds. TS and Rust each own a producer-local monotonic sequence and bounded recorder. `frame_commit` v2 carries a compact causal envelope in the existing binary command, and the native render thread emits into a non-blocking `TraceSink`. A native adapter drains through a bounded worker channel into the existing profile-session coordinator, so filesystem persistence survives a stalled WebContent process. The first analyzer slice validates capabilities, producer order, causal references, data loss, heartbeat incidents, and recorder health; it deliberately does not infer tiling or subsystem performance causes.

**Tech Stack:** TypeScript 5, Vitest, Rust 2021, Cargo tests, Tauri 2, NDJSON, generated little-endian binary contracts.

**Spec:** [`../specs/2026-08-23-causal-canvas-profiler-design.md`](../specs/2026-08-23-causal-canvas-profiler-design.md)

## Global Constraints

- Keep legacy v1 `react-commit`, `render-frame`, `records-dropped`, `session-start`, and `session-stop` lines readable. New causal records use `v: 2`, `producerId`, and `producerSeq`; file order is persistence order, not a false cross-runtime global sequence.
- Use `TraceRef = { producerId, producerSeq }` for every explicit edge. Never correlate TS and Rust by timestamp proximity when an identity is available.
- Treat producer sequences as unsigned safe integers in JSON and unsigned 64-bit integers on binary wires. Reject TS values outside `0..Number.MAX_SAFE_INTEGER` before encoding.
- `OFF` performs no recording work outside the direct development guard. `LIGHT` starts with the recording session. `DEEP` is bounded to one incident and may be entered manually or by a trigger.
- Initial limits are fixed by the approved spec: TS LIGHT ring `2_000 ms / 8 MiB`, native LIGHT ring `2_000 ms / 16 MiB`, post-trigger `1_000 ms`, repeated-trigger extension to `5_000 ms`, persisted incident detail `32 MiB`, top subjects `8`, node sample `16 + count + stable digest`.
- Overflow preserves correctness and profiler-health records ahead of performance detail and emits exact `records-dropped` scope/count records. A loss is never represented as zero work.
- Do not persist text, names, document payloads, font/image bytes, or absolute user paths. Source catalog paths are repository-relative.
- Do not expand the fixed frame-metrics block with variable causal detail. It remains a summary/readback contract.
- Do not perform filesystem I/O, JSON serialization, heap-unbounded sends, or blocking channel sends on React callbacks or the render thread.
- Production bundles must contain no active recorder, heartbeat, profile command, or source catalog path. Development-only code remains behind the direct `import.meta.env.DEV` / `debug_assertions` boundaries.
- Every new analyzer conclusion cites raw record references, declares `high-confidence`, `suspected`, or `unverifiable`, and lists missing evidence. This plan only ships profiler-health findings.
- Preserve unrelated changes in the dirty worktree. Stage and commit only the files named by the current task.

## Target File Structure

```text
packages/render-core/schema/profiler-trace-v2.json              # vocabulary, source-site catalog, wire bounds
scripts/generate-profiler-trace.ts                              # deterministic TS/Rust/fixture generator
packages/renderer/src/render-core/trace/
  generated/profilerTraceV2.ts                                  # generated IDs/layouts
  traceTypes.ts                                                 # branded TS identities and public records
  BoundedTraceRing.ts                                           # time/byte/priority bounded ring
  CanvasTraceRecorder.ts                                        # OFF/LIGHT/DEEP state machine
  causalFrameContext.ts                                         # current TS causal context + frame envelope
  analyzer/profileTraceParser.ts                                # mixed v1/v2 parser and capability inventory
  analyzer/profilerHealthAnalyzer.ts                            # health-only findings
packages/renderer/__tests__/render-core/trace/                   # schema, ring, recorder, parser tests
packages/render-core/src/trace/
  mod.rs                                                        # public trace API
  generated_schema_v2.rs                                        # generated Rust IDs/layouts
  record.rs                                                     # fixed-size native trace records
  recorder.rs                                                   # bounded native recorder and watchdog state
  sink.rs                                                       # non-blocking TraceSink + drain adapter
packages/render-core/tests/trace_*.rs                            # Rust schema/recorder/sink tests
apps/native/src/host/render-core/nativeFrameCodec.ts             # frame_commit v1/v2 encoder
apps/native/src/host/tauriRenderCoreHost.ts                      # commit identity and coalescing evidence
apps/native/src/host/profileRecording.ts                         # start/heartbeat/stop orchestration
apps/native/src-tauri/src/native_profile_trace.rs                # render TraceSink -> writer worker adapter
apps/native/src-tauri/src/commands.rs                            # trace start/heartbeat/stop commands
apps/native/src-tauri/src/lib.rs                                 # trace controller lifetime and host wiring
apps/native/src-tauri/plugins/tauri-plugin-crystal-dev-profile/  # one serialized session coordinator
packages/client/product/src/features/editor/devtools/tabs/performance/
  profileSessionRecords.ts                                       # mixed v1 summaries and v2 causal lines
  ContinuousProfileRecorder.ts                                  # LIGHT lifecycle, heartbeat, health counters
```

---

### Task 1: Generate the cross-runtime v2 trace contract

**Files:**

- Create: `packages/render-core/schema/profiler-trace-v2.json`
- Create: `scripts/generate-profiler-trace.ts`
- Create: `packages/renderer/src/render-core/trace/generated/profilerTraceV2.ts`
- Create: `packages/render-core/src/trace/generated_schema_v2.rs`
- Create: `packages/renderer/__tests__/render-core/trace/profilerTraceSchema.test.ts`
- Create: `packages/render-core/tests/trace_schema_v2.rs`
- Modify: `packages/render-core/src/lib.rs`
- Create: `packages/render-core/src/trace/mod.rs`
- Modify: `package.json`

- [ ] Write the failing TS drift/fixture test. It must run the generator with `--check`, assert byte-for-byte generated output, and round-trip the generated fixture containing every producer, record kind, event action, subject, reason, and optional causal field.

```ts
expect(runGenerator(['--check'])).toEqual({ status: 0, stderr: '' });
expect(decodeTraceFixture(TRACE_V2_ROUND_TRIP_FIXTURE)).toEqual(
  TRACE_V2_ROUND_TRIP_EXPECTED,
);
```

- [ ] Run `pnpm --filter=@repo/renderer test -- profilerTraceSchema.test.ts` and confirm it fails because the generator/schema do not exist.
- [ ] Define the schema with these exact top-level constants and discriminants:

```json
{
  "schemaVersion": 2,
  "binaryMagic": 1129468995,
  "binaryVersion": 2,
  "maxJsonSafeInteger": 9007199254740991,
  "maxCauseRefs": 8,
  "maxSubjectSamples": 16,
  "maxSitePathBytes": 512,
  "producers": ["ts", "native-render", "native-watchdog", "session-writer", "wasm-render"],
  "recordKinds": ["trace-capabilities", "trace-context", "scenario-marker", "gesture-marker", "frame-summary", "canvas-event", "incident-start", "incident-stop", "profiler-health", "records-dropped", "session-stop"],
  "actions": ["signal", "invalidate", "schedule", "lookup", "allocate", "process", "raster", "compose", "finalize", "present", "drop", "stall"],
  "priorities": ["performance", "correctness", "health"],
  "sites": [
    { "id": 1, "key": "ts.profile.session-start", "path": "packages/client/product/src/features/editor/devtools/tabs/performance/ContinuousProfileRecorder.ts", "symbol": "ContinuousProfileRecorder.start" },
    { "id": 2, "key": "ts.profile.heartbeat", "path": "packages/client/product/src/features/editor/devtools/tabs/performance/ContinuousProfileRecorder.ts", "symbol": "ContinuousProfileRecorder.heartbeat" },
    { "id": 3, "key": "ts.native.frame-commit", "path": "apps/native/src/host/tauriRenderCoreHost.ts", "symbol": "flushFrame" },
    { "id": 4, "key": "ts.native.queue-coalesced", "path": "apps/native/src/host/render-core/NativeInvokeQueue.ts", "symbol": "replaceCoalesced" },
    { "id": 5, "key": "rust.native.frame-commit", "path": "packages/render-core/src/native_api/frame_commit.rs", "symbol": "decode_frame" },
    { "id": 6, "key": "rust.render.frame", "path": "packages/render-core/src/native_api/loop.rs", "symbol": "render_until_full" },
    { "id": 7, "key": "rust.render.present", "path": "packages/render-core/src/native_api/loop.rs", "symbol": "present_frame" },
    { "id": 8, "key": "rust.watchdog.heartbeat-missing", "path": "packages/render-core/src/trace/recorder.rs", "symbol": "NativeTraceControl.watchdog_tick" },
    { "id": 9, "key": "rust.profile.sink", "path": "apps/native/src-tauri/src/native_profile_trace.rs", "symbol": "NativeProfileTraceSink.try_emit" },
    { "id": 10, "key": "rust.profile.writer", "path": "apps/native/src-tauri/plugins/tauri-plugin-crystal-dev-profile/src/lib.rs", "symbol": "ProfileSessionCoordinator.append_native_ndjson" }
  ]
}
```

  `1129468995` is the little-endian `CTRC` magic. Add subject IDs for `session`, `input`, `gesture`, `scene`, `viewport`, `commit`, `queue`, `frame`, `tile`, `node`, `text`, `chrome`, `geometry`, `interaction`, `memory`, `transport`, `gpu`, `present`, and `profiler`. Add reason IDs required by the spec trigger list, including `manual`, `deadline-miss`, `queue-coalesced`, `heartbeat-missing`, `broken-causal-lineage`, `records-dropped`, `sink-degraded`, and `unsupported-capability`. Use numeric IDs that never depend on array position after generation; the generator rejects duplicate/renumbered IDs, non-repository-relative site paths, missing symbols, and removal of a checked-in compatibility entry.
- [ ] Generate these exact shared wire shapes in both languages:

```ts
export interface TraceRefV2 { producerId: TraceProducerId; producerSeq: number }
export interface CompactFrameContextV2 {
  commitRef: TraceRefV2;
  causeRef?: TraceRefV2;
  sceneRevision?: number;
  viewportRevision?: number;
  inputSeq?: number;
  gestureSeq?: number;
  scenarioStepSeq?: number;
}
export const TRACE_V2_LIMITS = {
  maxCauseRefs: 8,
  maxSubjectSamples: 16,
  maxSitePathBytes: 512,
} as const;
export interface TraceSiteV2 { id: TraceSiteId; key: string; path: string; symbol: string }
export const TRACE_SITE_CATALOG: ReadonlyMap<TraceSiteId, TraceSiteV2>;
```

  The binary fixture uses presence flags plus little-endian `u16 producerId` and `u64 producerSeq/revision` fields. TS decoding converts `bigint` only after checking `<= Number.MAX_SAFE_INTEGER`.
- [ ] Add `gen:profiler-trace` to root `package.json` and make the generator support exactly `--write` and `--check`; `--check` prints every stale output and exits non-zero without writing.
- [ ] Export `pub mod trace;` from render-core and include only the generated module from `trace/mod.rs` at this step.
- [ ] Write the Rust test that decodes the TS fixture, re-encodes it byte-identically, and rejects unknown major versions, truncated optional fields, excessive cause refs, and a `u64` that cannot be represented safely by TS.
- [ ] Run `pnpm gen:profiler-trace`, the focused TS test, and `cargo test --manifest-path packages/render-core/Cargo.toml --test trace_schema_v2`; confirm both pass.
- [ ] Commit only Task 1 files: `feat(profiler): generate causal trace contract`.

### Task 2: Add typed TS identities and a bounded flight recorder

**Files:**

- Create: `packages/renderer/src/render-core/trace/traceTypes.ts`
- Create: `packages/renderer/src/render-core/trace/BoundedTraceRing.ts`
- Create: `packages/renderer/src/render-core/trace/CanvasTraceRecorder.ts`
- Create: `packages/renderer/src/render-core/trace/causalFrameContext.ts`
- Create: `packages/renderer/src/render-core/trace/index.ts`
- Create: `packages/renderer/__tests__/render-core/trace/BoundedTraceRing.test.ts`
- Create: `packages/renderer/__tests__/render-core/trace/CanvasTraceRecorder.test.ts`
- Create: `packages/renderer/__tests__/render-core/trace/causalFrameContext.test.ts`

- [ ] Write failing ring tests for time eviction, byte eviction, exact dropped counts, and priority admission. Use an injected clock/size estimator; no test sleeps.

```ts
const ring = new BoundedTraceRing({ maxAgeMs: 2_000, maxBytes: 128, now: clock.now });
ring.push(performanceRecord(1, 80));
ring.push(healthRecord(2, 80));
expect(ring.snapshot()).toEqual({ records: [healthRecord(2, 80)], dropped: { performance: 1 } });
```

- [ ] Run `pnpm --filter=@repo/renderer test -- BoundedTraceRing.test.ts` and confirm the missing module failure.
- [ ] Implement branded `TraceProducerId`, `TraceProducerSeq`, `TraceSiteId`, `TraceIncidentId`, `TraceRef`, `CausalEnvelope`, `TraceRecordV2`, `TraceCapabilitiesV2`, and `ProfilerHealthV2`. `makeTraceRef` and every decoder validate finite safe non-negative integers.
- [ ] Implement `BoundedTraceRing` as an insertion-ordered ring with `maxAgeMs`, `maxBytes`, and three admission lanes. It must evict oldest `performance`, then `correctness`, then `health`; if only equal/higher-priority records remain, reject the incoming record and increment the correct dropped scope. Size accounting uses the encoded byte count supplied by the caller, not object-count estimates.
- [ ] Write failing recorder tests for `OFF`, `LIGHT`, manual/automatic `DEEP`, the 1-second post-window, repeated-trigger extension capped at 5 seconds, the 32 MiB incident cap, top-eight deterministic admission, and bounded node samples (`16`, total, stable digest).
- [ ] Implement this public seam without importing React, Tauri, or filesystem modules:

```ts
export interface CanvasTraceRecorderOptions {
  producerId: TraceProducerId;
  nowMonotonicMs: () => number;
  encodeRecord: (record: TraceRecordV2) => Uint8Array;
  lightMaxAgeMs?: number;
  lightMaxBytes?: number;
}
export interface CanvasTraceRecorder {
  mode(): 'off' | 'light' | 'deep';
  startLight(context: TraceSessionContext): void;
  nextRef(): TraceRef;
  record(input: TraceRecordInput): TraceRef | null;
  trigger(input: TraceTriggerInput): TraceIncidentId | null;
  stop(): TraceRecorderDrain;
  snapshotHealth(): ProfilerHealthV2;
}
```

  Default TS bounds are exactly `2_000 ms`, `8 * 1024 * 1024 bytes`, `1_000 ms`, `5_000 ms`, and `32 * 1024 * 1024 bytes`. Sequence allocation occurs only after admission; rejected records are represented by a subsequent `records-dropped` health record.
- [ ] Implement `CausalContextStore` as an explicit stack/token API, not ambient mutable globals:

```ts
const token = contexts.enter({ causeRef, sceneRevision, viewportRevision, inputSeq, gestureSeq });
try { /* synchronous frame construction */ } finally { contexts.leave(token); }
const frame = contexts.commit(recorder.nextRef());
```

  It rejects out-of-order token release and preserves the immediate `causeRef` exactly.
- [ ] Run all three focused tests and `pnpm --filter=@repo/renderer check-types`; confirm green.
- [ ] Commit only Task 2 files: `feat(profiler): add bounded TypeScript flight recorder`.

### Task 3: Add the Rust recorder, non-blocking sink, and drain adapter

**Files:**

- Create: `packages/render-core/src/trace/record.rs`
- Create: `packages/render-core/src/trace/recorder.rs`
- Create: `packages/render-core/src/trace/sink.rs`
- Modify: `packages/render-core/src/trace/mod.rs`
- Create: `packages/render-core/tests/trace_recorder.rs`
- Create: `packages/render-core/tests/trace_sink.rs`

- [ ] Write failing Rust tests covering the native defaults (`2_000 ms / 16 MiB`), byte/time eviction, priority preservation, exact loss accounting, trigger pre/post windows, five-second extension cap, and a sink that returns `Full` without blocking.
- [ ] Run `cargo test --manifest-path packages/render-core/Cargo.toml --test trace_recorder --test trace_sink` and confirm the missing API failure.
- [ ] Implement fixed-size/lightweight native `TraceRecord` values. Per-frame recording may copy compact IDs, counters, durations, and bounded samples; it may not own user strings or payload bytes. Use an injected `TraceClock` in tests and `Instant` in production.
- [ ] Add this deep seam:

```rust
pub trait TraceSink: Send + Sync + 'static {
    fn try_emit(&self, batch: TraceBatch) -> TraceSinkStatus;
}

pub enum TraceSinkStatus { Accepted, Full, Closed }

#[derive(Clone)]
pub struct NativeTraceControl { /* Arc to recorder/watchdog state */ }

pub struct NativeTraceRuntime { /* render-thread recorder + sink */ }
```

  `TraceBatch` owns one bounded binary buffer. `try_emit` is called only after a drain point and must never block. `Full` and `Closed` retain evidence in the ring, increment sink-loss health, and never crash rendering.
- [ ] Implement `DrainTraceSink`, a second real adapter backed by a bounded in-memory queue with `drain(max_bytes)`. This is the WASM/TS consumption seam; no filesystem or Tauri dependency is allowed in render-core.
- [ ] Add a microbenchmark-style unit test with a counting allocator seam or preallocated-capacity assertion proving that steady LIGHT frame summaries perform no allocation after warm-up. Do not claim the overall 2% gate from this test.
- [ ] Run the focused Cargo tests and `cargo test --manifest-path packages/render-core/Cargo.toml --lib`; confirm green.
- [ ] Commit only Task 3 files: `feat(profiler): add native causal flight recorder`.

### Task 4: Carry causal identity through `frame_commit` and coalescing

**Files:**

- Modify: `apps/native/src/host/render-core/nativeFrameCodec.ts`
- Modify: `apps/native/src/host/tauriRenderCoreHost.ts`
- Modify: `apps/native/src/host/render-core/NativeInvokeQueue.ts`
- Modify: `apps/native/__tests__/host/frameCommitParity.test.ts`
- Modify: `apps/native/__tests__/host/tauriRenderCoreHost.test.ts`
- Modify: `apps/native/__tests__/host/NativeInvokeQueue.test.ts`
- Modify: `packages/render-core/src/native_api/frame_commit.rs`
- Modify: `packages/render-core/src/native_api/messages.rs`
- Modify: `packages/render-core/src/native_api/loop.rs`
- Modify: `packages/render-core/src/native_api/host.rs`
- Modify: `packages/render-core/src/native_api/mod.rs`
- Create: `packages/render-core/tests/trace_frame_commit.rs`

- [ ] Extend parity tests first. A v2 commit must round-trip `commitRef`, optional `causeRef`, revisions, input/gesture/scenario IDs; a v1 commit remains accepted with `context: None`; malformed context length rejects the whole frame before state mutation.
- [ ] Run `pnpm --filter=native test:macos -- frameCommitParity.test.ts tauriRenderCoreHost.test.ts NativeInvokeQueue.test.ts` and confirm the expected v2 failures.
- [ ] Reuse the header's existing bytes `8..12` as `context_len`. Keep the 12-byte header. For v1 it must be zero; for v2 the context block immediately follows the header and records follow the context. Rust accepts versions `1` and `2`; TS emits only `2` once a causal context is supplied.

```text
u32 magic | u16 version | u16 record_count | u32 context_len
[context bytes] [record headers and bodies]
```

- [ ] Change `encodeFrame(records, context?)` to validate every safe integer and use the generated compact-context encoder. Return `{ bytes, commitRef }`, so queue instrumentation never reparses binary data.
- [ ] Extend `TauriHostOptions` with optional development-only `traceRecorder` and `causalContexts`. Allocate one TS commit ref in `flushFrame`, snapshot the current causal envelope, and emit `schedule queue` before invoking. Empty settled frames still emit no commit and allocate no ID.
- [ ] Add an optional `onCoalesced` observer to `NativeInvokeQueue`. When a queued viewport commit is replaced, emit one `queue-coalesced` event containing the surviving commit ref plus a bounded sample of superseded commit refs, total count, and digest. The queue's production semantics and promise settlement remain unchanged.
- [ ] Decode v2 into:

```rust
pub struct DecodedFrameCommit<'a> {
    pub context: Option<CompactFrameContextV2>,
    pub records: Records<'a>,
}
```

  Pass the context through `Msg::FrameCommit` into the render loop. Emit native `process` and `frame-summary` records with `cause_ref = commit_ref`, then attach a newly allocated `nativeFrameId` to the render/present evidence.
- [ ] Add `RenderHost::spawn_with_trace(build, config, NativeTraceRuntime)`; keep `spawn` and all existing callers source-compatible by delegating with tracing disabled.
- [ ] Test that a coalesced viewport burst records every superseded identity, only the survivor reaches Rust, and the native frame points to that survivor. Also test v1 compatibility and a trace sink at capacity.
- [ ] Run the focused native Vitest tests, `pnpm --filter=native check-types:macos`, and `cargo test --manifest-path packages/render-core/Cargo.toml --features metal --test trace_frame_commit`; confirm green.
- [ ] Commit only Task 4 files: `feat(profiler): correlate native frame commits`.

### Task 5: Refactor the native writer into one serialized session coordinator

**Files:**

- Modify: `apps/native/src-tauri/plugins/tauri-plugin-crystal-dev-profile/src/lib.rs`
- Modify: `apps/native/src-tauri/plugins/tauri-plugin-crystal-dev-profile/Cargo.toml`
- Modify: `apps/native/src-tauri/plugins/tauri-plugin-crystal-dev-profile/build.rs`
- Modify: `apps/native/src-tauri/plugins/tauri-plugin-crystal-dev-profile/capabilities/development.json`
- Modify: `apps/native/__tests__/profileRecording.architecture.test.ts`

- [ ] Add failing plugin unit tests for interleaved WebContent/native batches, producer-local ordering, partial-write retry, native enqueue after WebContent inactivity, 32 MiB incident-detail rejection, and clean finalization after a degraded native sink.
- [ ] Run `cargo test --manifest-path apps/native/src-tauri/Cargo.toml -p tauri-plugin-crystal-dev-profile` and confirm the new coordinator API is missing.
- [ ] Extract the writer ownership behind a public cloneable `ProfileSessionCoordinator`. Keep one `BufWriter<File>` and one ordered worker lane per active session. Expose only:

```rust
impl ProfileSessionCoordinator {
    pub fn is_active(&self) -> bool;
    pub fn active_session_id(&self) -> Option<String>;
    pub fn append_native_ndjson(&self, session_id: &str, ndjson: Vec<u8>) -> Result<(), ProfileWriterError>;
    pub fn persistence_health(&self) -> ProfilePersistenceHealth;
}

pub fn coordinator<R: Runtime>(app: &AppHandle<R>) -> ProfileSessionCoordinator;
```

  WebContent `append` and native append serialize through the same worker. Writer order is file order; each producer's `producerSeq` remains authoritative. Validate that every native batch ends at a newline and is valid UTF-8 NDJSON before enqueueing.
- [ ] Keep the existing `begin`, `append`, and `finish` Tauri commands and ACL names unchanged. No filesystem path may be accepted from WebContent. The coordinator must flush native batches already accepted before writing `session-stop`.
- [ ] Change v2 session records to include a `session-writer` producer ref and persistence-health summary while still accepting the v1 stop payload from the current TS adapter during the migration.
- [ ] Update architecture tests to prove the plugin remains debug-only, the public coordinator does not expose a path setter, and production default capabilities still contain no profile permission.
- [ ] Run the plugin Cargo tests and `pnpm --filter=native test:macos -- profileRecording.architecture.test.ts`; confirm green.
- [ ] Commit only Task 5 files: `refactor(profiler): serialize profile session producers`.

### Task 6: Wire native trace persistence without WebContent

**Files:**

- Create: `apps/native/src-tauri/src/native_profile_trace.rs`
- Modify: `apps/native/src-tauri/src/lib.rs`
- Modify: `apps/native/src-tauri/src/platform/apple/host.rs`
- Modify: `apps/native/src-tauri/src/commands.rs`
- Create: `apps/native/src-tauri/tests/native_profile_trace.rs`
- Modify: `apps/native/__tests__/profileRecording.architecture.test.ts`

- [ ] Write a failing Rust integration test with a fake session coordinator. Fill the adapter queue, assert `TraceSink::try_emit` returns `Full` immediately, drain the worker, and verify native records are written without calling a WebContent append command.
- [ ] Run `cargo test --manifest-path apps/native/src-tauri/Cargo.toml -p crystal-native --test native_profile_trace` and confirm the missing adapter failure.
- [ ] Implement `NativeProfileTraceSink` with a bounded `sync_channel` plus an atomic byte reservation capped at `16 MiB`; channel slots bound item count and a compare-exchange reservation bounds total queued bytes. `try_emit` reserves bytes and calls only `try_send`; a failed send releases the reservation, and the worker releases it after consuming the batch. A named `crystal-profile-writer` worker decodes the generated native binary batch into v2 NDJSON and calls `ProfileSessionCoordinator::append_native_ndjson`.
- [ ] Add `native_trace: Mutex<Option<NativeTraceControl>>` and worker shutdown ownership to `AppState`. Construct the coordinator/adapter in Tauri setup, pass `NativeTraceRuntime` into `spawn_render_host`, and retain its control before exposing the host.
- [ ] Add debug-only native commands with structured errors:

```rust
profile_trace_start(session_id: String, context: TraceSessionContextV2)
profile_trace_heartbeat(session_id: String, heartbeat: TraceHeartbeatV2)
profile_trace_stop(session_id: String)
```

  `start` enters LIGHT, `heartbeat` updates only bounded atomic/mutex state, and `stop` drains accepted native batches before the plugin's session finalization. A stale session ID is rejected without affecting the active session.
- [ ] Ensure all three commands are absent from release composition through `#[cfg(debug_assertions)]` handler composition and extend the architecture test markers accordingly.
- [ ] Run the focused Rust integration test, `cargo test --manifest-path apps/native/src-tauri/Cargo.toml -p crystal-native --lib`, and native architecture test; confirm green.
- [ ] Commit only Task 6 files: `feat(profiler): persist native trace independently`.

### Task 7: Add WebContent heartbeat and a native watchdog incident

**Files:**

- Modify: `packages/client/product/src/platform/ClientHost.ts`
- Modify: `apps/native/src/host/profileRecording.ts`
- Modify: `apps/native/src/host/createNativeHost.ts`
- Modify: `packages/client/product/src/features/editor/devtools/tabs/performance/ContinuousProfileRecorder.ts`
- Modify: `packages/client/product/src/features/editor/devtools/tabs/performance/profileSessionRecords.ts`
- Modify: `packages/client/product/__tests__/editor/devtools/performance/ContinuousProfileRecorder.test.ts`
- Modify: `packages/client/product/__tests__/editor/devtools/performance/profileSessionRecords.test.ts`
- Modify: `apps/native/__tests__/host/profileRecording.test.ts`
- Modify: `packages/render-core/src/trace/recorder.rs`
- Modify: `packages/render-core/tests/trace_recorder.rs`
- Modify: `apps/native/src-tauri/src/commands.rs`
- Modify: `apps/native/src-tauri/tests/native_profile_trace.rs`

- [ ] Write failing TS tests using fake timers. Starting a session must call native trace start, LIGHT heartbeats must carry the last TS ref/context every `250 ms`, and stop must clear the timer and call native trace stop before writer finish. A delayed heartbeat must not enqueue React work.
- [ ] Extend `ProfileRecordingHost` with optional `startTrace`, `heartbeat`, and `stopTrace` operations so web-only hosts stay source-compatible. `createNativeProfileRecordingHost` maps them to the debug native commands; it never sends the profile path.
- [ ] Emit v2 `trace-capabilities` and `trace-context` at start, periodic `profiler-health` summaries, and a final health record before stop. Keep v1 measurement serialization unchanged for compatibility, but add `producerId/producerSeq` only to v2 records.
- [ ] Write failing Rust tests with an injected monotonic clock. A heartbeat deadline is `max(1_000 ms, 4 * advertisedHeartbeatIntervalMs)`. Exactly one incident starts per missing interval; recovery emits its stop; another later stall may start another incident.
- [ ] Implement watchdog state inside `NativeTraceControl`, sampled from a dedicated `crystal-profile-watchdog` thread rather than the WebContent or render loop. On expiry it persists, in order:

  1. `incident-start(reason=heartbeat-missing)` with the last heartbeat and TS causal ref;
  2. native ring pre-window;
  3. native queue/active-command/latest-render/GPU/present snapshot or an explicit unsupported capability;
  4. `profiler-health` describing recorder/sink state.

  On recovery, write `incident-stop`; if WebContent never recovers, the native evidence already flushed remains valid without `session-stop`.
- [ ] Add the integration test required by the spec: start a session, send one heartbeat, stop all simulated JS calls, advance the native clock beyond the deadline, and assert the file contains the native incident and prior native frame despite zero later WebContent appends.
- [ ] Run focused TS tests, native adapter tests, render-core trace tests, and `cargo test --manifest-path apps/native/src-tauri/Cargo.toml -p crystal-native --test native_profile_trace`; confirm green.
- [ ] Commit only Task 7 files: `feat(profiler): capture WebContent stalls natively`.

### Task 8: Parse mixed sessions and report profiler health

**Files:**

- Create: `packages/renderer/src/render-core/trace/analyzer/profileTraceParser.ts`
- Create: `packages/renderer/src/render-core/trace/analyzer/profilerHealthAnalyzer.ts`
- Create: `packages/renderer/src/render-core/trace/analyzer/index.ts`
- Create: `packages/renderer/__tests__/render-core/trace/profileTraceParser.test.ts`
- Create: `packages/renderer/__tests__/render-core/trace/profilerHealthAnalyzer.test.ts`
- Create: `packages/renderer/__tests__/render-core/trace/fixtures/mixed-v1-v2-truncated.ndjson`
- Create: `packages/renderer/__tests__/render-core/trace/fixtures/native-heartbeat-stall.ndjson`

- [ ] Write failing parser tests for mixed v1/v2 lines, a truncated last line, an invalid middle line followed by a valid line, producer-sequence gaps, unknown additive payloads, unsupported binary versions, and repeated native frame snapshots.
- [ ] Implement a streaming line parser that returns records plus issues. A partial final line becomes `interrupted-session`; a malformed complete middle line includes line number/producer/sequence when available and parsing resumes at the next line. Unknown additive v2 payloads are preserved as opaque records. Resolve every known `siteId` through the generated repository-relative catalog and preserve an unknown ID as explicit health evidence rather than inventing a source location.
- [ ] Build a capability inventory before analysis. Distinguish `unsupported`, `not-recorded`, `dropped`, `corrupt`, and `observed-zero`; never collapse them into the same number.
- [ ] Write failing health analyzer tests for these exact finding IDs:

```text
profiler.records-dropped
profiler.sequence-gap
profiler.broken-cause-ref
profiler.sink-degraded
profiler.heartbeat-missing
profiler.unsupported-capability
profiler.interrupted-session
```

  Each finding includes `confidence`, `evidenceRefs`, `missingEvidence`, `incidentId`, and a plain description. Heartbeat incidents with native pre-window and watchdog state are `high-confidence`; a timestamp-only gap is never promoted to heartbeat-missing.
- [ ] Deduplicate repeated frame summaries by `(producerId, nativeFrameId)` while retaining all raw lines. Validate cause refs against the full session graph, including forward references, only after parsing completes.
- [ ] Run the focused parser/analyzer tests and `pnpm --filter=@repo/renderer check-types`; confirm green.
- [ ] Commit only Task 8 files: `feat(profiler): analyze causal trace health`.

### Task 9: Prove production isolation and measure foundation overhead

**Files:**

- Modify: `packages/client/product/scripts/assert-production-dev-boundaries.ts`
- Modify: `packages/client/product/__tests__/platform/productionBundleTargets.architecture.test.ts`
- Create: `packages/renderer/src/render-core/trace/canvasTraceDiagnosticHarness.ts`
- Create: `packages/renderer/__tests__/render-core/trace/canvasTraceDiagnosticHarness.test.ts`
- Create: `packages/renderer/src/render-core/trace/recorderCoreOverheadGate.ts`
- Create: `packages/renderer/__tests__/render-core/trace/recorderCoreOverheadGate.test.ts`
- Modify: `packages/renderer/src/render-core/trace/index.ts`
- Create: `packages/client/product/__tests__/editor/bench/causalProfilerFoundation.bench.test.ts`
- Create: `packages/client/product/__tests__/editor/bench/causalProfilerCanvasDiagnostic.bench.test.ts`
- Modify: `package.json`

- [ ] Add failing production-boundary assertions for `profiler-trace-v2`, `CanvasTraceRecorder`, `profile_trace_heartbeat`, repository source-site paths, and every profiler UI marker. Both web and native production bundles must remain clean.
- [ ] Add a separate deterministic recorder-core gate. One mode observation executes 512 synthetic frames; OFF runs the identical deterministic control loop without constructing a recorder, while LIGHT runs that loop plus exactly one real breadcrumb and one real frame-summary admission per frame through one real `CanvasTraceRecorder` session. Recorder construction/start/stop and identical full-GC stabilization are outside the observation clock.
- [ ] Use eight excluded warm-up superblocks and one fixed final look at 128 measured adjacent crossover superblocks. Generate an exactly balanced seeded permutation of 64 `ABBA` and 64 `BAAB` orientations. Each independent value is the average of the two within-superblock `(LIGHT - OFF) / 512` deltas, cancelling linear temporal drift.
- [ ] Report `p95BatchMeanPerFrameDeltaMs` and its deterministic distribution-free two-sided 95% order-statistic interval. For `n=128` and `p=0.95`, derive and independently verify conservative one-based ranks `[116,127]`; reject sample sizes without a finite upper bound. Gate against the exact `1 / 3 ms` budget: pass iff `CI.upper <= 1/3`, fail iff `CI.lower > 1/3`, otherwise inconclusive.
- [ ] Treat zero drops, exactly `1024` admitted records per LIGHT batch, exact measured encoded bytes, and maximum per-session encoded-byte occupancy strictly below the 8 MiB ring limit as validity requirements. Emit one strict machine result with timing scope `recorder-core-batch-mean-per-frame-v1`, exact 60 Hz arithmetic, counts/orientation balance, point/CI in milliseconds and frame-budget percent, health/headroom, and explicit exclusions for lifecycle, long-session eviction/GC, reference-scene relative overhead, and end-to-end application overhead.
- [ ] Keep the complete 12-scene existing `BENCH_SCENES`/`buildBenchScene` workload as a separate fixed eight-sweep canvas diagnostic. It emits raw adjacent `(0,1)` through `(6,7)` crossover superblocks, `independentUnitCount`, exact bytes/drops, timing scope `inner-scene-build-v1`, and an accurately labelled marginal p95 ratio. It emits no pass/fail status, never blocks the recorder-core gate, and introduces no surrogate scene or hidden dependency on the untracked dashboard overlay.
- [ ] Add root scripts:

```json
"profiler:test:foundation": "pnpm exec tsx scripts/generate-profiler-trace.ts --check && pnpm --filter=@repo/renderer test -- trace && pnpm --filter=native exec vitest run __tests__/host/profileRecording.test.ts __tests__/profileRecording.architecture.test.ts __tests__/host/frameCommitParity.test.ts __tests__/invariants/frameCommitCodec.invariants.test.ts && cargo test --manifest-path packages/render-core/Cargo.toml --features metal --test trace_schema_v2 --test trace_recorder --test trace_sink --test trace_frame_commit && cargo test --manifest-path apps/native/src-tauri/Cargo.toml -p crystal-native --test native_profile_trace",
"profiler:bench:foundation": "NODE_OPTIONS=--expose-gc pnpm --filter=@repo/product exec node --expose-gc ./node_modules/vitest/vitest.mjs run __tests__/editor/bench/causalProfilerFoundation.bench.test.ts",
"profiler:bench:canvas-diagnostic": "NODE_OPTIONS=--expose-gc pnpm --filter=@repo/product exec node --expose-gc ./node_modules/vitest/vitest.mjs run __tests__/editor/bench/causalProfilerCanvasDiagnostic.bench.test.ts"
```

- [ ] Run focused core/diagnostic/product tests, `pnpm --filter=@repo/product test -- productionBundleTargets.architecture.test.ts`, `pnpm --filter=@repo/product test:production-bundles`, `pnpm profiler:test:foundation`, and the fast `pnpm profiler:bench:foundation`; retain the exact machine output. Run the five-minute canvas diagnostic only after the focused core gate is green and retain it as diagnostic evidence.
- [ ] If the fixed recorder-core gate fails or is inconclusive, stop and optimize the recorder before declaring the foundation complete. Do not weaken the gate, alter the fixed-N design, or relabel the diagnostic as gate evidence.
- [ ] Commit only Task 9 files: `test(profiler): gate causal recorder overhead`.

### Task 10: Final integration verification and foundation handoff

**Files:**

- Modify only if verification exposes a defect: files already listed in Tasks 1–9
- Do not add domain findings, tiling lineage, profiler UI, or benchmark comparison in this task

- [ ] Run the full focused verification from a clean process state:

```bash
pnpm gen:profiler-trace --check
pnpm profiler:test:foundation
pnpm --filter=@repo/renderer check-types
pnpm --filter=@repo/product check-types
pnpm --filter=native check-types:macos
cargo test --manifest-path packages/render-core/Cargo.toml
cargo test --manifest-path apps/native/src-tauri/Cargo.toml -p tauri-plugin-crystal-dev-profile
cargo test --manifest-path apps/native/src-tauri/Cargo.toml -p crystal-native --lib --tests
pnpm --filter=@repo/product test:production-bundles
pnpm profiler:bench:foundation
pnpm profiler:bench:canvas-diagnostic
```

- [ ] Inspect one generated native-stall fixture and verify manually that it contains: session/context/capabilities, TS heartbeat ref, native commit ref, native frame ref, heartbeat incident, ring pre-window, profiler health, and either a normal stop or an explicitly interrupted session.
- [ ] Verify the causal graph has no timestamp-only edges, every loss has an exact record, no absolute user path or payload content is present, and every native sink operation on the render thread is `try_*`/bounded.
- [ ] Verify `git diff --check`, generated-file drift, and `git status --short`. Preserve unrelated dirty-worktree files and do not fold them into profiler commits.
- [ ] Record the measured OFF/LIGHT result and profiler-health limitations in the PR description. State explicitly that tile lineage and domain diagnosis are the next plan, not silently missing foundation behavior.
- [ ] If verification required fixes, commit each independently with a precise conventional commit subject. If no fixes were needed, do not create an empty commit.

## Foundation Exit Criteria

- TS and Rust use generated v2 identities/layouts and still read legacy v1 session data.
- TS commit, queue coalescing, native command processing, native render, and present evidence join through explicit refs.
- Native trace records reach the session file through a bounded non-blocking adapter without a WebContent append.
- A stopped WebContent heartbeat produces an independently persisted native incident with the ring pre-window.
- OFF/LIGHT/DEEP bounds, priority loss accounting, sink degradation, and profiler self-health are deterministic and tested.
- The analyzer reports only evidence-backed profiler-health findings and never treats missing capability as zero/clean.
- Production bundles contain no active profiler path.
- The fixed recorder-core gate passes its exact `1 / 3 ms` p95 batch-mean-per-frame budget with valid zero-loss/headroom evidence, or the implementation remains unfinished. This certifies only the narrow append/encode/admission path; the separate complete canvas diagnostic carries no pass/fail claim and is not relative-scene or end-to-end gate proof.

## Follow-up Plans (not part of this implementation)

1. Tile lineage and correctness/tiling analyzer: invalidation → coordinate conversion → scheduling → cache/surface → raster → composition → finalization, with canvas-map geometry.
2. Text, chrome, geometry, interaction, memory, transport, GPU, presentation, React, and product-state lineage plus their analyzer rules.
3. Profiler UI: overview, evidence chain, timeline, source links, canvas map, capture controls, and health banners.
4. Deterministic scenario runner, compatible baseline/candidate comparison, competitor outcome harness, scorecards, and CI policy.
