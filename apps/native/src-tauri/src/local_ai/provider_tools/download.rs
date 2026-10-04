use super::{
    catalog::Artifact,
    storage::{io_error, require_space},
    Progress,
};
use futures_util::StreamExt;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Write,
    path::Path,
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};

pub async fn download(
    artifact: &Artifact,
    destination: &Path,
    capacity: Option<u64>,
    stopped: &AtomicBool,
    notify: impl Fn(Progress),
) -> Result<(), String> {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(600))
        .build()
        .map_err(|_| "PROVIDER_DOWNLOAD_FAILED")?;
    let response = client
        .get(&artifact.url)
        .send()
        .await
        .map_err(|_| "PROVIDER_DOWNLOAD_FAILED")?;
    if response.status() != reqwest::StatusCode::OK
        || response
            .content_length()
            .is_some_and(|bytes| bytes != artifact.download_bytes)
    {
        return Err("PROVIDER_DOWNLOAD_FAILED".into());
    }
    let mut file = fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(destination)
        .map_err(io_error)?;
    let mut digest = Sha256::new();
    let mut received = 0u64;
    notify(Progress::Downloading {
        received_bytes: 0,
        total_bytes: artifact.download_bytes,
    });
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        if stopped.load(Ordering::Acquire) {
            return Err("PROVIDER_DOWNLOAD_INTERRUPTED".into());
        }
        let bytes = chunk.map_err(|_| "PROVIDER_DOWNLOAD_INTERRUPTED")?;
        received = received
            .checked_add(bytes.len() as u64)
            .ok_or("PROVIDER_INTEGRITY_FAILED")?;
        if received > artifact.download_bytes {
            return Err("PROVIDER_INTEGRITY_FAILED".into());
        }
        require_space(
            destination.parent().ok_or("PROVIDER_UNSAFE_STORAGE")?,
            bytes.len() as u64,
            capacity,
        )?;
        file.write_all(&bytes).map_err(io_error)?;
        digest.update(&bytes);
        notify(Progress::Downloading {
            received_bytes: received,
            total_bytes: artifact.download_bytes,
        });
    }
    file.sync_all().map_err(io_error)?;
    if received != artifact.download_bytes
        || format!("{:x}", digest.finalize()) != artifact.download_sha256
    {
        return Err("PROVIDER_INTEGRITY_FAILED".into());
    }
    Ok(())
}
