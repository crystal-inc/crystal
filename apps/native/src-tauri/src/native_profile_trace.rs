use std::collections::VecDeque;
use std::io;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc::{self, Receiver, SyncSender, TrySendError};
use std::sync::{Arc, Condvar, Mutex, TryLockError};
use std::thread::{self, JoinHandle};

use render_core::trace::generated_schema_v2::*;
use render_core::trace::{NumericSample, TraceBatch, TraceRecord, TraceSink, TraceSinkStatus};
use serde::{Deserialize, Serialize};
use tauri_plugin_crystal_dev_profile::{ProfileSessionCoordinator, ProfileWriterError};

pub const NATIVE_TRACE_QUEUE_CAPACITY: usize = 64;
pub const NATIVE_TRACE_QUEUE_MAX_BYTES: usize = 16 * 1024 * 1024;
const MAX_NATIVE_NDJSON_CHUNK_BYTES: usize = 32 * 1024 * 1024;
const MAX_ADVERTISED_HEARTBEAT_INTERVAL_MS: u64 = 60_000;
const TRACE_SITE_RECORDER_DROP: u16 = 14;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeProfileTraceError {
    pub code: &'static str,
    pub message: String,
    pub retryable: bool,
}

impl NativeProfileTraceError {
    fn new(code: &'static str, message: impl Into<String>, retryable: bool) -> Self {
        Self {
            code,
            message: message.into(),
            retryable,
        }
    }

    fn closed() -> Self {
        Self::new(
            "native-trace-closed",
            "native profile trace worker is unavailable",
            true,
        )
    }

    fn lifecycle_exhausted() -> Self {
        Self::new(
            "native-trace-lifecycle-exhausted",
            "native trace lifecycle epoch is exhausted",
            false,
        )
    }
}

impl From<ProfileWriterError> for NativeProfileTraceError {
    fn from(error: ProfileWriterError) -> Self {
        Self::new(error.code, error.message, error.retryable)
    }
}

impl std::fmt::Display for NativeProfileTraceError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.message)
    }
}

impl std::error::Error for NativeProfileTraceError {}

pub trait NativeBatchAppender: Send + Sync + 'static {
    fn active_session_id(&self) -> Option<String>;
    fn append_native_ndjson(
        &self,
        session_id: &str,
        ndjson: Vec<u8>,
    ) -> Result<(), NativeProfileTraceError>;
}

impl NativeBatchAppender for ProfileSessionCoordinator {
    fn active_session_id(&self) -> Option<String> {
        ProfileSessionCoordinator::active_session_id(self)
    }

    fn append_native_ndjson(
        &self,
        session_id: &str,
        ndjson: Vec<u8>,
    ) -> Result<(), NativeProfileTraceError> {
        ProfileSessionCoordinator::append_native_ndjson(self, session_id, ndjson)
            .map_err(NativeProfileTraceError::from)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TraceSessionContextV2 {
    pub advertised_heartbeat_interval_ms: u64,
}

impl TraceSessionContextV2 {
    pub fn validate(self) -> Result<Self, NativeProfileTraceError> {
        if self.advertised_heartbeat_interval_ms == 0
            || self.advertised_heartbeat_interval_ms > MAX_ADVERTISED_HEARTBEAT_INTERVAL_MS
        {
            return Err(NativeProfileTraceError::new(
                "invalid-trace-context",
                "advertisedHeartbeatIntervalMs is outside the supported range",
                false,
            ));
        }
        Ok(self)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TraceRefV2 {
    pub producer_id: u16,
    pub producer_seq: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TraceHeartbeatV2 {
    pub heartbeat_seq: u64,
    pub monotonic_ms: u64,
    pub last_ts_ref: Option<TraceRefV2>,
    pub scene_revision: Option<u64>,
    pub viewport_revision: Option<u64>,
    pub input_seq: Option<u64>,
    pub gesture_seq: Option<u64>,
    pub scenario_step_seq: Option<u64>,
}

impl TraceHeartbeatV2 {
    pub fn validate(self) -> Result<Self, NativeProfileTraceError> {
        if self.heartbeat_seq == 0 || self.heartbeat_seq > TRACE_V2_MAX_JSON_SAFE_INTEGER {
            return Err(NativeProfileTraceError::new(
                "invalid-trace-heartbeat",
                "heartbeatSeq must be a positive JSON-safe integer",
                false,
            ));
        }
        let safe_values = [
            Some(self.monotonic_ms),
            self.scene_revision,
            self.viewport_revision,
            self.input_seq,
            self.gesture_seq,
            self.scenario_step_seq,
        ];
        if safe_values
            .into_iter()
            .flatten()
            .any(|value| value > TRACE_V2_MAX_JSON_SAFE_INTEGER)
        {
            return Err(NativeProfileTraceError::new(
                "invalid-trace-heartbeat",
                "heartbeat numeric field exceeds the JSON-safe integer limit",
                false,
            ));
        }
        if let Some(trace_ref) = self.last_ts_ref {
            if trace_ref.producer_id != TRACE_PRODUCER_TS
                || trace_ref.producer_seq == 0
                || trace_ref.producer_seq > TRACE_V2_MAX_JSON_SAFE_INTEGER
            {
                return Err(NativeProfileTraceError::new(
                    "invalid-trace-heartbeat",
                    "lastTsRef must be a positive TypeScript producer reference",
                    false,
                ));
            }
        }
        Ok(self)
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct NativeProfileTraceHealth {
    pub degraded: bool,
    pub accepted_batches: u64,
    pub accepted_bytes: u64,
    pub full_batches: u64,
    pub closed_batches: u64,
    pub persistence_failures: u64,
}

struct ActiveSession {
    id: Arc<str>,
    generation: u64,
    accepting: bool,
    accepted: u64,
    persisted: u64,
    context: TraceSessionContextV2,
    heartbeat: Option<TraceHeartbeatV2>,
    failure: Option<NativeProfileTraceError>,
    stop_failed: bool,
    stop_flight: Option<Arc<StopFlight>>,
}

struct StopFlight {
    result: Mutex<Option<Result<(), NativeProfileTraceError>>>,
    completed: Condvar,
    #[cfg(test)]
    publish_entered: Mutex<bool>,
    #[cfg(test)]
    publish_entered_changed: Condvar,
}

impl StopFlight {
    fn new() -> Self {
        Self {
            result: Mutex::new(None),
            completed: Condvar::new(),
            #[cfg(test)]
            publish_entered: Mutex::new(false),
            #[cfg(test)]
            publish_entered_changed: Condvar::new(),
        }
    }

    fn wait(&self) -> Result<(), NativeProfileTraceError> {
        let mut result = self
            .result
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        loop {
            if let Some(result) = result.as_ref() {
                return result.clone();
            }
            result = self
                .completed
                .wait(result)
                .unwrap_or_else(std::sync::PoisonError::into_inner);
        }
    }

    fn complete(&self, result: Result<(), NativeProfileTraceError>) {
        #[cfg(test)]
        {
            *self
                .publish_entered
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner) = true;
            self.publish_entered_changed.notify_all();
        }
        *self
            .result
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(result);
        self.completed.notify_all();
    }

    #[cfg(test)]
    fn wait_until_publish_enters(&self) {
        let mut entered = self
            .publish_entered
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        while !*entered {
            entered = self
                .publish_entered_changed
                .wait(entered)
                .unwrap_or_else(std::sync::PoisonError::into_inner);
        }
    }
}

#[derive(Default)]
struct WorkerCompletion {
    done: Mutex<bool>,
    completed: Condvar,
}

impl WorkerCompletion {
    fn wait(&self) {
        let mut done = self
            .done
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        while !*done {
            done = self
                .completed
                .wait(done)
                .unwrap_or_else(std::sync::PoisonError::into_inner);
        }
    }

    fn complete(&self) {
        *self
            .done
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = true;
        self.completed.notify_all();
    }
}

enum StopAdmission {
    Leader {
        active_id: Arc<str>,
        generation: u64,
        accepted: u64,
        allow_retry: bool,
        flight: Arc<StopFlight>,
    },
    Follower(Arc<StopFlight>),
}

#[derive(Default)]
struct SharedState {
    active: Option<ActiveSession>,
    closed_session_id: Option<Arc<str>>,
    lifecycle_epoch: u64,
    lifecycle_exhausted: bool,
    next_generation: u64,
    worker_closed: bool,
    health: NativeProfileTraceHealth,
}

impl SharedState {
    fn advance_lifecycle_epoch(&mut self) {
        if self.lifecycle_exhausted {
            return;
        }
        match self.lifecycle_epoch.checked_add(1) {
            Some(next) => self.lifecycle_epoch = next,
            None => self.lifecycle_exhausted = true,
        }
    }
}

struct QueuedBatch {
    session_id: Arc<str>,
    generation: u64,
    _reservation: BatchReservation,
    batch: TraceBatch,
}

struct BatchReservation {
    reserved_bytes: Arc<AtomicUsize>,
    byte_len: usize,
}

impl BatchReservation {
    fn new(reserved_bytes: Arc<AtomicUsize>, byte_len: usize) -> Self {
        Self {
            reserved_bytes,
            byte_len,
        }
    }
}

impl Drop for BatchReservation {
    fn drop(&mut self) {
        let previous = self
            .reserved_bytes
            .fetch_sub(self.byte_len, Ordering::AcqRel);
        debug_assert!(previous >= self.byte_len);
    }
}

enum WorkerMessage {
    Batch(QueuedBatch),
    ReconcilePersistence {
        session_id: Arc<str>,
        generation: u64,
        reply: SyncSender<Result<(), NativeProfileTraceError>>,
    },
    Drain {
        session_id: Arc<str>,
        generation: u64,
        accepted: u64,
        allow_retry: bool,
        reply: SyncSender<Result<(), NativeProfileTraceError>>,
    },
    Shutdown,
}

#[derive(Clone)]
pub struct NativeProfileTraceSink {
    sender: SyncSender<WorkerMessage>,
    state: Arc<Mutex<SharedState>>,
    reserved_bytes: Arc<AtomicUsize>,
    closed: Arc<AtomicBool>,
    max_bytes: usize,
}

impl NativeProfileTraceSink {
    fn reserve(&self, byte_len: usize) -> bool {
        let mut observed = self.reserved_bytes.load(Ordering::Relaxed);
        loop {
            let Some(next) = observed.checked_add(byte_len) else {
                return false;
            };
            if next > self.max_bytes {
                return false;
            }
            match self.reserved_bytes.compare_exchange_weak(
                observed,
                next,
                Ordering::AcqRel,
                Ordering::Relaxed,
            ) {
                Ok(_) => return true,
                Err(actual) => observed = actual,
            }
        }
    }

    pub fn reserved_bytes(&self) -> usize {
        self.reserved_bytes.load(Ordering::Acquire)
    }

    fn count_rejection(&self, closed: bool) {
        if let Ok(mut state) = self.state.try_lock() {
            state.health.degraded = true;
            if closed {
                state.health.closed_batches = state.health.closed_batches.saturating_add(1);
            } else {
                state.health.full_batches = state.health.full_batches.saturating_add(1);
            }
        }
    }
}

impl TraceSink for NativeProfileTraceSink {
    fn try_emit(&self, batch: TraceBatch) -> TraceSinkStatus {
        if self.closed.load(Ordering::Acquire) {
            self.count_rejection(true);
            return TraceSinkStatus::Closed;
        }
        let byte_len = batch.byte_len();
        if !self.reserve(byte_len) {
            self.count_rejection(false);
            return TraceSinkStatus::Full;
        }
        let reservation = BatchReservation::new(Arc::clone(&self.reserved_bytes), byte_len);
        let mut state = match self.state.try_lock() {
            Ok(state) => state,
            Err(TryLockError::WouldBlock) => {
                self.count_rejection(false);
                return TraceSinkStatus::Full;
            }
            Err(TryLockError::Poisoned(_)) => {
                self.closed.store(true, Ordering::Release);
                return TraceSinkStatus::Closed;
            }
        };
        if state.worker_closed {
            state.health.degraded = true;
            state.health.closed_batches = state.health.closed_batches.saturating_add(1);
            return TraceSinkStatus::Closed;
        }
        let Some(active) = state.active.as_mut() else {
            state.health.degraded = true;
            state.health.closed_batches = state.health.closed_batches.saturating_add(1);
            return TraceSinkStatus::Closed;
        };
        if !active.accepting {
            state.health.degraded = true;
            state.health.closed_batches = state.health.closed_batches.saturating_add(1);
            return TraceSinkStatus::Closed;
        }
        if active.failure.is_some() {
            state.health.degraded = true;
            state.health.full_batches = state.health.full_batches.saturating_add(1);
            return TraceSinkStatus::Full;
        }
        let queued = QueuedBatch {
            session_id: Arc::clone(&active.id),
            generation: active.generation,
            _reservation: reservation,
            batch,
        };
        match self.sender.try_send(WorkerMessage::Batch(queued)) {
            Ok(()) => {
                active.accepted = active.accepted.saturating_add(1);
                state.health.accepted_batches = state.health.accepted_batches.saturating_add(1);
                state.health.accepted_bytes =
                    state.health.accepted_bytes.saturating_add(byte_len as u64);
                TraceSinkStatus::Accepted
            }
            Err(TrySendError::Full(_)) => {
                state.health.degraded = true;
                state.health.full_batches = state.health.full_batches.saturating_add(1);
                TraceSinkStatus::Full
            }
            Err(TrySendError::Disconnected(_)) => {
                state.worker_closed = true;
                state.health.degraded = true;
                state.health.closed_batches = state.health.closed_batches.saturating_add(1);
                self.closed.store(true, Ordering::Release);
                TraceSinkStatus::Closed
            }
        }
    }
}

struct AdapterInner {
    appender: Arc<dyn NativeBatchAppender>,
    sender: SyncSender<WorkerMessage>,
    sink: NativeProfileTraceSink,
    state: Arc<Mutex<SharedState>>,
    closed: Arc<AtomicBool>,
    worker_completion: Arc<WorkerCompletion>,
    worker: Mutex<Option<JoinHandle<()>>>,
}

impl Drop for AdapterInner {
    fn drop(&mut self) {
        self.closed.store(true, Ordering::Release);
        if let Ok(mut state) = self.state.lock() {
            let closed_admission = state.active.as_ref().is_some_and(|active| active.accepting);
            if let Some(active) = state.active.as_mut() {
                active.accepting = false;
            }
            if closed_admission {
                state.advance_lifecycle_epoch();
            }
        }
        let _ = self.sender.send(WorkerMessage::Shutdown);
        let worker = self.worker.get_mut().ok().and_then(Option::take);
        if let Some(worker) = worker {
            let _ = worker.join();
        }
    }
}

#[derive(Clone)]
pub struct NativeProfileTraceAdapter {
    inner: Arc<AdapterInner>,
}

impl NativeProfileTraceAdapter {
    pub fn new<A: NativeBatchAppender>(appender: Arc<A>) -> io::Result<Self> {
        Self::with_limits(
            appender,
            NATIVE_TRACE_QUEUE_CAPACITY,
            NATIVE_TRACE_QUEUE_MAX_BYTES,
            MAX_NATIVE_NDJSON_CHUNK_BYTES,
        )
    }

    pub fn with_limits<A: NativeBatchAppender>(
        appender: Arc<A>,
        max_items: usize,
        max_bytes: usize,
        max_chunk_bytes: usize,
    ) -> io::Result<Self> {
        Self::with_limits_and_initial_lifecycle_epoch(
            appender,
            max_items,
            max_bytes,
            max_chunk_bytes,
            0,
        )
    }

    fn with_limits_and_initial_lifecycle_epoch<A: NativeBatchAppender>(
        appender: Arc<A>,
        max_items: usize,
        max_bytes: usize,
        max_chunk_bytes: usize,
        initial_lifecycle_epoch: u64,
    ) -> io::Result<Self> {
        if max_items == 0
            || max_bytes == 0
            || max_chunk_bytes == 0
            || max_chunk_bytes > MAX_NATIVE_NDJSON_CHUNK_BYTES
        {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "native profile trace bounds must be positive and bounded",
            ));
        }
        let (sender, receiver) = mpsc::sync_channel(max_items);
        let state = Arc::new(Mutex::new(SharedState {
            lifecycle_epoch: initial_lifecycle_epoch,
            ..SharedState::default()
        }));
        let reserved_bytes = Arc::new(AtomicUsize::new(0));
        let closed = Arc::new(AtomicBool::new(false));
        let worker_completion = Arc::new(WorkerCompletion::default());
        let appender: Arc<dyn NativeBatchAppender> = appender;
        let worker = {
            let worker_appender = Arc::clone(&appender);
            let worker_state = Arc::clone(&state);
            let worker_closed = Arc::clone(&closed);
            let worker_completion = Arc::clone(&worker_completion);
            thread::Builder::new()
                .name("crystal-profile-writer".to_owned())
                .spawn(move || {
                    let result = catch_unwind(AssertUnwindSafe(|| {
                        worker_loop(
                            &receiver,
                            worker_appender,
                            worker_state.clone(),
                            max_items,
                            max_chunk_bytes,
                        )
                    }));
                    if result.is_err() {
                        terminalize_worker_panic(&receiver, &worker_state, &worker_closed);
                    } else {
                        terminalize_worker_close(&worker_state, &worker_closed);
                    }
                    worker_completion.complete();
                })?
        };
        let sink = NativeProfileTraceSink {
            sender: sender.clone(),
            state: Arc::clone(&state),
            reserved_bytes,
            closed: Arc::clone(&closed),
            max_bytes,
        };
        Ok(Self {
            inner: Arc::new(AdapterInner {
                appender,
                sender,
                sink,
                state,
                closed,
                worker_completion,
                worker: Mutex::new(Some(worker)),
            }),
        })
    }

    pub fn sink(&self) -> NativeProfileTraceSink {
        self.inner.sink.clone()
    }

    pub fn health(&self) -> NativeProfileTraceHealth {
        self.inner
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .health
            .clone()
    }

    fn terminal_worker_error(&self, session_id: &str) -> NativeProfileTraceError {
        self.inner.worker_completion.wait();
        self.inner
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .active
            .as_ref()
            .filter(|active| active.id.as_ref() == session_id)
            .and_then(|active| active.failure.clone())
            .unwrap_or_else(NativeProfileTraceError::closed)
    }

    pub fn start(
        &self,
        session_id: &str,
        context: TraceSessionContextV2,
    ) -> Result<(), NativeProfileTraceError> {
        let context = context.validate()?;
        if self.inner.closed.load(Ordering::Acquire) {
            return Err(NativeProfileTraceError::closed());
        }
        let lifecycle_epoch = {
            let state = self
                .inner
                .state
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            if state.lifecycle_exhausted {
                return Err(NativeProfileTraceError::lifecycle_exhausted());
            }
            state.lifecycle_epoch
        };
        match self.inner.appender.active_session_id() {
            Some(active) if active == session_id => {}
            Some(_) => {
                return Err(NativeProfileTraceError::new(
                    "stale-session",
                    "stale profile recording session",
                    false,
                ));
            }
            None => {
                return Err(NativeProfileTraceError::new(
                    "no-active-session",
                    "no active profile recording session",
                    false,
                ));
            }
        }
        let mut state = self
            .inner
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if state.lifecycle_exhausted {
            return Err(NativeProfileTraceError::lifecycle_exhausted());
        }
        if state.active.is_none()
            && state
                .closed_session_id
                .as_deref()
                .is_some_and(|closed| closed == session_id)
        {
            return Err(NativeProfileTraceError::new(
                "trace-session-closed",
                "native trace session has already stopped",
                false,
            ));
        }
        if state.lifecycle_epoch != lifecycle_epoch {
            return Err(NativeProfileTraceError::new(
                "stale-trace-lifecycle",
                "native trace lifecycle changed during session admission",
                false,
            ));
        }
        match state.active.as_ref() {
            Some(active) if active.id.as_ref() == session_id && active.accepting => {
                if active.context == context {
                    Ok(())
                } else {
                    Err(NativeProfileTraceError::new(
                        "trace-context-conflict",
                        "native trace session is already active with a different context",
                        false,
                    ))
                }
            }
            Some(_) => Err(NativeProfileTraceError::new(
                "trace-session-active",
                "a different or stopping native trace session is active",
                true,
            )),
            None => {
                state.next_generation = state.next_generation.saturating_add(1).max(1);
                let generation = state.next_generation;
                state.active = Some(ActiveSession {
                    id: Arc::from(session_id),
                    generation,
                    accepting: true,
                    accepted: 0,
                    persisted: 0,
                    context,
                    heartbeat: None,
                    failure: None,
                    stop_failed: false,
                    stop_flight: None,
                });
                Ok(())
            }
        }
    }

    pub fn heartbeat(
        &self,
        session_id: &str,
        heartbeat: TraceHeartbeatV2,
    ) -> Result<(), NativeProfileTraceError> {
        let heartbeat = heartbeat.validate()?;
        let mut state = self
            .inner
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let Some(active) = state.active.as_mut() else {
            return Err(NativeProfileTraceError::new(
                "no-active-trace-session",
                "no active native trace session",
                false,
            ));
        };
        if active.id.as_ref() != session_id {
            return Err(NativeProfileTraceError::new(
                "stale-trace-session",
                "stale native trace session",
                false,
            ));
        }
        if !active.accepting {
            return Err(NativeProfileTraceError::new(
                "trace-session-stopping",
                "native trace session is stopping",
                true,
            ));
        }
        match active.heartbeat {
            None => {
                active.heartbeat = Some(heartbeat);
                Ok(())
            }
            Some(latest) if heartbeat.heartbeat_seq < latest.heartbeat_seq => {
                Err(NativeProfileTraceError::new(
                    "stale-trace-heartbeat",
                    "native trace heartbeat sequence is older than the latest state",
                    false,
                ))
            }
            Some(latest) if heartbeat.heartbeat_seq == latest.heartbeat_seq => {
                if heartbeat == latest {
                    Ok(())
                } else {
                    Err(NativeProfileTraceError::new(
                        "trace-heartbeat-conflict",
                        "native trace heartbeat sequence was replayed with different state",
                        false,
                    ))
                }
            }
            Some(latest) if heartbeat.monotonic_ms < latest.monotonic_ms => {
                Err(NativeProfileTraceError::new(
                    "stale-trace-heartbeat",
                    "native trace heartbeat monotonic time regressed",
                    false,
                ))
            }
            Some(_) => {
                active.heartbeat = Some(heartbeat);
                Ok(())
            }
        }
    }

    pub fn latest_heartbeat(&self, session_id: &str) -> Option<TraceHeartbeatV2> {
        self.inner
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .active
            .as_ref()
            .filter(|active| active.id.as_ref() == session_id)
            .and_then(|active| active.heartbeat)
    }

    pub(crate) fn session_generation(
        &self,
        session_id: &str,
    ) -> Result<Option<u64>, NativeProfileTraceError> {
        let state = self
            .inner
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let Some(active) = state.active.as_ref() else {
            if state
                .closed_session_id
                .as_deref()
                .is_some_and(|closed| closed == session_id)
            {
                return Ok(None);
            }
            return Err(NativeProfileTraceError::new(
                "no-active-trace-session",
                "no active native trace session",
                false,
            ));
        };
        if active.id.as_ref() != session_id {
            return Err(NativeProfileTraceError::new(
                "stale-trace-session",
                "stale native trace session",
                false,
            ));
        }
        Ok(Some(active.generation))
    }

    pub(crate) fn reconcile_persistence(
        &self,
        session_id: &str,
    ) -> Result<(), NativeProfileTraceError> {
        let (active_id, generation, failure) = {
            let state = self
                .inner
                .state
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            let Some(active) = state.active.as_ref() else {
                if state
                    .closed_session_id
                    .as_deref()
                    .is_some_and(|closed| closed == session_id)
                {
                    return Ok(());
                }
                return Err(NativeProfileTraceError::new(
                    "no-active-trace-session",
                    "no active native trace session",
                    false,
                ));
            };
            if active.id.as_ref() != session_id {
                return Err(NativeProfileTraceError::new(
                    "stale-trace-session",
                    "stale native trace session",
                    false,
                ));
            }
            (
                Arc::clone(&active.id),
                active.generation,
                active.failure.clone(),
            )
        };
        let Some(failure) = failure else {
            return Ok(());
        };
        if !failure.retryable {
            return Err(failure);
        }
        let (reply, response) = mpsc::sync_channel(0);
        match self.inner.sender.send(WorkerMessage::ReconcilePersistence {
            session_id: active_id,
            generation,
            reply,
        }) {
            Ok(()) => match response.recv() {
                Ok(result) => result,
                Err(_) => Err(self.terminal_worker_error(session_id)),
            },
            Err(_) => Err(self.terminal_worker_error(session_id)),
        }
    }

    pub fn stop(&self, session_id: &str) -> Result<(), NativeProfileTraceError> {
        let admission = {
            let mut state = self
                .inner
                .state
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            let Some(active) = state.active.as_mut() else {
                if state
                    .closed_session_id
                    .as_deref()
                    .is_some_and(|closed| closed == session_id)
                {
                    return Ok(());
                }
                return Err(NativeProfileTraceError::new(
                    "no-active-trace-session",
                    "no active native trace session",
                    false,
                ));
            };
            if active.id.as_ref() != session_id {
                return Err(NativeProfileTraceError::new(
                    "stale-trace-session",
                    "stale native trace session",
                    false,
                ));
            }
            let (admission, closed_admission) = if let Some(flight) = &active.stop_flight {
                (StopAdmission::Follower(Arc::clone(flight)), false)
            } else {
                let closed_admission = active.accepting;
                active.accepting = false;
                let flight = Arc::new(StopFlight::new());
                let admission = StopAdmission::Leader {
                    active_id: Arc::clone(&active.id),
                    generation: active.generation,
                    accepted: active.accepted,
                    allow_retry: active.failure.is_some() && active.stop_failed,
                    flight: Arc::clone(&flight),
                };
                active.stop_flight = Some(flight);
                (admission, closed_admission)
            };
            if closed_admission {
                state.advance_lifecycle_epoch();
            }
            admission
        };
        let StopAdmission::Leader {
            active_id,
            generation,
            accepted,
            allow_retry,
            flight,
        } = admission
        else {
            let StopAdmission::Follower(flight) = admission else {
                unreachable!();
            };
            return flight.wait();
        };
        let (reply, response) = mpsc::sync_channel(0);
        let drain_result = match self.inner.sender.send(WorkerMessage::Drain {
            session_id: Arc::clone(&active_id),
            generation,
            accepted,
            allow_retry,
            reply,
        }) {
            Ok(()) => match response.recv() {
                Ok(result) => result,
                Err(_) => Err(self.terminal_worker_error(session_id)),
            },
            Err(_) => Err(self.terminal_worker_error(session_id)),
        };
        if let Err(error) = drain_result {
            let result = Err(error);
            flight.complete(result.clone());
            let mut state = self
                .inner
                .state
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            if let Some(active) = state.active.as_mut() {
                if active.id == active_id && active.generation == generation {
                    active.stop_failed = true;
                    if active
                        .stop_flight
                        .as_ref()
                        .is_some_and(|current| Arc::ptr_eq(current, &flight))
                    {
                        active.stop_flight = None;
                    }
                }
            }
            return result;
        }
        let mut state = self
            .inner
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let matches = state.active.as_ref().is_some_and(|active| {
            active.id == active_id
                && active.generation == generation
                && active.persisted == accepted
        });
        let result = if !matches {
            Err(NativeProfileTraceError::new(
                "native-trace-drain",
                "native trace drain did not reach its accepted boundary",
                true,
            ))
        } else {
            state.closed_session_id = Some(Arc::clone(&active_id));
            state.active = None;
            state.advance_lifecycle_epoch();
            Ok(())
        };
        drop(state);
        flight.complete(result.clone());
        result
    }
}

struct PendingPersistence {
    queued: QueuedBatch,
    chunks: Option<Vec<Vec<u8>>>,
    next_chunk: usize,
    error: NativeProfileTraceError,
}

fn terminalize_worker_close(state: &Arc<Mutex<SharedState>>, closed: &AtomicBool) {
    let mut state = state
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    state.worker_closed = true;
    closed.store(true, Ordering::Release);
}

fn terminalize_worker_panic(
    receiver: &Receiver<WorkerMessage>,
    state: &Arc<Mutex<SharedState>>,
    closed: &AtomicBool,
) {
    let error = NativeProfileTraceError::new(
        "native-trace-worker-panic",
        "native profile trace worker terminated unexpectedly",
        false,
    );
    let mut state = state
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    state.worker_closed = true;
    state.health.degraded = true;
    state.health.persistence_failures = state.health.persistence_failures.saturating_add(1);
    let closed_admission = state.active.as_ref().is_some_and(|active| active.accepting);
    if let Some(active) = state.active.as_mut() {
        active.accepting = false;
        active.failure = Some(error);
    }
    if closed_admission {
        state.advance_lifecycle_epoch();
    }
    while let Ok(message) = receiver.try_recv() {
        drop(message);
    }
    closed.store(true, Ordering::Release);
}

fn worker_loop(
    receiver: &Receiver<WorkerMessage>,
    appender: Arc<dyn NativeBatchAppender>,
    state: Arc<Mutex<SharedState>>,
    max_items: usize,
    max_chunk_bytes: usize,
) {
    let mut pending: Option<Box<PendingPersistence>> = None;
    let mut deferred = VecDeque::with_capacity(max_items);
    while let Ok(message) = receiver.recv() {
        match message {
            WorkerMessage::Batch(queued) => {
                if pending.is_some() {
                    if deferred.len() < max_items {
                        deferred.push_back(queued);
                    } else {
                        set_worker_failure(
                            &state,
                            &queued,
                            NativeProfileTraceError::new(
                                "native-trace-item-bound",
                                "native trace worker pending queue exceeded its fixed bound",
                                false,
                            ),
                        );
                    }
                } else if let Err(failure) =
                    persist_batch(queued, &appender, &state, max_chunk_bytes)
                {
                    pending = Some(failure);
                }
            }
            WorkerMessage::ReconcilePersistence {
                session_id,
                generation,
                reply,
            } => {
                let result = reconcile_worker_persistence(
                    &mut pending,
                    &mut deferred,
                    &appender,
                    &state,
                    max_chunk_bytes,
                    &session_id,
                    generation,
                );
                let _ = reply.send(result);
            }
            WorkerMessage::Drain {
                session_id,
                generation,
                accepted,
                allow_retry,
                reply,
            } => {
                if allow_retry {
                    if let Some(mut retry) = pending.take() {
                        if retry.error.retryable {
                            match retry_pending(&mut retry, &appender, &state) {
                                Ok(()) => {
                                    clear_worker_failure(&state, &session_id, generation);
                                }
                                Err(()) => pending = Some(retry),
                            }
                        } else {
                            pending = Some(retry);
                        }
                    }
                    while pending.is_none() {
                        let Some(queued) = deferred.pop_front() else {
                            break;
                        };
                        if let Err(failure) =
                            persist_batch(queued, &appender, &state, max_chunk_bytes)
                        {
                            pending = Some(failure);
                        }
                    }
                }
                let result = drain_result(&state, &session_id, generation, accepted);
                let _ = reply.send(result);
            }
            WorkerMessage::Shutdown => {
                drop(pending.take());
                deferred.clear();
                while let Ok(message) = receiver.try_recv() {
                    drop(message);
                }
                break;
            }
        }
    }
}

fn reconcile_worker_persistence(
    pending: &mut Option<Box<PendingPersistence>>,
    deferred: &mut VecDeque<QueuedBatch>,
    appender: &Arc<dyn NativeBatchAppender>,
    state: &Arc<Mutex<SharedState>>,
    max_chunk_bytes: usize,
    session_id: &Arc<str>,
    generation: u64,
) -> Result<(), NativeProfileTraceError> {
    if let Some(mut retry) = pending.take() {
        if retry.queued.session_id != *session_id || retry.queued.generation != generation {
            *pending = Some(retry);
            return Err(NativeProfileTraceError::new(
                "stale-trace-session",
                "native trace persistence retry session changed",
                false,
            ));
        }
        if !retry.error.retryable {
            let error = retry.error.clone();
            *pending = Some(retry);
            return Err(error);
        }
        if retry_pending(&mut retry, appender, state).is_err() {
            let error = retry.error.clone();
            *pending = Some(retry);
            return Err(error);
        }
        clear_worker_failure(state, session_id, generation);
    }
    while pending.is_none() {
        let Some(queued) = deferred.pop_front() else {
            break;
        };
        if queued.session_id != *session_id || queued.generation != generation {
            let error = NativeProfileTraceError::new(
                "stale-trace-session",
                "native trace deferred persistence session changed",
                false,
            );
            set_worker_failure(state, &queued, error.clone());
            *pending = Some(Box::new(PendingPersistence {
                queued,
                chunks: None,
                next_chunk: 0,
                error: error.clone(),
            }));
            return Err(error);
        }
        if let Err(failure) = persist_batch(queued, appender, state, max_chunk_bytes) {
            let error = failure.error.clone();
            *pending = Some(failure);
            return Err(error);
        }
    }
    reconciliation_result(state, session_id, generation)
}

fn reconciliation_result(
    state: &Arc<Mutex<SharedState>>,
    session_id: &Arc<str>,
    generation: u64,
) -> Result<(), NativeProfileTraceError> {
    let state = state
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let Some(active) = state
        .active
        .as_ref()
        .filter(|active| active.id == *session_id && active.generation == generation)
    else {
        return Err(NativeProfileTraceError::new(
            "stale-trace-session",
            "native trace persistence session changed",
            false,
        ));
    };
    active.failure.clone().map_or(Ok(()), Err)
}

fn persist_batch(
    queued: QueuedBatch,
    appender: &Arc<dyn NativeBatchAppender>,
    state: &Arc<Mutex<SharedState>>,
    max_chunk_bytes: usize,
) -> Result<(), Box<PendingPersistence>> {
    let chunks = match serialize_batch(&queued.session_id, &queued.batch, max_chunk_bytes) {
        Ok(chunks) => chunks,
        Err(error) => {
            set_worker_failure(state, &queued, error.clone());
            return Err(Box::new(PendingPersistence {
                queued,
                chunks: None,
                next_chunk: 0,
                error,
            }));
        }
    };
    let mut pending = PendingPersistence {
        queued,
        chunks: Some(chunks),
        next_chunk: 0,
        error: NativeProfileTraceError::new(
            "native-trace-persistence",
            "native trace persistence has not completed",
            true,
        ),
    };
    match retry_pending(&mut pending, appender, state) {
        Ok(()) => Ok(()),
        Err(()) => Err(Box::new(pending)),
    }
}

fn retry_pending(
    pending: &mut PendingPersistence,
    appender: &Arc<dyn NativeBatchAppender>,
    state: &Arc<Mutex<SharedState>>,
) -> Result<(), ()> {
    let Some(chunks) = pending.chunks.as_ref() else {
        return Err(());
    };
    while let Some(chunk) = chunks.get(pending.next_chunk) {
        match appender.append_native_ndjson(&pending.queued.session_id, chunk.clone()) {
            Ok(()) => pending.next_chunk += 1,
            Err(error) => {
                pending.error = error.clone();
                set_worker_failure(state, &pending.queued, error);
                return Err(());
            }
        }
    }
    mark_persisted(state, &pending.queued);
    Ok(())
}

fn set_worker_failure(
    state: &Arc<Mutex<SharedState>>,
    queued: &QueuedBatch,
    error: NativeProfileTraceError,
) {
    let mut state = state
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    state.health.degraded = true;
    state.health.persistence_failures = state.health.persistence_failures.saturating_add(1);
    if let Some(active) = state.active.as_mut() {
        if active.id == queued.session_id && active.generation == queued.generation {
            active.failure = Some(error);
        }
    }
}

fn clear_worker_failure(state: &Arc<Mutex<SharedState>>, session_id: &Arc<str>, generation: u64) {
    let mut state = state
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    if let Some(active) = state.active.as_mut() {
        if active.id == *session_id && active.generation == generation {
            active.failure = None;
        }
    }
}

fn mark_persisted(state: &Arc<Mutex<SharedState>>, queued: &QueuedBatch) {
    let mut state = state
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    if let Some(active) = state.active.as_mut() {
        if active.id == queued.session_id && active.generation == queued.generation {
            active.persisted = active.persisted.saturating_add(1);
            active.failure = None;
        }
    }
}

fn drain_result(
    state: &Arc<Mutex<SharedState>>,
    session_id: &Arc<str>,
    generation: u64,
    accepted: u64,
) -> Result<(), NativeProfileTraceError> {
    let state = state
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let Some(active) = state
        .active
        .as_ref()
        .filter(|active| active.id == *session_id && active.generation == generation)
    else {
        return Err(NativeProfileTraceError::new(
            "stale-trace-session",
            "native trace drain session changed",
            false,
        ));
    };
    if let Some(error) = &active.failure {
        return Err(error.clone());
    }
    if active.persisted == accepted {
        Ok(())
    } else {
        Err(NativeProfileTraceError::new(
            "native-trace-drain",
            "accepted native trace evidence has not reached persistence",
            true,
        ))
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SerializedDrop {
    scope_id: u16,
    priority: &'static str,
    count: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SerializedPayload {
    kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    drops: Option<[SerializedDrop; 1]>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SerializedSample {
    subject_id: u64,
    score: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SerializedTraceLine<'a> {
    v: u8,
    kind: &'static str,
    priority: &'static str,
    mode: &'static str,
    session_id: &'a str,
    producer_id: u16,
    producer_seq: u64,
    monotonic_ms: u64,
    scope_id: u16,
    payload: SerializedPayload,
    #[serde(skip_serializing_if = "Option::is_none")]
    sequence_base: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    record_kinds: Option<Vec<&'static str>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    actions: Option<Vec<&'static str>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    subjects: Option<Vec<&'static str>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    reasons: Option<Vec<&'static str>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    incident_id: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    native_frame_id: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    site_id: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    action: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    subject: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    reason: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    cause_ref: Option<TraceRefV2>,
    #[serde(skip_serializing_if = "Option::is_none")]
    cause_refs: Option<Vec<TraceRefV2>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    scene_revision: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    viewport_revision: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    input_seq: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    gesture_seq: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    scenario_step_seq: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    duration_us: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    count: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    byte_delta: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    samples: Option<Vec<SerializedSample>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    sample_total: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    sample_digest: Option<String>,
}

fn serialize_batch(
    session_id: &str,
    batch: &TraceBatch,
    max_chunk_bytes: usize,
) -> Result<Vec<Vec<u8>>, NativeProfileTraceError> {
    let records = batch.decode().map_err(|error| {
        NativeProfileTraceError::new(
            "invalid-native-trace-batch",
            format!("native trace batch decode failed: {error:?}"),
            false,
        )
    })?;
    let mut chunks = Vec::new();
    let mut chunk = Vec::new();
    for record in records {
        let line = serialize_record(session_id, &record)?;
        if line.len() > max_chunk_bytes {
            return Err(NativeProfileTraceError::new(
                "native-trace-line-too-large",
                "one native trace NDJSON line exceeds the writer batch limit",
                false,
            ));
        }
        if !chunk.is_empty() && chunk.len().saturating_add(line.len()) > max_chunk_bytes {
            chunks.push(chunk);
            chunk = Vec::new();
        }
        chunk.extend_from_slice(&line);
    }
    if !chunk.is_empty() {
        chunks.push(chunk);
    }
    Ok(chunks)
}

fn serialize_record(
    session_id: &str,
    record: &TraceRecord,
) -> Result<Vec<u8>, NativeProfileTraceError> {
    let is_capability = record.record_kind_id == TRACE_RECORD_KIND_TRACE_CAPABILITIES;
    let record_kinds = is_capability
        .then(|| {
            (TRACE_RECORD_KIND_TRACE_CAPABILITIES..=TRACE_RECORD_KIND_SESSION_STOP)
                .map(record_kind)
                .collect::<Result<Vec<_>, _>>()
        })
        .transpose()?;
    let actions = is_capability
        .then(|| {
            (TRACE_ACTION_SIGNAL..=TRACE_ACTION_VERIFY)
                .map(|id| optional_action(id)?.ok_or_else(|| mapping_error("action", id)))
                .collect::<Result<Vec<_>, _>>()
        })
        .transpose()?;
    let subjects = is_capability
        .then(|| {
            (TRACE_SUBJECT_SESSION..=TRACE_SUBJECT_PROFILER)
                .map(|id| optional_subject(id)?.ok_or_else(|| mapping_error("subject", id)))
                .collect::<Result<Vec<_>, _>>()
        })
        .transpose()?;
    let reasons = is_capability
        .then(|| {
            (TRACE_REASON_MANUAL..=TRACE_REASON_UNSUPPORTED_CAPABILITY)
                .map(|id| optional_reason(id)?.ok_or_else(|| mapping_error("reason", id)))
                .collect::<Result<Vec<_>, _>>()
        })
        .transpose()?;
    let cause_refs = if record.cause_count == 0 {
        None
    } else {
        Some(
            record.cause_refs[..record.cause_count as usize]
                .iter()
                .map(|trace_ref| TraceRefV2 {
                    producer_id: trace_ref.producer_id,
                    producer_seq: trace_ref.producer_seq,
                })
                .collect::<Vec<_>>(),
        )
    };
    let cause_ref = cause_refs
        .as_ref()
        .and_then(|references| references.first().copied());
    let samples = if record.sample_count == 0 {
        None
    } else {
        Some(
            record.samples[..record.sample_count as usize]
                .iter()
                .map(|sample: &NumericSample| SerializedSample {
                    subject_id: sample.subject_id,
                    score: sample.score,
                })
                .collect::<Vec<_>>(),
        )
    };
    let payload = if record.record_kind_id == TRACE_RECORD_KIND_RECORDS_DROPPED
        && record.site_id == TRACE_SITE_RECORDER_DROP
    {
        if record.sample_count != 1 {
            return Err(NativeProfileTraceError::new(
                "invalid-native-trace-loss",
                "native records-dropped evidence requires one affected-priority sample",
                false,
            ));
        }
        let affected_priority_id = u16::try_from(record.samples[0].score).map_err(|_| {
            NativeProfileTraceError::new(
                "invalid-native-trace-loss",
                "native records-dropped affected priority is invalid",
                false,
            )
        })?;
        SerializedPayload {
            kind: "records-dropped",
            drops: Some([SerializedDrop {
                scope_id: record.scope_id,
                priority: priority(affected_priority_id)?,
                count: record.count,
            }]),
        }
    } else {
        SerializedPayload {
            kind: "none",
            drops: None,
        }
    };
    let line = SerializedTraceLine {
        v: 2,
        kind: record_kind(record.record_kind_id)?,
        priority: priority(record.priority_id)?,
        mode: if record.incident_id == 0 {
            "light"
        } else {
            "deep"
        },
        session_id,
        producer_id: record.producer_id,
        producer_seq: record.producer_seq,
        monotonic_ms: record.monotonic_ms,
        scope_id: record.scope_id,
        payload,
        sequence_base: is_capability.then_some(record.producer_seq),
        record_kinds,
        actions,
        subjects,
        reasons,
        incident_id: nonzero(record.incident_id),
        native_frame_id: nonzero(record.native_frame_id),
        site_id: nonzero(record.site_id),
        action: optional_action(record.action_id)?,
        subject: optional_subject(record.subject_id)?,
        reason: optional_reason(record.reason_id)?,
        cause_ref,
        cause_refs,
        scene_revision: context_value(record.context_flags, 1, record.scene_revision),
        viewport_revision: context_value(record.context_flags, 2, record.viewport_revision),
        input_seq: context_value(record.context_flags, 4, record.input_seq),
        gesture_seq: context_value(record.context_flags, 8, record.gesture_seq),
        scenario_step_seq: context_value(record.context_flags, 16, record.scenario_step_seq),
        duration_us: nonzero(record.duration_us),
        count: nonzero(record.count),
        byte_delta: nonzero_signed(record.byte_delta),
        samples,
        sample_total: nonzero(record.sample_total),
        sample_digest: nonzero(record.sample_digest).map(|value| value.to_string()),
    };
    let mut bytes = serde_json::to_vec(&line).map_err(|error| {
        NativeProfileTraceError::new(
            "native-trace-serialization",
            format!("native trace serialization failed: {error}"),
            false,
        )
    })?;
    bytes.push(b'\n');
    Ok(bytes)
}

fn nonzero<T: Copy + PartialEq + Default>(value: T) -> Option<T> {
    (value != T::default()).then_some(value)
}

fn nonzero_signed(value: i64) -> Option<i64> {
    (value != 0).then_some(value)
}

fn context_value(flags: u8, flag: u8, value: u64) -> Option<u64> {
    (flags & flag != 0).then_some(value)
}

fn mapping_error(category: &'static str, value: u16) -> NativeProfileTraceError {
    NativeProfileTraceError::new(
        "unknown-native-trace-discriminant",
        format!("unknown generated native trace {category} discriminant {value}"),
        false,
    )
}

fn record_kind(value: u16) -> Result<&'static str, NativeProfileTraceError> {
    match value {
        TRACE_RECORD_KIND_TRACE_CAPABILITIES => Ok("trace-capabilities"),
        TRACE_RECORD_KIND_TRACE_CONTEXT => Ok("trace-context"),
        TRACE_RECORD_KIND_SCENARIO_MARKER => Ok("scenario-marker"),
        TRACE_RECORD_KIND_GESTURE_MARKER => Ok("gesture-marker"),
        TRACE_RECORD_KIND_FRAME_SUMMARY => Ok("frame-summary"),
        TRACE_RECORD_KIND_CANVAS_EVENT => Ok("canvas-event"),
        TRACE_RECORD_KIND_INCIDENT_START => Ok("incident-start"),
        TRACE_RECORD_KIND_INCIDENT_STOP => Ok("incident-stop"),
        TRACE_RECORD_KIND_PROFILER_HEALTH => Ok("profiler-health"),
        TRACE_RECORD_KIND_RECORDS_DROPPED => Ok("records-dropped"),
        TRACE_RECORD_KIND_SESSION_STOP => Ok("session-stop"),
        _ => Err(mapping_error("record kind", value)),
    }
}

fn priority(value: u16) -> Result<&'static str, NativeProfileTraceError> {
    match value {
        TRACE_PRIORITY_PERFORMANCE => Ok("performance"),
        TRACE_PRIORITY_CORRECTNESS => Ok("correctness"),
        TRACE_PRIORITY_HEALTH => Ok("health"),
        _ => Err(mapping_error("priority", value)),
    }
}

fn optional_action(value: u16) -> Result<Option<&'static str>, NativeProfileTraceError> {
    match value {
        0 => Ok(None),
        TRACE_ACTION_SIGNAL => Ok(Some("signal")),
        TRACE_ACTION_INVALIDATE => Ok(Some("invalidate")),
        TRACE_ACTION_SCHEDULE => Ok(Some("schedule")),
        TRACE_ACTION_LOOKUP => Ok(Some("lookup")),
        TRACE_ACTION_ALLOCATE => Ok(Some("allocate")),
        TRACE_ACTION_PROCESS => Ok(Some("process")),
        TRACE_ACTION_REUSE => Ok(Some("reuse")),
        TRACE_ACTION_DROP => Ok(Some("drop")),
        TRACE_ACTION_SUBMIT => Ok(Some("submit")),
        TRACE_ACTION_PRESENT => Ok(Some("present")),
        TRACE_ACTION_VERIFY => Ok(Some("verify")),
        _ => Err(mapping_error("action", value)),
    }
}

fn optional_subject(value: u16) -> Result<Option<&'static str>, NativeProfileTraceError> {
    match value {
        0 => Ok(None),
        TRACE_SUBJECT_SESSION => Ok(Some("session")),
        TRACE_SUBJECT_INPUT => Ok(Some("input")),
        TRACE_SUBJECT_GESTURE => Ok(Some("gesture")),
        TRACE_SUBJECT_SCENE => Ok(Some("scene")),
        TRACE_SUBJECT_VIEWPORT => Ok(Some("viewport")),
        TRACE_SUBJECT_COMMIT => Ok(Some("commit")),
        TRACE_SUBJECT_QUEUE => Ok(Some("queue")),
        TRACE_SUBJECT_FRAME => Ok(Some("frame")),
        TRACE_SUBJECT_TILE => Ok(Some("tile")),
        TRACE_SUBJECT_NODE => Ok(Some("node")),
        TRACE_SUBJECT_TEXT => Ok(Some("text")),
        TRACE_SUBJECT_CHROME => Ok(Some("chrome")),
        TRACE_SUBJECT_GEOMETRY => Ok(Some("geometry")),
        TRACE_SUBJECT_INTERACTION => Ok(Some("interaction")),
        TRACE_SUBJECT_MEMORY => Ok(Some("memory")),
        TRACE_SUBJECT_TRANSPORT => Ok(Some("transport")),
        TRACE_SUBJECT_GPU => Ok(Some("gpu")),
        TRACE_SUBJECT_PRESENT => Ok(Some("present")),
        TRACE_SUBJECT_PROFILER => Ok(Some("profiler")),
        _ => Err(mapping_error("subject", value)),
    }
}

fn optional_reason(value: u16) -> Result<Option<&'static str>, NativeProfileTraceError> {
    match value {
        0 => Ok(None),
        TRACE_REASON_MANUAL => Ok(Some("manual")),
        TRACE_REASON_DEADLINE_MISS => Ok(Some("deadline-miss")),
        TRACE_REASON_QUEUE_COALESCED => Ok(Some("queue-coalesced")),
        TRACE_REASON_HEARTBEAT_MISSING => Ok(Some("heartbeat-missing")),
        TRACE_REASON_BROKEN_CAUSAL_LINEAGE => Ok(Some("broken-causal-lineage")),
        TRACE_REASON_RECORDS_DROPPED => Ok(Some("records-dropped")),
        TRACE_REASON_SINK_DEGRADED => Ok(Some("sink-degraded")),
        TRACE_REASON_UNSUPPORTED_CAPABILITY => Ok(Some("unsupported-capability")),
        _ => Err(mapping_error("reason", value)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn contended_admission_lock_returns_full_and_releases_reserved_bytes() {
        struct NoopAppender;
        impl NativeBatchAppender for NoopAppender {
            fn active_session_id(&self) -> Option<String> {
                Some("profile-lock".to_owned())
            }
            fn append_native_ndjson(
                &self,
                _session_id: &str,
                _ndjson: Vec<u8>,
            ) -> Result<(), NativeProfileTraceError> {
                Ok(())
            }
        }
        let adapter = NativeProfileTraceAdapter::new(Arc::new(NoopAppender)).unwrap();
        adapter
            .start(
                "profile-lock",
                TraceSessionContextV2 {
                    advertised_heartbeat_interval_ms: 250,
                },
            )
            .unwrap();
        let sink = adapter.sink();
        let _guard = adapter.inner.state.lock().unwrap();
        let mut record = TraceRecord::new(
            TRACE_RECORD_KIND_FRAME_SUMMARY,
            TRACE_PRIORITY_PERFORMANCE,
            1,
        );
        record.producer_seq = 1;
        let batch = TraceBatch::encode(&[record]).unwrap();
        assert_eq!(sink.try_emit(batch), TraceSinkStatus::Full);
        assert_eq!(sink.reserved_bytes(), 0);
    }

    #[test]
    fn lifecycle_epoch_exhaustion_is_terminal_without_blocking_stop_or_shutdown() {
        struct EpochAppender {
            active_session: Mutex<String>,
        }

        impl EpochAppender {
            fn set_active_session(&self, session_id: &str) {
                *self.active_session.lock().unwrap() = session_id.to_owned();
            }
        }

        impl NativeBatchAppender for EpochAppender {
            fn active_session_id(&self) -> Option<String> {
                Some(self.active_session.lock().unwrap().clone())
            }

            fn append_native_ndjson(
                &self,
                _session_id: &str,
                _ndjson: Vec<u8>,
            ) -> Result<(), NativeProfileTraceError> {
                Ok(())
            }
        }

        let appender = Arc::new(EpochAppender {
            active_session: Mutex::new("profile-epoch-last".to_owned()),
        });
        let adapter = NativeProfileTraceAdapter::with_limits_and_initial_lifecycle_epoch(
            Arc::clone(&appender),
            NATIVE_TRACE_QUEUE_CAPACITY,
            NATIVE_TRACE_QUEUE_MAX_BYTES,
            MAX_NATIVE_NDJSON_CHUNK_BYTES,
            u64::MAX - 1,
        )
        .unwrap();
        let sink = adapter.sink();
        adapter
            .start(
                "profile-epoch-last",
                TraceSessionContextV2 {
                    advertised_heartbeat_interval_ms: 250,
                },
            )
            .unwrap();
        adapter.stop("profile-epoch-last").unwrap();
        assert_eq!(adapter.stop("profile-epoch-last"), Ok(()));

        let mut record = TraceRecord::new(
            TRACE_RECORD_KIND_FRAME_SUMMARY,
            TRACE_PRIORITY_PERFORMANCE,
            94,
        );
        record.producer_seq = 94;
        assert_eq!(
            sink.try_emit(TraceBatch::encode(&[record]).unwrap()),
            TraceSinkStatus::Closed,
        );

        appender.set_active_session("profile-epoch-reopen");
        let exhausted = adapter
            .start(
                "profile-epoch-reopen",
                TraceSessionContextV2 {
                    advertised_heartbeat_interval_ms: 250,
                },
            )
            .unwrap_err();
        assert_eq!(exhausted.code, "native-trace-lifecycle-exhausted");
        assert!(!exhausted.retryable);

        let (drop_done_tx, drop_done_rx) = mpsc::sync_channel(0);
        let dropping = thread::spawn(move || {
            drop(adapter);
            drop_done_tx.send(()).unwrap();
        });
        drop_done_rx
            .recv_timeout(std::time::Duration::from_secs(2))
            .unwrap();
        dropping.join().unwrap();
    }

    #[test]
    fn failed_stop_publishes_to_current_callers_before_retry_admission() {
        #[derive(Default)]
        struct FailureState {
            attempts: usize,
            entered: bool,
            released: bool,
        }

        #[derive(Default)]
        struct BlockingFailureAppender {
            state: Mutex<FailureState>,
            changed: Condvar,
        }

        impl BlockingFailureAppender {
            fn wait_until_append_enters(&self) {
                let mut state = self.state.lock().unwrap();
                while !state.entered {
                    state = self.changed.wait(state).unwrap();
                }
            }

            fn release_append(&self) {
                let mut state = self.state.lock().unwrap();
                state.released = true;
                self.changed.notify_all();
            }

            fn attempts(&self) -> usize {
                self.state.lock().unwrap().attempts
            }
        }

        impl NativeBatchAppender for BlockingFailureAppender {
            fn active_session_id(&self) -> Option<String> {
                Some("profile-stop-publication".to_owned())
            }

            fn append_native_ndjson(
                &self,
                _session_id: &str,
                _ndjson: Vec<u8>,
            ) -> Result<(), NativeProfileTraceError> {
                let mut state = self.state.lock().unwrap();
                state.attempts += 1;
                let attempt = state.attempts;
                if attempt == 1 {
                    state.entered = true;
                    self.changed.notify_all();
                    while !state.released {
                        state = self.changed.wait(state).unwrap();
                    }
                    return Err(NativeProfileTraceError::new(
                        "profile-io",
                        "injected persistence failure",
                        true,
                    ));
                }
                Ok(())
            }
        }

        let appender = Arc::new(BlockingFailureAppender::default());
        let adapter = NativeProfileTraceAdapter::new(Arc::clone(&appender)).unwrap();
        adapter
            .start(
                "profile-stop-publication",
                TraceSessionContextV2 {
                    advertised_heartbeat_interval_ms: 250,
                },
            )
            .unwrap();
        let mut record = TraceRecord::new(
            TRACE_RECORD_KIND_FRAME_SUMMARY,
            TRACE_PRIORITY_PERFORMANCE,
            1,
        );
        record.producer_seq = 1;
        assert_eq!(
            adapter
                .sink()
                .try_emit(TraceBatch::encode(&[record]).unwrap()),
            TraceSinkStatus::Accepted,
        );
        appender.wait_until_append_enters();

        let (leader_done_tx, leader_done_rx) = mpsc::sync_channel(0);
        let leader_adapter = adapter.clone();
        let leader = thread::spawn(move || {
            leader_done_tx
                .send(leader_adapter.stop("profile-stop-publication"))
                .unwrap();
        });
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(2);
        let flight = loop {
            if let Some(flight) = adapter
                .inner
                .state
                .lock()
                .unwrap()
                .active
                .as_ref()
                .and_then(|active| active.stop_flight.clone())
            {
                break flight;
            }
            assert!(std::time::Instant::now() < deadline);
            thread::yield_now();
        };

        let (follower_started_tx, follower_started_rx) = mpsc::sync_channel(0);
        let (follower_done_tx, follower_done_rx) = mpsc::sync_channel(0);
        let follower_adapter = adapter.clone();
        let follower = thread::spawn(move || {
            follower_started_tx.send(()).unwrap();
            follower_done_tx
                .send(follower_adapter.stop("profile-stop-publication"))
                .unwrap();
        });
        follower_started_rx.recv().unwrap();
        while Arc::strong_count(&flight) < 4 {
            assert!(std::time::Instant::now() < deadline);
            thread::yield_now();
        }

        let publication_guard = flight.result.lock().unwrap();
        appender.release_append();
        flight.wait_until_publish_enters();
        let references_before_third = Arc::strong_count(&flight);

        let (third_started_tx, third_started_rx) = mpsc::sync_channel(0);
        let (third_done_tx, third_done_rx) = mpsc::sync_channel(0);
        let third_adapter = adapter.clone();
        let third = thread::spawn(move || {
            third_started_tx.send(()).unwrap();
            third_done_tx
                .send(third_adapter.stop("profile-stop-publication"))
                .unwrap();
        });
        third_started_rx.recv().unwrap();
        let third_deadline = std::time::Instant::now() + std::time::Duration::from_secs(2);
        loop {
            let current_flight = adapter
                .inner
                .state
                .lock()
                .unwrap()
                .active
                .as_ref()
                .and_then(|active| active.stop_flight.as_ref().cloned());
            let replaced = current_flight
                .as_ref()
                .is_some_and(|current| !Arc::ptr_eq(current, &flight));
            if replaced
                || Arc::strong_count(&flight) > references_before_third
                || appender.attempts() > 1
            {
                break;
            }
            assert!(
                std::time::Instant::now() < third_deadline,
                "third stop did not enter the publication/clear window",
            );
            thread::yield_now();
        }
        drop(publication_guard);

        let leader_error = leader_done_rx
            .recv_timeout(std::time::Duration::from_secs(5))
            .unwrap()
            .unwrap_err();
        let follower_error = follower_done_rx
            .recv_timeout(std::time::Duration::from_secs(5))
            .unwrap()
            .unwrap_err();
        let third_error = third_done_rx
            .recv_timeout(std::time::Duration::from_secs(5))
            .unwrap()
            .unwrap_err();
        leader.join().unwrap();
        follower.join().unwrap();
        third.join().unwrap();
        assert_eq!(leader_error.code, "profile-io");
        assert_eq!(follower_error, leader_error);
        assert_eq!(third_error, leader_error);

        adapter.stop("profile-stop-publication").unwrap();
        assert_eq!(appender.attempts(), 2);
    }

    #[test]
    fn persistence_reconciliation_preserves_terminal_worker_failure() {
        struct PanickingAppender;

        impl NativeBatchAppender for PanickingAppender {
            fn active_session_id(&self) -> Option<String> {
                Some("profile-reconcile-terminal".to_owned())
            }

            fn append_native_ndjson(
                &self,
                _session_id: &str,
                _ndjson: Vec<u8>,
            ) -> Result<(), NativeProfileTraceError> {
                panic!("injected reconciliation worker panic");
            }
        }

        let adapter = NativeProfileTraceAdapter::new(Arc::new(PanickingAppender)).unwrap();
        adapter
            .start(
                "profile-reconcile-terminal",
                TraceSessionContextV2 {
                    advertised_heartbeat_interval_ms: 250,
                },
            )
            .unwrap();
        let mut record = TraceRecord::new(
            TRACE_RECORD_KIND_FRAME_SUMMARY,
            TRACE_PRIORITY_PERFORMANCE,
            1,
        );
        record.producer_seq = 1;
        assert_eq!(
            adapter
                .sink()
                .try_emit(TraceBatch::encode(&[record]).unwrap()),
            TraceSinkStatus::Accepted,
        );
        adapter.inner.worker_completion.wait();

        let error = adapter
            .reconcile_persistence("profile-reconcile-terminal")
            .unwrap_err();
        assert_eq!(error.code, "native-trace-worker-panic");
        assert!(!error.retryable);
    }
}
