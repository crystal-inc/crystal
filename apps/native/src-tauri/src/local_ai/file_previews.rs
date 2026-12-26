#[cfg(target_os = "macos")]
use super::video_poster::first_frame;
#[cfg(not(target_os = "macos"))]
fn first_frame(_path: &Path) -> Option<Vec<u8>> {
    // AVFoundation thumbnails are optional. The original video still supports ranges.
    None
}
use crate::managed_downloads::disk::attachment_identity;
use std::{
    collections::{HashMap, VecDeque},
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::SystemTime,
};
use tauri::http::{Request, Response, StatusCode};

const MAX_RESPONSE_BYTES: u64 = 16 * 1024 * 1024;
const MAX_GRANTS: usize = 4096;
const MAX_POSTERS: usize = 32;
const MAX_POSTER_BYTES: usize = 16 * 1024 * 1024;

struct Poster {
    token: String,
    version: (u64, SystemTime),
    bytes: Vec<u8>,
}

#[derive(Clone)]
struct Grant {
    path: PathBuf,
    media_type: String,
    identity: (u64, u64),
}
impl Grant {
    fn open(&self) -> Result<File, StatusCode> {
        let file = open_original(&self.path)?;
        if attachment_identity(&file).ok() != Some(self.identity) {
            return Err(StatusCode::NOT_FOUND);
        }
        Ok(file)
    }
}
#[derive(Default)]
struct Registry {
    principal: Option<String>,
    epoch: u64,
    grants: HashMap<String, Grant>,
    // Owned by the account registry; invalidated by file version or principal retirement.
    // At most 32 first frames / 16 MiB; originals are never copied or persisted.
    posters: VecDeque<Poster>,
}

impl Registry {
    fn revoke(&mut self, path: &Path) {
        self.grants.retain(|_, grant| grant.path != path);
        self.posters
            .retain(|poster| self.grants.contains_key(&poster.token));
    }
}

/// Revocable account-owned references, not copies of file contents or process-wide asset grants.
pub struct FilePreviewState {
    registry: Mutex<Registry>,
    poster_slots: Arc<tokio::sync::Semaphore>,
}
impl Default for FilePreviewState {
    fn default() -> Self {
        Self {
            registry: Mutex::default(),
            poster_slots: Arc::new(tokio::sync::Semaphore::new(2)),
        }
    }
}

impl FilePreviewState {
    pub fn bind(&self, principal: Option<&str>) {
        let mut registry = self
            .registry
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if registry.principal.as_deref() != principal {
            registry.principal = principal.map(str::to_owned);
            registry.epoch = registry.epoch.wrapping_add(1);
            registry.grants.clear();
            registry.posters.clear();
        }
    }
    pub fn epoch(&self) -> Option<u64> {
        let registry = self.registry.lock().ok()?;
        registry.principal.as_ref().map(|_| registry.epoch)
    }
    pub fn revoke(&self, epoch: u64, path: &Path) {
        if let Ok(mut registry) = self.registry.lock() {
            if registry.epoch == epoch {
                registry.revoke(path);
            }
        }
    }
    pub fn grant(&self, epoch: u64, path: PathBuf, media_type: String) -> Option<String> {
        if media_type == "inode/directory" {
            return None;
        }
        let identity = attachment_identity(&open_original(&path).ok()?).ok()?;
        let mut registry = self.registry.lock().ok()?;
        if registry.epoch != epoch || registry.principal.is_none() {
            return None;
        }
        if let Some((token, grant)) = registry.grants.iter().find(|(_, grant)| grant.path == path) {
            if grant.media_type == media_type && grant.identity == identity {
                return Some(token.clone());
            }
            registry.revoke(&path);
        }
        if registry.grants.len() >= MAX_GRANTS {
            return None;
        }
        let token = uuid::Uuid::new_v4().to_string();
        registry.grants.insert(
            token.clone(),
            Grant {
                path,
                media_type,
                identity,
            },
        );
        Some(token)
    }
    pub fn respond(&self, request: Request<Vec<u8>>) -> Response<Vec<u8>> {
        let path = request.uri().path().trim_start_matches('/');
        let (token, poster) = path
            .strip_suffix("/poster")
            .map_or((path, false), |token| (token, true));
        let (epoch, grant) = match self.registry.lock().ok().and_then(|registry| {
            registry
                .grants
                .get(token)
                .cloned()
                .map(|grant| (registry.epoch, grant))
        }) {
            Some(value) => value,
            None => return empty(StatusCode::NOT_FOUND),
        };
        let response = if poster {
            self.read_poster(epoch, token, &grant, &request)
        } else {
            read_original(&grant, &request)
        }
        .unwrap_or_else(empty);
        if !self
            .registry
            .lock()
            .is_ok_and(|registry| registry.epoch == epoch && registry.grants.contains_key(token))
        {
            return empty(StatusCode::NOT_FOUND);
        }
        response
    }
    fn read_poster(
        &self,
        epoch: u64,
        token: &str,
        grant: &Grant,
        request: &Request<Vec<u8>>,
    ) -> Result<Response<Vec<u8>>, StatusCode> {
        if request.method() != "GET" && request.method() != "HEAD" {
            return Err(StatusCode::METHOD_NOT_ALLOWED);
        }
        if !grant.media_type.starts_with("video/") {
            return Err(StatusCode::NOT_FOUND);
        }
        let metadata = grant
            .open()?
            .metadata()
            .map_err(|_| StatusCode::NOT_FOUND)?;
        let version = (
            metadata.len(),
            metadata.modified().map_err(|_| StatusCode::NOT_FOUND)?,
        );
        let cached = self.registry.lock().ok().and_then(|registry| {
            registry
                .posters
                .iter()
                .find(|poster| poster.token == token && poster.version == version)
                .map(|poster| poster.bytes.clone())
        });
        let bytes = match cached {
            Some(bytes) => bytes,
            None => {
                let bytes = first_frame(&grant.path).ok_or(StatusCode::UNSUPPORTED_MEDIA_TYPE)?;
                let metadata = grant
                    .open()?
                    .metadata()
                    .map_err(|_| StatusCode::NOT_FOUND)?;
                if (
                    metadata.len(),
                    metadata.modified().map_err(|_| StatusCode::NOT_FOUND)?,
                ) != version
                {
                    return Err(StatusCode::NOT_FOUND);
                }
                let mut registry = self.registry.lock().map_err(|_| StatusCode::NOT_FOUND)?;
                if registry.epoch != epoch || !registry.grants.contains_key(token) {
                    return Err(StatusCode::NOT_FOUND);
                }
                if bytes.len() <= MAX_POSTER_BYTES {
                    registry.posters.retain(|poster| poster.token != token);
                    registry.posters.push_back(Poster {
                        token: token.to_owned(),
                        version,
                        bytes: bytes.clone(),
                    });
                    while registry.posters.len() > MAX_POSTERS
                        || registry
                            .posters
                            .iter()
                            .map(|poster| poster.bytes.len())
                            .sum::<usize>()
                            > MAX_POSTER_BYTES
                    {
                        registry.posters.pop_front();
                    }
                }
                bytes
            }
        };
        Response::builder()
            .status(StatusCode::OK)
            .header("Content-Type", "image/png")
            .header("Content-Length", bytes.len())
            .header("Cache-Control", "no-store")
            .header("X-Content-Type-Options", "nosniff")
            .header("Access-Control-Allow-Origin", "*")
            .body(if request.method() == "HEAD" {
                Vec::new()
            } else {
                bytes
            })
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
    }
}

fn empty(status: StatusCode) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header("Cache-Control", "no-store")
        .header("Access-Control-Allow-Origin", "*")
        .body(Vec::new())
        .unwrap()
}

fn read_original(
    grant: &Grant,
    request: &Request<Vec<u8>>,
) -> Result<Response<Vec<u8>>, StatusCode> {
    if request.method() != "GET" && request.method() != "HEAD" {
        return Err(StatusCode::METHOD_NOT_ALLOWED);
    }
    let mut file = grant.open()?;
    let metadata = file.metadata().map_err(|_| StatusCode::NOT_FOUND)?;
    let size = metadata.len();
    let range = request
        .headers()
        .get("Range")
        .map(|value| {
            value
                .to_str()
                .map_err(|_| StatusCode::RANGE_NOT_SATISFIABLE)
        })
        .transpose()?;
    let (start, end) = match range {
        Some(value) => byte_range(value, size).ok_or(StatusCode::RANGE_NOT_SATISFIABLE)?,
        None => {
            if size > MAX_RESPONSE_BYTES {
                return Err(StatusCode::PAYLOAD_TOO_LARGE);
            }
            (0, size.saturating_sub(1))
        }
    };
    let length = if size == 0 { 0 } else { end - start + 1 };
    let mut body = Vec::new();
    if request.method() == "GET" {
        file.seek(SeekFrom::Start(start))
            .map_err(|_| StatusCode::NOT_FOUND)?;
        file.take(length)
            .read_to_end(&mut body)
            .map_err(|_| StatusCode::NOT_FOUND)?;
        if body.len() as u64 != length {
            return Err(StatusCode::NOT_FOUND);
        }
    }
    let mut response = Response::builder()
        .status(if range.is_some() {
            StatusCode::PARTIAL_CONTENT
        } else {
            StatusCode::OK
        })
        .header("Content-Type", &grant.media_type)
        .header("Content-Length", length)
        .header("Accept-Ranges", "bytes")
        .header("Cache-Control", "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .header("Access-Control-Allow-Origin", "*");
    if range.is_some() {
        response = response.header("Content-Range", format!("bytes {start}-{end}/{size}"));
    }
    response
        .body(body)
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
}

fn open_original(path: &Path) -> Result<File, StatusCode> {
    let resolved = path.canonicalize().map_err(|_| StatusCode::NOT_FOUND)?;
    #[cfg(windows)]
    let (resolved, path) = (dunce::simplified(&resolved), dunce::simplified(path));
    if resolved != path {
        return Err(StatusCode::NOT_FOUND);
    }
    let file =
        crate::managed_downloads::disk::read_attachment(path).map_err(|_| StatusCode::NOT_FOUND)?;
    Ok(file)
}

fn byte_range(value: &str, size: u64) -> Option<(u64, u64)> {
    if size == 0 {
        return None;
    }
    let (start, end) = value.strip_prefix("bytes=")?.split_once('-')?;
    let (start, end) = if start.is_empty() {
        let suffix: u64 = end.parse().ok()?;
        if suffix == 0 {
            return None;
        }
        (size.saturating_sub(suffix), size - 1)
    } else {
        let start: u64 = start.parse().ok()?;
        (
            start,
            if end.is_empty() {
                size - 1
            } else {
                end.parse::<u64>().ok()?.min(size - 1)
            },
        )
    };
    if start >= size || end < start {
        return None;
    }
    Some((start, end.min(start.saturating_add(MAX_RESPONSE_BYTES - 1))))
}

pub fn register(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    use tauri::Manager;
    builder
        .manage(FilePreviewState::default())
        .register_asynchronous_uri_scheme_protocol("crystal-file", |context, request, responder| {
            let app = context.app_handle().clone();
            let trusted = context.webview_label() == "main";
            let poster_slots = app.state::<FilePreviewState>().poster_slots.clone();
            tauri::async_runtime::spawn(async move {
                // Poster decodes are bounded independently of original-video range requests.
                let _permit = if request.uri().path().ends_with("/poster") {
                    poster_slots.acquire_owned().await.ok()
                } else {
                    None
                };
                let _ = tauri::async_runtime::spawn_blocking(move || {
                    responder.respond(
                        if trusted
                            && app.get_webview_window("main").is_some_and(|webview| {
                                crate::browser::trusted_caller(webview.as_ref()).is_ok()
                            })
                        {
                            app.state::<FilePreviewState>().respond(request)
                        } else {
                            empty(StatusCode::FORBIDDEN)
                        },
                    );
                })
                .await;
            });
        })
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tauri::http::Request;

    #[test]
    #[cfg(target_os = "macos")]
    fn serves_first_frame_with_track_orientation_and_invalidates_modified_deleted_and_retired_posters(
    ) {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("clip.mp4");
        // Synthetic H.264: first frame red, following frames green, 90-degree track transform.
        fs::write(&path, include_bytes!("../../tests/fixtures/poster.mp4")).unwrap();
        let path = path.canonicalize().unwrap();
        let state = FilePreviewState::default();
        state.bind(Some("alice"));
        let token = state
            .grant(state.epoch().unwrap(), path.clone(), "video/mp4".into())
            .unwrap();
        let request = || {
            Request::builder()
                .uri(format!("crystal-file://localhost/{token}/poster"))
                .body(Vec::new())
                .unwrap()
        };
        let response = state.respond(request());
        assert_eq!(response.status(), 200);
        assert_eq!(response.headers()["Content-Type"], "image/png");
        assert_eq!(response.headers()["Cache-Control"], "no-store");
        objc2::rc::autoreleasepool(|_| {
            use objc2_app_kit::{NSBitmapImageRep, NSColorSpace};
            use objc2_foundation::NSData;
            let bitmap =
                NSBitmapImageRep::imageRepWithData(&NSData::with_bytes(response.body())).unwrap();
            assert_eq!((bitmap.pixelsWide(), bitmap.pixelsHigh()), (90, 160));
            let color = bitmap
                .colorAtX_y(45, 80)
                .unwrap()
                .colorUsingColorSpace(&NSColorSpace::sRGBColorSpace())
                .unwrap();
            // H.264 is lossy: distinguish the red first frame from the green later frames.
            assert!(color.redComponent() > 0.8);
            assert!(
                color.greenComponent() < 0.3,
                "decoded first-frame RGB: {}, {}, {}",
                color.redComponent(),
                color.greenComponent(),
                color.blueComponent()
            );
        });
        assert_eq!(state.respond(request()).body(), response.body());
        // A changed/unsupported source must never return a previously cached frame.
        fs::write(&path, b"not a movie").unwrap();
        assert_eq!(state.respond(request()).status(), 415);
        fs::remove_file(&path).unwrap();
        assert_eq!(state.respond(request()).status(), 404);
        state.bind(Some("bob"));
        assert_eq!(state.respond(request()).status(), 404);
        state.bind(Some("alice"));
        assert_eq!(state.respond(request()).status(), 404);
    }

    #[test]
    fn directory_context_cannot_mint_a_preview_token() {
        let directory = tempfile::tempdir().unwrap();
        let state = FilePreviewState::default();
        state.bind(Some("alice"));
        assert!(state
            .grant(
                state.epoch().unwrap(),
                directory.path().canonicalize().unwrap(),
                "inode/directory".into()
            )
            .is_none());
    }

    #[test]
    fn rejects_oversized_full_responses_but_serves_bounded_ranges() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("large.png");
        File::create(&path)
            .unwrap()
            .set_len(MAX_RESPONSE_BYTES + 1)
            .unwrap();
        let state = FilePreviewState::default();
        state.bind(Some("alice"));
        let token = state
            .grant(
                state.epoch().unwrap(),
                path.canonicalize().unwrap(),
                "image/png".into(),
            )
            .unwrap();
        let uri = format!("crystal-file://localhost/{token}");
        let full = state.respond(Request::builder().uri(&uri).body(Vec::new()).unwrap());
        assert_eq!(full.status(), 413);
        let range = state.respond(
            Request::builder()
                .uri(&uri)
                .header("Range", "bytes=0-3")
                .body(Vec::new())
                .unwrap(),
        );
        assert_eq!(range.status(), 206);
        assert_eq!(range.body(), &[0, 0, 0, 0]);
    }

    #[test]
    fn serves_ranges_from_the_original_and_revokes_on_account_change() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("movie.mp4");
        fs::write(&path, b"0123456789").unwrap();
        let path = path.canonicalize().unwrap();
        let state = FilePreviewState::default();
        state.bind(Some("alice"));
        let epoch = state.epoch().unwrap();
        let token = state
            .grant(epoch, path.clone(), "video/mp4".into())
            .unwrap();
        let request = || {
            Request::builder()
                .uri(format!("crystal-file://localhost/{token}"))
                .header("Range", "bytes=3-6")
                .body(Vec::new())
                .unwrap()
        };
        let response = state.respond(request());
        assert_eq!(response.status(), 206);
        assert_eq!(response.body(), b"3456");
        assert_eq!(response.headers()["Content-Range"], "bytes 3-6/10");
        fs::write(&path, b"abcdefghij").unwrap();
        assert_eq!(state.respond(request()).body(), b"defg");
        state.bind(Some("bob"));
        assert_eq!(state.respond(request()).status(), 404);
        assert!(state
            .grant(epoch, path.clone(), "video/mp4".into())
            .is_none());
        state.bind(Some("alice"));
        assert_eq!(state.respond(request()).status(), 404);
        let token = state
            .grant(state.epoch().unwrap(), path.clone(), "video/mp4".into())
            .unwrap();
        fs::remove_file(path).unwrap();
        assert_eq!(
            state
                .respond(
                    Request::builder()
                        .uri(format!("crystal-file://localhost/{token}"))
                        .body(Vec::new())
                        .unwrap()
                )
                .status(),
            404
        );
    }

    #[test]
    fn handles_suffix_ranges_head_and_invalid_ranges_without_panicking() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("image.png");
        fs::write(&path, b"0123456789").unwrap();
        let path = path.canonicalize().unwrap();
        let state = FilePreviewState::default();
        state.bind(Some("alice"));
        let token = state
            .grant(state.epoch().unwrap(), path, "image/png".into())
            .unwrap();
        let response = |method, range: &str| {
            state.respond(
                Request::builder()
                    .method(method)
                    .uri(format!("crystal-file://localhost/{token}"))
                    .header("Range", range)
                    .body(Vec::new())
                    .unwrap(),
            )
        };
        assert_eq!(response("GET", "bytes=-3").body(), b"789");
        assert_eq!(
            response("HEAD", "bytes=0-1").headers()["Content-Length"],
            "2"
        );
        assert!(response("HEAD", "bytes=0-1").body().is_empty());
        assert_eq!(response("GET", "bytes=99-").status(), 416);
        assert_eq!(response("GET", "bytes=0-1,4-5").status(), 416);
    }
}
