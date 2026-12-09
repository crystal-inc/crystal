//! Payload-free, failure/slow-only editor IPC observations from the trusted webview.
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
enum Phase {
    WebviewReceived,
    WorkStage,
    HandlerAborted,
    HandlerFailed,
    ResponseFailed,
    SlowResponse,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
enum FailureKind {
    HandlerException,
    InvalidResult,
    EmptyScope,
    NothingPainted,
    TooLarge,
    RendererUnavailable,
    RenderFailed,
    Timeout,
    Busy,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
enum Operation {
    HostedSnapshot,
    HostedDocument,
    HostedAccess,
    HostedImage,
    ImageSearch,
    Browser,
    ProjectPreview,
    CapturePage,
    Geometry,
    Render,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
enum Action {
    Read,
    PrepareWrite,
    Write,
    FindWrite,
    ListUndoable,
    Undo,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Diagnostic {
    phase: Phase,
    #[serde(skip_serializing_if = "Option::is_none")]
    failure_kind: Option<FailureKind>,
    request_token: String,
    document_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    library_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    owner_id: Option<String>,
    op: Operation,
    #[serde(skip_serializing_if = "Option::is_none")]
    action: Option<Action>,
    received_at_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    observed_at_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    work_stages: Vec<WorkObservation>,
    #[serde(skip_serializing_if = "Option::is_none")]
    stage_observation_count: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    stage_observation_capacity: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    stage_observation_overflow: Option<u64>,
    elapsed_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    handler_after_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    post_after_ms: Option<u64>,
    pending_requests: u64,
    pending_for_owner: u64,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
enum WorkStage {
    Geometry,
    Parse,
    Build,
    Fonts,
    Images,
    Snapshot,
    LiveCapture,
    Resources,
    Export,
    Png,
    Disposal,
    Preflight,
    Session,
    Apply,
    Settle,
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum WorkState {
    Started,
    Progress,
    Completed,
    Failed,
    Cancelled,
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Execution {
    Sync,
    Async,
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct WorkObservation {
    stage: WorkStage,
    state: WorkState,
    elapsed_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    execution: Option<Execution>,
    #[serde(skip_serializing_if = "Option::is_none")]
    item_count: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    item_index: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    byte_count: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pixel_count: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    slowest_item_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    budget_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    remaining_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    invocation_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    awaited_ms: Option<u64>,
}

pub(super) fn validated(value: Value) -> Result<Value, String> {
    const INVALID: &str = "LOCAL_AGENT_INVALID_EDITOR_DIAGNOSTIC";
    let diagnostic: Diagnostic = serde_json::from_value(value).map_err(|_| INVALID)?;
    let valid_id =
        |id: &str| !id.is_empty() && id.len() <= 512 && !id.chars().any(char::is_control);
    // Durations may include a suspended Mac. Keep all counters finite and explicitly bounded.
    let duration = |ms: u64| ms <= 31 * 24 * 60 * 60 * 1000;
    if diagnostic
        .stage_observation_count
        .is_some_and(|count| count > 32)
        || diagnostic
            .stage_observation_capacity
            .is_some_and(|capacity| capacity != 32)
        || diagnostic
            .stage_observation_overflow
            .is_some_and(|count| count > 1_000_000)
        || diagnostic.work_stages.len() > 32
        || diagnostic.work_stages.iter().any(|work| {
            [
                Some(work.elapsed_ms),
                work.item_count,
                work.item_index,
                work.byte_count,
                work.pixel_count,
                work.slowest_item_ms,
                work.budget_ms,
                work.remaining_ms,
                work.invocation_ms,
                work.awaited_ms,
            ]
            .into_iter()
            .flatten()
            .any(|value| value > 1_000_000_000_000)
        })
        || diagnostic
            .observed_at_ms
            .is_some_and(|ms| ms > 8_640_000_000_000_000)
        || !valid_id(&diagnostic.request_token)
        || !valid_id(&diagnostic.document_id)
        || diagnostic
            .library_id
            .as_deref()
            .is_some_and(|id| !valid_id(id))
        || diagnostic
            .owner_id
            .as_deref()
            .is_some_and(|id| !valid_id(id))
        || diagnostic.received_at_ms > 8_640_000_000_000_000
        || !duration(diagnostic.elapsed_ms)
        || diagnostic
            .handler_after_ms
            .is_some_and(|ms| !duration(ms) || ms > diagnostic.elapsed_ms)
        || diagnostic
            .post_after_ms
            .is_some_and(|ms| !duration(ms) || ms > diagnostic.elapsed_ms)
        || diagnostic.pending_requests > 1_000_000
        || diagnostic.pending_for_owner > 8
        || (diagnostic.action.is_some() && !matches!(diagnostic.op, Operation::HostedDocument))
    {
        return Err(INVALID.into());
    }
    serde_json::to_value(diagnostic).map_err(|_| INVALID.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn sample() -> Value {
        json!({
            "phase":"response-failed", "requestToken":"request", "documentId":"document", "ownerId":"turn",
            "op":"hosted-document", "action":"read", "receivedAtMs":1000, "elapsedMs":2000,
            "handlerAfterMs":100, "postAfterMs":2000, "pendingRequests":10, "pendingForOwner":1,
        })
    }

    #[test]
    fn keeps_only_closed_bounded_diagnostic_metadata() {
        assert_eq!(validated(sample()).unwrap(), sample());
        for (field, value) in [
            ("phase", json!("anything")),
            ("op", json!("anything")),
            ("action", json!("anything")),
            ("requestToken", json!("x".repeat(513))),
            ("documentId", json!("")),
            ("libraryId", json!("a\nb")),
            ("ownerId", json!("x".repeat(513))),
            ("elapsedMs", json!(-1)),
            ("elapsedMs", json!(1.5)),
            ("receivedAtMs", json!(8_640_000_000_000_001u64)),
            ("handlerAfterMs", json!(2001)),
            ("postAfterMs", json!(2001)),
            ("pendingRequests", json!(1_000_001)),
            ("pendingForOwner", json!(9)),
            ("payload", json!({"secret":"must not reach stderr"})),
        ] {
            let mut value_with_field = sample();
            value_with_field[field] = value;
            assert!(validated(value_with_field).is_err(), "accepted {field}");
        }
        let mut wrong_action = sample();
        wrong_action["op"] = json!("hosted-access");
        assert!(validated(wrong_action).is_err());
    }
}

use std::collections::HashMap;
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Arc,
};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// Observations only: capacity/expiry never admit, cancel, retry or delay actual work.
#[derive(Default)]
pub(super) struct Tracker {
    active: HashMap<String, Request>,
    overflow: u64,
    logs: Vec<Value>,
    reader: Reader,
    last_ack_generation: Option<u64>,
}
#[derive(Default)]
struct Reader {
    generation: u64,
    phase: &'static str,
    started: Option<Instant>,
    observed_at_ms: u64,
    last_chunk_bytes: usize,
    total_read_bytes: u64,
    buffered_bytes: usize,
    decoded_frames: u64,
    routed_frames: u64,
    slow_reported: bool,
    heartbeat: Option<Instant>,
}
struct Request {
    generation: u64,
    subscription: String,
    received: Instant,
    deadline: Option<Duration>,
    timeout_reported: bool,
    write_progress: Option<Arc<WriteProgress>>,
    metadata: Value,
    stage: &'static str,
    stages: serde_json::Map<String, Value>,
    slow_reported: bool,
}
pub(super) struct WriteProgress {
    received: Instant,
    acquired_after_ms: AtomicU64,
}
impl WriteProgress {
    pub fn acquired(&self) {
        self.acquired_after_ms.store(
            self.received.elapsed().as_millis() as u64 + 1,
            Ordering::Relaxed,
        );
    }
}
impl Tracker {
    pub fn take_logs(&mut self) -> Vec<Value> {
        std::mem::take(&mut self.logs)
    }
    pub fn reader_progress(
        &mut self,
        generation: u64,
        phase: &'static str,
        chunk: usize,
        buffered: usize,
        decoded: usize,
        routed: bool,
    ) {
        if generation < self.reader.generation {
            return;
        }
        if generation != self.reader.generation {
            self.reader = Reader {
                generation,
                heartbeat: Some(Instant::now()),
                ..Default::default()
            };
        }
        self.reader.phase = phase;
        self.reader.started = Some(Instant::now());
        self.reader.observed_at_ms = epoch_ms();
        self.reader.buffered_bytes = buffered;
        self.reader.slow_reported = false;
        if chunk > 0 {
            self.reader.last_chunk_bytes = chunk;
            self.reader.total_read_bytes =
                self.reader.total_read_bytes.saturating_add(chunk as u64);
        }
        self.reader.decoded_frames = self.reader.decoded_frames.saturating_add(decoded as u64);
        self.reader.routed_frames = self.reader.routed_frames.saturating_add(u64::from(routed));
    }
    pub fn reader_snapshot(&self) -> Value {
        serde_json::json!({"generation":self.reader.generation,"phase":self.reader.phase,"phaseObservedAtMs":self.reader.observed_at_ms,"phaseElapsedMs":self.reader.started.map(|started| started.elapsed().as_millis() as u64),"lastChunkBytes":self.reader.last_chunk_bytes,"totalReadBytes":self.reader.total_read_bytes,"bufferedBytes":self.reader.buffered_bytes,"decodedFrames":self.reader.decoded_frames,"routedFrames":self.reader.routed_frames})
    }
    pub fn reader_watchdog(&mut self, subscribed: bool) {
        let stalled = matches!(self.reader.phase, "decode" | "route")
            && self
                .reader
                .started
                .is_some_and(|started| started.elapsed() >= Duration::from_secs(1));
        let heartbeat = subscribed
            && self
                .reader
                .heartbeat
                .is_some_and(|last| last.elapsed() >= Duration::from_secs(10));
        if (stalled && !self.reader.slow_reported) || heartbeat {
            if stalled {
                self.reader.slow_reported = true;
            }
            self.reader.heartbeat = Some(Instant::now());
            let snapshot = self.reader_snapshot();
            queue_log(
                &mut self.logs,
                serde_json::json!({"source":"crystal.editor-native-reader","phase":if stalled { "reader-stalled" } else { "reader-heartbeat" }, "observedAtMs":epoch_ms(), "reader":snapshot}),
            );
        }
    }
    pub fn write_wait(&mut self, token: &str) -> Option<Arc<WriteProgress>> {
        self.stage(token, "helper-write-lock-wait");
        let request = self.active.get_mut(token)?;
        let progress = Arc::new(WriteProgress {
            received: request.received,
            acquired_after_ms: AtomicU64::new(0),
        });
        request.write_progress = Some(progress.clone());
        Some(progress)
    }

    pub fn received(&mut self, generation: u64, subscription: &str, payload: &Value) {
        let Some(token) = payload["requestToken"]
            .as_str()
            .filter(|s| !s.is_empty() && s.len() <= 512 && !s.chars().any(char::is_control))
        else {
            return;
        };
        if self.active.contains_key(token) {
            return;
        }
        if self.active.len() >= 512 {
            self.overflow += 1;
            if self.overflow == 1 || self.overflow.is_power_of_two() {
                queue_log(
                    &mut self.logs,
                    serde_json::json!({"source":"crystal.editor-request-transport", "phase":"diagnostic-capacity", "active":self.active.len(), "overflow":self.overflow, "observedAtMs":epoch_ms()}),
                );
            }
            return;
        }
        let mut metadata = serde_json::Map::new();
        metadata.insert("requestToken".into(), Value::String(token.into()));
        for (field, value) in [
            ("ownerId", &payload["ownerId"]),
            ("libraryId", &payload["libraryId"]),
            ("documentId", &payload["request"]["documentId"]),
        ] {
            if let Some(id) = value
                .as_str()
                .filter(|s| !s.is_empty() && s.len() <= 512 && !s.chars().any(char::is_control))
            {
                metadata.insert(field.into(), Value::String(id.into()));
            }
        }
        let op = payload["request"]["op"].as_str().unwrap_or("");
        if let Ok(op) = serde_json::from_value::<Operation>(Value::String(op.into())) {
            metadata.insert("op".into(), serde_json::to_value(op).unwrap_or(Value::Null));
        }
        if op == "hosted-document" {
            if let Ok(action) =
                serde_json::from_value::<Action>(payload["request"]["request"]["action"].clone())
            {
                metadata.insert(
                    "action".into(),
                    serde_json::to_value(action).unwrap_or(Value::Null),
                );
            }
        }
        let deadline = payload["timeoutMs"]
            .as_u64()
            .filter(|ms| *ms <= 2_147_483_647)
            .map(Duration::from_millis);
        if let Some(deadline) = deadline {
            metadata.insert(
                "helperTimeoutMs".into(),
                serde_json::json!(deadline.as_millis() as u64),
            );
        }
        self.active.insert(
            token.into(),
            Request {
                generation,
                subscription: subscription.into(),
                received: Instant::now(),
                deadline,
                timeout_reported: false,
                write_progress: None,
                metadata: Value::Object(metadata),
                stage: "native-received",
                stages: serde_json::Map::from_iter([(
                    "native-received".into(),
                    serde_json::json!(0),
                )]),
                slow_reported: false,
            },
        );
    }
    pub fn stage(&mut self, token: &str, stage: &'static str) {
        if let Some(request) = self.active.get_mut(token) {
            // Dispatch completion can race the already delivered webview acknowledgment.
            if stage != "channel-dispatched" || request.stage == "native-received" {
                request.stage = stage;
            }
            request.stages.insert(
                stage.into(),
                serde_json::json!(request.received.elapsed().as_millis() as u64),
            );
        }
    }
    pub fn observation(&mut self, diagnostic: &Value) {
        let Some(token) = diagnostic["requestToken"].as_str() else {
            return;
        };
        if let Some(request) = self.active.get_mut(token) {
            // A stale subscription/document may not update another request's trace.
            for key in ["libraryId", "ownerId", "documentId"] {
                if request.metadata[key] != diagnostic[key] {
                    return;
                }
            }
            if diagnostic["phase"] == "webview-received"
                && self
                    .last_ack_generation
                    .is_none_or(|generation| request.generation > generation)
            {
                self.last_ack_generation = Some(request.generation);
                queue_log(
                    &mut self.logs,
                    serde_json::json!({"source":"crystal.editor-diagnostic-ready", "generation":request.generation, "observedAtMs":epoch_ms()}),
                );
            }
            if matches!(
                request.stage,
                "native-received" | "channel-dispatched" | "webview-received" | "webview-work"
            ) {
                if diagnostic["phase"] == "webview-received" && request.stage != "webview-work" {
                    request.stage = "webview-received";
                }
                if diagnostic["phase"] == "work-stage" {
                    request.stage = "webview-work";
                }
            }
            request.stages.insert(
                "webviewObservedAtMs".into(),
                diagnostic["observedAtMs"].clone(),
            );
            request.stages.insert(
                "webviewNativeAfterMs".into(),
                serde_json::json!(request.received.elapsed().as_millis() as u64),
            );
            for key in [
                "stageObservationCount",
                "stageObservationCapacity",
                "stageObservationOverflow",
            ] {
                if !diagnostic[key].is_null() {
                    request.stages.insert(key.into(), diagnostic[key].clone());
                }
            }
            if diagnostic["workStages"].is_array() {
                request
                    .stages
                    .insert("workStages".into(), diagnostic["workStages"].clone());
            }
        }
    }
    pub fn cancel(&mut self, payload: &Value) {
        let Some(token) = payload["requestToken"].as_str() else {
            return;
        };
        if self
            .active
            .get(token)
            .is_some_and(|request| request.metadata["libraryId"] == payload["libraryId"])
        {
            self.finish(token, "cancelled");
        }
    }
    pub fn document_closed(&mut self, payload: &Value) {
        let tokens: Vec<_> = self
            .active
            .iter()
            .filter(|(_, r)| {
                r.metadata["documentId"] == payload["documentId"]
                    && r.metadata["libraryId"] == payload["libraryId"]
            })
            .map(|(t, _)| t.clone())
            .collect();
        for token in tokens {
            self.finish(&token, "document-closed");
        }
    }
    #[cfg(test)]
    pub fn snapshot(&self, token: &str) -> Option<Value> {
        self.active.get(token).map(|request| serde_json::json!({"routing": request.metadata, "lastStage":request.stage, "stages": request.stages}))
    }
    pub fn finish(&mut self, token: &str, reason: &'static str) {
        if let Some(request) = self.active.remove(token) {
            if request.slow_reported
                || request.received.elapsed() >= Duration::from_secs(1)
                || reason != "replied"
            {
                queue_log(&mut self.logs, Self::log(&request, reason));
            }
        }
    }
    pub fn retire_subscription(&mut self, subscription: &str, reason: &'static str) {
        let tokens: Vec<_> = self
            .active
            .iter()
            .filter(|(_, r)| r.subscription == subscription)
            .map(|(t, _)| t.clone())
            .collect();
        for token in tokens {
            self.finish(&token, reason);
        }
    }
    pub fn retire_all(&mut self) {
        let tokens: Vec<_> = self.active.keys().cloned().collect();
        for token in tokens {
            self.finish(&token, "helper-retired");
        }
    }
    pub fn tick(&mut self, generation: u64) {
        let mut expired = Vec::new();
        for (token, request) in &mut self.active {
            let elapsed = request.received.elapsed();
            let retention = request
                .deadline
                .map(|deadline| deadline + Duration::from_secs(30))
                .unwrap_or(Duration::from_secs(120));
            if request.generation != generation || elapsed >= retention {
                expired.push(token.clone());
            } else if request.deadline.is_some_and(|deadline| elapsed >= deadline)
                && !request.timeout_reported
            {
                request.timeout_reported = true;
                queue_log(
                    &mut self.logs,
                    Self::log(request, "timeout-budget-observed"),
                );
            } else if !request.slow_reported && elapsed >= Duration::from_secs(1) {
                request.slow_reported = true;
                queue_log(&mut self.logs, Self::log(request, "slow-watchdog"));
            }
        }
        for token in expired {
            self.finish(&token, "diagnostic-retention-expired");
        }
    }
    fn log(request: &Request, phase: &str) -> Value {
        let mut stages = request.stages.clone();
        let mut stage = request.stage;
        if let Some(progress) = &request.write_progress {
            let acquired = progress.acquired_after_ms.load(Ordering::Relaxed);
            if acquired > 0 {
                stages.insert(
                    "helper-write-service".into(),
                    serde_json::json!(acquired - 1),
                );
                if stage == "helper-write-lock-wait" {
                    stage = "helper-write-service";
                }
            }
        }
        serde_json::json!({"source":"crystal.editor-request-transport", "phase":phase, "observedAtMs":epoch_ms(), "generation":request.generation,"routing":request.metadata,"lastStage":stage,"elapsedMs":request.received.elapsed().as_millis() as u64,"stages":stages})
    }
}

#[cfg(test)]
mod tracker_tests {
    use super::*;
    use serde_json::json;
    fn request(token: &str) -> Value {
        json!({"kind":"editor-request","requestToken":token,"libraryId":"lib","ownerId":"child","request":{"op":"render","documentId":"doc","crystal":"private"},"timeoutMs":60000})
    }
    #[test]
    fn reader_watchdog_reports_decode_stalls_without_any_matched_request() {
        let mut tracker = Tracker::default();
        tracker.reader_progress(1, "decode", 256, 512, 0, false);
        tracker.reader.started = Some(Instant::now() - Duration::from_secs(2));
        tracker.reader_watchdog(false);
        let logs = tracker.take_logs();
        assert_eq!(logs.len(), 1);
        assert_eq!(logs[0]["phase"], "reader-stalled");
        assert_eq!(logs[0]["reader"]["bufferedBytes"], 512);
        tracker.reader_watchdog(false);
        assert!(tracker.take_logs().is_empty());
        tracker.reader_progress(1, "read", 0, 0, 3, true);
        tracker.reader.heartbeat = Some(Instant::now() - Duration::from_secs(11));
        tracker.reader_watchdog(true);
        assert_eq!(tracker.take_logs()[0]["phase"], "reader-heartbeat");
    }

    #[test]
    fn watchdog_is_bounded_prunes_without_webview_and_late_updates_do_not_revive_requests() {
        let mut tracker = Tracker::default();
        for index in 0..513 {
            tracker.received(1, "subscription", &request(&format!("token-{index}")));
        }
        assert_eq!(tracker.active.len(), 512);
        assert_eq!(tracker.overflow, 1);
        let record = tracker.active.get_mut("token-0").unwrap();
        record.received = Instant::now() - Duration::from_secs(91);
        tracker.tick(1);
        assert!(!tracker.active.contains_key("token-0"));
        tracker.stage("token-0", "late-response");
        assert!(!tracker.active.contains_key("token-0"));
        tracker.tick(2);
        assert!(tracker.active.is_empty());
    }
    #[test]
    fn diagnostic_ready_requires_a_matched_ack_and_is_emitted_once_per_generation() {
        let mut tracker = Tracker::default();
        tracker.received(1, "sub", &request("token"));
        let ack = json!({"phase":"webview-received","requestToken":"token","documentId":"doc","libraryId":"lib","ownerId":"child","op":"render","receivedAtMs":1,"observedAtMs":2,"elapsedMs":1,"pendingRequests":1,"pendingForOwner":1});
        for (field, value) in [
            ("requestToken", "unknown"),
            ("ownerId", "other"),
            ("libraryId", "other"),
            ("documentId", "other"),
        ] {
            let mut unmatched = ack.clone();
            unmatched[field] = json!(value);
            tracker.observation(&validated(unmatched).unwrap());
        }
        let mut work_stage = ack.clone();
        work_stage["phase"] = json!("work-stage");
        tracker.observation(&validated(work_stage).unwrap());
        assert!(tracker.take_logs().is_empty());
        tracker.observation(&validated(ack.clone()).unwrap());
        let logs = tracker.take_logs();
        assert_eq!(logs.len(), 1);
        assert_eq!(logs[0]["source"], "crystal.editor-diagnostic-ready");
        assert_eq!(logs[0]["generation"], 1);
        assert!(logs[0]["observedAtMs"].as_u64().is_some());
        assert_eq!(
            logs[0].as_object().unwrap().len(),
            3,
            "ready logs carry no request payload or identity"
        );
        tracker.observation(&validated(ack.clone()).unwrap());
        tracker.received(1, "sub", &request("another-token"));
        let mut another_ack = ack.clone();
        another_ack["requestToken"] = json!("another-token");
        tracker.observation(&validated(another_ack).unwrap());
        assert!(tracker.take_logs().is_empty());
        tracker.retire_all();
        tracker.take_logs();
        tracker.received(2, "next-sub", &request("token"));
        tracker.observation(&validated(ack).unwrap());
        let logs = tracker.take_logs();
        assert_eq!(logs.len(), 1);
        assert_eq!(logs[0]["source"], "crystal.editor-diagnostic-ready");
        assert_eq!(logs[0]["generation"], 2);
    }

    #[test]
    fn observation_is_owner_scoped_and_contains_only_validated_work_metadata() {
        let mut tracker = Tracker::default();
        tracker.received(1, "sub", &request("token"));
        let mut observation = json!({"phase":"work-stage","requestToken":"token","documentId":"doc","libraryId":"lib","ownerId":"other","op":"render","receivedAtMs":1,"observedAtMs":2,"elapsedMs":1,"pendingRequests":1,"pendingForOwner":1,"workStages":[{"stage":"geometry","state":"started","execution":"sync","elapsedMs":0}]});
        tracker.observation(&validated(observation.clone()).unwrap());
        assert_eq!(tracker.active["token"].stage, "native-received");
        observation["ownerId"] = json!("child");
        tracker.observation(&validated(observation.clone()).unwrap());
        assert_eq!(tracker.active["token"].stage, "webview-work");
        observation["workStages"][0]["url"] = json!("private");
        assert!(validated(observation).is_err());
        tracker.retire_subscription("sub", "subscription-ended");
        assert!(tracker.active.is_empty());
    }
}

fn epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn queue_log(logs: &mut Vec<Value>, value: Value) {
    if logs.len() < 1024 {
        logs.push(value);
    }
}
