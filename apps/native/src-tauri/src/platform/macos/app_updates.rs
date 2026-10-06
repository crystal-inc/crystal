//! Automatic macOS updates belong to the application lifetime, not a webview.
use std::{
    ffi::CString,
    fs,
    os::unix::ffi::OsStrExt,
    path::Path,
    sync::Mutex,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use atomic_write_file::AtomicWriteFile;
use eventsource_stream::Eventsource;
use futures_util::StreamExt;
use semver::Version;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::UpdaterExt;

const CHECK_INTERVAL_SECONDS: u64 = 6 * 60 * 60;
const READY_EVENT: &str = "crystal://app-update-ready";
type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;

#[derive(Default)]
pub struct UpdateState(Mutex<Option<Version>>);

#[derive(Clone, Copy)]
enum CheckTrigger {
    Startup,
    ReleaseSignal,
}

#[derive(Deserialize)]
struct UpdaterConfiguration {
    signals: ReleaseSignals,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "kebab-case", deny_unknown_fields)]
enum ReleaseSignals {
    ServerSentEvents { url: url::Url },
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ReleaseSignal {
    revision: String,
    version: Version,
}

#[derive(Deserialize, Serialize)]
struct Checkpoint {
    version: String,
    attempted_at: u64,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "kebab-case", deny_unknown_fields)]
enum InstallationPolicy {
    Automatic {},
}

pub fn ready(app: &AppHandle) -> Option<String> {
    app.state::<UpdateState>()
        .0
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .as_ref()
        .map(ToString::to_string)
}

/// Use the normal exit lifecycle so render and helper processes shut down before relaunch.
pub fn restart(app: &AppHandle) -> std::result::Result<(), String> {
    if ready(app).is_none() {
        return Err("No installed update is ready to restart".into());
    }
    app.request_restart();
    Ok(())
}

fn check_due(
    trigger: CheckTrigger,
    previous: Option<&Checkpoint>,
    version: &str,
    now: u64,
) -> bool {
    matches!(trigger, CheckTrigger::ReleaseSignal)
        || previous.is_none_or(|previous| {
            previous.version != version
                || now
                    .checked_sub(previous.attempted_at)
                    .is_none_or(|elapsed| elapsed >= CHECK_INTERVAL_SECONDS)
        })
}

fn writable_installed_bundle(executable: &Path) -> bool {
    let Some(bundle) = executable
        .ancestors()
        .nth(3)
        .filter(|path| path.extension().is_some_and(|extension| extension == "app"))
    else {
        return false;
    };
    let Some(parent) = bundle.parent() else {
        return false;
    };
    let Ok(path) = CString::new(parent.as_os_str().as_bytes()) else {
        return false;
    };
    // Do not invoke the installer's administrator prompt during a background update.
    unsafe { libc::access(path.as_ptr(), libc::W_OK) == 0 }
}

pub fn start(app: &AppHandle) {
    if cfg!(debug_assertions) || cfg!(feature = "e2e-runtime") {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(error) = run(&app).await {
            eprintln!("[crystal-native] background updates stopped: {error}");
        }
    });
}

fn installed_or_ready(app: &AppHandle) -> Version {
    let ready = app.state::<UpdateState>();
    let ready = ready.0.lock().unwrap_or_else(|error| error.into_inner());
    ready
        .as_ref()
        .unwrap_or(&app.package_info().version)
        .clone()
}

async fn run(app: &AppHandle) -> Result<()> {
    if !writable_installed_bundle(&std::env::current_exe()?) {
        return Ok(());
    }
    // Share the updater's ring TLS provider, including when startup checking is throttled.
    let _ = rustls::crypto::ring::default_provider().install_default();
    if let Err(error) = check_and_install(app, CheckTrigger::Startup).await {
        eprintln!("[crystal-native] startup update failed: {error}");
    }
    let config: UpdaterConfiguration = serde_json::from_value(
        app.config()
            .plugins
            .0
            .get("updater")
            .ok_or("Missing updater configuration")?
            .clone(),
    )?;
    let ReleaseSignals::ServerSentEvents { url } = config.signals;
    if url.scheme() != "https" {
        return Err("Release signals require HTTPS".into());
    }
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .read_timeout(Duration::from_secs(60))
        .build()?;
    let mut retry = Duration::from_secs(5);
    loop {
        if let Err(error) = receive_signals(app, &client, &url, &mut retry).await {
            eprintln!("[crystal-native] release connection will retry: {error}");
        }
        tokio::time::sleep(retry).await;
        retry = (retry * 2).min(Duration::from_secs(60));
    }
}

async fn receive_signals(
    app: &AppHandle,
    client: &reqwest::Client,
    url: &url::Url,
    retry: &mut Duration,
) -> Result<()> {
    let response = client
        .get(url.clone())
        .header(reqwest::header::ACCEPT, "text/event-stream")
        .send()
        .await?
        .error_for_status()?;
    if !response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.split(';').next() == Some("text/event-stream"))
    {
        return Err("Invalid release stream content type".into());
    }
    let mut events = response.bytes_stream().eventsource();
    while let Some(event) = events.next().await {
        let event = event?;
        if event.event != "release" {
            continue;
        }
        let signal: ReleaseSignal = serde_json::from_str(&event.data)?;
        if signal.revision.len() != 40
            || !signal.revision.bytes().all(|byte| byte.is_ascii_hexdigit())
        {
            return Err("Invalid release revision".into());
        }
        *retry = Duration::from_secs(5);
        if signal.version > installed_or_ready(app) {
            // One worker owns checking and installation. Reconnect replays any release
            // published while a download was running; installed versions are deduplicated.
            check_and_install(app, CheckTrigger::ReleaseSignal).await?;
            if installed_or_ready(app) < signal.version {
                return Err("Announced release is not installed yet; reconnect to retry".into());
            }
        }
    }
    Ok(())
}

async fn check_and_install(app: &AppHandle, trigger: CheckTrigger) -> Result<()> {
    let checkpoint_path = app.path().app_data_dir()?.join("app-update-check.json");
    let previous = match fs::read(&checkpoint_path) {
        Ok(bytes) => serde_json::from_slice::<Checkpoint>(&bytes).ok(),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
        Err(error) => return Err(error.into()),
    };
    let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
    let version = app.package_info().version.to_string();
    if !check_due(trigger, previous.as_ref(), &version, now) {
        return Ok(());
    }

    fs::create_dir_all(app.path().app_data_dir()?)?;
    let mut file = AtomicWriteFile::open(&checkpoint_path)?;
    serde_json::to_writer(
        &mut file,
        &Checkpoint {
            version,
            attempted_at: now,
        },
    )?;
    file.commit()?;

    let minimum = installed_or_ready(app);
    let Some(mut update) = app
        .updater_builder()
        .version_comparator(move |_, release| release.version > minimum)
        .timeout(Duration::from_secs(30))
        .build()?
        .check()
        .await?
    else {
        return Ok(());
    };
    let policy: InstallationPolicy =
        serde_json::from_value(update.raw_json["installationPolicy"].clone())?;
    match policy {
        InstallationPolicy::Automatic {} => {
            if update.download_url.scheme() != "https" {
                return Err("Update downloads require HTTPS".into());
            }
            update.timeout = Some(Duration::from_secs(5 * 60));
            let version = Version::parse(&update.version)?;
            let bytes = update.download(|_, _| {}, || {}).await?;
            // download() has verified the detached signature. Catalog metadata
            // comes exclusively from these bytes, never the unsigned raw_json.
            let expected_version = update.version.clone();
            let bytes = std::sync::Arc::new(bytes);
            let catalog_bytes = bytes.clone();
            let catalog = tauri::async_runtime::spawn_blocking(move || {
                crate::local_ai::provider_tools::update::catalog_from_verified_archive(
                    &catalog_bytes,
                    &expected_version,
                )
            })
            .await;
            match catalog {
                Ok(Ok(catalog)) => {
                    crate::local_ai::provider_tools::ProviderTools::prefetch_verified_update(
                        app, catalog,
                    )
                }
                Ok(Err(error)) => {
                    eprintln!("[crystal-native] optional provider update catalog skipped: {error}")
                }
                Err(error) => eprintln!(
                    "[crystal-native] optional provider update catalog reader stopped: {error}"
                ),
            }
            // Verification finishes before replacing the installed bundle; extraction is off the UI thread.
            tauri::async_runtime::spawn_blocking(move || update.install(bytes.as_slice()))
                .await??;
            *app.state::<UpdateState>()
                .0
                .lock()
                .unwrap_or_else(|error| error.into_inner()) = Some(version.clone());
            app.emit(READY_EVENT, version.to_string())?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checks_are_persistently_throttled_but_new_versions_and_clock_changes_recheck() {
        let previous = Checkpoint {
            version: "0.1.0".into(),
            attempted_at: 100,
        };
        for (version, now, expected) in [
            ("0.1.0", 100, false),
            ("0.1.0", 100 + CHECK_INTERVAL_SECONDS - 1, false),
            ("0.1.0", 100 + CHECK_INTERVAL_SECONDS, true),
            ("0.1.1", 100, true),
            ("0.1.0", 99, true),
        ] {
            assert_eq!(
                check_due(CheckTrigger::Startup, Some(&previous), version, now),
                expected
            );
        }
        assert!(check_due(CheckTrigger::Startup, None, "0.1.0", 100));
        assert!(check_due(
            CheckTrigger::ReleaseSignal,
            Some(&previous),
            "0.1.0",
            100
        ));
    }

    #[test]
    fn only_explicit_automatic_policy_can_install_without_user_action() {
        assert!(serde_json::from_str::<InstallationPolicy>(r#"{"kind":"automatic"}"#).is_ok());
        for value in [
            r#"{"kind":"manual"}"#,
            r#"{"kind":"automatic","major":true}"#,
            "null",
            "{}",
        ] {
            assert!(serde_json::from_str::<InstallationPolicy>(value).is_err());
        }
    }
}
