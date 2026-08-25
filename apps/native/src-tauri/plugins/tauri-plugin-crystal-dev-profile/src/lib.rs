use std::{
    fs::{self, File, OpenOptions},
    io::{self, BufWriter, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        mpsc::{self, Receiver, SyncSender},
        Arc, Mutex,
    },
    thread::{self, JoinHandle},
    time::{SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use tauri::{
    plugin::{Builder, TauriPlugin},
    AppHandle, Manager, Runtime, State,
};

#[path = "../../../../../../packages/render-core/src/trace/generated_schema_v2.rs"]
mod generated_trace_v2;

static SESSION_COUNTER: AtomicU64 = AtomicU64::new(0);
const SESSION_WRITER_PRODUCER_ID: u16 = generated_trace_v2::TRACE_PRODUCER_SESSION_WRITER;
const MAX_NATIVE_BATCH_BYTES: usize = 32 * 1024 * 1024;
const WORKER_QUEUE_CAPACITY: usize = 16;
const MAX_JSON_SAFE_COUNTER: u64 = 9_007_199_254_740_991;
const TRACE_RECORD_KINDS: &[&str] = &[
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
];
const TRACE_ACTIONS: &[&str] = &[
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
    "verify",
];
const TRACE_SUBJECTS: &[&str] = &[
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
    "profiler",
];
const TRACE_REASONS: &[&str] = &[
    "manual",
    "deadline-miss",
    "queue-coalesced",
    "heartbeat-missing",
    "broken-causal-lineage",
    "records-dropped",
    "sink-degraded",
    "unsupported-capability",
];

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProfileRecordingStart {
    started_at_unix_ms: u64,
    platform: String,
    build: String,
    #[serde(default)]
    qualification: Option<ProfileRecordingQualification>,
    #[serde(default)]
    version: Option<u8>,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProfileRecordingQualification {
    build_mode: String,
    build_identity: String,
    git_identity: String,
    viewport: QualificationViewport,
    profiler_mode: String,
    enabled_probes: Vec<u16>,
    probes: Vec<QualificationProbe>,
    clocks: Vec<QualificationClock>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct QualificationViewport {
    device_width: serde_json::Value,
    device_height: serde_json::Value,
    device_pixel_ratio: serde_json::Value,
    observed_refresh_interval_ms: serde_json::Value,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct QualificationProbe {
    probe_id: u16,
    state: String,
    trusted: bool,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct QualificationClock {
    clock_id: u16,
    state: String,
    trusted: bool,
    synchronized: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct QualificationHost {
    os: &'static str,
    cpu_class: &'static str,
    gpu_adapter: &'static str,
    renderer_backend: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PersistedProfileRecordingQualification {
    build_mode: String,
    build_identity: String,
    git_identity: String,
    viewport: QualificationViewport,
    profiler_mode: String,
    enabled_probes: Vec<u16>,
    host: QualificationHost,
    probes: Vec<QualificationProbe>,
    clocks: Vec<QualificationClock>,
    synchronization_supported: bool,
}

const QUALIFICATION_PROBE_IDS: [u16; 7] = [
    generated_trace_v2::TRACE_PROBE_TS_ROUTING,
    generated_trace_v2::TRACE_PROBE_NATIVE_CPU,
    generated_trace_v2::TRACE_PROBE_GPU_TIMESTAMPS,
    generated_trace_v2::TRACE_PROBE_QUEUE,
    generated_trace_v2::TRACE_PROBE_PRESENT,
    generated_trace_v2::TRACE_PROBE_PIXEL_VERIFICATION,
    generated_trace_v2::TRACE_PROBE_INPUT_TO_PRESENT,
];
const QUALIFICATION_CLOCK_IDS: [u16; 4] = [
    generated_trace_v2::TRACE_CLOCK_PERFORMANCE_NOW,
    generated_trace_v2::TRACE_CLOCK_RUST_INSTANT,
    generated_trace_v2::TRACE_CLOCK_METAL_GPU,
    generated_trace_v2::TRACE_CLOCK_DISPLAY_PRESENT,
];

fn normalized_capability_state(state: &str) -> String {
    match state {
        "supported" | "unsupported" | "unknown" => state.to_owned(),
        _ => "corrupt".to_owned(),
    }
}

fn unknown_viewport() -> QualificationViewport {
    QualificationViewport {
        device_width: serde_json::json!("unknown"),
        device_height: serde_json::json!("unknown"),
        device_pixel_ratio: serde_json::json!("unknown"),
        observed_refresh_interval_ms: serde_json::json!("unknown"),
    }
}

fn frontend_probe(
    qualification: Option<&ProfileRecordingQualification>,
    probe_id: u16,
) -> Option<QualificationProbe> {
    qualification?
        .probes
        .iter()
        .find(|probe| probe.probe_id == probe_id)
        .map(|probe| QualificationProbe {
            probe_id,
            state: normalized_capability_state(&probe.state),
            trusted: probe.trusted,
        })
}

fn frontend_clock(
    qualification: Option<&ProfileRecordingQualification>,
    clock_id: u16,
) -> Option<QualificationClock> {
    qualification?
        .clocks
        .iter()
        .find(|clock| clock.clock_id == clock_id)
        .map(|clock| QualificationClock {
            clock_id,
            state: normalized_capability_state(&clock.state),
            trusted: clock.trusted,
            synchronized: clock.synchronized,
        })
}

fn unknown_probe(probe_id: u16) -> QualificationProbe {
    QualificationProbe {
        probe_id,
        state: "unknown".to_owned(),
        trusted: false,
    }
}

fn unknown_clock(clock_id: u16) -> QualificationClock {
    QualificationClock {
        clock_id,
        state: "unknown".to_owned(),
        trusted: false,
        synchronized: false,
    }
}

fn complete_native_qualification(
    frontend: Option<&ProfileRecordingQualification>,
) -> PersistedProfileRecordingQualification {
    let probes = QUALIFICATION_PROBE_IDS
        .into_iter()
        .map(|probe_id| {
            if matches!(
                probe_id,
                generated_trace_v2::TRACE_PROBE_NATIVE_CPU
                    | generated_trace_v2::TRACE_PROBE_GPU_TIMESTAMPS
                    | generated_trace_v2::TRACE_PROBE_PRESENT
            ) {
                return unknown_probe(probe_id);
            }
            frontend_probe(frontend, probe_id).unwrap_or_else(|| unknown_probe(probe_id))
        })
        .collect();
    let clocks = QUALIFICATION_CLOCK_IDS
        .into_iter()
        .map(|clock_id| {
            if clock_id == generated_trace_v2::TRACE_CLOCK_RUST_INSTANT {
                return QualificationClock {
                    clock_id,
                    state: "supported".to_owned(),
                    trusted: true,
                    synchronized: false,
                };
            }
            if clock_id == generated_trace_v2::TRACE_CLOCK_DISPLAY_PRESENT {
                return QualificationClock {
                    clock_id,
                    state: "unsupported".to_owned(),
                    trusted: false,
                    synchronized: false,
                };
            }
            if clock_id == generated_trace_v2::TRACE_CLOCK_METAL_GPU {
                return unknown_clock(clock_id);
            }
            frontend_clock(frontend, clock_id).unwrap_or_else(|| unknown_clock(clock_id))
        })
        .collect();
    PersistedProfileRecordingQualification {
        build_mode: frontend
            .map(|qualification| qualification.build_mode.clone())
            .unwrap_or_else(|| "unknown".to_owned()),
        build_identity: frontend
            .map(|qualification| qualification.build_identity.clone())
            .unwrap_or_else(|| "unknown".to_owned()),
        git_identity: frontend
            .map(|qualification| qualification.git_identity.clone())
            .unwrap_or_else(|| "unknown".to_owned()),
        viewport: frontend
            .map(|qualification| qualification.viewport.clone())
            .unwrap_or_else(unknown_viewport),
        profiler_mode: frontend
            .map(|qualification| qualification.profiler_mode.clone())
            .unwrap_or_else(|| "unknown".to_owned()),
        enabled_probes: frontend
            .map(|qualification| {
                qualification
                    .enabled_probes
                    .iter()
                    .copied()
                    .filter(|probe_id| QUALIFICATION_PROBE_IDS.contains(probe_id))
                    .collect()
            })
            .unwrap_or_default(),
        host: QualificationHost {
            os: std::env::consts::OS,
            cpu_class: std::env::consts::ARCH,
            gpu_adapter: "unknown",
            renderer_backend: "unknown",
        },
        probes,
        clocks,
        synchronization_supported: false,
    }
}

#[derive(Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProfileRecordingStop {
    finished_at_unix_ms: u64,
    seq: u64,
    react_commit_count: u64,
    render_frame_count: u64,
    dropped_count: u64,
    #[serde(default)]
    losses: Vec<TraceLossSummary>,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum TraceLossSource {
    TsPendingQueue,
    NativeRecorder,
    NativeRuntime,
    CausalOverflow,
    SessionWriter,
}

impl TraceLossSource {
    fn index(self) -> usize {
        self as usize
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
pub struct TraceLossSummary {
    pub source: TraceLossSource,
    pub count: u64,
    pub reported: u64,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct LossLedgerEntry {
    occurred: u64,
    reported: u64,
    carried_to_stop: u64,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
struct LossLedger {
    entries: [LossLedgerEntry; 5],
}

impl LossLedger {
    fn record(&mut self, source: TraceLossSource, count: u64) {
        let entry = &mut self.entries[source.index()];
        increment_safe_counter(&mut entry.occurred, count);
    }

    fn report(&mut self, source: TraceLossSource, count: u64) {
        let entry = &mut self.entries[source.index()];
        increment_safe_counter(&mut entry.reported, count);
        entry.reported = entry.reported.min(entry.occurred);
    }

    fn merge_terminal(&mut self, loss: &TraceLossSummary) {
        let entry = &mut self.entries[loss.source.index()];
        entry.occurred = entry.occurred.max(loss.count.min(MAX_JSON_SAFE_COUNTER));
        entry.reported = entry
            .reported
            .max(loss.reported.min(entry.occurred).min(MAX_JSON_SAFE_COUNTER));
    }

    fn losses_for_stop(&mut self) -> Vec<TraceLossSummary> {
        self.entries
            .iter_mut()
            .enumerate()
            .map(|(index, entry)| {
                entry.carried_to_stop = entry.occurred;
                TraceLossSummary {
                    source: loss_source(index),
                    count: entry.carried_to_stop,
                    reported: entry.reported.min(entry.carried_to_stop),
                }
            })
            .collect()
    }

    fn terminal_health(&self) -> Vec<TraceLossSummary> {
        self.entries
            .iter()
            .enumerate()
            .filter(|(_, entry)| entry.occurred != 0)
            .map(|(index, entry)| TraceLossSummary {
                source: loss_source(index),
                count: entry.occurred,
                reported: entry.reported.min(entry.occurred),
            })
            .collect()
    }
}

fn loss_source(index: usize) -> TraceLossSource {
    match index {
        0 => TraceLossSource::TsPendingQueue,
        1 => TraceLossSource::NativeRecorder,
        2 => TraceLossSource::NativeRuntime,
        3 => TraceLossSource::CausalOverflow,
        _ => TraceLossSource::SessionWriter,
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ProfileRecordingSession {
    session_id: String,
    path: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ProfileWriterCommandError {
    code: &'static str,
    message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    persistence_health: Option<ProfilePersistenceHealth>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfilePersistenceHealth {
    pub degraded: bool,
    pub accepted_batches: u64,
    pub accepted_bytes: u64,
    pub rejected_batches: u64,
    pub rejected_bytes: u64,
    pub write_failure_batches: u64,
    pub write_failure_bytes: u64,
    pub losses: Vec<TraceLossSummary>,
}

impl ProfilePersistenceHealth {
    fn record_accepted(&mut self, bytes: usize) {
        increment_safe_counter(&mut self.accepted_batches, 1);
        increment_safe_counter(&mut self.accepted_bytes, bytes as u64);
    }

    fn record_rejected(&mut self, bytes: usize) {
        self.degraded = true;
        increment_safe_counter(&mut self.rejected_batches, 1);
        increment_safe_counter(&mut self.rejected_bytes, bytes as u64);
    }

    fn record_write_failure(&mut self, bytes: usize) {
        self.degraded = true;
        increment_safe_counter(&mut self.write_failure_batches, 1);
        increment_safe_counter(&mut self.write_failure_bytes, bytes as u64);
    }
}

fn increment_safe_counter(counter: &mut u64, increment: u64) {
    *counter = counter.saturating_add(increment).min(MAX_JSON_SAFE_COUNTER);
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProfileWriterError {
    pub code: &'static str,
    pub message: String,
    pub retryable: bool,
}

impl ProfileWriterError {
    fn new(code: &'static str, message: impl Into<String>, retryable: bool) -> Self {
        Self {
            code,
            message: message.into(),
            retryable,
        }
    }

    fn io(context: &str, error: io::Error) -> Self {
        Self::new("profile-io", format!("{context}: {error}"), true)
    }

    fn lane_closed() -> Self {
        Self::new(
            "profile-lane-closed",
            "profile writer lane is unavailable",
            true,
        )
    }
}

impl std::fmt::Display for ProfileWriterError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.message)
    }
}

impl std::error::Error for ProfileWriterError {}

impl ProfileWriterCommandError {
    fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            persistence_health: None,
        }
    }

    fn with_persistence_health(mut self, health: ProfilePersistenceHealth) -> Self {
        self.persistence_health = Some(health);
        self
    }
}

impl From<ProfileWriterError> for ProfileWriterCommandError {
    fn from(error: ProfileWriterError) -> Self {
        Self::new(error.code, error.message)
    }
}

fn finish_command_error(
    coordinator: &ProfileSessionCoordinator,
    error: ProfileWriterError,
) -> ProfileWriterCommandError {
    ProfileWriterCommandError::from(error).with_persistence_health(coordinator.persistence_health())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SessionStartRecord<'a> {
    v: u8,
    kind: &'static str,
    session_id: &'a str,
    seq: u64,
    started_at_unix_ms: u64,
    platform: &'a str,
    build: &'a str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SessionStartRecordV2<'a> {
    v: u8,
    kind: &'static str,
    session_id: &'a str,
    seq: u64,
    producer_id: u16,
    producer_seq: u64,
    started_at_unix_ms: u64,
    platform: &'a str,
    build: &'a str,
    qualification: &'a PersistedProfileRecordingQualification,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TraceCapabilitiesRecordV2<'a> {
    v: u8,
    kind: &'static str,
    priority: &'static str,
    mode: &'static str,
    session_id: &'a str,
    producer_id: u16,
    producer_seq: u64,
    monotonic_ms: u64,
    scope_id: u16,
    payload: serde_json::Value,
    sequence_base: u64,
    record_kinds: &'static [&'static str],
    actions: &'static [&'static str],
    subjects: &'static [&'static str],
    reasons: &'static [&'static str],
    probes: &'a [QualificationProbe],
    clocks: &'a [QualificationClock],
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SessionStopRecord<'a> {
    v: u8,
    kind: &'static str,
    session_id: &'a str,
    seq: u64,
    finished_at_unix_ms: u64,
    react_commit_count: u64,
    render_frame_count: u64,
    dropped_count: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SessionStopRecordV2<'a> {
    v: u8,
    kind: &'static str,
    session_id: &'a str,
    seq: u64,
    producer_id: u16,
    producer_seq: u64,
    finished_at_unix_ms: u64,
    react_commit_count: u64,
    render_frame_count: u64,
    dropped_count: u64,
    persistence_health: &'a ProfilePersistenceHealth,
    losses: &'a [TraceLossSummary],
}

struct ActiveSession {
    session_id: String,
    path: PathBuf,
    version: u8,
    writer_sequence: u64,
    writer: ProfileOutput,
}

enum ProfileOutput {
    File(BufWriter<File>),
    #[cfg(test)]
    Test(Box<dyn Write + Send>),
}

impl Write for ProfileOutput {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        match self {
            Self::File(writer) => writer.write(bytes),
            #[cfg(test)]
            Self::Test(writer) => writer.write(bytes),
        }
    }

    fn flush(&mut self) -> io::Result<()> {
        match self {
            Self::File(writer) => writer.flush(),
            #[cfg(test)]
            Self::Test(writer) => writer.flush(),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum AppendSource {
    WebContent,
    Native,
}

struct PendingAppend {
    bytes: Vec<u8>,
    consumed: usize,
    source: AppendSource,
}

struct PendingFinalization {
    append: PendingAppend,
    stop: ProfileRecordingStop,
}

#[derive(Default)]
struct ProfileWriter {
    active: Option<ActiveSession>,
    pending_append: Option<PendingAppend>,
    pending_finalization: Option<PendingFinalization>,
}

fn unix_ms() -> io::Result<u64> {
    let duration = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(io::Error::other)?;
    Ok(duration.as_millis().try_into().unwrap_or(u64::MAX))
}

fn write_json_line(writer: &mut (impl Write + ?Sized), value: &impl Serialize) -> io::Result<()> {
    serde_json::to_writer(&mut *writer, value).map_err(io::Error::other)?;
    writer.write_all(b"\n")
}

impl ProfileWriter {
    fn begin(
        &mut self,
        directory: &Path,
        start: ProfileRecordingStart,
    ) -> io::Result<ProfileRecordingSession> {
        self.begin_at(directory, start, unix_ms()?)
    }

    fn begin_at(
        &mut self,
        directory: &Path,
        start: ProfileRecordingStart,
        base_unix_ms: u64,
    ) -> io::Result<ProfileRecordingSession> {
        let version = start.version.unwrap_or(1);
        if !matches!(version, 1 | 2) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "unsupported profile recording version",
            ));
        }
        self.close_abandoned()?;
        fs::create_dir_all(directory)?;

        let (path, file, filename_unix_ms) = (0..10_000_u64)
            .find_map(|offset| {
                let filename_unix_ms = base_unix_ms.saturating_add(offset);
                let path = directory.join(format!("crystal-profile-{filename_unix_ms}.ndjson"));
                match OpenOptions::new().write(true).create_new(true).open(&path) {
                    Ok(file) => Some(Ok((path, file, filename_unix_ms))),
                    Err(error) if error.kind() == io::ErrorKind::AlreadyExists => None,
                    Err(error) => Some(Err(error)),
                }
            })
            .transpose()?
            .ok_or_else(|| {
                io::Error::new(
                    io::ErrorKind::AlreadyExists,
                    "unable to allocate a unique profile filename",
                )
            })?;

        let counter = SESSION_COUNTER.fetch_add(1, Ordering::Relaxed);
        let session_id = format!("profile-{filename_unix_ms}-{counter}");
        let mut writer = ProfileOutput::File(BufWriter::new(file));
        let qualification = complete_native_qualification(start.qualification.as_ref());
        if version == 1 {
            write_json_line(
                &mut writer,
                &SessionStartRecord {
                    v: 1,
                    kind: "session-start",
                    session_id: &session_id,
                    seq: 0,
                    started_at_unix_ms: start.started_at_unix_ms,
                    platform: &start.platform,
                    build: &start.build,
                },
            )?;
        } else {
            write_json_line(
                &mut writer,
                &TraceCapabilitiesRecordV2 {
                    v: 2,
                    kind: "trace-capabilities",
                    priority: "health",
                    mode: "light",
                    session_id: &session_id,
                    producer_id: SESSION_WRITER_PRODUCER_ID,
                    producer_seq: 1,
                    monotonic_ms: 0,
                    scope_id: 1,
                    payload: serde_json::json!({ "kind": "none" }),
                    sequence_base: 1,
                    record_kinds: TRACE_RECORD_KINDS,
                    actions: TRACE_ACTIONS,
                    subjects: TRACE_SUBJECTS,
                    reasons: TRACE_REASONS,
                    probes: &qualification.probes,
                    clocks: &qualification.clocks,
                },
            )?;
            write_json_line(
                &mut writer,
                &SessionStartRecordV2 {
                    v: 2,
                    kind: "session-start",
                    session_id: &session_id,
                    seq: 0,
                    producer_id: SESSION_WRITER_PRODUCER_ID,
                    producer_seq: 2,
                    started_at_unix_ms: start.started_at_unix_ms,
                    platform: &start.platform,
                    build: &start.build,
                    qualification: &qualification,
                },
            )?;
        }
        writer.flush()?;

        let session = ProfileRecordingSession {
            session_id: session_id.clone(),
            path: path.to_string_lossy().into_owned(),
        };
        self.active = Some(ActiveSession {
            session_id,
            path,
            version,
            writer_sequence: 2 * u64::from(version == 2),
            writer,
        });
        Ok(session)
    }

    #[cfg(test)]
    fn append(&mut self, session_id: &str, ndjson: &str) -> io::Result<()> {
        self.append_bytes(session_id, ndjson.as_bytes(), AppendSource::WebContent)
    }

    fn append_bytes(
        &mut self,
        session_id: &str,
        bytes: &[u8],
        source: AppendSource,
    ) -> io::Result<()> {
        self.active_mut(session_id)?;
        if self.pending_finalization.is_some() {
            return Err(io::Error::new(
                io::ErrorKind::BrokenPipe,
                "profile recording is already finishing",
            ));
        }

        match self.pending_append.as_ref() {
            Some(pending) if pending.bytes != bytes || pending.source != source => {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidInput,
                    "a different profile batch is already pending",
                ));
            }
            Some(_) => {}
            None => {
                self.pending_append = Some(PendingAppend {
                    bytes: bytes.to_vec(),
                    consumed: 0,
                    source,
                });
            }
        }

        let active = self.active.as_mut().expect("validated active session");
        let pending = self
            .pending_append
            .as_mut()
            .expect("installed pending append");
        write_pending_append(&mut active.writer, pending)?;
        self.pending_append = None;
        Ok(())
    }

    #[cfg(test)]
    fn finish(&mut self, session_id: &str, stop: ProfileRecordingStop) -> io::Result<String> {
        self.finish_with_health(session_id, stop, &ProfilePersistenceHealth::default(), &[])
    }

    fn finish_with_health(
        &mut self,
        session_id: &str,
        stop: ProfileRecordingStop,
        health: &ProfilePersistenceHealth,
        losses: &[TraceLossSummary],
    ) -> io::Result<String> {
        self.active_mut(session_id)?;
        if self.pending_append.is_some() {
            return Err(io::Error::new(
                io::ErrorKind::WouldBlock,
                "profile batch must finish before session finalization",
            ));
        }

        if let Some(pending) = self.pending_finalization.as_ref() {
            if pending.stop != stop {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidInput,
                    "a different profile finalization is already pending",
                ));
            }
        } else {
            let active = self.active.as_ref().expect("validated active session");
            let mut stop_line = if active.version == 1 {
                serde_json::to_vec(&SessionStopRecord {
                    v: 1,
                    kind: "session-stop",
                    session_id,
                    seq: stop.seq.saturating_add(1),
                    finished_at_unix_ms: stop.finished_at_unix_ms,
                    react_commit_count: stop.react_commit_count,
                    render_frame_count: stop.render_frame_count,
                    dropped_count: stop.dropped_count,
                })
                .map_err(io::Error::other)?
            } else {
                serde_json::to_vec(&SessionStopRecordV2 {
                    v: 2,
                    kind: "session-stop",
                    session_id,
                    seq: stop.seq.saturating_add(1),
                    producer_id: SESSION_WRITER_PRODUCER_ID,
                    producer_seq: active.writer_sequence.saturating_add(1),
                    finished_at_unix_ms: stop.finished_at_unix_ms,
                    react_commit_count: stop.react_commit_count,
                    render_frame_count: stop.render_frame_count,
                    dropped_count: stop.dropped_count,
                    persistence_health: health,
                    losses,
                })
                .map_err(io::Error::other)?
            };
            stop_line.push(b'\n');
            self.pending_finalization = Some(PendingFinalization {
                append: PendingAppend {
                    bytes: stop_line,
                    consumed: 0,
                    source: AppendSource::WebContent,
                },
                stop: stop.clone(),
            });
        }

        let active = self.active.as_mut().expect("validated active session");
        let pending = self
            .pending_finalization
            .as_mut()
            .expect("installed pending finalization");
        write_pending_append(&mut active.writer, &mut pending.append)?;

        let active = self.active.take().expect("flushed active session");
        self.pending_finalization = None;
        Ok(active.path.to_string_lossy().into_owned())
    }

    fn active_mut(&mut self, session_id: &str) -> io::Result<&mut ActiveSession> {
        match self.active.as_mut() {
            Some(active) if active.session_id == session_id => Ok(active),
            Some(_) => Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "stale profile recording session",
            )),
            None => Err(io::Error::new(
                io::ErrorKind::NotFound,
                "no active profile recording session",
            )),
        }
    }

    fn close_abandoned(&mut self) -> io::Result<()> {
        if let Some(active) = self.active.as_mut() {
            if let Some(pending) = self.pending_append.as_mut() {
                // A prior append may have been accepted only in part before its
                // command reply failed. Complete those exact retained bytes
                // before replacing the session; dropping the remainder could
                // leave a truncated final NDJSON line in the abandoned file.
                write_pending_append(&mut active.writer, pending)?;
            } else if let Some(pending) = self.pending_finalization.as_mut() {
                write_pending_append(&mut active.writer, &mut pending.append)?;
            } else {
                active.writer.flush()?;
            }
        }
        self.active.take();
        self.pending_append = None;
        self.pending_finalization = None;
        Ok(())
    }
}

fn write_pending_append(
    writer: &mut (impl Write + ?Sized),
    pending: &mut PendingAppend,
) -> io::Result<()> {
    // Complete any BufWriter flush that failed after accepting bytes during the
    // previous command attempt before handing it bytes from a later offset.
    writer.flush()?;
    while pending.consumed < pending.bytes.len() {
        let written = writer.write(&pending.bytes[pending.consumed..])?;
        if written == 0 {
            return Err(io::Error::new(
                io::ErrorKind::WriteZero,
                "failed to make progress writing profile batch",
            ));
        }
        pending.consumed += written;
        // Persist each acknowledged slice before attempting the next one. If
        // this fails, the retained offset and BufWriter buffer make retry
        // resume instead of replaying an already accepted prefix.
        writer.flush()?;
    }
    Ok(())
}

#[derive(Default)]
struct CoordinatorSnapshot {
    active_session_id: Option<String>,
    health: ProfilePersistenceHealth,
    loss_ledger: LossLedger,
}

enum WorkerCommand {
    Begin {
        primary_directory: Option<PathBuf>,
        fallback_directory: Result<PathBuf, ProfileWriterError>,
        start: ProfileRecordingStart,
        reply: SyncSender<Result<ProfileRecordingSession, ProfileWriterError>>,
    },
    Append {
        session_id: String,
        bytes: Vec<u8>,
        source: AppendSource,
        reply: SyncSender<Result<(), ProfileWriterError>>,
    },
    Finish {
        session_id: String,
        stop: ProfileRecordingStop,
        reply: SyncSender<Result<String, ProfileWriterError>>,
    },
}

struct ProfileSessionCoordinatorInner {
    sender: Mutex<Option<SyncSender<WorkerCommand>>>,
    snapshot: Arc<Mutex<CoordinatorSnapshot>>,
    worker: Mutex<Option<JoinHandle<()>>>,
}

impl Drop for ProfileSessionCoordinatorInner {
    fn drop(&mut self) {
        if let Ok(sender) = self.sender.get_mut() {
            sender.take();
        }
        if let Ok(worker) = self.worker.get_mut() {
            if let Some(worker) = worker.take() {
                let _ = worker.join();
            }
        }
    }
}

#[derive(Clone)]
pub struct ProfileSessionCoordinator {
    inner: Arc<ProfileSessionCoordinatorInner>,
}

impl ProfileSessionCoordinator {
    fn try_new() -> io::Result<Self> {
        Self::try_new_with_writer(ProfileWriter::default())
    }

    fn try_new_with_writer(writer: ProfileWriter) -> io::Result<Self> {
        let (sender, receiver) = mpsc::sync_channel(WORKER_QUEUE_CAPACITY);
        let snapshot = Arc::new(Mutex::new(CoordinatorSnapshot {
            active_session_id: writer
                .active
                .as_ref()
                .map(|active| active.session_id.clone()),
            health: ProfilePersistenceHealth::default(),
            loss_ledger: LossLedger::default(),
        }));
        let worker_snapshot = Arc::clone(&snapshot);
        let worker = thread::Builder::new()
            .name("crystal-profile-session-writer".to_owned())
            .spawn(move || worker_loop(receiver, writer, worker_snapshot))?;
        Ok(Self {
            inner: Arc::new(ProfileSessionCoordinatorInner {
                sender: Mutex::new(Some(sender)),
                snapshot,
                worker: Mutex::new(Some(worker)),
            }),
        })
    }

    pub fn is_active(&self) -> bool {
        self.active_session_id().is_some()
    }

    pub fn active_session_id(&self) -> Option<String> {
        self.with_snapshot(|snapshot| snapshot.active_session_id.clone())
    }

    pub fn append_native_ndjson(
        &self,
        session_id: &str,
        ndjson: Vec<u8>,
    ) -> Result<(), ProfileWriterError> {
        if let Err(error) = self.validate_native_append(session_id, &ndjson) {
            self.with_snapshot_mut(|snapshot| {
                snapshot.health.record_rejected(ndjson.len());
                snapshot
                    .loss_ledger
                    .record(TraceLossSource::SessionWriter, 1);
                snapshot.health.losses = snapshot.loss_ledger.terminal_health();
            });
            return Err(error);
        }
        self.submit_append(session_id.to_owned(), ndjson, AppendSource::Native)
    }

    pub fn persistence_health(&self) -> ProfilePersistenceHealth {
        self.with_snapshot(|snapshot| snapshot.health.clone())
    }

    fn validate_native_append(
        &self,
        session_id: &str,
        ndjson: &[u8],
    ) -> Result<(), ProfileWriterError> {
        match self.active_session_id() {
            Some(active) if active == session_id => {}
            Some(_) => {
                return Err(ProfileWriterError::new(
                    "stale-session",
                    "stale profile recording session",
                    false,
                ));
            }
            None => {
                return Err(ProfileWriterError::new(
                    "no-active-session",
                    "no active profile recording session",
                    false,
                ));
            }
        }
        if ndjson.is_empty() {
            return Err(ProfileWriterError::new(
                "invalid-native-batch",
                "native profile batch is empty",
                false,
            ));
        }
        if ndjson.len() > MAX_NATIVE_BATCH_BYTES {
            return Err(ProfileWriterError::new(
                "native-batch-too-large",
                "native profile batch exceeds 32 MiB",
                false,
            ));
        }
        let text = std::str::from_utf8(ndjson).map_err(|_| {
            ProfileWriterError::new(
                "invalid-native-batch",
                "native profile batch is not valid UTF-8",
                false,
            )
        })?;
        if !text.ends_with('\n') {
            return Err(ProfileWriterError::new(
                "invalid-native-batch",
                "native profile batch must end with a newline",
                false,
            ));
        }
        for line in text[..text.len() - 1].split('\n') {
            if line.is_empty() || serde_json::from_str::<serde_json::Value>(line).is_err() {
                return Err(ProfileWriterError::new(
                    "invalid-native-batch",
                    "native profile batch contains invalid NDJSON",
                    false,
                ));
            }
        }
        Ok(())
    }

    fn begin_with_directories(
        &self,
        primary_directory: Option<PathBuf>,
        fallback_directory: Result<PathBuf, ProfileWriterError>,
        start: ProfileRecordingStart,
    ) -> Result<ProfileRecordingSession, ProfileWriterError> {
        let (reply, response) = mpsc::sync_channel(0);
        self.send(WorkerCommand::Begin {
            primary_directory,
            fallback_directory,
            start,
            reply,
        })?;
        response
            .recv()
            .map_err(|_| ProfileWriterError::lane_closed())?
    }

    #[cfg(test)]
    fn begin_in_directory(
        &self,
        directory: &Path,
        start: ProfileRecordingStart,
    ) -> Result<ProfileRecordingSession, ProfileWriterError> {
        self.begin_with_directories(
            Some(directory.to_path_buf()),
            Err(ProfileWriterError::new(
                "profile-path",
                "test fallback is unavailable",
                false,
            )),
            start,
        )
    }

    fn append_webcontent(
        &self,
        session_id: &str,
        ndjson: String,
    ) -> Result<(), ProfileWriterError> {
        self.submit_append(
            session_id.to_owned(),
            ndjson.into_bytes(),
            AppendSource::WebContent,
        )
    }

    fn submit_append(
        &self,
        session_id: String,
        bytes: Vec<u8>,
        source: AppendSource,
    ) -> Result<(), ProfileWriterError> {
        let (reply, response) = mpsc::sync_channel(0);
        self.send(WorkerCommand::Append {
            session_id,
            bytes,
            source,
            reply,
        })?;
        response
            .recv()
            .map_err(|_| ProfileWriterError::lane_closed())?
    }

    fn finish_internal(
        &self,
        session_id: &str,
        stop: ProfileRecordingStop,
    ) -> Result<String, ProfileWriterError> {
        let (reply, response) = mpsc::sync_channel(0);
        self.send(WorkerCommand::Finish {
            session_id: session_id.to_owned(),
            stop,
            reply,
        })?;
        response
            .recv()
            .map_err(|_| ProfileWriterError::lane_closed())?
    }

    fn send(&self, command: WorkerCommand) -> Result<(), ProfileWriterError> {
        let sender = self
            .inner
            .sender
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .as_ref()
            .cloned()
            .ok_or_else(ProfileWriterError::lane_closed)?;
        sender
            .send(command)
            .map_err(|_| ProfileWriterError::lane_closed())
    }

    fn with_snapshot<T>(&self, read: impl FnOnce(&CoordinatorSnapshot) -> T) -> T {
        let snapshot = self
            .inner
            .snapshot
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        read(&snapshot)
    }

    fn with_snapshot_mut<T>(&self, write: impl FnOnce(&mut CoordinatorSnapshot) -> T) -> T {
        let mut snapshot = self
            .inner
            .snapshot
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        write(&mut snapshot)
    }

    #[cfg(test)]
    fn new_for_tests() -> Self {
        Self::try_new().expect("start profile writer test worker")
    }

    #[cfg(test)]
    fn new_for_tests_with_writer(writer: ProfileWriter) -> Self {
        Self::try_new_with_writer(writer).expect("start profile writer test worker")
    }
}

fn observe_native_losses(ledger: &mut LossLedger, ndjson: &[u8]) {
    let Ok(text) = std::str::from_utf8(ndjson) else {
        return;
    };
    for line in text.lines() {
        let Ok(record) = serde_json::from_str::<serde_json::Value>(line) else {
            continue;
        };
        let site_id = record.get("siteId").and_then(serde_json::Value::as_u64);
        let observed = match site_id {
            Some(14) => record
                .get("count")
                .and_then(serde_json::Value::as_u64)
                .map(|count| (TraceLossSource::NativeRecorder, count)),
            Some(15 | 16 | 17) => record
                .get("count")
                .and_then(serde_json::Value::as_u64)
                .map(|count| (TraceLossSource::NativeRuntime, count)),
            Some(12) => record
                .get("samples")
                .and_then(serde_json::Value::as_array)
                .and_then(|samples| samples.first())
                .and_then(|sample| sample.get("score"))
                .and_then(serde_json::Value::as_u64)
                .map(|count| (TraceLossSource::CausalOverflow, count)),
            _ => None,
        };
        if let Some((source, count)) = observed {
            ledger.record(source, count);
            ledger.report(source, count);
        }
    }
}

fn worker_loop(
    receiver: Receiver<WorkerCommand>,
    mut writer: ProfileWriter,
    snapshot: Arc<Mutex<CoordinatorSnapshot>>,
) {
    while let Ok(command) = receiver.recv() {
        match command {
            WorkerCommand::Begin {
                primary_directory,
                fallback_directory,
                start,
                reply,
            } => {
                let primary_result = primary_directory
                    .as_deref()
                    .map(|directory| writer.begin(directory, start.clone()));
                let result = match primary_result {
                    Some(Ok(session)) => Ok(session),
                    Some(Err(_)) | None => match fallback_directory {
                        Ok(fallback) => writer.begin(&fallback, start).map_err(|error| {
                            ProfileWriterError::io("failed to create profile recording", error)
                        }),
                        Err(error) => Err(error),
                    },
                };
                if let Ok(session) = &result {
                    let mut state = snapshot
                        .lock()
                        .unwrap_or_else(std::sync::PoisonError::into_inner);
                    state.active_session_id = Some(session.session_id.clone());
                    state.health = ProfilePersistenceHealth::default();
                    state.loss_ledger = LossLedger::default();
                }
                let _ = reply.send(result);
            }
            WorkerCommand::Append {
                session_id,
                bytes,
                source,
                reply,
            } => {
                let byte_count = bytes.len();
                let result = writer
                    .append_bytes(&session_id, &bytes, source)
                    .map_err(map_append_error);
                {
                    let mut state = snapshot
                        .lock()
                        .unwrap_or_else(std::sync::PoisonError::into_inner);
                    match &result {
                        Ok(()) => {
                            state.health.record_accepted(byte_count);
                            if source == AppendSource::Native {
                                observe_native_losses(&mut state.loss_ledger, &bytes);
                            }
                        }
                        Err(error) if error.code == "profile-io" => {
                            state.health.record_write_failure(byte_count);
                            state.loss_ledger.record(TraceLossSource::SessionWriter, 1);
                        }
                        Err(_) => {
                            state.health.record_rejected(byte_count);
                            state.loss_ledger.record(TraceLossSource::SessionWriter, 1);
                        }
                    }
                    state.health.losses = state.loss_ledger.terminal_health();
                }
                let _ = reply.send(result);
            }
            WorkerCommand::Finish {
                session_id,
                stop,
                reply,
            } => {
                let (health, losses) = {
                    let mut state = snapshot
                        .lock()
                        .unwrap_or_else(std::sync::PoisonError::into_inner);
                    for loss in &stop.losses {
                        state.loss_ledger.merge_terminal(loss);
                    }
                    let losses = state.loss_ledger.losses_for_stop();
                    state.health.losses = state.loss_ledger.terminal_health();
                    (state.health.clone(), losses)
                };
                let result = writer
                    .finish_with_health(&session_id, stop, &health, &losses)
                    .map_err(map_finish_error);
                let final_writer_rejected =
                    result.is_err() && writer.pending_finalization.is_some();
                let mut state = snapshot
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner);
                if result.is_ok() {
                    state.active_session_id = None;
                } else if final_writer_rejected {
                    state.health.record_write_failure(0);
                    state.loss_ledger.record(TraceLossSource::SessionWriter, 1);
                    state.health.losses = state.loss_ledger.terminal_health();
                }
                let _ = reply.send(result);
            }
        }
    }
}

fn map_append_error(error: io::Error) -> ProfileWriterError {
    match error.kind() {
        io::ErrorKind::PermissionDenied => {
            ProfileWriterError::new("stale-session", "stale profile recording session", false)
        }
        io::ErrorKind::NotFound => ProfileWriterError::new(
            "no-active-session",
            "no active profile recording session",
            false,
        ),
        io::ErrorKind::InvalidInput | io::ErrorKind::WouldBlock | io::ErrorKind::BrokenPipe => {
            ProfileWriterError::new("pending-profile-batch", error.to_string(), true)
        }
        _ => ProfileWriterError::io("failed to append profile recording", error),
    }
}

fn map_finish_error(error: io::Error) -> ProfileWriterError {
    match error.kind() {
        io::ErrorKind::PermissionDenied => {
            ProfileWriterError::new("stale-session", "stale profile recording session", false)
        }
        io::ErrorKind::NotFound => ProfileWriterError::new(
            "no-active-session",
            "no active profile recording session",
            false,
        ),
        _ => ProfileWriterError::io("failed to finish profile recording", error),
    }
}

fn fallback_directory<R: Runtime>(
    app: &AppHandle<R>,
) -> Result<PathBuf, ProfileWriterCommandError> {
    app.path()
        .app_log_dir()
        .map(|directory| directory.join("profiles"))
        .map_err(|error| {
            ProfileWriterCommandError::new(
                "profile-path",
                format!("profile fallback directory is unavailable: {error}"),
            )
        })
}

pub fn coordinator<R: Runtime>(app: &AppHandle<R>) -> ProfileSessionCoordinator {
    app.state::<ProfileSessionCoordinator>().inner().clone()
}

#[tauri::command]
async fn begin<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, ProfileSessionCoordinator>,
    start: ProfileRecordingStart,
) -> Result<ProfileRecordingSession, ProfileWriterCommandError> {
    let downloads = app.path().download_dir().ok();
    // Resolve the fallback eagerly while the AppHandle is available, but do
    // not require it unless Downloads is unavailable or unwritable. A broken
    // app-log path must not prevent a perfectly valid Downloads capture.
    let fallback = fallback_directory(&app);
    let coordinator = state.inner().clone();

    tauri::async_runtime::spawn_blocking(move || {
        let fallback =
            fallback.map_err(|error| ProfileWriterError::new(error.code, error.message, false));
        coordinator
            .begin_with_directories(downloads, fallback, start)
            .map_err(ProfileWriterCommandError::from)
    })
    .await
    .map_err(|_| ProfileWriterCommandError::new("profile-task", "profile writer task failed"))?
}

#[tauri::command]
async fn append(
    state: State<'_, ProfileSessionCoordinator>,
    session_id: String,
    ndjson: String,
) -> Result<(), ProfileWriterCommandError> {
    let coordinator = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        coordinator
            .append_webcontent(&session_id, ndjson)
            .map_err(ProfileWriterCommandError::from)
    })
    .await
    .map_err(|_| ProfileWriterCommandError::new("profile-task", "profile writer task failed"))?
}

#[tauri::command]
async fn finish(
    state: State<'_, ProfileSessionCoordinator>,
    session_id: String,
    stop: ProfileRecordingStop,
) -> Result<String, ProfileWriterCommandError> {
    let coordinator = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        coordinator
            .finish_internal(&session_id, stop)
            .map_err(|error| finish_command_error(&coordinator, error))
    })
    .await
    .map_err(|_| ProfileWriterCommandError::new("profile-task", "profile writer task failed"))?
}

#[must_use]
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("crystal-dev-profile")
        .setup(|app, _api| {
            app.manage(ProfileSessionCoordinator::try_new()?);
            app.add_capability(include_str!("../capabilities/development.json"))?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![begin, append, finish])
        .build()
}

#[cfg(test)]
mod tests {
    use std::{
        fs,
        sync::atomic::{AtomicU64, Ordering},
    };

    use serde_json::Value;

    use super::*;

    static TEST_COUNTER: AtomicU64 = AtomicU64::new(0);

    struct ScriptedWriter {
        bytes: Vec<u8>,
        max_write: usize,
        write_calls: usize,
        flush_calls: usize,
        fail_write_call: Option<usize>,
        fail_flush_call: Option<usize>,
    }

    impl Write for ScriptedWriter {
        fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
            let call = self.write_calls;
            self.write_calls += 1;
            if self.fail_write_call == Some(call) {
                self.fail_write_call = None;
                return Err(io::Error::other("injected write failure"));
            }
            let written = bytes.len().min(self.max_write);
            self.bytes.extend_from_slice(&bytes[..written]);
            Ok(written)
        }

        fn flush(&mut self) -> io::Result<()> {
            let call = self.flush_calls;
            self.flush_calls += 1;
            if self.fail_flush_call == Some(call) {
                self.fail_flush_call = None;
                return Err(io::Error::other("injected flush failure"));
            }
            Ok(())
        }
    }

    #[derive(Clone, Default)]
    struct ControlledOutput {
        state: Arc<Mutex<ControlledOutputState>>,
    }

    #[derive(Default)]
    struct ControlledOutputState {
        bytes: Vec<u8>,
        accepted_before_write_failure: Option<usize>,
        fail_flush_call: Option<usize>,
        flush_calls: usize,
    }

    impl ControlledOutput {
        fn fail_write_after(&self, accepted_bytes: usize) {
            self.state.lock().unwrap().accepted_before_write_failure = Some(accepted_bytes);
        }

        fn fail_next_post_write_flush(&self) {
            let mut state = self.state.lock().unwrap();
            state.fail_flush_call = Some(state.flush_calls.saturating_add(1));
        }

        fn bytes(&self) -> Vec<u8> {
            self.state.lock().unwrap().bytes.clone()
        }
    }

    impl Write for ControlledOutput {
        fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
            let mut state = self.state.lock().unwrap();
            if state.accepted_before_write_failure == Some(0) {
                state.accepted_before_write_failure = None;
                return Err(io::Error::other("injected write failure"));
            }
            let written = match state.accepted_before_write_failure {
                Some(remaining) => bytes.len().min(remaining),
                None => bytes.len(),
            };
            state.bytes.extend_from_slice(&bytes[..written]);
            if let Some(remaining) = state.accepted_before_write_failure.as_mut() {
                *remaining -= written;
            }
            Ok(written)
        }

        fn flush(&mut self) -> io::Result<()> {
            let mut state = self.state.lock().unwrap();
            let call = state.flush_calls;
            state.flush_calls = state.flush_calls.saturating_add(1);
            if state.fail_flush_call == Some(call) {
                state.fail_flush_call = None;
                return Err(io::Error::other("injected flush failure"));
            }
            Ok(())
        }
    }

    fn controlled_coordinator(
        version: u8,
    ) -> (ProfileSessionCoordinator, ControlledOutput, String) {
        let output = ControlledOutput::default();
        let session_id = "profile-controlled".to_owned();
        let writer = ProfileWriter {
            active: Some(ActiveSession {
                session_id: session_id.clone(),
                path: PathBuf::from("controlled-profile.ndjson"),
                version,
                writer_sequence: u64::from(version == 2),
                writer: ProfileOutput::Test(Box::new(output.clone())),
            }),
            pending_append: None,
            pending_finalization: None,
        };
        (
            ProfileSessionCoordinator::new_for_tests_with_writer(writer),
            output,
            session_id,
        )
    }

    fn unique_test_directory() -> PathBuf {
        let counter = TEST_COUNTER.fetch_add(1, Ordering::Relaxed);
        std::env::temp_dir().join(format!(
            "crystal-profile-writer-{}-{}-{counter}",
            std::process::id(),
            unix_ms().unwrap()
        ))
    }

    fn start() -> ProfileRecordingStart {
        ProfileRecordingStart {
            started_at_unix_ms: 1_700_000_000_000,
            platform: "macos".to_owned(),
            build: "dev".to_owned(),
            qualification: None,
            version: None,
        }
    }

    fn stop(seq: u64) -> ProfileRecordingStop {
        ProfileRecordingStop {
            finished_at_unix_ms: 1_700_000_000_500,
            seq,
            react_commit_count: 1,
            render_frame_count: 1,
            dropped_count: 0,
            losses: Vec::new(),
        }
    }

    fn lines(path: &str) -> Vec<Value> {
        fs::read_to_string(path)
            .unwrap()
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect()
    }

    fn stop_with_losses(count: u64, reported: u64) -> ProfileRecordingStop {
        serde_json::from_value(serde_json::json!({
            "finishedAtUnixMs": 1_700_000_000_500_u64,
            "seq": 0,
            "reactCommitCount": 1,
            "renderFrameCount": 1,
            "droppedCount": count,
            "losses": [{
                "source": "ts-pending-queue",
                "count": count,
                "reported": reported,
            }],
        }))
        .expect("v2 stop with terminal loss ledger")
    }

    #[test]
    fn begin_creates_and_flushes_a_session_start_record() {
        let directory = unique_test_directory();
        let mut writer = ProfileWriter::default();
        let session = writer.begin(&directory, start()).unwrap();

        let records = lines(&session.path);
        assert_eq!(records.len(), 1);
        assert_eq!(records[0]["v"], 1);
        assert_eq!(records[0]["kind"], "session-start");
        assert_eq!(records[0]["sessionId"], session.session_id);
        assert_eq!(records[0]["seq"], 0);

        drop(writer);
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn append_preserves_batches_byte_for_byte_and_flushes_each_one() {
        let directory = unique_test_directory();
        let mut writer = ProfileWriter::default();
        let session = writer.begin(&directory, start()).unwrap();
        let first = "{\"kind\":\"react-commit\",\"seq\":1}\n";
        let second = "{\"kind\":\"render-frame\",\"seq\":2}\n";

        writer.append(&session.session_id, first).unwrap();
        assert!(fs::read_to_string(&session.path).unwrap().ends_with(first));
        writer.append(&session.session_id, second).unwrap();
        let contents = fs::read_to_string(&session.path).unwrap();
        assert!(contents.ends_with(&format!("{first}{second}")));

        drop(writer);
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn stale_session_ids_are_rejected() {
        let directory = unique_test_directory();
        let mut writer = ProfileWriter::default();
        writer.begin(&directory, start()).unwrap();

        let error = writer.append("stale", "{}\n").unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::PermissionDenied);

        drop(writer);
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn finish_writes_session_stop_closes_writer_and_returns_path() {
        let directory = unique_test_directory();
        let mut writer = ProfileWriter::default();
        let session = writer.begin(&directory, start()).unwrap();
        writer
            .append(
                &session.session_id,
                "{\"kind\":\"react-commit\",\"seq\":1}\n",
            )
            .unwrap();

        let path = writer.finish(&session.session_id, stop(1)).unwrap();
        assert_eq!(path, session.path);
        assert!(writer.active.is_none());
        let records = lines(&path);
        assert_eq!(records.last().unwrap()["kind"], "session-stop");
        assert_eq!(records.last().unwrap()["seq"], 2);

        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn begin_closes_an_abandoned_session_before_replacing_it() {
        let directory = unique_test_directory();
        let mut writer = ProfileWriter::default();
        let first = writer.begin(&directory, start()).unwrap();
        writer.append(&first.session_id, "{\"seq\":1}\n").unwrap();
        let second = writer.begin(&directory, start()).unwrap();

        assert_ne!(first.session_id, second.session_id);
        assert_ne!(first.path, second.path);
        assert!(fs::read_to_string(&first.path)
            .unwrap()
            .ends_with("{\"seq\":1}\n"));

        drop(writer);
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn an_existing_generated_filename_is_never_overwritten() {
        let directory = unique_test_directory();
        fs::create_dir_all(&directory).unwrap();
        let occupied_timestamp = unix_ms().unwrap();
        let occupied = directory.join(format!("crystal-profile-{occupied_timestamp}.ndjson"));
        fs::write(&occupied, "sentinel\n").unwrap();

        let mut writer = ProfileWriter::default();
        let session = writer
            .begin_at(&directory, start(), occupied_timestamp)
            .unwrap();

        assert_eq!(fs::read_to_string(&occupied).unwrap(), "sentinel\n");
        assert_ne!(Path::new(&session.path), occupied);

        drop(writer);
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn pending_append_resumes_after_a_partial_write_without_replaying_prefix() {
        let expected = b"large-batch-across-several-writes".to_vec();
        let mut pending = PendingAppend {
            bytes: expected.clone(),
            consumed: 0,
            source: AppendSource::WebContent,
        };
        let mut writer = ScriptedWriter {
            bytes: Vec::new(),
            max_write: 7,
            write_calls: 0,
            flush_calls: 0,
            fail_write_call: Some(2),
            fail_flush_call: None,
        };

        write_pending_append(&mut writer, &mut pending).unwrap_err();
        assert_eq!(pending.consumed, 14);
        write_pending_append(&mut writer, &mut pending).unwrap();

        assert_eq!(writer.bytes, expected);
        assert_eq!(pending.consumed, pending.bytes.len());
    }

    #[test]
    fn pending_append_retries_flush_without_writing_batch_twice() {
        let expected = b"batch-buffered-before-flush".to_vec();
        let mut pending = PendingAppend {
            bytes: expected.clone(),
            consumed: 0,
            source: AppendSource::WebContent,
        };
        let mut writer = ScriptedWriter {
            bytes: Vec::new(),
            max_write: usize::MAX,
            write_calls: 0,
            flush_calls: 0,
            fail_write_call: None,
            fail_flush_call: Some(1),
        };

        write_pending_append(&mut writer, &mut pending).unwrap_err();
        assert_eq!(pending.consumed, expected.len());
        write_pending_append(&mut writer, &mut pending).unwrap();

        assert_eq!(writer.bytes, expected);
        assert_eq!(writer.write_calls, 1);
    }

    #[test]
    fn coordinator_serializes_interleaved_webcontent_and_native_batches() {
        let directory = unique_test_directory();
        let coordinator = ProfileSessionCoordinator::new_for_tests();
        let session = coordinator.begin_in_directory(&directory, start()).unwrap();
        let web_first = "{\"v\":2,\"kind\":\"canvas-event\",\"producerId\":1,\"producerSeq\":7}\n";
        let native_first =
            b"{\"v\":2,\"kind\":\"canvas-event\",\"producerId\":2,\"producerSeq\":3}\n";
        let web_second = "{\"v\":2,\"kind\":\"canvas-event\",\"producerId\":1,\"producerSeq\":8}\n";
        let native_second =
            b"{\"v\":2,\"kind\":\"canvas-event\",\"producerId\":2,\"producerSeq\":4}\n";

        coordinator
            .append_webcontent(&session.session_id, web_first.to_owned())
            .unwrap();
        coordinator
            .append_native_ndjson(&session.session_id, native_first.to_vec())
            .unwrap();
        coordinator
            .append_webcontent(&session.session_id, web_second.to_owned())
            .unwrap();
        coordinator
            .append_native_ndjson(&session.session_id, native_second.to_vec())
            .unwrap();
        coordinator
            .finish_internal(&session.session_id, stop(8))
            .unwrap();

        let contents = fs::read_to_string(&session.path).unwrap();
        let expected_middle = format!(
            "{web_first}{}{web_second}{}",
            std::str::from_utf8(native_first).unwrap(),
            std::str::from_utf8(native_second).unwrap(),
        );
        assert!(contents.contains(&expected_middle));
        let causal_records: Vec<Value> = contents
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .filter(|record: &Value| record.get("producerId").is_some())
            .collect();
        let ts_sequences: Vec<u64> = causal_records
            .iter()
            .filter(|record| record["producerId"] == 1)
            .map(|record| record["producerSeq"].as_u64().unwrap())
            .collect();
        let native_sequences: Vec<u64> = causal_records
            .iter()
            .filter(|record| record["producerId"] == 2)
            .map(|record| record["producerSeq"].as_u64().unwrap())
            .collect();
        assert_eq!(ts_sequences, [7, 8]);
        assert_eq!(native_sequences, [3, 4]);

        drop(coordinator);
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn native_append_succeeds_without_prior_webcontent_activity() {
        let directory = unique_test_directory();
        let coordinator = ProfileSessionCoordinator::new_for_tests();
        let session = coordinator.begin_in_directory(&directory, start()).unwrap();
        let native = b"{\"v\":2,\"kind\":\"frame-summary\",\"producerId\":2,\"producerSeq\":1}\n";

        coordinator
            .append_native_ndjson(&session.session_id, native.to_vec())
            .unwrap();

        assert!(fs::read(&session.path).unwrap().ends_with(native));
        assert_eq!(coordinator.persistence_health().accepted_batches, 1);
        assert_eq!(
            coordinator.persistence_health().accepted_bytes,
            native.len() as u64,
        );

        drop(coordinator);
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn native_validation_rejects_invalid_batches_without_file_mutation() {
        let directory = unique_test_directory();
        let coordinator = ProfileSessionCoordinator::new_for_tests();
        let session = coordinator.begin_in_directory(&directory, start()).unwrap();
        let initial = fs::read(&session.path).unwrap();
        let oversized = vec![b'x'; MAX_NATIVE_BATCH_BYTES + 1];
        let invalid_batches = [
            (session.session_id.as_str(), Vec::new()),
            (session.session_id.as_str(), vec![0xff, b'\n']),
            (session.session_id.as_str(), b"{\"v\":2}".to_vec()),
            (session.session_id.as_str(), b"not-json\n".to_vec()),
            ("stale", b"{}\n".to_vec()),
            (session.session_id.as_str(), oversized),
        ];

        for (session_id, batch) in invalid_batches {
            assert!(coordinator.append_native_ndjson(session_id, batch).is_err());
            assert_eq!(fs::read(&session.path).unwrap(), initial);
        }

        let health = coordinator.persistence_health();
        assert!(health.degraded);
        assert_eq!(health.rejected_batches, 6);
        assert_eq!(
            health.rejected_bytes,
            (2 + 7 + 9 + 3 + MAX_NATIVE_BATCH_BYTES + 1) as u64,
        );

        drop(coordinator);
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn v1_records_remain_byte_compatible() {
        let directory = unique_test_directory();
        let coordinator = ProfileSessionCoordinator::new_for_tests();
        let session = coordinator.begin_in_directory(&directory, start()).unwrap();
        coordinator
            .finish_internal(&session.session_id, stop(0))
            .unwrap();

        let records = lines(&session.path);
        assert_eq!(
            records[0],
            serde_json::json!({
                "v": 1,
                "kind": "session-start",
                "sessionId": session.session_id,
                "seq": 0,
                "startedAtUnixMs": 1_700_000_000_000_u64,
                "platform": "macos",
                "build": "dev",
            }),
        );
        assert_eq!(
            records[1],
            serde_json::json!({
                "v": 1,
                "kind": "session-stop",
                "sessionId": session.session_id,
                "seq": 1,
                "finishedAtUnixMs": 1_700_000_000_500_u64,
                "reactCommitCount": 1,
                "renderFrameCount": 1,
                "droppedCount": 0,
            }),
        );
        assert_eq!(
            fs::read_to_string(&session.path).unwrap(),
            format!(
                "{{\"v\":1,\"kind\":\"session-start\",\"sessionId\":\"{}\",\"seq\":0,\"startedAtUnixMs\":1700000000000,\"platform\":\"macos\",\"build\":\"dev\"}}\n{{\"v\":1,\"kind\":\"session-stop\",\"sessionId\":\"{}\",\"seq\":1,\"finishedAtUnixMs\":1700000000500,\"reactCommitCount\":1,\"renderFrameCount\":1,\"droppedCount\":0}}\n",
                session.session_id, session.session_id,
            ),
        );

        drop(coordinator);
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn explicit_v1_start_uses_the_legacy_record_shape() {
        let directory = unique_test_directory();
        let coordinator = ProfileSessionCoordinator::new_for_tests();
        let mut input = start();
        input.version = Some(1);
        let session = coordinator.begin_in_directory(&directory, input).unwrap();

        let records = lines(&session.path);
        assert_eq!(records[0]["v"], 1);
        assert!(records[0].get("producerId").is_none());
        assert!(records[0].get("producerSeq").is_none());

        drop(coordinator);
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn v2_session_uses_writer_refs_and_reports_persistence_health() {
        let directory = unique_test_directory();
        let coordinator = ProfileSessionCoordinator::new_for_tests();
        let mut input = start();
        input.version = Some(2);
        let session = coordinator.begin_in_directory(&directory, input).unwrap();
        assert!(coordinator.is_active());
        assert_eq!(
            coordinator.active_session_id().as_deref(),
            Some(session.session_id.as_str()),
        );
        coordinator
            .append_native_ndjson(&session.session_id, b"{}\n".to_vec())
            .unwrap();
        coordinator
            .finish_internal(&session.session_id, stop(0))
            .unwrap();
        assert!(!coordinator.is_active());
        assert_eq!(coordinator.active_session_id(), None);

        let records = lines(&session.path);
        assert_eq!(records[0]["v"], 2);
        assert_eq!(records[0]["producerId"], 4);
        assert_eq!(records[0]["producerSeq"], 1);
        let final_record = records.last().unwrap();
        assert_eq!(final_record["v"], 2);
        assert_eq!(final_record["producerId"], 4);
        assert_eq!(final_record["producerSeq"], 3);
        assert_eq!(final_record["persistenceHealth"]["degraded"], false);
        assert_eq!(final_record["persistenceHealth"]["acceptedBatches"], 1,);
        assert_eq!(final_record["persistenceHealth"]["acceptedBytes"], 3);

        drop(coordinator);
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn v2_session_start_persists_complete_frontend_and_native_qualification() {
        let directory = unique_test_directory();
        let coordinator = ProfileSessionCoordinator::new_for_tests();
        let input: ProfileRecordingStart = serde_json::from_value(serde_json::json!({
            "startedAtUnixMs": 1_700_000_000_000_u64,
            "platform": "webcontent",
            "build": "test-build",
            "version": 2,
            "qualification": {
                "buildMode": "development",
                "buildIdentity": "test-build",
                "gitIdentity": "0123456789abcdef0123456789abcdef01234567",
                "viewport": {
                    "deviceWidth": 2880,
                    "deviceHeight": 1800,
                    "devicePixelRatio": 2.0,
                    "observedRefreshIntervalMs": 16.667
                },
                "profilerMode": "light",
                "enabledProbes": [1, 4, 7],
                "probes": [
                    { "probeId": 1, "state": "supported", "trusted": true },
                    { "probeId": 7, "state": "supported", "trusted": true }
                ],
                "clocks": [{
                    "clockId": 1,
                    "state": "supported",
                    "trusted": true,
                    "synchronized": false
                }]
            }
        }))
        .unwrap();
        let session = coordinator.begin_in_directory(&directory, input).unwrap();

        let records = lines(&session.path);
        let qualification = &records[1]["qualification"];
        assert_eq!(qualification["buildMode"], "development");
        assert_eq!(qualification["buildIdentity"], "test-build");
        assert_eq!(
            qualification["gitIdentity"],
            "0123456789abcdef0123456789abcdef01234567"
        );
        assert_eq!(qualification["viewport"]["deviceWidth"], 2880);
        assert_eq!(qualification["profilerMode"], "light");
        assert_eq!(qualification["enabledProbes"], serde_json::json!([1, 4, 7]));
        assert_eq!(qualification["host"]["os"], std::env::consts::OS);
        assert_eq!(qualification["host"]["cpuClass"], std::env::consts::ARCH);
        assert_eq!(qualification["host"]["gpuAdapter"], "unknown");
        assert_eq!(qualification["host"]["rendererBackend"], "unknown");
        assert_eq!(qualification["synchronizationSupported"], false);
        assert_eq!(
            qualification["probes"],
            serde_json::json!([
                { "probeId": 1, "state": "supported", "trusted": true },
                { "probeId": 2, "state": "unknown", "trusted": false },
                { "probeId": 3, "state": "unknown", "trusted": false },
                { "probeId": 4, "state": "unknown", "trusted": false },
                { "probeId": 5, "state": "unknown", "trusted": false },
                { "probeId": 6, "state": "unknown", "trusted": false },
                { "probeId": 7, "state": "supported", "trusted": true }
            ]),
        );
        assert_eq!(
            qualification["clocks"],
            serde_json::json!([
                { "clockId": 1, "state": "supported", "trusted": true, "synchronized": false },
                { "clockId": 2, "state": "supported", "trusted": true, "synchronized": false },
                { "clockId": 3, "state": "unknown", "trusted": false, "synchronized": false },
                { "clockId": 4, "state": "unsupported", "trusted": false, "synchronized": false }
            ]),
        );

        drop(coordinator);
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn v2_writer_advertises_its_base_first_and_persists_json_safe_terminal_losses() {
        // This catches producer-4 starting with an unadvertised session record,
        // dropping the final per-source ledger, or narrowing counts to u32.
        let directory = unique_test_directory();
        let coordinator = ProfileSessionCoordinator::new_for_tests();
        let mut input = start();
        input.version = Some(2);
        let session = coordinator.begin_in_directory(&directory, input).unwrap();
        let count = u64::from(u32::MAX) + 17;

        coordinator
            .finish_internal(&session.session_id, stop_with_losses(count, count - 1))
            .unwrap();

        let records = lines(&session.path);
        assert_eq!(records[0]["kind"], "trace-capabilities");
        assert_eq!(records[0]["producerId"], SESSION_WRITER_PRODUCER_ID);
        assert_eq!(records[0]["producerSeq"], 1);
        assert_eq!(records[0]["sequenceBase"], 1);
        assert_eq!(records[1]["kind"], "session-start");
        assert_eq!(records[1]["producerSeq"], 2);
        assert_eq!(
            records.last().unwrap()["losses"],
            serde_json::json!([
                {
                    "source": "ts-pending-queue",
                    "count": count,
                    "reported": count - 1,
                },
                { "source": "native-recorder", "count": 0, "reported": 0 },
                { "source": "native-runtime", "count": 0, "reported": 0 },
                { "source": "causal-overflow", "count": 0, "reported": 0 },
                { "source": "session-writer", "count": 0, "reported": 0 },
            ]),
        );

        drop(coordinator);
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn native_loss_evidence_is_repeated_exactly_by_source_at_writer_stop() {
        // This catches merging recorder/runtime/causal loss or deriving causal
        // overflow from the bounded cause list instead of its exact sample.
        let directory = unique_test_directory();
        let coordinator = ProfileSessionCoordinator::new_for_tests();
        let mut input = start();
        input.version = Some(2);
        let session = coordinator.begin_in_directory(&directory, input).unwrap();
        let causal = u64::from(u32::MAX) + 9;
        let native = format!(
            "{{\"v\":2,\"kind\":\"records-dropped\",\"producerId\":2,\"producerSeq\":41,\"siteId\":14,\"count\":2}}\n{{\"v\":2,\"kind\":\"profiler-health\",\"producerId\":2,\"producerSeq\":42,\"siteId\":16,\"count\":3}}\n{{\"v\":2,\"kind\":\"records-dropped\",\"producerId\":2,\"producerSeq\":43,\"siteId\":12,\"count\":4294967295,\"samples\":[{{\"subjectId\":6,\"score\":{causal}}}]}}\n"
        );
        coordinator
            .append_native_ndjson(&session.session_id, native.into_bytes())
            .unwrap();
        coordinator
            .finish_internal(&session.session_id, stop_with_losses(1, 1))
            .unwrap();

        let final_record = lines(&session.path).pop().unwrap();
        assert_eq!(
            final_record["losses"],
            serde_json::json!([
                { "source": "ts-pending-queue", "count": 1, "reported": 1 },
                { "source": "native-recorder", "count": 2, "reported": 2 },
                { "source": "native-runtime", "count": 3, "reported": 3 },
                { "source": "causal-overflow", "count": causal, "reported": causal },
                { "source": "session-writer", "count": 0, "reported": 0 },
            ]),
        );

        drop(coordinator);
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn final_writer_rejection_survives_in_terminal_persistence_health() {
        // This catches closing over the pre-write snapshot and losing a final
        // session-writer rejection that cannot be appended to the same line.
        let (coordinator, output, session_id) = controlled_coordinator(2);
        output.fail_write_after(0);

        coordinator
            .finish_internal(&session_id, stop_with_losses(0, 0))
            .unwrap_err();

        let health = serde_json::to_value(coordinator.persistence_health()).unwrap();
        assert_eq!(health["degraded"], true);
        assert_eq!(
            health["losses"],
            serde_json::json!([{
                "source": "session-writer",
                "count": 1,
                "reported": 0,
            }]),
        );
    }

    #[test]
    fn final_writer_rejection_exposes_terminal_health_through_command_error() {
        let (coordinator, output, session_id) = controlled_coordinator(2);
        output.fail_write_after(0);

        let error = coordinator
            .finish_internal(&session_id, stop_with_losses(0, 0))
            .unwrap_err();
        let command_error = finish_command_error(&coordinator, error);
        let payload = serde_json::to_value(command_error).unwrap();

        assert_eq!(payload["code"], "profile-io");
        assert_eq!(payload["persistenceHealth"]["degraded"], true);
        assert_eq!(
            payload["persistenceHealth"]["losses"],
            serde_json::json!([{
                "source": "session-writer",
                "count": 1,
                "reported": 0,
            }]),
        );
    }

    #[test]
    fn degraded_validation_does_not_block_clean_finalization() {
        let directory = unique_test_directory();
        let coordinator = ProfileSessionCoordinator::new_for_tests();
        let mut input = start();
        input.version = Some(2);
        let session = coordinator.begin_in_directory(&directory, input).unwrap();

        coordinator
            .append_native_ndjson(&session.session_id, Vec::new())
            .unwrap_err();
        coordinator
            .finish_internal(&session.session_id, stop(0))
            .unwrap();

        let records = lines(&session.path);
        let final_record = records.last().unwrap();
        assert_eq!(final_record["kind"], "session-stop");
        assert_eq!(final_record["persistenceHealth"]["degraded"], true);
        assert_eq!(final_record["persistenceHealth"]["rejectedBatches"], 1);

        drop(coordinator);
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn webcontent_append_keeps_legacy_unvalidated_string_compatibility() {
        let directory = unique_test_directory();
        let coordinator = ProfileSessionCoordinator::new_for_tests();
        let session = coordinator.begin_in_directory(&directory, start()).unwrap();

        coordinator
            .append_webcontent(&session.session_id, "legacy-fragment".to_owned())
            .unwrap();

        assert!(fs::read_to_string(&session.path)
            .unwrap()
            .ends_with("legacy-fragment"));
        drop(coordinator);
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn persistence_health_counters_saturate_at_the_json_safe_ceiling() {
        let mut health = ProfilePersistenceHealth {
            accepted_batches: MAX_JSON_SAFE_COUNTER,
            accepted_bytes: MAX_JSON_SAFE_COUNTER - 1,
            rejected_batches: MAX_JSON_SAFE_COUNTER,
            rejected_bytes: MAX_JSON_SAFE_COUNTER,
            write_failure_batches: MAX_JSON_SAFE_COUNTER,
            write_failure_bytes: MAX_JSON_SAFE_COUNTER,
            ..ProfilePersistenceHealth::default()
        };

        health.record_accepted(10);
        health.record_rejected(10);
        health.record_write_failure(10);

        assert_eq!(health.accepted_batches, MAX_JSON_SAFE_COUNTER);
        assert_eq!(health.accepted_bytes, MAX_JSON_SAFE_COUNTER);
        assert_eq!(health.rejected_batches, MAX_JSON_SAFE_COUNTER);
        assert_eq!(health.rejected_bytes, MAX_JSON_SAFE_COUNTER);
        assert_eq!(health.write_failure_batches, MAX_JSON_SAFE_COUNTER);
        assert_eq!(health.write_failure_bytes, MAX_JSON_SAFE_COUNTER);
    }

    #[test]
    fn coordinator_retries_partial_append_without_replay_and_finish_cannot_overtake() {
        let (coordinator, output, session_id) = controlled_coordinator(1);
        let batch = b"{\"v\":2,\"producerId\":2,\"producerSeq\":1}\n".to_vec();
        let different = b"{\"v\":2,\"producerId\":2,\"producerSeq\":2}\n".to_vec();
        output.fail_write_after(7);

        let first_error = coordinator
            .append_native_ndjson(&session_id, batch.clone())
            .unwrap_err();
        assert_eq!(first_error.code, "profile-io");
        let partial = output.bytes();
        assert_eq!(partial, batch[..7]);

        let finish_error = coordinator
            .finish_internal(&session_id, stop(0))
            .unwrap_err();
        assert_eq!(finish_error.code, "profile-io");
        assert_eq!(output.bytes(), partial);

        let different_error = coordinator
            .append_native_ndjson(&session_id, different)
            .unwrap_err();
        assert_eq!(different_error.code, "pending-profile-batch");
        assert_eq!(output.bytes(), partial);

        coordinator
            .append_native_ndjson(&session_id, batch.clone())
            .unwrap();
        coordinator.finish_internal(&session_id, stop(0)).unwrap();

        let contents = String::from_utf8(output.bytes()).unwrap();
        assert!(contents.starts_with(std::str::from_utf8(&batch).unwrap()));
        assert_eq!(contents.match_indices("\"producerSeq\":1").count(), 1);
        assert_eq!(
            contents.match_indices("\"kind\":\"session-stop\"").count(),
            1
        );
        let health = coordinator.persistence_health();
        assert_eq!(health.accepted_batches, 1);
        assert_eq!(health.rejected_batches, 1);
        assert_eq!(health.write_failure_batches, 1);
    }

    #[test]
    fn coordinator_retries_flush_without_replaying_accepted_bytes() {
        let (coordinator, output, session_id) = controlled_coordinator(1);
        let batch = b"{\"v\":2,\"producerId\":2,\"producerSeq\":1}\n".to_vec();
        output.fail_next_post_write_flush();

        coordinator
            .append_native_ndjson(&session_id, batch.clone())
            .unwrap_err();
        assert_eq!(output.bytes(), batch);
        coordinator
            .append_native_ndjson(&session_id, batch.clone())
            .unwrap();

        assert_eq!(output.bytes(), batch);
    }

    #[test]
    fn coordinator_retries_partial_finalization_without_duplicate_stop_line() {
        let (coordinator, output, session_id) = controlled_coordinator(2);
        output.fail_write_after(12);

        coordinator
            .finish_internal(&session_id, stop(0))
            .unwrap_err();
        coordinator.finish_internal(&session_id, stop(0)).unwrap();

        let contents = String::from_utf8(output.bytes()).unwrap();
        assert_eq!(
            contents.match_indices("\"kind\":\"session-stop\"").count(),
            1
        );
        assert_eq!(contents.match_indices("\"producerSeq\":2").count(), 1);
    }
}
