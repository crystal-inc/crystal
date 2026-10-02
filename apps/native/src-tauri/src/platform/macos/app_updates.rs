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
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::UpdaterExt;

const CHECK_INTERVAL_SECONDS: u64 = 6 * 60 * 60;
const READY_EVENT: &str = "crystal://app-update-ready";
type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;

#[derive(Default)]
pub struct UpdateState(Mutex<Option<String>>);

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
        .clone()
}

fn check_due(previous: Option<&Checkpoint>, version: &str, now: u64) -> bool {
    previous.is_none_or(|previous| {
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
        if let Err(error) = check_and_install(&app).await {
            eprintln!("[crystal-native] background update failed: {error}");
        }
    });
}

async fn check_and_install(app: &AppHandle) -> Result<()> {
    if !writable_installed_bundle(&std::env::current_exe()?) {
        return Ok(());
    }
    let checkpoint_path = app.path().app_data_dir()?.join("app-update-check.json");
    let previous = match fs::read(&checkpoint_path) {
        Ok(bytes) => serde_json::from_slice::<Checkpoint>(&bytes).ok(),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
        Err(error) => return Err(error.into()),
    };
    let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
    let version = app.package_info().version.to_string();
    if !check_due(previous.as_ref(), &version, now) {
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

    let Some(mut update) = app
        .updater_builder()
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
            let version = update.version.clone();
            let bytes = update.download(|_, _| {}, || {}).await?;
            // Verification finishes before replacing the installed bundle; extraction is off the UI thread.
            tauri::async_runtime::spawn_blocking(move || update.install(bytes)).await??;
            *app.state::<UpdateState>()
                .0
                .lock()
                .unwrap_or_else(|error| error.into_inner()) = Some(version.clone());
            app.emit(READY_EVENT, version)?;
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
            assert_eq!(check_due(Some(&previous), version, now), expected);
        }
        assert!(check_due(None, "0.1.0", 100));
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
