use std::sync::Arc;
use std::time::Instant;

use super::generated_schema_v2::{
    TRACE_ACTION_DROP, TRACE_ACTION_SIGNAL, TRACE_LOSS_SOURCE_CAUSAL_OVERFLOW,
    TRACE_LOSS_SOURCE_NATIVE_RECORDER, TRACE_LOSS_SOURCE_NATIVE_RUNTIME,
    TRACE_PRIORITY_CORRECTNESS, TRACE_PRIORITY_HEALTH, TRACE_PRIORITY_PERFORMANCE,
    TRACE_PRODUCER_NATIVE_RENDER, TRACE_REASON_MANUAL, TRACE_REASON_RECORDS_DROPPED,
    TRACE_REASON_SINK_DEGRADED, TRACE_RECORD_KIND_FRAME_SUMMARY, TRACE_RECORD_KIND_INCIDENT_START,
    TRACE_RECORD_KIND_PROFILER_HEALTH, TRACE_RECORD_KIND_RECORDS_DROPPED,
    TRACE_RECORD_KIND_TRACE_CAPABILITIES, TRACE_SUBJECT_PROFILER, TRACE_SUBJECT_SESSION,
    TRACE_SUBJECT_TRANSPORT, TRACE_V2_MAX_JSON_SAFE_INTEGER,
};
use super::record::{LossLedger, NumericSample, TraceRecord, TraceRef};

pub const DEFAULT_LIGHT_MAX_AGE_MS: u64 = 2_000;
pub const DEFAULT_LIGHT_MAX_BYTES: usize = 16 * 1024 * 1024;
pub const DEFAULT_POST_TRIGGER_MS: u64 = 1_000;
pub const DEFAULT_MAX_INCIDENT_DURATION_MS: u64 = 5_000;
pub const DEFAULT_INCIDENT_MAX_BYTES: usize = 32 * 1024 * 1024;
const NONE: usize = usize::MAX;
const LOSS_PRIORITY_COUNT: usize = 3;
const LOSS_SCOPE_COUNT: usize = u16::MAX as usize + 1;
const LOSS_SOURCE_COUNT: usize = 4;
const LOSS_CELL_COUNT: usize = LOSS_SOURCE_COUNT * LOSS_PRIORITY_COUNT * LOSS_SCOPE_COUNT;
const TRACE_SITE_RECORDER_DROP: u16 = 14;
const TRACE_SITE_RUNTIME_ENCODE_DEGRADED: u16 = 15;
const TRACE_SITE_RUNTIME_FULL_DEGRADED: u16 = 16;
const TRACE_SITE_RUNTIME_CLOSED_DEGRADED: u16 = 17;

pub trait TraceClock: Send + Sync + 'static {
    fn now_ms(&self) -> u64;
}

pub struct InstantTraceClock {
    started: Instant,
}
impl Default for InstantTraceClock {
    fn default() -> Self {
        Self {
            started: Instant::now(),
        }
    }
}
impl TraceClock for InstantTraceClock {
    fn now_ms(&self) -> u64 {
        self.started.elapsed().as_millis().min(u128::from(u64::MAX)) as u64
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TraceMode {
    Light,
    Deep,
}

#[derive(Clone, Copy, Debug)]
pub struct TraceRecorderConfig {
    pub light_max_age_ms: u64,
    pub light_max_bytes: usize,
    pub post_trigger_ms: u64,
    pub max_incident_duration_ms: u64,
    pub incident_max_bytes: usize,
    pub initial_producer_seq: u64,
}
impl Default for TraceRecorderConfig {
    fn default() -> Self {
        Self {
            light_max_age_ms: DEFAULT_LIGHT_MAX_AGE_MS,
            light_max_bytes: DEFAULT_LIGHT_MAX_BYTES,
            post_trigger_ms: DEFAULT_POST_TRIGGER_MS,
            max_incident_duration_ms: DEFAULT_MAX_INCIDENT_DURATION_MS,
            incident_max_bytes: DEFAULT_INCIDENT_MAX_BYTES,
            initial_producer_seq: 1,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RecorderAllocationSeam {
    pub backing_ptr: usize,
    pub backing_len_records: usize,
    pub backing_capacity_records: usize,
    pub growth_count: u64,
    pub element_shift_count: u64,
    pub last_admission_slot_touches: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct NativeLossJournalAllocationSeam {
    pub cumulative_ptr: usize,
    pub cumulative_len: usize,
    pub unreported_ptr: usize,
    pub unreported_len: usize,
    pub dirty_fifo_ptr: usize,
    pub dirty_fifo_len: usize,
    pub membership_ptr: usize,
    pub membership_len: usize,
    pub growth_count: u64,
    pub last_update_touches: u64,
    pub pending_slot_capacity: usize,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum NativeLossSource {
    RecorderDrop = 0,
    RuntimeEncode = 1,
    RuntimeFull = 2,
    RuntimeClosed = 3,
}

#[derive(Clone, Copy)]
struct PendingNativeLossReport {
    record: TraceRecord,
    key: usize,
    segment: u64,
}

struct NativeLossJournal {
    cumulative: Box<[u64]>,
    unreported: Box<[u64]>,
    dirty_fifo: Box<[usize]>,
    membership: Box<[bool]>,
    dirty_head: usize,
    dirty_len: usize,
    pending: Option<PendingNativeLossReport>,
    last_update_touches: u64,
    ledger: LossLedger,
}

impl NativeLossJournal {
    fn new() -> Self {
        Self {
            cumulative: vec![0; LOSS_CELL_COUNT].into_boxed_slice(),
            unreported: vec![0; LOSS_CELL_COUNT].into_boxed_slice(),
            dirty_fifo: vec![NONE; LOSS_CELL_COUNT].into_boxed_slice(),
            membership: vec![false; LOSS_CELL_COUNT].into_boxed_slice(),
            dirty_head: 0,
            dirty_len: 0,
            pending: None,
            last_update_touches: 0,
            ledger: LossLedger::default(),
        }
    }

    fn count(&mut self, source: NativeLossSource, priority_id: u16, scope_id: u16, count: u64) {
        self.last_update_touches = 0;
        if count == 0 {
            return;
        }
        self.ledger.record(source.loss_source_id(), count);
        let Some(priority) = priority_index(priority_id) else {
            return;
        };
        let key = ((source as usize * LOSS_PRIORITY_COUNT + priority) * LOSS_SCOPE_COUNT)
            + scope_id as usize;
        self.cumulative[key] = self.cumulative[key]
            .saturating_add(count)
            .min(TRACE_V2_MAX_JSON_SAFE_INTEGER);
        self.last_update_touches += 1;
        self.unreported[key] = self.unreported[key]
            .saturating_add(count)
            .min(TRACE_V2_MAX_JSON_SAFE_INTEGER);
        self.last_update_touches += 1;
        if self.membership[key] {
            return;
        }
        debug_assert!(self.dirty_len < self.dirty_fifo.len());
        let tail = (self.dirty_head + self.dirty_len) % self.dirty_fifo.len();
        self.dirty_fifo[tail] = key;
        self.dirty_len += 1;
        self.membership[key] = true;
        self.last_update_touches += 3;
    }

    fn prepare_pending(&mut self, producer_seq: u64, monotonic_ms: u64) -> bool {
        if self.pending.is_some() {
            return false;
        }
        if self.dirty_len == 0 {
            return false;
        }
        let key = self.dirty_fifo[self.dirty_head];
        self.dirty_fifo[self.dirty_head] = NONE;
        self.dirty_head = (self.dirty_head + 1) % self.dirty_fifo.len();
        self.dirty_len -= 1;
        let segment = self.unreported[key].min(u64::from(u32::MAX));
        debug_assert!(segment > 0);
        let (source, priority_id, scope_id) = decode_loss_key(key);
        let (record_kind_id, site_id, subject_id, reason_id) = match source {
            NativeLossSource::RecorderDrop => (
                TRACE_RECORD_KIND_RECORDS_DROPPED,
                TRACE_SITE_RECORDER_DROP,
                TRACE_SUBJECT_PROFILER,
                TRACE_REASON_RECORDS_DROPPED,
            ),
            NativeLossSource::RuntimeEncode => (
                TRACE_RECORD_KIND_PROFILER_HEALTH,
                TRACE_SITE_RUNTIME_ENCODE_DEGRADED,
                TRACE_SUBJECT_TRANSPORT,
                TRACE_REASON_SINK_DEGRADED,
            ),
            NativeLossSource::RuntimeFull => (
                TRACE_RECORD_KIND_PROFILER_HEALTH,
                TRACE_SITE_RUNTIME_FULL_DEGRADED,
                TRACE_SUBJECT_TRANSPORT,
                TRACE_REASON_SINK_DEGRADED,
            ),
            NativeLossSource::RuntimeClosed => (
                TRACE_RECORD_KIND_PROFILER_HEALTH,
                TRACE_SITE_RUNTIME_CLOSED_DEGRADED,
                TRACE_SUBJECT_TRANSPORT,
                TRACE_REASON_SINK_DEGRADED,
            ),
        };
        let mut record = TraceRecord::new(record_kind_id, TRACE_PRIORITY_HEALTH, scope_id);
        record.producer_seq = producer_seq;
        record.monotonic_ms = monotonic_ms;
        record.site_id = site_id;
        record.action_id = TRACE_ACTION_DROP;
        record.subject_id = subject_id;
        record.reason_id = reason_id;
        record.count = segment as u32;
        record.sample_count = 1;
        record.samples[0] = NumericSample {
            subject_id: u64::from(subject_id),
            score: i64::from(priority_id),
        };
        self.pending = Some(PendingNativeLossReport {
            record,
            key,
            segment,
        });
        true
    }

    fn pending_record(&self) -> Option<TraceRecord> {
        self.pending.map(|pending| pending.record)
    }

    fn acknowledge_pending(&mut self) {
        let Some(pending) = self.pending.take() else {
            return;
        };
        debug_assert!(self.unreported[pending.key] >= pending.segment);
        let (source, _, _) = decode_loss_key(pending.key);
        self.ledger.report(source.loss_source_id(), pending.segment);
        self.unreported[pending.key] -= pending.segment;
        if self.unreported[pending.key] == 0 {
            self.membership[pending.key] = false;
            return;
        }
        debug_assert!(self.dirty_len < self.dirty_fifo.len());
        let tail = (self.dirty_head + self.dirty_len) % self.dirty_fifo.len();
        self.dirty_fifo[tail] = pending.key;
        self.dirty_len += 1;
    }

    fn has_unresolved(&self) -> bool {
        self.pending.is_some() || self.dirty_len != 0
    }

    fn cumulative(&self, source: NativeLossSource, priority_id: u16, scope_id: u16) -> u64 {
        let Some(priority) = priority_index(priority_id) else {
            return 0;
        };
        let key = ((source as usize * LOSS_PRIORITY_COUNT + priority) * LOSS_SCOPE_COUNT)
            + scope_id as usize;
        self.cumulative[key]
    }

    fn recorder_total(&self) -> u64 {
        self.source_total(NativeLossSource::RecorderDrop)
    }

    fn source_total(&self, source: NativeLossSource) -> u64 {
        let start = source as usize * LOSS_PRIORITY_COUNT * LOSS_SCOPE_COUNT;
        self.cumulative[start..start + LOSS_PRIORITY_COUNT * LOSS_SCOPE_COUNT]
            .iter()
            .copied()
            .fold(0u64, u64::saturating_add)
    }

    fn allocation_seam(&self) -> NativeLossJournalAllocationSeam {
        NativeLossJournalAllocationSeam {
            cumulative_ptr: self.cumulative.as_ptr() as usize,
            cumulative_len: self.cumulative.len(),
            unreported_ptr: self.unreported.as_ptr() as usize,
            unreported_len: self.unreported.len(),
            dirty_fifo_ptr: self.dirty_fifo.as_ptr() as usize,
            dirty_fifo_len: self.dirty_fifo.len(),
            membership_ptr: self.membership.as_ptr() as usize,
            membership_len: self.membership.len(),
            growth_count: 0,
            last_update_touches: self.last_update_touches,
            pending_slot_capacity: 1,
        }
    }

    fn losses_for_stop(&mut self) -> Vec<(u16, u64, u64)> {
        self.ledger.losses_for_stop()
    }

    fn terminal_losses(&self) -> [(u16, u64, u64); 3] {
        [
            TRACE_LOSS_SOURCE_NATIVE_RECORDER,
            TRACE_LOSS_SOURCE_NATIVE_RUNTIME,
            TRACE_LOSS_SOURCE_CAUSAL_OVERFLOW,
        ]
        .map(|source_id| {
            let (count, reported) = self.ledger.totals(source_id);
            (source_id, count, reported)
        })
    }

    fn clear_terminal_losses(&mut self) {
        self.cumulative.fill(0);
        self.unreported.fill(0);
        self.dirty_fifo.fill(NONE);
        self.membership.fill(false);
        self.dirty_head = 0;
        self.dirty_len = 0;
        self.pending = None;
        self.last_update_touches = 0;
        self.ledger.clear();
    }

    fn record_causal_overflow(&mut self, count: u64) {
        self.ledger.record(TRACE_LOSS_SOURCE_CAUSAL_OVERFLOW, count);
    }

    fn report_causal_overflow(&mut self, count: u64) {
        self.ledger.report(TRACE_LOSS_SOURCE_CAUSAL_OVERFLOW, count);
    }
}

impl NativeLossSource {
    fn loss_source_id(self) -> u16 {
        match self {
            Self::RecorderDrop => TRACE_LOSS_SOURCE_NATIVE_RECORDER,
            Self::RuntimeEncode | Self::RuntimeFull | Self::RuntimeClosed => {
                TRACE_LOSS_SOURCE_NATIVE_RUNTIME
            }
        }
    }
}

fn decode_loss_key(key: usize) -> (NativeLossSource, u16, u16) {
    let source_priority = key / LOSS_SCOPE_COUNT;
    let source = match source_priority / LOSS_PRIORITY_COUNT {
        0 => NativeLossSource::RecorderDrop,
        1 => NativeLossSource::RuntimeEncode,
        2 => NativeLossSource::RuntimeFull,
        3 => NativeLossSource::RuntimeClosed,
        _ => unreachable!("validated native loss source"),
    };
    let priority_id = (source_priority % LOSS_PRIORITY_COUNT) as u16 + TRACE_PRIORITY_PERFORMANCE;
    let scope_id = (key % LOSS_SCOPE_COUNT) as u16;
    (source, priority_id, scope_id)
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TraceRecorderSnapshot {
    pub records: Vec<TraceRecord>,
    pub retained_bytes: usize,
    pub active_max_bytes: usize,
    pub mode: TraceMode,
    pub incident_id: Option<u64>,
}

#[derive(Clone, Copy)]
struct Slot {
    record: TraceRecord,
    chronological_prev: usize,
    chronological_next: usize,
    lane_prev: usize,
    lane_next: usize,
    free_next: usize,
}
impl Slot {
    fn empty(free_next: usize) -> Self {
        Self {
            record: TraceRecord::new(
                TRACE_RECORD_KIND_FRAME_SUMMARY,
                TRACE_PRIORITY_PERFORMANCE,
                0,
            ),
            chronological_prev: NONE,
            chronological_next: NONE,
            lane_prev: NONE,
            lane_next: NONE,
            free_next,
        }
    }
}

#[derive(Clone, Copy)]
struct Lane {
    head: usize,
    tail: usize,
}
impl Default for Lane {
    fn default() -> Self {
        Self {
            head: NONE,
            tail: NONE,
        }
    }
}

/// Fixed-capacity storage with intrusive chronology, active priority lanes, and
/// free-list reuse. Completed evidence is a chronological prefix; the active
/// LIGHT/DEEP segment owns the lane lists.
struct RecordArena {
    slots: Vec<Slot>,
    initial_backing_ptr: usize,
    initial_backing_len: usize,
    initial_backing_capacity: usize,
    backing_regression_count: u64,
    element_shift_count: u64,
    free_head: usize,
    chronological_head: usize,
    chronological_tail: usize,
    active_head: usize,
    lanes: [Lane; 3],
    completed_len: usize,
    active_len: usize,
}
impl RecordArena {
    fn new(capacity: usize) -> Self {
        let mut slots = Vec::with_capacity(capacity);
        for index in 0..capacity {
            slots.push(Slot::empty(if index + 1 < capacity {
                index + 1
            } else {
                NONE
            }));
        }
        let initial_backing_ptr = slots.as_ptr() as usize;
        let initial_backing_len = slots.len();
        let initial_backing_capacity = slots.capacity();
        Self {
            slots,
            initial_backing_ptr,
            initial_backing_len,
            initial_backing_capacity,
            backing_regression_count: 0,
            element_shift_count: 0,
            free_head: if capacity == 0 { NONE } else { 0 },
            chronological_head: NONE,
            chronological_tail: NONE,
            active_head: NONE,
            lanes: [Lane::default(); 3],
            completed_len: 0,
            active_len: 0,
        }
    }
    fn capacity(&self) -> usize {
        self.slots.capacity()
    }
    fn backing_is_stable(&self) -> bool {
        self.slots.as_ptr() as usize == self.initial_backing_ptr
            && self.slots.len() == self.initial_backing_len
            && self.slots.capacity() == self.initial_backing_capacity
    }
    fn verify_backing_invariants(&mut self) {
        if !self.backing_is_stable() {
            self.backing_regression_count = self.backing_regression_count.saturating_add(1);
            self.element_shift_count = self
                .element_shift_count
                .saturating_add(self.initial_backing_len.max(self.slots.len()) as u64);
        }
    }
    fn len(&self) -> usize {
        self.completed_len + self.active_len
    }
    fn insert_active(&mut self, record: TraceRecord, touches: &mut u64) -> Option<usize> {
        let index = non_none(self.free_head)?;
        *touches += 1;
        self.free_head = self.slots[index].free_next;
        let lane_index = priority_index(record.priority_id)?;
        let chronological_prev = self.chronological_tail;
        let lane_prev = self.lanes[lane_index].tail;
        self.slots[index] = Slot {
            record,
            chronological_prev,
            chronological_next: NONE,
            lane_prev,
            lane_next: NONE,
            free_next: NONE,
        };
        if chronological_prev == NONE {
            self.chronological_head = index;
        } else {
            *touches += 1;
            self.slots[chronological_prev].chronological_next = index;
        }
        self.chronological_tail = index;
        if self.active_head == NONE {
            self.active_head = index;
        }
        if lane_prev == NONE {
            self.lanes[lane_index].head = index;
        } else {
            *touches += 1;
            self.slots[lane_prev].lane_next = index;
        }
        self.lanes[lane_index].tail = index;
        self.active_len += 1;
        Some(index)
    }
    fn oldest_strictly_lower(&self, incoming: u16) -> Option<usize> {
        match incoming {
            TRACE_PRIORITY_PERFORMANCE => None,
            TRACE_PRIORITY_CORRECTNESS => non_none(self.lanes[0].head),
            TRACE_PRIORITY_HEALTH => {
                non_none(self.lanes[0].head).or_else(|| non_none(self.lanes[1].head))
            }
            _ => None,
        }
    }
    fn remove_active(&mut self, index: usize, touches: &mut u64) -> TraceRecord {
        let slot = self.slots[index];
        *touches += 1;
        self.unlink_chronological(index, slot, touches);
        let lane = priority_index(slot.record.priority_id).expect("admitted priority");
        if slot.lane_prev == NONE {
            self.lanes[lane].head = slot.lane_next;
        } else {
            *touches += 1;
            self.slots[slot.lane_prev].lane_next = slot.lane_next;
        }
        if slot.lane_next == NONE {
            self.lanes[lane].tail = slot.lane_prev;
        } else {
            *touches += 1;
            self.slots[slot.lane_next].lane_prev = slot.lane_prev;
        }
        if self.active_head == index {
            self.active_head = slot.chronological_next;
        }
        self.active_len -= 1;
        self.release(index);
        slot.record
    }
    fn remove_completed_head(&mut self, touches: &mut u64) -> TraceRecord {
        let index = self.chronological_head;
        let slot = self.slots[index];
        *touches += 1;
        self.unlink_chronological(index, slot, touches);
        self.completed_len -= 1;
        self.release(index);
        slot.record
    }
    fn unlink_chronological(&mut self, index: usize, slot: Slot, touches: &mut u64) {
        if slot.chronological_prev == NONE {
            self.chronological_head = slot.chronological_next;
        } else {
            *touches += 1;
            self.slots[slot.chronological_prev].chronological_next = slot.chronological_next;
        }
        if slot.chronological_next == NONE {
            self.chronological_tail = slot.chronological_prev;
        } else {
            *touches += 1;
            self.slots[slot.chronological_next].chronological_prev = slot.chronological_prev;
        }
        if self.active_head == index {
            self.active_head = slot.chronological_next;
        }
    }
    fn release(&mut self, index: usize) {
        self.slots[index].free_next = self.free_head;
        self.slots[index].chronological_prev = NONE;
        self.slots[index].chronological_next = NONE;
        self.slots[index].lane_prev = NONE;
        self.slots[index].lane_next = NONE;
        self.free_head = index;
    }
    fn complete_active(&mut self) {
        self.completed_len += self.active_len;
        self.active_len = 0;
        self.active_head = NONE;
        self.lanes = [Lane::default(); 3];
    }
    fn first_active(&self) -> Option<usize> {
        non_none(self.active_head)
    }
    fn chronological_next(&self, index: usize) -> usize {
        self.slots[index].chronological_next
    }
    fn record(&self, index: usize) -> TraceRecord {
        self.slots[index].record
    }
}
fn non_none(index: usize) -> Option<usize> {
    if index == NONE {
        None
    } else {
        Some(index)
    }
}

pub struct NativeTraceRecorder {
    config: TraceRecorderConfig,
    clock: Arc<dyn TraceClock>,
    arena: RecordArena,
    capability: Option<TraceRecord>,
    next_producer_seq: u64,
    next_incident_id: u64,
    mode: TraceMode,
    incident_id: Option<u64>,
    incident_started_ms: u64,
    deep_until_ms: u64,
    loss_journal: NativeLossJournal,
    last_admission_slot_touches: u64,
}
impl NativeTraceRecorder {
    pub fn new(config: TraceRecorderConfig) -> Self {
        Self::with_clock(config, Arc::new(InstantTraceClock::default()))
    }
    pub fn with_clock(config: TraceRecorderConfig, clock: Arc<dyn TraceClock>) -> Self {
        let bytes = TraceRecord::native_bytes().max(1);
        let capacity = (config.light_max_bytes / bytes)
            .checked_add(config.incident_max_bytes / bytes)
            .expect("trace arena capacity overflow");
        let mut capability =
            (config.initial_producer_seq <= TRACE_V2_MAX_JSON_SAFE_INTEGER).then(|| {
                let mut record = TraceRecord::new(
                    TRACE_RECORD_KIND_TRACE_CAPABILITIES,
                    TRACE_PRIORITY_HEALTH,
                    1,
                );
                record.producer_id = TRACE_PRODUCER_NATIVE_RENDER;
                record.producer_seq = config.initial_producer_seq;
                record.monotonic_ms = clock.now_ms().min(TRACE_V2_MAX_JSON_SAFE_INTEGER);
                record.action_id = TRACE_ACTION_SIGNAL;
                record.subject_id = TRACE_SUBJECT_SESSION;
                record.reason_id = TRACE_REASON_MANUAL;
                record
            });
        if capability
            .as_ref()
            .is_some_and(|record| record.validate(false).is_err())
        {
            capability = None;
        }
        let next_producer_seq = config
            .initial_producer_seq
            .saturating_add(u64::from(capability.is_some()));
        Self {
            config,
            clock,
            arena: RecordArena::new(capacity),
            capability,
            next_producer_seq,
            next_incident_id: 1,
            mode: TraceMode::Light,
            incident_id: None,
            incident_started_ms: 0,
            deep_until_ms: 0,
            loss_journal: NativeLossJournal::new(),
            last_admission_slot_touches: 0,
        }
    }
    pub fn record(&mut self, mut record: TraceRecord) -> Option<TraceRef> {
        self.last_admission_slot_touches = 0;
        if record.validate(true).is_err() {
            self.count_loss(record.priority_id, record.scope_id);
            return None;
        }
        let now = self.clock.now_ms();
        self.refresh(now);
        self.expire_light(now);
        if self.next_producer_seq > TRACE_V2_MAX_JSON_SAFE_INTEGER {
            self.count_loss(record.priority_id, record.scope_id);
            return None;
        }
        record.monotonic_ms = now;
        record.producer_id = TRACE_PRODUCER_NATIVE_RENDER;
        record.producer_seq = self.next_producer_seq;
        record.incident_id = if self.mode == TraceMode::Deep {
            self.incident_id.unwrap_or(0)
        } else {
            0
        };
        if record.validate(false).is_err() {
            self.count_loss(record.priority_id, record.scope_id);
            return None;
        }
        if !self.admit(record) {
            return None;
        }
        let trace_ref = TraceRef {
            producer_id: record.producer_id,
            producer_seq: record.producer_seq,
        };
        self.next_producer_seq += 1;
        Some(trace_ref)
    }
    pub fn record_frame_summary(
        &mut self,
        scope_id: u16,
        native_frame_id: u64,
        scene_revision: u64,
        duration_us: u32,
        changed_count: u32,
        painted_count: u32,
    ) -> Option<TraceRef> {
        let mut record = TraceRecord::new(
            TRACE_RECORD_KIND_FRAME_SUMMARY,
            TRACE_PRIORITY_PERFORMANCE,
            scope_id,
        );
        record.native_frame_id = native_frame_id;
        record.context_flags = 1;
        record.scene_revision = scene_revision;
        record.duration_us = duration_us;
        record.count = changed_count;
        record.sample_total = painted_count;
        self.record(record)
    }
    pub fn trigger(&mut self, reason_id: u16, scope_id: u16) -> Option<u64> {
        let now = self.clock.now_ms();
        self.refresh(now);
        if let Some(id) = self.incident_id {
            if self.mode == TraceMode::Deep {
                let cap = self
                    .incident_started_ms
                    .saturating_add(self.config.max_incident_duration_ms);
                self.deep_until_ms = now.saturating_add(self.config.post_trigger_ms).min(cap);
                return Some(id);
            }
            self.count_loss(TRACE_PRIORITY_HEALTH, scope_id);
            return None;
        }
        self.expire_light(now);
        if self.next_incident_id > TRACE_V2_MAX_JSON_SAFE_INTEGER {
            self.count_loss(TRACE_PRIORITY_HEALTH, scope_id);
            return None;
        }
        let id = self.next_incident_id;
        self.mode = TraceMode::Deep;
        self.incident_id = Some(id);
        self.incident_started_ms = now;
        self.deep_until_ms = now
            .saturating_add(self.config.post_trigger_ms)
            .min(now.saturating_add(self.config.max_incident_duration_ms));
        let mut marker = TraceRecord::new(
            TRACE_RECORD_KIND_INCIDENT_START,
            TRACE_PRIORITY_HEALTH,
            scope_id,
        );
        marker.action_id = TRACE_ACTION_SIGNAL;
        marker.subject_id = TRACE_SUBJECT_PROFILER;
        marker.reason_id = reason_id;
        if self.record(marker).is_none() {
            self.mode = TraceMode::Light;
            self.incident_id = None;
            return None;
        }
        self.next_incident_id += 1;
        Some(id)
    }
    pub fn mode(&mut self) -> TraceMode {
        let now = self.clock.now_ms();
        self.refresh(now);
        self.mode
    }
    pub fn snapshot(&mut self) -> TraceRecorderSnapshot {
        let now = self.clock.now_ms();
        self.refresh(now);
        self.expire_light(now);
        TraceRecorderSnapshot {
            records: self.prefix_records(self.retained_len()).collect(),
            retained_bytes: self.retained_bytes(),
            active_max_bytes: self.active_max_bytes(),
            mode: self.mode,
            incident_id: self.incident_id,
        }
    }
    pub fn take_prefix(&mut self, max_bytes: usize) -> Vec<TraceRecord> {
        let count = (max_bytes / TraceRecord::native_bytes()).min(self.retained_len());
        let records = self.prefix_records(count).collect();
        self.discard_prefix(count);
        records
    }
    pub fn next_producer_seq(&self) -> u64 {
        self.next_producer_seq
    }
    pub fn loss_count(&self, priority_id: u16, scope_id: u16) -> u64 {
        self.loss_journal
            .cumulative(NativeLossSource::RecorderDrop, priority_id, scope_id)
    }
    pub fn total_losses(&self) -> u64 {
        self.loss_journal.recorder_total()
    }
    pub fn losses_for_stop(&mut self) -> Vec<(u16, u64, u64)> {
        self.loss_journal.losses_for_stop()
    }
    pub(crate) fn terminal_losses(&self) -> [(u16, u64, u64); 3] {
        self.loss_journal.terminal_losses()
    }
    pub(crate) fn clear_terminal_losses(&mut self) {
        self.loss_journal.clear_terminal_losses();
    }
    pub fn allocation_seam(&self) -> RecorderAllocationSeam {
        RecorderAllocationSeam {
            backing_ptr: self.arena.slots.as_ptr() as usize,
            backing_len_records: self.arena.slots.len(),
            backing_capacity_records: self.arena.capacity(),
            growth_count: self.arena.backing_regression_count,
            element_shift_count: self.arena.element_shift_count,
            last_admission_slot_touches: self.last_admission_slot_touches,
        }
    }
    pub(crate) fn prefix_records(&self, max_records: usize) -> TraceRecordIter<'_> {
        TraceRecordIter {
            capability: self.capability,
            arena: &self.arena,
            next: self.arena.chronological_head,
            remaining: max_records.min(self.retained_len()),
            position: 0,
            incident_coverage: if self.mode == TraceMode::Deep {
                self.arena.len()
            } else {
                self.arena.completed_len
            },
            incident_id: self.incident_id.unwrap_or(0),
        }
    }
    pub(crate) fn retained_len(&self) -> usize {
        self.arena.len() + usize::from(self.capability.is_some())
    }
    #[cfg(test)]
    pub(crate) fn count_runtime_loss(
        &mut self,
        source: NativeLossSource,
        priority_id: u16,
        scope_id: u16,
        count: u64,
    ) {
        self.loss_journal
            .count(source, priority_id, scope_id, count);
    }
    pub(crate) fn prepare_loss_report(&mut self) -> Option<TraceRecord> {
        if let Some(record) = self.loss_journal.pending_record() {
            return Some(record);
        }
        if self.next_producer_seq > TRACE_V2_MAX_JSON_SAFE_INTEGER {
            return None;
        }
        let now = self.clock.now_ms().min(TRACE_V2_MAX_JSON_SAFE_INTEGER);
        if self
            .loss_journal
            .prepare_pending(self.next_producer_seq, now)
        {
            self.next_producer_seq += 1;
        }
        self.loss_journal.pending_record()
    }
    pub(crate) fn pending_loss_report(&self) -> Option<TraceRecord> {
        self.loss_journal.pending_record()
    }
    pub(crate) fn loss_drain_plan(&self, max_records: usize) -> (usize, bool) {
        let Some(pending) = self.loss_journal.pending_record() else {
            return (max_records.min(self.retained_len()), false);
        };
        let normal_count = self
            .prefix_records(max_records)
            .take_while(|record| record.producer_seq < pending.producer_seq)
            .count();
        let next_normal = self.prefix_records(normal_count + 1).nth(normal_count);
        let no_older_normal_remains =
            next_normal.is_none_or(|record| record.producer_seq > pending.producer_seq);
        (
            normal_count,
            normal_count < max_records && no_older_normal_remains,
        )
    }
    pub(crate) fn count_runtime_attempt_loss(
        &mut self,
        source: NativeLossSource,
        normal_count: usize,
        includes_pending: bool,
    ) {
        let pending = includes_pending
            .then(|| self.loss_journal.pending_record())
            .flatten();
        let arena = &self.arena;
        let journal = &mut self.loss_journal;
        let records = TraceRecordIter {
            capability: self.capability,
            arena,
            next: arena.chronological_head,
            remaining: normal_count.min(arena.len() + usize::from(self.capability.is_some())),
            position: 0,
            incident_coverage: if self.mode == TraceMode::Deep {
                arena.len()
            } else {
                arena.completed_len
            },
            incident_id: self.incident_id.unwrap_or(0),
        };
        for record in records.chain(pending) {
            journal.count(source, record.priority_id, record.scope_id, 1);
        }
    }
    pub(crate) fn acknowledge_loss_report(&mut self) {
        self.loss_journal.acknowledge_pending();
    }
    pub(crate) fn record_causal_overflow(&mut self, count: u64) {
        self.loss_journal.record_causal_overflow(count);
    }
    pub(crate) fn report_causal_overflow(&mut self, count: u64) {
        self.loss_journal.report_causal_overflow(count);
    }
    pub(crate) fn has_unresolved_loss(&self) -> bool {
        self.loss_journal.has_unresolved()
    }
    pub(crate) fn runtime_loss_count(
        &self,
        source: NativeLossSource,
        priority_id: u16,
        scope_id: u16,
    ) -> u64 {
        self.loss_journal.cumulative(source, priority_id, scope_id)
    }
    pub fn loss_journal_allocation_seam(&self) -> NativeLossJournalAllocationSeam {
        self.loss_journal.allocation_seam()
    }
    pub(crate) fn discard_prefix(&mut self, count: usize) {
        let mut remaining = count.min(self.retained_len());
        if remaining > 0 && self.capability.take().is_some() {
            remaining -= 1;
        }
        let mut touches = 0;
        for _ in 0..remaining.min(self.arena.len()) {
            if self.arena.completed_len > 0 {
                self.arena.remove_completed_head(&mut touches);
            } else {
                let head = self.arena.first_active().expect("active prefix");
                self.arena.remove_active(head, &mut touches);
            }
        }
        if self.arena.completed_len == 0
            && self.incident_id.is_some()
            && self.mode == TraceMode::Light
        {
            self.incident_id = None;
        }
    }
    fn active_max_bytes(&self) -> usize {
        self.arena.completed_len * TraceRecord::native_bytes()
            + if self.mode == TraceMode::Deep {
                self.config.incident_max_bytes
            } else {
                self.config.light_max_bytes
            }
    }
    fn retained_bytes(&self) -> usize {
        self.arena.len() * TraceRecord::native_bytes()
    }
    fn refresh(&mut self, now: u64) {
        if self.mode == TraceMode::Deep && now >= self.deep_until_ms {
            self.mode = TraceMode::Light;
            self.arena.complete_active();
            if self.arena.completed_len == 0 {
                self.incident_id = None;
            }
        }
    }
    fn expire_light(&mut self, now: u64) {
        if self.mode == TraceMode::Deep {
            return;
        }
        let mut touches = 0;
        while let Some(index) = self.arena.first_active() {
            let record = self.arena.record(index);
            if now.saturating_sub(record.monotonic_ms) <= self.config.light_max_age_ms {
                break;
            }
            self.arena.remove_active(index, &mut touches);
        }
        self.last_admission_slot_touches += touches;
    }
    fn admit(&mut self, record: TraceRecord) -> bool {
        self.arena.verify_backing_invariants();
        let admitted = self.admit_validated(record);
        self.arena.verify_backing_invariants();
        admitted
    }
    fn admit_validated(&mut self, record: TraceRecord) -> bool {
        let max = if self.mode == TraceMode::Deep {
            self.config.incident_max_bytes
        } else {
            self.config.light_max_bytes
        } / TraceRecord::native_bytes();
        if max == 0 {
            self.count_loss(record.priority_id, record.scope_id);
            return false;
        }
        while self.arena.active_len >= max {
            let Some(index) = self.arena.oldest_strictly_lower(record.priority_id) else {
                self.count_loss(record.priority_id, record.scope_id);
                return false;
            };
            let evicted = self
                .arena
                .remove_active(index, &mut self.last_admission_slot_touches);
            self.count_loss(evicted.priority_id, evicted.scope_id);
        }
        if self
            .arena
            .insert_active(record, &mut self.last_admission_slot_touches)
            .is_none()
        {
            self.count_loss(record.priority_id, record.scope_id);
            return false;
        }
        true
    }
    fn count_loss(&mut self, priority_id: u16, scope_id: u16) {
        self.loss_journal
            .count(NativeLossSource::RecorderDrop, priority_id, scope_id, 1);
    }
}

pub(crate) struct TraceRecordIter<'a> {
    capability: Option<TraceRecord>,
    arena: &'a RecordArena,
    next: usize,
    remaining: usize,
    position: usize,
    incident_coverage: usize,
    incident_id: u64,
}
impl Iterator for TraceRecordIter<'_> {
    type Item = TraceRecord;
    fn next(&mut self) -> Option<Self::Item> {
        if self.remaining == 0 {
            return None;
        }
        if let Some(record) = self.capability.take() {
            self.remaining -= 1;
            return Some(record);
        }
        if self.next == NONE {
            return None;
        }
        let index = self.next;
        let mut record = self.arena.record(index);
        self.next = self.arena.chronological_next(index);
        if self.position < self.incident_coverage {
            record.incident_id = self.incident_id;
        }
        self.position += 1;
        self.remaining -= 1;
        Some(record)
    }
}
fn priority_index(priority_id: u16) -> Option<usize> {
    match priority_id {
        TRACE_PRIORITY_PERFORMANCE => Some(0),
        TRACE_PRIORITY_CORRECTNESS => Some(1),
        TRACE_PRIORITY_HEALTH => Some(2),
        _ => None,
    }
}
