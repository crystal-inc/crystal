use std::collections::VecDeque;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;

use proptest::prelude::*;
use render_core::trace::generated_schema_v2::{
    TRACE_ACTION_DROP, TRACE_ACTION_VERIFY, TRACE_LOSS_SOURCE_NATIVE_RUNTIME,
    TRACE_PRIORITY_CORRECTNESS, TRACE_PRIORITY_HEALTH, TRACE_PRIORITY_PERFORMANCE,
    TRACE_PRODUCER_NATIVE_RENDER, TRACE_PRODUCER_NATIVE_WATCHDOG, TRACE_PRODUCER_TS,
    TRACE_REASON_HEARTBEAT_MISSING, TRACE_REASON_RECORDS_DROPPED, TRACE_REASON_SINK_DEGRADED,
    TRACE_REASON_UNSUPPORTED_CAPABILITY, TRACE_RECORD_KIND_FRAME_SUMMARY,
    TRACE_RECORD_KIND_INCIDENT_START, TRACE_RECORD_KIND_INCIDENT_STOP,
    TRACE_RECORD_KIND_PROFILER_HEALTH, TRACE_RECORD_KIND_RECORDS_DROPPED,
    TRACE_RECORD_KIND_TRACE_CAPABILITIES, TRACE_SITE_CATALOG, TRACE_SUBJECT_GPU,
    TRACE_SUBJECT_PRESENT, TRACE_SUBJECT_PROFILER, TRACE_SUBJECT_QUEUE, TRACE_SUBJECT_TRANSPORT,
    TRACE_V2_MAGIC, TRACE_V2_MAX_CAUSE_REFS, TRACE_V2_MAX_JSON_SAFE_INTEGER,
    TRACE_V2_MAX_SUBJECT_SAMPLES,
};

const TRACE_SITE_RECORDER_DROP: u16 = 14;
const TRACE_SITE_RUNTIME_FULL_DEGRADED: u16 = 16;
const TRACE_SITE_RUNTIME_CLOSED_DEGRADED: u16 = 17;
use render_core::trace::{
    DrainTraceSink, NativeTraceRuntime, NativeTraceWatchdog, NumericSample, TraceBatch,
    TraceBatchError, TraceClock, TraceRecord, TraceRecorderConfig, TraceRef, TraceSink,
    TraceSinkStatus, WatchdogError, WatchdogHeartbeat, WatchdogTickOutcome,
};

#[derive(Default)]
struct TestClock(AtomicU64);

impl TraceClock for TestClock {
    fn now_ms(&self) -> u64 {
        self.0.load(Ordering::Relaxed)
    }
}

#[test]
fn watchdog_uses_exact_deadlines_emits_one_incident_recovery_and_a_second_stall() {
    // This catches early/repeated incident starts, timestamp-only attribution,
    // and incident IDs or producer sequences reused after recovery.
    let clock = Arc::new(TestClock::default());
    let sink = Arc::new(DrainTraceSink::new(8, 64 * 1024));
    let runtime =
        NativeTraceRuntime::with_clock(TraceRecorderConfig::default(), sink.clone(), clock.clone());
    let control = runtime.control();
    control.start_watchdog(7, 250).unwrap();
    assert_eq!(control.watchdog_tick(), WatchdogTickOutcome::Idle);
    control
        .watchdog_heartbeat(
            7,
            WatchdogHeartbeat {
                heartbeat_seq: 1,
                monotonic_ms: 10,
                last_ts_ref: Some(TraceRef {
                    producer_id: TRACE_PRODUCER_TS,
                    producer_seq: 41,
                }),
                scene_revision: Some(42),
                viewport_revision: Some(43),
                input_seq: Some(44),
                gesture_seq: Some(45),
                scenario_step_seq: Some(46),
            },
        )
        .unwrap();

    clock.0.store(999, Ordering::Relaxed);
    assert_eq!(control.watchdog_tick(), WatchdogTickOutcome::Idle);
    clock.0.store(1_000, Ordering::Relaxed);
    assert_eq!(
        control.watchdog_tick(),
        WatchdogTickOutcome::IncidentStarted(TraceSinkStatus::Accepted)
    );
    assert_eq!(control.watchdog_tick(), WatchdogTickOutcome::Idle);

    let first = sink
        .drain(64 * 1024)
        .into_iter()
        .flat_map(|batch| batch.decode().unwrap())
        .collect::<Vec<_>>();
    assert_eq!(first.len(), 4);
    assert_eq!(
        first
            .iter()
            .map(|record| record.record_kind_id)
            .collect::<Vec<_>>(),
        vec![
            TRACE_RECORD_KIND_TRACE_CAPABILITIES,
            TRACE_RECORD_KIND_INCIDENT_START,
            TRACE_RECORD_KIND_PROFILER_HEALTH,
            TRACE_RECORD_KIND_PROFILER_HEALTH,
        ]
    );
    assert!(first
        .iter()
        .all(|record| record.producer_id == TRACE_PRODUCER_NATIVE_WATCHDOG));
    assert_eq!(
        first
            .iter()
            .map(|record| record.producer_seq)
            .collect::<Vec<_>>(),
        vec![1, 2, 3, 4]
    );
    assert_eq!(first[1].incident_id, 1);
    assert_eq!(first[1].reason_id, TRACE_REASON_HEARTBEAT_MISSING);
    assert_eq!(first[1].cause_refs[0].producer_seq, 41);
    assert_eq!(first[1].scene_revision, 42);
    assert_eq!(first[1].scenario_step_seq, 46);
    assert_eq!(first[2].reason_id, TRACE_REASON_UNSUPPORTED_CAPABILITY);
    assert_eq!(first[2].sample_count, 4);
    assert_eq!(
        first[2].samples[..4]
            .iter()
            .map(|sample| (sample.subject_id, sample.score))
            .collect::<Vec<_>>(),
        vec![
            (u64::from(TRACE_SUBJECT_QUEUE), -1),
            (u64::from(TRACE_SUBJECT_TRANSPORT), -1),
            (u64::from(TRACE_SUBJECT_GPU), -1),
            (u64::from(TRACE_SUBJECT_PRESENT), -1),
        ]
    );

    clock.0.store(1_001, Ordering::Relaxed);
    assert_eq!(
        control
            .watchdog_heartbeat(
                7,
                WatchdogHeartbeat {
                    heartbeat_seq: 2,
                    monotonic_ms: 11,
                    ..WatchdogHeartbeat::default()
                },
            )
            .unwrap(),
        Some(TraceSinkStatus::Accepted)
    );
    let recovery = sink.drain(64 * 1024)[0].decode().unwrap();
    assert_eq!(recovery.len(), 1);
    assert_eq!(recovery[0].record_kind_id, TRACE_RECORD_KIND_INCIDENT_STOP);
    assert_eq!(recovery[0].incident_id, 1);
    assert_eq!(recovery[0].producer_seq, 5);

    clock.0.store(2_001, Ordering::Relaxed);
    assert_eq!(
        control.watchdog_tick(),
        WatchdogTickOutcome::IncidentStarted(TraceSinkStatus::Accepted)
    );
    let second = sink.drain(64 * 1024)[0].decode().unwrap();
    assert_eq!(second[0].incident_id, 2);
    assert_eq!(second[0].producer_seq, 6);
}

#[test]
fn watchdog_uses_four_times_a_larger_interval_and_rejects_stale_heartbeats() {
    let clock = Arc::new(TestClock::default());
    let sink = Arc::new(DrainTraceSink::new(8, 64 * 1024));
    let runtime =
        NativeTraceRuntime::with_clock(TraceRecorderConfig::default(), sink, clock.clone());
    let control = runtime.control();
    control.start_watchdog(9, 400).unwrap();
    control
        .watchdog_heartbeat(
            9,
            WatchdogHeartbeat {
                heartbeat_seq: 2,
                monotonic_ms: 20,
                ..WatchdogHeartbeat::default()
            },
        )
        .unwrap();
    assert!(control
        .watchdog_heartbeat(
            9,
            WatchdogHeartbeat {
                heartbeat_seq: 1,
                monotonic_ms: 30,
                ..WatchdogHeartbeat::default()
            },
        )
        .is_err());
    clock.0.store(1_599, Ordering::Relaxed);
    assert_eq!(control.watchdog_tick(), WatchdogTickOutcome::Idle);
    clock.0.store(1_600, Ordering::Relaxed);
    assert!(matches!(
        control.watchdog_tick(),
        WatchdogTickOutcome::IncidentStarted(_)
    ));
}

struct ScriptedSink {
    statuses: Mutex<VecDeque<TraceSinkStatus>>,
    attempts: Mutex<Vec<TraceBatch>>,
    accepted: Mutex<Vec<TraceBatch>>,
}

#[test]
fn watchdog_advertises_its_current_sequence_base_as_the_first_admitted_record() {
    // This catches watchdog incidents being the first producer-3 evidence and
    // consumers fabricating an unadvertised prefix from sequence one.
    let clock = Arc::new(TestClock::default());
    let sink = Arc::new(DrainTraceSink::new(8, 64 * 1024));
    let runtime =
        NativeTraceRuntime::with_clock(TraceRecorderConfig::default(), sink.clone(), clock.clone());
    let control = runtime.control();

    control.start_watchdog(7, 250).unwrap();
    clock.0.store(1_000, Ordering::Relaxed);
    assert_eq!(
        control.watchdog_tick(),
        WatchdogTickOutcome::IncidentStarted(TraceSinkStatus::Accepted)
    );

    let records = sink
        .drain(64 * 1024)
        .into_iter()
        .flat_map(|batch| batch.decode().unwrap())
        .collect::<Vec<_>>();
    assert_eq!(records.len(), 4);
    assert_eq!(
        records[0].record_kind_id,
        TRACE_RECORD_KIND_TRACE_CAPABILITIES
    );
    assert_eq!(records[0].producer_id, TRACE_PRODUCER_NATIVE_WATCHDOG);
    assert_eq!(records[0].producer_seq, 1);
}

#[test]
fn runtime_full_and_closed_health_failure_keep_exact_source_totals_for_stop() {
    // This catches collapsing Full/Closed into sequence gaps, counting batches
    // instead of affected records, or acknowledging the failed health write.
    let clock = Arc::new(TestClock::default());
    let sink = Arc::new(ScriptedSink::new([
        TraceSinkStatus::Full,
        TraceSinkStatus::Accepted,
        TraceSinkStatus::Closed,
        TraceSinkStatus::Accepted,
        TraceSinkStatus::Accepted,
    ]));
    let mut runtime = NativeTraceRuntime::with_clock(TraceRecorderConfig::default(), sink, clock);
    runtime.control().start_watchdog(77, 250).unwrap();
    runtime.record(TraceRecord::new(
        TRACE_RECORD_KIND_FRAME_SUMMARY,
        TRACE_PRIORITY_PERFORMANCE,
        70,
    ));

    assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Full);
    assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Accepted);
    assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Closed);
    assert_eq!(
        runtime.control().losses_for_stop(),
        vec![(TRACE_LOSS_SOURCE_NATIVE_RUNTIME, 3, 1)],
        "the stop control must expose the runtime's unreported terminal ledger",
    );
    assert_eq!(
        runtime.losses_for_stop(),
        vec![(TRACE_LOSS_SOURCE_NATIVE_RUNTIME, 3, 1)],
        "the rejected health write must not advance reported",
    );
    assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Accepted);

    assert_eq!(
        runtime.losses_for_stop(),
        vec![(TRACE_LOSS_SOURCE_NATIVE_RUNTIME, 3, 2)],
    );
}

#[test]
fn terminal_stop_carries_only_unreported_loss_and_starts_the_next_session_clean() {
    let sink = Arc::new(ScriptedSink::new([
        TraceSinkStatus::Full,
        TraceSinkStatus::Accepted,
        TraceSinkStatus::Closed,
    ]));
    let mut runtime = NativeTraceRuntime::new(TraceRecorderConfig::default(), sink);
    let control = runtime.control();
    control.start_watchdog(78, 250).unwrap();
    runtime.record(TraceRecord::new(
        TRACE_RECORD_KIND_FRAME_SUMMARY,
        TRACE_PRIORITY_PERFORMANCE,
        70,
    ));
    assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Full);
    assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Accepted);
    assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Closed);

    assert_eq!(
        control.stop_watchdog_with_terminal_loss_fallback(78),
        Ok(()),
    );
    assert_eq!(
        control.losses_for_stop(),
        vec![(TRACE_LOSS_SOURCE_NATIVE_RUNTIME, 3, 1)],
    );

    control.start_watchdog(79, 250).unwrap();
    runtime.record(TraceRecord::new(
        TRACE_RECORD_KIND_FRAME_SUMMARY,
        TRACE_PRIORITY_PERFORMANCE,
        71,
    ));
    assert!(control.losses_for_stop().is_empty());
}

#[test]
fn terminal_loss_fallback_does_not_discard_ordinary_retained_evidence() {
    let sink = Arc::new(DrainTraceSink::new(8, 64 * 1024));
    let mut runtime = NativeTraceRuntime::new(TraceRecorderConfig::default(), sink);
    let control = runtime.control();
    control.start_watchdog(80, 250).unwrap();
    runtime.record(TraceRecord::new(
        TRACE_RECORD_KIND_FRAME_SUMMARY,
        TRACE_PRIORITY_PERFORMANCE,
        72,
    ));

    assert_eq!(
        control.stop_watchdog_with_terminal_loss_fallback(80),
        Err(WatchdogError::SinkUnavailable),
    );
}

impl ScriptedSink {
    fn new(statuses: impl IntoIterator<Item = TraceSinkStatus>) -> Self {
        Self {
            statuses: Mutex::new(statuses.into_iter().collect()),
            attempts: Mutex::new(Vec::new()),
            accepted: Mutex::new(Vec::new()),
        }
    }

    fn attempts(&self) -> Vec<TraceBatch> {
        self.attempts.lock().unwrap().clone()
    }

    fn accepted(&self) -> Vec<TraceBatch> {
        self.accepted.lock().unwrap().clone()
    }
}

impl TraceSink for ScriptedSink {
    fn try_emit(&self, batch: TraceBatch) -> TraceSinkStatus {
        self.attempts.lock().unwrap().push(batch.clone());
        let status = self
            .statuses
            .lock()
            .unwrap()
            .pop_front()
            .unwrap_or(TraceSinkStatus::Closed);
        if status == TraceSinkStatus::Accepted {
            self.accepted.lock().unwrap().push(batch);
        }
        status
    }
}

#[test]
fn watchdog_retries_one_exact_pending_batch_and_reports_sink_loss_after_recovery() {
    // This catches rebuilding/renumbering an incident after backpressure and
    // losing the bounded health evidence once the sink accepts work again.
    let clock = Arc::new(TestClock::default());
    let sink = Arc::new(ScriptedSink::new([
        TraceSinkStatus::Full,
        TraceSinkStatus::Accepted,
        TraceSinkStatus::Accepted,
        TraceSinkStatus::Accepted,
    ]));
    let runtime =
        NativeTraceRuntime::with_clock(TraceRecorderConfig::default(), sink.clone(), clock.clone());
    let control = runtime.control();
    control.start_watchdog(10, 250).unwrap();
    clock.0.store(1_000, Ordering::Relaxed);

    assert_eq!(
        control.watchdog_tick(),
        WatchdogTickOutcome::IncidentStarted(TraceSinkStatus::Full)
    );
    assert_eq!(
        control.watchdog_tick(),
        WatchdogTickOutcome::Pending(TraceSinkStatus::Accepted)
    );
    assert_eq!(control.watchdog_tick(), WatchdogTickOutcome::Idle);

    let attempts = sink.attempts();
    assert_eq!(attempts.len(), 3);
    assert_eq!(attempts[0], attempts[1]);
    let loss_health = attempts[2].decode().unwrap();
    assert_eq!(loss_health.len(), 1);
    assert_eq!(
        loss_health[0].record_kind_id,
        TRACE_RECORD_KIND_PROFILER_HEALTH
    );
    assert_eq!(loss_health[0].producer_seq, 5);
    assert_eq!(loss_health[0].count, 1);
    assert_eq!(loss_health[0].sample_total, 0);

    assert_eq!(
        control
            .watchdog_heartbeat(
                10,
                WatchdogHeartbeat {
                    heartbeat_seq: 1,
                    monotonic_ms: 1_001,
                    ..WatchdogHeartbeat::default()
                },
            )
            .unwrap(),
        Some(TraceSinkStatus::Accepted)
    );
    let recovery = sink.attempts()[3].decode().unwrap();
    assert_eq!(recovery[0].record_kind_id, TRACE_RECORD_KIND_INCIDENT_STOP);
    assert_eq!(recovery[0].producer_seq, 6);
}

#[test]
fn watchdog_deferred_recovery_advances_through_pending_incident_and_loss_health() {
    let clock = Arc::new(TestClock::default());
    let sink = Arc::new(ScriptedSink::new([
        TraceSinkStatus::Full,
        TraceSinkStatus::Full,
        TraceSinkStatus::Accepted,
        TraceSinkStatus::Full,
        TraceSinkStatus::Closed,
        TraceSinkStatus::Accepted,
        TraceSinkStatus::Accepted,
        TraceSinkStatus::Accepted,
        TraceSinkStatus::Accepted,
    ]));
    let runtime =
        NativeTraceRuntime::with_clock(TraceRecorderConfig::default(), sink.clone(), clock.clone());
    let control = runtime.control();
    control.start_watchdog(20, 250).unwrap();
    clock.0.store(1_000, Ordering::Relaxed);
    assert_eq!(
        control.watchdog_tick(),
        WatchdogTickOutcome::IncidentStarted(TraceSinkStatus::Full)
    );
    assert_eq!(
        control
            .watchdog_heartbeat(
                20,
                WatchdogHeartbeat {
                    heartbeat_seq: 1,
                    monotonic_ms: 1_001,
                    ..WatchdogHeartbeat::default()
                },
            )
            .unwrap(),
        Some(TraceSinkStatus::Full)
    );

    assert_eq!(
        control.watchdog_tick(),
        WatchdogTickOutcome::Pending(TraceSinkStatus::Full)
    );
    assert_eq!(
        control.watchdog_tick(),
        WatchdogTickOutcome::Pending(TraceSinkStatus::Closed)
    );
    assert!(matches!(
        control.watchdog_tick(),
        WatchdogTickOutcome::Pending(TraceSinkStatus::Accepted)
    ));

    let attempts = sink.attempts();
    assert_eq!(attempts[0], attempts[1]);
    assert_eq!(attempts[1], attempts[2]);
    assert_eq!(attempts[3], attempts[4]);
    assert_eq!(attempts[4], attempts[5]);
    let kinds = attempts
        .iter()
        .flat_map(|batch| batch.decode().unwrap())
        .map(|record| record.record_kind_id)
        .collect::<Vec<_>>();
    assert_eq!(
        kinds
            .iter()
            .filter(|kind| **kind == TRACE_RECORD_KIND_INCIDENT_STOP)
            .count(),
        1
    );

    clock.0.store(2_001, Ordering::Relaxed);
    assert_eq!(
        control.watchdog_tick(),
        WatchdogTickOutcome::IncidentStarted(TraceSinkStatus::Accepted)
    );
    let attempts = sink.attempts();
    let starts = attempts
        .iter()
        .flat_map(|batch| batch.decode().unwrap())
        .filter(|record| record.record_kind_id == TRACE_RECORD_KIND_INCIDENT_START)
        .map(|record| record.incident_id)
        .collect::<Vec<_>>();
    assert!(starts.contains(&1));
    assert!(starts.contains(&2));
}

struct ControllableSink {
    status: AtomicU64,
    accepted: Mutex<Vec<TraceBatch>>,
}

impl ControllableSink {
    fn new(status: TraceSinkStatus) -> Self {
        Self {
            status: AtomicU64::new(match status {
                TraceSinkStatus::Accepted => 0,
                TraceSinkStatus::Full => 1,
                TraceSinkStatus::Closed => 2,
            }),
            accepted: Mutex::new(Vec::new()),
        }
    }

    fn set(&self, status: TraceSinkStatus) {
        self.status.store(
            match status {
                TraceSinkStatus::Accepted => 0,
                TraceSinkStatus::Full => 1,
                TraceSinkStatus::Closed => 2,
            },
            Ordering::Release,
        );
    }

    fn accepted(&self) -> Vec<TraceBatch> {
        self.accepted.lock().unwrap().clone()
    }
}

impl TraceSink for ControllableSink {
    fn try_emit(&self, batch: TraceBatch) -> TraceSinkStatus {
        let status = match self.status.load(Ordering::Acquire) {
            0 => TraceSinkStatus::Accepted,
            1 => TraceSinkStatus::Full,
            _ => TraceSinkStatus::Closed,
        };
        if status == TraceSinkStatus::Accepted {
            self.accepted.lock().unwrap().push(batch);
        }
        status
    }
}

#[test]
fn watchdog_cites_only_an_accepted_current_session_native_frame() {
    enum Handoff {
        None,
        Full,
        Closed,
        Accepted,
    }
    for (kind, handoff, restart, expected_native_cause) in [
        (TRACE_RECORD_KIND_FRAME_SUMMARY, Handoff::None, false, false),
        (TRACE_RECORD_KIND_FRAME_SUMMARY, Handoff::Full, false, false),
        (
            TRACE_RECORD_KIND_FRAME_SUMMARY,
            Handoff::Closed,
            false,
            false,
        ),
        (
            TRACE_RECORD_KIND_PROFILER_HEALTH,
            Handoff::Accepted,
            false,
            false,
        ),
        (
            TRACE_RECORD_KIND_FRAME_SUMMARY,
            Handoff::Accepted,
            false,
            true,
        ),
        (
            TRACE_RECORD_KIND_FRAME_SUMMARY,
            Handoff::Accepted,
            true,
            false,
        ),
    ] {
        let clock = Arc::new(TestClock::default());
        let sink = Arc::new(ControllableSink::new(TraceSinkStatus::Accepted));
        let mut runtime = NativeTraceRuntime::with_clock(
            TraceRecorderConfig::default(),
            sink.clone(),
            clock.clone(),
        );
        let control = runtime.control();
        control.start_watchdog(30, 250).unwrap();
        assert!(runtime
            .record(TraceRecord::new(kind, TRACE_PRIORITY_PERFORMANCE, 7))
            .is_some());
        match handoff {
            Handoff::None => {}
            Handoff::Full => {
                sink.set(TraceSinkStatus::Full);
                assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Full);
            }
            Handoff::Closed => {
                sink.set(TraceSinkStatus::Closed);
                assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Closed);
            }
            Handoff::Accepted => {
                assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Accepted);
            }
        }
        if restart {
            control.stop_watchdog(30).unwrap();
            control.start_watchdog(31, 250).unwrap();
        }
        sink.set(TraceSinkStatus::Accepted);
        clock.0.store(1_000, Ordering::Relaxed);
        assert!(matches!(
            control.watchdog_tick(),
            WatchdogTickOutcome::IncidentStarted(TraceSinkStatus::Accepted)
        ));
        let incident = sink
            .accepted()
            .last()
            .unwrap()
            .decode()
            .unwrap()
            .into_iter()
            .find(|record| record.record_kind_id == TRACE_RECORD_KIND_INCIDENT_START)
            .unwrap();
        let has_native_cause = incident.cause_refs[..incident.cause_count as usize]
            .iter()
            .any(|cause| cause.producer_id == TRACE_PRODUCER_NATIVE_RENDER);
        assert_eq!(has_native_cause, expected_native_cause);
    }
}

struct BlockingAcceptSink {
    entered: std::sync::mpsc::SyncSender<()>,
    release: Mutex<std::sync::mpsc::Receiver<()>>,
    first: AtomicU64,
    accepted: Mutex<Vec<TraceBatch>>,
}

impl TraceSink for BlockingAcceptSink {
    fn try_emit(&self, batch: TraceBatch) -> TraceSinkStatus {
        if self.first.fetch_add(1, Ordering::AcqRel) == 0 {
            self.entered.send(()).unwrap();
            self.release.lock().unwrap().recv().unwrap();
        }
        self.accepted.lock().unwrap().push(batch);
        TraceSinkStatus::Accepted
    }
}

#[test]
fn accepted_handoff_straddling_stop_start_cannot_publish_the_old_frame() {
    let clock = Arc::new(TestClock::default());
    let (entered_tx, entered_rx) = std::sync::mpsc::sync_channel(0);
    let (release_tx, release_rx) = std::sync::mpsc::sync_channel(0);
    let sink = Arc::new(BlockingAcceptSink {
        entered: entered_tx,
        release: Mutex::new(release_rx),
        first: AtomicU64::new(0),
        accepted: Mutex::new(Vec::new()),
    });
    let mut runtime =
        NativeTraceRuntime::with_clock(TraceRecorderConfig::default(), sink.clone(), clock.clone());
    let control = runtime.control();
    control.start_watchdog(40, 250).unwrap();
    runtime.record(TraceRecord::new(
        TRACE_RECORD_KIND_FRAME_SUMMARY,
        TRACE_PRIORITY_PERFORMANCE,
        7,
    ));
    let draining = std::thread::spawn(move || runtime.drain_point(64 * 1024));
    entered_rx.recv().unwrap();
    assert_eq!(
        control.stop_watchdog(40),
        Err(render_core::trace::WatchdogError::SinkUnavailable),
    );
    release_tx.send(()).unwrap();
    assert_eq!(draining.join().unwrap(), TraceSinkStatus::Accepted);
    control.stop_watchdog(40).unwrap();
    control.start_watchdog(41, 250).unwrap();

    clock.0.store(1_000, Ordering::Relaxed);
    assert_eq!(
        control.watchdog_tick(),
        WatchdogTickOutcome::IncidentStarted(TraceSinkStatus::Accepted)
    );
    let incident = sink
        .accepted
        .lock()
        .unwrap()
        .last()
        .unwrap()
        .decode()
        .unwrap()
        .remove(0);
    assert!(!incident.cause_refs[..incident.cause_count as usize]
        .iter()
        .any(|cause| cause.producer_id == TRACE_PRODUCER_NATIVE_RENDER));
}

#[test]
fn watchdog_closed_sink_keeps_only_the_same_exact_pending_incident() {
    let clock = Arc::new(TestClock::default());
    let sink = Arc::new(ScriptedSink::new([
        TraceSinkStatus::Closed,
        TraceSinkStatus::Closed,
        TraceSinkStatus::Closed,
    ]));
    let runtime =
        NativeTraceRuntime::with_clock(TraceRecorderConfig::default(), sink.clone(), clock.clone());
    let control = runtime.control();
    control.start_watchdog(11, 250).unwrap();
    clock.0.store(1_000, Ordering::Relaxed);

    assert_eq!(
        control.watchdog_tick(),
        WatchdogTickOutcome::IncidentStarted(TraceSinkStatus::Closed)
    );
    assert_eq!(
        control.watchdog_tick(),
        WatchdogTickOutcome::Pending(TraceSinkStatus::Closed)
    );
    assert_eq!(
        control.watchdog_tick(),
        WatchdogTickOutcome::Pending(TraceSinkStatus::Closed)
    );
    let attempts = sink.attempts();
    assert_eq!(attempts.len(), 3);
    assert!(attempts.iter().all(|batch| batch == &attempts[0]));
}

#[test]
fn watchdog_stop_retry_reconciles_after_sink_unavailable() {
    let clock = Arc::new(TestClock::default());
    let sink = Arc::new(ScriptedSink::new([
        TraceSinkStatus::Full,
        TraceSinkStatus::Full,
        TraceSinkStatus::Accepted,
        TraceSinkStatus::Accepted,
        TraceSinkStatus::Accepted,
    ]));
    let runtime =
        NativeTraceRuntime::with_clock(TraceRecorderConfig::default(), sink, clock.clone());
    let control = runtime.control();
    control.start_watchdog(21, 250).unwrap();
    clock.0.store(1_000, Ordering::Relaxed);
    assert_eq!(
        control.watchdog_tick(),
        WatchdogTickOutcome::IncidentStarted(TraceSinkStatus::Full)
    );
    assert_eq!(
        control.stop_watchdog(21),
        Err(render_core::trace::WatchdogError::SinkUnavailable)
    );
    assert_eq!(control.stop_watchdog(21), Ok(()));
}

#[derive(Default)]
struct ThreadNameSink {
    observed: Mutex<Option<String>>,
    changed: Condvar,
}

impl ThreadNameSink {
    fn wait_for_worker_name(&self) -> String {
        let observed = self.observed.lock().unwrap();
        let (observed, timeout) = self
            .changed
            .wait_timeout_while(observed, Duration::from_secs(5), |name| name.is_none())
            .unwrap();
        assert!(!timeout.timed_out(), "watchdog worker did not emit");
        observed.clone().unwrap()
    }
}

impl TraceSink for ThreadNameSink {
    fn try_emit(&self, _batch: TraceBatch) -> TraceSinkStatus {
        *self.observed.lock().unwrap() = Some(
            std::thread::current()
                .name()
                .unwrap_or("unnamed")
                .to_owned(),
        );
        self.changed.notify_all();
        TraceSinkStatus::Accepted
    }
}

#[test]
fn watchdog_runs_on_the_named_worker_and_shutdown_joins_it() {
    // Waiting on the sink event avoids a timing sleep; shutdown returning after
    // the join is the deterministic ownership proof.
    let clock = Arc::new(TestClock::default());
    let sink = Arc::new(ThreadNameSink::default());
    let runtime =
        NativeTraceRuntime::with_clock(TraceRecorderConfig::default(), sink.clone(), clock.clone());
    let control = runtime.control();
    control.start_watchdog(12, 250).unwrap();
    clock.0.store(1_000, Ordering::Relaxed);

    let watchdog = NativeTraceWatchdog::spawn(control).unwrap();
    assert_eq!(sink.wait_for_worker_name(), "crystal-profile-watchdog");
    watchdog.shutdown();
}

fn batch(scope: u16) -> TraceBatch {
    let mut record = TraceRecord::new(
        TRACE_RECORD_KIND_FRAME_SUMMARY,
        TRACE_PRIORITY_PERFORMANCE,
        scope,
    );
    record.producer_seq = 1;
    TraceBatch::encode(&[record]).unwrap()
}

#[test]
fn drain_sink_enforces_item_and_byte_bounds() {
    let sample = batch(1);
    let sink = DrainTraceSink::new(1, sample.byte_len());
    assert_eq!(sink.try_emit(sample.clone()), TraceSinkStatus::Accepted);
    assert_eq!(sink.try_emit(sample.clone()), TraceSinkStatus::Full);
    let drained = sink.drain(sample.byte_len());
    assert_eq!(drained, vec![sample]);
    assert_eq!(sink.queued_bytes(), 0);
}

#[test]
fn closed_sink_returns_immediately_without_admission() {
    let sink = DrainTraceSink::new(2, 4096);
    sink.close();
    assert_eq!(sink.try_emit(batch(1)), TraceSinkStatus::Closed);
    assert!(sink.drain(4096).is_empty());
}

#[derive(Default)]
struct FullSink;

impl TraceSink for FullSink {
    fn try_emit(&self, _batch: TraceBatch) -> TraceSinkStatus {
        TraceSinkStatus::Full
    }
}

#[test]
fn full_handoff_retains_evidence_and_counts_exact_sink_loss() {
    let sink = Arc::new(FullSink);
    let mut runtime = NativeTraceRuntime::new(TraceRecorderConfig::default(), sink);
    runtime.control().start_watchdog(61, 250).unwrap();
    runtime.record(TraceRecord::new(
        TRACE_RECORD_KIND_FRAME_SUMMARY,
        TRACE_PRIORITY_PERFORMANCE,
        7,
    ));
    let before = runtime.snapshot().records;
    assert_eq!(runtime.drain_point(4096), TraceSinkStatus::Full);
    assert_eq!(runtime.snapshot().records, before);
    assert_eq!(runtime.sink_losses().full, 1);
    assert_eq!(runtime.sink_losses().closed, 0);
    assert_eq!(runtime.sink_loss_count(TRACE_PRIORITY_PERFORMANCE, 7), 1);
}

#[derive(Default)]
struct ClosedSink;

impl TraceSink for ClosedSink {
    fn try_emit(&self, _batch: TraceBatch) -> TraceSinkStatus {
        TraceSinkStatus::Closed
    }
}

#[test]
fn closed_handoff_retains_evidence_and_counts_exact_sink_loss() {
    let mut runtime = NativeTraceRuntime::new(TraceRecorderConfig::default(), Arc::new(ClosedSink));
    runtime.control().start_watchdog(62, 250).unwrap();
    runtime.record(TraceRecord::new(
        TRACE_RECORD_KIND_FRAME_SUMMARY,
        TRACE_PRIORITY_PERFORMANCE,
        8,
    ));
    assert_eq!(runtime.drain_point(4096), TraceSinkStatus::Closed);
    assert_eq!(runtime.snapshot().records.len(), 2);
    assert_eq!(runtime.sink_losses().closed, 1);
    assert_eq!(runtime.sink_loss_count(TRACE_PRIORITY_PERFORMANCE, 8), 1);
}

#[test]
fn recorder_rejection_and_priority_eviction_persist_exact_loss_records() {
    let record_bytes = TraceRecord::native_bytes();
    let sink = Arc::new(DrainTraceSink::new(8, 64 * 1024));
    let mut runtime = NativeTraceRuntime::new(
        TraceRecorderConfig {
            light_max_bytes: record_bytes * 2,
            incident_max_bytes: record_bytes * 2,
            ..TraceRecorderConfig::default()
        },
        sink.clone(),
    );

    assert_eq!(
        runtime
            .record(TraceRecord::new(
                TRACE_RECORD_KIND_FRAME_SUMMARY,
                TRACE_PRIORITY_PERFORMANCE,
                21,
            ))
            .unwrap()
            .producer_seq,
        2,
    );
    assert_eq!(
        runtime
            .record(TraceRecord::new(
                TRACE_RECORD_KIND_PROFILER_HEALTH,
                TRACE_PRIORITY_HEALTH,
                22,
            ))
            .unwrap()
            .producer_seq,
        3,
    );
    assert_eq!(
        runtime
            .record(TraceRecord::new(
                TRACE_RECORD_KIND_FRAME_SUMMARY,
                TRACE_PRIORITY_CORRECTNESS,
                23,
            ))
            .unwrap()
            .producer_seq,
        4,
    );
    assert!(runtime
        .record(TraceRecord::new(
            TRACE_RECORD_KIND_FRAME_SUMMARY,
            TRACE_PRIORITY_CORRECTNESS,
            24,
        ))
        .is_none());

    assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Accepted);
    assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Accepted);
    let records = sink
        .drain(64 * 1024)
        .into_iter()
        .flat_map(|batch| batch.decode().unwrap())
        .collect::<Vec<_>>();
    let losses = records
        .iter()
        .filter(|record| record.record_kind_id == TRACE_RECORD_KIND_RECORDS_DROPPED)
        .collect::<Vec<_>>();
    assert_eq!(losses.len(), 2);
    assert_eq!(
        losses
            .iter()
            .map(|record| {
                (
                    record.site_id,
                    record.priority_id,
                    record.scope_id,
                    record.count,
                    record.samples[0].score,
                )
            })
            .collect::<Vec<_>>(),
        vec![
            (
                TRACE_SITE_RECORDER_DROP,
                TRACE_PRIORITY_HEALTH,
                21,
                1,
                i64::from(TRACE_PRIORITY_PERFORMANCE),
            ),
            (
                TRACE_SITE_RECORDER_DROP,
                TRACE_PRIORITY_HEALTH,
                24,
                1,
                i64::from(TRACE_PRIORITY_CORRECTNESS),
            ),
        ],
    );
    assert!(losses.iter().all(|record| {
        record.action_id == TRACE_ACTION_DROP
            && record.reason_id == TRACE_REASON_RECORDS_DROPPED
            && record.sample_count == 1
    }));
    assert_eq!(
        records
            .iter()
            .map(|record| record.producer_seq)
            .collect::<Vec<_>>(),
        vec![1, 3, 4, 5, 6],
        "the rejected record must not consume producer sequence 5",
    );
}

#[test]
fn runtime_degradation_retries_immutable_report_then_reports_its_failed_handoff() {
    let sink = Arc::new(ScriptedSink::new([
        TraceSinkStatus::Full,
        TraceSinkStatus::Closed,
        TraceSinkStatus::Accepted,
        TraceSinkStatus::Full,
        TraceSinkStatus::Accepted,
        TraceSinkStatus::Accepted,
        TraceSinkStatus::Accepted,
    ]));
    let mut runtime = NativeTraceRuntime::new(TraceRecorderConfig::default(), sink.clone());
    runtime.control().start_watchdog(63, 250).unwrap();
    assert_eq!(
        runtime
            .record(TraceRecord::new(
                TRACE_RECORD_KIND_FRAME_SUMMARY,
                TRACE_PRIORITY_PERFORMANCE,
                41,
            ))
            .unwrap()
            .producer_seq,
        2,
    );

    assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Full);
    assert_eq!(runtime.snapshot().records.len(), 2);
    assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Closed);
    assert_eq!(runtime.snapshot().records.len(), 2);
    assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Accepted);
    assert!(runtime.snapshot().records.is_empty());
    assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Full);
    assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Accepted);
    assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Accepted);
    assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Accepted);

    let attempts = sink.attempts();
    assert_eq!(attempts.len(), 7);
    assert_eq!(attempts[1], attempts[2]);
    assert_eq!(attempts[3], attempts[4]);
    assert_eq!(attempts[0].decode().unwrap()[0].producer_seq, 1);
    let merged_retry = attempts[1].decode().unwrap();
    assert_eq!(
        merged_retry
            .iter()
            .map(|record| record.producer_seq)
            .collect::<Vec<_>>(),
        vec![1, 2, 3],
        "the current retry merge appends the new immutable loss report",
    );
    assert_eq!(merged_retry[2].site_id, TRACE_SITE_RUNTIME_FULL_DEGRADED);
    assert_eq!(merged_retry[2].count, 1);
    assert_eq!(
        merged_retry[2].samples[0].score,
        i64::from(TRACE_PRIORITY_HEALTH),
    );
    let reports = attempts[3..]
        .iter()
        .map(|batch| batch.decode().unwrap()[0])
        .collect::<Vec<_>>();
    assert_eq!(reports[0].producer_seq, 4);
    assert_eq!(reports[1], reports[0]);
    assert_eq!(reports[2].producer_seq, 5);
    assert_eq!(reports[3].producer_seq, 6);
    assert_eq!(
        reports
            .iter()
            .enumerate()
            .filter(|(index, _)| *index != 1)
            .map(|(_, record)| {
                (
                    record.site_id,
                    record.priority_id,
                    record.scope_id,
                    record.count,
                    record.samples[0].score,
                )
            })
            .collect::<Vec<_>>(),
        vec![
            (
                TRACE_SITE_RUNTIME_FULL_DEGRADED,
                TRACE_PRIORITY_HEALTH,
                41,
                1,
                i64::from(TRACE_PRIORITY_PERFORMANCE),
            ),
            (
                TRACE_SITE_RUNTIME_CLOSED_DEGRADED,
                TRACE_PRIORITY_HEALTH,
                1,
                2,
                i64::from(TRACE_PRIORITY_HEALTH),
            ),
            (
                TRACE_SITE_RUNTIME_CLOSED_DEGRADED,
                TRACE_PRIORITY_HEALTH,
                41,
                1,
                i64::from(TRACE_PRIORITY_PERFORMANCE),
            ),
        ],
    );
    assert!(reports.iter().all(|record| {
        record.record_kind_id == TRACE_RECORD_KIND_PROFILER_HEALTH
            && record.reason_id == TRACE_REASON_SINK_DEGRADED
    }));
}

#[test]
fn runtime_recomputes_retry_after_light_expiry_before_accepting_loss_evidence() {
    let clock = Arc::new(TestClock::default());
    let sink = Arc::new(ScriptedSink::new([
        TraceSinkStatus::Full,
        TraceSinkStatus::Accepted,
        TraceSinkStatus::Accepted,
        TraceSinkStatus::Accepted,
    ]));
    let mut runtime = NativeTraceRuntime::with_clock(
        TraceRecorderConfig {
            light_max_age_ms: 10,
            ..TraceRecorderConfig::default()
        },
        sink.clone(),
        clock.clone(),
    );
    let control = runtime.control();
    control.start_watchdog(64, 250).unwrap();
    for _ in 0..2 {
        assert!(runtime
            .record(TraceRecord::new(
                TRACE_RECORD_KIND_FRAME_SUMMARY,
                TRACE_PRIORITY_PERFORMANCE,
                51,
            ))
            .is_some());
    }

    assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Full);
    clock.0.store(100, Ordering::Relaxed);
    assert!(runtime
        .snapshot()
        .records
        .iter()
        .all(|record| record.record_kind_id == TRACE_RECORD_KIND_TRACE_CAPABILITIES));
    let newer = runtime
        .record(TraceRecord::new(
            TRACE_RECORD_KIND_FRAME_SUMMARY,
            TRACE_PRIORITY_PERFORMANCE,
            52,
        ))
        .unwrap();

    let one_record = TraceBatch::HEADER_BYTES + 2 * TraceBatch::WIRE_RECORD_BYTES;
    assert_eq!(
        runtime.drain_point(one_record),
        TraceSinkStatus::Accepted,
        "recovery must merge the current arena, not a stale failed-attempt count",
    );
    let first_recovery = sink.accepted()[0].decode().unwrap();
    assert_eq!(first_recovery.len(), 2);
    assert_eq!(first_recovery[1].producer_seq, newer.producer_seq);
    assert_eq!(first_recovery[1].scope_id, 52);
    assert_eq!(
        control.stop_watchdog(64),
        Err(WatchdogError::SinkUnavailable),
        "stop cannot close cleanly before the exact degradation report is accepted",
    );

    assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Accepted);
    let accepted = sink.accepted();
    assert_eq!(accepted.len(), 2);
    let report = accepted[1].decode().unwrap();
    assert_eq!(report.len(), 1);
    assert_eq!(report[0].site_id, TRACE_SITE_RUNTIME_FULL_DEGRADED);
    assert_eq!(report[0].priority_id, TRACE_PRIORITY_HEALTH);
    assert_eq!(report[0].scope_id, 1);
    assert_eq!(report[0].count, 1);
    assert_eq!(report[0].samples[0].score, i64::from(TRACE_PRIORITY_HEALTH),);
    assert_eq!(
        control.stop_watchdog(64),
        Err(WatchdogError::SinkUnavailable),
    );
    assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Accepted);
    let accepted = sink.accepted();
    assert_eq!(accepted.len(), 3);
    let report = accepted[2].decode().unwrap();
    assert_eq!(report[0].scope_id, 51);
    assert_eq!(report[0].count, 2);
    assert_eq!(control.stop_watchdog(64), Ok(()));
}

#[test]
fn producer_loss_journal_storage_is_fixed_and_one_update_is_constant_work() {
    let record_bytes = TraceRecord::native_bytes();
    let sink = Arc::new(DrainTraceSink::new(4, 16 * 1024));
    let mut runtime = NativeTraceRuntime::new(
        TraceRecorderConfig {
            light_max_bytes: record_bytes,
            incident_max_bytes: record_bytes,
            ..TraceRecorderConfig::default()
        },
        sink,
    );
    assert!(runtime
        .record(TraceRecord::new(
            TRACE_RECORD_KIND_FRAME_SUMMARY,
            TRACE_PRIORITY_PERFORMANCE,
            51,
        ))
        .is_some());
    let before = runtime.loss_journal_allocation_seam();
    assert!(runtime
        .record(TraceRecord::new(
            TRACE_RECORD_KIND_FRAME_SUMMARY,
            TRACE_PRIORITY_PERFORMANCE,
            52,
        ))
        .is_none());
    let after = runtime.loss_journal_allocation_seam();

    assert_eq!(after.cumulative_ptr, before.cumulative_ptr);
    assert_eq!(after.unreported_ptr, before.unreported_ptr);
    assert_eq!(after.dirty_fifo_ptr, before.dirty_fifo_ptr);
    assert_eq!(after.membership_ptr, before.membership_ptr);
    assert_eq!(after.cumulative_len, before.cumulative_len);
    assert_eq!(after.unreported_len, before.unreported_len);
    assert_eq!(after.dirty_fifo_len, before.dirty_fifo_len);
    assert_eq!(after.membership_len, before.membership_len);
    assert_eq!(after.growth_count, 0);
    assert!(after.last_update_touches <= 6, "{after:?}");
    assert_eq!(after.pending_slot_capacity, 1);
}

#[test]
fn watchdog_stop_waits_for_runtime_evidence_and_its_degradation_report() {
    let clock = Arc::new(TestClock::default());
    let sink = Arc::new(ControllableSink::new(TraceSinkStatus::Full));
    let mut runtime =
        NativeTraceRuntime::with_clock(TraceRecorderConfig::default(), sink.clone(), clock);
    let control = runtime.control();
    control.start_watchdog(71, 250).unwrap();
    assert!(runtime
        .record(TraceRecord::new(
            TRACE_RECORD_KIND_FRAME_SUMMARY,
            TRACE_PRIORITY_PERFORMANCE,
            61,
        ))
        .is_some());
    assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Full);
    assert_eq!(
        control.stop_watchdog(71),
        Err(render_core::trace::WatchdogError::SinkUnavailable),
    );

    sink.set(TraceSinkStatus::Accepted);
    assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Accepted);
    let accepted = sink.accepted();
    assert_eq!(accepted.len(), 1);
    let records = accepted[0].decode().unwrap();
    assert_eq!(records.len(), 3);
    assert_eq!(records[0].producer_seq, 1);
    assert_eq!(records[2].site_id, TRACE_SITE_RUNTIME_FULL_DEGRADED);
    assert_eq!(records[2].count, 1);
    assert_eq!(
        control.stop_watchdog(71),
        Err(render_core::trace::WatchdogError::SinkUnavailable),
    );
    assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Accepted);
    assert_eq!(control.stop_watchdog(71), Ok(()));
}

#[test]
fn pre_session_closed_handoff_is_not_degradation_and_retained_record_drains_in_session() {
    let clock = Arc::new(TestClock::default());
    let sink = Arc::new(ControllableSink::new(TraceSinkStatus::Closed));
    let mut runtime =
        NativeTraceRuntime::with_clock(TraceRecorderConfig::default(), sink.clone(), clock);
    let control = runtime.control();
    assert!(runtime
        .record(TraceRecord::new(
            TRACE_RECORD_KIND_FRAME_SUMMARY,
            TRACE_PRIORITY_PERFORMANCE,
            62,
        ))
        .is_some());

    assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Closed);
    assert_eq!(
        runtime.sink_loss_count(TRACE_PRIORITY_PERFORMANCE, 62),
        0,
        "a closed adapter is the expected OFF/pre-window state",
    );
    assert_eq!(control.prepare_watchdog_start(None), Ok(()));
    assert_eq!(control.start_watchdog(72, 250), Ok(()));

    sink.set(TraceSinkStatus::Accepted);
    assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Accepted);
    assert!(runtime.snapshot().records.is_empty());
    assert_eq!(control.stop_watchdog(72), Ok(()));
}

#[test]
fn active_session_stop_waits_for_an_ordinary_retained_partial_drain() {
    let sink = Arc::new(DrainTraceSink::new(8, 64 * 1024));
    let mut runtime = NativeTraceRuntime::new(TraceRecorderConfig::default(), sink);
    let control = runtime.control();
    control.start_watchdog(73, 250).unwrap();
    assert!(runtime
        .record(TraceRecord::new(
            TRACE_RECORD_KIND_FRAME_SUMMARY,
            TRACE_PRIORITY_PERFORMANCE,
            63,
        ))
        .is_some());

    assert_eq!(
        control.stop_watchdog(73),
        Err(render_core::trace::WatchdogError::SinkUnavailable),
    );
    assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Accepted);
    assert_eq!(control.stop_watchdog(73), Ok(()));
}

#[test]
fn sink_loss_totals_remain_batch_attempts_while_journal_counts_affected_records() {
    let mut runtime = NativeTraceRuntime::new(TraceRecorderConfig::default(), Arc::new(FullSink));
    runtime.control().start_watchdog(75, 250).unwrap();
    for scope_id in [65, 66] {
        assert!(runtime
            .record(TraceRecord::new(
                TRACE_RECORD_KIND_FRAME_SUMMARY,
                TRACE_PRIORITY_PERFORMANCE,
                scope_id,
            ))
            .is_some());
    }

    assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Full);
    assert_eq!(runtime.sink_losses().full, 1);
    assert_eq!(runtime.sink_loss_count(TRACE_PRIORITY_PERFORMANCE, 65), 1,);
    assert_eq!(runtime.sink_loss_count(TRACE_PRIORITY_PERFORMANCE, 66), 1,);
}

#[test]
fn retryable_watchdog_stop_rearms_native_generation_until_final_success() {
    let clock = Arc::new(TestClock::default());
    let sink = Arc::new(ScriptedSink::new([
        TraceSinkStatus::Full,
        TraceSinkStatus::Full,
        TraceSinkStatus::Closed,
    ]));
    let mut runtime =
        NativeTraceRuntime::with_clock(TraceRecorderConfig::default(), sink, clock.clone());
    let control = runtime.control();
    control.start_watchdog(74, 250).unwrap();
    clock.0.store(1_000, Ordering::Relaxed);
    assert!(matches!(
        control.watchdog_tick(),
        WatchdogTickOutcome::IncidentStarted(TraceSinkStatus::Full),
    ));
    assert_eq!(
        control.stop_watchdog(74),
        Err(render_core::trace::WatchdogError::SinkUnavailable),
    );

    assert!(runtime
        .record(TraceRecord::new(
            TRACE_RECORD_KIND_FRAME_SUMMARY,
            TRACE_PRIORITY_PERFORMANCE,
            64,
        ))
        .is_some());
    assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Closed);
    assert_eq!(
        runtime.sink_loss_count(TRACE_PRIORITY_PERFORMANCE, 64),
        1,
        "retryable watchdog stop must keep producer-2 loss accounting in-session",
    );
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 32, ..ProptestConfig::default() })]

    #[test]
    fn randomized_loss_journal_matches_exact_ack_model(
        operations in prop::collection::vec((1u16..=3, 80u16..=87, 0usize..=2), 1..=8),
    ) {
        let mut ordered_keys = Vec::<(u16, u16)>::new();
        let mut recorder_counts = std::collections::BTreeMap::<(u16, u16), u32>::new();
        let mut failures = std::collections::BTreeMap::<(u16, u16), usize>::new();
        for (priority, scope, retry_count) in &operations {
            let key = (*priority, *scope);
            if !recorder_counts.contains_key(&key) {
                ordered_keys.push(key);
                failures.insert(key, *retry_count);
            }
            *recorder_counts.entry(key).or_default() += 1;
        }
        let mut scripted_statuses = vec![TraceSinkStatus::Accepted];
        for key in &ordered_keys {
            scripted_statuses.extend(
                std::iter::repeat_n(TraceSinkStatus::Full, failures[key]),
            );
            scripted_statuses.push(TraceSinkStatus::Accepted);
        }
        let failed_scopes = ordered_keys
            .iter()
            .filter(|key| failures[key] != 0)
            .map(|(_, scope)| *scope)
            .collect::<std::collections::BTreeSet<_>>();
        scripted_statuses.extend(std::iter::repeat_n(
            TraceSinkStatus::Accepted,
            failed_scopes.len(),
        ));

        let sink = Arc::new(ScriptedSink::new(scripted_statuses.clone()));
        let bytes = TraceRecord::native_bytes();
        let mut runtime = NativeTraceRuntime::new(
            TraceRecorderConfig {
                light_max_bytes: bytes,
                incident_max_bytes: bytes,
                ..TraceRecorderConfig::default()
            },
            sink.clone(),
        );
        runtime.control().start_watchdog(64, 250).unwrap();
        prop_assert!(runtime
            .record(TraceRecord::new(
                TRACE_RECORD_KIND_PROFILER_HEALTH,
                TRACE_PRIORITY_HEALTH,
                79,
            ))
            .is_some());
        for (priority, scope, _) in &operations {
            prop_assert!(runtime
                .record(TraceRecord::new(
                    TRACE_RECORD_KIND_FRAME_SUMMARY,
                    *priority,
                    *scope,
                ))
                .is_none());
        }
        prop_assert_eq!(
            runtime.drain_point(TraceBatch::HEADER_BYTES + 2 * TraceBatch::WIRE_RECORD_BYTES),
            TraceSinkStatus::Accepted,
        );
        for _ in 1..scripted_statuses.len() + 4 {
            let _ = runtime.drain_point(64 * 1024);
        }

        let accepted = sink
            .accepted()
            .into_iter()
            .flat_map(|batch| batch.decode().unwrap())
            .collect::<Vec<_>>();
        let mut actual_recorder = std::collections::BTreeMap::new();
        let mut actual_full = std::collections::BTreeMap::new();
        for record in accepted.iter().filter(|record| {
            record.record_kind_id == TRACE_RECORD_KIND_RECORDS_DROPPED
                || record.site_id == TRACE_SITE_RUNTIME_FULL_DEGRADED
        }) {
            let key = (record.samples[0].score as u16, record.scope_id);
            match record.site_id {
                TRACE_SITE_RECORDER_DROP => {
                    *actual_recorder.entry(key).or_insert(0u32) += record.count;
                }
                TRACE_SITE_RUNTIME_FULL_DEGRADED => {
                    *actual_full.entry(key).or_insert(0u32) += record.count;
                }
                site => prop_assert!(false, "unexpected journal source site {site}"),
            }
        }
        prop_assert_eq!(actual_recorder, recorder_counts);
        let expected_full = ordered_keys.iter().fold(
            std::collections::BTreeMap::<(u16, u16), u32>::new(),
            |mut counts, key| {
                let retries = failures[key] as u32;
                if retries != 0 {
                    *counts.entry((TRACE_PRIORITY_HEALTH, key.1)).or_default() += retries;
                }
                counts
            },
        );
        prop_assert_eq!(actual_full, expected_full);
        prop_assert!(accepted
            .windows(2)
            .all(|pair| pair[0].producer_seq < pair[1].producer_seq));
        let attempts = sink.attempts();
        for (index, status) in scripted_statuses.iter().enumerate() {
            if *status == TraceSinkStatus::Full {
                prop_assert_eq!(&attempts[index], &attempts[index + 1]);
            }
        }
    }
}

#[test]
fn accepted_handoff_commits_removal_exactly_once() {
    let sink = Arc::new(DrainTraceSink::new(4, 16 * 1024));
    let mut runtime = NativeTraceRuntime::new(TraceRecorderConfig::default(), sink.clone());
    runtime.record(TraceRecord::new(
        TRACE_RECORD_KIND_FRAME_SUMMARY,
        TRACE_PRIORITY_PERFORMANCE,
        7,
    ));
    assert_eq!(runtime.drain_point(4096), TraceSinkStatus::Accepted);
    assert!(runtime.snapshot().records.is_empty());
    assert_eq!(runtime.drain_point(4096), TraceSinkStatus::Accepted);
    assert_eq!(sink.drain(16 * 1024).len(), 1);
}

#[test]
fn large_drain_caps_batch_and_advances_through_completed_and_light_evidence() {
    let clock = Arc::new(TestClock::default());
    let sink = Arc::new(DrainTraceSink::new(1, TraceBatch::MAX_BATCH_BYTES));
    let config = TraceRecorderConfig::default();
    let incident_records = config.incident_max_bytes / TraceRecord::native_bytes();
    let light_records = config.light_max_bytes / TraceRecord::native_bytes();
    let mut runtime = NativeTraceRuntime::with_clock(config, sink.clone(), clock.clone());

    runtime
        .trigger(TRACE_REASON_UNSUPPORTED_CAPABILITY, 60)
        .unwrap();
    for _ in 1..incident_records {
        assert!(runtime
            .record(TraceRecord::new(
                TRACE_RECORD_KIND_FRAME_SUMMARY,
                TRACE_PRIORITY_PERFORMANCE,
                60,
            ))
            .is_some());
    }
    clock.0.store(1_000, Ordering::Relaxed);
    for _ in 0..light_records {
        assert!(runtime
            .record(TraceRecord::new(
                TRACE_RECORD_KIND_FRAME_SUMMARY,
                TRACE_PRIORITY_PERFORMANCE,
                61,
            ))
            .is_some());
    }
    let retained_before = runtime.snapshot().records.len();

    assert_eq!(runtime.drain_point(usize::MAX), TraceSinkStatus::Accepted);
    let retained_after = runtime.snapshot().records.len();
    assert!(retained_after > 0);
    assert!(retained_after < retained_before);
    let emitted = sink.drain(TraceBatch::MAX_BATCH_BYTES);
    assert_eq!(emitted.len(), 1);
    assert!(emitted[0].byte_len() <= TraceBatch::MAX_BATCH_BYTES);
    assert_eq!(runtime.sink_losses().encode_error, 0);
}

#[test]
fn native_batch_round_trips_and_decoder_rejects_malformed_blocks() {
    assert_eq!(TraceBatch::WIRE_RECORD_BYTES, 455);
    let mut edge = TraceRecord::new(
        TRACE_RECORD_KIND_FRAME_SUMMARY,
        TRACE_PRIORITY_HEALTH,
        u16::MAX,
    );
    edge.producer_id = TRACE_PRODUCER_NATIVE_RENDER;
    edge.producer_seq = TRACE_V2_MAX_JSON_SAFE_INTEGER;
    edge.monotonic_ms = TRACE_V2_MAX_JSON_SAFE_INTEGER;
    edge.site_id = TRACE_SITE_CATALOG.last().unwrap().id;
    edge.action_id = TRACE_ACTION_VERIFY;
    edge.subject_id = TRACE_SUBJECT_PROFILER;
    edge.reason_id = TRACE_REASON_UNSUPPORTED_CAPABILITY;
    edge.incident_id = TRACE_V2_MAX_JSON_SAFE_INTEGER;
    edge.native_frame_id = TRACE_V2_MAX_JSON_SAFE_INTEGER;
    edge.cause_count = 2;
    edge.cause_refs[0] = TraceRef {
        producer_id: TRACE_PRODUCER_TS,
        producer_seq: 1,
    };
    edge.cause_refs[1] = TraceRef {
        producer_id: TRACE_PRODUCER_NATIVE_RENDER,
        producer_seq: TRACE_V2_MAX_JSON_SAFE_INTEGER,
    };
    edge.context_flags = 0x1f;
    edge.scene_revision = TRACE_V2_MAX_JSON_SAFE_INTEGER;
    edge.viewport_revision = TRACE_V2_MAX_JSON_SAFE_INTEGER - 1;
    edge.input_seq = TRACE_V2_MAX_JSON_SAFE_INTEGER - 2;
    edge.gesture_seq = TRACE_V2_MAX_JSON_SAFE_INTEGER - 3;
    edge.scenario_step_seq = TRACE_V2_MAX_JSON_SAFE_INTEGER - 4;
    edge.duration_us = u32::MAX;
    edge.count = u32::MAX;
    edge.byte_delta = i64::MIN;
    edge.sample_count = 2;
    edge.samples[0] = NumericSample {
        subject_id: TRACE_V2_MAX_JSON_SAFE_INTEGER,
        score: i64::MIN,
    };
    edge.samples[1] = NumericSample {
        subject_id: 1,
        score: i64::MAX,
    };
    edge.sample_total = u32::MAX;
    edge.sample_digest = u64::MAX;
    let first = TraceBatch::encode(&[edge]).unwrap();
    assert_eq!(first.decode().unwrap(), vec![edge]);

    let simple = batch(11);

    let mut invalid_magic = simple.as_bytes().to_vec();
    invalid_magic[0..4].copy_from_slice(&(TRACE_V2_MAGIC ^ 1).to_le_bytes());
    assert_eq!(
        TraceBatch::from_bytes(invalid_magic).unwrap_err(),
        TraceBatchError::InvalidMagic
    );

    let mut unknown_version = simple.as_bytes().to_vec();
    unknown_version[4..6].copy_from_slice(&999u16.to_le_bytes());
    assert_eq!(
        TraceBatch::from_bytes(unknown_version).unwrap_err(),
        TraceBatchError::UnknownMajorVersion
    );

    let mut invalid_width = simple.as_bytes().to_vec();
    invalid_width[6..8].copy_from_slice(&1u16.to_le_bytes());
    assert_eq!(
        TraceBatch::from_bytes(invalid_width).unwrap_err(),
        TraceBatchError::InvalidRecordSize
    );

    let truncated = simple.as_bytes()[..simple.byte_len() - 1].to_vec();
    assert_eq!(
        TraceBatch::from_bytes(truncated).unwrap_err(),
        TraceBatchError::Truncated
    );

    let mut unsafe_identity = simple.as_bytes().to_vec();
    let producer_seq_offset = TraceBatch::HEADER_BYTES + 2;
    unsafe_identity[producer_seq_offset..producer_seq_offset + 8]
        .copy_from_slice(&(9_007_199_254_740_992u64).to_le_bytes());
    assert_eq!(
        TraceBatch::from_bytes(unsafe_identity).unwrap_err(),
        TraceBatchError::UnsafeIdentity
    );

    let mut unsafe_native_frame = simple.as_bytes().to_vec();
    unsafe_native_frame[TraceBatch::HEADER_BYTES + 40..TraceBatch::HEADER_BYTES + 48]
        .copy_from_slice(&(TRACE_V2_MAX_JSON_SAFE_INTEGER + 1).to_le_bytes());
    assert_eq!(
        TraceBatch::from_bytes(unsafe_native_frame).unwrap_err(),
        TraceBatchError::UnsafeIdentity
    );

    let mut trailing = simple.as_bytes().to_vec();
    trailing.push(0);
    assert_eq!(
        TraceBatch::from_bytes(trailing).unwrap_err(),
        TraceBatchError::TrailingBytes
    );

    let mut invalid_length = simple.as_bytes().to_vec();
    invalid_length[12..16].copy_from_slice(&1u32.to_le_bytes());
    assert_eq!(
        TraceBatch::from_bytes(invalid_length).unwrap_err(),
        TraceBatchError::InvalidLength
    );

    let mut invalid_count = simple.as_bytes().to_vec();
    invalid_count[8..12].copy_from_slice(&u32::MAX.to_le_bytes());
    assert_eq!(
        TraceBatch::from_bytes(invalid_count).unwrap_err(),
        TraceBatchError::InvalidCount
    );

    let record = TraceBatch::HEADER_BYTES;
    for offset in [18usize, 20, 24, 26, 28, 30] {
        let mut invalid = simple.as_bytes().to_vec();
        invalid[record + offset..record + offset + 2].copy_from_slice(&u16::MAX.to_le_bytes());
        assert_eq!(
            TraceBatch::from_bytes(invalid).unwrap_err(),
            TraceBatchError::InvalidDiscriminant
        );
    }

    let mut invalid_causes = simple.as_bytes().to_vec();
    invalid_causes[record + 48] = (TRACE_V2_MAX_CAUSE_REFS + 1) as u8;
    assert_eq!(
        TraceBatch::from_bytes(invalid_causes).unwrap_err(),
        TraceBatchError::InvalidCauseCount
    );

    let mut invalid_samples = simple.as_bytes().to_vec();
    invalid_samples[record + 186] = (TRACE_V2_MAX_SUBJECT_SAMPLES + 1) as u8;
    assert_eq!(
        TraceBatch::from_bytes(invalid_samples).unwrap_err(),
        TraceBatchError::InvalidSampleCount
    );

    let mut hidden_cause = simple.as_bytes().to_vec();
    hidden_cause[record + 49..record + 51].copy_from_slice(&TRACE_PRODUCER_TS.to_le_bytes());
    hidden_cause[record + 51..record + 59].copy_from_slice(&1u64.to_le_bytes());
    assert_eq!(
        TraceBatch::from_bytes(hidden_cause).unwrap_err(),
        TraceBatchError::InvalidCauseCount
    );

    let mut hidden_sample = simple.as_bytes().to_vec();
    hidden_sample[record + 187..record + 195].copy_from_slice(&1u64.to_le_bytes());
    assert_eq!(
        TraceBatch::from_bytes(hidden_sample).unwrap_err(),
        TraceBatchError::InvalidSampleCount
    );

    let mut noncanonical_context = simple.as_bytes().to_vec();
    noncanonical_context[record + 130..record + 138].copy_from_slice(&1u64.to_le_bytes());
    assert_eq!(
        TraceBatch::from_bytes(noncanonical_context).unwrap_err(),
        TraceBatchError::InvalidContext
    );

    let mut unknown_context_flag = simple.as_bytes().to_vec();
    unknown_context_flag[record + 129] = 0x80;
    assert_eq!(
        TraceBatch::from_bytes(unknown_context_flag).unwrap_err(),
        TraceBatchError::InvalidContext
    );
}
