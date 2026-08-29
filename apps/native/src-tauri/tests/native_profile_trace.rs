use std::collections::VecDeque;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex};

use crystal_native_lib::native_profile_trace::{
    NativeBatchAppender, NativeProfileTraceAdapter, NativeProfileTraceError, TraceHeartbeatV2,
    TraceRefV2, TraceSessionContextV2, NATIVE_TRACE_QUEUE_CAPACITY, NATIVE_TRACE_QUEUE_MAX_BYTES,
};
use render_core::trace::generated_schema_v2::*;
use render_core::trace::{
    NativeTraceRuntime, NumericSample, TraceBatch, TraceClock, TraceRecord, TraceRecorderConfig,
    TraceRef, TraceSink, TraceSinkStatus, WatchdogHeartbeat,
};
use serde_json::Value;

#[derive(Default)]
struct FakeAppenderState {
    active_session: Option<String>,
    attempts: Vec<(String, Vec<u8>)>,
    persisted: Vec<(String, Vec<u8>)>,
    failures: VecDeque<NativeProfileTraceError>,
    panic_next: bool,
    blocked: bool,
    entered: bool,
    released: bool,
    blocked_active_lookups: usize,
    active_lookups_entered: usize,
    active_lookup_released: bool,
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

    fn block_next_active_lookup(&self) {
        self.block_active_lookups(1);
    }

    fn block_active_lookups(&self, count: usize) {
        let mut state = self.state.lock().unwrap();
        state.blocked_active_lookups = count;
        state.active_lookups_entered = 0;
        state.active_lookup_released = false;
    }

    fn wait_until_active_lookup_enters(&self) {
        self.wait_until_active_lookups_enter(1);
    }

    fn wait_until_active_lookups_enter(&self, count: usize) {
        let mut state = self.state.lock().unwrap();
        while state.active_lookups_entered < count {
            state = self.changed.wait(state).unwrap();
        }
    }

    fn release_active_lookup(&self) {
        let mut state = self.state.lock().unwrap();
        state.active_lookup_released = true;
        self.changed.notify_all();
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

    fn panic_next_append(&self) {
        let mut state = self.state.lock().unwrap();
        state.panic_next = true;
        state.entered = false;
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
        let mut state = self.state.lock().unwrap();
        let active_session = state.active_session.clone();
        if state.blocked_active_lookups > 0 {
            state.blocked_active_lookups -= 1;
            state.active_lookups_entered += 1;
            self.changed.notify_all();
            while !state.active_lookup_released {
                state = self.changed.wait(state).unwrap();
            }
        }
        active_session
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
        if state.panic_next {
            state.panic_next = false;
            state.entered = true;
            self.changed.notify_all();
            drop(state);
            panic!("injected native trace worker panic");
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

fn heartbeat(heartbeat_seq: u64, monotonic_ms: u64) -> TraceHeartbeatV2 {
    TraceHeartbeatV2 {
        heartbeat_seq,
        monotonic_ms,
        last_ts_ref: None,
        scene_revision: None,
        viewport_revision: None,
        input_seq: None,
        gesture_seq: None,
        scenario_step_seq: None,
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

#[derive(Default)]
struct ManualClock(AtomicU64);

impl TraceClock for ManualClock {
    fn now_ms(&self) -> u64 {
        self.0.load(Ordering::Relaxed)
    }
}

#[test]
fn native_watchdog_persists_after_webcontent_stops_calling_or_appending() {
    // This catches routing a missing-heartbeat incident back through JS or
    // losing the rolling native frame accepted before the WebContent stall.
    let appender = Arc::new(FakeAppender::active("profile-watchdog"));
    let adapter = NativeProfileTraceAdapter::new(appender.clone()).unwrap();
    adapter.start("profile-watchdog", context()).unwrap();
    let clock = Arc::new(ManualClock::default());
    let mut runtime = NativeTraceRuntime::with_clock(
        TraceRecorderConfig::default(),
        Arc::new(adapter.sink()),
        clock.clone(),
    );
    let control = runtime.control();
    control.start_watchdog(1, 250).unwrap();

    let mut frame = TraceRecord::new(
        TRACE_RECORD_KIND_FRAME_SUMMARY,
        TRACE_PRIORITY_PERFORMANCE,
        7,
    );
    frame.native_frame_id = 17;
    assert!(runtime.record(frame).is_some());
    assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Accepted);

    let heartbeat = heartbeat(1, 10);
    adapter.heartbeat("profile-watchdog", heartbeat).unwrap();
    control
        .watchdog_heartbeat(
            1,
            WatchdogHeartbeat {
                heartbeat_seq: 1,
                monotonic_ms: 10,
                last_ts_ref: Some(TraceRef {
                    producer_id: TRACE_PRODUCER_TS,
                    producer_seq: 3,
                }),
                ..WatchdogHeartbeat::default()
            },
        )
        .unwrap();

    // No WebContent append or command occurs after this point. Native time and
    // the manual watchdog tick alone create the incident.
    clock.0.store(1_000, Ordering::Relaxed);
    assert!(matches!(
        control.watchdog_tick(),
        render_core::trace::WatchdogTickOutcome::IncidentStarted(TraceSinkStatus::Accepted)
    ));
    control.stop_watchdog(1).unwrap();
    adapter.stop("profile-watchdog").unwrap();

    let records = appender
        .persisted()
        .into_iter()
        .flat_map(|(_, bytes)| {
            String::from_utf8(bytes)
                .unwrap()
                .lines()
                .map(|line| serde_json::from_str::<Value>(line).unwrap())
                .collect::<Vec<_>>()
        })
        .collect::<Vec<_>>();
    assert_eq!(records[0]["kind"], "trace-capabilities");
    assert_eq!(records[0]["producerId"], TRACE_PRODUCER_NATIVE_RENDER);
    assert_eq!(records[1]["kind"], "frame-summary");
    assert_eq!(records[2]["kind"], "trace-capabilities");
    assert_eq!(records[2]["producerId"], TRACE_PRODUCER_NATIVE_WATCHDOG);
    assert_eq!(records[3]["kind"], "incident-start");
    assert_eq!(records[3]["producerId"], TRACE_PRODUCER_NATIVE_WATCHDOG);
    assert_eq!(records[3]["causeRefs"][0]["producerSeq"], 3);
    assert_eq!(records[4]["kind"], "profiler-health");
    assert_eq!(records[5]["kind"], "profiler-health");
    assert_eq!(records[6]["kind"], "incident-stop");
    assert_eq!(appender.worker_names(), vec!["crystal-profile-writer"; 3]);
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
fn capability_serialization_advertises_the_actual_native_sequence_base() {
    // This catches serializing a capability kind without the session-local
    // sequenceBase required to prove producer prefixes.
    let appender = Arc::new(FakeAppender::active("profile-capability-base"));
    let adapter = NativeProfileTraceAdapter::new(appender.clone()).unwrap();
    adapter.start("profile-capability-base", context()).unwrap();
    let mut capability = TraceRecord::new(
        TRACE_RECORD_KIND_TRACE_CAPABILITIES,
        TRACE_PRIORITY_HEALTH,
        1,
    );
    capability.producer_seq = 41;

    assert_eq!(
        adapter
            .sink()
            .try_emit(TraceBatch::encode(&[capability]).unwrap()),
        TraceSinkStatus::Accepted,
    );
    adapter.stop("profile-capability-base").unwrap();

    let record: Value =
        serde_json::from_slice(&appender.persisted()[0].1).expect("serialized native capability");
    assert_eq!(record["kind"], "trace-capabilities");
    assert_eq!(record["producerSeq"], 41);
    assert_eq!(record["sequenceBase"], 41);
}

#[test]
fn native_recorder_loss_persists_canonical_private_ndjson_without_webcontent() {
    let appender = Arc::new(FakeAppender::active("profile-native-loss"));
    let adapter = NativeProfileTraceAdapter::new(appender.clone()).unwrap();
    adapter.start("profile-native-loss", context()).unwrap();
    let record_bytes = TraceRecord::native_bytes();
    let mut runtime = NativeTraceRuntime::new(
        TraceRecorderConfig {
            light_max_bytes: record_bytes,
            incident_max_bytes: record_bytes,
            ..TraceRecorderConfig::default()
        },
        Arc::new(adapter.sink()),
    );
    assert!(runtime
        .record(TraceRecord::new(
            TRACE_RECORD_KIND_PROFILER_HEALTH,
            TRACE_PRIORITY_HEALTH,
            70,
        ))
        .is_some());
    assert!(runtime
        .record(TraceRecord::new(
            TRACE_RECORD_KIND_FRAME_SUMMARY,
            TRACE_PRIORITY_PERFORMANCE,
            71,
        ))
        .is_none());

    assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Accepted);
    assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Accepted);
    adapter.stop("profile-native-loss").unwrap();

    let lines = appender
        .persisted()
        .into_iter()
        .flat_map(|(_, bytes)| {
            String::from_utf8(bytes)
                .unwrap()
                .lines()
                .map(str::to_owned)
                .collect::<Vec<_>>()
        })
        .collect::<Vec<_>>();
    let records = lines
        .iter()
        .map(|line| serde_json::from_str::<Value>(line).unwrap())
        .collect::<Vec<_>>();
    let loss = records
        .iter()
        .find(|record| record["kind"] == "records-dropped")
        .expect("persisted producer-2 recorder loss");
    assert_eq!(loss["producerId"], TRACE_PRODUCER_NATIVE_RENDER);
    assert_eq!(loss["producerSeq"], 3);
    assert_eq!(loss["priority"], "health");
    assert_eq!(loss["scopeId"], 71);
    assert_eq!(loss["siteId"], 14);
    assert_eq!(loss["reason"], "records-dropped");
    assert_eq!(
        loss["payload"],
        serde_json::json!({
            "kind": "records-dropped",
            "drops": [{
                "scopeId": 71,
                "priority": "performance",
                "count": 1,
            }],
        }),
    );
    assert!(lines.iter().all(|line| {
        !line.contains("/Users/")
            && !line.contains("profile-native-loss/")
            && !line.contains("packages/render-core/src")
    }));
}

#[test]
fn existing_render_loss_sites_keep_their_distinct_non_journal_payload_semantics() {
    let appender = Arc::new(FakeAppender::active("profile-render-loss"));
    let adapter = NativeProfileTraceAdapter::new(appender.clone()).unwrap();
    adapter.start("profile-render-loss", context()).unwrap();

    let mut causal_overflow =
        TraceRecord::new(TRACE_RECORD_KIND_RECORDS_DROPPED, TRACE_PRIORITY_HEALTH, 3);
    causal_overflow.producer_seq = 1;
    causal_overflow.monotonic_ms = 1;
    causal_overflow.site_id = 12;
    causal_overflow.action_id = TRACE_ACTION_DROP;
    causal_overflow.subject_id = TRACE_SUBJECT_COMMIT;
    causal_overflow.reason_id = TRACE_REASON_RECORDS_DROPPED;
    causal_overflow.count = 99;
    causal_overflow.sample_count = 1;
    causal_overflow.samples[0] = NumericSample {
        subject_id: u64::from(TRACE_SUBJECT_COMMIT),
        score: 99,
    };
    let mut frame_id_exhausted =
        TraceRecord::new(TRACE_RECORD_KIND_RECORDS_DROPPED, TRACE_PRIORITY_HEALTH, 6);
    frame_id_exhausted.producer_seq = 2;
    frame_id_exhausted.monotonic_ms = 2;
    frame_id_exhausted.site_id = 13;
    frame_id_exhausted.action_id = TRACE_ACTION_DROP;
    frame_id_exhausted.subject_id = TRACE_SUBJECT_FRAME;
    frame_id_exhausted.reason_id = TRACE_REASON_RECORDS_DROPPED;
    frame_id_exhausted.count = 2;

    assert_eq!(
        adapter
            .sink()
            .try_emit(TraceBatch::encode(&[causal_overflow, frame_id_exhausted]).unwrap()),
        TraceSinkStatus::Accepted,
    );
    adapter.stop("profile-render-loss").unwrap();

    let records = appender
        .persisted()
        .into_iter()
        .flat_map(|(_, bytes)| {
            String::from_utf8(bytes)
                .unwrap()
                .lines()
                .map(|line| serde_json::from_str::<Value>(line).unwrap())
                .collect::<Vec<_>>()
        })
        .collect::<Vec<_>>();
    assert_eq!(records.len(), 2);
    assert_eq!(records[0]["siteId"], 12);
    assert_eq!(records[0]["payload"], serde_json::json!({ "kind": "none" }));
    assert_eq!(records[0]["samples"][0]["score"], 99);
    assert_eq!(records[1]["siteId"], 13);
    assert_eq!(records[1]["payload"], serde_json::json!({ "kind": "none" }));
    assert!(records[1].get("samples").is_none());
}

#[test]
fn blocked_worker_bounds_items_and_bytes_and_full_send_releases_reservation() {
    let appender = Arc::new(FakeAppender::active("profile-bounded"));
    appender.block_next_append();
    let batch_bytes = frame_batch(1).byte_len();
    let adapter = NativeProfileTraceAdapter::with_limits(
        appender.clone(),
        2,
        batch_bytes * 4,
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
fn unexpected_worker_panic_terminalizes_state_and_releases_every_reservation() {
    let appender = Arc::new(FakeAppender::active("profile-worker-panic"));
    appender.block_next_append();
    appender.panic_next_append();
    let batch_bytes = frame_batch(1).byte_len();
    let adapter = NativeProfileTraceAdapter::with_limits(
        appender.clone(),
        2,
        batch_bytes * 4,
        32 * 1024 * 1024,
    )
    .unwrap();
    adapter.start("profile-worker-panic", context()).unwrap();
    let sink = adapter.sink();
    assert_eq!(sink.try_emit(frame_batch(1)), TraceSinkStatus::Accepted);
    appender.wait_until_append_enters();
    assert_eq!(sink.try_emit(frame_batch(2)), TraceSinkStatus::Accepted);
    assert_eq!(sink.try_emit(frame_batch(3)), TraceSinkStatus::Accepted);
    assert_eq!(sink.reserved_bytes(), batch_bytes * 3);
    appender.release_append();

    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(2);
    loop {
        match sink.try_emit(frame_batch(4)) {
            TraceSinkStatus::Closed => break,
            TraceSinkStatus::Accepted | TraceSinkStatus::Full => {
                assert!(
                    std::time::Instant::now() < deadline,
                    "panicked worker did not disconnect its bounded receiver",
                );
                std::thread::yield_now();
            }
        }
    }
    assert_eq!(sink.reserved_bytes(), 0);
    let health = adapter.health();
    assert!(health.degraded);
    assert_eq!(health.persistence_failures, 1);
    let stop_error = adapter.stop("profile-worker-panic").unwrap_err();
    assert_eq!(stop_error.code, "native-trace-worker-panic");
    assert!(!stop_error.retryable);

    let (drop_done_tx, drop_done_rx) = std::sync::mpsc::sync_channel(0);
    let dropping = std::thread::spawn(move || {
        drop(adapter);
        drop_done_tx.send(()).unwrap();
    });
    drop_done_rx
        .recv_timeout(std::time::Duration::from_secs(2))
        .unwrap();
    dropping.join().unwrap();
    assert_eq!(sink.try_emit(frame_batch(5)), TraceSinkStatus::Closed);
}

#[test]
fn final_drop_waits_for_the_blocked_worker_to_join() {
    let appender = Arc::new(FakeAppender::active("profile-drop-join"));
    appender.block_next_append();
    let adapter = NativeProfileTraceAdapter::new(appender.clone()).unwrap();
    adapter.start("profile-drop-join", context()).unwrap();
    let sink = adapter.sink();
    assert_eq!(sink.try_emit(frame_batch(1)), TraceSinkStatus::Accepted);
    appender.wait_until_append_enters();

    let (drop_started_tx, drop_started_rx) = std::sync::mpsc::sync_channel(0);
    let (drop_done_tx, drop_done_rx) = std::sync::mpsc::sync_channel(0);
    let dropping = std::thread::spawn(move || {
        drop_started_tx.send(()).unwrap();
        drop(adapter);
        drop_done_tx.send(()).unwrap();
    });
    drop_started_rx.recv().unwrap();
    assert_eq!(
        drop_done_rx.recv_timeout(std::time::Duration::from_millis(100)),
        Err(std::sync::mpsc::RecvTimeoutError::Timeout),
    );

    appender.release_append();
    drop_done_rx
        .recv_timeout(std::time::Duration::from_secs(5))
        .unwrap();
    dropping.join().unwrap();
    assert_eq!(sink.try_emit(frame_batch(2)), TraceSinkStatus::Closed);
}

#[test]
fn stop_stays_blocked_until_every_preclosure_accepted_batch_is_persisted() {
    let appender = Arc::new(FakeAppender::active("profile-stop-drain"));
    appender.block_next_append();
    let adapter = NativeProfileTraceAdapter::new(appender.clone()).unwrap();
    adapter.start("profile-stop-drain", context()).unwrap();
    let sink = adapter.sink();
    assert_eq!(sink.try_emit(frame_batch(1)), TraceSinkStatus::Accepted);
    appender.wait_until_append_enters();

    let (stop_started_tx, stop_started_rx) = std::sync::mpsc::sync_channel(0);
    let (stop_done_tx, stop_done_rx) = std::sync::mpsc::sync_channel(0);
    let stopping_adapter = adapter.clone();
    let stopping = std::thread::spawn(move || {
        stop_started_tx.send(()).unwrap();
        let result = stopping_adapter.stop("profile-stop-drain");
        stop_done_tx.send(result).unwrap();
    });
    stop_started_rx.recv().unwrap();

    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(2);
    let mut accepted_sequences = vec![1];
    let mut producer_seq = 2;
    loop {
        match sink.try_emit(frame_batch(producer_seq)) {
            TraceSinkStatus::Closed => break,
            TraceSinkStatus::Accepted => {
                accepted_sequences.push(producer_seq);
                producer_seq += 1;
            }
            TraceSinkStatus::Full => {
                assert!(
                    std::time::Instant::now() < deadline,
                    "stop did not close admission while the worker was blocked",
                );
                std::thread::yield_now();
            }
        }
    }
    assert_eq!(
        stop_done_rx.try_recv(),
        Err(std::sync::mpsc::TryRecvError::Empty),
    );

    appender.release_append();
    stop_done_rx
        .recv_timeout(std::time::Duration::from_secs(5))
        .unwrap()
        .unwrap();
    stopping.join().unwrap();
    let persisted_sequences = appender
        .persisted()
        .iter()
        .flat_map(|(_, bytes)| {
            String::from_utf8(bytes.clone())
                .unwrap()
                .lines()
                .map(|line| {
                    serde_json::from_str::<Value>(line).unwrap()["producerSeq"]
                        .as_u64()
                        .unwrap()
                })
                .collect::<Vec<_>>()
        })
        .collect::<Vec<_>>();
    assert_eq!(persisted_sequences, accepted_sequences);
}

#[test]
fn overlapping_stops_share_one_successful_drain_result() {
    let appender = Arc::new(FakeAppender::active("profile-stop-flight"));
    appender.block_next_append();
    let adapter = NativeProfileTraceAdapter::new(appender.clone()).unwrap();
    adapter.start("profile-stop-flight", context()).unwrap();
    let sink = adapter.sink();
    assert_eq!(sink.try_emit(frame_batch(1)), TraceSinkStatus::Accepted);
    appender.wait_until_append_enters();

    let (leader_done_tx, leader_done_rx) = std::sync::mpsc::sync_channel(0);
    let leader_adapter = adapter.clone();
    let leader = std::thread::spawn(move || {
        leader_done_tx
            .send(leader_adapter.stop("profile-stop-flight"))
            .unwrap();
    });
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(2);
    loop {
        match adapter.heartbeat("profile-stop-flight", heartbeat(1, 11)) {
            Ok(()) => {
                assert!(
                    std::time::Instant::now() < deadline,
                    "leading stop did not close admission",
                );
                std::thread::yield_now();
            }
            Err(error) => {
                assert_eq!(error.code, "trace-session-stopping");
                break;
            }
        }
    }

    let (follower_started_tx, follower_started_rx) = std::sync::mpsc::sync_channel(0);
    let (follower_done_tx, follower_done_rx) = std::sync::mpsc::sync_channel(0);
    let follower_adapter = adapter.clone();
    let follower = std::thread::spawn(move || {
        follower_started_tx.send(()).unwrap();
        follower_done_tx
            .send(follower_adapter.stop("profile-stop-flight"))
            .unwrap();
    });
    follower_started_rx.recv().unwrap();
    assert_eq!(
        follower_done_rx.recv_timeout(std::time::Duration::from_millis(100)),
        Err(std::sync::mpsc::RecvTimeoutError::Timeout),
    );
    assert_eq!(
        leader_done_rx.try_recv(),
        Err(std::sync::mpsc::TryRecvError::Empty),
    );

    appender.release_append();
    leader_done_rx
        .recv_timeout(std::time::Duration::from_secs(5))
        .unwrap()
        .unwrap();
    follower_done_rx
        .recv_timeout(std::time::Duration::from_secs(5))
        .unwrap()
        .unwrap();
    leader.join().unwrap();
    follower.join().unwrap();
    assert_eq!(appender.persisted().len(), 1);
    assert_eq!(adapter.stop("profile-stop-flight"), Ok(()));
}

#[test]
fn overlapping_stops_share_failure_before_a_later_retry() {
    let appender = Arc::new(FakeAppender::active("profile-stop-flight-retry"));
    appender.block_next_append();
    appender.fail_next(retryable_failure());
    let adapter = NativeProfileTraceAdapter::new(appender.clone()).unwrap();
    adapter
        .start("profile-stop-flight-retry", context())
        .unwrap();
    let sink = adapter.sink();
    assert_eq!(sink.try_emit(frame_batch(1)), TraceSinkStatus::Accepted);
    appender.wait_until_append_enters();

    let (leader_done_tx, leader_done_rx) = std::sync::mpsc::sync_channel(0);
    let leader_adapter = adapter.clone();
    let leader = std::thread::spawn(move || {
        leader_done_tx
            .send(leader_adapter.stop("profile-stop-flight-retry"))
            .unwrap();
    });
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(2);
    loop {
        match adapter.heartbeat("profile-stop-flight-retry", heartbeat(1, 11)) {
            Ok(()) => {
                assert!(
                    std::time::Instant::now() < deadline,
                    "leading stop did not close admission",
                );
                std::thread::yield_now();
            }
            Err(error) => {
                assert_eq!(error.code, "trace-session-stopping");
                break;
            }
        }
    }

    let (follower_started_tx, follower_started_rx) = std::sync::mpsc::sync_channel(0);
    let (follower_done_tx, follower_done_rx) = std::sync::mpsc::sync_channel(0);
    let follower_adapter = adapter.clone();
    let follower = std::thread::spawn(move || {
        follower_started_tx.send(()).unwrap();
        follower_done_tx
            .send(follower_adapter.stop("profile-stop-flight-retry"))
            .unwrap();
    });
    follower_started_rx.recv().unwrap();
    assert_eq!(
        follower_done_rx.recv_timeout(std::time::Duration::from_millis(100)),
        Err(std::sync::mpsc::RecvTimeoutError::Timeout),
    );

    appender.release_append();
    let leader_error = leader_done_rx
        .recv_timeout(std::time::Duration::from_secs(5))
        .unwrap()
        .unwrap_err();
    let follower_error = follower_done_rx
        .recv_timeout(std::time::Duration::from_secs(5))
        .unwrap()
        .unwrap_err();
    leader.join().unwrap();
    follower.join().unwrap();
    assert_eq!(leader_error, retryable_failure());
    assert_eq!(follower_error, leader_error);

    adapter.stop("profile-stop-flight-retry").unwrap();
    let attempts = appender.attempts();
    assert_eq!(attempts.len(), 2);
    assert_eq!(attempts[0], attempts[1]);
    assert_eq!(appender.persisted().len(), 1);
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
fn lifecycle_active_start_retry_requires_identical_context_and_preserves_heartbeat() {
    let appender = Arc::new(FakeAppender::active("profile-lifecycle"));
    let adapter = NativeProfileTraceAdapter::new(appender).unwrap();
    let original_context = context();
    let original_heartbeat = heartbeat(1, 500);
    adapter
        .start("profile-lifecycle", original_context)
        .unwrap();
    adapter
        .heartbeat("profile-lifecycle", original_heartbeat)
        .unwrap();

    adapter
        .start("profile-lifecycle", original_context)
        .unwrap();
    assert_eq!(
        adapter.latest_heartbeat("profile-lifecycle"),
        Some(original_heartbeat),
    );

    let conflicting_context = TraceSessionContextV2 {
        advertised_heartbeat_interval_ms: 500,
    };
    let conflict = adapter
        .start("profile-lifecycle", conflicting_context)
        .unwrap_err();
    assert_eq!(conflict.code, "trace-context-conflict");
    assert!(!conflict.retryable);
    assert_eq!(
        adapter.latest_heartbeat("profile-lifecycle"),
        Some(original_heartbeat),
    );
    adapter.stop("profile-lifecycle").unwrap();
}

#[test]
fn concurrent_identical_starts_share_one_admission_without_invalidating_the_epoch() {
    let appender = Arc::new(FakeAppender::active("profile-concurrent-start"));
    appender.block_active_lookups(2);
    let adapter = NativeProfileTraceAdapter::new(appender.clone()).unwrap();

    let first_adapter = adapter.clone();
    let first =
        std::thread::spawn(move || first_adapter.start("profile-concurrent-start", context()));
    let second_adapter = adapter.clone();
    let second =
        std::thread::spawn(move || second_adapter.start("profile-concurrent-start", context()));
    appender.wait_until_active_lookups_enter(2);
    appender.release_active_lookup();

    assert_eq!(first.join().unwrap(), Ok(()));
    assert_eq!(second.join().unwrap(), Ok(()));
    let conflicting_context = TraceSessionContextV2 {
        advertised_heartbeat_interval_ms: 500,
    };
    let conflict = adapter
        .start("profile-concurrent-start", conflicting_context)
        .unwrap_err();
    assert_eq!(conflict.code, "trace-context-conflict");
    assert!(!conflict.retryable);
    adapter.stop("profile-concurrent-start").unwrap();
}

#[test]
fn lifecycle_successful_stop_tombstones_against_an_inflight_delayed_start() {
    let appender = Arc::new(FakeAppender::active("profile-tombstone"));
    let adapter = NativeProfileTraceAdapter::new(appender.clone()).unwrap();
    adapter.start("profile-tombstone", context()).unwrap();
    let sink = adapter.sink();

    appender.block_next_active_lookup();
    let delayed_adapter = adapter.clone();
    let delayed_start =
        std::thread::spawn(move || delayed_adapter.start("profile-tombstone", context()));
    appender.wait_until_active_lookup_enters();

    adapter.stop("profile-tombstone").unwrap();
    assert_eq!(sink.try_emit(frame_batch(91)), TraceSinkStatus::Closed);
    assert_eq!(adapter.stop("profile-tombstone"), Ok(()));

    appender.release_active_lookup();
    let replay = delayed_start.join().unwrap().unwrap_err();
    assert_eq!(replay.code, "trace-session-closed");
    assert!(!replay.retryable);
    assert_eq!(sink.try_emit(frame_batch(92)), TraceSinkStatus::Closed);

    appender.set_active_session("profile-after-tombstone");
    adapter.start("profile-after-tombstone", context()).unwrap();
    adapter.stop("profile-after-tombstone").unwrap();
}

#[test]
fn lifecycle_epoch_rejects_a_delayed_old_start_after_a_complete_new_session() {
    let appender = Arc::new(FakeAppender::active("profile-epoch-a"));
    let adapter = NativeProfileTraceAdapter::new(appender.clone()).unwrap();
    adapter.start("profile-epoch-a", context()).unwrap();
    let sink = adapter.sink();

    appender.block_next_active_lookup();
    let delayed_adapter = adapter.clone();
    let delayed_start =
        std::thread::spawn(move || delayed_adapter.start("profile-epoch-a", context()));
    appender.wait_until_active_lookup_enters();

    adapter.stop("profile-epoch-a").unwrap();
    appender.set_active_session("profile-epoch-b");
    adapter.start("profile-epoch-b", context()).unwrap();
    adapter.stop("profile-epoch-b").unwrap();

    appender.release_active_lookup();
    let stale = delayed_start.join().unwrap().unwrap_err();
    assert_eq!(stale.code, "stale-trace-lifecycle");
    assert!(!stale.retryable);
    assert_eq!(sink.try_emit(frame_batch(93)), TraceSinkStatus::Closed);
    assert_eq!(adapter.stop("profile-epoch-b"), Ok(()));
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
fn heartbeat_order_rejects_a_gated_late_sequence_and_conflicting_replays() {
    let appender = Arc::new(FakeAppender::active("profile-heartbeat-order"));
    let adapter = NativeProfileTraceAdapter::new(appender).unwrap();
    adapter.start("profile-heartbeat-order", context()).unwrap();

    let (late_ready_tx, late_ready_rx) = std::sync::mpsc::sync_channel(0);
    let (late_release_tx, late_release_rx) = std::sync::mpsc::sync_channel(0);
    let late_adapter = adapter.clone();
    let late = std::thread::spawn(move || {
        late_ready_tx.send(()).unwrap();
        late_release_rx.recv().unwrap();
        late_adapter.heartbeat("profile-heartbeat-order", heartbeat(1, 100))
    });
    late_ready_rx.recv().unwrap();

    let newest = heartbeat(2, 200);
    adapter
        .heartbeat("profile-heartbeat-order", newest)
        .unwrap();
    late_release_tx.send(()).unwrap();
    let stale = late.join().unwrap().unwrap_err();
    assert_eq!(stale.code, "stale-trace-heartbeat");
    assert!(!stale.retryable);
    assert_eq!(
        adapter.latest_heartbeat("profile-heartbeat-order"),
        Some(newest),
    );

    adapter
        .heartbeat("profile-heartbeat-order", newest)
        .unwrap();
    let mut conflicting_replay = newest;
    conflicting_replay.scene_revision = Some(9);
    let conflict = adapter
        .heartbeat("profile-heartbeat-order", conflicting_replay)
        .unwrap_err();
    assert_eq!(conflict.code, "trace-heartbeat-conflict");
    assert!(!conflict.retryable);
    assert_eq!(
        adapter.latest_heartbeat("profile-heartbeat-order"),
        Some(newest),
    );

    let monotonic_regression = adapter
        .heartbeat("profile-heartbeat-order", heartbeat(3, 199))
        .unwrap_err();
    assert_eq!(monotonic_regression.code, "stale-trace-heartbeat");
    assert!(!monotonic_regression.retryable);
    assert_eq!(
        adapter.latest_heartbeat("profile-heartbeat-order"),
        Some(newest),
    );

    let next = heartbeat(3, 200);
    adapter.heartbeat("profile-heartbeat-order", next).unwrap();
    assert_eq!(
        adapter.latest_heartbeat("profile-heartbeat-order"),
        Some(next),
    );
    adapter.stop("profile-heartbeat-order").unwrap();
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
    assert!(serde_json::from_str::<TraceHeartbeatV2>(
        r#"{"heartbeatSeq":1,"monotonicMs":250.375}"#,
    )
    .is_err());
    assert_eq!(
        serde_json::from_str::<TraceHeartbeatV2>(r#"{"heartbeatSeq":1,"monotonicMs":250}"#)
            .unwrap()
            .monotonic_ms,
        250,
    );
}

#[test]
fn production_bounds_are_fixed() {
    assert_eq!(NATIVE_TRACE_QUEUE_CAPACITY, 64);
    assert_eq!(NATIVE_TRACE_QUEUE_MAX_BYTES, 16 * 1024 * 1024);
}
