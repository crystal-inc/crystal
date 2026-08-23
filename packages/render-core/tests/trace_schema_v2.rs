use std::collections::BTreeSet;

use render_core::trace::generated_schema_v2::{
    decode_trace_fixture, encode_trace_fixture, TraceFixtureError,
    TRACE_V2_ROUND_TRIP_FIXTURE,
};

const VERSION_OFFSET: usize = 4;
const FIRST_PRODUCER_SEQUENCE_OFFSET: usize = 10;
const FIRST_CAUSE_COUNT_OFFSET: usize = 28;

#[test]
fn ts_fixture_round_trips_across_the_rust_contract() {
    let records = decode_trace_fixture(TRACE_V2_ROUND_TRIP_FIXTURE).expect("TS fixture decodes");

    assert_eq!(records.len(), 19);
    assert_eq!(
        records.iter().map(|record| record.producer_id).collect::<BTreeSet<_>>(),
        BTreeSet::from([1, 2, 3, 4, 5]),
    );
    assert_eq!(
        records.iter().map(|record| record.record_kind_id).collect::<BTreeSet<_>>(),
        BTreeSet::from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
    );
    assert_eq!(
        records.iter().map(|record| record.action_id).collect::<BTreeSet<_>>(),
        BTreeSet::from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
    );
    assert_eq!(
        records.iter().map(|record| record.subject_id).collect::<BTreeSet<_>>(),
        BTreeSet::from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19]),
    );
    assert_eq!(
        records.iter().map(|record| record.reason_id).collect::<BTreeSet<_>>(),
        BTreeSet::from([1, 2, 3, 4, 5, 6, 7, 8]),
    );
    assert!(records.iter().any(|record| record.context.cause_ref.is_some()));
    assert!(records.iter().any(|record| record.context.scene_revision.is_some()));
    assert!(records.iter().any(|record| record.context.viewport_revision.is_some()));
    assert!(records.iter().any(|record| record.context.input_seq.is_some()));
    assert!(records.iter().any(|record| record.context.gesture_seq.is_some()));
    assert!(records.iter().any(|record| record.context.scenario_step_seq.is_some()));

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

    assert_eq!(decode_trace_fixture(bytes), Err(TraceFixtureError::Truncated));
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
