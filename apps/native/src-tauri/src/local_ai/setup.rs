//! Preparing on-device AI, and what stands in its way.
//!
//! The Node runtime comes first (every helper needs it) then the provider CLIs, those the user
//! already works with ahead of the rest. Preparation runs once at app launch (before anyone
//! signs in, since none of it depends on the account) and again whenever it
//! could now succeed: the editor asks to resume when its window gains focus (at most once per
//! `RESUME_INTERVAL`) or the network comes back (at once: that is the moment a failed download
//! can succeed), both only while something is missing (`local_ai_resume_setup`), and the user can
//! ask directly (`local_ai_retry_setup`). Nothing polls.
//!
//! A step that fails for a reason the user can act on is kept as an issue: not enough space at
//! once, a failed download only after `NETWORK_FAILURES_REPORTED` attempts in a row, so a brief
//! drop is never shown. The editor reads the current list when it subscribes and is told of
//! every change. While the user's own retry runs, the state also carries how far the steps with
//! an issue have got (`installingPercent`), so the notice can show the retry working; preparation
//! nobody is waiting on reports none.
use super::downloads::Progress;
use super::node_runtime::NodeRuntime;
use super::provider_tools::{Provider, ProviderTools, Shortage};
use serde::Serialize;
use std::{
    collections::BTreeMap,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager, State};

const CHANGED: &str = "crystal://local-ai-setup-issues";

/// What the editor shows: the issues, and the space to free for every step that lacks it
/// together, not the sum of each step's own shortage, which counts the free space twice.
#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SetupState {
    pub issues: Vec<Issue>,
    pub space_shortfall_bytes: u64,
    /// How far the user's retry has got, while it runs; absent otherwise.
    pub installing_percent: Option<u8>,
}
const RESUME_INTERVAL: Duration = Duration::from_secs(30);
const NETWORK_FAILURES_REPORTED: u32 = 2;

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "lowercase")]
pub enum Component {
    Node,
    Codex,
    Claude,
}
impl From<Provider> for Component {
    fn from(provider: Provider) -> Self {
        match provider {
            Provider::Codex => Self::Codex,
            Provider::Claude => Self::Claude,
        }
    }
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Issue {
    pub component: Component,
    /// `insufficient-space` or `network`; the editor ignores kinds it does not know.
    pub kind: &'static str,
    /// Bytes to free before the step fits; `0` when unknown or not about space.
    pub shortfall_bytes: u64,
}

/// What one attempt at a step came to.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Outcome {
    Ready,
    Short(Shortage),
    /// Failed for a reason the user cannot act on (integrity, an interrupted download, …).
    Failed,
}

/// The issues and the run of failed downloads behind them, per component.
#[derive(Default)]
struct Ledger {
    issues: BTreeMap<Component, Issue>,
    network_failures: BTreeMap<Component, u32>,
}
impl Ledger {
    fn settle(&mut self, component: Component, outcome: Outcome) {
        let failures = self.network_failures.entry(component).or_default();
        match outcome {
            Outcome::Ready => {
                *failures = 0;
                self.issues.remove(&component);
            }
            Outcome::Short(Shortage::Space(shortfall_bytes)) => {
                *failures = 0;
                self.issues.insert(
                    component,
                    Issue {
                        component,
                        kind: "insufficient-space",
                        shortfall_bytes,
                    },
                );
            }
            Outcome::Short(Shortage::Network) => {
                *failures += 1;
                if *failures >= NETWORK_FAILURES_REPORTED {
                    self.issues.insert(
                        component,
                        Issue {
                            component,
                            kind: "network",
                            shortfall_bytes: 0,
                        },
                    );
                }
            }
            // An unrelated failure says nothing new about space or the network.
            Outcome::Failed => {}
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Trigger {
    Startup,
    /// The window gained focus: might succeed now; throttled.
    Resume,
    /// The network came back: a failed download can succeed now; never throttled.
    Reconnect,
    /// The user asked; never throttled.
    User,
}

impl Trigger {
    fn name(self) -> &'static str {
        match self {
            Self::Startup => "startup",
            Self::Resume => "resume",
            Self::Reconnect => "reconnect",
            Self::User => "user",
        }
    }
}

/// A user's retry in progress: per step it waits on, the bytes of its archive on disk and the
/// archive's size. Steps start where earlier attempts left them, so the share only grows.
#[derive(Default)]
struct Installing {
    parts: BTreeMap<Component, (u64, u64)>,
}
impl Installing {
    /// Short of 100 until the retry ends: unpacking and verifying follow the last byte.
    fn percent(&self) -> u8 {
        let (received, total) = self
            .parts
            .values()
            .fold((0u64, 0u64), |(r, t), (received, total)| {
                (r.saturating_add(*received), t.saturating_add(*total))
            });
        if total == 0 {
            return 0;
        }
        (u128::from(received) * 100 / u128::from(total)).min(99) as u8
    }
    fn record(&mut self, component: Component, progress: &Progress) -> bool {
        let Some(part) = self.parts.get_mut(&component) else {
            return false;
        };
        let next = match progress {
            Progress::Installing => return false,
            Progress::Downloading {
                received_bytes,
                total_bytes,
            } => (*received_bytes, *total_bytes),
            Progress::Verifying | Progress::Ready => (part.1, part.1),
        };
        let changed = *part != next;
        *part = next;
        changed
    }
}

#[derive(Default)]
pub struct SetupIssues {
    ledger: Mutex<Ledger>,
    started: AtomicBool,
    /// One preparation at a time; a focus resume while one runs is dropped, a user request or a
    /// reconnect waits for it (a run still stuck on the lost network would otherwise eat it).
    running: tokio::sync::Mutex<()>,
    last_run: Mutex<Option<Instant>>,
    installing: Mutex<Option<Installing>>,
}
impl SetupIssues {
    fn state(&self, app: &tauri::AppHandle) -> SetupState {
        let issues = self.current();
        SetupState {
            space_shortfall_bytes: combined_shortfall(app, &issues),
            issues,
            installing_percent: self
                .installing
                .lock()
                .unwrap()
                .as_ref()
                .map(Installing::percent),
        }
    }
    /// The user's retry starts on these steps (the ones with an issue).
    fn begin_installing(&self, app: &tauri::AppHandle, parts: BTreeMap<Component, (u64, u64)>) {
        if parts.is_empty() {
            return;
        }
        *self.installing.lock().unwrap() = Some(Installing { parts });
        let _ = app.emit(CHANGED, self.state(app));
    }
    fn installing_progress(
        &self,
        app: &tauri::AppHandle,
        component: Component,
        progress: Progress,
    ) {
        let moved = {
            let mut installing = self.installing.lock().unwrap();
            let Some(installing) = installing.as_mut() else {
                return;
            };
            let before = installing.percent();
            installing.record(component, &progress) && installing.percent() != before
        };
        if moved {
            let _ = app.emit(CHANGED, self.state(app));
        }
    }
    fn end_installing(&self, app: &tauri::AppHandle) {
        if self.installing.lock().unwrap().take().is_some() {
            let _ = app.emit(CHANGED, self.state(app));
        }
    }
    fn current(&self) -> Vec<Issue> {
        self.ledger
            .lock()
            .unwrap()
            .issues
            .values()
            .cloned()
            .collect()
    }
    fn settle(&self, app: &tauri::AppHandle, component: Component, outcome: Outcome) {
        {
            let mut ledger = self.ledger.lock().unwrap();
            let before = ledger.issues.clone();
            ledger.settle(component, outcome);
            if ledger.issues == before {
                return;
            }
        }
        let _ = app.emit(CHANGED, self.state(app));
    }
    /// Admit a resume at most once per interval, counted from the last run of any kind.
    fn admit(&self, trigger: Trigger, now: Instant) -> bool {
        let mut last = self.last_run.lock().unwrap();
        if trigger == Trigger::Resume
            && last.is_some_and(|last| now.duration_since(last) < RESUME_INTERVAL)
        {
            return false;
        }
        *last = Some(now);
        true
    }
}

fn outcome(error: &str, space: impl FnOnce() -> u64) -> Outcome {
    if error.contains("PROVIDER_INSUFFICIENT_SPACE") {
        Outcome::Short(Shortage::Space(space()))
    } else if error.contains("PROVIDER_DOWNLOAD_FAILED") {
        Outcome::Short(Shortage::Network)
    } else {
        Outcome::Failed
    }
}

async fn run(app: tauri::AppHandle, trigger: Trigger) {
    let state = app.state::<SetupIssues>();
    let _running = match trigger {
        Trigger::User | Trigger::Reconnect => state.running.lock().await,
        _ => match state.running.try_lock() {
            Ok(guard) => guard,
            Err(_) => return,
        },
    };
    let node = app.state::<NodeRuntime>().inner().clone();
    let tools = app.state::<ProviderTools>().inner().clone();
    if matches!(trigger, Trigger::Resume | Trigger::Reconnect)
        && node.installed().await
        && tools.used_installed()
    {
        // Everything is in place (possibly installed by another Crystal app sharing the store,
        // which no event here announced) so nothing stands in the way any more.
        for component in [Component::Node, Component::Codex, Component::Claude] {
            state.settle(&app, component, Outcome::Ready);
        }
        return;
    }
    if !state.admit(trigger, Instant::now()) {
        return;
    }
    if trigger == Trigger::User {
        let parts = state
            .current()
            .iter()
            .map(|issue| {
                let bytes = match issue.component {
                    Component::Node => node.download_progress(),
                    Component::Codex => tools.download_progress(Provider::Codex),
                    Component::Claude => tools.download_progress(Provider::Claude),
                };
                (issue.component, bytes)
            })
            .collect();
        state.begin_installing(&app, parts);
    }
    match node.prefetch().await {
        Ok(()) => state.settle(&app, Component::Node, Outcome::Ready),
        Err(error) => {
            state.settle(
                &app,
                Component::Node,
                outcome(&error, || node.space_shortfall()),
            );
            eprintln!(
                "{}",
                serde_json::json!({"source": "crystal.node-runtime", "event": "prepare-failed", "trigger": trigger.name(), "error": error})
            );
        }
    }
    let progress_app = app.clone();
    let progress: super::provider_tools::ProviderListener =
        std::sync::Arc::new(move |provider, event| {
            progress_app.state::<SetupIssues>().installing_progress(
                &progress_app,
                provider.into(),
                event,
            );
        });
    let short = match trigger {
        Trigger::Startup => super::provider_tools::startup(&app, progress).await,
        _ => super::provider_tools::prefetch(&app, progress).await,
    };
    for provider in [Provider::Codex, Provider::Claude] {
        // Only providers the user works with are listed; the others never become issues.
        let result = short
            .iter()
            .find(|(entry, _)| *entry == provider)
            .map_or(Outcome::Ready, |(_, shortage)| Outcome::Short(*shortage));
        state.settle(&app, provider.into(), result);
    }
    state.end_installing(&app);
}

/// Follow the runtime however it gets installed; a helper launch waiting on `ready` installs it
/// too, outside any preparation run: its progress counts toward a user's retry, and once it is
/// in place its issue is cleared.
fn follow_node(app: &tauri::AppHandle) {
    let follow_app = app.clone();
    app.state::<NodeRuntime>()
        .follow(std::sync::Arc::new(move |progress| {
            let state = follow_app.state::<SetupIssues>();
            let ready = matches!(progress, Progress::Ready);
            state.installing_progress(&follow_app, Component::Node, progress);
            if ready {
                state.settle(&follow_app, Component::Node, Outcome::Ready);
            }
        }));
}

/// Preparation at app launch, once per app run. It does not wait for a signed-in account:
/// nothing it installs depends on one.
pub fn start(app: &tauri::AppHandle) {
    if app
        .state::<SetupIssues>()
        .started
        .swap(true, Ordering::AcqRel)
    {
        return;
    }
    follow_node(app);
    tauri::async_runtime::spawn(run(app.clone(), Trigger::Startup));
}

/// A provider prepared on the user's request elsewhere (Connect AI, Settings).
pub fn provider_ready(app: &tauri::AppHandle, provider: Provider) {
    app.state::<SetupIssues>()
        .settle(app, provider.into(), Outcome::Ready);
}

#[tauri::command]
pub fn local_ai_setup_issues(app: tauri::AppHandle, issues: State<'_, SetupIssues>) -> SetupState {
    issues.state(&app)
}

/// Space to free so every step short of it fits at once.
fn combined_shortfall(app: &tauri::AppHandle, issues: &[Issue]) -> u64 {
    let node = app.state::<NodeRuntime>();
    let tools = app.state::<ProviderTools>();
    let mut needed = 0u64;
    let mut paths = Vec::new();
    for issue in issues
        .iter()
        .filter(|issue| issue.kind == "insufficient-space")
    {
        let (bytes, storage) = match issue.component {
            Component::Node => (node.space_needed(), node.storage()),
            Component::Codex => tools.space_needed(Provider::Codex),
            Component::Claude => tools.space_needed(Provider::Claude),
        };
        needed = needed.saturating_add(bytes);
        paths.extend(storage);
    }
    if paths.is_empty() {
        return 0;
    }
    let paths: Vec<&std::path::Path> = paths.iter().map(PathBuf::as_path).collect();
    crate::local_ai::downloads::disk::shortfall(&paths, needed)
}

/// Why the editor thinks setup might succeed now.
#[derive(Clone, Copy, Debug, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ResumeCause {
    Focus,
    Online,
}

/// The editor's window gained focus or the network came back.
#[tauri::command]
pub fn local_ai_resume_setup(app: tauri::AppHandle, cause: ResumeCause) {
    let state = app.state::<SetupIssues>();
    if !state.started.load(Ordering::Acquire) {
        return;
    }
    let trigger = match cause {
        ResumeCause::Focus => Trigger::Resume,
        ResumeCause::Online => Trigger::Reconnect,
    };
    tauri::async_runtime::spawn(run(app.clone(), trigger));
}

/// Try again now, as a request the user made, and answer what stands in the way afterwards: an
/// attempt that fails the same way changes no issue, so no change event would tell the editor.
#[tauri::command]
pub async fn local_ai_retry_setup(app: tauri::AppHandle) -> Result<SetupState, String> {
    run(app.clone(), Trigger::User).await;
    Ok(app.state::<SetupIssues>().state(&app))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_retry_reports_how_far_the_steps_with_an_issue_have_got() {
        let mut installing = Installing {
            parts: BTreeMap::from([(Component::Node, (25, 100)), (Component::Claude, (0, 300))]),
        };
        assert_eq!(
            installing.percent(),
            6,
            "earlier attempts' bytes count from the start"
        );
        assert!(installing.record(
            Component::Node,
            &Progress::Downloading {
                received_bytes: 100,
                total_bytes: 100
            }
        ));
        assert_eq!(installing.percent(), 25);
        assert!(
            !installing.record(Component::Codex, &Progress::Ready),
            "a step without an issue is not waited on"
        );
        installing.record(Component::Claude, &Progress::Verifying);
        assert_eq!(
            installing.percent(),
            99,
            "unpacking and verifying still follow"
        );
    }

    #[test]
    fn space_is_reported_at_once_and_cleared_when_ready() {
        let mut ledger = Ledger::default();
        ledger.settle(Component::Node, Outcome::Short(Shortage::Space(42)));
        assert_eq!(ledger.issues[&Component::Node].kind, "insufficient-space");
        assert_eq!(ledger.issues[&Component::Node].shortfall_bytes, 42);
        ledger.settle(Component::Node, Outcome::Ready);
        assert!(ledger.issues.is_empty());
    }

    #[test]
    fn a_failed_download_is_reported_only_after_repeated_attempts() {
        let mut ledger = Ledger::default();
        ledger.settle(Component::Codex, Outcome::Short(Shortage::Network));
        assert!(ledger.issues.is_empty(), "one drop is not worth a notice");
        ledger.settle(Component::Codex, Outcome::Failed);
        ledger.settle(Component::Codex, Outcome::Short(Shortage::Network));
        assert_eq!(ledger.issues[&Component::Codex].kind, "network");
        ledger.settle(Component::Codex, Outcome::Ready);
        ledger.settle(Component::Codex, Outcome::Short(Shortage::Network));
        assert!(ledger.issues.is_empty(), "success starts the count again");
    }

    #[test]
    fn focus_resumes_are_throttled_but_user_requests_and_reconnects_are_not() {
        let state = SetupIssues::default();
        let start = Instant::now();
        assert!(state.admit(Trigger::Startup, start));
        assert!(!state.admit(Trigger::Resume, start + Duration::from_secs(5)));
        assert!(state.admit(Trigger::User, start + Duration::from_secs(6)));
        assert!(!state.admit(Trigger::Resume, start + Duration::from_secs(20)));
        assert!(state.admit(Trigger::Resume, start + Duration::from_secs(37)));
        assert!(
            state.admit(Trigger::Reconnect, start + Duration::from_secs(38)),
            "the network coming back is the moment to try, however recent the last run"
        );
    }
}
