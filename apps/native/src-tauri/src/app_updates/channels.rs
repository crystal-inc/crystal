//! Opt-in for builds carrying the release decision public key. Older packages
//! continue to use their stable-only protocol. No user data lives in this file.
use super::decision::{Action, Build, Channel, Decision, Record, Target};
use super::{Result, READY_EVENT};
use atomic_write_file::AtomicWriteFile;
use base64::{engine::general_purpose::STANDARD, Engine};
use eventsource_stream::Eventsource;
use futures_util::StreamExt;
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Write;
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};
use tokio::sync::watch;

const PREFERENCES: &str = "crystal://app-update-preferences";
const KEY: Option<&str> = option_env!("CRYSTAL_RELEASE_DECISION_PUBLIC_KEY");

pub(crate) fn enabled() -> bool {
    KEY.is_some_and(|s| !s.is_empty())
}

fn record_path(app: &AppHandle) -> Result<std::path::PathBuf> {
    Ok(app.path().app_data_dir()?.join("app-update-channels.json"))
}

impl Record {
    fn save(&self, app: &AppHandle) -> Result<()> {
        let dir = app.path().app_data_dir()?;
        fs::create_dir_all(&dir)?;
        let mut file = AtomicWriteFile::open(record_path(app)?)?;
        serde_json::to_writer(&mut file, self)?;
        file.commit()?;
        Ok(())
    }
}

struct Pending {
    installer: Update,
    file: tempfile::NamedTempFile,
    build: Build,
    hash: String,
    channel: Channel,
    expires_at: u64,
}

struct Session {
    record: Record,
    waiting: bool,
    pending: Option<Pending>,
    reusable: Option<Pending>,
    exiting: bool,
}

struct Channels {
    current: Build,
    key: [u8; 32],
    client: reqwest::Client,
    session: Mutex<Session>,
    changes: watch::Sender<Channel>,
}

fn snapshot(current: &Build, session: &Session) -> Value {
    json!({
        "channel":session.record.selected,
        "version":current.display(session.record.active),
        "waitingForStable":session.waiting,
    })
}

pub(crate) fn preferences(app: &AppHandle) -> Option<Value> {
    let channels = app.try_state::<Channels>()?;
    let session = channels.session.lock().ok()?;
    Some(snapshot(&channels.current, &session))
}

pub(crate) fn ready(app: &AppHandle) -> Option<String> {
    let channels = app.try_state::<Channels>()?;
    let session = channels.session.lock().ok()?;
    let pending = session.pending.as_ref()?;
    (pending.expires_at > now().ok()?).then(|| pending.build.display(pending.channel))
}

pub(crate) fn set_channel(app: &AppHandle, name: &str) -> std::result::Result<Value, String> {
    let channel = match name {
        "stable" => Channel::Stable,
        "nightly" => Channel::Nightly,
        _ => return Err("Unknown update channel".into()),
    };
    let channels = app
        .try_state::<Channels>()
        .ok_or("Update channels unavailable")?;
    let mut session = channels
        .session
        .lock()
        .map_err(|_| "Update state unavailable")?;
    if session.exiting {
        return Err("Crystal is closing".into());
    }
    if channel != session.record.selected {
        let mut record = session.record.clone();
        record.selected = channel;
        record
            .save(app)
            .map_err(|_| "Could not save update channel")?;
        session.record = record;
        session.waiting = false;
        // A pending file may match the new channel. Hold it until the new
        // decision authenticates those bytes, but revoke its restart action now.
        if let Some(previous) = session.pending.take() {
            session.reusable = Some(previous);
            let _ = app.emit(READY_EVENT, Value::Null);
        }
        channels.changes.send_replace(channel);
    }
    let value = snapshot(&channels.current, &session);
    let _ = app.emit(PREFERENCES, &value);
    Ok(value)
}

fn now() -> Result<u64> {
    Ok(SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs())
}

fn api(channel: Channel, resource: &str) -> String {
    let origin = "https://api.crystal.design";
    format!("{origin}/app-updates/v2/{}/{resource}", channel.name())
}

async fn fetch(client: &reqwest::Client, url: String) -> Result<Option<Vec<u8>>> {
    let mut response = client
        .get(url)
        .header("Cache-Control", "no-cache")
        .send()
        .await?
        .error_for_status()?;
    // The API also withholds a build when its sibling channel revoked it
    // first. A cached GitHub pointer must not override this explicit answer.
    if response.status() == reqwest::StatusCode::NO_CONTENT {
        return Ok(None);
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await? {
        if bytes.len() + chunk.len() > 256 * 1024 {
            return Err("Update decision too large".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    if bytes.is_empty() {
        return Err("Update authority is unavailable".into());
    }
    Ok(Some(bytes))
}

async fn read(
    app: &AppHandle,
    channels: &Channels,
    channel: Channel,
    fallback: bool,
) -> Result<Option<Decision>> {
    let response = match fetch(&channels.client, api(channel, "manifest")).await {
        Ok(bytes) => bytes,
        Err(_) if fallback => {
            let url = format!(
                "https://raw.githubusercontent.com/crystal-inc/crystal-releases/main/channels/{}-v2.json",
                channel.name()
            );
            fetch(&channels.client, url).await?
        }
        Err(error) => return Err(error),
    };
    let Some(bytes) = response else {
        return Ok(None);
    };
    let mut session = channels
        .session
        .lock()
        .map_err(|_| "Update state unavailable")?;
    if session.exiting && fallback {
        return Err("Update worker is closing".into());
    }
    // A check after a download can itself be the first sight of a rollback.
    // Save every new signed revision before any caller can discard that result.
    let mut record = session.record.clone();
    let decision = record.observe(&bytes, &channels.key, channel, now()?)?;
    if decision.revision != session.record.accepted(channel).revision {
        record.save(app)?;
        session.record = record;
    }
    Ok(Some(decision))
}

fn matches_asset(bytes: &[u8], target: &Target) -> Result<()> {
    let asset = target.asset()?;
    if bytes.len() as u64 != asset.size || hex::encode(Sha256::digest(bytes)) != asset.sha256 {
        return Err("Unexpected build content".into());
    }
    Ok(())
}

fn restore_installer(
    builder: tauri_plugin_updater::UpdaterBuilder,
    target: &Target,
) -> Result<Update> {
    let expected = target.build.version.clone();
    let mut installer = builder
        // Do not let Tauri prefer a bundle-specific alias over the exact
        // platform whose archive URL, digest and size we validated.
        .target(Target::platform())
        .version_comparator(move |_, release| release.version == expected)
        .build()?
        .restore_update(target.manifest())?
        .ok_or("Update version mismatch")?;
    installer.timeout = Some(Duration::from_secs(5 * 60));
    Ok(installer)
}

async fn prepare(
    app: &AppHandle,
    channel: Channel,
    target: &Target,
    expires_at: u64,
    reuse: Option<Pending>,
) -> Result<Pending> {
    let installer = restore_installer(app.updater_builder(), target)?;
    let asset = target.asset()?;
    let file = if let Some(existing) = reuse {
        let bytes = fs::read(existing.file.path())?;
        matches_asset(&bytes, target)?;
        installer.verify(&bytes)?;
        existing.file
    } else {
        let bytes = installer.download(|_, _| {}, || {}).await?;
        matches_asset(&bytes, target)?;
        let bytes = super::prefetch_providers(app, bytes, installer.version.clone()).await;
        tauri::async_runtime::spawn_blocking(move || -> std::io::Result<_> {
            let mut file = tempfile::NamedTempFile::new()?;
            file.write_all(&bytes)?;
            file.as_file().sync_all()?;
            Ok(file)
        })
        .await??
    };
    Ok(Pending {
        installer,
        file,
        build: target.build.clone(),
        hash: asset.sha256.clone(),
        channel,
        expires_at,
    })
}

async fn refresh(app: &AppHandle, channels: &Channels, selected: Channel) -> Result<bool> {
    let mut decision = read(app, channels, selected, true).await?;
    let waiting = {
        let mut session = channels
            .session
            .lock()
            .map_err(|_| "Update state unavailable")?;
        if session.exiting || selected != session.record.selected {
            return Ok(false);
        }
        let mut record = session.record.clone();
        let action = decision.as_ref().map_or(Action::Paused, |offer| {
            record.action(offer, &channels.current)
        });
        if action == Action::Current {
            record.active = selected;
        }
        if record.active != session.record.active {
            record.save(app)?;
        }
        session.record = record;
        session.waiting = selected == Channel::Stable
            && session.record.active == Channel::Nightly
            && matches!(action, Action::Blocked | Action::Paused);
        app.emit(PREFERENCES, snapshot(&channels.current, &session))?;
        if session.waiting
            && session
                .pending
                .as_ref()
                .is_some_and(|p| p.channel == selected)
        {
            session.pending = None;
            app.emit(READY_EVENT, Value::Null)?;
        }
        session.waiting
    };
    if waiting {
        decision = read(app, channels, Channel::Nightly, true).await?;
    }
    let (decision, reuse) = {
        let mut session = channels
            .session
            .lock()
            .map_err(|_| "Update state unavailable")?;
        if session.exiting || selected != session.record.selected {
            return Ok(false);
        }
        let old = session.pending.take();
        let reuse = session.reusable.take();
        let Some(decision) = decision
            .filter(|offer| session.record.action(offer, &channels.current) == Action::Download)
        else {
            if old.is_some() {
                app.emit(READY_EVENT, Value::Null)?;
            }
            return Ok(waiting);
        };
        let target = decision.target.as_ref().ok_or("Target unavailable")?;
        let matches = |pending: &Pending| {
            pending.build == target.build
                && target
                    .asset()
                    .is_ok_and(|asset| asset.sha256 == pending.hash)
        };
        let reuse = match old {
            Some(mut pending) if matches(&pending) && pending.channel == decision.channel => {
                pending.expires_at = decision.expires_at;
                session.pending = Some(pending);
                return Ok(waiting);
            }
            Some(pending) => {
                app.emit(READY_EVENT, Value::Null)?;
                Some(pending)
                    .filter(matches)
                    .or_else(|| reuse.filter(matches))
            }
            None => reuse.filter(matches),
        };
        (decision, reuse)
    };
    let channel = decision.channel;
    let target = decision.target.as_ref().ok_or("Target unavailable")?;
    let pending = prepare(app, channel, target, decision.expires_at, reuse).await?;
    // A revocation may have arrived while the large archive was in flight.
    let latest = read(app, channels, channel, true).await?;
    if latest.is_none_or(|offer| offer.revision != decision.revision) {
        return Err("Offer superseded".into());
    }
    let mut session = channels
        .session
        .lock()
        .map_err(|_| "Update state unavailable")?;
    if !session.exiting
        && session.record.selected == selected
        && session.record.accepted(channel).revision == decision.revision
    {
        let label = pending.build.display(channel);
        session.pending = Some(pending);
        app.emit(READY_EVENT, label)?;
    }
    Ok(waiting)
}

async fn next_revision(channels: &Channels, channel: Channel) -> Result<(Channel, u64)> {
    let response = channels
        .client
        .get(api(channel, "events"))
        .header("accept", "text/event-stream")
        .send()
        .await?
        .error_for_status()?;
    if response
        .headers()
        .get("content-type")
        .and_then(|h| h.to_str().ok())
        .and_then(|v| v.split(';').next())
        != Some("text/event-stream")
    {
        return Err("Invalid release stream".into());
    }
    let mut events = response.bytes_stream().eventsource();
    while let Some(event) = events.next().await {
        let event = event?;
        if event.event != "release" {
            continue;
        }
        #[derive(Deserialize)]
        struct Hint {
            revision: u64,
        }
        let hint: Hint = serde_json::from_str(&event.data)?;
        let known = channels
            .session
            .lock()
            .map_err(|_| "Update state unavailable")?
            .record
            .accepted(channel)
            .revision;
        if hint.revision > known {
            return Ok((channel, hint.revision));
        }
    }
    Err("Release stream closed".into())
}

// A quiet stream must not leave a restart button for an expired decision.
fn pending_lifetime(app: &AppHandle, channels: &Channels) -> Result<Option<Duration>> {
    let mut session = channels
        .session
        .lock()
        .map_err(|_| "Update state unavailable")?;
    let Some(pending) = session.pending.as_ref() else {
        return Ok(None);
    };
    let remaining = pending.expires_at.saturating_sub(now()?);
    if remaining == 0 {
        session.pending = None;
        app.emit(READY_EVENT, Value::Null)?;
        return Ok(None);
    }
    Ok(Some(Duration::from_secs(remaining)))
}

async fn listen(app: &AppHandle, channels: &Channels, selected: Channel) -> Result<()> {
    pending_lifetime(app, channels)?;
    let mut waiting = refresh(app, channels, selected).await?;
    loop {
        let lifetime = pending_lifetime(app, channels)?;
        let (channel, revision) = tokio::select! {
            _ = tokio::time::sleep(lifetime.unwrap_or_default()), if lifetime.is_some() => {
                pending_lifetime(app, channels)?;
                waiting = refresh(app, channels, selected).await?;
                continue;
            }
            hint = next_revision(channels, selected) => hint?,
            hint = next_revision(channels, Channel::Nightly), if waiting => hint?,
        };
        waiting = refresh(app, channels, selected).await?;
        let session = channels
            .session
            .lock()
            .map_err(|_| "Update state unavailable")?;
        if (channel == selected || waiting) && session.record.accepted(channel).revision < revision
        {
            return Err("Release notification precedes manifest".into());
        }
    }
}

pub(super) async fn run(app: &AppHandle) -> Result<()> {
    let current = Build {
        build_id: option_env!("CRYSTAL_RELEASE_BUILD_ID")
            .ok_or("Missing build ID")?
            .to_owned(),
        build_date: option_env!("CRYSTAL_RELEASE_BUILD_DATE")
            .ok_or("Missing build date")?
            .to_owned(),
        build_number: option_env!("CRYSTAL_RELEASE_BUILD_NUMBER")
            .ok_or("Missing build sequence")?
            .parse()?,
        nightly_number: option_env!("CRYSTAL_RELEASE_NIGHTLY_NUMBER")
            .ok_or("Missing nightly number")?
            .parse()?,
        version: app.package_info().version.clone(),
    };
    let key = STANDARD
        .decode(KEY.ok_or("Missing decision key")?)?
        .try_into()
        .map_err(|_| "Invalid decision key")?;
    let mut record: Record = match fs::read(record_path(app)?) {
        Ok(bytes) => serde_json::from_slice(&bytes)?,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Record::default(),
        Err(error) => return Err(error.into()),
    };
    if record.activating.is_some() {
        record.acknowledge(&current);
        record.save(app)?;
    }
    let (changes, mut selection) = watch::channel(record.selected);
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .read_timeout(Duration::from_secs(60))
        .build()?;
    if !app.manage(Channels {
        current,
        key,
        client,
        changes,
        session: Mutex::new(Session {
            record,
            waiting: false,
            pending: None,
            reusable: None,
            exiting: false,
        }),
    }) {
        return Err("Channel worker already running".into());
    }
    let channels = app.state::<Channels>();
    app.emit(PREFERENCES, preferences(app))?;
    let mut retry = Duration::from_secs(5);
    loop {
        let channel = *selection.borrow_and_update();
        // A selection cancels the old subscription, including any download.
        tokio::select! {
            biased;
            _ = selection.changed() => retry = Duration::from_secs(5),
            result = listen(app, &channels, channel) => {
                if let Err(error) = result {
                    eprintln!("[crystal-native] release connection will retry: {error}");
                }
                tokio::select! {
                    _ = selection.changed() => retry = Duration::from_secs(5),
                    _ = tokio::time::sleep(retry) => retry = (retry * 2).min(Duration::from_secs(60)),
                }
            }
        }
    }
}

// An abandoned save or an unresponsive page may still quit. Do not treat
// either path as confirmation that a binary replacement is safe.
pub(crate) fn skip_install_on_exit(app: &AppHandle) {
    if let Some(channels) = app.try_state::<Channels>() {
        if let Ok(mut session) = channels.session.lock() {
            session.exiting = true;
            session.pending = None;
            session.reusable = None;
        }
    }
}

fn install(app: &AppHandle, channels: &Channels) -> Result<()> {
    let pending = {
        let mut session = channels
            .session
            .lock()
            .map_err(|_| "Update state unavailable")?;
        session.exiting = true;
        let Some(pending) = session.pending.take() else {
            return Ok(());
        };
        pending
    };
    if pending.expires_at <= now()? {
        return Ok(());
    }
    // This is the last safe point for both Restart and ordinary Cmd+Q. Never
    // authorize a disk replacement from stale fallback metadata during an outage.
    // Quit must remain possible when the service cannot be reached.
    let decision = tauri::async_runtime::block_on(async {
        tokio::time::timeout(
            Duration::from_secs(4),
            read(app, channels, pending.channel, false),
        )
        .await
    })??;
    let Some(decision) = decision else {
        return Ok(());
    };
    let mut record = channels
        .session
        .lock()
        .map_err(|_| "Update state unavailable")?
        .record
        .clone();
    if record.action(&decision, &channels.current) != Action::Download {
        return Ok(());
    }
    let target = decision.target.as_ref().ok_or("No installation target")?;
    if target.build != pending.build || target.asset()?.sha256 != pending.hash {
        return Ok(());
    }
    let bytes = fs::read(pending.file.path())?;
    matches_asset(&bytes, target)?;
    record.activating = Some((pending.build.build_id, pending.channel));
    record.save(app)?;
    // restore_update enforces a version-bound Tauri signature again at install.
    pending.installer.install(bytes)?;
    Ok(())
}

pub(crate) fn install_on_exit(app: &AppHandle) {
    let Some(channels) = app.try_state::<Channels>() else {
        return;
    };
    if let Err(error) = install(app, &channels) {
        eprintln!("[crystal-native] skipped update on exit: {error}");
    }
}

#[cfg(test)]
mod tests;
