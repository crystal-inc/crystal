use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use render_core::trace::generated_schema_v2::{
    TRACE_ACTION_VERIFY, TRACE_PRIORITY_HEALTH, TRACE_PRIORITY_PERFORMANCE,
    TRACE_PRODUCER_NATIVE_RENDER, TRACE_PRODUCER_TS, TRACE_REASON_DEADLINE_MISS,
    TRACE_REASON_UNSUPPORTED_CAPABILITY, TRACE_RECORD_KIND_FRAME_SUMMARY,
    TRACE_RECORD_KIND_INCIDENT_START, TRACE_SITE_CATALOG, TRACE_SUBJECT_PROFILER, TRACE_V2_MAGIC,
    TRACE_V2_MAX_CAUSE_REFS, TRACE_V2_MAX_JSON_SAFE_INTEGER, TRACE_V2_MAX_SUBJECT_SAMPLES,
};
use render_core::trace::{
    DrainTraceSink, NativeTraceRuntime, NumericSample, TraceBatch, TraceBatchError, TraceClock,
    TraceRecord, TraceRecorderConfig, TraceRef, TraceSink, TraceSinkStatus,
};

#[derive(Default)]
struct TestClock(AtomicU64);

impl TraceClock for TestClock {
    fn now_ms(&self) -> u64 {
        self.0.load(Ordering::Relaxed)
    }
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
    runtime.record(TraceRecord::new(
        TRACE_RECORD_KIND_FRAME_SUMMARY,
        TRACE_PRIORITY_PERFORMANCE,
        8,
    ));
    assert_eq!(runtime.drain_point(4096), TraceSinkStatus::Closed);
    assert_eq!(runtime.snapshot().records.len(), 1);
    assert_eq!(runtime.sink_losses().closed, 1);
    assert_eq!(runtime.sink_loss_count(TRACE_PRIORITY_PERFORMANCE, 8), 1);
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
fn concurrent_control_publication_never_tears_reason_scope_pairs() {
    let bytes = TraceRecord::native_bytes();
    for _ in 0..256 {
        let mut runtime = NativeTraceRuntime::new(
            TraceRecorderConfig {
                light_max_bytes: bytes * 2,
                incident_max_bytes: bytes * 2,
                ..TraceRecorderConfig::default()
            },
            Arc::new(DrainTraceSink::new(1, 4096)),
        );
        let first = runtime.control();
        let second = first.clone();
        let left =
            std::thread::spawn(move || first.request_trigger(TRACE_REASON_DEADLINE_MISS, 101));
        let right = std::thread::spawn(move || {
            second.request_trigger(TRACE_REASON_UNSUPPORTED_CAPABILITY, 202)
        });
        left.join().unwrap();
        right.join().unwrap();

        runtime.record(TraceRecord::new(
            TRACE_RECORD_KIND_FRAME_SUMMARY,
            TRACE_PRIORITY_PERFORMANCE,
            1,
        ));
        let marker = runtime
            .snapshot()
            .records
            .into_iter()
            .find(|record| record.record_kind_id == TRACE_RECORD_KIND_INCIDENT_START)
            .unwrap();
        assert!(matches!(
            (marker.reason_id, marker.scope_id),
            (TRACE_REASON_DEADLINE_MISS, 101) | (TRACE_REASON_UNSUPPORTED_CAPABILITY, 202)
        ));
    }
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
