//! The parsers the Word and Excel previews run (WebAssembly from the Office viewer packages).
//!
//! The app does not ship them: the first preview of a kind asks for its parser, which is
//! downloaded once from the pinned CDN copy of the viewer version the app was built with, into a
//! per-user store shared by every Crystal desktop app on the device, and read from there afterwards, offline
//! too. Nothing is fetched at startup. The product names the file, its SHA-256 and its size, all
//! read from the installed package at build time; only that CDN's copies of the Office viewers
//! are accepted, and a file is handed out only when its digest matches.
//!
//! Layout: `<data>/<package>-<sha256>.wasm`, and while downloading `<data>/<package>-<sha256>`
//! with its resumable-download metadata beside it. Downloads share disk admission with the other
//! managed downloads, and are serialized across apps by a file lock. Installing a parser removes
//! the other versions of its package.
use crate::managed_downloads::{
    admission::Admission,
    disk::{io_error, read_file},
    locks, transfer, Source,
};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    sync::Arc,
};

const ORIGIN: &str = "https://cdn.jsdelivr.net/npm/@extend-ai/";
const PACKAGES: [&str; 2] = ["react-docx", "react-xlsx"];
const MAX_BYTES: u64 = 64 * 1024 * 1024;

/// The data root, shared by every Crystal app of this user.
pub fn root(data: PathBuf) -> PathBuf {
    // Keep the production namespace even for dev/E2E bundle identifiers.
    data.join("com.crystal.design/runtimes/document-preview")
}

#[derive(Clone, Debug, Deserialize)]
pub struct Runtime {
    url: String,
    sha256: String,
    bytes: u64,
}

impl Runtime {
    /// The viewer package the file belongs to, when the request names one this store keeps.
    fn package(&self) -> Result<&'static str, String> {
        let invalid = || "PREVIEW_RUNTIME_INVALID".to_owned();
        let rest = self.url.strip_prefix(ORIGIN).ok_or_else(invalid)?;
        let (name, rest) = rest.split_once('@').ok_or_else(invalid)?;
        let package = PACKAGES
            .into_iter()
            .find(|package| *package == name)
            .ok_or_else(invalid)?;
        let (version, path) = rest.split_once('/').ok_or_else(invalid)?;
        let file = path.strip_prefix("dist/").ok_or_else(invalid)?;
        let stem = file.strip_suffix(".wasm").ok_or_else(invalid)?;
        let valid = !version.is_empty()
            && version
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b".+-".contains(&byte))
            && !stem.is_empty()
            && stem
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
            && self.sha256.len() == 64
            && self
                .sha256
                .bytes()
                .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
            && (1..=MAX_BYTES).contains(&self.bytes);
        valid.then_some(package).ok_or_else(invalid)
    }

    fn source(&self) -> Source<'_> {
        Source {
            url: &self.url,
            version: &self.sha256,
            architecture: "wasm32",
            sha256: &self.sha256,
            bytes: self.bytes,
            installation_budget: 0,
        }
    }
}

pub struct PreviewRuntimes {
    data: PathBuf,
    admission: Arc<Admission>,
    /// Serializes installation in this process; the file lock extends it across apps.
    gate: tokio::sync::Mutex<()>,
}

impl PreviewRuntimes {
    pub fn new(data: PathBuf, admission: Arc<Admission>) -> Self {
        Self {
            data,
            admission,
            gate: Default::default(),
        }
    }

    /// The verified parser, downloading it first when the store does not hold it.
    pub async fn load(&self, runtime: &Runtime) -> Result<Vec<u8>, String> {
        let package = runtime.package()?;
        let name = format!("{package}-{}", runtime.sha256);
        let installed = self.data.join(format!("{name}.wasm"));
        // The lock protects corrupt-file removal as well as publication. A stale
        // reader must never delete a verified file another app just installed.
        let _gate = self.gate.lock().await;
        let data = self.data.clone();
        let lock_name = format!("install-{package}");
        let _lock =
            tauri::async_runtime::spawn_blocking(move || locks::exclusive(&data, &lock_name))
                .await
                .map_err(|_| "PREVIEW_RUNTIME_STORAGE_FAILED")??;
        if let Some(bytes) = read_verified(installed.clone(), runtime.sha256.clone()).await? {
            return Ok(bytes);
        }
        let partial = self.data.join(&name);
        let source = runtime.source();
        let stop = Arc::new(transfer::Stop::new());
        let reservation = self
            .admission
            .reserve(
                format!("preview-runtime-{package}"),
                transfer::remaining_bytes(&source, &partial),
                &self.data,
                &self.data,
                None,
                stop.clone(),
                false,
            )
            .await?;
        transfer::download(&source, &partial, None, &reservation, &stop, |_| {}).await?;
        drop(reservation);
        fs::rename(&partial, &installed).map_err(io_error)?;
        let _ = fs::remove_file(partial.with_extension("json"));
        remove_other_versions(&self.data, package, &name);
        read_verified(installed, runtime.sha256.clone())
            .await?
            .ok_or_else(|| "PREVIEW_RUNTIME_INTEGRITY_FAILED".to_owned())
    }
}

/// The file's bytes when its digest is the expected one; a file that does not match is removed.
async fn read_verified(path: PathBuf, sha256: String) -> Result<Option<Vec<u8>>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let file = match read_file(&path) {
            Ok(file) => file,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(io_error(error)),
        };
        let mut bytes = Vec::new();
        file.take(MAX_BYTES + 1)
            .read_to_end(&mut bytes)
            .map_err(io_error)?;
        if bytes.len() as u64 <= MAX_BYTES && hex::encode(Sha256::digest(&bytes)) == sha256 {
            return Ok(Some(bytes));
        }
        fs::remove_file(&path).map_err(io_error)?;
        Ok(None)
    })
    .await
    .map_err(|_| "PREVIEW_RUNTIME_STORAGE_FAILED".to_owned())?
}

/// Other versions of the package, installed or partly downloaded. Failures only keep files.
fn remove_other_versions(data: &Path, package: &str, keep: &str) {
    let Ok(entries) = fs::read_dir(data) else {
        return;
    };
    let prefix = format!("{package}-");
    for entry in entries.flatten() {
        let file = entry.file_name();
        let Some(file) = file.to_str() else { continue };
        if file.starts_with(&prefix) && !file.starts_with(keep) {
            let _ = fs::remove_file(entry.path());
        }
    }
}

#[tauri::command]
pub async fn preview_runtime_load(
    state: tauri::State<'_, PreviewRuntimes>,
    runtime: Runtime,
) -> Result<tauri::ipc::Response, String> {
    state.load(&runtime).await.map(tauri::ipc::Response::new)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn runtime(url: &str) -> Runtime {
        Runtime {
            url: url.into(),
            sha256: "a".repeat(64),
            bytes: 1024,
        }
    }

    #[test]
    fn accepts_only_the_office_viewers_pinned_cdn_files() {
        let docx =
            "https://cdn.jsdelivr.net/npm/@extend-ai/react-docx@0.15.5/dist/docx_wasm_bg.wasm";
        assert_eq!(runtime(docx).package(), Ok("react-docx"));
        let xlsx = "https://cdn.jsdelivr.net/npm/@extend-ai/react-xlsx@0.26.0/dist/duke_sheets_wasm_bg.wasm";
        assert_eq!(runtime(xlsx).package(), Ok("react-xlsx"));
        for url in [
            "https://cdn.jsdelivr.net/npm/@extend-ai/react-pptx@1.0.0/dist/pptx_wasm_bg.wasm",
            "https://cdn.jsdelivr.net/npm/@extend-ai/react-docx@latest/../x/dist/a.wasm",
            "https://cdn.jsdelivr.net/npm/@extend-ai/react-docx@0.15.5/dist/../a.wasm",
            "https://cdn.jsdelivr.net/npm/@extend-ai/react-docx@0.15.5/dist/a.js",
            "https://example.com/npm/@extend-ai/react-docx@0.15.5/dist/a.wasm",
            "http://cdn.jsdelivr.net/npm/@extend-ai/react-docx@0.15.5/dist/a.wasm",
        ] {
            assert!(runtime(url).package().is_err(), "{url}");
        }
        let mut bad = runtime(docx);
        bad.sha256 = "A".repeat(64);
        assert!(bad.package().is_err());
        let mut huge = runtime(docx);
        huge.bytes = MAX_BYTES + 1;
        assert!(huge.package().is_err());
    }

    #[test]
    fn keeps_only_the_installed_version_of_a_package() {
        let data = tempfile::tempdir().unwrap();
        for file in [
            "react-docx-old.wasm",
            "react-docx-old",
            "react-docx-old.json",
            "react-docx-new.wasm",
            "react-xlsx-old.wasm",
        ] {
            fs::write(data.path().join(file), b"").unwrap();
        }
        remove_other_versions(data.path(), "react-docx", "react-docx-new");
        let mut left: Vec<_> = fs::read_dir(data.path())
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect();
        left.sort();
        assert_eq!(left, ["react-docx-new.wasm", "react-xlsx-old.wasm"]);
    }

    #[tokio::test]
    async fn hands_out_only_a_file_with_the_expected_digest() {
        let data = tempfile::tempdir().unwrap();
        let path = data.path().join("react-docx-x.wasm");
        fs::write(&path, b"parser").unwrap();
        let digest = hex::encode(Sha256::digest(b"parser"));
        assert_eq!(
            read_verified(path.clone(), digest).await.unwrap(),
            Some(b"parser".to_vec())
        );
        assert_eq!(
            read_verified(path.clone(), "0".repeat(64)).await.unwrap(),
            None
        );
        assert!(!path.exists(), "a file that does not match is removed");
    }
}
