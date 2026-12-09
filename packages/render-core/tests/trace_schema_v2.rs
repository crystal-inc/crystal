use std::collections::BTreeSet;

use render_core::trace::generated_schema_v2::{
    decode_compact_frame_context_v2, decode_trace_fixture, encode_compact_frame_context_v2,
    encode_trace_fixture, CompactFrameContextError, CompactFrameContextV2, TraceFixtureError,
    TraceRefV2, TRACE_ACTIONS, TRACE_CLOCK_DISPLAY_PRESENT, TRACE_CLOCK_IDS, TRACE_CLOCK_METAL_GPU,
    TRACE_CLOCK_PERFORMANCE_NOW, TRACE_CLOCK_RUST_INSTANT, TRACE_LOSS_SOURCE_CAUSAL_OVERFLOW,
    TRACE_LOSS_SOURCE_NATIVE_RECORDER, TRACE_LOSS_SOURCE_NATIVE_RUNTIME,
    TRACE_LOSS_SOURCE_SESSION_WRITER, TRACE_LOSS_SOURCE_TS_PENDING_QUEUE,
    TRACE_PROBE_GPU_TIMESTAMPS, TRACE_PROBE_IDS, TRACE_PROBE_INPUT_TO_PRESENT,
    TRACE_PROBE_NATIVE_CPU, TRACE_PROBE_PIXEL_VERIFICATION, TRACE_PROBE_PRESENT, TRACE_PROBE_QUEUE,
    TRACE_PROBE_TS_ROUTING, TRACE_REASONS, TRACE_RECORD_KINDS, TRACE_SUBJECTS,
    TRACE_V2_ROUND_TRIP_FIXTURE,
};

const VERSION_OFFSET: usize = 4;
const FIRST_PRODUCER_SEQUENCE_OFFSET: usize = 10;
const FIRST_CAUSE_COUNT_OFFSET: usize = 28;

#[test]
fn generated_qualification_ids_are_additive_and_stable() {
    assert_eq!(TRACE_PROBE_TS_ROUTING, 1);
    assert_eq!(TRACE_PROBE_NATIVE_CPU, 2);
    assert_eq!(TRACE_PROBE_GPU_TIMESTAMPS, 3);
    assert_eq!(TRACE_PROBE_QUEUE, 4);
    assert_eq!(TRACE_PROBE_PRESENT, 5);
    assert_eq!(TRACE_PROBE_PIXEL_VERIFICATION, 6);
    assert_eq!(TRACE_PROBE_INPUT_TO_PRESENT, 7);
    assert_eq!(TRACE_CLOCK_PERFORMANCE_NOW, 1);
    assert_eq!(TRACE_CLOCK_RUST_INSTANT, 2);
    assert_eq!(TRACE_CLOCK_METAL_GPU, 3);
    assert_eq!(TRACE_CLOCK_DISPLAY_PRESENT, 4);
    assert_eq!(TRACE_LOSS_SOURCE_TS_PENDING_QUEUE, 1);
    assert_eq!(TRACE_LOSS_SOURCE_NATIVE_RECORDER, 2);
    assert_eq!(TRACE_LOSS_SOURCE_NATIVE_RUNTIME, 3);
    assert_eq!(TRACE_LOSS_SOURCE_CAUSAL_OVERFLOW, 4);
    assert_eq!(TRACE_LOSS_SOURCE_SESSION_WRITER, 5);
}

#[test]
fn generated_rust_vocabularies_preserve_canonical_schema_order() {
    assert_eq!(TRACE_PROBE_IDS, &[1, 2, 3, 4, 5, 6, 7]);
    assert_eq!(TRACE_CLOCK_IDS, &[1, 2, 3, 4]);
    assert_eq!(
        TRACE_RECORD_KINDS,
        &[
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
        TRACE_ACTIONS,
        &[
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
            "verify"
        ],
    );
    assert_eq!(
        TRACE_SUBJECTS,
        &[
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
            "profiler"
        ],
    );
    assert_eq!(
        TRACE_REASONS,
        &[
            "manual",
            "deadline-miss",
            "queue-coalesced",
            "heartbeat-missing",
            "broken-causal-lineage",
            "records-dropped",
            "sink-degraded",
            "unsupported-capability"
        ],
    );
}

#[test]
fn compact_frame_context_matches_the_fixed_all_fields_golden() {
    let golden: [u8; 61] = [
        0x3f, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 5, 0, 2, 0, 0, 0, 0, 0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0,
        4, 0, 0, 0, 0, 0, 0, 0, 5, 0, 0, 0, 0, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0, 7, 0, 0, 0, 0, 0,
        0, 0,
    ];
    let expected = CompactFrameContextV2 {
        commit_ref: TraceRefV2 {
            producer_id: 1,
            producer_seq: 1,
        },
        cause_ref: Some(TraceRefV2 {
            producer_id: 5,
            producer_seq: 2,
        }),
        scene_revision: Some(3),
        viewport_revision: Some(4),
        input_seq: Some(5),
        gesture_seq: Some(6),
        scenario_step_seq: Some(7),
    };

    assert_eq!(
        decode_compact_frame_context_v2(&golden),
        Ok(expected.clone())
    );
    assert_eq!(
        encode_compact_frame_context_v2(&expected),
        Ok(golden.to_vec())
    );
}

#[test]
fn compact_frame_context_round_trips_and_rejects_noncanonical_inputs() {
    let context = CompactFrameContextV2 {
        commit_ref: TraceRefV2 {
            producer_id: 1,
            producer_seq: 41,
        },
        cause_ref: Some(TraceRefV2 {
            producer_id: 5,
            producer_seq: 17,
        }),
        scene_revision: Some(101),
        viewport_revision: Some(202),
        input_seq: Some(303),
        gesture_seq: Some(404),
        scenario_step_seq: Some(505),
    };
    let bytes = encode_compact_frame_context_v2(&context).unwrap();
    assert_eq!(bytes.len(), 61);
    assert_eq!(decode_compact_frame_context_v2(&bytes), Ok(context));

    let mut unknown_flags = bytes.clone();
    unknown_flags[0] |= 0x80;
    assert_eq!(
        decode_compact_frame_context_v2(&unknown_flags),
        Err(CompactFrameContextError::UnknownFlags)
    );
    let mut zero_sequence = bytes.clone();
    zero_sequence[3..11].copy_from_slice(&0u64.to_le_bytes());
    assert_eq!(
        decode_compact_frame_context_v2(&zero_sequence),
        Err(CompactFrameContextError::InvalidProducerSequence)
    );
    let mut unknown_producer = bytes.clone();
    unknown_producer[1..3].copy_from_slice(&0u16.to_le_bytes());
    assert_eq!(
        decode_compact_frame_context_v2(&unknown_producer),
        Err(CompactFrameContextError::InvalidProducerId)
    );
    let mut unsafe_sequence = bytes.clone();
    unsafe_sequence[3..11].copy_from_slice(&9_007_199_254_740_992u64.to_le_bytes());
    assert_eq!(
        decode_compact_frame_context_v2(&unsafe_sequence),
        Err(CompactFrameContextError::UnsafeJsonInteger)
    );
    assert_eq!(
        decode_compact_frame_context_v2(&bytes[..10]),
        Err(CompactFrameContextError::Truncated)
    );
    let mut trailing = bytes;
    trailing.push(0);
    assert_eq!(
        decode_compact_frame_context_v2(&trailing),
        Err(CompactFrameContextError::TrailingBytes)
    );
}

#[test]
fn ts_fixture_round_trips_across_the_rust_contract() {
    let records = decode_trace_fixture(TRACE_V2_ROUND_TRIP_FIXTURE).expect("TS fixture decodes");

    assert_eq!(records.len(), 19);
    assert_eq!(
        records
            .iter()
            .map(|record| record.producer_id)
            .collect::<BTreeSet<_>>(),
        BTreeSet::from([1, 2, 3, 4, 5]),
    );
    assert_eq!(
        records
            .iter()
            .map(|record| record.record_kind_id)
            .collect::<BTreeSet<_>>(),
        BTreeSet::from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
    );
    assert_eq!(
        records
            .iter()
            .map(|record| record.action_id)
            .collect::<BTreeSet<_>>(),
        BTreeSet::from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
    );
    assert_eq!(
        records
            .iter()
            .map(|record| record.subject_id)
            .collect::<BTreeSet<_>>(),
        BTreeSet::from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19]),
    );
    assert_eq!(
        records
            .iter()
            .map(|record| record.reason_id)
            .collect::<BTreeSet<_>>(),
        BTreeSet::from([1, 2, 3, 4, 5, 6, 7, 8]),
    );
    assert!(records
        .iter()
        .any(|record| record.context.cause_ref.is_some()));
    assert!(records
        .iter()
        .any(|record| record.context.scene_revision.is_some()));
    assert!(records
        .iter()
        .any(|record| record.context.viewport_revision.is_some()));
    assert!(records
        .iter()
        .any(|record| record.context.input_seq.is_some()));
    assert!(records
        .iter()
        .any(|record| record.context.gesture_seq.is_some()));
    assert!(records
        .iter()
        .any(|record| record.context.scenario_step_seq.is_some()));

    assert_eq!(
        encode_trace_fixture(&records).expect("fixture re-encodes"),
        TRACE_V2_ROUND_TRIP_FIXTURE,
    );
}

#[test]
fn fixture_decoder_rejects_unknown_major_version() {
    let mut bytes = TRACE_V2_ROUND_TRIP_FIXTURE.to_vec();
    bytes[VERSION_OFFSET..VERSION_OFFSET + 2].copy_from_slice(&3_u16.to_le_bytes());

    assert_eq!(
        decode_trace_fixture(&bytes),
        Err(TraceFixtureError::UnknownMajorVersion),
    );
}

#[test]
fn fixture_decoder_rejects_truncated_optional_fields() {
    let bytes = &TRACE_V2_ROUND_TRIP_FIXTURE[..TRACE_V2_ROUND_TRIP_FIXTURE.len() - 1];

    assert_eq!(
        decode_trace_fixture(bytes),
        Err(TraceFixtureError::Truncated)
    );
}

#[test]
fn fixture_decoder_rejects_excessive_cause_refs() {
    let mut bytes = TRACE_V2_ROUND_TRIP_FIXTURE.to_vec();
    bytes[FIRST_CAUSE_COUNT_OFFSET] = 9;

    assert_eq!(
        decode_trace_fixture(&bytes),
        Err(TraceFixtureError::TooManyCauseRefs),
    );
}

#[test]
fn fixture_decoder_rejects_u64_values_unsafe_for_typescript() {
    let mut bytes = TRACE_V2_ROUND_TRIP_FIXTURE.to_vec();
    bytes[FIRST_PRODUCER_SEQUENCE_OFFSET..FIRST_PRODUCER_SEQUENCE_OFFSET + 8]
        .copy_from_slice(&(9_007_199_254_740_992_u64).to_le_bytes());

    assert_eq!(
        decode_trace_fixture(&bytes),
        Err(TraceFixtureError::UnsafeJsonInteger),
    );
}
