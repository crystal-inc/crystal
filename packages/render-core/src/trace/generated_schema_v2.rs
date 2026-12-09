// GENERATED — edit packages/render-core/schema/profiler-trace-v2.json
/* PROFILER_TRACE_COMPATIBILITY: {"producers":{"ts":1,"native-render":2,"native-watchdog":3,"session-writer":4,"wasm-render":5},"probes":{"ts-routing":1,"native-cpu":2,"gpu-timestamps":3,"queue":4,"present":5,"pixel-verification":6,"input-to-present":7},"clocks":{"performance-now":1,"rust-instant":2,"metal-gpu":3,"display-present":4},"lossSources":{"ts-pending-queue":1,"native-recorder":2,"native-runtime":3,"causal-overflow":4,"session-writer":5},"recordKinds":{"trace-capabilities":1,"trace-context":2,"scenario-marker":3,"gesture-marker":4,"frame-summary":5,"canvas-event":6,"incident-start":7,"incident-stop":8,"profiler-health":9,"records-dropped":10,"session-stop":11},"actions":{"signal":1,"invalidate":2,"schedule":3,"lookup":4,"allocate":5,"process":6,"reuse":7,"drop":8,"submit":9,"present":10,"verify":11},"subjects":{"session":1,"input":2,"gesture":3,"scene":4,"viewport":5,"commit":6,"queue":7,"frame":8,"tile":9,"node":10,"text":11,"chrome":12,"geometry":13,"interaction":14,"memory":15,"transport":16,"gpu":17,"present":18,"profiler":19},"reasons":{"manual":1,"deadline-miss":2,"queue-coalesced":3,"heartbeat-missing":4,"broken-causal-lineage":5,"records-dropped":6,"sink-degraded":7,"unsupported-capability":8},"confidence":{"confirmed":1,"high-confidence":2,"suspected":3,"unverifiable":4},"priorities":{"performance":1,"correctness":2,"health":3},"sites":{"ts.profile.session-start":1,"ts.profile.heartbeat":2,"ts.native.frame-commit":3,"ts.native.queue-coalesced":4,"rust.native.frame-commit":5,"rust.render.frame":6,"rust.render.present":7,"rust.watchdog.heartbeat-missing":8,"rust.profile.sink":9,"rust.profile.writer":10,"ts.native.frame-schedule":11,"rust.render.causal-overflow":12,"rust.render.frame-id-exhausted":13,"rust.profile.recorder-drop":14,"rust.profile.runtime-encode":15,"rust.profile.runtime-full":16,"rust.profile.runtime-closed":17,"ts.native.queue-timing":18,"rust.render.diagnostics":19}} */
#![allow(dead_code)]

pub const TRACE_V2_SCHEMA_VERSION: u16 = 2;
pub const TRACE_V2_MAGIC: u32 = 1129468995;
pub const TRACE_V2_BINARY_VERSION: u16 = 2;
pub const TRACE_V2_MAX_JSON_SAFE_INTEGER: u64 = 9007199254740991;
pub const TRACE_V2_MAX_CAUSE_REFS: usize = 8;
pub const TRACE_V2_MAX_SUBJECT_SAMPLES: usize = 16;
pub const TRACE_V2_MAX_SITE_PATH_BYTES: usize = 512;

pub const TRACE_PRODUCER_TS: u16 = 1;
pub const TRACE_PRODUCER_NATIVE_RENDER: u16 = 2;
pub const TRACE_PRODUCER_NATIVE_WATCHDOG: u16 = 3;
pub const TRACE_PRODUCER_SESSION_WRITER: u16 = 4;
pub const TRACE_PRODUCER_WASM_RENDER: u16 = 5;
pub const TRACE_PROBE_TS_ROUTING: u16 = 1;
pub const TRACE_PROBE_NATIVE_CPU: u16 = 2;
pub const TRACE_PROBE_GPU_TIMESTAMPS: u16 = 3;
pub const TRACE_PROBE_QUEUE: u16 = 4;
pub const TRACE_PROBE_PRESENT: u16 = 5;
pub const TRACE_PROBE_PIXEL_VERIFICATION: u16 = 6;
pub const TRACE_PROBE_INPUT_TO_PRESENT: u16 = 7;
pub const TRACE_CLOCK_PERFORMANCE_NOW: u16 = 1;
pub const TRACE_CLOCK_RUST_INSTANT: u16 = 2;
pub const TRACE_CLOCK_METAL_GPU: u16 = 3;
pub const TRACE_CLOCK_DISPLAY_PRESENT: u16 = 4;
pub const TRACE_LOSS_SOURCE_TS_PENDING_QUEUE: u16 = 1;
pub const TRACE_LOSS_SOURCE_NATIVE_RECORDER: u16 = 2;
pub const TRACE_LOSS_SOURCE_NATIVE_RUNTIME: u16 = 3;
pub const TRACE_LOSS_SOURCE_CAUSAL_OVERFLOW: u16 = 4;
pub const TRACE_LOSS_SOURCE_SESSION_WRITER: u16 = 5;
pub const TRACE_RECORD_KIND_TRACE_CAPABILITIES: u16 = 1;
pub const TRACE_RECORD_KIND_TRACE_CONTEXT: u16 = 2;
pub const TRACE_RECORD_KIND_SCENARIO_MARKER: u16 = 3;
pub const TRACE_RECORD_KIND_GESTURE_MARKER: u16 = 4;
pub const TRACE_RECORD_KIND_FRAME_SUMMARY: u16 = 5;
pub const TRACE_RECORD_KIND_CANVAS_EVENT: u16 = 6;
pub const TRACE_RECORD_KIND_INCIDENT_START: u16 = 7;
pub const TRACE_RECORD_KIND_INCIDENT_STOP: u16 = 8;
pub const TRACE_RECORD_KIND_PROFILER_HEALTH: u16 = 9;
pub const TRACE_RECORD_KIND_RECORDS_DROPPED: u16 = 10;
pub const TRACE_RECORD_KIND_SESSION_STOP: u16 = 11;
pub const TRACE_ACTION_SIGNAL: u16 = 1;
pub const TRACE_ACTION_INVALIDATE: u16 = 2;
pub const TRACE_ACTION_SCHEDULE: u16 = 3;
pub const TRACE_ACTION_LOOKUP: u16 = 4;
pub const TRACE_ACTION_ALLOCATE: u16 = 5;
pub const TRACE_ACTION_PROCESS: u16 = 6;
pub const TRACE_ACTION_REUSE: u16 = 7;
pub const TRACE_ACTION_DROP: u16 = 8;
pub const TRACE_ACTION_SUBMIT: u16 = 9;
pub const TRACE_ACTION_PRESENT: u16 = 10;
pub const TRACE_ACTION_VERIFY: u16 = 11;
pub const TRACE_SUBJECT_SESSION: u16 = 1;
pub const TRACE_SUBJECT_INPUT: u16 = 2;
pub const TRACE_SUBJECT_GESTURE: u16 = 3;
pub const TRACE_SUBJECT_SCENE: u16 = 4;
pub const TRACE_SUBJECT_VIEWPORT: u16 = 5;
pub const TRACE_SUBJECT_COMMIT: u16 = 6;
pub const TRACE_SUBJECT_QUEUE: u16 = 7;
pub const TRACE_SUBJECT_FRAME: u16 = 8;
pub const TRACE_SUBJECT_TILE: u16 = 9;
pub const TRACE_SUBJECT_NODE: u16 = 10;
pub const TRACE_SUBJECT_TEXT: u16 = 11;
pub const TRACE_SUBJECT_CHROME: u16 = 12;
pub const TRACE_SUBJECT_GEOMETRY: u16 = 13;
pub const TRACE_SUBJECT_INTERACTION: u16 = 14;
pub const TRACE_SUBJECT_MEMORY: u16 = 15;
pub const TRACE_SUBJECT_TRANSPORT: u16 = 16;
pub const TRACE_SUBJECT_GPU: u16 = 17;
pub const TRACE_SUBJECT_PRESENT: u16 = 18;
pub const TRACE_SUBJECT_PROFILER: u16 = 19;
pub const TRACE_REASON_MANUAL: u16 = 1;
pub const TRACE_REASON_DEADLINE_MISS: u16 = 2;
pub const TRACE_REASON_QUEUE_COALESCED: u16 = 3;
pub const TRACE_REASON_HEARTBEAT_MISSING: u16 = 4;
pub const TRACE_REASON_BROKEN_CAUSAL_LINEAGE: u16 = 5;
pub const TRACE_REASON_RECORDS_DROPPED: u16 = 6;
pub const TRACE_REASON_SINK_DEGRADED: u16 = 7;
pub const TRACE_REASON_UNSUPPORTED_CAPABILITY: u16 = 8;
pub const TRACE_CONFIDENCE_CONFIRMED: u16 = 1;
pub const TRACE_CONFIDENCE_HIGH_CONFIDENCE: u16 = 2;
pub const TRACE_CONFIDENCE_SUSPECTED: u16 = 3;
pub const TRACE_CONFIDENCE_UNVERIFIABLE: u16 = 4;
pub const TRACE_PRIORITY_PERFORMANCE: u16 = 1;
pub const TRACE_PRIORITY_CORRECTNESS: u16 = 2;
pub const TRACE_PRIORITY_HEALTH: u16 = 3;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TraceSiteV2 {
    pub id: u16,
    pub key: &'static str,
    pub path: &'static str,
    pub symbol: &'static str,
    pub subsystem: &'static str,
    pub action: u16,
    pub semantic_description: &'static str,
    pub allowed_reasons: &'static [u16],
    pub allowed_subjects: &'static [u16],
}
pub const TRACE_SITE_CATALOG: &[TraceSiteV2] = &[
    TraceSiteV2 { id: 1, key: "ts.profile.session-start", path: "packages/client/product/src/features/editor/devtools/tabs/performance/ContinuousProfileRecorder.ts", symbol: "ContinuousProfileRecorder.start", subsystem: "profiler", action: 1, semantic_description: "Starts a development profiling session.", allowed_reasons: &[1], allowed_subjects: &[1] },
    TraceSiteV2 { id: 2, key: "ts.profile.heartbeat", path: "packages/client/product/src/features/editor/devtools/tabs/performance/ContinuousProfileRecorder.ts", symbol: "ContinuousProfileRecorder.heartbeat", subsystem: "profiler", action: 11, semantic_description: "Records the profiler heartbeat and missing-heartbeat evidence.", allowed_reasons: &[1, 4], allowed_subjects: &[1, 19] },
    TraceSiteV2 { id: 3, key: "ts.native.frame-commit", path: "apps/native/src/host/tauriRenderCoreHost.ts", symbol: "flushFrame", subsystem: "native-bridge", action: 9, semantic_description: "Submits a frame commit to the native render host.", allowed_reasons: &[1, 2], allowed_subjects: &[6, 8] },
    TraceSiteV2 { id: 4, key: "ts.native.queue-coalesced", path: "apps/native/src/host/render-core/NativeInvokeQueue.ts", symbol: "replaceCoalesced", subsystem: "native-bridge", action: 8, semantic_description: "Replaces a coalesced native invocation with the newest frame.", allowed_reasons: &[3], allowed_subjects: &[7, 8] },
    TraceSiteV2 { id: 5, key: "rust.native.frame-commit", path: "packages/render-core/src/native_api/frame_commit.rs", symbol: "decode_frame", subsystem: "native-api", action: 6, semantic_description: "Decodes a committed frame for native rendering. For broken v1 lineage, samples[0].score is the exact unknown-contributor count while count clamps at u32.", allowed_reasons: &[1, 5], allowed_subjects: &[6, 4] },
    TraceSiteV2 { id: 6, key: "rust.render.frame", path: "packages/render-core/src/native_api/loop.rs", symbol: "render_until_full", subsystem: "render", action: 6, semantic_description: "Processes the render loop until the current frame is complete.", allowed_reasons: &[1, 2, 5], allowed_subjects: &[8, 9, 17] },
    TraceSiteV2 { id: 7, key: "rust.render.present", path: "packages/render-core/src/native_api/loop.rs", symbol: "present_frame", subsystem: "render", action: 10, semantic_description: "Presents a completed native render frame.", allowed_reasons: &[1, 2, 5], allowed_subjects: &[8, 18] },
    TraceSiteV2 { id: 8, key: "rust.watchdog.heartbeat-missing", path: "packages/render-core/src/trace/recorder.rs", symbol: "NativeTraceControl.watchdog_tick", subsystem: "watchdog", action: 11, semantic_description: "Detects a missing profiler heartbeat.", allowed_reasons: &[4], allowed_subjects: &[19, 1] },
    TraceSiteV2 { id: 9, key: "rust.profile.sink", path: "apps/native/src-tauri/src/native_profile_trace.rs", symbol: "NativeProfileTraceSink.try_emit", subsystem: "profile-sink", action: 8, semantic_description: "Reports bounded sink degradation and dropped trace records.", allowed_reasons: &[6, 7], allowed_subjects: &[16, 19] },
    TraceSiteV2 { id: 10, key: "rust.profile.writer", path: "apps/native/src-tauri/plugins/tauri-plugin-crystal-dev-profile/src/lib.rs", symbol: "ProfileSessionCoordinator.append_native_ndjson", subsystem: "profile-writer", action: 9, semantic_description: "Appends accepted native records to the profiling session.", allowed_reasons: &[1, 8], allowed_subjects: &[1, 16] },
    TraceSiteV2 { id: 11, key: "ts.native.frame-schedule", path: "apps/native/src/host/tauriRenderCoreHost.ts", symbol: "flushFrame", subsystem: "native-bridge", action: 3, semantic_description: "Schedules an admitted causal frame commit on the native invoke queue.", allowed_reasons: &[1], allowed_subjects: &[7, 8] },
    TraceSiteV2 { id: 12, key: "rust.render.causal-overflow", path: "packages/render-core/src/native_api/loop.rs", symbol: "RenderTraceState::record_causal_overflow", subsystem: "render", action: 8, semantic_description: "Reports contributors omitted from a bounded native-frame causal sample or safe-total limit. samples[0].score is the exact omitted-contributor count while count clamps at u32.", allowed_reasons: &[6], allowed_subjects: &[6, 8] },
    TraceSiteV2 { id: 13, key: "rust.render.frame-id-exhausted", path: "packages/render-core/src/native_api/loop.rs", symbol: "RenderTraceState::record_frame_id_exhausted", subsystem: "render", action: 8, semantic_description: "Reports frame summary and present facts omitted after native frame identity exhaustion.", allowed_reasons: &[6], allowed_subjects: &[8, 18] },
    TraceSiteV2 { id: 14, key: "rust.profile.recorder-drop", path: "packages/render-core/src/trace/recorder.rs", symbol: "NativeLossJournal::count", subsystem: "profile-recorder", action: 8, semantic_description: "Reports exact native recorder rejection and priority-eviction loss segments. samples[0].score is the affected priority ID; scopeId and count are the affected scope and exact segment count.", allowed_reasons: &[6], allowed_subjects: &[19] },
    TraceSiteV2 { id: 15, key: "rust.profile.runtime-encode", path: "packages/render-core/src/trace/sink.rs", symbol: "NativeTraceRuntime::drain_point", subsystem: "profile-sink", action: 8, semantic_description: "Reports exact native trace encode-degradation segments without claiming retained source records were discarded. samples[0].score is the affected priority ID; scopeId and count are the affected scope and exact segment count.", allowed_reasons: &[7], allowed_subjects: &[16] },
    TraceSiteV2 { id: 16, key: "rust.profile.runtime-full", path: "packages/render-core/src/trace/sink.rs", symbol: "NativeTraceRuntime::drain_point", subsystem: "profile-sink", action: 8, semantic_description: "Reports exact native trace Full-handoff degradation segments without claiming retained source records were discarded. samples[0].score is the affected priority ID; scopeId and count are the affected scope and exact segment count.", allowed_reasons: &[7], allowed_subjects: &[16] },
    TraceSiteV2 { id: 17, key: "rust.profile.runtime-closed", path: "packages/render-core/src/trace/sink.rs", symbol: "NativeTraceRuntime::drain_point", subsystem: "profile-sink", action: 8, semantic_description: "Reports exact native trace Closed-handoff degradation segments without claiming retained source records were discarded. samples[0].score is the affected priority ID; scopeId and count are the affected scope and exact segment count.", allowed_reasons: &[7], allowed_subjects: &[16] },
    TraceSiteV2 { id: 18, key: "ts.native.queue-timing", path: "apps/native/src/host/render-core/NativeInvokeQueue.ts", symbol: "reportTiming", subsystem: "native-bridge", action: 6, semantic_description: "DEV-only native invoke queue timing, same performance-now clock. Numeric facts: 1 phase (1 dispatch, 2 fulfilled, 3 rejected, 4 closed); 2 queued age ms; 3 surviving request wait ms; 4 IPC service ms (absent on dispatch and undispatched closure); 5 total age ms; 6 backlog at enqueue (including active); 7 pending at dispatch; 8 coalesced replacements; 9 command class (0 other, 1 frame_commit, 2 resize_surface, 3 readback); 10 queue invocation sequence. Queued age retains the original queue slot; survivor wait resets at replacement. Service ends at JavaScript promise acknowledgement or queue closure, not native presentation.", allowed_reasons: &[1], allowed_subjects: &[7] },
    TraceSiteV2 { id: 19, key: "rust.render.diagnostics", path: "packages/render-core/src/native_api/frame_diagnostics.rs", symbol: "frame_diagnostic_samples", subsystem: "render-diagnostics", action: 6, semantic_description: "DEV recording only. Fixed shards of completed-frame numeric diagnostics, joined by nativeFrameId. count is the 1-based shard ordinal, sampleTotal is the complete metric count, samples.subjectId identifies diagnosticMetrics entries. Zero samples are explicit; missing shards mean incomplete. Native presentation endpoints measure CPU submission, not photons. The longest tile flush and latest composition flush_and_submit report exact macOS mach_absolute_time intervals for correlation with Instruments. A zero start denotes no observed interval. CPU microseconds are valid only when the corresponding CPU observed flag is set. Each render pass composes at most once. If several attempts run before a successful submission, function.compose_submit.calls counts them and only the latest composition interval is retained.", allowed_reasons: &[1, 5], allowed_subjects: &[8] },
];

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TraceRefV2 {
    pub producer_id: u16,
    pub producer_seq: u64,
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CompactFrameContextV2 {
    pub commit_ref: TraceRefV2,
    pub cause_ref: Option<TraceRefV2>,
    pub scene_revision: Option<u64>,
    pub viewport_revision: Option<u64>,
    pub input_seq: Option<u64>,
    pub gesture_seq: Option<u64>,
    pub scenario_step_seq: Option<u64>,
}
pub const TRACE_RECORD_KINDS: &[&str] = &[
    "trace-capabilities",
    "trace-context",
    "scenario-marker",
    "gesture-marker",
    "frame-summary",
    "canvas-event",
    "incident-start",
    "incident-stop",
    "profiler-health",
    "records-dropped",
    "session-stop",
];
pub const TRACE_ACTIONS: &[&str] = &[
    "signal",
    "invalidate",
    "schedule",
    "lookup",
    "allocate",
    "process",
    "reuse",
    "drop",
    "submit",
    "present",
    "verify",
];
pub const TRACE_SUBJECTS: &[&str] = &[
    "session",
    "input",
    "gesture",
    "scene",
    "viewport",
    "commit",
    "queue",
    "frame",
    "tile",
    "node",
    "text",
    "chrome",
    "geometry",
    "interaction",
    "memory",
    "transport",
    "gpu",
    "present",
    "profiler",
];
pub const TRACE_REASONS: &[&str] = &[
    "manual",
    "deadline-miss",
    "queue-coalesced",
    "heartbeat-missing",
    "broken-causal-lineage",
    "records-dropped",
    "sink-degraded",
    "unsupported-capability",
];
pub const TRACE_PROBE_IDS: &[u16] = &[
    TRACE_PROBE_TS_ROUTING,
    TRACE_PROBE_NATIVE_CPU,
    TRACE_PROBE_GPU_TIMESTAMPS,
    TRACE_PROBE_QUEUE,
    TRACE_PROBE_PRESENT,
    TRACE_PROBE_PIXEL_VERIFICATION,
    TRACE_PROBE_INPUT_TO_PRESENT,
];
pub const TRACE_CLOCK_IDS: &[u16] = &[
    TRACE_CLOCK_PERFORMANCE_NOW,
    TRACE_CLOCK_RUST_INSTANT,
    TRACE_CLOCK_METAL_GPU,
    TRACE_CLOCK_DISPLAY_PRESENT,
];
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CompactFrameContextError {
    UnknownFlags,
    InvalidProducerId,
    InvalidProducerSequence,
    UnsafeJsonInteger,
    Truncated,
    TrailingBytes,
}
const COMPACT_FRAME_FLAGS_MASK: u8 = 0x3f;
fn valid_trace_producer(id: u16) -> bool {
    matches!(
        id,
        TRACE_PRODUCER_TS
            | TRACE_PRODUCER_NATIVE_RENDER
            | TRACE_PRODUCER_NATIVE_WATCHDOG
            | TRACE_PRODUCER_SESSION_WRITER
            | TRACE_PRODUCER_WASM_RENDER
    )
}
fn compact_take<'a>(
    bytes: &'a [u8],
    offset: &mut usize,
    size: usize,
) -> Result<&'a [u8], CompactFrameContextError> {
    let end = offset
        .checked_add(size)
        .ok_or(CompactFrameContextError::Truncated)?;
    let value = bytes
        .get(*offset..end)
        .ok_or(CompactFrameContextError::Truncated)?;
    *offset = end;
    Ok(value)
}
fn compact_read_u16(bytes: &[u8], offset: &mut usize) -> Result<u16, CompactFrameContextError> {
    let value = compact_take(bytes, offset, 2)?;
    Ok(u16::from_le_bytes([value[0], value[1]]))
}
fn compact_read_u64(bytes: &[u8], offset: &mut usize) -> Result<u64, CompactFrameContextError> {
    let value = compact_take(bytes, offset, 8)?;
    let number = u64::from_le_bytes(value.try_into().unwrap());
    if number > TRACE_V2_MAX_JSON_SAFE_INTEGER {
        return Err(CompactFrameContextError::UnsafeJsonInteger);
    }
    Ok(number)
}
fn compact_read_ref(
    bytes: &[u8],
    offset: &mut usize,
) -> Result<TraceRefV2, CompactFrameContextError> {
    let producer_id = compact_read_u16(bytes, offset)?;
    if !valid_trace_producer(producer_id) {
        return Err(CompactFrameContextError::InvalidProducerId);
    }
    let producer_seq = compact_read_u64(bytes, offset)?;
    if producer_seq == 0 {
        return Err(CompactFrameContextError::InvalidProducerSequence);
    }
    Ok(TraceRefV2 {
        producer_id,
        producer_seq,
    })
}
pub fn decode_compact_frame_context_v2(
    bytes: &[u8],
) -> Result<CompactFrameContextV2, CompactFrameContextError> {
    let mut offset = 0;
    let flags = *compact_take(bytes, &mut offset, 1)?.first().unwrap();
    if flags & !COMPACT_FRAME_FLAGS_MASK != 0 {
        return Err(CompactFrameContextError::UnknownFlags);
    }
    let commit_ref = compact_read_ref(bytes, &mut offset)?;
    let cause_ref = if flags & FLAG_CAUSE == 0 {
        None
    } else {
        Some(compact_read_ref(bytes, &mut offset)?)
    };
    let mut optional = |flag| {
        if flags & flag == 0 {
            Ok(None)
        } else {
            compact_read_u64(bytes, &mut offset).map(Some)
        }
    };
    let scene_revision = optional(FLAG_SCENE)?;
    let viewport_revision = optional(FLAG_VIEWPORT)?;
    let input_seq = optional(FLAG_INPUT)?;
    let gesture_seq = optional(FLAG_GESTURE)?;
    let scenario_step_seq = optional(FLAG_SCENARIO)?;
    if offset != bytes.len() {
        return Err(CompactFrameContextError::TrailingBytes);
    }
    Ok(CompactFrameContextV2 {
        commit_ref,
        cause_ref,
        scene_revision,
        viewport_revision,
        input_seq,
        gesture_seq,
        scenario_step_seq,
    })
}
fn compact_push_ref(out: &mut Vec<u8>, value: &TraceRefV2) -> Result<(), CompactFrameContextError> {
    if !valid_trace_producer(value.producer_id) {
        return Err(CompactFrameContextError::InvalidProducerId);
    }
    if value.producer_seq == 0 {
        return Err(CompactFrameContextError::InvalidProducerSequence);
    }
    if value.producer_seq > TRACE_V2_MAX_JSON_SAFE_INTEGER {
        return Err(CompactFrameContextError::UnsafeJsonInteger);
    }
    push_u16(out, value.producer_id);
    push_u64(out, value.producer_seq);
    Ok(())
}
pub fn encode_compact_frame_context_v2(
    context: &CompactFrameContextV2,
) -> Result<Vec<u8>, CompactFrameContextError> {
    let mut flags = 0;
    if context.cause_ref.is_some() {
        flags |= FLAG_CAUSE;
    }
    if context.scene_revision.is_some() {
        flags |= FLAG_SCENE;
    }
    if context.viewport_revision.is_some() {
        flags |= FLAG_VIEWPORT;
    }
    if context.input_seq.is_some() {
        flags |= FLAG_INPUT;
    }
    if context.gesture_seq.is_some() {
        flags |= FLAG_GESTURE;
    }
    if context.scenario_step_seq.is_some() {
        flags |= FLAG_SCENARIO;
    }
    let mut out = Vec::with_capacity(61);
    out.push(flags);
    compact_push_ref(&mut out, &context.commit_ref)?;
    if let Some(cause) = &context.cause_ref {
        compact_push_ref(&mut out, cause)?;
    }
    for value in [
        context.scene_revision,
        context.viewport_revision,
        context.input_seq,
        context.gesture_seq,
        context.scenario_step_seq,
    ]
    .into_iter()
    .flatten()
    {
        if value > TRACE_V2_MAX_JSON_SAFE_INTEGER {
            return Err(CompactFrameContextError::UnsafeJsonInteger);
        }
        push_u64(&mut out, value);
    }
    Ok(out)
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TraceFixtureRecordV2 {
    pub producer_id: u16,
    pub producer_seq: u64,
    pub record_kind_id: u16,
    pub action_id: u16,
    pub subject_id: u16,
    pub reason_id: u16,
    pub site_id: u16,
    pub cause_refs: Vec<TraceRefV2>,
    pub context: CompactFrameContextV2,
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum TraceFixtureError {
    InvalidMagic,
    UnknownMajorVersion,
    Truncated,
    TooManyCauseRefs,
    UnsafeJsonInteger,
    InconsistentCausePresence,
    TrailingBytes,
}
const FLAG_CAUSE: u8 = 1;
const FLAG_SCENE: u8 = 2;
const FLAG_VIEWPORT: u8 = 4;
const FLAG_INPUT: u8 = 8;
const FLAG_GESTURE: u8 = 16;
const FLAG_SCENARIO: u8 = 32;
fn take<'a>(
    bytes: &'a [u8],
    offset: &mut usize,
    size: usize,
) -> Result<&'a [u8], TraceFixtureError> {
    let end = offset
        .checked_add(size)
        .ok_or(TraceFixtureError::Truncated)?;
    let value = bytes
        .get(*offset..end)
        .ok_or(TraceFixtureError::Truncated)?;
    *offset = end;
    Ok(value)
}
fn read_u16(bytes: &[u8], offset: &mut usize) -> Result<u16, TraceFixtureError> {
    let value = take(bytes, offset, 2)?;
    Ok(u16::from_le_bytes([value[0], value[1]]))
}
fn read_u32(bytes: &[u8], offset: &mut usize) -> Result<u32, TraceFixtureError> {
    let value = take(bytes, offset, 4)?;
    Ok(u32::from_le_bytes([value[0], value[1], value[2], value[3]]))
}
fn read_u64(bytes: &[u8], offset: &mut usize) -> Result<u64, TraceFixtureError> {
    let value = take(bytes, offset, 8)?;
    let number = u64::from_le_bytes([
        value[0], value[1], value[2], value[3], value[4], value[5], value[6], value[7],
    ]);
    if number > TRACE_V2_MAX_JSON_SAFE_INTEGER {
        return Err(TraceFixtureError::UnsafeJsonInteger);
    }
    Ok(number)
}
pub fn decode_trace_fixture(bytes: &[u8]) -> Result<Vec<TraceFixtureRecordV2>, TraceFixtureError> {
    let mut offset = 0;
    if read_u32(bytes, &mut offset)? != TRACE_V2_MAGIC {
        return Err(TraceFixtureError::InvalidMagic);
    }
    if read_u16(bytes, &mut offset)? != TRACE_V2_BINARY_VERSION {
        return Err(TraceFixtureError::UnknownMajorVersion);
    }
    let count = read_u16(bytes, &mut offset)?;
    let mut records = Vec::with_capacity(count as usize);
    for _ in 0..count {
        let producer_id = read_u16(bytes, &mut offset)?;
        let producer_seq = read_u64(bytes, &mut offset)?;
        let record_kind_id = read_u16(bytes, &mut offset)?;
        let action_id = read_u16(bytes, &mut offset)?;
        let subject_id = read_u16(bytes, &mut offset)?;
        let reason_id = read_u16(bytes, &mut offset)?;
        let site_id = read_u16(bytes, &mut offset)?;
        let cause_count = take(bytes, &mut offset, 1)?[0] as usize;
        let flags = take(bytes, &mut offset, 1)?[0];
        if cause_count > TRACE_V2_MAX_CAUSE_REFS {
            return Err(TraceFixtureError::TooManyCauseRefs);
        }
        let mut cause_refs = Vec::with_capacity(cause_count);
        for _ in 0..cause_count {
            cause_refs.push(TraceRefV2 {
                producer_id: read_u16(bytes, &mut offset)?,
                producer_seq: read_u64(bytes, &mut offset)?,
            });
        }
        let mut optional = |flag: u8| {
            if flags & flag == 0 {
                Ok(None)
            } else {
                read_u64(bytes, &mut offset).map(Some)
            }
        };
        let scene_revision = optional(FLAG_SCENE)?;
        let viewport_revision = optional(FLAG_VIEWPORT)?;
        let input_seq = optional(FLAG_INPUT)?;
        let gesture_seq = optional(FLAG_GESTURE)?;
        let scenario_step_seq = optional(FLAG_SCENARIO)?;
        if (flags & FLAG_CAUSE == 0) != cause_refs.is_empty() {
            return Err(TraceFixtureError::InconsistentCausePresence);
        }
        let commit_ref = TraceRefV2 {
            producer_id,
            producer_seq,
        };
        records.push(TraceFixtureRecordV2 {
            producer_id,
            producer_seq,
            record_kind_id,
            action_id,
            subject_id,
            reason_id,
            site_id,
            context: CompactFrameContextV2 {
                commit_ref,
                cause_ref: cause_refs.first().cloned(),
                scene_revision,
                viewport_revision,
                input_seq,
                gesture_seq,
                scenario_step_seq,
            },
            cause_refs,
        });
    }
    if offset != bytes.len() {
        return Err(TraceFixtureError::TrailingBytes);
    }
    Ok(records)
}
fn push_u16(out: &mut Vec<u8>, value: u16) {
    out.extend_from_slice(&value.to_le_bytes());
}
fn push_u32(out: &mut Vec<u8>, value: u32) {
    out.extend_from_slice(&value.to_le_bytes());
}
fn push_u64(out: &mut Vec<u8>, value: u64) {
    out.extend_from_slice(&value.to_le_bytes());
}
pub fn encode_trace_fixture(
    records: &[TraceFixtureRecordV2],
) -> Result<Vec<u8>, TraceFixtureError> {
    let mut out = Vec::new();
    push_u32(&mut out, TRACE_V2_MAGIC);
    push_u16(&mut out, TRACE_V2_BINARY_VERSION);
    push_u16(
        &mut out,
        records
            .len()
            .try_into()
            .map_err(|_| TraceFixtureError::Truncated)?,
    );
    for record in records {
        if record.producer_seq > TRACE_V2_MAX_JSON_SAFE_INTEGER {
            return Err(TraceFixtureError::UnsafeJsonInteger);
        }
        if record.cause_refs.len() > TRACE_V2_MAX_CAUSE_REFS {
            return Err(TraceFixtureError::TooManyCauseRefs);
        }
        let context = &record.context;
        let mut flags = 0;
        if !record.cause_refs.is_empty() {
            flags |= FLAG_CAUSE;
        }
        if context.scene_revision.is_some() {
            flags |= FLAG_SCENE;
        }
        if context.viewport_revision.is_some() {
            flags |= FLAG_VIEWPORT;
        }
        if context.input_seq.is_some() {
            flags |= FLAG_INPUT;
        }
        if context.gesture_seq.is_some() {
            flags |= FLAG_GESTURE;
        }
        if context.scenario_step_seq.is_some() {
            flags |= FLAG_SCENARIO;
        }
        push_u16(&mut out, record.producer_id);
        push_u64(&mut out, record.producer_seq);
        push_u16(&mut out, record.record_kind_id);
        push_u16(&mut out, record.action_id);
        push_u16(&mut out, record.subject_id);
        push_u16(&mut out, record.reason_id);
        push_u16(&mut out, record.site_id);
        out.push(record.cause_refs.len() as u8);
        out.push(flags);
        for cause in &record.cause_refs {
            if cause.producer_seq > TRACE_V2_MAX_JSON_SAFE_INTEGER {
                return Err(TraceFixtureError::UnsafeJsonInteger);
            }
            push_u16(&mut out, cause.producer_id);
            push_u64(&mut out, cause.producer_seq);
        }
        for value in [
            context.scene_revision,
            context.viewport_revision,
            context.input_seq,
            context.gesture_seq,
            context.scenario_step_seq,
        ]
        .into_iter()
        .flatten()
        {
            if value > TRACE_V2_MAX_JSON_SAFE_INTEGER {
                return Err(TraceFixtureError::UnsafeJsonInteger);
            }
            push_u64(&mut out, value);
        }
    }
    Ok(out)
}

pub const TRACE_V2_ROUND_TRIP_FIXTURE: &[u8] = &[
    67, 84, 82, 67, 2, 0, 19, 0, 1, 0, 101, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1,
    63, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 233, 3, 0, 0, 0, 0, 0, 0, 209, 7, 0, 0, 0, 0, 0, 0, 185, 11,
    0, 0, 0, 0, 0, 0, 161, 15, 0, 0, 0, 0, 0, 0, 137, 19, 0, 0, 0, 0, 0, 0, 2, 0, 102, 0, 0, 0, 0,
    0, 0, 0, 2, 0, 2, 0, 2, 0, 2, 0, 2, 0, 0, 0, 3, 0, 103, 0, 0, 0, 0, 0, 0, 0, 3, 0, 3, 0, 3, 0,
    3, 0, 3, 0, 1, 1, 1, 0, 3, 0, 0, 0, 0, 0, 0, 0, 4, 0, 104, 0, 0, 0, 0, 0, 0, 0, 4, 0, 4, 0, 4,
    0, 4, 0, 4, 0, 0, 2, 236, 3, 0, 0, 0, 0, 0, 0, 5, 0, 105, 0, 0, 0, 0, 0, 0, 0, 5, 0, 5, 0, 5,
    0, 5, 0, 5, 0, 1, 5, 1, 0, 5, 0, 0, 0, 0, 0, 0, 0, 213, 7, 0, 0, 0, 0, 0, 0, 1, 0, 106, 0, 0,
    0, 0, 0, 0, 0, 6, 0, 6, 0, 6, 0, 6, 0, 6, 0, 0, 8, 190, 11, 0, 0, 0, 0, 0, 0, 2, 0, 107, 0, 0,
    0, 0, 0, 0, 0, 7, 0, 7, 0, 7, 0, 7, 0, 7, 0, 1, 19, 1, 0, 7, 0, 0, 0, 0, 0, 0, 0, 239, 3, 0, 0,
    0, 0, 0, 0, 167, 15, 0, 0, 0, 0, 0, 0, 3, 0, 108, 0, 0, 0, 0, 0, 0, 0, 8, 0, 8, 0, 8, 0, 8, 0,
    8, 0, 0, 32, 144, 19, 0, 0, 0, 0, 0, 0, 4, 0, 109, 0, 0, 0, 0, 0, 0, 0, 9, 0, 9, 0, 9, 0, 1, 0,
    9, 0, 1, 5, 1, 0, 9, 0, 0, 0, 0, 0, 0, 0, 217, 7, 0, 0, 0, 0, 0, 0, 5, 0, 110, 0, 0, 0, 0, 0,
    0, 0, 10, 0, 10, 0, 10, 0, 2, 0, 10, 0, 0, 2, 242, 3, 0, 0, 0, 0, 0, 0, 1, 0, 111, 0, 0, 0, 0,
    0, 0, 0, 11, 0, 11, 0, 11, 0, 3, 0, 11, 0, 1, 9, 1, 0, 11, 0, 0, 0, 0, 0, 0, 0, 195, 11, 0, 0,
    0, 0, 0, 0, 2, 0, 112, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 0, 12, 0, 4, 0, 12, 0, 0, 0, 3, 0, 113, 0,
    0, 0, 0, 0, 0, 0, 2, 0, 2, 0, 13, 0, 5, 0, 13, 0, 1, 23, 1, 0, 13, 0, 0, 0, 0, 0, 0, 0, 245, 3,
    0, 0, 0, 0, 0, 0, 221, 7, 0, 0, 0, 0, 0, 0, 173, 15, 0, 0, 0, 0, 0, 0, 4, 0, 114, 0, 0, 0, 0,
    0, 0, 0, 3, 0, 3, 0, 14, 0, 6, 0, 14, 0, 0, 0, 5, 0, 115, 0, 0, 0, 0, 0, 0, 0, 4, 0, 4, 0, 15,
    0, 7, 0, 15, 0, 1, 33, 1, 0, 15, 0, 0, 0, 0, 0, 0, 0, 151, 19, 0, 0, 0, 0, 0, 0, 1, 0, 116, 0,
    0, 0, 0, 0, 0, 0, 5, 0, 5, 0, 16, 0, 8, 0, 16, 0, 0, 10, 248, 3, 0, 0, 0, 0, 0, 0, 200, 11, 0,
    0, 0, 0, 0, 0, 2, 0, 117, 0, 0, 0, 0, 0, 0, 0, 6, 0, 6, 0, 17, 0, 1, 0, 17, 0, 1, 5, 1, 0, 17,
    0, 0, 0, 0, 0, 0, 0, 225, 7, 0, 0, 0, 0, 0, 0, 3, 0, 118, 0, 0, 0, 0, 0, 0, 0, 7, 0, 7, 0, 18,
    0, 2, 0, 18, 0, 0, 0, 4, 0, 119, 0, 0, 0, 0, 0, 0, 0, 8, 0, 8, 0, 19, 0, 3, 0, 19, 0, 1, 19, 1,
    0, 19, 0, 0, 0, 0, 0, 0, 0, 251, 3, 0, 0, 0, 0, 0, 0, 179, 15, 0, 0, 0, 0, 0, 0,
];
