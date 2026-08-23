use std::collections::VecDeque;
use std::sync::{Arc, Condvar, Mutex};

use crystal_native_lib::native_profile_trace::{
    NativeBatchAppender, NativeProfileTraceAdapter, NativeProfileTraceError, TraceHeartbeatV2,
    TraceRefV2, TraceSessionContextV2, NATIVE_TRACE_QUEUE_CAPACITY, NATIVE_TRACE_QUEUE_MAX_BYTES,
};
use render_core::trace::generated_schema_v2::*;
use render_core::trace::{
    NumericSample, TraceBatch, TraceRecord, TraceRef, TraceSink, TraceSinkStatus,
};
use serde_json::Value;

#[derive(Default)]
struct FakeAppenderState {
    active_session: Option<String>,
    attempts: Vec<(String, Vec<u8>)>,
    persisted: Vec<(String, Vec<u8>)>,
    failures: VecDeque<NativeProfileTraceError>,
    blocked: bool,
    entered: bool,
    released: bool,
    worker_names: Vec<String>,
}

#[derive(Default)]
struct FakeAppender {
    state: Mutex<FakeAppenderState>,
    changed: Condvar,
}

impl FakeAppender {
    fn active(session_id: &str) -> Self {
        Self {
            state: Mutex::new(FakeAppenderState {
                active_session: Some(session_id.to_owned()),
                ..FakeAppenderState::default()
            }),
            changed: Condvar::new(),
        }
    }

    fn set_active_session(&self, session_id: &str) {
        self.state.lock().unwrap().active_session = Some(session_id.to_owned());
    }

    fn block_next_append(&self) {
        let mut state = self.state.lock().unwrap();
        state.blocked = true;
        state.entered = false;
        state.released = false;
    }

    fn wait_until_append_enters(&self) {
        let mut state = self.state.lock().unwrap();
        while !state.entered {
            state = self.changed.wait(state).unwrap();
        }
    }

    fn release_append(&self) {
        let mut state = self.state.lock().unwrap();
        state.released = true;
        self.changed.notify_all();
    }

    fn fail_next(&self, error: NativeProfileTraceError) {
        self.state.lock().unwrap().failures.push_back(error);
    }

    fn attempts(&self) -> Vec<(String, Vec<u8>)> {
        self.state.lock().unwrap().attempts.clone()
    }

    fn persisted(&self) -> Vec<(String, Vec<u8>)> {
        self.state.lock().unwrap().persisted.clone()
    }

    fn worker_names(&self) -> Vec<String> {
        self.state.lock().unwrap().worker_names.clone()
    }
}

impl NativeBatchAppender for FakeAppender {
    fn active_session_id(&self) -> Option<String> {
        self.state.lock().unwrap().active_session.clone()
    }

    fn append_native_ndjson(
        &self,
        session_id: &str,
        ndjson: Vec<u8>,
    ) -> Result<(), NativeProfileTraceError> {
        let mut state = self.state.lock().unwrap();
        state.worker_names.push(
            std::thread::current()
                .name()
                .unwrap_or("unnamed")
                .to_owned(),
        );
        state.attempts.push((session_id.to_owned(), ndjson.clone()));
        if state.blocked {
            state.entered = true;
            self.changed.notify_all();
            while !state.released {
                state = self.changed.wait(state).unwrap();
            }
            state.blocked = false;
        }
        if let Some(error) = state.failures.pop_front() {
            return Err(error);
        }
        state.persisted.push((session_id.to_owned(), ndjson));
        Ok(())
    }
}

fn context() -> TraceSessionContextV2 {
    TraceSessionContextV2 {
        advertised_heartbeat_interval_ms: 250,
    }
}

fn frame_batch(producer_seq: u64) -> TraceBatch {
    let mut record = TraceRecord::new(
        TRACE_RECORD_KIND_FRAME_SUMMARY,
        TRACE_PRIORITY_PERFORMANCE,
        7,
    );
    record.producer_seq = producer_seq;
    record.monotonic_ms = 11;
    TraceBatch::encode(&[record]).unwrap()
}

fn retryable_failure() -> NativeProfileTraceError {
    NativeProfileTraceError {
        code: "profile-io",
        message: "injected persistence failure".to_owned(),
        retryable: true,
    }
}

#[test]
fn native_batch_persists_without_a_webcontent_append() {
    let appender = Arc::new(FakeAppender::active("profile-native"));
    let adapter = NativeProfileTraceAdapter::new(appender.clone()).unwrap();
    adapter.start("profile-native", context()).unwrap();

    assert_eq!(
        adapter.sink().try_emit(frame_batch(1)),
        TraceSinkStatus::Accepted,
    );
    adapter.stop("profile-native").unwrap();

    let persisted = appender.persisted();
    assert_eq!(persisted.len(), 1);
    assert_eq!(persisted[0].0, "profile-native");
    assert_eq!(
        std::str::from_utf8(&persisted[0].1).unwrap(),
        "{\"v\":2,\"kind\":\"frame-summary\",\"priority\":\"performance\",\"mode\":\"light\",\"sessionId\":\"profile-native\",\"producerId\":2,\"producerSeq\":1,\"monotonicMs\":11,\"scopeId\":7,\"payload\":{\"kind\":\"none\"}}\n",
    );
    assert_eq!(appender.worker_names(), ["crystal-profile-writer"]);
}

#[test]
fn blocked_worker_bounds_items_and_bytes_and_full_send_releases_reservation() {
    let appender = Arc::new(FakeAppender::active("profile-bounded"));
    appender.block_next_append();
    let batch_bytes = frame_batch(1).byte_len();
    let adapter = NativeProfileTraceAdapter::with_limits(
        appender.clone(),
        2,
        batch_bytes * 3,
        32 * 1024 * 1024,
    )
    .unwrap();
    adapter.start("profile-bounded", context()).unwrap();
    let sink = adapter.sink();

    assert_eq!(sink.try_emit(frame_batch(1)), TraceSinkStatus::Accepted);
    appender.wait_until_append_enters();
    assert_eq!(sink.try_emit(frame_batch(2)), TraceSinkStatus::Accepted);
    assert_eq!(sink.try_emit(frame_batch(3)), TraceSinkStatus::Accepted);
    assert_eq!(sink.reserved_bytes(), batch_bytes * 3);
    assert_eq!(sink.try_emit(frame_batch(4)), TraceSinkStatus::Full);
    assert_eq!(sink.reserved_bytes(), batch_bytes * 3);

    appender.release_append();
    adapter.stop("profile-bounded").unwrap();
    assert_eq!(sink.reserved_bytes(), 0);
    let sequences: Vec<u64> = appender
        .persisted()
        .iter()
        .flat_map(|(_, bytes)| {
            String::from_utf8(bytes.clone())
                .unwrap()
                .lines()
                .map(str::to_owned)
                .collect::<Vec<_>>()
        })
        .map(|line| {
            serde_json::from_str::<Value>(&line).unwrap()["producerSeq"]
                .as_u64()
                .unwrap()
        })
        .collect();
    assert_eq!(sequences, [1, 2, 3]);
}

#[test]
fn inactive_stopping_and_disconnected_sinks_close_without_waiting() {
    let appender = Arc::new(FakeAppender::active("profile-closed"));
    let adapter = NativeProfileTraceAdapter::new(appender).unwrap();
    let sink = adapter.sink();
    assert_eq!(sink.try_emit(frame_batch(1)), TraceSinkStatus::Closed);

    adapter.start("profile-closed", context()).unwrap();
    adapter.stop("profile-closed").unwrap();
    assert_eq!(sink.try_emit(frame_batch(2)), TraceSinkStatus::Closed);

    drop(adapter);
    assert_eq!(sink.try_emit(frame_batch(3)), TraceSinkStatus::Closed);
}

#[test]
fn fully_populated_record_serializes_to_the_literal_v2_shape() {
    let appender = Arc::new(FakeAppender::active("profile-full"));
    let adapter = NativeProfileTraceAdapter::new(appender.clone()).unwrap();
    adapter.start("profile-full", context()).unwrap();
    let mut record = TraceRecord::new(TRACE_RECORD_KIND_CANVAS_EVENT, TRACE_PRIORITY_HEALTH, 42);
    record.producer_seq = 7;
    record.monotonic_ms = 123;
    record.site_id = 9;
    record.action_id = TRACE_ACTION_DROP;
    record.subject_id = TRACE_SUBJECT_PROFILER;
    record.reason_id = TRACE_REASON_SINK_DEGRADED;
    record.incident_id = 55;
    record.native_frame_id = 66;
    record.cause_count = 2;
    record.cause_refs[0] = TraceRef {
        producer_id: TRACE_PRODUCER_TS,
        producer_seq: 11,
    };
    record.cause_refs[1] = TraceRef {
        producer_id: TRACE_PRODUCER_NATIVE_RENDER,
        producer_seq: 12,
    };
    record.context_flags = 0x1f;
    record.scene_revision = 21;
    record.viewport_revision = 22;
    record.input_seq = 23;
    record.gesture_seq = 24;
    record.scenario_step_seq = 25;
    record.duration_us = 26;
    record.count = 27;
    record.byte_delta = -28;
    record.sample_count = 2;
    record.samples[0] = NumericSample {
        subject_id: 29,
        score: -30,
    };
    record.samples[1] = NumericSample {
        subject_id: 31,
        score: 32,
    };
    record.sample_total = 33;
    record.sample_digest = 9_007_199_254_740_991;

    assert_eq!(
        adapter
            .sink()
            .try_emit(TraceBatch::encode(&[record]).unwrap()),
        TraceSinkStatus::Accepted,
    );
    adapter.stop("profile-full").unwrap();

    let persisted = appender.persisted();
    assert_eq!(persisted.len(), 1);
    assert_eq!(
        std::str::from_utf8(&persisted[0].1).unwrap(),
        "{\"v\":2,\"kind\":\"canvas-event\",\"priority\":\"health\",\"mode\":\"deep\",\"sessionId\":\"profile-full\",\"producerId\":2,\"producerSeq\":7,\"monotonicMs\":123,\"scopeId\":42,\"payload\":{\"kind\":\"none\"},\"incidentId\":55,\"nativeFrameId\":66,\"siteId\":9,\"action\":\"drop\",\"subject\":\"profiler\",\"reason\":\"sink-degraded\",\"causeRef\":{\"producerId\":1,\"producerSeq\":11},\"causeRefs\":[{\"producerId\":1,\"producerSeq\":11},{\"producerId\":2,\"producerSeq\":12}],\"sceneRevision\":21,\"viewportRevision\":22,\"inputSeq\":23,\"gestureSeq\":24,\"scenarioStepSeq\":25,\"durationUs\":26,\"count\":27,\"byteDelta\":-28,\"samples\":[{\"subjectId\":29,\"score\":-30},{\"subjectId\":31,\"score\":32}],\"sampleTotal\":33,\"sampleDigest\":\"9007199254740991\"}\n",
    );
}

#[test]
fn generated_discriminants_and_multi_batch_order_are_preserved_without_renumbering() {
    let appender = Arc::new(FakeAppender::active("profile-mappings"));
    let adapter = NativeProfileTraceAdapter::new(appender.clone()).unwrap();
    adapter.start("profile-mappings", context()).unwrap();
    let kinds = [
        TRACE_RECORD_KIND_TRACE_CAPABILITIES,
        TRACE_RECORD_KIND_TRACE_CONTEXT,
        TRACE_RECORD_KIND_SCENARIO_MARKER,
        TRACE_RECORD_KIND_GESTURE_MARKER,
        TRACE_RECORD_KIND_FRAME_SUMMARY,
        TRACE_RECORD_KIND_CANVAS_EVENT,
        TRACE_RECORD_KIND_INCIDENT_START,
        TRACE_RECORD_KIND_INCIDENT_STOP,
        TRACE_RECORD_KIND_PROFILER_HEALTH,
        TRACE_RECORD_KIND_RECORDS_DROPPED,
        TRACE_RECORD_KIND_SESSION_STOP,
    ];
    let mut records = Vec::new();
    for (index, kind) in kinds.into_iter().enumerate() {
        let mut record = TraceRecord::new(kind, (index % 3 + 1) as u16, index as u16);
        record.producer_seq = 101 + index as u64;
        record.monotonic_ms = 201 + index as u64;
        record.action_id = (index % 11 + 1) as u16;
        record.subject_id = (index % 19 + 1) as u16;
        record.reason_id = (index % 8 + 1) as u16;
        records.push(record);
    }
    assert_eq!(
        adapter
            .sink()
            .try_emit(TraceBatch::encode(&records[..6]).unwrap()),
        TraceSinkStatus::Accepted,
    );
    assert_eq!(
        adapter
            .sink()
            .try_emit(TraceBatch::encode(&records[6..]).unwrap()),
        TraceSinkStatus::Accepted,
    );
    adapter.stop("profile-mappings").unwrap();

    let lines: Vec<Value> = appender
        .persisted()
        .iter()
        .flat_map(|(_, bytes)| {
            String::from_utf8(bytes.clone())
                .unwrap()
                .lines()
                .map(|line| serde_json::from_str(line).unwrap())
                .collect::<Vec<Value>>()
        })
        .collect();
    assert_eq!(
        lines
            .iter()
            .map(|line| line["kind"].as_str().unwrap())
            .collect::<Vec<_>>(),
        [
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
        ],
    );
    assert_eq!(
        lines
            .iter()
            .map(|line| line["producerSeq"].as_u64().unwrap())
            .collect::<Vec<_>>(),
        (101_u64..=111).collect::<Vec<_>>(),
    );
    assert_eq!(
        lines
            .iter()
            .map(|line| line["priority"].as_str().unwrap())
            .collect::<Vec<_>>(),
        [
            "performance",
            "correctness",
            "health",
            "performance",
            "correctness",
            "health",
            "performance",
            "correctness",
            "health",
            "performance",
            "correctness",
        ],
    );
    assert_eq!(
        lines
            .iter()
            .map(|line| line["action"].as_str().unwrap())
            .collect::<Vec<_>>(),
        [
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
        ],
    );
    assert_eq!(lines[0]["subject"], "session");
    assert_eq!(lines[10]["subject"], "text");
    assert_eq!(lines[0]["reason"], "manual");
    assert_eq!(lines[7]["reason"], "unsupported-capability");
}

#[test]
fn every_generated_subject_and_reason_has_its_exact_string_mapping() {
    let appender = Arc::new(FakeAppender::active("profile-enums"));
    let adapter = NativeProfileTraceAdapter::new(appender.clone()).unwrap();
    adapter.start("profile-enums", context()).unwrap();
    let mut records = Vec::new();
    for index in 0..19 {
        let mut record = TraceRecord::new(
            TRACE_RECORD_KIND_CANVAS_EVENT,
            TRACE_PRIORITY_PERFORMANCE,
            1,
        );
        record.producer_seq = index as u64 + 1;
        record.subject_id = index as u16 + 1;
        record.reason_id = (index % 8) as u16 + 1;
        records.push(record);
    }
    assert_eq!(
        adapter
            .sink()
            .try_emit(TraceBatch::encode(&records).unwrap()),
        TraceSinkStatus::Accepted,
    );
    adapter.stop("profile-enums").unwrap();
    let lines: Vec<Value> = String::from_utf8(appender.persisted()[0].1.clone())
        .unwrap()
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    assert_eq!(
        lines
            .iter()
            .map(|line| line["subject"].as_str().unwrap())
            .collect::<Vec<_>>(),
        [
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
        ],
    );
    assert_eq!(
        lines[..8]
            .iter()
            .map(|line| line["reason"].as_str().unwrap())
            .collect::<Vec<_>>(),
        [
            "manual",
            "deadline-miss",
            "queue-coalesced",
            "heartbeat-missing",
            "broken-causal-lineage",
            "records-dropped",
            "sink-degraded",
            "unsupported-capability",
        ],
    );
}

#[test]
fn worker_chunks_only_at_newlines_and_rejects_one_line_over_the_bound() {
    let first_line = "{\"v\":2,\"kind\":\"frame-summary\",\"priority\":\"performance\",\"mode\":\"light\",\"sessionId\":\"profile-chunk\",\"producerId\":2,\"producerSeq\":1,\"monotonicMs\":11,\"scopeId\":7,\"payload\":{\"kind\":\"none\"}}\n";
    let appender = Arc::new(FakeAppender::active("profile-chunk"));
    let adapter = NativeProfileTraceAdapter::with_limits(
        appender.clone(),
        4,
        NATIVE_TRACE_QUEUE_MAX_BYTES,
        first_line.len(),
    )
    .unwrap();
    adapter.start("profile-chunk", context()).unwrap();
    let records = frame_batch(1).decode().unwrap();
    let mut second = records[0];
    second.producer_seq = 2;
    assert_eq!(
        adapter
            .sink()
            .try_emit(TraceBatch::encode(&[records[0], second]).unwrap()),
        TraceSinkStatus::Accepted,
    );
    adapter.stop("profile-chunk").unwrap();
    let persisted = appender.persisted();
    assert_eq!(persisted.len(), 2);
    assert!(persisted.iter().all(|(_, chunk)| {
        !chunk.is_empty() && chunk.len() <= first_line.len() && chunk.ends_with(b"\n")
    }));
    assert_eq!(persisted[0].1, first_line.as_bytes());

    let oversized_appender = Arc::new(FakeAppender::active("profile-line-limit"));
    let oversized = NativeProfileTraceAdapter::with_limits(
        oversized_appender,
        1,
        NATIVE_TRACE_QUEUE_MAX_BYTES,
        first_line.len() - 1,
    )
    .unwrap();
    oversized.start("profile-line-limit", context()).unwrap();
    assert_eq!(
        oversized.sink().try_emit(frame_batch(1)),
        TraceSinkStatus::Accepted,
    );
    let error = oversized.stop("profile-line-limit").unwrap_err();
    assert_eq!(error.code, "native-trace-line-too-large");
    assert!(!error.retryable);
    assert_eq!(
        oversized.stop("profile-line-limit").unwrap_err().code,
        "native-trace-line-too-large",
    );
}

#[test]
fn completed_session_cannot_leak_an_old_batch_into_a_later_session() {
    let appender = Arc::new(FakeAppender::active("profile-old"));
    let adapter = NativeProfileTraceAdapter::new(appender.clone()).unwrap();
    adapter.start("profile-old", context()).unwrap();
    assert_eq!(
        adapter.sink().try_emit(frame_batch(41)),
        TraceSinkStatus::Accepted,
    );
    adapter.stop("profile-old").unwrap();

    appender.set_active_session("profile-new");
    adapter.start("profile-new", context()).unwrap();
    assert_eq!(
        adapter.sink().try_emit(frame_batch(42)),
        TraceSinkStatus::Accepted,
    );
    adapter.stop("profile-new").unwrap();

    let persisted = appender.persisted();
    assert_eq!(persisted.len(), 2);
    assert_eq!(persisted[0].0, "profile-old");
    assert_eq!(persisted[1].0, "profile-new");
    assert!(String::from_utf8(persisted[0].1.clone())
        .unwrap()
        .contains("\"producerSeq\":41"));
    assert!(String::from_utf8(persisted[1].1.clone())
        .unwrap()
        .contains("\"producerSeq\":42"));
}

#[test]
fn persistence_failure_retries_exact_bytes_without_duplication_or_overtaking() {
    let appender = Arc::new(FakeAppender::active("profile-retry"));
    appender.block_next_append();
    appender.fail_next(retryable_failure());
    let adapter = NativeProfileTraceAdapter::new(appender.clone()).unwrap();
    adapter.start("profile-retry", context()).unwrap();
    assert_eq!(
        adapter.sink().try_emit(frame_batch(1)),
        TraceSinkStatus::Accepted,
    );
    appender.wait_until_append_enters();
    assert_eq!(
        adapter.sink().try_emit(frame_batch(2)),
        TraceSinkStatus::Accepted,
    );
    appender.release_append();

    let first_stop = adapter.stop("profile-retry").unwrap_err();
    assert_eq!(first_stop.code, "profile-io");
    assert!(first_stop.retryable);
    appender.set_active_session("profile-later");
    let blocked_start = adapter.start("profile-later", context()).unwrap_err();
    assert_eq!(blocked_start.code, "trace-session-active");

    adapter.stop("profile-retry").unwrap();
    let attempts = appender.attempts();
    assert_eq!(attempts.len(), 3);
    assert_eq!(attempts[0], attempts[1]);
    assert_ne!(attempts[1].1, attempts[2].1);
    let persisted = appender.persisted();
    assert_eq!(persisted.len(), 2);
    assert_eq!(persisted[0].1, attempts[0].1);
    assert_eq!(persisted[1].1, attempts[2].1);
}

#[test]
fn stale_session_commands_do_not_mutate_latest_bounded_state() {
    let appender = Arc::new(FakeAppender::active("profile-active"));
    let adapter = NativeProfileTraceAdapter::new(appender).unwrap();
    adapter.start("profile-active", context()).unwrap();
    let heartbeat = TraceHeartbeatV2 {
        heartbeat_seq: 1,
        monotonic_ms: 500,
        last_ts_ref: Some(TraceRefV2 {
            producer_id: TRACE_PRODUCER_TS,
            producer_seq: 8,
        }),
        scene_revision: Some(9),
        viewport_revision: Some(10),
        input_seq: Some(11),
        gesture_seq: Some(12),
        scenario_step_seq: Some(13),
    };
    adapter.heartbeat("profile-active", heartbeat).unwrap();
    assert_eq!(adapter.latest_heartbeat("profile-active"), Some(heartbeat));

    let mut stale = heartbeat;
    stale.heartbeat_seq = 2;
    assert_eq!(
        adapter.heartbeat("profile-stale", stale).unwrap_err().code,
        "stale-trace-session",
    );
    assert_eq!(
        adapter.stop("profile-stale").unwrap_err().code,
        "stale-trace-session"
    );
    assert_eq!(adapter.latest_heartbeat("profile-active"), Some(heartbeat));
    adapter.stop("profile-active").unwrap();
}

#[test]
fn command_dtos_reject_unknown_unsafe_zero_and_wrong_producer_values() {
    assert!(serde_json::from_str::<TraceSessionContextV2>(
        r#"{"advertisedHeartbeatIntervalMs":250,"path":"/tmp/profile"}"#,
    )
    .is_err());
    for interval in [0, 60_001, TRACE_V2_MAX_JSON_SAFE_INTEGER + 1] {
        let context = TraceSessionContextV2 {
            advertised_heartbeat_interval_ms: interval,
        };
        assert!(context.validate().is_err());
    }
    assert!(TraceSessionContextV2 {
        advertised_heartbeat_interval_ms: 60_000,
    }
    .validate()
    .is_ok());

    let valid_max = TraceHeartbeatV2 {
        heartbeat_seq: TRACE_V2_MAX_JSON_SAFE_INTEGER,
        monotonic_ms: TRACE_V2_MAX_JSON_SAFE_INTEGER,
        last_ts_ref: Some(TraceRefV2 {
            producer_id: TRACE_PRODUCER_TS,
            producer_seq: TRACE_V2_MAX_JSON_SAFE_INTEGER,
        }),
        scene_revision: Some(TRACE_V2_MAX_JSON_SAFE_INTEGER),
        viewport_revision: Some(TRACE_V2_MAX_JSON_SAFE_INTEGER),
        input_seq: Some(TRACE_V2_MAX_JSON_SAFE_INTEGER),
        gesture_seq: Some(TRACE_V2_MAX_JSON_SAFE_INTEGER),
        scenario_step_seq: Some(TRACE_V2_MAX_JSON_SAFE_INTEGER),
    };
    assert!(valid_max.validate().is_ok());
    let mut invalid = valid_max;
    invalid.heartbeat_seq = 0;
    assert!(invalid.validate().is_err());
    invalid = valid_max;
    invalid.monotonic_ms = TRACE_V2_MAX_JSON_SAFE_INTEGER + 1;
    assert!(invalid.validate().is_err());
    invalid = valid_max;
    invalid.last_ts_ref.as_mut().unwrap().producer_id = TRACE_PRODUCER_NATIVE_RENDER;
    assert!(invalid.validate().is_err());
    invalid = valid_max;
    invalid.last_ts_ref.as_mut().unwrap().producer_seq = 0;
    assert!(invalid.validate().is_err());
    assert!(serde_json::from_str::<TraceHeartbeatV2>(
        r#"{"heartbeatSeq":1,"monotonicMs":1,"unknown":2}"#,
    )
    .is_err());
}

#[test]
fn production_bounds_are_fixed() {
    assert_eq!(NATIVE_TRACE_QUEUE_CAPACITY, 64);
    assert_eq!(NATIVE_TRACE_QUEUE_MAX_BYTES, 16 * 1024 * 1024);
}
