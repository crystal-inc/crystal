use super::generated_schema_v2::*;

pub const FRAME_COMMIT_REPLY_MAGIC: u32 = u32::from_le_bytes(*b"NFP1");
/// Version 2 appends the frame's composition (demand + contained input).
pub const FRAME_COMMIT_REPLY_VERSION: u16 = 2;
pub const FRAME_COMMIT_REPLY_BYTES: usize = 64;
/// Reply flags (byte 7): a pointer-reading program was on screen at the last
/// render before this frame was applied, so a pointer change would repaint it.
pub const FRAME_COMMIT_REPLY_FLAG_PROGRAM_POINTER_LIVE: u8 = 1;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum FrameCommitOutcome {
    StatusOnly = 0,
    Presented = 1,
    Superseded = 2,
    Unpainted = 3,
    Unsupported = 4,
    /// Applied; the presentation result is claimed separately with `ticket`.
    Pending = 5,
}

/// Why the native loop rendered a frame. Wire byte 52: 0 = unattributed (a
/// read-back or settle drain), then these discriminants.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum FrameDemand {
    /// Newly applied state the user is waiting to see.
    Fresh = 1,
    /// Pixels that change with time.
    Clock = 2,
    /// Owed work with nothing new to show yet: unfinished tiles, a settle.
    Continuation = 3,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PresentedVisualIdentity {
    pub frame_id: u64,
    pub input_seq: u64,
    pub scene_revision: u64,
    pub viewport_revision: u64,
    pub presented_at_ms: f64,
    /// The autonomous loop's reason for this frame; `None` when unattributed.
    pub demand: Option<FrameDemand>,
    /// The highest input sequence applied before this frame rendered
    /// (≥ `input_seq`, which names the ticketed commit only).
    pub contained_input_seq: u64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct FrameCommitReply {
    pub status: i32,
    pub outcome: FrameCommitOutcome,
    pub presented: Option<PresentedVisualIdentity>,
    /// Present only on `Pending`: the host ticket that resolves to the final reply.
    pub ticket: Option<u64>,
    /// A pointer-reading program was on screen at the last render before the
    /// frame was applied (`FRAME_COMMIT_REPLY_FLAG_PROGRAM_POINTER_LIVE`).
    pub program_pointer_live: bool,
}

impl FrameCommitReply {
    pub fn terminal(status: i32, outcome: FrameCommitOutcome) -> Self {
        Self {
            status,
            outcome,
            presented: None,
            ticket: None,
            program_pointer_live: false,
        }
    }

    pub fn pending(status: i32, ticket: u64) -> Self {
        Self {
            status,
            outcome: FrameCommitOutcome::Pending,
            presented: None,
            ticket: Some(ticket),
            program_pointer_live: false,
        }
    }

    /// The same reply, reporting whether a pointer-reading program is on screen.
    pub fn with_program_pointer_live(self, program_pointer_live: bool) -> Self {
        Self {
            program_pointer_live,
            ..self
        }
    }

    pub fn pack(self) -> [u8; FRAME_COMMIT_REPLY_BYTES] {
        let mut out = [0; FRAME_COMMIT_REPLY_BYTES];
        out[0..4].copy_from_slice(&FRAME_COMMIT_REPLY_MAGIC.to_le_bytes());
        out[4..6].copy_from_slice(&FRAME_COMMIT_REPLY_VERSION.to_le_bytes());
        out[6] = self.outcome as u8;
        if self.program_pointer_live {
            out[7] = FRAME_COMMIT_REPLY_FLAG_PROGRAM_POINTER_LIVE;
        }
        out[8..12].copy_from_slice(&self.status.to_le_bytes());
        if let Some(value) = self.presented {
            out[12..20].copy_from_slice(&value.frame_id.to_le_bytes());
            out[20..28].copy_from_slice(&value.input_seq.to_le_bytes());
            out[28..36].copy_from_slice(&value.scene_revision.to_le_bytes());
            out[36..44].copy_from_slice(&value.viewport_revision.to_le_bytes());
            out[44..52].copy_from_slice(&value.presented_at_ms.to_le_bytes());
            out[52] = value.demand.map_or(0, |demand| demand as u8);
            out[56..64].copy_from_slice(&value.contained_input_seq.to_le_bytes());
        }
        if let Some(ticket) = self.ticket {
            out[12..20].copy_from_slice(&ticket.to_le_bytes());
        }
        out
    }
}

pub fn decode_frame_commit_reply(bytes: &[u8]) -> Option<FrameCommitReply> {
    if bytes.len() != FRAME_COMMIT_REPLY_BYTES
        || u32::from_le_bytes(bytes[0..4].try_into().ok()?) != FRAME_COMMIT_REPLY_MAGIC
        || u16::from_le_bytes(bytes[4..6].try_into().ok()?) != FRAME_COMMIT_REPLY_VERSION
        || bytes[53..56] != [0; 3]
    {
        return None;
    }
    let outcome = match bytes[6] {
        0 => FrameCommitOutcome::StatusOnly,
        1 => FrameCommitOutcome::Presented,
        2 => FrameCommitOutcome::Superseded,
        3 => FrameCommitOutcome::Unpainted,
        4 => FrameCommitOutcome::Unsupported,
        5 => FrameCommitOutcome::Pending,
        _ => return None,
    };
    if bytes[7] & !FRAME_COMMIT_REPLY_FLAG_PROGRAM_POINTER_LIVE != 0 {
        return None;
    }
    let program_pointer_live = bytes[7] & FRAME_COMMIT_REPLY_FLAG_PROGRAM_POINTER_LIVE != 0;
    let status = i32::from_le_bytes(bytes[8..12].try_into().ok()?);
    let presented = if outcome == FrameCommitOutcome::Presented {
        let value = PresentedVisualIdentity {
            frame_id: u64::from_le_bytes(bytes[12..20].try_into().ok()?),
            input_seq: u64::from_le_bytes(bytes[20..28].try_into().ok()?),
            scene_revision: u64::from_le_bytes(bytes[28..36].try_into().ok()?),
            viewport_revision: u64::from_le_bytes(bytes[36..44].try_into().ok()?),
            presented_at_ms: f64::from_le_bytes(bytes[44..52].try_into().ok()?),
            demand: match bytes[52] {
                0 => None,
                1 => Some(FrameDemand::Fresh),
                2 => Some(FrameDemand::Clock),
                3 => Some(FrameDemand::Continuation),
                _ => return None,
            },
            contained_input_seq: u64::from_le_bytes(bytes[56..64].try_into().ok()?),
        };
        // Revision zero identifies the initial scene/viewport, not missing context.
        if value.frame_id == 0
            || value.input_seq == 0
            || value.contained_input_seq < value.input_seq
            || !value.presented_at_ms.is_finite()
            || value.presented_at_ms < 0.0
        {
            return None;
        }
        Some(value)
    } else {
        None
    };
    if outcome != FrameCommitOutcome::Presented && bytes[52..64] != [0; 12] {
        return None;
    }
    let ticket = if outcome == FrameCommitOutcome::Pending {
        let ticket = u64::from_le_bytes(bytes[12..20].try_into().ok()?);
        if ticket == 0 {
            return None;
        }
        Some(ticket)
    } else {
        None
    };
    Some(FrameCommitReply {
        status,
        outcome,
        presented,
        ticket,
        program_pointer_live,
    })
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct LossLedgerEntry {
    pub occurred: u64,
    pub reported: u64,
    pub carried_to_stop: u64,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct LossLedger {
    entries: [LossLedgerEntry; 5],
}

impl LossLedger {
    pub fn record(&mut self, source_id: u16, count: u64) {
        let Some(entry) = self.entry_mut(source_id) else {
            return;
        };
        entry.occurred = entry
            .occurred
            .saturating_add(count)
            .min(TRACE_V2_MAX_JSON_SAFE_INTEGER);
    }

    pub fn report(&mut self, source_id: u16, count: u64) {
        let Some(entry) = self.entry_mut(source_id) else {
            return;
        };
        entry.reported = entry
            .reported
            .saturating_add(count)
            .min(entry.occurred)
            .min(TRACE_V2_MAX_JSON_SAFE_INTEGER);
    }

    pub fn losses_for_stop(&mut self) -> Vec<(u16, u64, u64)> {
        let mut losses = Vec::with_capacity(self.entries.len());
        for (index, entry) in self.entries.iter_mut().enumerate() {
            if entry.occurred == 0 {
                continue;
            }
            entry.carried_to_stop = entry.occurred;
            losses.push((
                index as u16 + TRACE_LOSS_SOURCE_TS_PENDING_QUEUE,
                entry.carried_to_stop,
                entry.reported.min(entry.carried_to_stop),
            ));
        }
        losses
    }

    pub fn totals(&self, source_id: u16) -> (u64, u64) {
        let Some(index) = source_id.checked_sub(TRACE_LOSS_SOURCE_TS_PENDING_QUEUE) else {
            return (0, 0);
        };
        let Some(entry) = self.entries.get(index as usize) else {
            return (0, 0);
        };
        (entry.occurred, entry.reported.min(entry.occurred))
    }

    pub fn clear(&mut self) {
        self.entries = [LossLedgerEntry::default(); 5];
    }

    fn entry_mut(&mut self, source_id: u16) -> Option<&mut LossLedgerEntry> {
        let index = source_id.checked_sub(TRACE_LOSS_SOURCE_TS_PENDING_QUEUE)? as usize;
        self.entries.get_mut(index)
    }
}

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
    /// Native render-frame identity, independent of the scene revision.
    pub native_frame_id: u64,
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

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum TraceRecordError {
    UnsafeIdentity,
    InvalidDiscriminant,
    InvalidCauseCount,
    InvalidSampleCount,
    InvalidContext,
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
            native_frame_id: 0,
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

    /// Identity attached to the submit marker. Only a drawable receipt confirms display.
    pub fn presented_visual_identity(&self) -> Option<PresentedVisualIdentity> {
        if self.action_id != TRACE_ACTION_PRESENT
            || self.native_frame_id == 0
            || self.context_flags & 0x07 != 0x07
            || self.input_seq == 0
        {
            return None;
        }
        Some(PresentedVisualIdentity {
            frame_id: self.native_frame_id,
            input_seq: self.input_seq,
            scene_revision: self.scene_revision,
            viewport_revision: self.viewport_revision,
            presented_at_ms: self.monotonic_ms as f64,
            demand: None,
            contained_input_seq: self.input_seq,
        })
    }

    /// Validates the fixed-width representation. Recorder input may have an
    /// unassigned zero producer sequence; wire records may not.
    pub(crate) fn validate(&self, allow_unassigned_seq: bool) -> Result<(), TraceRecordError> {
        if !(TRACE_PRODUCER_TS..=TRACE_PRODUCER_WASM_RENDER).contains(&self.producer_id)
            || (!allow_unassigned_seq && self.producer_seq == 0)
            || self.producer_seq > TRACE_V2_MAX_JSON_SAFE_INTEGER
            || self.monotonic_ms > TRACE_V2_MAX_JSON_SAFE_INTEGER
            || self.incident_id > TRACE_V2_MAX_JSON_SAFE_INTEGER
            || self.native_frame_id > TRACE_V2_MAX_JSON_SAFE_INTEGER
        {
            return Err(TraceRecordError::UnsafeIdentity);
        }
        if !(TRACE_RECORD_KIND_TRACE_CAPABILITIES..=TRACE_RECORD_KIND_SESSION_STOP)
            .contains(&self.record_kind_id)
            || !(TRACE_PRIORITY_PERFORMANCE..=TRACE_PRIORITY_HEALTH).contains(&self.priority_id)
            || (self.site_id != 0
                && !TRACE_SITE_CATALOG
                    .iter()
                    .any(|site| site.id == self.site_id))
            || self.action_id > TRACE_ACTION_VERIFY
            || self.subject_id > TRACE_SUBJECT_PROFILER
            || self.reason_id > TRACE_REASON_UNSUPPORTED_CAPABILITY
        {
            return Err(TraceRecordError::InvalidDiscriminant);
        }
        let cause_count = self.cause_count as usize;
        if cause_count > TRACE_V2_MAX_CAUSE_REFS {
            return Err(TraceRecordError::InvalidCauseCount);
        }
        for cause in &self.cause_refs[..cause_count] {
            if !(TRACE_PRODUCER_TS..=TRACE_PRODUCER_WASM_RENDER).contains(&cause.producer_id)
                || cause.producer_seq == 0
                || cause.producer_seq > TRACE_V2_MAX_JSON_SAFE_INTEGER
            {
                return Err(TraceRecordError::UnsafeIdentity);
            }
        }
        if self.cause_refs[cause_count..]
            .iter()
            .any(|cause| *cause != TraceRef::default())
        {
            return Err(TraceRecordError::InvalidCauseCount);
        }
        let sample_count = self.sample_count as usize;
        if sample_count > TRACE_V2_MAX_SUBJECT_SAMPLES {
            return Err(TraceRecordError::InvalidSampleCount);
        }
        for sample in &self.samples[..sample_count] {
            if sample.subject_id > TRACE_V2_MAX_JSON_SAFE_INTEGER {
                return Err(TraceRecordError::UnsafeIdentity);
            }
        }
        if self.samples[sample_count..]
            .iter()
            .any(|sample| *sample != NumericSample::default())
        {
            return Err(TraceRecordError::InvalidSampleCount);
        }
        for value in [
            self.scene_revision,
            self.viewport_revision,
            self.input_seq,
            self.gesture_seq,
            self.scenario_step_seq,
        ] {
            if value > TRACE_V2_MAX_JSON_SAFE_INTEGER {
                return Err(TraceRecordError::UnsafeIdentity);
            }
        }
        const CONTEXT_MASK: u8 = 0x1f;
        if self.context_flags & !CONTEXT_MASK != 0 {
            return Err(TraceRecordError::InvalidContext);
        }
        for (flag, value) in [
            (1, self.scene_revision),
            (2, self.viewport_revision),
            (4, self.input_seq),
            (8, self.gesture_seq),
            (16, self.scenario_step_seq),
        ] {
            if self.context_flags & flag == 0 && value != 0 {
                return Err(TraceRecordError::InvalidContext);
            }
        }
        Ok(())
    }
}
