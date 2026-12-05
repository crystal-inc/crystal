use super::{
    admission::Reservation,
    disk::{file_digest, io_error, require_space},
    Progress, Source,
};
use futures_util::{
    future::{select, Either},
    StreamExt,
};
use serde::{Deserialize, Serialize};
use std::os::unix::fs::OpenOptionsExt;
use std::{
    fs,
    future::Future,
    io::{Read, Write},
    path::Path,
    time::{Duration, Instant},
};

/// A watch value interrupts response headers, body reads and retry delays.
/// Dropping the raced reqwest future closes its transport immediately.
pub struct Stop(tokio::sync::watch::Sender<bool>);
impl Stop {
    pub fn new() -> Self {
        Self(tokio::sync::watch::channel(false).0)
    }
    pub fn stop(&self) {
        self.0.send_replace(true);
    }
    pub fn stopped(&self) -> bool {
        *self.0.borrow()
    }
    pub async fn run<T>(&self, future: impl Future<Output = T>) -> Result<T, String> {
        let mut receiver = self.0.subscribe();
        let cancellation = async move {
            if !*receiver.borrow_and_update() {
                let _ = receiver.changed().await;
            }
        };
        match select(Box::pin(future), Box::pin(cancellation)).await {
            Either::Left((value, _)) if !self.stopped() => Ok(value),
            _ => Err("PROVIDER_DOWNLOAD_INTERRUPTED".into()),
        }
    }
}

#[derive(Deserialize, Serialize)]
struct Partial {
    url: String,
    version: String,
    architecture: String,
    sha256: String,
    total_bytes: u64,
    received_bytes: u64,
    etag: Option<String>,
}
impl Partial {
    fn new(source: &Source<'_>, etag: Option<String>) -> Self {
        Self {
            url: source.url.to_owned(),
            version: source.version.to_owned(),
            architecture: source.architecture.to_owned(),
            sha256: source.sha256.to_owned(),
            total_bytes: source.bytes,
            received_bytes: 0,
            etag,
        }
    }
    fn matches(&self, source: &Source<'_>) -> bool {
        self.url == source.url
            && self.version == source.version
            && self.architecture == source.architecture
            && self.sha256 == source.sha256
            && self.total_bytes == source.bytes
    }
    fn save(&self, data: &fs::File, path: &Path) -> Result<(), String> {
        // Commit metadata only after its prefix is durable.
        data.sync_all().map_err(io_error)?;
        let mut file = atomic_write_file::AtomicWriteFile::open(path).map_err(io_error)?;
        file.write_all(&serde_json::to_vec(self).map_err(|_| "PROVIDER_STORAGE_FAILED")?)
            .map_err(io_error)?;
        file.commit().map_err(io_error)
    }
}
fn strong_etag(response: &reqwest::Response) -> Option<String> {
    response
        .headers()
        .get(reqwest::header::ETAG)?
        .to_str()
        .ok()
        .filter(|s| s.starts_with('"') && s.ends_with('"'))
        .map(str::to_owned)
}
fn checkpoint(source: &Source<'_>, destination: &Path) -> Option<Partial> {
    let file = fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW)
        .open(destination.with_extension("json"))
        .ok()?;
    if !file.metadata().ok()?.is_file() || file.metadata().ok()?.len() > 16 * 1024 {
        return None;
    }
    let mut bytes = Vec::new();
    file.take(16 * 1024).read_to_end(&mut bytes).ok()?;
    let partial: Partial = serde_json::from_slice(&bytes).ok()?;
    let metadata = fs::symlink_metadata(destination).ok()?;
    (metadata.is_file()
        && metadata.len() >= partial.received_bytes
        && metadata.len() <= source.bytes
        && partial.received_bytes <= source.bytes
        && partial.matches(source))
    .then_some(partial)
}

pub fn remaining_bytes(source: &Source<'_>, path: &Path) -> u64 {
    let reusable = checkpoint(source, path)
        .filter(|partial| {
            partial.received_bytes == source.bytes
                || partial
                    .etag
                    .as_ref()
                    .is_some_and(|etag| etag.starts_with('"') && etag.ends_with('"'))
        })
        .map_or(0, |partial| partial.received_bytes);
    source.bytes.saturating_sub(reusable)
}

pub async fn download(
    source: &Source<'_>,
    destination: &Path,
    capacity: Option<u64>,
    reservation: &Reservation,
    stop: &Stop,
    notify: impl Fn(Progress),
) -> Result<(), String> {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        // A stalled connection (the network dropped mid-transfer) fails after this much silence
        // and the next attempt resumes from the bytes on disk. No limit on the whole transfer: a
        // slow link that keeps making progress must be able to finish a large download.
        .read_timeout(Duration::from_secs(30))
        .build()
        .map_err(|_| "PROVIDER_DOWNLOAD_FAILED")?;
    // Only transient transport/server errors retry. Disk, integrity and protocol
    // errors leave the connector with their concrete failure immediately.
    for attempt in 0..3 {
        match transfer(
            &client,
            source,
            destination,
            capacity,
            reservation,
            stop,
            &notify,
        )
        .await
        {
            Err(error) if error == "PROVIDER_DOWNLOAD_FAILED" && attempt < 2 => {
                stop.run(tokio::time::sleep(Duration::from_millis(
                    200 * (attempt + 1),
                )))
                .await?;
            }
            result => return result,
        }
    }
    unreachable!()
}
async fn transfer(
    client: &reqwest::Client,
    source: &Source<'_>,
    destination: &Path,
    capacity: Option<u64>,
    reservation: &Reservation,
    stop: &Stop,
    notify: &impl Fn(Progress),
) -> Result<(), String> {
    let metadata_path = destination.with_extension("json");
    let mut partial = checkpoint(source, destination);
    if partial
        .as_ref()
        .is_some_and(|p| p.received_bytes == source.bytes)
    {
        notify(Progress::Verifying);
        if digest(destination).await? == source.sha256 {
            return Ok(());
        }
        partial = None;
    }
    let offset = partial
        .as_ref()
        .filter(|p| p.etag.is_some())
        .map_or(0, |p| p.received_bytes);
    let mut request = client
        .get(source.url)
        .header(reqwest::header::ACCEPT_ENCODING, "identity");
    if offset > 0 {
        request = request
            .header(reqwest::header::RANGE, format!("bytes={offset}-"))
            .header(
                reqwest::header::IF_RANGE,
                partial.as_ref().unwrap().etag.as_ref().unwrap(),
            );
    }
    let mut response = stop
        .run(request.send())
        .await?
        .map_err(|_| "PROVIDER_DOWNLOAD_FAILED")?;
    let exact_range = format!("bytes {offset}-{}/{}", source.bytes - 1, source.bytes);
    let resume = offset > 0
        && response.status() == reqwest::StatusCode::PARTIAL_CONTENT
        && strong_etag(&response) == partial.as_ref().unwrap().etag
        && response
            .headers()
            .get(reqwest::header::CONTENT_RANGE)
            .and_then(|v| v.to_str().ok())
            == Some(exact_range.as_str())
        && response.content_length() == Some(source.bytes - offset);
    if !resume && offset > 0 && response.status() != reqwest::StatusCode::OK {
        // A mismatched range is never appended, even if its body looks plausible.
        response = stop
            .run(
                client
                    .get(source.url)
                    .header(reqwest::header::ACCEPT_ENCODING, "identity")
                    .send(),
            )
            .await?
            .map_err(|_| "PROVIDER_DOWNLOAD_FAILED")?;
    }
    if response.status().is_server_error()
        || response.status() == reqwest::StatusCode::TOO_MANY_REQUESTS
    {
        return Err("PROVIDER_DOWNLOAD_FAILED".into());
    }
    if !resume
        && (response.status() != reqwest::StatusCode::OK
            || response.content_length().is_some_and(|n| n != source.bytes))
    {
        return Err("PROVIDER_DOWNLOAD_RESPONSE_INVALID".into());
    }
    if response
        .headers()
        .get(reqwest::header::CONTENT_ENCODING)
        .is_some_and(|v| v != "identity")
    {
        return Err("PROVIDER_DOWNLOAD_RESPONSE_INVALID".into());
    }
    let mut partial = if resume {
        partial.unwrap()
    } else {
        Partial::new(source, strong_etag(&response))
    };
    if fs::symlink_metadata(destination).is_ok_and(|m| !m.is_file()) {
        return Err("PROVIDER_UNSAFE_STORAGE".into());
    }
    let mut file = reservation.reset(
        source
            .bytes
            .saturating_sub(partial.received_bytes)
            .saturating_add(source.installation_budget),
        || {
            let file = fs::OpenOptions::new()
                .custom_flags(libc::O_NOFOLLOW)
                .mode(0o600)
                .create(true)
                .write(true)
                .truncate(!resume)
                .append(resume)
                .open(destination)
                .map_err(io_error)?;
            if resume {
                // Discard a crash's uncommitted tail before appending a range.
                file.set_len(partial.received_bytes).map_err(io_error)?;
            }
            Ok(file)
        },
    )?;
    partial.save(&file, &metadata_path)?;
    notify(Progress::Downloading {
        received_bytes: partial.received_bytes,
        total_bytes: source.bytes,
    });
    let mut committed_bytes = partial.received_bytes;
    let mut committed_at = Instant::now();
    let mut stream = response.bytes_stream();
    let result = async {
        while let Some(chunk) = stop.run(stream.next()).await? {
            let bytes = chunk.map_err(|_| "PROVIDER_DOWNLOAD_FAILED")?;
            let received_bytes = partial
                .received_bytes
                .checked_add(bytes.len() as u64)
                .filter(|received| *received <= source.bytes)
                .ok_or("PROVIDER_INTEGRITY_FAILED")?;
            require_space(
                destination.parent().ok_or("PROVIDER_UNSAFE_STORAGE")?,
                bytes.len() as u64,
                capacity,
            )?;
            reservation.consume(bytes.len() as u64, || {
                file.write_all(&bytes).map_err(io_error)
            })?;
            partial.received_bytes = received_bytes;
            // Network fragments can be tiny. Bound durable writes and IPC to
            // one per MiB or second, while retaining the committed prefix.
            if received_bytes - committed_bytes >= 1024 * 1024
                || committed_at.elapsed() >= Duration::from_secs(1)
            {
                partial.save(&file, &metadata_path)?;
                committed_bytes = received_bytes;
                committed_at = Instant::now();
                notify(Progress::Downloading {
                    received_bytes,
                    total_bytes: source.bytes,
                });
            }
        }
        if partial.received_bytes != source.bytes {
            return Err("PROVIDER_DOWNLOAD_FAILED".into());
        }
        Ok::<(), String>(())
    }
    .await;
    // Normal shutdown and transport errors also preserve the latest prefix.
    // Abrupt termination may leave a tail; the next request truncates it.
    if partial.received_bytes != committed_bytes {
        partial.save(&file, &metadata_path)?;
        notify(Progress::Downloading {
            received_bytes: partial.received_bytes,
            total_bytes: source.bytes,
        });
    }
    result?;
    notify(Progress::Verifying);
    if digest(destination).await? != source.sha256 {
        fs::remove_file(destination).map_err(io_error)?;
        fs::remove_file(metadata_path).map_err(io_error)?;
        return Err("PROVIDER_INTEGRITY_FAILED".into());
    }
    Ok(())
}

async fn digest(path: &Path) -> Result<String, String> {
    let path = path.to_owned();
    tauri::async_runtime::spawn_blocking(move || file_digest(&path))
        .await
        .map_err(|_| "PROVIDER_VERIFICATION_FAILED")?
}
