// GENERATED — edit packages/render-core/schema/profiler-trace-v2.json
/* PROFILER_TRACE_COMPATIBILITY: {"producers":{"ts":1,"native-render":2,"native-watchdog":3,"session-writer":4,"wasm-render":5},"probes":{"ts-routing":1,"native-cpu":2,"gpu-timestamps":3,"queue":4,"present":5,"pixel-verification":6,"input-to-present":7},"clocks":{"performance-now":1,"rust-instant":2,"metal-gpu":3,"display-present":4},"lossSources":{"ts-pending-queue":1,"native-recorder":2,"native-runtime":3,"causal-overflow":4,"session-writer":5},"recordKinds":{"trace-capabilities":1,"trace-context":2,"scenario-marker":3,"gesture-marker":4,"frame-summary":5,"canvas-event":6,"incident-start":7,"incident-stop":8,"profiler-health":9,"records-dropped":10,"session-stop":11},"actions":{"signal":1,"invalidate":2,"schedule":3,"lookup":4,"allocate":5,"process":6,"reuse":7,"drop":8,"submit":9,"present":10,"verify":11},"subjects":{"session":1,"input":2,"gesture":3,"scene":4,"viewport":5,"commit":6,"queue":7,"frame":8,"tile":9,"node":10,"text":11,"chrome":12,"geometry":13,"interaction":14,"memory":15,"transport":16,"gpu":17,"present":18,"profiler":19},"reasons":{"manual":1,"deadline-miss":2,"queue-coalesced":3,"heartbeat-missing":4,"broken-causal-lineage":5,"records-dropped":6,"sink-degraded":7,"unsupported-capability":8},"confidence":{"confirmed":1,"high-confidence":2,"suspected":3,"unverifiable":4},"priorities":{"performance":1,"correctness":2,"health":3},"sites":{"ts.profile.session-start":1,"ts.profile.heartbeat":2,"ts.native.frame-commit":3,"ts.native.queue-coalesced":4,"rust.native.frame-commit":5,"rust.render.frame":6,"rust.render.present":7,"rust.watchdog.heartbeat-missing":8,"rust.profile.sink":9,"rust.profile.writer":10,"ts.native.frame-schedule":11,"rust.render.causal-overflow":12,"rust.render.frame-id-exhausted":13,"rust.profile.recorder-drop":14,"rust.profile.runtime-encode":15,"rust.profile.runtime-full":16,"rust.profile.runtime-closed":17,"ts.native.queue-timing":18,"rust.render.diagnostics":19}} */

export const TRACE_V2_SCHEMA_VERSION = 2;
export const TRACE_V2_MAGIC = 1129468995;
export const TRACE_V2_BINARY_VERSION = 2;
export const TRACE_V2_MAX_JSON_SAFE_INTEGER = 9007199254740991;

export const TRACE_PRODUCERS = {
  "ts": 1,
  "native-render": 2,
  "native-watchdog": 3,
  "session-writer": 4,
  "wasm-render": 5
} as const;
export const TRACE_PROBES = {
  "ts-routing": 1,
  "native-cpu": 2,
  "gpu-timestamps": 3,
  "queue": 4,
  "present": 5,
  "pixel-verification": 6,
  "input-to-present": 7
} as const;
export const TRACE_CLOCKS = {
  "performance-now": 1,
  "rust-instant": 2,
  "metal-gpu": 3,
  "display-present": 4
} as const;
export const TRACE_LOSS_SOURCES = {
  "ts-pending-queue": 1,
  "native-recorder": 2,
  "native-runtime": 3,
  "causal-overflow": 4,
  "session-writer": 5
} as const;
export const TRACE_RECORD_KINDS = {
  "trace-capabilities": 1,
  "trace-context": 2,
  "scenario-marker": 3,
  "gesture-marker": 4,
  "frame-summary": 5,
  "canvas-event": 6,
  "incident-start": 7,
  "incident-stop": 8,
  "profiler-health": 9,
  "records-dropped": 10,
  "session-stop": 11
} as const;
export const TRACE_ACTIONS = {
  "signal": 1,
  "invalidate": 2,
  "schedule": 3,
  "lookup": 4,
  "allocate": 5,
  "process": 6,
  "reuse": 7,
  "drop": 8,
  "submit": 9,
  "present": 10,
  "verify": 11
} as const;
export const TRACE_SUBJECTS = {
  "session": 1,
  "input": 2,
  "gesture": 3,
  "scene": 4,
  "viewport": 5,
  "commit": 6,
  "queue": 7,
  "frame": 8,
  "tile": 9,
  "node": 10,
  "text": 11,
  "chrome": 12,
  "geometry": 13,
  "interaction": 14,
  "memory": 15,
  "transport": 16,
  "gpu": 17,
  "present": 18,
  "profiler": 19
} as const;
export const TRACE_REASONS = {
  "manual": 1,
  "deadline-miss": 2,
  "queue-coalesced": 3,
  "heartbeat-missing": 4,
  "broken-causal-lineage": 5,
  "records-dropped": 6,
  "sink-degraded": 7,
  "unsupported-capability": 8
} as const;
export const TRACE_CONFIDENCE = {
  "confirmed": 1,
  "high-confidence": 2,
  "suspected": 3,
  "unverifiable": 4
} as const;
export const TRACE_PRIORITIES = {
  "performance": 1,
  "correctness": 2,
  "health": 3
} as const;

export type TraceProducerId = (typeof TRACE_PRODUCERS)[keyof typeof TRACE_PRODUCERS];
export type TraceProbeId = (typeof TRACE_PROBES)[keyof typeof TRACE_PROBES];
export type TraceClockId = (typeof TRACE_CLOCKS)[keyof typeof TRACE_CLOCKS];
export type TraceLossSourceId = (typeof TRACE_LOSS_SOURCES)[keyof typeof TRACE_LOSS_SOURCES];
export type TraceRecordKindId = (typeof TRACE_RECORD_KINDS)[keyof typeof TRACE_RECORD_KINDS];
export type TraceActionId = (typeof TRACE_ACTIONS)[keyof typeof TRACE_ACTIONS];
export type TraceSubjectId = (typeof TRACE_SUBJECTS)[keyof typeof TRACE_SUBJECTS];
export type TraceReasonId = (typeof TRACE_REASONS)[keyof typeof TRACE_REASONS];
export type TraceSiteId = number;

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
const COMPACT_FRAME_FLAGS = { CAUSE: 1, SCENE: 2, VIEWPORT: 4, INPUT: 8, GESTURE: 16, SCENARIO: 32 } as const;
const COMPACT_FRAME_FLAGS_MASK = 0x3f;
function requireCompactSafeInteger(value: unknown, field: string, allowZero: boolean): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < (allowZero ? 0 : 1)) throw new TypeError('compact frame context ' + field + ' must be a ' + (allowZero ? 'non-negative' : 'positive') + ' safe integer');
  return value;
}
function requireCompactProducerId(value: unknown, field: string): TraceProducerId {
  const id = requireCompactSafeInteger(value, field, false);
  if (!Object.values(TRACE_PRODUCERS).includes(id as TraceProducerId)) throw new TypeError('compact frame context ' + field + ' is not a known producer ID');
  return id as TraceProducerId;
}
function compactFlags(context: CompactFrameContextV2): number {
  return (context.causeRef === undefined ? 0 : COMPACT_FRAME_FLAGS.CAUSE) |
    (context.sceneRevision === undefined ? 0 : COMPACT_FRAME_FLAGS.SCENE) |
    (context.viewportRevision === undefined ? 0 : COMPACT_FRAME_FLAGS.VIEWPORT) |
    (context.inputSeq === undefined ? 0 : COMPACT_FRAME_FLAGS.INPUT) |
    (context.gestureSeq === undefined ? 0 : COMPACT_FRAME_FLAGS.GESTURE) |
    (context.scenarioStepSeq === undefined ? 0 : COMPACT_FRAME_FLAGS.SCENARIO);
}
function writeCompactRef(view: DataView, offset: number, ref: TraceRefV2, field: string): number {
  view.setUint16(offset, requireCompactProducerId(ref.producerId, field + '.producerId'), true);
  view.setBigUint64(offset + 2, BigInt(requireCompactSafeInteger(ref.producerSeq, field + '.producerSeq', false)), true);
  return offset + 10;
}
export function encodeCompactFrameContextV2(context: CompactFrameContextV2): Uint8Array {
  const flags = compactFlags(context);
  const size = 11 + (context.causeRef === undefined ? 0 : 10) +
    [context.sceneRevision, context.viewportRevision, context.inputSeq, context.gestureSeq, context.scenarioStepSeq].filter((value) => value !== undefined).length * 8;
  const bytes = new Uint8Array(size); const view = new DataView(bytes.buffer); bytes[0] = flags; let offset = 1;
  offset = writeCompactRef(view, offset, context.commitRef, 'commitRef');
  if (context.causeRef !== undefined) offset = writeCompactRef(view, offset, context.causeRef, 'causeRef');
  for (const [field, value] of [['sceneRevision', context.sceneRevision], ['viewportRevision', context.viewportRevision], ['inputSeq', context.inputSeq], ['gestureSeq', context.gestureSeq], ['scenarioStepSeq', context.scenarioStepSeq]] as const) {
    if (value === undefined) continue;
    view.setBigUint64(offset, BigInt(requireCompactSafeInteger(value, field, true)), true); offset += 8;
  }
  return bytes;
}
export function decodeCompactFrameContextV2(bytes: Uint8Array): CompactFrameContextV2 {
  if (bytes.byteLength < 1) throw new Error('truncated compact frame context');
  const flags = bytes[0]!; if ((flags & ~COMPACT_FRAME_FLAGS_MASK) !== 0) throw new Error('unknown compact frame context flags');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); let offset = 1;
  const readRef = (field: string): TraceRefV2 => { if (offset + 10 > bytes.byteLength) throw new Error('truncated compact frame context'); const producerId = requireCompactProducerId(view.getUint16(offset, true), field + '.producerId'); const producerSeq = requireCompactSafeInteger(safeNumber(view.getBigUint64(offset + 2, true), field + '.producerSeq'), field + '.producerSeq', false); offset += 10; return { producerId, producerSeq }; };
  const commitRef = readRef('commitRef'); const causeRef = (flags & COMPACT_FRAME_FLAGS.CAUSE) === 0 ? undefined : readRef('causeRef');
  const readOptional = (flag: number, field: string): number | undefined => { if ((flags & flag) === 0) return undefined; if (offset + 8 > bytes.byteLength) throw new Error('truncated compact frame context'); const value = requireCompactSafeInteger(safeNumber(view.getBigUint64(offset, true), field), field, true); offset += 8; return value; };
  const sceneRevision = readOptional(COMPACT_FRAME_FLAGS.SCENE, 'sceneRevision'); const viewportRevision = readOptional(COMPACT_FRAME_FLAGS.VIEWPORT, 'viewportRevision'); const inputSeq = readOptional(COMPACT_FRAME_FLAGS.INPUT, 'inputSeq'); const gestureSeq = readOptional(COMPACT_FRAME_FLAGS.GESTURE, 'gestureSeq'); const scenarioStepSeq = readOptional(COMPACT_FRAME_FLAGS.SCENARIO, 'scenarioStepSeq');
  if (offset !== bytes.byteLength) throw new Error('trailing compact frame context bytes');
  return { commitRef, ...(causeRef === undefined ? {} : { causeRef }), ...(sceneRevision === undefined ? {} : { sceneRevision }), ...(viewportRevision === undefined ? {} : { viewportRevision }), ...(inputSeq === undefined ? {} : { inputSeq }), ...(gestureSeq === undefined ? {} : { gestureSeq }), ...(scenarioStepSeq === undefined ? {} : { scenarioStepSeq }) };
}
export const TRACE_V2_LIMITS = {
  maxCauseRefs: 8,
  maxSubjectSamples: 16,
  maxSitePathBytes: 512,
} as const;
export interface TraceSiteV2 { id: TraceSiteId; key: string; path: string; symbol: string }
export interface TraceSiteCatalogEntryV2 extends TraceSiteV2 { subsystem: string; action: keyof typeof TRACE_ACTIONS; semanticDescription: string; allowedReasons: readonly (keyof typeof TRACE_REASONS)[]; allowedSubjects: readonly (keyof typeof TRACE_SUBJECTS)[] }
export const TRACE_SITE_CATALOG: ReadonlyMap<TraceSiteId, TraceSiteCatalogEntryV2> = new Map([
  [1, {"id":1,"key":"ts.profile.session-start","path":"packages/client/product/src/features/editor/devtools/tabs/performance/ContinuousProfileRecorder.ts","symbol":"ContinuousProfileRecorder.start","subsystem":"profiler","action":"signal","semanticDescription":"Starts a development profiling session.","allowedReasons":["manual"],"allowedSubjects":["session"]}],
  [2, {"id":2,"key":"ts.profile.heartbeat","path":"packages/client/product/src/features/editor/devtools/tabs/performance/ContinuousProfileRecorder.ts","symbol":"ContinuousProfileRecorder.heartbeat","subsystem":"profiler","action":"verify","semanticDescription":"Records the profiler heartbeat and missing-heartbeat evidence.","allowedReasons":["manual","heartbeat-missing"],"allowedSubjects":["session","profiler"]}],
  [3, {"id":3,"key":"ts.native.frame-commit","path":"apps/native/src/host/tauriRenderCoreHost.ts","symbol":"flushFrame","subsystem":"native-bridge","action":"submit","semanticDescription":"Submits a frame commit to the native render host.","allowedReasons":["manual","deadline-miss"],"allowedSubjects":["commit","frame"]}],
  [4, {"id":4,"key":"ts.native.queue-coalesced","path":"apps/native/src/host/render-core/NativeInvokeQueue.ts","symbol":"replaceCoalesced","subsystem":"native-bridge","action":"drop","semanticDescription":"Replaces a coalesced native invocation with the newest frame.","allowedReasons":["queue-coalesced"],"allowedSubjects":["queue","frame"]}],
  [5, {"id":5,"key":"rust.native.frame-commit","path":"packages/render-core/src/native_api/frame_commit.rs","symbol":"decode_frame","subsystem":"native-api","action":"process","semanticDescription":"Decodes a committed frame for native rendering. For broken v1 lineage, samples[0].score is the exact unknown-contributor count while count clamps at u32.","allowedReasons":["manual","broken-causal-lineage"],"allowedSubjects":["commit","scene"]}],
  [6, {"id":6,"key":"rust.render.frame","path":"packages/render-core/src/native_api/loop.rs","symbol":"render_until_full","subsystem":"render","action":"process","semanticDescription":"Processes the render loop until the current frame is complete.","allowedReasons":["manual","deadline-miss","broken-causal-lineage"],"allowedSubjects":["frame","tile","gpu"]}],
  [7, {"id":7,"key":"rust.render.present","path":"packages/render-core/src/native_api/loop.rs","symbol":"present_frame","subsystem":"render","action":"present","semanticDescription":"Presents a completed native render frame.","allowedReasons":["manual","deadline-miss","broken-causal-lineage"],"allowedSubjects":["frame","present"]}],
  [8, {"id":8,"key":"rust.watchdog.heartbeat-missing","path":"packages/render-core/src/trace/recorder.rs","symbol":"NativeTraceControl.watchdog_tick","subsystem":"watchdog","action":"verify","semanticDescription":"Detects a missing profiler heartbeat.","allowedReasons":["heartbeat-missing"],"allowedSubjects":["profiler","session"]}],
  [9, {"id":9,"key":"rust.profile.sink","path":"apps/native/src-tauri/src/native_profile_trace.rs","symbol":"NativeProfileTraceSink.try_emit","subsystem":"profile-sink","action":"drop","semanticDescription":"Reports bounded sink degradation and dropped trace records.","allowedReasons":["records-dropped","sink-degraded"],"allowedSubjects":["transport","profiler"]}],
  [10, {"id":10,"key":"rust.profile.writer","path":"apps/native/src-tauri/plugins/tauri-plugin-crystal-dev-profile/src/lib.rs","symbol":"ProfileSessionCoordinator.append_native_ndjson","subsystem":"profile-writer","action":"submit","semanticDescription":"Appends accepted native records to the profiling session.","allowedReasons":["manual","unsupported-capability"],"allowedSubjects":["session","transport"]}],
  [11, {"id":11,"key":"ts.native.frame-schedule","path":"apps/native/src/host/tauriRenderCoreHost.ts","symbol":"flushFrame","subsystem":"native-bridge","action":"schedule","semanticDescription":"Schedules an admitted causal frame commit on the native invoke queue.","allowedReasons":["manual"],"allowedSubjects":["queue","frame"]}],
  [12, {"id":12,"key":"rust.render.causal-overflow","path":"packages/render-core/src/native_api/loop.rs","symbol":"RenderTraceState::record_causal_overflow","subsystem":"render","action":"drop","semanticDescription":"Reports contributors omitted from a bounded native-frame causal sample or safe-total limit. samples[0].score is the exact omitted-contributor count while count clamps at u32.","allowedReasons":["records-dropped"],"allowedSubjects":["commit","frame"]}],
  [13, {"id":13,"key":"rust.render.frame-id-exhausted","path":"packages/render-core/src/native_api/loop.rs","symbol":"RenderTraceState::record_frame_id_exhausted","subsystem":"render","action":"drop","semanticDescription":"Reports frame summary and present facts omitted after native frame identity exhaustion.","allowedReasons":["records-dropped"],"allowedSubjects":["frame","present"]}],
  [14, {"id":14,"key":"rust.profile.recorder-drop","path":"packages/render-core/src/trace/recorder.rs","symbol":"NativeLossJournal::count","subsystem":"profile-recorder","action":"drop","semanticDescription":"Reports exact native recorder rejection and priority-eviction loss segments. samples[0].score is the affected priority ID; scopeId and count are the affected scope and exact segment count.","allowedReasons":["records-dropped"],"allowedSubjects":["profiler"]}],
  [15, {"id":15,"key":"rust.profile.runtime-encode","path":"packages/render-core/src/trace/sink.rs","symbol":"NativeTraceRuntime::drain_point","subsystem":"profile-sink","action":"drop","semanticDescription":"Reports exact native trace encode-degradation segments without claiming retained source records were discarded. samples[0].score is the affected priority ID; scopeId and count are the affected scope and exact segment count.","allowedReasons":["sink-degraded"],"allowedSubjects":["transport"]}],
  [16, {"id":16,"key":"rust.profile.runtime-full","path":"packages/render-core/src/trace/sink.rs","symbol":"NativeTraceRuntime::drain_point","subsystem":"profile-sink","action":"drop","semanticDescription":"Reports exact native trace Full-handoff degradation segments without claiming retained source records were discarded. samples[0].score is the affected priority ID; scopeId and count are the affected scope and exact segment count.","allowedReasons":["sink-degraded"],"allowedSubjects":["transport"]}],
  [17, {"id":17,"key":"rust.profile.runtime-closed","path":"packages/render-core/src/trace/sink.rs","symbol":"NativeTraceRuntime::drain_point","subsystem":"profile-sink","action":"drop","semanticDescription":"Reports exact native trace Closed-handoff degradation segments without claiming retained source records were discarded. samples[0].score is the affected priority ID; scopeId and count are the affected scope and exact segment count.","allowedReasons":["sink-degraded"],"allowedSubjects":["transport"]}],
  [18, {"id":18,"key":"ts.native.queue-timing","path":"apps/native/src/host/render-core/NativeInvokeQueue.ts","symbol":"reportTiming","subsystem":"native-bridge","action":"process","semanticDescription":"DEV-only native invoke queue timing, same performance-now clock. Numeric facts: 1 phase (1 dispatch, 2 fulfilled, 3 rejected, 4 closed); 2 queued age ms; 3 surviving request wait ms; 4 IPC service ms (absent on dispatch and undispatched closure); 5 total age ms; 6 backlog at enqueue (including active); 7 pending at dispatch; 8 coalesced replacements; 9 command class (0 other, 1 frame_commit, 2 resize_surface, 3 readback); 10 queue invocation sequence. Queued age retains the original queue slot; survivor wait resets at replacement. Service ends at JavaScript promise acknowledgement or queue closure, not native presentation.","allowedReasons":["manual"],"allowedSubjects":["queue"]}],
  [19, {"id":19,"key":"rust.render.diagnostics","path":"packages/render-core/src/native_api/frame_diagnostics.rs","symbol":"frame_diagnostic_samples","subsystem":"render-diagnostics","action":"process","semanticDescription":"DEV recording only. Fixed shards of completed-frame numeric diagnostics, joined by nativeFrameId. count is the 1-based shard ordinal, sampleTotal is the complete metric count, samples.subjectId identifies diagnosticMetrics entries. Zero samples are explicit; missing shards mean incomplete. Native presentation endpoints measure CPU submission, not photons. The longest tile flush and latest composition flush_and_submit report exact macOS mach_absolute_time intervals for correlation with Instruments. A zero start denotes no observed interval. CPU microseconds are valid only when the corresponding CPU observed flag is set. Each render pass composes at most once. If several attempts run before a successful submission, function.compose_submit.calls counts them and only the latest composition interval is retained.","allowedReasons":["manual","broken-causal-lineage"],"allowedSubjects":["frame"]}],
]);

export interface TraceFixtureRecordV2 {
  producerId: TraceProducerId; producerSeq: number; recordKindId: TraceRecordKindId; actionId: TraceActionId; subjectId: TraceSubjectId; reasonId: TraceReasonId; siteId: TraceSiteId; causeRefs: TraceRefV2[]; context: CompactFrameContextV2;
}

const FLAGS = { CAUSE: 1, SCENE: 2, VIEWPORT: 4, INPUT: 8, GESTURE: 16, SCENARIO: 32 } as const;
function safeNumber(value: bigint, field: string): number { if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error(`trace v2 ${field} exceeds Number.MAX_SAFE_INTEGER`); return Number(value); }
function requireBytes(bytes: Uint8Array, offset: number, size: number): void { if (offset + size > bytes.byteLength) throw new Error('truncated trace v2 fixture'); }
function readU16(bytes: Uint8Array, offset: number): number { requireBytes(bytes, offset, 2); return new DataView(bytes.buffer, bytes.byteOffset + offset, 2).getUint16(0, true); }
function readU32(bytes: Uint8Array, offset: number): number { requireBytes(bytes, offset, 4); return new DataView(bytes.buffer, bytes.byteOffset + offset, 4).getUint32(0, true); }
function readU64(bytes: Uint8Array, offset: number): number { requireBytes(bytes, offset, 8); return safeNumber(new DataView(bytes.buffer, bytes.byteOffset + offset, 8).getBigUint64(0, true), 'u64'); }
export function decodeTraceFixture(bytes: Uint8Array): TraceFixtureRecordV2[] {
  if (readU32(bytes, 0) !== TRACE_V2_MAGIC) throw new Error('invalid trace v2 magic');
  if (readU16(bytes, 4) !== TRACE_V2_BINARY_VERSION) throw new Error('unknown trace v2 major version');
  const count = readU16(bytes, 6); let offset = 8; const records: TraceFixtureRecordV2[] = [];
  for (let index = 0; index < count; index++) {
    const producerId = readU16(bytes, offset) as TraceProducerId; offset += 2; const producerSeq = readU64(bytes, offset); offset += 8; const recordKindId = readU16(bytes, offset) as TraceRecordKindId; offset += 2; const actionId = readU16(bytes, offset) as TraceActionId; offset += 2; const subjectId = readU16(bytes, offset) as TraceSubjectId; offset += 2; const reasonId = readU16(bytes, offset) as TraceReasonId; offset += 2; const siteId = readU16(bytes, offset); offset += 2; requireBytes(bytes, offset, 2); const causeCount = bytes[offset]!; const flags = bytes[offset + 1]!; offset += 2;
    if (causeCount > TRACE_V2_LIMITS.maxCauseRefs) throw new Error('too many trace v2 cause refs');
    const causeRefs: TraceRefV2[] = []; for (let cause = 0; cause < causeCount; cause++) { causeRefs.push({ producerId: readU16(bytes, offset) as TraceProducerId, producerSeq: readU64(bytes, offset + 2) }); offset += 10; }
    const readOptional = (flag: number): number | undefined => { if ((flags & flag) === 0) return undefined; const value = readU64(bytes, offset); offset += 8; return value; };
    const sceneRevision = readOptional(FLAGS.SCENE); const viewportRevision = readOptional(FLAGS.VIEWPORT); const inputSeq = readOptional(FLAGS.INPUT); const gestureSeq = readOptional(FLAGS.GESTURE); const scenarioStepSeq = readOptional(FLAGS.SCENARIO);
    if (((flags & FLAGS.CAUSE) === 0) !== (causeCount === 0)) throw new Error('inconsistent trace v2 cause presence');
    records.push({ producerId, producerSeq, recordKindId, actionId, subjectId, reasonId, siteId, causeRefs, context: { commitRef: { producerId, producerSeq }, ...(causeRefs[0] ? { causeRef: causeRefs[0] } : {}), ...(sceneRevision === undefined ? {} : { sceneRevision }), ...(viewportRevision === undefined ? {} : { viewportRevision }), ...(inputSeq === undefined ? {} : { inputSeq }), ...(gestureSeq === undefined ? {} : { gestureSeq }), ...(scenarioStepSeq === undefined ? {} : { scenarioStepSeq }) } });
  }
  if (offset !== bytes.byteLength) throw new Error('trailing trace v2 fixture bytes'); return records;
}

export const TRACE_V2_ROUND_TRIP_FIXTURE = new Uint8Array([67, 84, 82, 67, 2, 0, 19, 0, 1, 0, 101, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 63, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 233, 3, 0, 0, 0, 0, 0, 0, 209, 7, 0, 0, 0, 0, 0, 0, 185, 11, 0, 0, 0, 0, 0, 0, 161, 15, 0, 0, 0, 0, 0, 0, 137, 19, 0, 0, 0, 0, 0, 0, 2, 0, 102, 0, 0, 0, 0, 0, 0, 0, 2, 0, 2, 0, 2, 0, 2, 0, 2, 0, 0, 0, 3, 0, 103, 0, 0, 0, 0, 0, 0, 0, 3, 0, 3, 0, 3, 0, 3, 0, 3, 0, 1, 1, 1, 0, 3, 0, 0, 0, 0, 0, 0, 0, 4, 0, 104, 0, 0, 0, 0, 0, 0, 0, 4, 0, 4, 0, 4, 0, 4, 0, 4, 0, 0, 2, 236, 3, 0, 0, 0, 0, 0, 0, 5, 0, 105, 0, 0, 0, 0, 0, 0, 0, 5, 0, 5, 0, 5, 0, 5, 0, 5, 0, 1, 5, 1, 0, 5, 0, 0, 0, 0, 0, 0, 0, 213, 7, 0, 0, 0, 0, 0, 0, 1, 0, 106, 0, 0, 0, 0, 0, 0, 0, 6, 0, 6, 0, 6, 0, 6, 0, 6, 0, 0, 8, 190, 11, 0, 0, 0, 0, 0, 0, 2, 0, 107, 0, 0, 0, 0, 0, 0, 0, 7, 0, 7, 0, 7, 0, 7, 0, 7, 0, 1, 19, 1, 0, 7, 0, 0, 0, 0, 0, 0, 0, 239, 3, 0, 0, 0, 0, 0, 0, 167, 15, 0, 0, 0, 0, 0, 0, 3, 0, 108, 0, 0, 0, 0, 0, 0, 0, 8, 0, 8, 0, 8, 0, 8, 0, 8, 0, 0, 32, 144, 19, 0, 0, 0, 0, 0, 0, 4, 0, 109, 0, 0, 0, 0, 0, 0, 0, 9, 0, 9, 0, 9, 0, 1, 0, 9, 0, 1, 5, 1, 0, 9, 0, 0, 0, 0, 0, 0, 0, 217, 7, 0, 0, 0, 0, 0, 0, 5, 0, 110, 0, 0, 0, 0, 0, 0, 0, 10, 0, 10, 0, 10, 0, 2, 0, 10, 0, 0, 2, 242, 3, 0, 0, 0, 0, 0, 0, 1, 0, 111, 0, 0, 0, 0, 0, 0, 0, 11, 0, 11, 0, 11, 0, 3, 0, 11, 0, 1, 9, 1, 0, 11, 0, 0, 0, 0, 0, 0, 0, 195, 11, 0, 0, 0, 0, 0, 0, 2, 0, 112, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 0, 12, 0, 4, 0, 12, 0, 0, 0, 3, 0, 113, 0, 0, 0, 0, 0, 0, 0, 2, 0, 2, 0, 13, 0, 5, 0, 13, 0, 1, 23, 1, 0, 13, 0, 0, 0, 0, 0, 0, 0, 245, 3, 0, 0, 0, 0, 0, 0, 221, 7, 0, 0, 0, 0, 0, 0, 173, 15, 0, 0, 0, 0, 0, 0, 4, 0, 114, 0, 0, 0, 0, 0, 0, 0, 3, 0, 3, 0, 14, 0, 6, 0, 14, 0, 0, 0, 5, 0, 115, 0, 0, 0, 0, 0, 0, 0, 4, 0, 4, 0, 15, 0, 7, 0, 15, 0, 1, 33, 1, 0, 15, 0, 0, 0, 0, 0, 0, 0, 151, 19, 0, 0, 0, 0, 0, 0, 1, 0, 116, 0, 0, 0, 0, 0, 0, 0, 5, 0, 5, 0, 16, 0, 8, 0, 16, 0, 0, 10, 248, 3, 0, 0, 0, 0, 0, 0, 200, 11, 0, 0, 0, 0, 0, 0, 2, 0, 117, 0, 0, 0, 0, 0, 0, 0, 6, 0, 6, 0, 17, 0, 1, 0, 17, 0, 1, 5, 1, 0, 17, 0, 0, 0, 0, 0, 0, 0, 225, 7, 0, 0, 0, 0, 0, 0, 3, 0, 118, 0, 0, 0, 0, 0, 0, 0, 7, 0, 7, 0, 18, 0, 2, 0, 18, 0, 0, 0, 4, 0, 119, 0, 0, 0, 0, 0, 0, 0, 8, 0, 8, 0, 19, 0, 3, 0, 19, 0, 1, 19, 1, 0, 19, 0, 0, 0, 0, 0, 0, 0, 251, 3, 0, 0, 0, 0, 0, 0, 179, 15, 0, 0, 0, 0, 0, 0]);
export const TRACE_V2_ROUND_TRIP_EXPECTED: TraceFixtureRecordV2[] = [
  {
    "producerId": 1,
    "producerSeq": 101,
    "recordKindId": 1,
    "actionId": 1,
    "subjectId": 1,
    "reasonId": 1,
    "siteId": 1,
    "causeRefs": [
      {
        "producerId": 1,
        "producerSeq": 1
      }
    ],
    "context": {
      "commitRef": {
        "producerId": 1,
        "producerSeq": 101
      },
      "causeRef": {
        "producerId": 1,
        "producerSeq": 1
      },
      "sceneRevision": 1001,
      "viewportRevision": 2001,
      "inputSeq": 3001,
      "gestureSeq": 4001,
      "scenarioStepSeq": 5001
    }
  },
  {
    "producerId": 2,
    "producerSeq": 102,
    "recordKindId": 2,
    "actionId": 2,
    "subjectId": 2,
    "reasonId": 2,
    "siteId": 2,
    "causeRefs": [],
    "context": {
      "commitRef": {
        "producerId": 2,
        "producerSeq": 102
      }
    }
  },
  {
    "producerId": 3,
    "producerSeq": 103,
    "recordKindId": 3,
    "actionId": 3,
    "subjectId": 3,
    "reasonId": 3,
    "siteId": 3,
    "causeRefs": [
      {
        "producerId": 1,
        "producerSeq": 3
      }
    ],
    "context": {
      "commitRef": {
        "producerId": 3,
        "producerSeq": 103
      },
      "causeRef": {
        "producerId": 1,
        "producerSeq": 3
      }
    }
  },
  {
    "producerId": 4,
    "producerSeq": 104,
    "recordKindId": 4,
    "actionId": 4,
    "subjectId": 4,
    "reasonId": 4,
    "siteId": 4,
    "causeRefs": [],
    "context": {
      "commitRef": {
        "producerId": 4,
        "producerSeq": 104
      },
      "sceneRevision": 1004
    }
  },
  {
    "producerId": 5,
    "producerSeq": 105,
    "recordKindId": 5,
    "actionId": 5,
    "subjectId": 5,
    "reasonId": 5,
    "siteId": 5,
    "causeRefs": [
      {
        "producerId": 1,
        "producerSeq": 5
      }
    ],
    "context": {
      "commitRef": {
        "producerId": 5,
        "producerSeq": 105
      },
      "causeRef": {
        "producerId": 1,
        "producerSeq": 5
      },
      "viewportRevision": 2005
    }
  },
  {
    "producerId": 1,
    "producerSeq": 106,
    "recordKindId": 6,
    "actionId": 6,
    "subjectId": 6,
    "reasonId": 6,
    "siteId": 6,
    "causeRefs": [],
    "context": {
      "commitRef": {
        "producerId": 1,
        "producerSeq": 106
      },
      "inputSeq": 3006
    }
  },
  {
    "producerId": 2,
    "producerSeq": 107,
    "recordKindId": 7,
    "actionId": 7,
    "subjectId": 7,
    "reasonId": 7,
    "siteId": 7,
    "causeRefs": [
      {
        "producerId": 1,
        "producerSeq": 7
      }
    ],
    "context": {
      "commitRef": {
        "producerId": 2,
        "producerSeq": 107
      },
      "causeRef": {
        "producerId": 1,
        "producerSeq": 7
      },
      "sceneRevision": 1007,
      "gestureSeq": 4007
    }
  },
  {
    "producerId": 3,
    "producerSeq": 108,
    "recordKindId": 8,
    "actionId": 8,
    "subjectId": 8,
    "reasonId": 8,
    "siteId": 8,
    "causeRefs": [],
    "context": {
      "commitRef": {
        "producerId": 3,
        "producerSeq": 108
      },
      "scenarioStepSeq": 5008
    }
  },
  {
    "producerId": 4,
    "producerSeq": 109,
    "recordKindId": 9,
    "actionId": 9,
    "subjectId": 9,
    "reasonId": 1,
    "siteId": 9,
    "causeRefs": [
      {
        "producerId": 1,
        "producerSeq": 9
      }
    ],
    "context": {
      "commitRef": {
        "producerId": 4,
        "producerSeq": 109
      },
      "causeRef": {
        "producerId": 1,
        "producerSeq": 9
      },
      "viewportRevision": 2009
    }
  },
  {
    "producerId": 5,
    "producerSeq": 110,
    "recordKindId": 10,
    "actionId": 10,
    "subjectId": 10,
    "reasonId": 2,
    "siteId": 10,
    "causeRefs": [],
    "context": {
      "commitRef": {
        "producerId": 5,
        "producerSeq": 110
      },
      "sceneRevision": 1010
    }
  },
  {
    "producerId": 1,
    "producerSeq": 111,
    "recordKindId": 11,
    "actionId": 11,
    "subjectId": 11,
    "reasonId": 3,
    "siteId": 11,
    "causeRefs": [
      {
        "producerId": 1,
        "producerSeq": 11
      }
    ],
    "context": {
      "commitRef": {
        "producerId": 1,
        "producerSeq": 111
      },
      "causeRef": {
        "producerId": 1,
        "producerSeq": 11
      },
      "inputSeq": 3011
    }
  },
  {
    "producerId": 2,
    "producerSeq": 112,
    "recordKindId": 1,
    "actionId": 1,
    "subjectId": 12,
    "reasonId": 4,
    "siteId": 12,
    "causeRefs": [],
    "context": {
      "commitRef": {
        "producerId": 2,
        "producerSeq": 112
      }
    }
  },
  {
    "producerId": 3,
    "producerSeq": 113,
    "recordKindId": 2,
    "actionId": 2,
    "subjectId": 13,
    "reasonId": 5,
    "siteId": 13,
    "causeRefs": [
      {
        "producerId": 1,
        "producerSeq": 13
      }
    ],
    "context": {
      "commitRef": {
        "producerId": 3,
        "producerSeq": 113
      },
      "causeRef": {
        "producerId": 1,
        "producerSeq": 13
      },
      "sceneRevision": 1013,
      "viewportRevision": 2013,
      "gestureSeq": 4013
    }
  },
  {
    "producerId": 4,
    "producerSeq": 114,
    "recordKindId": 3,
    "actionId": 3,
    "subjectId": 14,
    "reasonId": 6,
    "siteId": 14,
    "causeRefs": [],
    "context": {
      "commitRef": {
        "producerId": 4,
        "producerSeq": 114
      }
    }
  },
  {
    "producerId": 5,
    "producerSeq": 115,
    "recordKindId": 4,
    "actionId": 4,
    "subjectId": 15,
    "reasonId": 7,
    "siteId": 15,
    "causeRefs": [
      {
        "producerId": 1,
        "producerSeq": 15
      }
    ],
    "context": {
      "commitRef": {
        "producerId": 5,
        "producerSeq": 115
      },
      "causeRef": {
        "producerId": 1,
        "producerSeq": 15
      },
      "scenarioStepSeq": 5015
    }
  },
  {
    "producerId": 1,
    "producerSeq": 116,
    "recordKindId": 5,
    "actionId": 5,
    "subjectId": 16,
    "reasonId": 8,
    "siteId": 16,
    "causeRefs": [],
    "context": {
      "commitRef": {
        "producerId": 1,
        "producerSeq": 116
      },
      "sceneRevision": 1016,
      "inputSeq": 3016
    }
  },
  {
    "producerId": 2,
    "producerSeq": 117,
    "recordKindId": 6,
    "actionId": 6,
    "subjectId": 17,
    "reasonId": 1,
    "siteId": 17,
    "causeRefs": [
      {
        "producerId": 1,
        "producerSeq": 17
      }
    ],
    "context": {
      "commitRef": {
        "producerId": 2,
        "producerSeq": 117
      },
      "causeRef": {
        "producerId": 1,
        "producerSeq": 17
      },
      "viewportRevision": 2017
    }
  },
  {
    "producerId": 3,
    "producerSeq": 118,
    "recordKindId": 7,
    "actionId": 7,
    "subjectId": 18,
    "reasonId": 2,
    "siteId": 18,
    "causeRefs": [],
    "context": {
      "commitRef": {
        "producerId": 3,
        "producerSeq": 118
      }
    }
  },
  {
    "producerId": 4,
    "producerSeq": 119,
    "recordKindId": 8,
    "actionId": 8,
    "subjectId": 19,
    "reasonId": 3,
    "siteId": 19,
    "causeRefs": [
      {
        "producerId": 1,
        "producerSeq": 19
      }
    ],
    "context": {
      "commitRef": {
        "producerId": 4,
        "producerSeq": 119
      },
      "causeRef": {
        "producerId": 1,
        "producerSeq": 19
      },
      "sceneRevision": 1019,
      "gestureSeq": 4019
    }
  }
];
