//! Crash reports are written locally; this module never sends envelopes over the network.
use serde::{Deserialize, Serialize};
#[cfg(unix)]
use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
use std::{
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};

const RELEASE: &str = match option_env!("VITE_APP_BUILD") {
    Some(value) if !value.is_empty() => value,
    _ => "development",
};

pub(crate) const MAX_REPORT: u64 = 16 * 1024 * 1024;
const MAX_TOTAL: u64 = 64 * 1024 * 1024;
const MAX_COUNT: usize = 20;
const MAX_AGE: Duration = Duration::from_secs(30 * 24 * 60 * 60);

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NativeConsent {
    pub account_generation: u64,
    pub device_generation: u64,
    pub device_id: String,
}
impl NativeConsent {
    pub fn valid(&self) -> bool {
        self.account_generation <= 9_007_199_254_740_991
            && self.device_generation <= 9_007_199_254_740_991
            && uuid::Uuid::parse_str(&self.device_id).is_ok()
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportMetadata {
    pub event_id: String,
    pub size: u64,
    pub owner: Option<String>,
    pub release: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub consent: Option<NativeConsent>,
}

#[derive(Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Health {
    expired: u64,
    oversized: u64,
    capacity: u64,
    persistence_failed: u64,
    recovered_incomplete: u64,
    stale_raw: u64,
    privacy_erased: u64,
    capture_busy: u64,
}

#[derive(Clone)]
pub struct Spool {
    root: PathBuf,
    capture: Option<Arc<Capture>>,
}
// File locks release on close, including when a reporter is terminated.
pub(crate) struct Lock {
    _file: File,
}

fn private_directory(path: &Path) -> io::Result<()> {
    #[cfg(windows)]
    return crate::managed_downloads::disk::private_directory(path).map_err(io::Error::other);
    #[cfg(unix)]
    {
        fs::create_dir_all(path)?;
        fs::set_permissions(path, fs::Permissions::from_mode(0o700))
    }
}

fn private_file() -> OpenOptions {
    let mut options = OpenOptions::new();
    #[cfg(unix)]
    options.mode(0o600);
    options.write(true);
    options
}

#[cfg(test)]
thread_local! {
    pub(crate) static FLUSHES: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}
/// Waits until the disk itself holds the file (`F_FULLFSYNC` on macOS). One flush takes several
/// milliseconds, and the app's main thread publishes privacy authority through this module.
fn flush(file: &File) -> io::Result<()> {
    #[cfg(test)]
    FLUSHES.with(|count| count.set(count.get() + 1));
    file.sync_all()
}

fn sync_directory(path: &Path) -> io::Result<()> {
    #[cfg(unix)]
    return flush(&File::open(path)?);
    // Windows has no directory fsync. Payloads are flushed before publication.
    #[cfg(windows)]
    {
        let _ = path;
        Ok(())
    }
}

/// A private file with its whole content, ready to replace another in one step.
fn staged(dir: &Path, bytes: &[u8]) -> io::Result<tempfile::NamedTempFile> {
    let mut file = tempfile::NamedTempFile::new_in(dir)?;
    #[cfg(unix)]
    file.as_file()
        .set_permissions(fs::Permissions::from_mode(0o600))?;
    file.write_all(bytes)?;
    Ok(file)
}

fn acquire(path: PathBuf, wait: bool) -> io::Result<Lock> {
    let file = private_file()
        .create(true)
        .truncate(false)
        .read(true)
        .open(path)?;
    if wait {
        file.lock()?;
    } else {
        file.try_lock()?;
    }
    Ok(Lock { _file: file })
}
impl Spool {
    pub fn open(root: PathBuf) -> io::Result<Self> {
        private_directory(&root)?;
        for name in ["envelopes", "raw", "launches", "inflight", "capture-drops"] {
            private_directory(&root.join(name))?;
        }
        let spool = Self {
            root,
            capture: None,
        };
        if !is_reporter_process() {
            spool.health_snapshot()?;
        }
        Ok(spool)
    }
    fn lock(&self) -> io::Result<Lock> {
        acquire(self.root.join("lock"), true)
    }
    fn try_lock(&self) -> io::Result<Lock> {
        acquire(self.root.join("lock"), false)
    }
    fn health(&self) -> Health {
        fs::read(self.root.join("health.json"))
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default()
    }
    pub fn health_snapshot(&self) -> io::Result<Health> {
        let _lock = self.lock()?;
        let mut health = self.health();
        self.recover(&mut health)?;
        self.expire(&mut health)?;
        self.save_health(&health)?;
        Ok(health)
    }
    fn save_health(&self, health: &Health) -> io::Result<()> {
        if *health == self.health() {
            return Ok(());
        }
        self.atomic_write(&self.root, "health.json", &serde_json::to_vec(health)?)
    }
    fn atomic_write(&self, dir: &Path, name: &str, bytes: &[u8]) -> io::Result<()> {
        let file = staged(dir, bytes)?;
        flush(file.as_file())?;
        file.persist(dir.join(name)).map_err(|e| e.error)?;
        sync_directory(dir)
    }
    /// What the reporter of this launch may capture. It reads these files while the launch is
    /// alive, and a power loss ends the launch, so they are replaced in one step but never
    /// flushed. Missing files deny capture.
    fn publish_launch(
        &self,
        launch: uuid::Uuid,
        owner: Option<&str>,
        consent: Option<&NativeConsent>,
    ) -> io::Result<()> {
        let dir = self.root.join("launches");
        let publish = |name: String, bytes: Vec<u8>| -> io::Result<()> {
            staged(&dir, &bytes)?
                .persist(dir.join(name))
                .map_err(|e| e.error)?;
            Ok(())
        };
        // Withdraw first: a write that fails half way must not leave an account beside the
        // consent of another.
        publish(format!("{launch}.policy.json"), b"null".to_vec())?;
        publish(format!("{launch}.json"), serde_json::to_vec(&owner)?)?;
        if consent.is_some() {
            publish(
                format!("{launch}.policy.json"),
                serde_json::to_vec(&consent)?,
            )?;
        }
        Ok(())
    }
    fn all(&self) -> io::Result<Vec<ReportMetadata>> {
        let dir = self.root.join("envelopes");
        let mut reports = Vec::new();
        for entry in fs::read_dir(dir)? {
            let entry = entry?;
            let p = entry.path();
            if p.extension().and_then(|x| x.to_str()) != Some("json") {
                continue;
            }
            let Ok(meta) = serde_json::from_slice::<ReportMetadata>(&fs::read(&p)?) else {
                continue;
            };
            if uuid::Uuid::parse_str(&meta.event_id).is_err()
                || p.file_stem().and_then(|n| n.to_str()) != Some(meta.event_id.as_str())
            {
                continue;
            }
            if let Ok(f) = fs::metadata(p.with_extension("envelope")) {
                if f.len() == meta.size {
                    reports.push(meta);
                }
            }
        }
        Ok(reports)
    }
    fn recover(&self, health: &mut Health) -> io::Result<()> {
        // Busy captures cannot wait for the suspended app's common spool lock.
        // Their separate, payload-free receipts are reconciled on the next open.
        for entry in fs::read_dir(self.root.join("capture-drops"))? {
            let entry = entry?;
            if entry.file_type()?.is_file()
                && uuid::Uuid::parse_str(&entry.file_name().to_string_lossy()).is_ok()
            {
                health.capture_busy += 1;
                fs::remove_file(entry.path())?;
            }
        }
        let dir = self.root.join("envelopes");
        let valid = self.all()?;
        let mut removed = false;
        for entry in fs::read_dir(&dir)? {
            let entry = entry?;
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            let keep = valid.iter().any(|m| {
                name == format!("{}.json", m.event_id) || name == format!("{}.envelope", m.event_id)
            });
            if !keep && entry.file_type()?.is_file() {
                fs::remove_file(path)?;
                removed = true;
                health.recovered_incomplete += 1;
            }
        }
        // Raw dump staging belongs to the SDK. Only reap old files so another
        // active reporter in this profile is not disturbed.
        for entry in fs::read_dir(self.root.join("raw"))? {
            let entry = entry?;
            if entry.file_type()?.is_file()
                && entry
                    .metadata()?
                    .modified()?
                    .elapsed()
                    .is_ok_and(|age| age > MAX_AGE)
            {
                fs::remove_file(entry.path())?;
                health.stale_raw += 1;
            }
        }
        // Old launch markers cannot be assigned to another launch. Removing
        // one can at worst leave a very late report anonymous.
        for entry in fs::read_dir(self.root.join("launches"))? {
            let entry = entry?;
            if entry.file_type()?.is_file()
                && entry
                    .metadata()?
                    .modified()?
                    .elapsed()
                    .is_ok_and(|age| age > MAX_AGE)
            {
                fs::remove_file(entry.path())?;
            }
        }
        if removed {
            sync_directory(&dir)?;
        }
        Ok(())
    }
    fn expire(&self, health: &mut Health) -> io::Result<()> {
        let dir = self.root.join("envelopes");
        for meta in self.all()? {
            let data = dir.join(format!("{}.envelope", meta.event_id));
            let expired = fs::metadata(&data)?
                .modified()?
                .elapsed()
                .is_ok_and(|age| age > MAX_AGE);
            if expired {
                fs::remove_file(data)?;
                fs::remove_file(dir.join(format!("{}.json", meta.event_id)))?;
                health.expired += 1;
            }
        }
        Ok(())
    }
    pub fn pending(&self, owner: Option<&str>) -> io::Result<Vec<ReportMetadata>> {
        let _lock = self.lock()?;
        let mut health = self.health();
        self.recover(&mut health)?;
        self.expire(&mut health)?;
        self.save_health(&health)?;
        Ok(self
            .all()?
            .into_iter()
            .filter(|m| m.owner.as_deref() == owner)
            .collect())
    }
    #[cfg(test)]
    #[allow(dead_code)] // reached from tests/native_crash.rs, which includes this file
    fn persist(
        &self,
        id: &str,
        owner: Option<String>,
        envelope: impl FnOnce(&mut dyn Write) -> io::Result<()>,
    ) -> io::Result<()> {
        if uuid::Uuid::parse_str(id).is_err() {
            return Err(io::Error::other("invalid crash event id"));
        }
        self.persist_captured(id, || Some((owner, None)), envelope)
    }
    #[cfg(test)]
    #[allow(dead_code)] // reached from tests/native_crash.rs, which includes this file
    fn persist_captured(
        &self,
        id: &str,
        capture: impl FnOnce() -> Option<(Option<String>, Option<NativeConsent>)>,
        envelope: impl FnOnce(&mut dyn Write) -> io::Result<()>,
    ) -> io::Result<()> {
        let _lock = self.lock()?;
        self.persist_captured_locked(id, capture, envelope)
    }
    // The reporter holds this same lock from before raw-file creation until
    // after envelope publication and raw-file deletion.
    fn persist_captured_locked(
        &self,
        id: &str,
        capture: impl FnOnce() -> Option<(Option<String>, Option<NativeConsent>)>,
        envelope: impl FnOnce(&mut dyn Write) -> io::Result<()>,
    ) -> io::Result<()> {
        let Some((owner, consent)) = capture() else {
            return Ok(());
        };
        let mut health = self.health();
        self.recover(&mut health)?;
        self.expire(&mut health)?;
        let dir = self.root.join("envelopes");
        let reports = self.all()?;
        let available = MAX_TOTAL.saturating_sub(reports.iter().map(|m| m.size).sum::<u64>());
        if reports.len() >= MAX_COUNT || available == 0 {
            health.capacity += 1;
            self.save_health(&health)?;
            return Err(io::Error::other("native crash spool capacity exceeded"));
        }
        let limit = MAX_REPORT.min(available);
        let mut file = tempfile::NamedTempFile::new_in(&dir)?;
        #[cfg(unix)]
        file.as_file()
            .set_permissions(fs::Permissions::from_mode(0o600))?;
        let mut bounded = Bounded {
            inner: file.as_file_mut(),
            remaining: limit,
            exceeded: false,
        };
        if let Err(e) = envelope(&mut bounded) {
            if bounded.exceeded && limit == MAX_REPORT {
                health.oversized += 1;
            } else if bounded.exceeded {
                health.capacity += 1;
            }
            let _ = self.save_health(&health);
            return Err(e);
        }
        let size = limit - bounded.remaining;
        flush(file.as_file())?;
        file.persist_noclobber(dir.join(format!("{id}.envelope")))
            .map_err(|e| e.error)?;
        let meta = ReportMetadata {
            event_id: id.into(),
            size,
            owner,
            release: RELEASE.into(),
            consent,
        };
        self.atomic_write(&dir, &format!("{id}.json"), &serde_json::to_vec(&meta)?)?;
        self.save_health(&health)
    }
    fn launch_owner(&self, launch: uuid::Uuid) -> Option<String> {
        fs::read(self.root.join("launches").join(format!("{launch}.json")))
            .ok()
            .and_then(|b| serde_json::from_slice::<Option<String>>(&b).ok())
            .flatten()
    }
    /// Only call after the host verifies the owner with its authenticated API.
    pub fn set_verified_owner(&self, launch: uuid::Uuid, owner: Option<&str>) -> io::Result<()> {
        self.disable_capture();
        let _lock = self.lock()?;
        self.publish_launch(launch, owner, None)
    }
    /// Publication and withdrawal share the spool lock with reporter append.
    pub fn set_capture_authority(
        &self,
        launch: uuid::Uuid,
        owner: Option<&str>,
        consent: Option<&NativeConsent>,
    ) -> io::Result<()> {
        if consent.is_some_and(|c| !c.valid()) || consent.is_some() && owner.is_none() {
            return Err(io::Error::other("invalid crash capture authority"));
        }
        self.disable_capture();
        let _lock = self.lock()?;
        self.publish_launch(launch, owner, consent)?;
        let mut health = self.health();
        for report in self.all()? {
            let in_scope = report.owner.is_none() || report.owner.as_deref() == owner;
            let keep = owner.is_some()
                && report.owner.as_deref() == owner
                && consent.is_some()
                && report.consent.as_ref() == consent;
            if in_scope && !keep {
                let envelopes = self.root.join("envelopes");
                fs::remove_file(envelopes.join(format!("{}.envelope", report.event_id)))?;
                fs::remove_file(envelopes.join(format!("{}.json", report.event_id)))?;
                health.privacy_erased += 1;
            }
        }
        self.save_health(&health)?;
        if consent.is_some() {
            if let Some(capture) = &self.capture {
                capture.start(self, launch)?;
            }
        }
        Ok(())
    }
    pub(crate) fn disable_capture(&self) {
        if let Some(capture) = &self.capture {
            capture.stop();
        }
    }
    fn capture_authority(
        &self,
        launch: uuid::Uuid,
    ) -> Option<(Option<String>, Option<NativeConsent>)> {
        let owner = self.launch_owner(launch)?;
        let consent = fs::read(
            self.root
                .join("launches")
                .join(format!("{launch}.policy.json")),
        )
        .ok()
        .and_then(|b| serde_json::from_slice::<Option<NativeConsent>>(&b).ok())
        .flatten()?;
        consent.valid().then_some((Some(owner), Some(consent)))
    }
    #[cfg(test)]
    #[allow(dead_code)] // reached from tests/native_crash.rs, which includes this file
    fn persist_launch(
        &self,
        id: &str,
        launch: uuid::Uuid,
        envelope: impl FnOnce(&mut dyn Write) -> io::Result<()>,
    ) -> io::Result<()> {
        self.persist_captured(
            id,
            || {
                let owner = self.launch_owner(launch)?;
                let consent = fs::read(
                    self.root
                        .join("launches")
                        .join(format!("{launch}.policy.json")),
                )
                .ok()
                .and_then(|b| serde_json::from_slice::<Option<NativeConsent>>(&b).ok())
                .flatten()?;
                consent.valid().then_some((Some(owner), Some(consent)))
            },
            envelope,
        )
    }
    #[cfg(test)]
    #[allow(dead_code)] // reached from tests/native_crash.rs, which includes this file
    pub fn store_launch_for_test(
        &self,
        id: &str,
        launch: uuid::Uuid,
        bytes: &[u8],
    ) -> io::Result<()> {
        self.persist_launch(id, launch, |writer| writer.write_all(bytes))
    }
    #[cfg(test)]
    #[allow(dead_code)] // reached from tests/native_crash.rs, which includes this file
    pub fn store_with_consent_for_test(
        &self,
        id: &str,
        owner: Option<&str>,
        consent: Option<NativeConsent>,
        bytes: &[u8],
    ) -> io::Result<()> {
        self.persist_captured(
            id,
            || Some((owner.map(str::to_owned), consent)),
            |writer| writer.write_all(bytes),
        )
    }
    fn remove_launch(&self, launch: uuid::Uuid) -> io::Result<()> {
        let _lock = self.lock()?;
        self.remove_launch_locked(launch)
    }
    fn remove_launch_locked(&self, launch: uuid::Uuid) -> io::Result<()> {
        let dir = self.root.join("launches");
        for name in [format!("{launch}.policy.json"), format!("{launch}.json")] {
            match fs::remove_file(dir.join(name)) {
                Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
                _ => {}
            }
        }
        Ok(())
    }
    pub(crate) fn begin_upload(
        &self,
        id: &str,
        owner: &str,
    ) -> io::Result<(Lock, ReportMetadata, Vec<u8>)> {
        uuid::Uuid::parse_str(id).map_err(|_| io::Error::other("invalid crash event id"))?;
        let lease = acquire(self.root.join("inflight").join(&id[..1]), false)
            .map_err(|_| io::Error::other("report already uploading"))?;
        let _lock = self.lock()?;
        let metadata = self
            .all()?
            .into_iter()
            .find(|m| m.event_id == id && (m.owner.is_none() || m.owner.as_deref() == Some(owner)))
            .ok_or_else(|| io::Error::other("report unavailable for owner"))?;
        let bytes = fs::read(self.root.join("envelopes").join(format!("{id}.envelope")))?;
        if bytes.len() as u64 != metadata.size || metadata.size > MAX_REPORT {
            return Err(io::Error::other("invalid report size"));
        }
        Ok((lease, metadata, bytes))
    }
    pub(crate) fn acknowledge(&self, id: &str, owner: &str, size: u64) -> io::Result<()> {
        let _lock = self.lock()?;
        if !self.all()?.iter().any(|m| {
            m.event_id == id
                && (m.owner.is_none() || m.owner.as_deref() == Some(owner))
                && m.size == size
        }) {
            return Err(io::Error::other("report changed"));
        }
        let dir = self.root.join("envelopes");
        fs::remove_file(dir.join(format!("{id}.envelope")))?;
        fs::remove_file(dir.join(format!("{id}.json")))?;
        sync_directory(&dir)
    }
    #[cfg(test)]
    #[allow(dead_code)] // reached from tests/native_crash.rs, which includes this file
    pub fn store_for_test(&self, id: &str, owner: Option<&str>, bytes: &[u8]) -> io::Result<()> {
        self.persist(id, owner.map(str::to_owned), |writer| {
            writer.write_all(bytes)
        })
    }
}
struct Bounded<'a> {
    inner: &'a mut File,
    remaining: u64,
    exceeded: bool,
}
impl Write for Bounded<'_> {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        if bytes.len() as u64 > self.remaining {
            self.exceeded = true;
            return Err(io::Error::other(
                "native crash report exceeds available space",
            ));
        }
        let n = self.inner.write(bytes)?;
        self.remaining -= n as u64;
        Ok(n)
    }
    fn flush(&mut self) -> io::Result<()> {
        self.inner.flush()
    }
}
// sentry-minidump 0.49.5 has a process-wide Once and only offers a
// post-dump callback. Own its underlying handler instead, so withdrawal can
// actually detach it and the reporter can deny before opening a raw file.
const REPORTER_SOCKET: &str = "CRYSTAL_CRASH_SOCKET";
pub fn is_reporter_process() -> bool {
    std::env::var_os(REPORTER_SOCKET).is_some()
}
#[derive(Default)]
struct Capture {
    allowed: Arc<AtomicBool>,
    runtime: Mutex<Option<CaptureRuntime>>,
}
struct CaptureRuntime {
    handler: Option<crash_handler::CrashHandler>,
    reporter: std::process::Child,
    raw: PathBuf,
    launch: uuid::Uuid,
    socket: PathBuf,
    _socket_dir: tempfile::TempDir,
}
impl Drop for CaptureRuntime {
    fn drop(&mut self) {
        // CrashHandler::drop detaches the Mach exception handler. Killing and
        // reaping the reporter also closes its client connection.
        drop(self.handler.take());
        let _ = self.reporter.kill();
        let _ = self.reporter.wait();
        let _ = fs::remove_file(&self.socket);
        // A reporter killed while capture was already in progress can leave a
        // partial staging file. Reap only this launch after it is fully stopped.
        if let Ok(entries) = fs::read_dir(&self.raw) {
            let prefix = format!("{}-", self.launch);
            for entry in entries.flatten() {
                if entry.file_name().to_string_lossy().starts_with(&prefix) {
                    let _ = fs::remove_file(entry.path());
                }
            }
        }
    }
}
impl Capture {
    fn stop(&self) {
        self.allowed.store(false, Ordering::SeqCst);
        if let Ok(mut runtime) = self.runtime.lock() {
            self.allowed.store(false, Ordering::SeqCst);
            drop(runtime.take());
        }
    }
    fn start(&self, spool: &Spool, launch: uuid::Uuid) -> io::Result<()> {
        let mut runtime = self
            .runtime
            .lock()
            .map_err(|_| io::Error::other("capture unavailable"))?;
        // A private parent also protects the reporter endpoint on Windows.
        // AF_UNIX has 104 bytes on macOS and 108 on Windows / Linux.
        let directory = tempfile::Builder::new().prefix("cc").tempdir()?;
        #[cfg(unix)]
        let directory = if directory.path().as_os_str().as_encoded_bytes().len() + 2 >= 104 {
            tempfile::Builder::new().prefix("cc").tempdir_in("/tmp")?
        } else {
            directory
        };
        private_directory(directory.path())?;
        let socket = directory.path().join("s");
        if socket.as_os_str().as_encoded_bytes().len() >= 108 {
            return Err(io::Error::other("native reporter path too long"));
        }
        let mut reporter = std::process::Command::new(std::env::current_exe()?)
            .env(REPORTER_SOCKET, &socket)
            .env("CRYSTAL_CRASH_LAUNCH", launch.to_string())
            // Never written to: it closes with the app, see `watch_app`.
            .stdin(std::process::Stdio::piped())
            .spawn()?;
        let allowed = self.allowed.clone();
        self.allowed.store(true, Ordering::SeqCst);
        let connection = attach_handler(&socket, Duration::from_secs(3), move || {
            // Signal-safe and allocation-free; do not request a dump after
            // withdrawal even if an already-entered handler is still running.
            if !allowed.load(Ordering::SeqCst) {
                unsafe {
                    libc::_exit(1);
                }
            }
        });
        match connection {
            Ok(handler) => {
                #[cfg(target_os = "linux")]
                handler.set_ptracer(Some(reporter.id()));
                *runtime = Some(CaptureRuntime {
                    handler: Some(handler),
                    reporter,
                    raw: spool.root.join("raw"),
                    launch,
                    socket,
                    _socket_dir: directory,
                });
                Ok(())
            }
            Err(_) => {
                self.allowed.store(false, Ordering::SeqCst);
                let _ = reporter.kill();
                let _ = reporter.wait();
                let _ = fs::remove_file(socket);
                Err(io::Error::other("native capture unavailable"))
            }
        }
    }
}

/// `MACH_RCV_TOO_LARGE` from `<mach/message.h>`, typed by crash-context's own mach2.
#[cfg(target_os = "macos")]
const MACH_RCV_TOO_LARGE: crash_context::ipc::mach_msg_return_t = 0x1000_4004;

/// Connects to the reporter process and attaches the crash handler. On a
/// crash `gate` runs first, then the reporter writes the dump and the app
/// exits without raising the signal, so Apple's crash dialog never shows.
fn attach_handler(
    socket: &Path,
    connect_timeout: Duration,
    gate: impl Fn() + Send + Sync + 'static,
) -> io::Result<crash_handler::CrashHandler> {
    let started = std::time::Instant::now();
    let client = loop {
        match minidumper::Client::with_name(minidumper::SocketName::Path(socket)) {
            Ok(client) => break client,
            Err(_) if started.elapsed() < connect_timeout => {
                std::thread::sleep(Duration::from_millis(50))
            }
            Err(_) => return Err(io::Error::other("native reporter unreachable")),
        }
    };
    let event = unsafe {
        crash_handler::make_crash_event(move |context: &crash_handler::CrashContext| {
            gate();
            // The reporter answers a ping only after every earlier message.
            client.ping().ok();
            let dumped = match client.request_dump(context) {
                Ok(()) => true,
                // The reporter acked, so the dump is written: crash-context
                // reads the ack into a buffer without room for the trailer the
                // kernel adds.
                #[cfg(target_os = "macos")]
                Err(minidumper::Error::PortError(crash_context::ipc::Error::Message(
                    MACH_RCV_TOO_LARGE,
                ))) => true,
                Err(_) => false,
            };
            if dumped {
                // Signal-safe; no EXC_CRASH, so no "quit unexpectedly" dialog.
                libc::_exit(1);
            }
            crash_handler::CrashEventResult::Handled(dumped)
        })
    };
    crash_handler::CrashHandler::attach(event)
        .map_err(|_| io::Error::other("native crash handler unavailable"))
}
/// Tells the reporter that the app which started it is gone, however it ended:
/// the app holds the other end of this process's stdin. The server sees only a
/// connected client leave. It has none to see after a refused capture on macOS,
/// or when the app ended before it connected, and would then run for ever.
fn watch_app() -> io::Result<Arc<AtomicBool>> {
    let gone = Arc::new(AtomicBool::new(false));
    let raised = gone.clone();
    std::thread::Builder::new().spawn(move || {
        let _ = io::copy(&mut io::stdin().lock(), &mut io::sink());
        raised.store(true, Ordering::SeqCst);
    })?;
    Ok(gone)
}
struct Reporter {
    spool: Spool,
    launch: uuid::Uuid,
    capture_lock: Mutex<Option<(Lock, PathBuf)>>,
}
impl minidumper::ServerHandler for Reporter {
    fn create_minidump_file(&self) -> io::Result<(File, PathBuf)> {
        // A macOS crash suspends all app threads. Waiting for a flock held by
        // one of those threads would deadlock until the five-second IPC expiry.
        let lock = match self.spool.try_lock() {
            Ok(lock) => lock,
            Err(error) => {
                if error.kind() == io::ErrorKind::WouldBlock {
                    let receipt = self
                        .spool
                        .root
                        .join("capture-drops")
                        .join(self.launch.to_string());
                    if let Ok(mut file) = private_file().create_new(true).open(receipt) {
                        let _ = file.write_all(b"spool-busy");
                        let _ = flush(&file);
                        let _ = sync_directory(&self.spool.root.join("capture-drops"));
                    }
                    eprintln!("native-crash-capture-dropped-spool-busy");
                }
                return Err(error);
            }
        };
        if self.spool.capture_authority(self.launch).is_none() {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "raw crash capture denied",
            ));
        }
        let path = self.spool.root.join("raw").join(format!(
            "{}-{}.dmp",
            self.launch,
            uuid::Uuid::new_v4()
        ));
        let file = private_file().create_new(true).open(&path)?;
        *self
            .capture_lock
            .lock()
            .map_err(|_| io::Error::other("capture unavailable"))? = Some((lock, path.clone()));
        Ok((file, path))
    }
    fn on_minidump_created(
        &self,
        result: Result<minidumper::MinidumpBinary, minidumper::Error>,
    ) -> minidumper::LoopAction {
        let result = if let Ok(mut dump) = result {
            (|| -> io::Result<()> {
                let bytes = if let Some(bytes) = dump.contents.take() {
                    bytes
                } else {
                    dump.file.flush()?;
                    let mut bytes = Vec::new();
                    File::open(&dump.path)?.read_to_end(&mut bytes)?;
                    bytes
                };
                let event = sentry::protocol::Event {
                    level: sentry::Level::Fatal,
                    release: Some(RELEASE.into()),
                    ..Default::default()
                };
                let id = event.event_id.to_string();
                let mut envelope = sentry::Envelope::from(event);
                envelope.add_item(sentry::protocol::Attachment {
                    buffer: bytes,
                    filename: "minidump.dmp".into(),
                    ty: Some(sentry::protocol::AttachmentType::Minidump),
                    ..Default::default()
                });
                self.spool.persist_captured_locked(
                    &id,
                    || self.spool.capture_authority(self.launch),
                    |writer| envelope.to_writer(writer),
                )
            })()
        } else {
            Err(io::Error::other("native dump failed"))
        };
        if let Ok(mut capture) = self.capture_lock.lock() {
            if let Some((lock, path)) = capture.take() {
                let _ = fs::remove_file(path);
                let _ = sync_directory(&self.spool.root.join("raw"));
                if result.is_err() {
                    let mut health = self.spool.health();
                    health.persistence_failed += 1;
                    let _ = self.spool.save_health(&health);
                    eprintln!("native-crash-persistence-failed");
                }
                let _ = self.spool.remove_launch_locked(self.launch);
                drop(lock);
            }
        }
        minidumper::LoopAction::Exit
    }
    fn on_message(&self, _: u32, _: Vec<u8>) {}
    fn on_client_disconnected(&self, _: usize) -> minidumper::LoopAction {
        minidumper::LoopAction::Exit
    }
}
/// Initializes only the spool. No raw-memory handler exists until both the
/// current account and explicit device/account consent have been verified.
pub struct Initialized {
    pub spool: Spool,
    pub launch: uuid::Uuid,
}
impl Drop for Initialized {
    fn drop(&mut self) {
        self.spool.disable_capture();
        let _ = self.spool.remove_launch(self.launch);
    }
}
pub fn init(root: PathBuf) -> io::Result<Initialized> {
    let mut spool = Spool::open(root)?;
    if let Some(socket) = std::env::var_os(REPORTER_SOCKET) {
        let launch = std::env::var("CRYSTAL_CRASH_LAUNCH")
            .ok()
            .and_then(|s| uuid::Uuid::parse_str(&s).ok())
            .ok_or_else(|| io::Error::other("missing crash launch identity"))?;
        #[cfg(unix)]
        unsafe {
            libc::umask(0o077);
        }
        let app_gone = watch_app()?;
        let mut server =
            minidumper::Server::with_name(minidumper::SocketName::Path(Path::new(&socket)))
                .map_err(|_| io::Error::other("native reporter unavailable"))?;
        let result = server.run(
            Box::new(Reporter {
                spool,
                launch,
                capture_lock: Mutex::new(None),
            }),
            &app_gone,
            // No limit on silence: the app has nothing to say until it crashes.
            None,
        );
        std::process::exit(if result.is_ok() { 0 } else { 1 });
    }
    let launch = uuid::Uuid::new_v4();
    spool.set_verified_owner(launch, None)?;
    spool.capture = Some(Arc::new(Capture::default()));
    Ok(Initialized { spool, launch })
}
