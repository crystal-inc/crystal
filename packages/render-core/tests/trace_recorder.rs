use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use proptest::prelude::*;
use render_core::trace::generated_schema_v2::{
    TRACE_LOSS_SOURCE_NATIVE_RECORDER, TRACE_PRIORITY_CORRECTNESS, TRACE_PRIORITY_HEALTH,
    TRACE_PRIORITY_PERFORMANCE, TRACE_REASON_DEADLINE_MISS, TRACE_RECORD_KIND_CANVAS_EVENT,
    TRACE_RECORD_KIND_FRAME_SUMMARY, TRACE_RECORD_KIND_PROFILER_HEALTH,
    TRACE_RECORD_KIND_TRACE_CAPABILITIES, TRACE_V2_MAX_JSON_SAFE_INTEGER,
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
fn restored_native_recorder_advertises_its_exact_non_one_sequence_base_first() {
    // This catches hard-coding sequenceBase=1 or admitting a data record before
    // the producer-2 capability after restoring recorder state.
    let (mut recorder, _) = harness(TraceRecorderConfig {
        initial_producer_seq: 41,
        ..TraceRecorderConfig::default()
    });

    let initial = recorder.snapshot();
    assert_eq!(initial.records.len(), 1);
    assert_eq!(
        initial.records[0].record_kind_id,
        TRACE_RECORD_KIND_TRACE_CAPABILITIES
    );
    assert_eq!(initial.records[0].producer_seq, 41);
    assert_eq!(
        recorder
            .record(record(
                TRACE_RECORD_KIND_FRAME_SUMMARY,
                TRACE_PRIORITY_PERFORMANCE,
                7,
            ))
            .unwrap()
            .producer_seq,
        42,
    );
}

#[test]
fn recorder_rejection_is_carried_to_stop_without_claiming_a_health_report() {
    // This catches replacing recorder loss with an aggregate or advancing its
    // reported total before the retryable records-dropped fact is accepted.
    let bytes = TraceRecord::native_bytes();
    let (mut recorder, _) = harness(TraceRecorderConfig {
        light_max_bytes: bytes,
        ..TraceRecorderConfig::default()
    });
    recorder.record(record(
        TRACE_RECORD_KIND_PROFILER_HEALTH,
        TRACE_PRIORITY_HEALTH,
        1,
    ));
    assert!(recorder
        .record(record(
            TRACE_RECORD_KIND_FRAME_SUMMARY,
            TRACE_PRIORITY_PERFORMANCE,
            71,
        ))
        .is_none());

    assert_eq!(
        recorder.losses_for_stop(),
        vec![(TRACE_LOSS_SOURCE_NATIVE_RECORDER, 1, 0)],
    );
}

#[test]
fn native_defaults_are_two_seconds_and_sixteen_mibibytes() {
    let config = TraceRecorderConfig::default();
    assert_eq!(config.light_max_age_ms, 2_000);
    assert_eq!(config.light_max_bytes, 16 * MIB);
    assert_eq!(config.incident_max_bytes, 32 * MIB);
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
        2
    );

    clock.set(2_000);
    assert_eq!(recorder.snapshot().records.len(), 2);
    clock.set(2_001);
    assert_eq!(recorder.snapshot().records.len(), 1);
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
    assert_eq!(admitted.unwrap().producer_seq, 4);
    let snapshot = recorder.snapshot();
    assert_eq!(
        snapshot
            .records
            .iter()
            .filter(|r| r.record_kind_id != TRACE_RECORD_KIND_TRACE_CAPABILITIES)
            .map(|r| r.scope_id)
            .collect::<Vec<_>>(),
        vec![1, 3]
    );
    assert_eq!(snapshot.retained_bytes, bytes * 2);
    assert_eq!(recorder.loss_count(TRACE_PRIORITY_PERFORMANCE, 2), 1);
    assert_eq!(recorder.loss_count(TRACE_PRIORITY_HEALTH, 1), 0);
}

#[test]
fn full_ring_rejects_equal_priority_in_every_lane_without_consuming_sequence() {
    for priority in [
        TRACE_PRIORITY_PERFORMANCE,
        TRACE_PRIORITY_CORRECTNESS,
        TRACE_PRIORITY_HEALTH,
    ] {
        let bytes = TraceRecord::native_bytes();
        let (mut recorder, _) = harness(TraceRecorderConfig {
            light_max_bytes: bytes,
            incident_max_bytes: bytes,
            ..TraceRecorderConfig::default()
        });
        assert_eq!(
            recorder
                .record(record(TRACE_RECORD_KIND_CANVAS_EVENT, priority, 10))
                .unwrap()
                .producer_seq,
            2
        );

        assert!(recorder
            .record(record(TRACE_RECORD_KIND_CANVAS_EVENT, priority, 11))
            .is_none());
        assert_eq!(recorder.next_producer_seq(), 3);
        assert_eq!(recorder.loss_count(priority, 10), 0);
        assert_eq!(recorder.loss_count(priority, 11), 1);
        assert_eq!(
            recorder
                .snapshot()
                .records
                .iter()
                .filter(|record| record.record_kind_id != TRACE_RECORD_KIND_TRACE_CAPABILITIES)
                .map(|record| record.scope_id)
                .collect::<Vec<_>>(),
            vec![10]
        );
    }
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
        2
    );
    assert!(recorder
        .record(record(
            TRACE_RECORD_KIND_CANVAS_EVENT,
            TRACE_PRIORITY_PERFORMANCE,
            2
        ))
        .is_none());
    assert_eq!(recorder.loss_count(TRACE_PRIORITY_PERFORMANCE, 2), 1);

    let drained = recorder.take_prefix(bytes * 2);
    assert_eq!(drained.len(), 2);
    assert_eq!(
        recorder
            .record(record(
                TRACE_RECORD_KIND_FRAME_SUMMARY,
                TRACE_PRIORITY_PERFORMANCE,
                3
            ))
            .unwrap()
            .producer_seq,
        3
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
    assert_eq!(oversized.next_producer_seq(), 2);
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
    recorder.record_frame_summary(1, 1, 101, 16_000, 4, 2);
    let first = recorder
        .snapshot()
        .records
        .into_iter()
        .find(|record| record.record_kind_id == TRACE_RECORD_KIND_FRAME_SUMMARY)
        .unwrap();
    assert_eq!(first.native_frame_id, 1);
    assert_eq!(first.scene_revision, 101);
    let warm = recorder.allocation_seam();
    for frame in 2..=128 {
        clock.set(frame);
        recorder.record_frame_summary(1, frame, 100 + frame, 16_000, 4, 2);
    }
    let after = recorder.allocation_seam();
    assert_eq!(
        after.backing_capacity_records,
        warm.backing_capacity_records
    );
    assert_eq!(after.growth_count, warm.growth_count);
}

#[test]
fn frame_summary_rejects_unsafe_native_frame_id_without_clamping_or_sequence_advance() {
    let bytes = TraceRecord::native_bytes();
    let (mut recorder, _) = harness(TraceRecorderConfig {
        light_max_bytes: bytes * 2,
        incident_max_bytes: bytes * 2,
        ..TraceRecorderConfig::default()
    });
    assert_eq!(
        recorder
            .record_frame_summary(50, TRACE_V2_MAX_JSON_SAFE_INTEGER, 1, 16_000, 4, 2,)
            .unwrap()
            .producer_seq,
        2
    );
    let retained = recorder.snapshot().records;

    assert!(recorder
        .record_frame_summary(51, TRACE_V2_MAX_JSON_SAFE_INTEGER + 1, 2, 16_000, 4, 2,)
        .is_none());
    assert_eq!(recorder.next_producer_seq(), 3);
    assert_eq!(recorder.loss_count(TRACE_PRIORITY_PERFORMANCE, 51), 1);
    assert_eq!(recorder.snapshot().records, retained);
}

#[test]
fn frame_summary_rejects_unsafe_scene_revision_without_clamping_or_sequence_advance() {
    let bytes = TraceRecord::native_bytes();
    let (mut recorder, _) = harness(TraceRecorderConfig {
        light_max_bytes: bytes * 2,
        incident_max_bytes: bytes * 2,
        ..TraceRecorderConfig::default()
    });
    assert_eq!(
        recorder
            .record_frame_summary(52, 1, TRACE_V2_MAX_JSON_SAFE_INTEGER, 16_000, 4, 2,)
            .unwrap()
            .producer_seq,
        2
    );
    let retained = recorder.snapshot().records;

    assert!(recorder
        .record_frame_summary(53, 2, TRACE_V2_MAX_JSON_SAFE_INTEGER + 1, 16_000, 4, 2,)
        .is_none());
    assert_eq!(recorder.next_producer_seq(), 3);
    assert_eq!(recorder.loss_count(TRACE_PRIORITY_PERFORMANCE, 53), 1);
    assert_eq!(recorder.snapshot().records, retained);
}

#[test]
fn full_capacity_admission_touches_bounded_slots_and_never_shifts_elements() {
    let bytes = TraceRecord::native_bytes();
    let mut touches = [0; 2];
    for (case, capacity) in [4usize, 64].into_iter().enumerate() {
        let (mut recorder, _) = harness(TraceRecorderConfig {
            light_max_bytes: bytes * capacity,
            incident_max_bytes: 0,
            ..TraceRecorderConfig::default()
        });
        for scope in 0..capacity {
            recorder.record(record(
                TRACE_RECORD_KIND_CANVAS_EVENT,
                TRACE_PRIORITY_PERFORMANCE,
                scope as u16,
            ));
        }
        let before = recorder.allocation_seam();

        recorder.record(record(
            TRACE_RECORD_KIND_PROFILER_HEALTH,
            TRACE_PRIORITY_HEALTH,
            100,
        ));
        let after = recorder.allocation_seam();
        touches[case] = after.last_admission_slot_touches;

        assert_eq!(after.backing_ptr, before.backing_ptr);
        assert_eq!(after.backing_len_records, before.backing_len_records);
        assert_eq!(
            after.backing_capacity_records,
            before.backing_capacity_records
        );
        assert_eq!(after.backing_len_records, capacity);
        assert_eq!(after.backing_capacity_records, capacity);
        assert!(after.last_admission_slot_touches <= 12, "{after:?}");
        assert_eq!(after.element_shift_count, 0);
        assert_eq!(after.growth_count, 0);
    }
    assert_eq!(touches[0], touches[1]);
}

#[test]
fn completed_incident_and_new_light_segment_use_preallocated_sum_capacity() {
    let bytes = TraceRecord::native_bytes();
    let (mut recorder, clock) = harness(TraceRecorderConfig {
        light_max_bytes: bytes * 2,
        incident_max_bytes: bytes * 3,
        ..TraceRecorderConfig::default()
    });
    recorder.trigger(TRACE_REASON_DEADLINE_MISS, 20).unwrap();
    recorder.record(record(
        TRACE_RECORD_KIND_CANVAS_EVENT,
        TRACE_PRIORITY_PERFORMANCE,
        21,
    ));
    recorder.record(record(
        TRACE_RECORD_KIND_CANVAS_EVENT,
        TRACE_PRIORITY_PERFORMANCE,
        22,
    ));
    clock.set(1_000);
    assert_eq!(recorder.mode(), TraceMode::Light);
    let completed = recorder.allocation_seam();

    recorder.record(record(
        TRACE_RECORD_KIND_FRAME_SUMMARY,
        TRACE_PRIORITY_PERFORMANCE,
        23,
    ));
    recorder.record(record(
        TRACE_RECORD_KIND_FRAME_SUMMARY,
        TRACE_PRIORITY_PERFORMANCE,
        24,
    ));
    let after = recorder.allocation_seam();
    assert_eq!(after.backing_capacity_records, 5);
    assert_eq!(
        after.backing_capacity_records,
        completed.backing_capacity_records
    );
    assert_eq!(after.growth_count, completed.growth_count);
    assert_eq!(after.element_shift_count, 0);
    assert_eq!(recorder.snapshot().records.len(), 6);
}

#[test]
fn a_second_incident_reuses_the_arena_after_completed_evidence_drains() {
    let bytes = TraceRecord::native_bytes();
    let (mut recorder, clock) = harness(TraceRecorderConfig {
        light_max_bytes: bytes * 2,
        incident_max_bytes: bytes * 3,
        ..TraceRecorderConfig::default()
    });
    let first = recorder.trigger(TRACE_REASON_DEADLINE_MISS, 30).unwrap();
    recorder.record(record(
        TRACE_RECORD_KIND_CANVAS_EVENT,
        TRACE_PRIORITY_PERFORMANCE,
        31,
    ));
    clock.set(1_000);
    assert_eq!(recorder.mode(), TraceMode::Light);
    let drained = recorder.take_prefix(usize::MAX);
    assert!(drained.iter().all(|record| {
        record.record_kind_id == TRACE_RECORD_KIND_TRACE_CAPABILITIES || record.incident_id == first
    }));

    recorder.record(record(
        TRACE_RECORD_KIND_FRAME_SUMMARY,
        TRACE_PRIORITY_PERFORMANCE,
        32,
    ));
    let capacity = recorder.allocation_seam().backing_capacity_records;
    let second = recorder.trigger(TRACE_REASON_DEADLINE_MISS, 33).unwrap();
    assert_ne!(second, first);
    let snapshot = recorder.snapshot();
    assert_eq!(
        snapshot
            .records
            .iter()
            .find(|record| record.scope_id == 32)
            .unwrap()
            .incident_id,
        second
    );
    assert_eq!(
        recorder.allocation_seam().backing_capacity_records,
        capacity
    );
    assert_eq!(recorder.allocation_seam().element_shift_count, 0);
}

#[test]
fn producer_sequence_exhaustion_rejects_and_counts_the_incoming_scope() {
    let bytes = TraceRecord::native_bytes();
    let (mut recorder, _) = harness(TraceRecorderConfig {
        light_max_bytes: bytes * 2,
        incident_max_bytes: bytes * 2,
        initial_producer_seq: TRACE_V2_MAX_JSON_SAFE_INTEGER - 1,
        ..TraceRecorderConfig::default()
    });
    assert_eq!(
        recorder
            .record(record(
                TRACE_RECORD_KIND_FRAME_SUMMARY,
                TRACE_PRIORITY_PERFORMANCE,
                40,
            ))
            .unwrap()
            .producer_seq,
        TRACE_V2_MAX_JSON_SAFE_INTEGER
    );
    assert!(recorder
        .record(record(
            TRACE_RECORD_KIND_FRAME_SUMMARY,
            TRACE_PRIORITY_CORRECTNESS,
            41,
        ))
        .is_none());
    assert_eq!(recorder.loss_count(TRACE_PRIORITY_CORRECTNESS, 41), 1);
}

#[test]
fn invalid_fixed_record_is_rejected_before_sequence_assignment() {
    let bytes = TraceRecord::native_bytes();
    let (mut recorder, _) = harness(TraceRecorderConfig {
        light_max_bytes: bytes * 2,
        incident_max_bytes: bytes * 2,
        ..TraceRecorderConfig::default()
    });
    let mut invalid = record(
        TRACE_RECORD_KIND_FRAME_SUMMARY,
        TRACE_PRIORITY_PERFORMANCE,
        42,
    );
    invalid.action_id = u16::MAX;

    assert!(recorder.record(invalid).is_none());
    assert_eq!(recorder.next_producer_seq(), 2);
    assert_eq!(recorder.loss_count(TRACE_PRIORITY_PERFORMANCE, 42), 1);
    assert_eq!(recorder.snapshot().records.len(), 1);
}

#[test]
fn unsafe_assigned_clock_value_is_rejected_before_admission() {
    let bytes = TraceRecord::native_bytes();
    let (mut recorder, clock) = harness(TraceRecorderConfig {
        light_max_bytes: bytes * 2,
        incident_max_bytes: bytes * 2,
        ..TraceRecorderConfig::default()
    });
    clock.set(TRACE_V2_MAX_JSON_SAFE_INTEGER + 1);

    assert!(recorder
        .record(record(
            TRACE_RECORD_KIND_FRAME_SUMMARY,
            TRACE_PRIORITY_PERFORMANCE,
            43,
        ))
        .is_none());
    assert_eq!(recorder.next_producer_seq(), 2);
    assert_eq!(recorder.loss_count(TRACE_PRIORITY_PERFORMANCE, 43), 1);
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

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct ModelRecord {
    seq: u64,
    priority: u16,
    scope: u16,
    time: u64,
    incident: u64,
}

/// Declarative reference model: completed evidence is immutable, while the
/// active segment is a four-record priority reservoir. Pressure selects the
/// oldest record in the lowest strictly-lower priority lane.
struct RecorderModel {
    completed: Vec<ModelRecord>,
    active: Vec<ModelRecord>,
    next_seq: u64,
    next_incident: u64,
    incident: Option<u64>,
    deep: bool,
    incident_started: u64,
    deep_until: u64,
    losses: [[u64; 32]; 3],
}

impl RecorderModel {
    fn new() -> Self {
        Self {
            completed: Vec::new(),
            active: Vec::new(),
            next_seq: 2,
            next_incident: 1,
            incident: None,
            deep: false,
            incident_started: 0,
            deep_until: 0,
            losses: [[0; 32]; 3],
        }
    }

    fn settle(&mut self, now: u64) {
        if self.deep && now >= self.deep_until {
            self.deep = false;
            self.completed.append(&mut self.active);
        }
    }

    fn expire_light(&mut self, now: u64) {
        if self.deep {
            return;
        }
        let retained_from = self
            .active
            .iter()
            .position(|record| now.saturating_sub(record.time) <= 2_000)
            .unwrap_or(self.active.len());
        self.active.drain(..retained_from);
    }

    fn count_loss(&mut self, priority: u16, scope: u16) {
        self.losses[(priority - 1) as usize][scope as usize] += 1;
    }

    fn admit(&mut self, priority: u16, scope: u16, now: u64, incident: u64) -> Option<u64> {
        if self.active.len() == 4 {
            let victim_priority = (TRACE_PRIORITY_PERFORMANCE..priority).find(|candidate| {
                self.active
                    .iter()
                    .any(|record| record.priority == *candidate)
            });
            let Some(victim_priority) = victim_priority else {
                self.count_loss(priority, scope);
                return None;
            };
            let victim = self
                .active
                .iter()
                .position(|record| record.priority == victim_priority)
                .unwrap();
            let evicted = self.active.remove(victim);
            self.count_loss(evicted.priority, evicted.scope);
        }
        let seq = self.next_seq;
        self.next_seq += 1;
        self.active.push(ModelRecord {
            seq,
            priority,
            scope,
            time: now,
            incident,
        });
        Some(seq)
    }

    fn record(&mut self, priority: u16, scope: u16, now: u64) -> Option<u64> {
        self.settle(now);
        self.expire_light(now);
        self.admit(
            priority,
            scope,
            now,
            self.incident.filter(|_| self.deep).unwrap_or(0),
        )
    }

    fn trigger(&mut self, now: u64) -> Option<u64> {
        self.settle(now);
        if let Some(incident) = self.incident {
            if self.deep {
                self.deep_until = (now + 1_000).min(self.incident_started + 5_000);
                return Some(incident);
            }
            self.count_loss(TRACE_PRIORITY_HEALTH, 30);
            return None;
        }
        self.expire_light(now);
        let incident = self.next_incident;
        let marker = self.admit(TRACE_PRIORITY_HEALTH, 30, now, incident)?;
        debug_assert_eq!(marker + 1, self.next_seq);
        for record in &mut self.active {
            record.incident = incident;
        }
        self.incident = Some(incident);
        self.next_incident += 1;
        self.deep = true;
        self.incident_started = now;
        self.deep_until = now + 1_000;
        Some(incident)
    }

    fn snapshot(&mut self, now: u64) -> Vec<ModelRecord> {
        self.settle(now);
        self.expire_light(now);
        self.completed.iter().chain(&self.active).copied().collect()
    }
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
        let mut model = RecorderModel::new();

        for op in ops {
            match op {
                Op::Record { priority, scope } => {
                    let result = recorder.record(record(TRACE_RECORD_KIND_CANVAS_EVENT, priority, scope));
                    prop_assert_eq!(result.map(|trace_ref| trace_ref.producer_seq), model.record(priority, scope, now));
                }
                Op::Advance(delta) => { now += u64::from(delta); clock.set(now); }
                Op::Trigger => {
                    let result = recorder.trigger(TRACE_REASON_DEADLINE_MISS, 30);
                    prop_assert_eq!(result, model.trigger(now));
                }
            }
            let snapshot = recorder.snapshot();
            let expected = model.snapshot(now);
            prop_assert!(snapshot.retained_bytes <= snapshot.active_max_bytes);
            prop_assert!(snapshot.records.iter().filter(|record| record.record_kind_id != TRACE_RECORD_KIND_TRACE_CAPABILITIES && record.incident_id == 0).count() * bytes <= config.light_max_bytes);
            prop_assert!(snapshot.records.windows(2).all(|pair| pair[0].producer_seq < pair[1].producer_seq));
            prop_assert!(snapshot.records.iter().filter(|record| record.record_kind_id != TRACE_RECORD_KIND_TRACE_CAPABILITIES && record.incident_id == 0).all(|record| now.saturating_sub(record.monotonic_ms) <= 2_000));
            let actual = snapshot.records.iter()
                .filter(|record| record.record_kind_id != TRACE_RECORD_KIND_TRACE_CAPABILITIES)
                .map(|record| ModelRecord { seq: record.producer_seq, priority: record.priority_id,
                    scope: record.scope_id, time: record.monotonic_ms, incident: record.incident_id })
                .collect::<Vec<_>>();
            prop_assert_eq!(actual, expected);
            prop_assert_eq!(recorder.next_producer_seq(), model.next_seq);
            let seam = recorder.allocation_seam();
            prop_assert_eq!(seam.backing_capacity_records, 8);
            prop_assert_eq!(seam.growth_count, 0);
            prop_assert_eq!(seam.element_shift_count, 0);
            prop_assert!(seam.last_admission_slot_touches <= 40, "{seam:?}");
            for priority in 1u16..=3 {
                for scope in 0u16..=31 {
                    prop_assert_eq!(recorder.loss_count(priority, scope), model.losses[(priority - 1) as usize][scope as usize]);
                }
            }
        }
    }
}
