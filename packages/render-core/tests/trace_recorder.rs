use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use proptest::prelude::*;
use render_core::trace::generated_schema_v2::{
    TRACE_PRIORITY_CORRECTNESS, TRACE_PRIORITY_HEALTH, TRACE_PRIORITY_PERFORMANCE,
    TRACE_REASON_DEADLINE_MISS, TRACE_RECORD_KIND_CANVAS_EVENT, TRACE_RECORD_KIND_FRAME_SUMMARY,
    TRACE_RECORD_KIND_PROFILER_HEALTH,
};
use render_core::trace::{
    NativeTraceRecorder, TraceClock, TraceMode, TraceRecord, TraceRecorderConfig,
};

const MIB: usize = 1024 * 1024;

#[derive(Default)]
struct TestClock(AtomicU64);

impl TestClock {
    fn set(&self, now_ms: u64) {
        self.0.store(now_ms, Ordering::Relaxed);
    }
}

impl TraceClock for TestClock {
    fn now_ms(&self) -> u64 {
        self.0.load(Ordering::Relaxed)
    }
}

fn record(kind: u16, priority: u16, scope: u16) -> TraceRecord {
    TraceRecord::new(kind, priority, scope)
}

fn harness(config: TraceRecorderConfig) -> (NativeTraceRecorder, Arc<TestClock>) {
    let clock = Arc::new(TestClock::default());
    let recorder = NativeTraceRecorder::with_clock(config, clock.clone());
    (recorder, clock)
}

#[test]
fn native_defaults_are_two_seconds_and_sixteen_mibibytes() {
    let config = TraceRecorderConfig::default();
    assert_eq!(config.light_max_age_ms, 2_000);
    assert_eq!(config.light_max_bytes, 16 * MIB);
    assert_eq!(config.post_trigger_ms, 1_000);
    assert_eq!(config.max_incident_duration_ms, 5_000);
}

#[test]
fn age_equality_is_retained_and_normal_expiry_is_not_a_drop() {
    let (mut recorder, clock) = harness(TraceRecorderConfig::default());
    assert_eq!(
        recorder
            .record(record(
                TRACE_RECORD_KIND_FRAME_SUMMARY,
                TRACE_PRIORITY_PERFORMANCE,
                7
            ))
            .unwrap()
            .producer_seq,
        1
    );

    clock.set(2_000);
    assert_eq!(recorder.snapshot().records.len(), 1);
    clock.set(2_001);
    assert!(recorder.snapshot().records.is_empty());
    assert_eq!(recorder.loss_count(TRACE_PRIORITY_PERFORMANCE, 7), 0);
}

#[test]
fn byte_pressure_preserves_priority_and_accounts_exact_scope_loss() {
    let bytes = TraceRecord::native_bytes();
    let (mut recorder, _) = harness(TraceRecorderConfig {
        light_max_bytes: bytes * 2,
        ..TraceRecorderConfig::default()
    });
    recorder.record(record(
        TRACE_RECORD_KIND_PROFILER_HEALTH,
        TRACE_PRIORITY_HEALTH,
        1,
    ));
    recorder.record(record(
        TRACE_RECORD_KIND_CANVAS_EVENT,
        TRACE_PRIORITY_PERFORMANCE,
        2,
    ));

    let admitted = recorder.record(record(
        TRACE_RECORD_KIND_FRAME_SUMMARY,
        TRACE_PRIORITY_CORRECTNESS,
        3,
    ));
    assert_eq!(admitted.unwrap().producer_seq, 3);
    let snapshot = recorder.snapshot();
    assert_eq!(
        snapshot
            .records
            .iter()
            .map(|r| r.scope_id)
            .collect::<Vec<_>>(),
        vec![1, 3]
    );
    assert_eq!(snapshot.retained_bytes, bytes * 2);
    assert_eq!(recorder.loss_count(TRACE_PRIORITY_PERFORMANCE, 2), 1);
    assert_eq!(recorder.loss_count(TRACE_PRIORITY_HEALTH, 1), 0);
}

#[test]
fn rejected_or_oversized_records_do_not_consume_sequence_numbers() {
    let bytes = TraceRecord::native_bytes();
    let (mut recorder, _) = harness(TraceRecorderConfig {
        light_max_bytes: bytes,
        ..TraceRecorderConfig::default()
    });
    assert_eq!(
        recorder
            .record(record(
                TRACE_RECORD_KIND_PROFILER_HEALTH,
                TRACE_PRIORITY_HEALTH,
                1
            ))
            .unwrap()
            .producer_seq,
        1
    );
    assert!(recorder
        .record(record(
            TRACE_RECORD_KIND_CANVAS_EVENT,
            TRACE_PRIORITY_PERFORMANCE,
            2
        ))
        .is_none());
    assert_eq!(recorder.loss_count(TRACE_PRIORITY_PERFORMANCE, 2), 1);

    let drained = recorder.take_prefix(bytes);
    assert_eq!(drained.len(), 1);
    assert_eq!(
        recorder
            .record(record(
                TRACE_RECORD_KIND_FRAME_SUMMARY,
                TRACE_PRIORITY_PERFORMANCE,
                3
            ))
            .unwrap()
            .producer_seq,
        2
    );

    let (mut oversized, _) = harness(TraceRecorderConfig {
        light_max_bytes: bytes - 1,
        ..TraceRecorderConfig::default()
    });
    assert!(oversized
        .record(record(
            TRACE_RECORD_KIND_FRAME_SUMMARY,
            TRACE_PRIORITY_PERFORMANCE,
            9
        ))
        .is_none());
    assert_eq!(oversized.next_producer_seq(), 1);
    assert_eq!(oversized.loss_count(TRACE_PRIORITY_PERFORMANCE, 9), 1);
}

#[test]
fn trigger_keeps_pre_window_and_captures_exact_post_window() {
    let (mut recorder, clock) = harness(TraceRecorderConfig::default());
    recorder.record(record(
        TRACE_RECORD_KIND_FRAME_SUMMARY,
        TRACE_PRIORITY_PERFORMANCE,
        1,
    ));
    clock.set(500);
    let incident = recorder.trigger(TRACE_REASON_DEADLINE_MISS, 2).unwrap();
    assert_eq!(recorder.mode(), TraceMode::Deep);
    clock.set(1_499);
    recorder.record(record(
        TRACE_RECORD_KIND_CANVAS_EVENT,
        TRACE_PRIORITY_PERFORMANCE,
        3,
    ));
    assert_eq!(recorder.mode(), TraceMode::Deep);
    clock.set(1_500);
    assert_eq!(recorder.mode(), TraceMode::Light);
    recorder.record(record(
        TRACE_RECORD_KIND_FRAME_SUMMARY,
        TRACE_PRIORITY_PERFORMANCE,
        4,
    ));
    let snapshot = recorder.snapshot();
    assert!(snapshot.records.iter().any(|r| r.scope_id == 1));
    assert!(snapshot.records.iter().any(|r| r.incident_id == incident));
    assert_eq!(
        snapshot
            .records
            .iter()
            .find(|record| record.scope_id == 4)
            .unwrap()
            .incident_id,
        0
    );
}

#[test]
fn repeated_triggers_extend_but_never_past_five_seconds_from_start() {
    let (mut recorder, clock) = harness(TraceRecorderConfig::default());
    let incident = recorder.trigger(TRACE_REASON_DEADLINE_MISS, 1).unwrap();
    for now in [900, 1_800, 2_700, 3_600, 4_500] {
        clock.set(now);
        assert_eq!(
            recorder.trigger(TRACE_REASON_DEADLINE_MISS, 1),
            Some(incident)
        );
    }
    clock.set(4_999);
    assert_eq!(recorder.mode(), TraceMode::Deep);
    clock.set(5_000);
    assert_eq!(recorder.mode(), TraceMode::Light);
}

#[test]
fn warmed_light_summary_path_does_not_grow_backing_storage() {
    let bytes = TraceRecord::native_bytes();
    let (mut recorder, clock) = harness(TraceRecorderConfig {
        light_max_bytes: bytes * 8,
        ..TraceRecorderConfig::default()
    });
    recorder.record_frame_summary(1, 1, 16_000, 4, 2);
    let warm = recorder.allocation_seam();
    for frame in 2..=128 {
        clock.set(frame);
        recorder.record_frame_summary(1, frame, 16_000, 4, 2);
    }
    let after = recorder.allocation_seam();
    assert_eq!(
        after.backing_capacity_records,
        warm.backing_capacity_records
    );
    assert_eq!(after.growth_count, warm.growth_count);
}

#[derive(Clone, Debug)]
enum Op {
    Record { priority: u16, scope: u16 },
    Advance(u16),
    Trigger,
}

fn op_strategy() -> impl Strategy<Value = Op> {
    prop_oneof![
        (1u16..=3, 0u16..=31).prop_map(|(priority, scope)| Op::Record { priority, scope }),
        (0u16..=500).prop_map(Op::Advance),
        Just(Op::Trigger),
    ]
}

fn refresh_model(
    now: u64,
    deep_until: u64,
    deep: &mut bool,
    completed_incident_len: &mut usize,
    record_len: usize,
) {
    if *deep && now >= deep_until {
        *deep = false;
        *completed_incident_len = record_len;
    }
}

fn expire_model(
    records: &mut Vec<(u64, u16, u16, u64)>,
    current: u64,
    deep: bool,
    completed_incident_len: usize,
) {
    if deep {
        return;
    }
    let expired = records
        .iter()
        .skip(completed_incident_len)
        .take_while(|record| current.saturating_sub(record.3) > 2_000)
        .count();
    records.drain(completed_incident_len..completed_incident_len + expired);
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 128, ..ProptestConfig::default() })]

    #[test]
    fn randomized_operations_preserve_bounds_order_sequence_and_loss_parity(
        ops in prop::collection::vec(op_strategy(), 0..=64)
    ) {
        let bytes = TraceRecord::native_bytes();
        let config = TraceRecorderConfig {
            light_max_bytes: bytes * 4,
            incident_max_bytes: bytes * 4,
            ..TraceRecorderConfig::default()
        };
        let (mut recorder, clock) = harness(config);
        let mut now = 0u64;
        let mut model_records: Vec<(u64, u16, u16, u64)> = Vec::new();
        let mut model_next_seq = 1u64;
        let mut model_incident = false;
        let mut model_deep = false;
        let mut model_incident_started = 0u64;
        let mut model_deep_until = 0u64;
        let mut model_completed_incident_len = 0usize;
        let mut model_losses = [[0u64; 32]; 3];

        for op in ops {
            refresh_model(now, model_deep_until, &mut model_deep, &mut model_completed_incident_len, model_records.len());
            match op {
                Op::Record { priority, scope } => {
                    expire_model(&mut model_records, now, model_deep, model_completed_incident_len);
                    let result = recorder.record(record(TRACE_RECORD_KIND_CANVAS_EVENT, priority, scope));
                    let segment_start = if model_deep { 0 } else { model_completed_incident_len };
                    let candidate = model_records.iter().enumerate().skip(segment_start)
                        .filter(|(_, retained)| retained.1 <= priority)
                        .min_by_key(|(_, retained)| retained.1)
                        .map(|(index, _)| index);
                    let admitted = if model_records.len().saturating_sub(segment_start) < 4 {
                        true
                    } else if let Some(index) = candidate {
                        let evicted = model_records.remove(index);
                        model_losses[(evicted.1 - 1) as usize][evicted.2 as usize] += 1;
                        true
                    } else {
                        model_losses[(priority - 1) as usize][scope as usize] += 1;
                        false
                    };
                    if admitted {
                        prop_assert_eq!(result.unwrap().producer_seq, model_next_seq);
                        model_records.push((model_next_seq, priority, scope, now));
                        model_next_seq += 1;
                    } else {
                        prop_assert!(result.is_none());
                    }
                }
                Op::Advance(delta) => { now += u64::from(delta); clock.set(now); }
                Op::Trigger => {
                    let result = recorder.trigger(TRACE_REASON_DEADLINE_MISS, 30);
                    if !model_incident {
                        expire_model(&mut model_records, now, model_deep, model_completed_incident_len);
                        model_incident = true;
                        model_deep = true;
                        model_incident_started = now;
                        model_deep_until = now + 1_000;
                        model_completed_incident_len = 0;
                        if model_records.len() == 4 {
                            let index = model_records.iter().enumerate()
                                .min_by_key(|(_, retained)| retained.1)
                                .map(|(index, _)| index).unwrap();
                            let evicted = model_records.remove(index);
                            model_losses[(evicted.1 - 1) as usize][evicted.2 as usize] += 1;
                        }
                        model_records.push((model_next_seq, TRACE_PRIORITY_HEALTH, 30, now));
                        model_next_seq += 1;
                    } else if model_deep {
                        model_deep_until = (now + 1_000).min(model_incident_started + 5_000);
                    }
                    prop_assert!(result.is_some());
                }
            }
            let snapshot = recorder.snapshot();
            refresh_model(now, model_deep_until, &mut model_deep, &mut model_completed_incident_len, model_records.len());
            prop_assert!(snapshot.retained_bytes <= snapshot.active_max_bytes);
            prop_assert!(snapshot.records.windows(2).all(|pair| pair[0].producer_seq < pair[1].producer_seq));
            expire_model(&mut model_records, now, model_deep, model_completed_incident_len);
            prop_assert!(snapshot.records.iter().filter(|record| record.incident_id == 0).all(|record| now.saturating_sub(record.monotonic_ms) <= 2_000));
            let actual = snapshot.records.iter()
                .map(|record| (record.producer_seq, record.priority_id, record.scope_id, record.monotonic_ms))
                .collect::<Vec<_>>();
            prop_assert_eq!(actual, model_records.clone());
            prop_assert_eq!(recorder.next_producer_seq(), model_next_seq);
            for priority in 1u16..=3 {
                for scope in 0u16..=31 {
                    prop_assert_eq!(recorder.loss_count(priority, scope), model_losses[(priority - 1) as usize][scope as usize]);
                }
            }
        }
    }
}
