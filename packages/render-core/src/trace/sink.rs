use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, TryLockError};

use super::generated_schema_v2::*;
use super::record::{NumericSample, TraceRecord, TraceRecordError, TraceRef};
use super::recorder::{
    NativeTraceRecorder, TraceClock, TraceRecorderConfig, TraceRecorderSnapshot,
};

const MAX_BATCH_BYTES: usize = 32 * 1024 * 1024;
const WIRE_RECORD_BYTES: usize = 455;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TraceSinkStatus {
    Accepted,
    Full,
    Closed,
}

pub trait TraceSink: Send + Sync + 'static {
    fn try_emit(&self, batch: TraceBatch) -> TraceSinkStatus;
}

/// A versioned native binary block backed by exactly one bounded byte vector.
///
/// Header (little endian): `CTRC` magic (`u32`), major version (`u16`), fixed
/// record width (`u16`), record count (`u32`), payload bytes (`u32`). The
/// payload is `record_count` fixed-width numeric records. Fixed arrays always
/// occupy their full wire width; their generated-schema count byte selects the
/// meaningful prefix.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TraceBatch {
    bytes: Vec<u8>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TraceBatchError {
    InvalidMagic,
    UnknownMajorVersion,
    InvalidRecordSize,
    InvalidLength,
    InvalidCount,
    Truncated,
    UnsafeIdentity,
    InvalidDiscriminant,
    InvalidCauseCount,
    InvalidSampleCount,
    InvalidContext,
    TrailingBytes,
}

impl TraceBatch {
    pub const HEADER_BYTES: usize = 16;
    pub const MAX_BATCH_BYTES: usize = MAX_BATCH_BYTES;
    /// Fixed v2 record width: scalar prefix (48), causes (81), context (41),
    /// counters (17), samples (256), and aggregate tail (12).
    pub const WIRE_RECORD_BYTES: usize = WIRE_RECORD_BYTES;

    pub fn encode(records: &[TraceRecord]) -> Result<Self, TraceBatchError> {
        Self::encode_iter(records.iter().copied(), records.len())
    }

    fn encode_iter(
        records: impl Iterator<Item = TraceRecord>,
        record_count: usize,
    ) -> Result<Self, TraceBatchError> {
        let count = u32::try_from(record_count).map_err(|_| TraceBatchError::InvalidCount)?;
        let payload_len = record_count
            .checked_mul(WIRE_RECORD_BYTES)
            .ok_or(TraceBatchError::InvalidLength)?;
        let total = Self::HEADER_BYTES
            .checked_add(payload_len)
            .ok_or(TraceBatchError::InvalidLength)?;
        if total > MAX_BATCH_BYTES {
            return Err(TraceBatchError::InvalidLength);
        }
        let mut bytes = Vec::with_capacity(total);
        push_u32(&mut bytes, TRACE_V2_MAGIC);
        push_u16(&mut bytes, TRACE_V2_BINARY_VERSION);
        push_u16(&mut bytes, WIRE_RECORD_BYTES as u16);
        push_u32(&mut bytes, count);
        push_u32(&mut bytes, payload_len as u32);
        for record in records {
            encode_record(&mut bytes, &record)?;
        }
        debug_assert_eq!(bytes.len(), total);
        Ok(Self { bytes })
    }

    pub fn from_bytes(bytes: Vec<u8>) -> Result<Self, TraceBatchError> {
        validate_block(&bytes)?;
        Ok(Self { bytes })
    }

    pub fn decode(&self) -> Result<Vec<TraceRecord>, TraceBatchError> {
        decode_block(&self.bytes)
    }

    pub fn as_bytes(&self) -> &[u8] {
        &self.bytes
    }
    pub fn byte_len(&self) -> usize {
        self.bytes.len()
    }
    pub fn record_count(&self) -> usize {
        u32::from_le_bytes(
            self.bytes[8..12]
                .try_into()
                .expect("validated batch header"),
        ) as usize
    }
    pub fn into_bytes(self) -> Vec<u8> {
        self.bytes
    }
}

struct DrainState {
    queue: VecDeque<TraceBatch>,
    queued_bytes: usize,
    closed: bool,
}

pub struct DrainTraceSink {
    max_items: usize,
    max_bytes: usize,
    closed: AtomicBool,
    state: Mutex<DrainState>,
}

impl DrainTraceSink {
    pub fn new(max_items: usize, max_bytes: usize) -> Self {
        Self {
            max_items,
            max_bytes,
            closed: AtomicBool::new(false),
            state: Mutex::new(DrainState {
                queue: VecDeque::with_capacity(max_items),
                queued_bytes: 0,
                closed: false,
            }),
        }
    }

    pub fn drain(&self, max_bytes: usize) -> Vec<TraceBatch> {
        let Ok(mut state) = self.state.lock() else {
            return Vec::new();
        };
        let mut drained = Vec::new();
        let mut bytes = 0usize;
        while let Some(front) = state.queue.front() {
            let Some(next) = bytes.checked_add(front.byte_len()) else {
                break;
            };
            if next > max_bytes {
                break;
            }
            let batch = state.queue.pop_front().expect("front exists");
            state.queued_bytes -= batch.byte_len();
            bytes = next;
            drained.push(batch);
        }
        drained
    }

    pub fn queued_bytes(&self) -> usize {
        self.state
            .try_lock()
            .map(|state| state.queued_bytes)
            .unwrap_or(self.max_bytes)
    }

    pub fn close(&self) {
        self.closed.store(true, Ordering::Release);
        if let Ok(mut state) = self.state.lock() {
            state.closed = true;
        }
    }
}

impl TraceSink for DrainTraceSink {
    fn try_emit(&self, batch: TraceBatch) -> TraceSinkStatus {
        if self.closed.load(Ordering::Acquire) {
            return TraceSinkStatus::Closed;
        }
        let mut state = match self.state.try_lock() {
            Ok(state) => state,
            Err(TryLockError::WouldBlock) => return TraceSinkStatus::Full,
            Err(TryLockError::Poisoned(_)) => return TraceSinkStatus::Closed,
        };
        if state.closed {
            return TraceSinkStatus::Closed;
        }
        let Some(next_bytes) = state.queued_bytes.checked_add(batch.byte_len()) else {
            return TraceSinkStatus::Full;
        };
        if state.queue.len() >= self.max_items || next_bytes > self.max_bytes {
            return TraceSinkStatus::Full;
        }
        state.queued_bytes = next_bytes;
        state.queue.push_back(batch);
        TraceSinkStatus::Accepted
    }
}

#[derive(Default)]
struct ControlState {
    trigger: AtomicU64,
}

#[derive(Clone, Default)]
pub struct NativeTraceControl {
    state: Arc<ControlState>,
}

impl NativeTraceControl {
    pub fn request_trigger(&self, reason_id: u16, scope_id: u16) {
        let mut observed = self.state.trigger.load(Ordering::Relaxed);
        loop {
            let generation = trigger_generation(observed).wrapping_add(1);
            let published = pack_trigger(generation, reason_id, scope_id);
            match self.state.trigger.compare_exchange_weak(
                observed,
                published,
                Ordering::Release,
                Ordering::Relaxed,
            ) {
                Ok(_) => return,
                Err(actual) => observed = actual,
            }
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct SinkLosses {
    pub full: u64,
    pub closed: u64,
    pub encode_error: u64,
}

pub struct NativeTraceRuntime {
    recorder: NativeTraceRecorder,
    sink: Arc<dyn TraceSink>,
    control: NativeTraceControl,
    observed_trigger_generation: u32,
    sink_losses: SinkLosses,
    sink_scope_losses: Box<[u64]>,
}

impl NativeTraceRuntime {
    pub fn new(config: TraceRecorderConfig, sink: Arc<dyn TraceSink>) -> Self {
        Self::from_recorder(NativeTraceRecorder::new(config), sink)
    }

    pub fn with_clock(
        config: TraceRecorderConfig,
        sink: Arc<dyn TraceSink>,
        clock: Arc<dyn TraceClock>,
    ) -> Self {
        Self::from_recorder(NativeTraceRecorder::with_clock(config, clock), sink)
    }

    fn from_recorder(recorder: NativeTraceRecorder, sink: Arc<dyn TraceSink>) -> Self {
        Self {
            recorder,
            sink,
            control: NativeTraceControl::default(),
            observed_trigger_generation: 0,
            sink_losses: SinkLosses::default(),
            sink_scope_losses: vec![0; 3 * (u16::MAX as usize + 1)].into_boxed_slice(),
        }
    }

    pub fn control(&self) -> NativeTraceControl {
        self.control.clone()
    }

    pub fn record(&mut self, record: TraceRecord) -> Option<TraceRef> {
        self.apply_control();
        self.recorder.record(record)
    }

    pub fn trigger(&mut self, reason_id: u16, scope_id: u16) -> Option<u64> {
        self.recorder.trigger(reason_id, scope_id)
    }

    pub fn drain_point(&mut self, max_bytes: usize) -> TraceSinkStatus {
        self.apply_control();
        let batch_limit = max_bytes.min(MAX_BATCH_BYTES);
        let wire_records = batch_limit.saturating_sub(TraceBatch::HEADER_BYTES) / WIRE_RECORD_BYTES;
        let count = wire_records.min(self.recorder.retained_len());
        if count == 0 && self.recorder.retained_len() != 0 {
            return TraceSinkStatus::Full;
        }
        if count == 0 {
            return TraceSinkStatus::Accepted;
        }
        let batch = match TraceBatch::encode_iter(self.recorder.prefix_records(count), count) {
            Ok(batch) => batch,
            Err(_) => {
                self.sink_losses.encode_error = self.sink_losses.encode_error.saturating_add(1);
                count_scoped_handoff_losses(
                    &mut self.sink_scope_losses,
                    self.recorder.prefix_records(count),
                );
                return TraceSinkStatus::Full;
            }
        };
        let count = batch.record_count();
        let status = self.sink.try_emit(batch);
        match status {
            TraceSinkStatus::Accepted => self.recorder.discard_prefix(count),
            TraceSinkStatus::Full => {
                self.sink_losses.full = self.sink_losses.full.saturating_add(1);
                count_scoped_handoff_losses(
                    &mut self.sink_scope_losses,
                    self.recorder.prefix_records(count),
                );
            }
            TraceSinkStatus::Closed => {
                self.sink_losses.closed = self.sink_losses.closed.saturating_add(1);
                count_scoped_handoff_losses(
                    &mut self.sink_scope_losses,
                    self.recorder.prefix_records(count),
                );
            }
        }
        status
    }

    pub fn snapshot(&mut self) -> TraceRecorderSnapshot {
        self.recorder.snapshot()
    }
    pub fn sink_losses(&self) -> SinkLosses {
        self.sink_losses
    }
    pub fn sink_loss_count(&self, priority_id: u16, scope_id: u16) -> u64 {
        priority_offset(priority_id)
            .map(|offset| self.sink_scope_losses[offset + scope_id as usize])
            .unwrap_or(0)
    }

    fn apply_control(&mut self) {
        let published = self.control.state.trigger.load(Ordering::Acquire);
        let generation = trigger_generation(published);
        if generation == self.observed_trigger_generation {
            return;
        }
        self.observed_trigger_generation = generation;
        let (_, reason, scope) = unpack_trigger(published);
        self.recorder.trigger(reason, scope);
    }
}

fn pack_trigger(generation: u32, reason_id: u16, scope_id: u16) -> u64 {
    (u64::from(generation) << 32) | (u64::from(reason_id) << 16) | u64::from(scope_id)
}

fn trigger_generation(published: u64) -> u32 {
    (published >> 32) as u32
}

fn unpack_trigger(published: u64) -> (u32, u16, u16) {
    (
        trigger_generation(published),
        ((published >> 16) & u64::from(u16::MAX)) as u16,
        (published & u64::from(u16::MAX)) as u16,
    )
}

fn validate_block(bytes: &[u8]) -> Result<(), TraceBatchError> {
    decode_block(bytes).map(|_| ())
}

fn decode_block(bytes: &[u8]) -> Result<Vec<TraceRecord>, TraceBatchError> {
    let mut offset = 0usize;
    if read_u32(bytes, &mut offset)? != TRACE_V2_MAGIC {
        return Err(TraceBatchError::InvalidMagic);
    }
    if read_u16(bytes, &mut offset)? != TRACE_V2_BINARY_VERSION {
        return Err(TraceBatchError::UnknownMajorVersion);
    }
    if read_u16(bytes, &mut offset)? as usize != WIRE_RECORD_BYTES {
        return Err(TraceBatchError::InvalidRecordSize);
    }
    let count = read_u32(bytes, &mut offset)? as usize;
    let payload_len = read_u32(bytes, &mut offset)? as usize;
    if count > (MAX_BATCH_BYTES - TraceBatch::HEADER_BYTES) / WIRE_RECORD_BYTES {
        return Err(TraceBatchError::InvalidCount);
    }
    let expected_payload = count
        .checked_mul(WIRE_RECORD_BYTES)
        .ok_or(TraceBatchError::InvalidCount)?;
    if payload_len != expected_payload || payload_len > MAX_BATCH_BYTES - TraceBatch::HEADER_BYTES {
        return Err(TraceBatchError::InvalidLength);
    }
    let expected_total = TraceBatch::HEADER_BYTES
        .checked_add(payload_len)
        .ok_or(TraceBatchError::InvalidLength)?;
    if bytes.len() < expected_total {
        return Err(TraceBatchError::Truncated);
    }
    if bytes.len() > expected_total {
        return Err(TraceBatchError::TrailingBytes);
    }
    let mut records = Vec::with_capacity(count);
    for _ in 0..count {
        records.push(decode_record(bytes, &mut offset)?);
    }
    if offset != bytes.len() {
        return Err(TraceBatchError::TrailingBytes);
    }
    Ok(records)
}

fn priority_offset(priority_id: u16) -> Option<usize> {
    match priority_id {
        TRACE_PRIORITY_PERFORMANCE => Some(0),
        TRACE_PRIORITY_CORRECTNESS => Some(u16::MAX as usize + 1),
        TRACE_PRIORITY_HEALTH => Some(2 * (u16::MAX as usize + 1)),
        _ => None,
    }
}

fn count_scoped_handoff_losses(losses: &mut [u64], records: impl Iterator<Item = TraceRecord>) {
    for record in records {
        if let Some(offset) = priority_offset(record.priority_id) {
            let slot = &mut losses[offset + record.scope_id as usize];
            *slot = slot.saturating_add(1);
        }
    }
}

fn encode_record(out: &mut Vec<u8>, record: &TraceRecord) -> Result<(), TraceBatchError> {
    validate_record(record)?;
    push_u16(out, record.producer_id);
    push_u64(out, record.producer_seq);
    push_u64(out, record.monotonic_ms);
    for value in [
        record.record_kind_id,
        record.priority_id,
        record.scope_id,
        record.site_id,
        record.action_id,
        record.subject_id,
        record.reason_id,
    ] {
        push_u16(out, value);
    }
    push_u64(out, record.incident_id);
    push_u64(out, record.native_frame_id);
    out.push(record.cause_count);
    for cause in record.cause_refs {
        push_u16(out, cause.producer_id);
        push_u64(out, cause.producer_seq);
    }
    out.push(record.context_flags);
    for value in [
        record.scene_revision,
        record.viewport_revision,
        record.input_seq,
        record.gesture_seq,
        record.scenario_step_seq,
    ] {
        push_u64(out, value);
    }
    push_u32(out, record.duration_us);
    push_u32(out, record.count);
    push_i64(out, record.byte_delta);
    out.push(record.sample_count);
    for sample in record.samples {
        push_u64(out, sample.subject_id);
        push_i64(out, sample.score);
    }
    push_u32(out, record.sample_total);
    push_u64(out, record.sample_digest);
    Ok(())
}

fn decode_record(bytes: &[u8], offset: &mut usize) -> Result<TraceRecord, TraceBatchError> {
    let producer_id = read_u16(bytes, offset)?;
    let producer_seq = read_u64(bytes, offset)?;
    let monotonic_ms = read_u64(bytes, offset)?;
    let record_kind_id = read_u16(bytes, offset)?;
    let priority_id = read_u16(bytes, offset)?;
    let scope_id = read_u16(bytes, offset)?;
    let site_id = read_u16(bytes, offset)?;
    let action_id = read_u16(bytes, offset)?;
    let subject_id = read_u16(bytes, offset)?;
    let reason_id = read_u16(bytes, offset)?;
    let incident_id = read_u64(bytes, offset)?;
    let native_frame_id = read_u64(bytes, offset)?;
    let cause_count = read_u8(bytes, offset)?;
    let mut cause_refs = [TraceRef::default(); TRACE_V2_MAX_CAUSE_REFS];
    for cause in &mut cause_refs {
        *cause = TraceRef {
            producer_id: read_u16(bytes, offset)?,
            producer_seq: read_u64(bytes, offset)?,
        };
    }
    let context_flags = read_u8(bytes, offset)?;
    let scene_revision = read_u64(bytes, offset)?;
    let viewport_revision = read_u64(bytes, offset)?;
    let input_seq = read_u64(bytes, offset)?;
    let gesture_seq = read_u64(bytes, offset)?;
    let scenario_step_seq = read_u64(bytes, offset)?;
    let duration_us = read_u32(bytes, offset)?;
    let count = read_u32(bytes, offset)?;
    let byte_delta = read_i64(bytes, offset)?;
    let sample_count = read_u8(bytes, offset)?;
    let mut samples = [NumericSample::default(); TRACE_V2_MAX_SUBJECT_SAMPLES];
    for sample in &mut samples {
        *sample = NumericSample {
            subject_id: read_u64(bytes, offset)?,
            score: read_i64(bytes, offset)?,
        };
    }
    let sample_total = read_u32(bytes, offset)?;
    let sample_digest = read_u64(bytes, offset)?;
    let record = TraceRecord {
        producer_id,
        producer_seq,
        monotonic_ms,
        record_kind_id,
        priority_id,
        scope_id,
        site_id,
        action_id,
        subject_id,
        reason_id,
        incident_id,
        native_frame_id,
        cause_count,
        cause_refs,
        context_flags,
        scene_revision,
        viewport_revision,
        input_seq,
        gesture_seq,
        scenario_step_seq,
        duration_us,
        count,
        byte_delta,
        sample_count,
        samples,
        sample_total,
        sample_digest,
    };
    validate_record(&record)?;
    Ok(record)
}

fn validate_record(record: &TraceRecord) -> Result<(), TraceBatchError> {
    record.validate(false).map_err(|error| match error {
        TraceRecordError::UnsafeIdentity => TraceBatchError::UnsafeIdentity,
        TraceRecordError::InvalidDiscriminant => TraceBatchError::InvalidDiscriminant,
        TraceRecordError::InvalidCauseCount => TraceBatchError::InvalidCauseCount,
        TraceRecordError::InvalidSampleCount => TraceBatchError::InvalidSampleCount,
        TraceRecordError::InvalidContext => TraceBatchError::InvalidContext,
    })
}

fn take<'a>(bytes: &'a [u8], offset: &mut usize, size: usize) -> Result<&'a [u8], TraceBatchError> {
    let end = offset.checked_add(size).ok_or(TraceBatchError::Truncated)?;
    let value = bytes.get(*offset..end).ok_or(TraceBatchError::Truncated)?;
    *offset = end;
    Ok(value)
}
fn read_u8(bytes: &[u8], offset: &mut usize) -> Result<u8, TraceBatchError> {
    Ok(take(bytes, offset, 1)?[0])
}
fn read_u16(bytes: &[u8], offset: &mut usize) -> Result<u16, TraceBatchError> {
    Ok(u16::from_le_bytes(
        take(bytes, offset, 2)?.try_into().unwrap(),
    ))
}
fn read_u32(bytes: &[u8], offset: &mut usize) -> Result<u32, TraceBatchError> {
    Ok(u32::from_le_bytes(
        take(bytes, offset, 4)?.try_into().unwrap(),
    ))
}
fn read_u64(bytes: &[u8], offset: &mut usize) -> Result<u64, TraceBatchError> {
    Ok(u64::from_le_bytes(
        take(bytes, offset, 8)?.try_into().unwrap(),
    ))
}
fn read_i64(bytes: &[u8], offset: &mut usize) -> Result<i64, TraceBatchError> {
    Ok(i64::from_le_bytes(
        take(bytes, offset, 8)?.try_into().unwrap(),
    ))
}
fn push_u16(out: &mut Vec<u8>, value: u16) {
    out.extend_from_slice(&value.to_le_bytes());
}
fn push_u32(out: &mut Vec<u8>, value: u32) {
    out.extend_from_slice(&value.to_le_bytes());
}
fn push_u64(out: &mut Vec<u8>, value: u64) {
    out.extend_from_slice(&value.to_le_bytes());
}
fn push_i64(out: &mut Vec<u8>, value: i64) {
    out.extend_from_slice(&value.to_le_bytes());
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicU32;
    use std::sync::Barrier;

    #[test]
    fn try_emit_returns_full_while_queue_lock_is_contended() {
        let sink = DrainTraceSink::new(1, 4096);
        let _guard = sink.state.lock().unwrap();
        let mut record = TraceRecord::new(
            TRACE_RECORD_KIND_FRAME_SUMMARY,
            TRACE_PRIORITY_PERFORMANCE,
            1,
        );
        record.producer_seq = 1;
        let batch = TraceBatch::encode(&[record]).unwrap();
        assert_eq!(sink.try_emit(batch), TraceSinkStatus::Full);
    }

    #[test]
    fn control_state_is_one_atomic_publication_word() {
        assert_eq!(
            std::mem::size_of::<ControlState>(),
            std::mem::size_of::<AtomicU64>()
        );
    }

    #[test]
    fn concurrent_reader_observes_only_whole_submitted_trigger_pairs() {
        const ROUNDS: u32 = 512;
        let control = NativeTraceControl::default();
        let state = control.state.clone();
        let start = Arc::new(Barrier::new(3));
        let reader_ready = Arc::new(AtomicBool::new(false));
        let reader_seen = Arc::new(AtomicU32::new(0));

        let reader = {
            let state = state.clone();
            let start = start.clone();
            let reader_ready = reader_ready.clone();
            let reader_seen = reader_seen.clone();
            std::thread::spawn(move || {
                start.wait();
                reader_ready.store(true, Ordering::Release);
                let mut last_generation = 0;
                let mut changes = 0;
                while last_generation < ROUNDS * 2 {
                    let published = state.trigger.load(Ordering::Acquire);
                    let (generation, reason_id, scope_id) = unpack_trigger(published);
                    if generation == 0 {
                        std::thread::yield_now();
                        continue;
                    }
                    assert!(matches!(
                        (reason_id, scope_id),
                        (TRACE_REASON_DEADLINE_MISS, 101)
                            | (TRACE_REASON_UNSUPPORTED_CAPABILITY, 202)
                    ));
                    if generation != last_generation {
                        assert!(generation > last_generation);
                        last_generation = generation;
                        changes += 1;
                        reader_seen.store(generation, Ordering::Release);
                    }
                }
                (last_generation, changes)
            })
        };

        let spawn_publisher = |control: NativeTraceControl,
                               state: Arc<ControlState>,
                               start: Arc<Barrier>,
                               reader_ready: Arc<AtomicBool>,
                               reader_seen: Arc<AtomicU32>,
                               reason_id,
                               scope_id| {
            std::thread::spawn(move || {
                start.wait();
                while !reader_ready.load(Ordering::Acquire) {
                    std::thread::yield_now();
                }
                for _ in 0..ROUNDS {
                    control.request_trigger(reason_id, scope_id);
                    let published_generation =
                        trigger_generation(state.trigger.load(Ordering::Acquire));
                    while reader_seen.load(Ordering::Acquire) < published_generation {
                        std::thread::yield_now();
                    }
                }
            })
        };
        let first = spawn_publisher(
            control.clone(),
            state.clone(),
            start.clone(),
            reader_ready.clone(),
            reader_seen.clone(),
            TRACE_REASON_DEADLINE_MISS,
            101,
        );
        let second = spawn_publisher(
            control,
            state,
            start,
            reader_ready,
            reader_seen,
            TRACE_REASON_UNSUPPORTED_CAPABILITY,
            202,
        );

        first.join().unwrap();
        second.join().unwrap();
        let (last_generation, changes) = reader.join().unwrap();
        assert_eq!(last_generation, ROUNDS * 2);
        assert!(changes >= ROUNDS);
    }
}
