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
use sha2::{Digest, Sha256};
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
    let client = http_client()?;
    with_retries(stop, || {
        transfer(
            &client,
            source,
            destination,
            capacity,
            reservation,
            stop,
            &notify,
        )
    })
    .await
}

fn http_client() -> Result<reqwest::Client, String> {
    client_builder()
        .build()
        .map_err(|_| "PROVIDER_DOWNLOAD_FAILED".into())
}

fn client_builder() -> reqwest::ClientBuilder {
    let _ = rustls::crypto::ring::default_provider().install_default();
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        // A stalled connection (the network dropped mid-transfer) fails after this much silence
        // and the next attempt resumes from the bytes on disk. No limit on the whole transfer: a
        // slow link that keeps making progress must be able to finish a large download.
        .read_timeout(Duration::from_secs(30))
}

/// Whether a redirect hop may be followed: a secure page never hands the download to a
/// plaintext address. Plain http to http stays allowed (loopback test servers).
fn redirect_allowed(previous: &reqwest::Url, next: &reqwest::Url) -> bool {
    previous.scheme() != "https" || next.scheme() == "https"
}

/// The client for registry downloads, whose URLs come from a remote index and are followed
/// across redirects: it refuses an https -> http downgrade and follows at most nine redirects.
fn unpinned_client() -> Result<reqwest::Client, String> {
    client_builder()
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            let allowed = attempt
                .previous()
                .last()
                .is_none_or(|previous| redirect_allowed(previous, attempt.url()));
            if attempt.previous().len() >= 10 {
                attempt.error("too many redirects")
            } else if allowed {
                attempt.follow()
            } else {
                attempt.error("redirect leaves https")
            }
        }))
        .build()
        .map_err(|_| "PROVIDER_DOWNLOAD_FAILED".into())
}

/// Only transient transport/server errors retry. Disk, integrity and protocol
/// errors leave the connector with their concrete failure immediately.
async fn with_retries<T, Fut: Future<Output = Result<T, String>>>(
    stop: &Stop,
    mut attempt_transfer: impl FnMut() -> Fut,
) -> Result<T, String> {
    for attempt in 0..3 {
        match attempt_transfer().await {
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

/// A compressed body would make byte counts and digests describe different data.
fn is_identity_encoded(response: &reqwest::Response) -> bool {
    response
        .headers()
        .get(reqwest::header::CONTENT_ENCODING)
        .is_none_or(|v| v == "identity")
}

/// Network fragments can be tiny. Bound durable writes and IPC to one per MiB or second.
struct Pace {
    committed_bytes: u64,
    committed_at: Instant,
}
impl Pace {
    fn new(committed_bytes: u64) -> Self {
        Self {
            committed_bytes,
            committed_at: Instant::now(),
        }
    }
    fn due(&self, received_bytes: u64) -> bool {
        received_bytes - self.committed_bytes >= 1024 * 1024
            || self.committed_at.elapsed() >= Duration::from_secs(1)
    }
    fn commit(&mut self, received_bytes: u64) {
        self.committed_bytes = received_bytes;
        self.committed_at = Instant::now();
    }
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
    if !is_identity_encoded(&response) {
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
    let mut pace = Pace::new(partial.received_bytes);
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
            // The committed prefix is retained alongside each throttled notification.
            if pace.due(received_bytes) {
                partial.save(&file, &metadata_path)?;
                pace.commit(received_bytes);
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
    if partial.received_bytes != pace.committed_bytes {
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

/// An archive whose size and digest are not known in advance (the ACP registry publishes
/// neither reliably). `max_bytes` is a hard cap on what is accepted.
pub struct UnpinnedSource<'a> {
    pub url: &'a str,
    pub max_bytes: u64,
}

/// Unpacked archives and the download itself need room: five times the download, or this
/// much when the server states no length.
const UNKNOWN_LENGTH_RESERVATION: u64 = 512 * 1024 * 1024;

/// Streams `source` into `destination` (replacing it) and returns the SHA-256 of the bytes.
/// Retries like [`download`], never resumes, and removes the file when it fails.
///
/// A body without a `Content-Length` (close-delimited) cannot be told from a truncated one;
/// where the source publishes a digest, that digest is what vouches for integrity.
pub async fn download_unpinned(
    source: &UnpinnedSource<'_>,
    destination: &Path,
    capacity: Option<u64>,
    reservation: &Reservation,
    stop: &Stop,
    notify: &(dyn Fn(Progress) + Sync),
) -> Result<String, String> {
    let client = unpinned_client()?;
    with_retries(stop, || async {
        let result = transfer_unpinned(
            &client,
            source,
            destination,
            capacity,
            reservation,
            stop,
            notify,
        )
        .await;
        if result.is_err() {
            let _ = fs::remove_file(destination);
        }
        result
    })
    .await
}

async fn transfer_unpinned(
    client: &reqwest::Client,
    source: &UnpinnedSource<'_>,
    destination: &Path,
    capacity: Option<u64>,
    reservation: &Reservation,
    stop: &Stop,
    notify: &(dyn Fn(Progress) + Sync),
) -> Result<String, String> {
    let response = stop
        .run(
            client
                .get(source.url)
                .header(reqwest::header::ACCEPT_ENCODING, "identity")
                .send(),
        )
        .await?
        .map_err(|error| {
            // A refused redirect is a rule of the response, not a transient failure.
            if error.is_redirect() {
                "PROVIDER_DOWNLOAD_RESPONSE_INVALID"
            } else {
                "PROVIDER_DOWNLOAD_FAILED"
            }
        })?;
    if response.status().is_server_error()
        || response.status() == reqwest::StatusCode::TOO_MANY_REQUESTS
    {
        return Err("PROVIDER_DOWNLOAD_FAILED".into());
    }
    let length = response.content_length();
    if response.status() != reqwest::StatusCode::OK
        || !is_identity_encoded(&response)
        || length.is_some_and(|n| n > source.max_bytes)
    {
        return Err("PROVIDER_DOWNLOAD_RESPONSE_INVALID".into());
    }
    if fs::symlink_metadata(destination).is_ok_and(|m| !m.is_file()) {
        return Err("PROVIDER_UNSAFE_STORAGE".into());
    }
    // The safety cap is not a download size. Report stages when there is no denominator.
    let total = length.filter(|bytes| *bytes > 0);
    let mut file = reservation.reset(
        length.map_or(UNKNOWN_LENGTH_RESERVATION, |n| n.saturating_mul(5)),
        || {
            fs::OpenOptions::new()
                .custom_flags(libc::O_NOFOLLOW)
                .mode(0o600)
                .create(true)
                .write(true)
                .truncate(true)
                .open(destination)
                .map_err(io_error)
        },
    )?;
    let report_bytes = |received_bytes| {
        if let Some(total_bytes) = total {
            notify(Progress::Downloading {
                received_bytes,
                total_bytes,
            });
        }
    };
    if total.is_none() {
        notify(Progress::Installing);
    }
    report_bytes(0);
    let mut digest = Sha256::new();
    let mut received_bytes = 0u64;
    let mut pace = Pace::new(0);
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stop.run(stream.next()).await? {
        let bytes = chunk.map_err(|_| "PROVIDER_DOWNLOAD_FAILED")?;
        received_bytes = received_bytes
            .checked_add(bytes.len() as u64)
            .filter(|received| *received <= source.max_bytes)
            .ok_or("PROVIDER_DOWNLOAD_RESPONSE_INVALID")?;
        require_space(
            destination.parent().ok_or("PROVIDER_UNSAFE_STORAGE")?,
            bytes.len() as u64,
            capacity,
        )?;
        reservation.consume(bytes.len() as u64, || {
            file.write_all(&bytes).map_err(io_error)
        })?;
        digest.update(&bytes);
        if pace.due(received_bytes) {
            pace.commit(received_bytes);
            report_bytes(received_bytes);
        }
    }
    if length.is_some_and(|n| n != received_bytes) {
        return Err("PROVIDER_DOWNLOAD_FAILED".into());
    }
    file.sync_all().map_err(io_error)?;
    report_bytes(received_bytes);
    Ok(hex::encode(digest.finalize()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::local_ai::downloads::admission::Admission;
    use sha2::{Digest, Sha256};
    use std::net::TcpListener;
    use std::sync::{Arc, Mutex};

    /// Serves one response. `length` of `None` sends the body chunked.
    fn serve(body: Vec<u8>, length: Option<usize>) -> (String, std::thread::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!(
            "http://{}/archive?channel=stable",
            listener.local_addr().unwrap()
        );
        let server = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            crate::test_support::http::read_request_head(&mut socket).expect("request head");
            let _ = match length {
                Some(length) => write!(
                    socket,
                    "HTTP/1.1 200 OK\r\nContent-Length: {length}\r\nConnection: close\r\n\r\n"
                ),
                None => write!(
                    socket,
                    "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n"
                ),
            };
            for chunk in body.chunks(7) {
                let framed = if length.is_some() {
                    chunk.to_vec()
                } else {
                    let mut framed = format!("{:x}\r\n", chunk.len()).into_bytes();
                    framed.extend_from_slice(chunk);
                    framed.extend_from_slice(b"\r\n");
                    framed
                };
                if socket.write_all(&framed).is_err() {
                    return;
                }
            }
            if length.is_none() {
                let _ = socket.write_all(b"0\r\n\r\n");
            }
        });
        (url, server)
    }

    async fn fetch(
        url: &str,
        max_bytes: u64,
        directory: &Path,
        events: &Mutex<Vec<Progress>>,
    ) -> Result<String, String> {
        let admission = Arc::new(Admission::default());
        let stop = Arc::new(Stop::new());
        let reservation = admission
            .reserve(
                "agent".into(),
                0,
                directory,
                directory,
                Some(u64::MAX),
                stop.clone(),
                false,
            )
            .await?;
        download_unpinned(
            &UnpinnedSource { url, max_bytes },
            &directory.join("archive"),
            Some(u64::MAX),
            &reservation,
            &stop,
            &|event| events.lock().unwrap().push(event),
        )
        .await
    }

    #[test]
    fn redirects_never_leave_https_for_plaintext() {
        let url = |value: &str| reqwest::Url::parse(value).unwrap();
        for (previous, next, allowed) in [
            ("https://a.example/x", "https://b.example/y", true),
            ("https://a.example/x", "http://b.example/y", false),
            ("http://127.0.0.1/x", "http://127.0.0.1/y", true),
            ("http://127.0.0.1/x", "https://b.example/y", true),
        ] {
            assert_eq!(
                redirect_allowed(&url(previous), &url(next)),
                allowed,
                "{previous} -> {next}"
            );
        }
    }

    #[tokio::test]
    async fn downloads_without_a_known_size_and_returns_the_digest() {
        let directory = tempfile::tempdir().unwrap();
        let body: Vec<u8> = (0..5000u32).map(|n| (n % 251) as u8).collect();
        let (url, server) = serve(body.clone(), None);
        let events = Mutex::new(Vec::new());
        let digest = fetch(&url, 1 << 20, directory.path(), &events)
            .await
            .unwrap();
        server.join().unwrap();
        assert_eq!(digest, hex::encode(Sha256::digest(&body)));
        assert_eq!(fs::read(directory.path().join("archive")).unwrap(), body);
        let events = events.lock().unwrap();
        assert!(matches!(events.as_slice(), [Progress::Installing]));

        let (url, server) = serve(body.clone(), Some(body.len()));
        let events = Mutex::new(Vec::new());
        fetch(&url, 1 << 20, directory.path(), &events)
            .await
            .unwrap();
        server.join().unwrap();
        assert!(matches!(
            events.lock().unwrap().first(),
            Some(Progress::Downloading { total_bytes, .. }) if *total_bytes == body.len() as u64
        ));

        // A declared length over the cap is refused and nothing is left on disk.
        let (url, server) = serve(vec![1; 100], Some(100));
        let error = fetch(&url, 10, directory.path(), &Mutex::new(Vec::new()))
            .await
            .unwrap_err();
        server.join().unwrap();
        assert_eq!(error, "PROVIDER_DOWNLOAD_RESPONSE_INVALID");
        assert!(!directory.path().join("archive").exists());

        // An undeclared length is cut off at the cap and the partial file is removed.
        let (url, server) = serve(vec![1; 100], None);
        let error = fetch(&url, 10, directory.path(), &Mutex::new(Vec::new()))
            .await
            .unwrap_err();
        server.join().unwrap();
        assert_eq!(error, "PROVIDER_DOWNLOAD_RESPONSE_INVALID");
        assert!(!directory.path().join("archive").exists());
    }
}
