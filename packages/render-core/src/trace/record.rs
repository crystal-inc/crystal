use super::generated_schema_v2::{
    TRACE_PRODUCER_NATIVE_RENDER, TRACE_V2_MAX_CAUSE_REFS, TRACE_V2_MAX_SUBJECT_SAMPLES,
};

/// Producer-local causal identity. Zero is reserved for the absence of a ref.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct TraceRef {
    pub producer_id: u16,
    pub producer_seq: u64,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct NumericSample {
    pub subject_id: u64,
    pub score: i64,
}

/// A heap-free native fact copied on the render thread.
///
/// The arrays are generated-schema bounded. Text, document data, paths, and
/// arbitrary payload bytes cannot be represented by this type.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct TraceRecord {
    pub producer_id: u16,
    pub producer_seq: u64,
    pub monotonic_ms: u64,
    pub record_kind_id: u16,
    pub priority_id: u16,
    pub scope_id: u16,
    pub site_id: u16,
    pub action_id: u16,
    pub subject_id: u16,
    pub reason_id: u16,
    pub incident_id: u64,
    pub cause_count: u8,
    pub cause_refs: [TraceRef; TRACE_V2_MAX_CAUSE_REFS],
    pub context_flags: u8,
    pub scene_revision: u64,
    pub viewport_revision: u64,
    pub input_seq: u64,
    pub gesture_seq: u64,
    pub scenario_step_seq: u64,
    pub duration_us: u32,
    pub count: u32,
    pub byte_delta: i64,
    pub sample_count: u8,
    pub samples: [NumericSample; TRACE_V2_MAX_SUBJECT_SAMPLES],
    pub sample_total: u32,
    pub sample_digest: u64,
}

impl TraceRecord {
    pub fn new(record_kind_id: u16, priority_id: u16, scope_id: u16) -> Self {
        Self {
            producer_id: TRACE_PRODUCER_NATIVE_RENDER,
            producer_seq: 0,
            monotonic_ms: 0,
            record_kind_id,
            priority_id,
            scope_id,
            site_id: 0,
            action_id: 0,
            subject_id: 0,
            reason_id: 0,
            incident_id: 0,
            cause_count: 0,
            cause_refs: [TraceRef::default(); TRACE_V2_MAX_CAUSE_REFS],
            context_flags: 0,
            scene_revision: 0,
            viewport_revision: 0,
            input_seq: 0,
            gesture_seq: 0,
            scenario_step_seq: 0,
            duration_us: 0,
            count: 0,
            byte_delta: 0,
            sample_count: 0,
            samples: [NumericSample::default(); TRACE_V2_MAX_SUBJECT_SAMPLES],
            sample_total: 0,
            sample_digest: 0,
        }
    }

    pub const fn native_bytes() -> usize {
        std::mem::size_of::<Self>()
    }
}
