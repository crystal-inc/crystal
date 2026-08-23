use std::sync::Arc;

use render_core::trace::generated_schema_v2::{
    TRACE_PRIORITY_PERFORMANCE, TRACE_RECORD_KIND_FRAME_SUMMARY,
};
use render_core::trace::{
    DrainTraceSink, NativeTraceRuntime, TraceBatch, TraceBatchError, TraceRecord,
    TraceRecorderConfig, TraceSink, TraceSinkStatus,
};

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
fn native_batch_round_trips_and_decoder_rejects_malformed_blocks() {
    let first = batch(11);
    let decoded = first.decode().unwrap();
    assert_eq!(decoded.len(), 1);
    assert_eq!(decoded[0].scope_id, 11);

    let mut unknown_version = first.as_bytes().to_vec();
    unknown_version[4..6].copy_from_slice(&999u16.to_le_bytes());
    assert_eq!(
        TraceBatch::from_bytes(unknown_version).unwrap_err(),
        TraceBatchError::UnknownMajorVersion
    );

    let truncated = first.as_bytes()[..first.byte_len() - 1].to_vec();
    assert_eq!(
        TraceBatch::from_bytes(truncated).unwrap_err(),
        TraceBatchError::Truncated
    );

    let mut unsafe_identity = first.as_bytes().to_vec();
    let producer_seq_offset = TraceBatch::HEADER_BYTES + 2;
    unsafe_identity[producer_seq_offset..producer_seq_offset + 8]
        .copy_from_slice(&(9_007_199_254_740_992u64).to_le_bytes());
    assert_eq!(
        TraceBatch::from_bytes(unsafe_identity).unwrap_err(),
        TraceBatchError::UnsafeIdentity
    );

    let mut trailing = first.as_bytes().to_vec();
    trailing.push(0);
    assert_eq!(
        TraceBatch::from_bytes(trailing).unwrap_err(),
        TraceBatchError::TrailingBytes
    );

    let mut invalid_length = first.as_bytes().to_vec();
    invalid_length[12..16].copy_from_slice(&1u32.to_le_bytes());
    assert_eq!(
        TraceBatch::from_bytes(invalid_length).unwrap_err(),
        TraceBatchError::InvalidLength
    );

    let mut invalid_count = first.as_bytes().to_vec();
    invalid_count[8..12].copy_from_slice(&u32::MAX.to_le_bytes());
    assert_eq!(
        TraceBatch::from_bytes(invalid_count).unwrap_err(),
        TraceBatchError::InvalidCount
    );
}
