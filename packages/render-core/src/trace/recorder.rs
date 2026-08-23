use std::sync::Arc;
use std::time::Instant;

use super::generated_schema_v2::{
    TRACE_ACTION_SIGNAL, TRACE_PRIORITY_CORRECTNESS, TRACE_PRIORITY_HEALTH,
    TRACE_PRIORITY_PERFORMANCE, TRACE_PRODUCER_NATIVE_RENDER, TRACE_RECORD_KIND_FRAME_SUMMARY,
    TRACE_RECORD_KIND_INCIDENT_START, TRACE_SUBJECT_PROFILER, TRACE_V2_MAX_JSON_SAFE_INTEGER,
};
use super::record::{TraceRecord, TraceRef};

pub const DEFAULT_LIGHT_MAX_AGE_MS: u64 = 2_000;
pub const DEFAULT_LIGHT_MAX_BYTES: usize = 16 * 1024 * 1024;
pub const DEFAULT_POST_TRIGGER_MS: u64 = 1_000;
pub const DEFAULT_MAX_INCIDENT_DURATION_MS: u64 = 5_000;
pub const DEFAULT_INCIDENT_MAX_BYTES: usize = 32 * 1024 * 1024;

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
}

impl Default for TraceRecorderConfig {
    fn default() -> Self {
        Self {
            light_max_age_ms: DEFAULT_LIGHT_MAX_AGE_MS,
            light_max_bytes: DEFAULT_LIGHT_MAX_BYTES,
            post_trigger_ms: DEFAULT_POST_TRIGGER_MS,
            max_incident_duration_ms: DEFAULT_MAX_INCIDENT_DURATION_MS,
            incident_max_bytes: DEFAULT_INCIDENT_MAX_BYTES,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RecorderAllocationSeam {
    pub backing_capacity_records: usize,
    pub growth_count: u64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TraceRecorderSnapshot {
    pub records: Vec<TraceRecord>,
    pub retained_bytes: usize,
    pub active_max_bytes: usize,
    pub mode: TraceMode,
    pub incident_id: Option<u64>,
}

pub struct NativeTraceRecorder {
    config: TraceRecorderConfig,
    clock: Arc<dyn TraceClock>,
    records: Vec<TraceRecord>,
    next_producer_seq: u64,
    next_incident_id: u64,
    mode: TraceMode,
    incident_id: Option<u64>,
    incident_started_ms: u64,
    deep_until_ms: u64,
    completed_incident_len: usize,
    losses: Box<[u64]>,
    growth_count: u64,
}

impl NativeTraceRecorder {
    pub fn new(config: TraceRecorderConfig) -> Self {
        Self::with_clock(config, Arc::new(InstantTraceClock::default()))
    }

    pub fn with_clock(config: TraceRecorderConfig, clock: Arc<dyn TraceClock>) -> Self {
        let record_bytes = TraceRecord::native_bytes().max(1);
        let capacity = config.incident_max_bytes.max(config.light_max_bytes) / record_bytes;
        Self {
            config,
            clock,
            records: Vec::with_capacity(capacity),
            next_producer_seq: 1,
            next_incident_id: 1,
            mode: TraceMode::Light,
            incident_id: None,
            incident_started_ms: 0,
            deep_until_ms: 0,
            completed_incident_len: 0,
            losses: vec![0; 3 * (u16::MAX as usize + 1)].into_boxed_slice(),
            growth_count: 0,
        }
    }

    pub fn record(&mut self, mut record: TraceRecord) -> Option<TraceRef> {
        let now = self.clock.now_ms();
        self.refresh(now);
        self.expire_light(now);
        record.monotonic_ms = now;
        record.producer_id = TRACE_PRODUCER_NATIVE_RENDER;
        record.producer_seq = self.next_producer_seq;
        record.incident_id = if self.mode == TraceMode::Deep {
            self.incident_id.unwrap_or(0)
        } else {
            0
        };
        if record.producer_seq > TRACE_V2_MAX_JSON_SAFE_INTEGER || !self.admit(record) {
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
        frame_id: u64,
        duration_us: u32,
        changed_count: u32,
        painted_count: u32,
    ) -> Option<TraceRef> {
        let mut record = TraceRecord::new(
            TRACE_RECORD_KIND_FRAME_SUMMARY,
            super::generated_schema_v2::TRACE_PRIORITY_PERFORMANCE,
            scope_id,
        );
        record.context_flags = 1;
        record.scene_revision = frame_id.min(TRACE_V2_MAX_JSON_SAFE_INTEGER);
        record.duration_us = duration_us;
        record.count = changed_count;
        record.sample_total = painted_count;
        self.record(record)
    }

    pub fn trigger(&mut self, reason_id: u16, scope_id: u16) -> Option<u64> {
        let now = self.clock.now_ms();
        self.refresh(now);
        if let Some(incident_id) = self.incident_id {
            if self.mode == TraceMode::Deep {
                let cap = self
                    .incident_started_ms
                    .saturating_add(self.config.max_incident_duration_ms);
                self.deep_until_ms = now.saturating_add(self.config.post_trigger_ms).min(cap);
            }
            return Some(incident_id);
        }
        self.expire_light(now);
        let incident_id = self.next_incident_id;
        for record in &mut self.records {
            record.incident_id = incident_id;
        }
        self.mode = TraceMode::Deep;
        self.incident_id = Some(incident_id);
        self.completed_incident_len = 0;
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
            for record in &mut self.records {
                record.incident_id = 0;
            }
            self.mode = TraceMode::Light;
            self.incident_id = None;
            return None;
        }
        self.next_incident_id += 1;
        Some(incident_id)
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
            records: self.records.clone(),
            retained_bytes: self.retained_bytes(),
            active_max_bytes: self.active_max_bytes(),
            mode: self.mode,
            incident_id: self.incident_id,
        }
    }

    pub fn take_prefix(&mut self, max_bytes: usize) -> Vec<TraceRecord> {
        let count = self.prefix_count(max_bytes);
        let taken = self.records[..count].to_vec();
        self.discard_prefix(count);
        taken
    }

    pub fn next_producer_seq(&self) -> u64 {
        self.next_producer_seq
    }

    pub fn loss_count(&self, priority_id: u16, scope_id: u16) -> u64 {
        priority_index(priority_id)
            .map(|priority| self.losses[priority * (u16::MAX as usize + 1) + scope_id as usize])
            .unwrap_or(0)
    }

    pub fn total_losses(&self) -> u64 {
        self.losses.iter().sum()
    }

    pub fn allocation_seam(&self) -> RecorderAllocationSeam {
        RecorderAllocationSeam {
            backing_capacity_records: self.records.capacity(),
            growth_count: self.growth_count,
        }
    }

    pub(crate) fn prefix_records(&self, max_records: usize) -> &[TraceRecord] {
        &self.records[..max_records.min(self.records.len())]
    }

    pub(crate) fn discard_prefix(&mut self, count: usize) {
        if count == 0 {
            return;
        }
        self.records.drain(..count);
        self.completed_incident_len = self.completed_incident_len.saturating_sub(count);
        if self.completed_incident_len == 0
            && self.incident_id.is_some()
            && self.mode == TraceMode::Light
        {
            self.incident_id = None;
        }
    }

    fn prefix_count(&self, max_bytes: usize) -> usize {
        (max_bytes / TraceRecord::native_bytes()).min(self.records.len())
    }

    fn active_max_bytes(&self) -> usize {
        if self.mode == TraceMode::Deep {
            self.config.incident_max_bytes
        } else {
            self.completed_incident_len * TraceRecord::native_bytes() + self.config.light_max_bytes
        }
    }

    fn retained_bytes(&self) -> usize {
        self.records.len() * TraceRecord::native_bytes()
    }

    fn refresh(&mut self, now: u64) {
        if self.mode == TraceMode::Deep && now >= self.deep_until_ms {
            self.mode = TraceMode::Light;
            self.completed_incident_len = self.records.len();
        }
    }

    fn expire_light(&mut self, now: u64) {
        if self.mode == TraceMode::Deep {
            return;
        }
        let max_age = self.config.light_max_age_ms;
        let expired = self
            .records
            .iter()
            .skip(self.completed_incident_len)
            .take_while(|record| now.saturating_sub(record.monotonic_ms) > max_age)
            .count();
        if expired > 0 {
            self.records
                .drain(self.completed_incident_len..self.completed_incident_len + expired);
        }
    }

    fn admit(&mut self, record: TraceRecord) -> bool {
        let segment_start = if self.mode == TraceMode::Deep {
            0
        } else {
            self.completed_incident_len
        };
        let segment_max_records = if self.mode == TraceMode::Deep {
            self.config.incident_max_bytes
        } else {
            self.config.light_max_bytes
        } / TraceRecord::native_bytes();
        if segment_max_records == 0 {
            self.count_loss(record.priority_id, record.scope_id);
            return false;
        }
        while self.records.len().saturating_sub(segment_start) >= segment_max_records {
            let candidate = self
                .records
                .iter()
                .enumerate()
                .skip(segment_start)
                .filter(|(_, retained)| retained.priority_id <= record.priority_id)
                .min_by_key(|(_, retained)| retained.priority_id)
                .map(|(index, _)| index);
            let Some(index) = candidate else {
                self.count_loss(record.priority_id, record.scope_id);
                return false;
            };
            let evicted = self.records.remove(index);
            self.count_loss(evicted.priority_id, evicted.scope_id);
        }
        if self.records.len() == self.records.capacity() {
            self.growth_count += 1;
        }
        self.records.push(record);
        true
    }

    fn count_loss(&mut self, priority_id: u16, scope_id: u16) {
        if let Some(priority) = priority_index(priority_id) {
            let index = priority * (u16::MAX as usize + 1) + scope_id as usize;
            self.losses[index] = self.losses[index].saturating_add(1);
        }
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
