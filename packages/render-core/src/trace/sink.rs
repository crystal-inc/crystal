use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, TryLockError};
use std::thread::{self, JoinHandle};
use std::time::Duration;

use super::generated_schema_v2::*;
use super::record::{NumericSample, TraceRecord, TraceRecordError, TraceRef};
use super::recorder::{
    InstantTraceClock, NativeLossJournalAllocationSeam, NativeLossSource, NativeTraceRecorder,
    TraceClock, TraceRecorderConfig, TraceRecorderSnapshot,
};

const MAX_BATCH_BYTES: usize = 32 * 1024 * 1024;
const WIRE_RECORD_BYTES: usize = 455;
// The lower JSON-safe bits identify the profile generation. The two high bits
// form a bounded render-thread/stop-thread handshake: stop first closes active
// admission, then refuses to finalize while a mutation is in flight or any
// producer-2 record/report admitted during that generation remains unresolved.
const NATIVE_EVIDENCE_DRAINING: u64 = 1 << 62;
const NATIVE_EVIDENCE_UNRESOLVED: u64 = 1 << 63;
const NATIVE_EVIDENCE_GENERATION_MASK: u64 = TRACE_V2_MAX_JSON_SAFE_INTEGER;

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
        mut records: impl Iterator<Item = TraceRecord>,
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
        for _ in 0..record_count {
            let record = records.next().ok_or(TraceBatchError::InvalidCount)?;
            encode_record(&mut bytes, &record)?;
        }
        if records.next().is_some() {
            return Err(TraceBatchError::InvalidCount);
        }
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

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct WatchdogHeartbeat {
    pub heartbeat_seq: u64,
    pub monotonic_ms: u64,
    pub last_ts_ref: Option<TraceRef>,
    pub scene_revision: Option<u64>,
    pub viewport_revision: Option<u64>,
    pub input_seq: Option<u64>,
    pub gesture_seq: Option<u64>,
    pub scenario_step_seq: Option<u64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WatchdogError {
    InvalidSession,
    InvalidHeartbeat,
    StaleHeartbeat,
    Exhausted,
    SinkUnavailable,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WatchdogTickOutcome {
    Idle,
    Pending(TraceSinkStatus),
    IncidentStarted(TraceSinkStatus),
}

struct WatchdogSession {
    generation: u64,
    heartbeat_interval_ms: u64,
    deadline_ms: u64,
    latest: Option<WatchdogHeartbeat>,
    incident_id: Option<u64>,
    recovery_requested: bool,
}

struct PendingWatchdogBatch {
    batch: TraceBatch,
    closes_incident: bool,
    reports_losses: Option<(u64, u64, bool)>,
}

struct WatchdogState {
    session: Option<WatchdogSession>,
    next_producer_seq: u64,
    next_incident_id: u64,
    pending: Option<PendingWatchdogBatch>,
    full_count: u64,
    closed_count: u64,
    reported_full_count: u64,
    reported_closed_count: u64,
    loss_counter_exhausted: bool,
    loss_exhaustion_reported: bool,
}

impl Default for WatchdogState {
    fn default() -> Self {
        Self {
            session: None,
            next_producer_seq: 1,
            next_incident_id: 1,
            pending: None,
            full_count: 0,
            closed_count: 0,
            reported_full_count: 0,
            reported_closed_count: 0,
            loss_counter_exhausted: false,
            loss_exhaustion_reported: false,
        }
    }
}

struct WatchdogShared {
    clock: Arc<dyn TraceClock>,
    sink: Option<Arc<dyn TraceSink>>,
    latest_native_seq: AtomicU64,
    latest_native_generation: AtomicU64,
    active_session_generation: AtomicU64,
    unresolved_native_evidence: AtomicU64,
    terminal_native_losses: [AtomicU64; 6],
    terminal_native_has_retained_records: AtomicBool,
    terminal_native_carried_generation: AtomicU64,
    state: Mutex<WatchdogState>,
}

impl Default for WatchdogShared {
    fn default() -> Self {
        Self {
            clock: Arc::new(InstantTraceClock::default()),
            sink: None,
            latest_native_seq: AtomicU64::new(0),
            latest_native_generation: AtomicU64::new(0),
            active_session_generation: AtomicU64::new(0),
            unresolved_native_evidence: AtomicU64::new(0),
            terminal_native_losses: std::array::from_fn(|_| AtomicU64::new(0)),
            terminal_native_has_retained_records: AtomicBool::new(false),
            terminal_native_carried_generation: AtomicU64::new(0),
            state: Mutex::new(WatchdogState::default()),
        }
    }
}

#[derive(Clone)]
pub struct NativeTraceControl {
    state: Arc<ControlState>,
    watchdog: Arc<WatchdogShared>,
}

impl Default for NativeTraceControl {
    fn default() -> Self {
        Self {
            state: Arc::new(ControlState::default()),
            watchdog: Arc::new(WatchdogShared::default()),
        }
    }
}

impl NativeTraceControl {
    /// DEV probes may collect only during an explicitly active recording.
    #[cfg(debug_assertions)]
    pub fn is_recording_active(&self) -> bool {
        self.recording_generation() != 0
    }

    #[cfg(debug_assertions)]
    pub fn recording_generation(&self) -> u64 {
        self.watchdog
            .active_session_generation
            .load(Ordering::Acquire)
    }

    fn with_watchdog(sink: Arc<dyn TraceSink>, clock: Arc<dyn TraceClock>) -> Self {
        Self {
            state: Arc::new(ControlState::default()),
            watchdog: Arc::new(WatchdogShared {
                clock,
                sink: Some(sink),
                latest_native_seq: AtomicU64::new(0),
                latest_native_generation: AtomicU64::new(0),
                active_session_generation: AtomicU64::new(0),
                unresolved_native_evidence: AtomicU64::new(0),
                terminal_native_losses: std::array::from_fn(|_| AtomicU64::new(0)),
                terminal_native_has_retained_records: AtomicBool::new(false),
                terminal_native_carried_generation: AtomicU64::new(0),
                state: Mutex::new(WatchdogState::default()),
            }),
        }
    }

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

    pub fn start_watchdog(
        &self,
        session_generation: u64,
        advertised_heartbeat_interval_ms: u64,
    ) -> Result<(), WatchdogError> {
        if session_generation == 0
            || session_generation > TRACE_V2_MAX_JSON_SAFE_INTEGER
            || advertised_heartbeat_interval_ms == 0
            || advertised_heartbeat_interval_ms > TRACE_V2_MAX_JSON_SAFE_INTEGER
        {
            return Err(WatchdogError::InvalidSession);
        }
        let now = self
            .watchdog
            .clock
            .now_ms()
            .min(TRACE_V2_MAX_JSON_SAFE_INTEGER);
        let deadline = watchdog_deadline(now, advertised_heartbeat_interval_ms);
        let mut state = self
            .watchdog
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        match state.session.as_ref() {
            Some(session)
                if session.generation == session_generation
                    && session.heartbeat_interval_ms == advertised_heartbeat_interval_ms =>
            {
                return Ok(())
            }
            Some(_) => return Err(WatchdogError::InvalidSession),
            None => {}
        }
        state.loss_exhaustion_reported = false;
        for counter in &self.watchdog.terminal_native_losses {
            counter.store(0, Ordering::Release);
        }
        self.watchdog
            .terminal_native_has_retained_records
            .store(false, Ordering::Release);
        self.watchdog
            .latest_native_generation
            .store(0, Ordering::Release);
        self.watchdog.latest_native_seq.store(0, Ordering::Release);
        self.watchdog
            .unresolved_native_evidence
            .store(session_generation, Ordering::Release);
        self.watchdog
            .active_session_generation
            .store(session_generation, Ordering::Release);
        state.session = Some(WatchdogSession {
            generation: session_generation,
            heartbeat_interval_ms: advertised_heartbeat_interval_ms,
            deadline_ms: deadline,
            latest: None,
            incident_id: None,
            recovery_requested: false,
        });
        Ok(())
    }

    pub fn prepare_watchdog_start(
        &self,
        expected_session_generation: Option<u64>,
    ) -> Result<(), WatchdogError> {
        let mut state = self
            .watchdog
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let Some(session_generation) = state.session.as_ref().map(|session| session.generation)
        else {
            if self
                .watchdog
                .active_session_generation
                .load(Ordering::Acquire)
                == 0
            {
                self.watchdog
                    .unresolved_native_evidence
                    .store(0, Ordering::Release);
            }
            return Ok(());
        };
        if expected_session_generation == Some(session_generation) {
            return Ok(());
        }
        if native_evidence_has_pending(
            self.watchdog
                .unresolved_native_evidence
                .load(Ordering::Acquire),
            session_generation,
        ) {
            return Err(WatchdogError::SinkUnavailable);
        }
        if watchdog_has_unresolved_evidence(&state) {
            return Err(WatchdogError::SinkUnavailable);
        }
        self.stop_watchdog_locked(&mut state, session_generation, false)?;
        if state.session.is_some() {
            return Err(WatchdogError::SinkUnavailable);
        }
        Ok(())
    }

    pub fn watchdog_heartbeat(
        &self,
        session_generation: u64,
        heartbeat: WatchdogHeartbeat,
    ) -> Result<Option<TraceSinkStatus>, WatchdogError> {
        validate_watchdog_heartbeat(&heartbeat)?;
        let now = self
            .watchdog
            .clock
            .now_ms()
            .min(TRACE_V2_MAX_JSON_SAFE_INTEGER);
        let mut state = self
            .watchdog
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let session = state
            .session
            .as_mut()
            .ok_or(WatchdogError::InvalidSession)?;
        if session.generation != session_generation {
            return Err(WatchdogError::InvalidSession);
        }
        if let Some(latest) = session.latest {
            if heartbeat.heartbeat_seq < latest.heartbeat_seq
                || heartbeat.monotonic_ms < latest.monotonic_ms
            {
                return Err(WatchdogError::StaleHeartbeat);
            }
            if heartbeat.heartbeat_seq == latest.heartbeat_seq {
                return if heartbeat == latest {
                    Ok(None)
                } else {
                    Err(WatchdogError::StaleHeartbeat)
                };
            }
        }
        session.latest = Some(heartbeat);
        session.deadline_ms = watchdog_deadline(now, session.heartbeat_interval_ms);
        let incident_id = session.incident_id;
        if incident_id.is_none() {
            return Ok(None);
        }
        session.recovery_requested = true;
        let _ = session;
        self.advance_recovery_locked(&mut state, now)
    }

    pub fn watchdog_tick(&self) -> WatchdogTickOutcome {
        let now = self
            .watchdog
            .clock
            .now_ms()
            .min(TRACE_V2_MAX_JSON_SAFE_INTEGER);
        let mut state = self
            .watchdog
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let has_deferred_work = state.pending.is_some()
            || state.full_count != state.reported_full_count
            || state.closed_count != state.reported_closed_count
            || (state.loss_counter_exhausted && !state.loss_exhaustion_reported)
            || state
                .session
                .as_ref()
                .is_some_and(|session| session.recovery_requested);
        if has_deferred_work {
            return match self.advance_recovery_locked(&mut state, now) {
                Ok(Some(status)) => WatchdogTickOutcome::Pending(status),
                Ok(None) => WatchdogTickOutcome::Idle,
                Err(_) => WatchdogTickOutcome::Pending(TraceSinkStatus::Closed),
            };
        }
        let Some(session) = state.session.as_ref() else {
            return WatchdogTickOutcome::Idle;
        };
        if session.incident_id.is_some() || now < session.deadline_ms {
            return WatchdogTickOutcome::Idle;
        }
        if state.next_incident_id > TRACE_V2_MAX_JSON_SAFE_INTEGER {
            return WatchdogTickOutcome::Pending(TraceSinkStatus::Closed);
        }
        let incident_id = state.next_incident_id;
        state.next_incident_id += 1;
        if let Some(session) = state.session.as_mut() {
            session.incident_id = Some(incident_id);
        }
        let session_generation = state
            .session
            .as_ref()
            .map(|session| session.generation)
            .unwrap_or(0);
        let batch = match build_watchdog_incident(
            &mut state,
            now,
            incident_id,
            self.latest_native_seq_for(session_generation),
        ) {
            Ok(batch) => batch,
            Err(_) => return WatchdogTickOutcome::Pending(TraceSinkStatus::Closed),
        };
        let status = self.emit_locked(
            &mut state,
            PendingWatchdogBatch {
                batch,
                closes_incident: false,
                reports_losses: None,
            },
        );
        drop(state);
        self.request_trigger(TRACE_REASON_HEARTBEAT_MISSING, 8);
        WatchdogTickOutcome::IncidentStarted(status)
    }

    pub fn stop_watchdog(&self, session_generation: u64) -> Result<(), WatchdogError> {
        let mut state = self
            .watchdog
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        self.stop_watchdog_locked(&mut state, session_generation, false)
    }

    pub fn stop_watchdog_with_terminal_loss_fallback(
        &self,
        session_generation: u64,
    ) -> Result<(), WatchdogError> {
        let mut state = self
            .watchdog
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        self.stop_watchdog_locked(&mut state, session_generation, true)
    }

    pub fn losses_for_stop(&self) -> Vec<(u16, u64, u64)> {
        [
            TRACE_LOSS_SOURCE_NATIVE_RECORDER,
            TRACE_LOSS_SOURCE_NATIVE_RUNTIME,
            TRACE_LOSS_SOURCE_CAUSAL_OVERFLOW,
        ]
        .into_iter()
        .enumerate()
        .filter_map(|(index, source_id)| {
            let count = self.watchdog.terminal_native_losses[index * 2].load(Ordering::Acquire);
            (count != 0).then(|| {
                let reported = self.watchdog.terminal_native_losses[index * 2 + 1]
                    .load(Ordering::Acquire)
                    .min(count);
                (source_id, count, reported)
            })
        })
        .collect()
    }

    fn stop_watchdog_locked(
        &self,
        state: &mut WatchdogState,
        session_generation: u64,
        allow_terminal_loss_fallback: bool,
    ) -> Result<(), WatchdogError> {
        let Some(session) = state.session.as_ref() else {
            return Ok(());
        };
        if session.generation != session_generation {
            return Err(WatchdogError::InvalidSession);
        }
        match self.watchdog.active_session_generation.compare_exchange(
            session_generation,
            0,
            Ordering::AcqRel,
            Ordering::Acquire,
        ) {
            Ok(_) | Err(0) => {}
            Err(_) => return Err(WatchdogError::InvalidSession),
        }
        let native_evidence = self
            .watchdog
            .unresolved_native_evidence
            .load(Ordering::Acquire);
        let native_evidence_pending =
            native_evidence_has_pending(native_evidence, session_generation);
        let carrying_terminal_loss = native_evidence_pending
            && allow_terminal_loss_fallback
            && native_evidence & NATIVE_EVIDENCE_DRAINING == 0
            && !self
                .watchdog
                .terminal_native_has_retained_records
                .load(Ordering::Acquire)
            && self
                .losses_for_stop()
                .iter()
                .any(|(_, count, reported)| reported < count);
        if native_evidence_pending && !carrying_terminal_loss {
            return self.retry_native_stop(session_generation);
        }
        if !carrying_terminal_loss {
            self.watchdog
                .unresolved_native_evidence
                .store(0, Ordering::Release);
        }
        let pending_was_loss_report = state
            .pending
            .as_ref()
            .is_some_and(|pending| pending.reports_losses.is_some());
        let _ = self.flush_pending_locked(state);
        if state.pending.is_some() {
            return self.retry_native_stop(session_generation);
        }
        if pending_was_loss_report && watchdog_has_unreported_sink_loss(state) {
            return self.retry_native_stop(session_generation);
        }
        if !pending_was_loss_report {
            let sink_loss_status = match self.report_sink_losses_locked(state) {
                Ok(status) => status,
                Err(error) => {
                    self.rearm_native_generation(session_generation);
                    return Err(error);
                }
            };
            if sink_loss_status.is_some_and(|status| status != TraceSinkStatus::Accepted) {
                return self.retry_native_stop(session_generation);
            }
            if watchdog_has_unreported_sink_loss(state) {
                return self.retry_native_stop(session_generation);
            }
        }
        if let Some(incident_id) = state.session.as_ref().and_then(|active| active.incident_id) {
            let now = self
                .watchdog
                .clock
                .now_ms()
                .min(TRACE_V2_MAX_JSON_SAFE_INTEGER);
            let batch = match build_watchdog_stop(state, now, incident_id) {
                Ok(batch) => batch,
                Err(error) => {
                    self.rearm_native_generation(session_generation);
                    return Err(error);
                }
            };
            let status = self.emit_locked(
                state,
                PendingWatchdogBatch {
                    batch,
                    closes_incident: true,
                    reports_losses: None,
                },
            );
            if status != TraceSinkStatus::Accepted {
                return self.retry_native_stop(session_generation);
            }
        }
        if carrying_terminal_loss {
            self.watchdog
                .unresolved_native_evidence
                .store(0, Ordering::Release);
            self.watchdog
                .terminal_native_carried_generation
                .store(session_generation, Ordering::Release);
        }
        state.session = None;
        self.watchdog
            .latest_native_generation
            .store(0, Ordering::Release);
        self.watchdog.latest_native_seq.store(0, Ordering::Release);
        Ok(())
    }

    fn retry_native_stop(&self, session_generation: u64) -> Result<(), WatchdogError> {
        self.rearm_native_generation(session_generation);
        Err(WatchdogError::SinkUnavailable)
    }

    fn rearm_native_generation(&self, session_generation: u64) {
        let evidence = self
            .watchdog
            .unresolved_native_evidence
            .load(Ordering::Acquire);
        if evidence & NATIVE_EVIDENCE_GENERATION_MASK != session_generation {
            self.watchdog
                .unresolved_native_evidence
                .store(session_generation, Ordering::Release);
        }
        let _ = self.watchdog.active_session_generation.compare_exchange(
            0,
            session_generation,
            Ordering::AcqRel,
            Ordering::Acquire,
        );
    }

    fn publish_native_ref(&self, session_generation: u64, trace_ref: TraceRef) {
        if session_generation == 0
            || trace_ref.producer_id != TRACE_PRODUCER_NATIVE_RENDER
            || self
                .watchdog
                .active_session_generation
                .load(Ordering::Acquire)
                != session_generation
        {
            return;
        }
        self.watchdog
            .latest_native_seq
            .store(trace_ref.producer_seq, Ordering::Release);
        self.watchdog
            .latest_native_generation
            .store(session_generation, Ordering::Release);
        if self
            .watchdog
            .active_session_generation
            .load(Ordering::Acquire)
            != session_generation
        {
            self.watchdog
                .latest_native_generation
                .store(0, Ordering::Release);
        }
    }

    fn latest_native_seq_for(&self, session_generation: u64) -> u64 {
        if session_generation == 0
            || self
                .watchdog
                .latest_native_generation
                .load(Ordering::Acquire)
                != session_generation
        {
            return 0;
        }
        let sequence = self.watchdog.latest_native_seq.load(Ordering::Acquire);
        if self
            .watchdog
            .active_session_generation
            .load(Ordering::Acquire)
            != session_generation
            || self
                .watchdog
                .latest_native_generation
                .load(Ordering::Acquire)
                != session_generation
        {
            return 0;
        }
        sequence
    }

    fn advance_recovery_locked(
        &self,
        state: &mut WatchdogState,
        now: u64,
    ) -> Result<Option<TraceSinkStatus>, WatchdogError> {
        let mut latest_status = None;
        if state.pending.is_some() {
            let status = self
                .flush_pending_locked(state)
                .unwrap_or(TraceSinkStatus::Full);
            latest_status = Some(status);
            if status != TraceSinkStatus::Accepted {
                return Ok(latest_status);
            }
        }
        if let Some(status) = self.report_sink_losses_locked(state)? {
            latest_status = Some(status);
            if status != TraceSinkStatus::Accepted {
                return Ok(latest_status);
            }
        }
        let incident_id = state.session.as_ref().and_then(|session| {
            session
                .recovery_requested
                .then_some(session.incident_id)
                .flatten()
        });
        if let Some(incident_id) = incident_id {
            let batch = build_watchdog_stop(state, now, incident_id)?;
            latest_status = Some(self.emit_locked(
                state,
                PendingWatchdogBatch {
                    batch,
                    closes_incident: true,
                    reports_losses: None,
                },
            ));
        }
        Ok(latest_status)
    }

    fn flush_pending_locked(&self, state: &mut WatchdogState) -> Option<TraceSinkStatus> {
        let pending = state.pending.take()?;
        let status = self.try_emit(&pending.batch);
        match status {
            TraceSinkStatus::Accepted => {
                if let Some((full, closed, exhaustion)) = pending.reports_losses {
                    state.reported_full_count = full;
                    state.reported_closed_count = closed;
                    state.loss_exhaustion_reported = exhaustion;
                }
                if pending.closes_incident {
                    if let Some(session) = state.session.as_mut() {
                        session.incident_id = None;
                        session.recovery_requested = false;
                    }
                }
            }
            TraceSinkStatus::Full => {
                count_sink_loss(&mut state.full_count, &mut state.loss_counter_exhausted);
                state.pending = Some(pending);
            }
            TraceSinkStatus::Closed => {
                count_sink_loss(&mut state.closed_count, &mut state.loss_counter_exhausted);
                state.pending = Some(pending);
            }
        }
        Some(status)
    }

    fn emit_locked(
        &self,
        state: &mut WatchdogState,
        pending: PendingWatchdogBatch,
    ) -> TraceSinkStatus {
        let status = self.try_emit(&pending.batch);
        match status {
            TraceSinkStatus::Accepted => {
                if let Some((full, closed, exhaustion)) = pending.reports_losses {
                    state.reported_full_count = full;
                    state.reported_closed_count = closed;
                    state.loss_exhaustion_reported = exhaustion;
                }
                if pending.closes_incident {
                    if let Some(session) = state.session.as_mut() {
                        session.incident_id = None;
                        session.recovery_requested = false;
                    }
                }
            }
            TraceSinkStatus::Full => {
                count_sink_loss(&mut state.full_count, &mut state.loss_counter_exhausted);
                state.pending = Some(pending);
            }
            TraceSinkStatus::Closed => {
                count_sink_loss(&mut state.closed_count, &mut state.loss_counter_exhausted);
                state.pending = Some(pending);
            }
        }
        status
    }

    fn report_sink_losses_locked(
        &self,
        state: &mut WatchdogState,
    ) -> Result<Option<TraceSinkStatus>, WatchdogError> {
        let full_delta = state.full_count.saturating_sub(state.reported_full_count);
        let closed_delta = state
            .closed_count
            .saturating_sub(state.reported_closed_count);
        let exhaustion = state.loss_counter_exhausted;
        if full_delta == 0 && closed_delta == 0 && (!exhaustion || state.loss_exhaustion_reported) {
            return Ok(None);
        }
        let full_segment = full_delta.min(u64::from(u32::MAX));
        let closed_segment = closed_delta.min(u64::from(u32::MAX));
        let reported = (
            state.reported_full_count + full_segment,
            state.reported_closed_count + closed_segment,
            exhaustion,
        );
        let now = self
            .watchdog
            .clock
            .now_ms()
            .min(TRACE_V2_MAX_JSON_SAFE_INTEGER);
        let incident_id = state
            .session
            .as_ref()
            .and_then(|session| session.incident_id)
            .unwrap_or(0);
        let batch = build_watchdog_sink_health(
            state,
            now,
            incident_id,
            (full_segment, closed_segment),
            exhaustion,
        )?;
        Ok(Some(self.emit_locked(
            state,
            PendingWatchdogBatch {
                batch,
                closes_incident: false,
                reports_losses: Some(reported),
            },
        )))
    }

    fn try_emit(&self, batch: &TraceBatch) -> TraceSinkStatus {
        self.watchdog
            .sink
            .as_ref()
            .map_or(TraceSinkStatus::Closed, |sink| sink.try_emit(batch.clone()))
    }
}

fn watchdog_deadline(now: u64, advertised_interval_ms: u64) -> u64 {
    let interval = advertised_interval_ms.saturating_mul(4).max(1_000);
    now.saturating_add(interval)
        .min(TRACE_V2_MAX_JSON_SAFE_INTEGER)
}

fn watchdog_has_unresolved_evidence(state: &WatchdogState) -> bool {
    state.pending.is_some()
        || state.full_count != state.reported_full_count
        || state.closed_count != state.reported_closed_count
        || (state.loss_counter_exhausted && !state.loss_exhaustion_reported)
        || state
            .session
            .as_ref()
            .is_some_and(|session| session.incident_id.is_some() || session.recovery_requested)
}

fn native_evidence_has_pending(state: u64, session_generation: u64) -> bool {
    state & NATIVE_EVIDENCE_GENERATION_MASK == session_generation
        && state & (NATIVE_EVIDENCE_DRAINING | NATIVE_EVIDENCE_UNRESOLVED) != 0
}

fn watchdog_has_unreported_sink_loss(state: &WatchdogState) -> bool {
    state.full_count != state.reported_full_count
        || state.closed_count != state.reported_closed_count
        || (state.loss_counter_exhausted && !state.loss_exhaustion_reported)
}

fn count_sink_loss(counter: &mut u64, exhausted: &mut bool) {
    if *counter < TRACE_V2_MAX_JSON_SAFE_INTEGER {
        *counter += 1;
    } else {
        *exhausted = true;
    }
}

fn validate_watchdog_heartbeat(heartbeat: &WatchdogHeartbeat) -> Result<(), WatchdogError> {
    if heartbeat.heartbeat_seq == 0
        || heartbeat.heartbeat_seq > TRACE_V2_MAX_JSON_SAFE_INTEGER
        || heartbeat.monotonic_ms > TRACE_V2_MAX_JSON_SAFE_INTEGER
        || heartbeat.last_ts_ref.is_some_and(|trace_ref| {
            trace_ref.producer_id != TRACE_PRODUCER_TS
                || trace_ref.producer_seq == 0
                || trace_ref.producer_seq > TRACE_V2_MAX_JSON_SAFE_INTEGER
        })
        || [
            heartbeat.scene_revision,
            heartbeat.viewport_revision,
            heartbeat.input_seq,
            heartbeat.gesture_seq,
            heartbeat.scenario_step_seq,
        ]
        .into_iter()
        .flatten()
        .any(|value| value > TRACE_V2_MAX_JSON_SAFE_INTEGER)
    {
        return Err(WatchdogError::InvalidHeartbeat);
    }
    Ok(())
}

fn next_watchdog_record(
    state: &mut WatchdogState,
    now: u64,
    kind: u16,
    incident_id: u64,
) -> Result<TraceRecord, WatchdogError> {
    if state.next_producer_seq > TRACE_V2_MAX_JSON_SAFE_INTEGER {
        return Err(WatchdogError::Exhausted);
    }
    let mut record = TraceRecord::new(kind, TRACE_PRIORITY_HEALTH, 8);
    record.producer_id = TRACE_PRODUCER_NATIVE_WATCHDOG;
    record.producer_seq = state.next_producer_seq;
    record.monotonic_ms = now;
    record.incident_id = incident_id;
    if kind == TRACE_RECORD_KIND_TRACE_CAPABILITIES {
        record.scope_id = 1;
        record.action_id = TRACE_ACTION_SIGNAL;
        record.subject_id = TRACE_SUBJECT_SESSION;
        record.reason_id = TRACE_REASON_MANUAL;
    }
    state.next_producer_seq += 1;
    Ok(record)
}

fn apply_watchdog_context(record: &mut TraceRecord, heartbeat: WatchdogHeartbeat) {
    if let Some(trace_ref) = heartbeat.last_ts_ref {
        record.cause_refs[0] = trace_ref;
        record.cause_count = 1;
    }
    for (flag, target, value) in [
        (1, &mut record.scene_revision, heartbeat.scene_revision),
        (
            2,
            &mut record.viewport_revision,
            heartbeat.viewport_revision,
        ),
        (4, &mut record.input_seq, heartbeat.input_seq),
        (8, &mut record.gesture_seq, heartbeat.gesture_seq),
        (
            16,
            &mut record.scenario_step_seq,
            heartbeat.scenario_step_seq,
        ),
    ] {
        if let Some(value) = value {
            record.context_flags |= flag;
            *target = value;
        }
    }
}

fn build_watchdog_incident(
    state: &mut WatchdogState,
    now: u64,
    incident_id: u64,
    latest_native_seq: u64,
) -> Result<TraceBatch, WatchdogError> {
    let capability = (state.next_producer_seq == 1)
        .then(|| next_watchdog_record(state, now, TRACE_RECORD_KIND_TRACE_CAPABILITIES, 0));
    let capability = capability.transpose()?;
    let heartbeat = state.session.as_ref().and_then(|session| session.latest);
    let mut start =
        next_watchdog_record(state, now, TRACE_RECORD_KIND_INCIDENT_START, incident_id)?;
    start.site_id = 8;
    start.action_id = TRACE_ACTION_VERIFY;
    start.subject_id = TRACE_SUBJECT_PROFILER;
    start.reason_id = TRACE_REASON_HEARTBEAT_MISSING;
    if let Some(heartbeat) = heartbeat {
        apply_watchdog_context(&mut start, heartbeat);
    }
    if latest_native_seq > 0 && start.cause_count < TRACE_V2_MAX_CAUSE_REFS as u8 {
        start.cause_refs[start.cause_count as usize] = TraceRef {
            producer_id: TRACE_PRODUCER_NATIVE_RENDER,
            producer_seq: latest_native_seq,
        };
        start.cause_count += 1;
    }

    let mut unsupported =
        next_watchdog_record(state, now, TRACE_RECORD_KIND_PROFILER_HEALTH, incident_id)?;
    unsupported.action_id = TRACE_ACTION_VERIFY;
    unsupported.subject_id = TRACE_SUBJECT_PROFILER;
    unsupported.reason_id = TRACE_REASON_UNSUPPORTED_CAPABILITY;
    unsupported.count = 4;
    for (index, subject_id) in [
        TRACE_SUBJECT_QUEUE,
        TRACE_SUBJECT_TRANSPORT,
        TRACE_SUBJECT_GPU,
        TRACE_SUBJECT_PRESENT,
    ]
    .into_iter()
    .enumerate()
    {
        unsupported.samples[index] = NumericSample {
            subject_id: u64::from(subject_id),
            score: -1,
        };
    }
    unsupported.sample_count = 4;
    unsupported.sample_total = 4;

    let mut health =
        next_watchdog_record(state, now, TRACE_RECORD_KIND_PROFILER_HEALTH, incident_id)?;
    health.site_id = 8;
    health.action_id = TRACE_ACTION_VERIFY;
    health.subject_id = TRACE_SUBJECT_PROFILER;
    health.reason_id = TRACE_REASON_HEARTBEAT_MISSING;
    health.count = state.full_count.min(u64::from(u32::MAX)) as u32;
    health.sample_total = state.closed_count.min(u64::from(u32::MAX)) as u32;
    let mut records = Vec::with_capacity(4);
    records.extend(capability);
    records.extend([start, unsupported, health]);
    TraceBatch::encode(&records).map_err(|_| WatchdogError::Exhausted)
}

fn build_watchdog_stop(
    state: &mut WatchdogState,
    now: u64,
    incident_id: u64,
) -> Result<TraceBatch, WatchdogError> {
    let mut stop = next_watchdog_record(state, now, TRACE_RECORD_KIND_INCIDENT_STOP, incident_id)?;
    stop.site_id = 8;
    stop.action_id = TRACE_ACTION_VERIFY;
    stop.subject_id = TRACE_SUBJECT_PROFILER;
    stop.reason_id = TRACE_REASON_HEARTBEAT_MISSING;
    TraceBatch::encode(&[stop]).map_err(|_| WatchdogError::Exhausted)
}

fn build_watchdog_sink_health(
    state: &mut WatchdogState,
    now: u64,
    incident_id: u64,
    (full_count, closed_count): (u64, u64),
    exhausted: bool,
) -> Result<TraceBatch, WatchdogError> {
    let mut health =
        next_watchdog_record(state, now, TRACE_RECORD_KIND_PROFILER_HEALTH, incident_id)?;
    health.site_id = 8;
    health.action_id = TRACE_ACTION_VERIFY;
    health.subject_id = TRACE_SUBJECT_PROFILER;
    health.reason_id = if exhausted {
        TRACE_REASON_SINK_DEGRADED
    } else {
        TRACE_REASON_HEARTBEAT_MISSING
    };
    health.count = full_count as u32;
    health.sample_total = closed_count as u32;
    if exhausted {
        health.samples[0] = NumericSample {
            subject_id: u64::from(TRACE_SUBJECT_PROFILER),
            score: -1,
        };
        health.sample_count = 1;
    }
    TraceBatch::encode(&[health]).map_err(|_| WatchdogError::Exhausted)
}

pub struct NativeTraceWatchdog {
    stop: Arc<(Mutex<bool>, Condvar)>,
    worker: Option<JoinHandle<()>>,
}

impl NativeTraceWatchdog {
    pub fn spawn(control: NativeTraceControl) -> std::io::Result<Self> {
        let stop = Arc::new((Mutex::new(false), Condvar::new()));
        let worker_stop = Arc::clone(&stop);
        let worker = thread::Builder::new()
            .name("crystal-profile-watchdog".to_owned())
            .spawn(move || loop {
                let (lock, changed) = &*worker_stop;
                let stopping = lock
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner);
                let (stopping, _) = changed
                    .wait_timeout(stopping, Duration::from_millis(50))
                    .unwrap_or_else(std::sync::PoisonError::into_inner);
                if *stopping {
                    break;
                }
                drop(stopping);
                let _ = control.watchdog_tick();
            })?;
        Ok(Self {
            stop,
            worker: Some(worker),
        })
    }

    pub fn shutdown(mut self) {
        let (lock, changed) = &*self.stop;
        *lock
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = true;
        changed.notify_all();
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

impl Drop for NativeTraceWatchdog {
    fn drop(&mut self) {
        let (lock, changed) = &*self.stop;
        *lock
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = true;
        changed.notify_all();
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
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
    #[cfg(test)]
    force_next_encode_error: bool,
}

impl NativeTraceRuntime {
    pub fn new(config: TraceRecorderConfig, sink: Arc<dyn TraceSink>) -> Self {
        let clock: Arc<dyn TraceClock> = Arc::new(InstantTraceClock::default());
        Self::from_recorder(
            NativeTraceRecorder::with_clock(config, Arc::clone(&clock)),
            sink,
            clock,
        )
    }

    pub fn with_clock(
        config: TraceRecorderConfig,
        sink: Arc<dyn TraceSink>,
        clock: Arc<dyn TraceClock>,
    ) -> Self {
        Self::from_recorder(
            NativeTraceRecorder::with_clock(config, Arc::clone(&clock)),
            sink,
            clock,
        )
    }

    fn from_recorder(
        recorder: NativeTraceRecorder,
        sink: Arc<dyn TraceSink>,
        clock: Arc<dyn TraceClock>,
    ) -> Self {
        let control = NativeTraceControl::with_watchdog(Arc::clone(&sink), clock);
        Self {
            recorder,
            sink,
            control,
            observed_trigger_generation: 0,
            sink_losses: SinkLosses::default(),
            #[cfg(test)]
            force_next_encode_error: false,
        }
    }

    pub fn control(&self) -> NativeTraceControl {
        self.control.clone()
    }

    pub fn record(&mut self, record: TraceRecord) -> Option<TraceRef> {
        let session_generation = self.begin_session_mutation();
        self.apply_control();
        let result = self.recorder.record(record);
        self.finish_session_mutation(session_generation);
        result
    }

    pub fn trigger(&mut self, reason_id: u16, scope_id: u16) -> Option<u64> {
        let session_generation = self.begin_session_mutation();
        let result = self.recorder.trigger(reason_id, scope_id);
        self.finish_session_mutation(session_generation);
        result
    }

    pub fn drain_point(&mut self, max_bytes: usize) -> TraceSinkStatus {
        let session_generation = self.begin_session_mutation();
        self.apply_control();
        self.recorder.prepare_loss_report();
        let batch_limit = max_bytes.min(MAX_BATCH_BYTES);
        let wire_records = batch_limit.saturating_sub(TraceBatch::HEADER_BYTES) / WIRE_RECORD_BYTES;
        let (normal_count, includes_pending) = self.recorder.loss_drain_plan(wire_records);
        let attempted_count = normal_count + usize::from(includes_pending);
        if attempted_count > wire_records {
            self.finish_session_mutation(session_generation);
            return TraceSinkStatus::Full;
        }
        if attempted_count == 0
            && (self.recorder.retained_len() != 0 || self.recorder.has_unresolved_loss())
        {
            self.finish_session_mutation(session_generation);
            return TraceSinkStatus::Full;
        }
        if attempted_count == 0 {
            self.finish_session_mutation(session_generation);
            return TraceSinkStatus::Accepted;
        }
        let latest_frame_ref = self
            .recorder
            .prefix_records(normal_count)
            .filter(|record| {
                record.producer_id == TRACE_PRODUCER_NATIVE_RENDER
                    && record.record_kind_id == TRACE_RECORD_KIND_FRAME_SUMMARY
            })
            .last()
            .map(|record| TraceRef {
                producer_id: record.producer_id,
                producer_seq: record.producer_seq,
            });
        let causal_overflow_reported = self
            .recorder
            .prefix_records(normal_count)
            .filter(|record| record.site_id == 12 && record.sample_count > 0)
            .filter_map(|record| u64::try_from(record.samples[0].score).ok())
            .fold(0u64, u64::saturating_add)
            .min(TRACE_V2_MAX_JSON_SAFE_INTEGER);
        #[cfg(test)]
        let forced_encode_error = std::mem::take(&mut self.force_next_encode_error);
        #[cfg(not(test))]
        let forced_encode_error = false;
        let encoded = if forced_encode_error {
            Err(TraceBatchError::InvalidLength)
        } else if includes_pending {
            TraceBatch::encode_iter(
                self.recorder
                    .prefix_records(normal_count)
                    .chain(self.recorder.pending_loss_report()),
                attempted_count,
            )
        } else {
            TraceBatch::encode_iter(self.recorder.prefix_records(normal_count), attempted_count)
        };
        let batch = match encoded {
            Ok(batch) => batch,
            Err(_) => {
                if session_generation != 0 {
                    self.sink_losses.encode_error = self.sink_losses.encode_error.saturating_add(1);
                    self.recorder.count_runtime_attempt_loss(
                        NativeLossSource::RuntimeEncode,
                        normal_count,
                        includes_pending,
                    );
                }
                self.finish_session_mutation(session_generation);
                return TraceSinkStatus::Full;
            }
        };
        let status = self.sink.try_emit(batch);
        match status {
            TraceSinkStatus::Accepted => {
                self.recorder
                    .report_causal_overflow(causal_overflow_reported);
                self.recorder.discard_prefix(normal_count);
                if includes_pending {
                    self.recorder.acknowledge_loss_report();
                }
                if let Some(trace_ref) = latest_frame_ref {
                    self.control
                        .publish_native_ref(session_generation, trace_ref);
                }
            }
            TraceSinkStatus::Full => {
                if session_generation != 0 {
                    self.sink_losses.full = self.sink_losses.full.saturating_add(1);
                    self.recorder.count_runtime_attempt_loss(
                        NativeLossSource::RuntimeFull,
                        normal_count,
                        includes_pending,
                    );
                }
            }
            TraceSinkStatus::Closed => {
                if session_generation != 0 {
                    self.sink_losses.closed = self.sink_losses.closed.saturating_add(1);
                    self.recorder.count_runtime_attempt_loss(
                        NativeLossSource::RuntimeClosed,
                        normal_count,
                        includes_pending,
                    );
                }
            }
        }
        self.finish_session_mutation(session_generation);
        status
    }

    pub fn snapshot(&mut self) -> TraceRecorderSnapshot {
        let session_generation = self.begin_session_mutation();
        let snapshot = self.recorder.snapshot();
        self.finish_session_mutation(session_generation);
        snapshot
    }
    pub fn sink_losses(&self) -> SinkLosses {
        self.sink_losses
    }
    pub fn sink_loss_count(&self, priority_id: u16, scope_id: u16) -> u64 {
        [
            NativeLossSource::RuntimeEncode,
            NativeLossSource::RuntimeFull,
            NativeLossSource::RuntimeClosed,
        ]
        .into_iter()
        .map(|source| {
            self.recorder
                .runtime_loss_count(source, priority_id, scope_id)
        })
        .fold(0u64, u64::saturating_add)
    }
    pub fn losses_for_stop(&mut self) -> Vec<(u16, u64, u64)> {
        self.recorder.losses_for_stop()
    }
    pub fn count_causal_overflow(&mut self, count: u64) {
        let session_generation = self.begin_session_mutation();
        self.recorder.record_causal_overflow(count);
        self.finish_session_mutation(session_generation);
    }
    pub fn loss_journal_allocation_seam(&self) -> NativeLossJournalAllocationSeam {
        self.recorder.loss_journal_allocation_seam()
    }

    #[cfg(test)]
    fn seed_recorder_loss_for_test(&mut self, priority_id: u16, scope_id: u16, count: u64) {
        let session_generation = self.begin_session_mutation();
        self.recorder.count_runtime_loss(
            NativeLossSource::RecorderDrop,
            priority_id,
            scope_id,
            count,
        );
        self.finish_session_mutation(session_generation);
    }

    #[cfg(test)]
    fn force_next_encode_error_for_test(&mut self) {
        self.force_next_encode_error = true;
    }

    fn begin_session_mutation(&mut self) -> u64 {
        if self
            .control
            .watchdog
            .terminal_native_carried_generation
            .swap(0, Ordering::AcqRel)
            != 0
        {
            self.recorder.clear_terminal_losses();
        }
        let generation = self
            .control
            .watchdog
            .active_session_generation
            .load(Ordering::Acquire);
        if generation == 0 {
            return 0;
        }
        let observed = self
            .control
            .watchdog
            .unresolved_native_evidence
            .load(Ordering::Acquire);
        // One strong CAS is deliberate: this render-path seam is O(1) and never
        // spins against a concurrent stop. A lost race is classified after the
        // stop boundary rather than extending the generation.
        if observed & NATIVE_EVIDENCE_GENERATION_MASK != generation
            || observed & NATIVE_EVIDENCE_DRAINING != 0
            || self
                .control
                .watchdog
                .unresolved_native_evidence
                .compare_exchange(
                    observed,
                    observed | NATIVE_EVIDENCE_DRAINING,
                    Ordering::AcqRel,
                    Ordering::Acquire,
                )
                .is_err()
        {
            return 0;
        }
        if self
            .control
            .watchdog
            .active_session_generation
            .load(Ordering::Acquire)
            == generation
        {
            return generation;
        }
        self.finish_session_mutation(generation);
        0
    }

    fn finish_session_mutation(&mut self, generation: u64) {
        if generation == 0 {
            return;
        }
        let observed = self
            .control
            .watchdog
            .unresolved_native_evidence
            .load(Ordering::Acquire);
        if observed & NATIVE_EVIDENCE_GENERATION_MASK != generation {
            return;
        }
        for (index, (_, count, reported)) in self.recorder.terminal_losses().into_iter().enumerate()
        {
            self.control.watchdog.terminal_native_losses[index * 2].store(count, Ordering::Release);
            self.control.watchdog.terminal_native_losses[index * 2 + 1]
                .store(reported.min(count), Ordering::Release);
        }
        self.control
            .watchdog
            .terminal_native_has_retained_records
            .store(self.recorder.retained_len() != 0, Ordering::Release);
        let unresolved = if self.recorder.retained_len() != 0 || self.recorder.has_unresolved_loss()
        {
            NATIVE_EVIDENCE_UNRESOLVED
        } else {
            0
        };
        let _ = self
            .control
            .watchdog
            .unresolved_native_evidence
            .compare_exchange(
                observed,
                generation | unresolved,
                Ordering::AcqRel,
                Ordering::Acquire,
            );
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
    fn encode_iter_rejects_declared_record_count_mismatch() {
        let mut record = TraceRecord::new(
            TRACE_RECORD_KIND_FRAME_SUMMARY,
            TRACE_PRIORITY_PERFORMANCE,
            1,
        );
        record.producer_seq = 1;

        assert_eq!(
            TraceBatch::encode_iter(std::iter::empty(), 1).unwrap_err(),
            TraceBatchError::InvalidCount,
        );
        assert_eq!(
            TraceBatch::encode_iter([record, record].into_iter(), 1).unwrap_err(),
            TraceBatchError::InvalidCount,
        );
    }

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

    #[test]
    fn sink_loss_reporting_segments_exact_deltas_beyond_u32_max() {
        let sink = Arc::new(DrainTraceSink::new(8, 64 * 1024));
        let control =
            NativeTraceControl::with_watchdog(sink.clone(), Arc::new(InstantTraceClock::default()));
        control.start_watchdog(1, 250).unwrap();
        {
            let mut state = control.watchdog.state.lock().unwrap();
            state.full_count = u64::from(u32::MAX) - 1;
            assert_eq!(
                control.report_sink_losses_locked(&mut state).unwrap(),
                Some(TraceSinkStatus::Accepted)
            );
            state.full_count += 3;
            assert_eq!(
                control.report_sink_losses_locked(&mut state).unwrap(),
                Some(TraceSinkStatus::Accepted)
            );
            assert_eq!(state.reported_full_count, u64::from(u32::MAX) + 2);
        }
        let records = sink
            .drain(64 * 1024)
            .into_iter()
            .flat_map(|batch| batch.decode().unwrap())
            .collect::<Vec<_>>();
        assert_eq!(records[0].count, u32::MAX - 1);
        assert_eq!(records[1].count, 3);
    }

    #[test]
    fn sink_loss_counter_stops_at_json_safe_exhaustion() {
        let control = NativeTraceControl::with_watchdog(
            Arc::new(FullTestSink),
            Arc::new(InstantTraceClock::default()),
        );
        control.start_watchdog(1, 250).unwrap();
        let mut state = control.watchdog.state.lock().unwrap();
        state.full_count = TRACE_V2_MAX_JSON_SAFE_INTEGER;
        let batch = build_watchdog_stop(&mut state, 1, 1).unwrap();
        assert_eq!(
            control.emit_locked(
                &mut state,
                PendingWatchdogBatch {
                    batch,
                    closes_incident: false,
                    reports_losses: None,
                }
            ),
            TraceSinkStatus::Full
        );
        assert_eq!(state.full_count, TRACE_V2_MAX_JSON_SAFE_INTEGER);
        let health = build_watchdog_sink_health(&mut state, 1, 1, (0, 0), true)
            .unwrap()
            .decode()
            .unwrap();
        assert_eq!(health[0].reason_id, TRACE_REASON_SINK_DEGRADED);
        assert_eq!(health[0].sample_count, 1);
        assert_eq!(health[0].samples[0].score, -1);
    }

    #[test]
    fn sink_loss_exhaustion_evidence_rearms_for_each_watchdog_session() {
        struct ScriptedCaptureSink {
            statuses: Mutex<VecDeque<TraceSinkStatus>>,
            accepted: Mutex<Vec<TraceBatch>>,
        }

        impl TraceSink for ScriptedCaptureSink {
            fn try_emit(&self, batch: TraceBatch) -> TraceSinkStatus {
                let status = self
                    .statuses
                    .lock()
                    .unwrap()
                    .pop_front()
                    .unwrap_or(TraceSinkStatus::Accepted);
                if status == TraceSinkStatus::Accepted {
                    self.accepted.lock().unwrap().push(batch);
                }
                status
            }
        }

        let sink = Arc::new(ScriptedCaptureSink {
            statuses: Mutex::new(VecDeque::from([
                TraceSinkStatus::Accepted,
                TraceSinkStatus::Full,
                TraceSinkStatus::Accepted,
                TraceSinkStatus::Accepted,
            ])),
            accepted: Mutex::new(Vec::new()),
        });
        let control =
            NativeTraceControl::with_watchdog(sink.clone(), Arc::new(InstantTraceClock::default()));
        control.start_watchdog(1, 250).unwrap();
        {
            let mut state = control.watchdog.state.lock().unwrap();
            state.full_count = TRACE_V2_MAX_JSON_SAFE_INTEGER;
            state.reported_full_count = TRACE_V2_MAX_JSON_SAFE_INTEGER;
            state.loss_counter_exhausted = true;
            assert_eq!(
                control.report_sink_losses_locked(&mut state).unwrap(),
                Some(TraceSinkStatus::Accepted),
            );
            assert!(state.loss_exhaustion_reported);
        }
        control.stop_watchdog(1).unwrap();

        control.start_watchdog(2, 250).unwrap();
        {
            let mut state = control.watchdog.state.lock().unwrap();
            let batch = build_watchdog_stop(&mut state, 2, 1).unwrap();
            assert_eq!(
                control.emit_locked(
                    &mut state,
                    PendingWatchdogBatch {
                        batch,
                        closes_incident: false,
                        reports_losses: None,
                    },
                ),
                TraceSinkStatus::Full,
            );
            assert_eq!(state.full_count, TRACE_V2_MAX_JSON_SAFE_INTEGER);
            assert_eq!(
                control.flush_pending_locked(&mut state),
                Some(TraceSinkStatus::Accepted),
            );
            assert_eq!(
                control.report_sink_losses_locked(&mut state).unwrap(),
                Some(TraceSinkStatus::Accepted),
            );
        }

        let exhaustion_records = sink
            .accepted
            .lock()
            .unwrap()
            .iter()
            .flat_map(|batch| batch.decode().unwrap())
            .filter(|record| {
                record.record_kind_id == TRACE_RECORD_KIND_PROFILER_HEALTH
                    && record.reason_id == TRACE_REASON_SINK_DEGRADED
                    && record.sample_count == 1
                    && record.samples[0].score == -1
            })
            .count();
        assert_eq!(exhaustion_records, 2);
    }

    #[test]
    fn producer_loss_segments_above_u32_max_acknowledge_exactly_once() {
        let sink = Arc::new(DrainTraceSink::new(8, 64 * 1024));
        let mut runtime = NativeTraceRuntime::new(TraceRecorderConfig::default(), sink.clone());
        runtime.seed_recorder_loss_for_test(
            TRACE_PRIORITY_PERFORMANCE,
            91,
            u64::from(u32::MAX) + 2,
        );

        assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Accepted);
        assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Accepted);
        assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Accepted);
        let records = sink
            .drain(64 * 1024)
            .into_iter()
            .flat_map(|batch| batch.decode().unwrap())
            .collect::<Vec<_>>();
        assert_eq!(records.len(), 3);
        assert_eq!(
            records
                .iter()
                .map(|record| (record.producer_seq, record.record_kind_id, record.count))
                .collect::<Vec<_>>(),
            vec![
                (1, TRACE_RECORD_KIND_TRACE_CAPABILITIES, 0),
                (2, TRACE_RECORD_KIND_RECORDS_DROPPED, u32::MAX),
                (3, TRACE_RECORD_KIND_RECORDS_DROPPED, 2),
            ],
        );
        assert_eq!(records[0].priority_id, TRACE_PRIORITY_HEALTH);
        assert_eq!(records[0].scope_id, 1);
        assert_eq!(records[0].action_id, TRACE_ACTION_SIGNAL);
        assert_eq!(records[0].subject_id, TRACE_SUBJECT_SESSION);
        assert_eq!(records[0].reason_id, TRACE_REASON_MANUAL);
        assert!(records[1..].iter().all(|record| {
            record.record_kind_id == TRACE_RECORD_KIND_RECORDS_DROPPED
                && record.priority_id == TRACE_PRIORITY_HEALTH
                && record.site_id == 14
                && record.scope_id == 91
                && record.samples[0].score == i64::from(TRACE_PRIORITY_PERFORMANCE)
        }));
    }

    #[test]
    fn transient_encode_failure_persists_degradation_after_source_recovery() {
        let sink = Arc::new(DrainTraceSink::new(8, 64 * 1024));
        let mut runtime = NativeTraceRuntime::new(TraceRecorderConfig::default(), sink.clone());
        runtime.control().start_watchdog(98, 250).unwrap();
        assert!(runtime
            .record(TraceRecord::new(
                TRACE_RECORD_KIND_FRAME_SUMMARY,
                TRACE_PRIORITY_PERFORMANCE,
                92,
            ))
            .is_some());
        runtime.force_next_encode_error_for_test();

        assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Full);
        assert_eq!(runtime.snapshot().records.len(), 2);
        assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Accepted);
        assert_eq!(runtime.drain_point(64 * 1024), TraceSinkStatus::Accepted);
        let records = sink
            .drain(64 * 1024)
            .into_iter()
            .flat_map(|batch| batch.decode().unwrap())
            .collect::<Vec<_>>();
        assert_eq!(records.len(), 4);
        assert_eq!(
            records
                .iter()
                .map(|record| (record.producer_seq, record.record_kind_id))
                .collect::<Vec<_>>(),
            vec![
                (1, TRACE_RECORD_KIND_TRACE_CAPABILITIES),
                (2, TRACE_RECORD_KIND_FRAME_SUMMARY),
                (3, TRACE_RECORD_KIND_PROFILER_HEALTH),
                (4, TRACE_RECORD_KIND_PROFILER_HEALTH),
            ],
        );
        assert_eq!(records[0].producer_seq, 1);
        assert_eq!(
            records[0].record_kind_id,
            TRACE_RECORD_KIND_TRACE_CAPABILITIES
        );
        assert_eq!(records[0].priority_id, TRACE_PRIORITY_HEALTH);
        assert_eq!(records[0].scope_id, 1);
        assert_eq!(records[0].action_id, TRACE_ACTION_SIGNAL);
        assert_eq!(records[0].subject_id, TRACE_SUBJECT_SESSION);
        assert_eq!(records[0].reason_id, TRACE_REASON_MANUAL);
        assert_eq!(records[1].producer_seq, 2);
        assert_eq!(records[1].record_kind_id, TRACE_RECORD_KIND_FRAME_SUMMARY);
        assert_eq!(records[1].priority_id, TRACE_PRIORITY_PERFORMANCE);
        assert_eq!(records[1].scope_id, 92);
        assert_eq!(records[2].priority_id, TRACE_PRIORITY_HEALTH);
        assert_eq!(records[2].reason_id, TRACE_REASON_SINK_DEGRADED);
        assert_eq!(records[2].site_id, 15);
        assert_eq!(records[2].scope_id, 1);
        assert_eq!(records[2].count, 1);
        assert_eq!(
            records[2].samples[0].score,
            i64::from(TRACE_PRIORITY_HEALTH),
        );
        assert_eq!(records[3].producer_seq, 4);
        assert_eq!(records[3].record_kind_id, TRACE_RECORD_KIND_PROFILER_HEALTH);
        assert_eq!(records[3].reason_id, TRACE_REASON_SINK_DEGRADED);
        assert_eq!(records[3].site_id, 15);
        assert_eq!(records[3].scope_id, 92);
        assert_eq!(records[3].count, 1);
        assert_eq!(
            records[3].samples[0].score,
            i64::from(TRACE_PRIORITY_PERFORMANCE),
        );
    }

    #[test]
    fn watchdog_stop_above_u32_max_remains_retryable_until_final_loss_segment() {
        let sink = Arc::new(DrainTraceSink::new(8, 64 * 1024));
        let control =
            NativeTraceControl::with_watchdog(sink.clone(), Arc::new(InstantTraceClock::default()));
        control.start_watchdog(99, 250).unwrap();
        {
            let mut state = control.watchdog.state.lock().unwrap();
            state.full_count = u64::from(u32::MAX) + 2;
        }

        assert_eq!(
            control.stop_watchdog(99),
            Err(WatchdogError::SinkUnavailable),
        );
        let first = sink.drain(64 * 1024)[0].decode().unwrap();
        assert_eq!(first.len(), 1);
        assert_eq!(first[0].count, u32::MAX);
        assert_eq!(control.stop_watchdog(99), Ok(()));
        let second = sink.drain(64 * 1024)[0].decode().unwrap();
        assert_eq!(second.len(), 1);
        assert_eq!(second[0].count, 2);
        assert_eq!(second[0].producer_seq, first[0].producer_seq + 1);
    }

    struct FullTestSink;

    impl TraceSink for FullTestSink {
        fn try_emit(&self, _batch: TraceBatch) -> TraceSinkStatus {
            TraceSinkStatus::Full
        }
    }
}
