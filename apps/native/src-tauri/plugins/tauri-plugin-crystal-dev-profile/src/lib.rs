use std::{
    fs::{self, File, OpenOptions},
    io::{self, BufWriter, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::{SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use tauri::{
    plugin::{Builder, TauriPlugin},
    AppHandle, Manager, Runtime, State,
};

static SESSION_COUNTER: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProfileRecordingStart {
    started_at_unix_ms: u64,
    platform: String,
    build: String,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProfileRecordingStop {
    finished_at_unix_ms: u64,
    seq: u64,
    react_commit_count: u64,
    render_frame_count: u64,
    dropped_count: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ProfileRecordingSession {
    session_id: String,
    path: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ProfileWriterCommandError {
    code: &'static str,
    message: String,
}

impl ProfileWriterCommandError {
    fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }

    fn io(context: &str, error: io::Error) -> Self {
        Self::new("profile-io", format!("{context}: {error}"))
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SessionStartRecord<'a> {
    v: u8,
    kind: &'static str,
    session_id: &'a str,
    seq: u64,
    started_at_unix_ms: u64,
    platform: &'a str,
    build: &'a str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SessionStopRecord<'a> {
    v: u8,
    kind: &'static str,
    session_id: &'a str,
    seq: u64,
    finished_at_unix_ms: u64,
    react_commit_count: u64,
    render_frame_count: u64,
    dropped_count: u64,
}

struct ActiveSession {
    session_id: String,
    path: PathBuf,
    writer: BufWriter<File>,
}

struct PendingAppend {
    bytes: Vec<u8>,
    consumed: usize,
}

#[derive(Default)]
struct ProfileWriter {
    active: Option<ActiveSession>,
    pending_append: Option<PendingAppend>,
    finalization_buffered: bool,
}

#[derive(Default)]
struct ProfileWriterState {
    writer: Arc<Mutex<ProfileWriter>>,
}

fn unix_ms() -> io::Result<u64> {
    let duration = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(io::Error::other)?;
    Ok(duration.as_millis().try_into().unwrap_or(u64::MAX))
}

fn write_json_line(writer: &mut BufWriter<File>, value: &impl Serialize) -> io::Result<()> {
    serde_json::to_writer(&mut *writer, value).map_err(io::Error::other)?;
    writer.write_all(b"\n")
}

impl ProfileWriter {
    fn begin(
        &mut self,
        directory: &Path,
        start: ProfileRecordingStart,
    ) -> io::Result<ProfileRecordingSession> {
        self.begin_at(directory, start, unix_ms()?)
    }

    fn begin_at(
        &mut self,
        directory: &Path,
        start: ProfileRecordingStart,
        base_unix_ms: u64,
    ) -> io::Result<ProfileRecordingSession> {
        self.close_abandoned()?;
        fs::create_dir_all(directory)?;

        let (path, file, filename_unix_ms) = (0..10_000_u64)
            .find_map(|offset| {
                let filename_unix_ms = base_unix_ms.saturating_add(offset);
                let path = directory.join(format!(
                    "crystal-profile-{filename_unix_ms}.ndjson"
                ));
                match OpenOptions::new().write(true).create_new(true).open(&path) {
                    Ok(file) => Some(Ok((path, file, filename_unix_ms))),
                    Err(error) if error.kind() == io::ErrorKind::AlreadyExists => None,
                    Err(error) => Some(Err(error)),
                }
            })
            .transpose()?
            .ok_or_else(|| {
                io::Error::new(
                    io::ErrorKind::AlreadyExists,
                    "unable to allocate a unique profile filename",
                )
            })?;

        let counter = SESSION_COUNTER.fetch_add(1, Ordering::Relaxed);
        let session_id = format!("profile-{filename_unix_ms}-{counter}");
        let mut writer = BufWriter::new(file);
        write_json_line(
            &mut writer,
            &SessionStartRecord {
                v: 1,
                kind: "session-start",
                session_id: &session_id,
                seq: 0,
                started_at_unix_ms: start.started_at_unix_ms,
                platform: &start.platform,
                build: &start.build,
            },
        )?;
        writer.flush()?;

        let session = ProfileRecordingSession {
            session_id: session_id.clone(),
            path: path.to_string_lossy().into_owned(),
        };
        self.active = Some(ActiveSession {
            session_id,
            path,
            writer,
        });
        Ok(session)
    }

    fn append(&mut self, session_id: &str, ndjson: &str) -> io::Result<()> {
        self.active_mut(session_id)?;
        if self.finalization_buffered {
            return Err(io::Error::new(
                io::ErrorKind::BrokenPipe,
                "profile recording is already finishing",
            ));
        }

        match self.pending_append.as_ref() {
            Some(pending) if pending.bytes != ndjson.as_bytes() => {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidInput,
                    "a different profile batch is already pending",
                ));
            }
            Some(_) => {}
            None => {
                self.pending_append = Some(PendingAppend {
                    bytes: ndjson.as_bytes().to_vec(),
                    consumed: 0,
                });
            }
        }

        let active = self.active.as_mut().expect("validated active session");
        let pending = self
            .pending_append
            .as_mut()
            .expect("installed pending append");
        write_pending_append(&mut active.writer, pending)?;
        self.pending_append = None;
        Ok(())
    }

    fn finish(&mut self, session_id: &str, stop: ProfileRecordingStop) -> io::Result<String> {
        self.active_mut(session_id)?;
        if self.pending_append.is_some() {
            return Err(io::Error::new(
                io::ErrorKind::WouldBlock,
                "profile batch must finish before session finalization",
            ));
        }
        let stop_record = SessionStopRecord {
            v: 1,
            kind: "session-stop",
            session_id,
            seq: stop.seq.saturating_add(1),
            finished_at_unix_ms: stop.finished_at_unix_ms,
            react_commit_count: stop.react_commit_count,
            render_frame_count: stop.render_frame_count,
            dropped_count: stop.dropped_count,
        };
        let mut stop_line = serde_json::to_vec(&stop_record).map_err(io::Error::other)?;
        stop_line.push(b'\n');

        if !self.finalization_buffered {
            self.active_mut(session_id)?.writer.write_all(&stop_line)?;
            self.finalization_buffered = true;
        }
        self.active_mut(session_id)?.writer.flush()?;

        let active = self.active.take().expect("flushed active session");
        self.finalization_buffered = false;
        Ok(active.path.to_string_lossy().into_owned())
    }

    fn active_mut(&mut self, session_id: &str) -> io::Result<&mut ActiveSession> {
        match self.active.as_mut() {
            Some(active) if active.session_id == session_id => Ok(active),
            Some(_) => Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "stale profile recording session",
            )),
            None => Err(io::Error::new(
                io::ErrorKind::NotFound,
                "no active profile recording session",
            )),
        }
    }

    fn close_abandoned(&mut self) -> io::Result<()> {
        if let Some(active) = self.active.as_mut() {
            if let Some(pending) = self.pending_append.as_mut() {
                // A prior append may have been accepted only in part before its
                // command reply failed. Complete those exact retained bytes
                // before replacing the session; dropping the remainder could
                // leave a truncated final NDJSON line in the abandoned file.
                write_pending_append(&mut active.writer, pending)?;
            } else {
                active.writer.flush()?;
            }
        }
        self.active.take();
        self.pending_append = None;
        self.finalization_buffered = false;
        Ok(())
    }
}

fn write_pending_append(
    writer: &mut impl Write,
    pending: &mut PendingAppend,
) -> io::Result<()> {
    // Complete any BufWriter flush that failed after accepting bytes during the
    // previous command attempt before handing it bytes from a later offset.
    writer.flush()?;
    while pending.consumed < pending.bytes.len() {
        let written = writer.write(&pending.bytes[pending.consumed..])?;
        if written == 0 {
            return Err(io::Error::new(
                io::ErrorKind::WriteZero,
                "failed to make progress writing profile batch",
            ));
        }
        pending.consumed += written;
        // Persist each acknowledged slice before attempting the next one. If
        // this fails, the retained offset and BufWriter buffer make retry
        // resume instead of replaying an already accepted prefix.
        writer.flush()?;
    }
    Ok(())
}

fn lock_writer(
    writer: &Arc<Mutex<ProfileWriter>>,
) -> Result<std::sync::MutexGuard<'_, ProfileWriter>, ProfileWriterCommandError> {
    writer
        .lock()
        .map_err(|_| {
            ProfileWriterCommandError::new(
                "profile-state",
                "profile writer state is unavailable",
            )
        })
}

fn validate_active_session(
    writer: &ProfileWriter,
    session_id: &str,
) -> Result<(), ProfileWriterCommandError> {
    match writer.active.as_ref() {
        Some(active) if active.session_id == session_id => Ok(()),
        Some(_) => Err(ProfileWriterCommandError::new(
            "stale-session",
            "stale profile recording session",
        )),
        None => Err(ProfileWriterCommandError::new(
            "no-active-session",
            "no active profile recording session",
        )),
    }
}

fn fallback_directory<R: Runtime>(
    app: &AppHandle<R>,
) -> Result<PathBuf, ProfileWriterCommandError> {
    app.path()
        .app_log_dir()
        .map(|directory| directory.join("profiles"))
        .map_err(|error| {
            ProfileWriterCommandError::new(
                "profile-path",
                format!("profile fallback directory is unavailable: {error}"),
            )
        })
}

#[tauri::command]
async fn begin<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, ProfileWriterState>,
    start: ProfileRecordingStart,
) -> Result<ProfileRecordingSession, ProfileWriterCommandError> {
    let downloads = app.path().download_dir().ok();
    // Resolve the fallback eagerly while the AppHandle is available, but do
    // not require it unless Downloads is unavailable or unwritable. A broken
    // app-log path must not prevent a perfectly valid Downloads capture.
    let fallback = fallback_directory(&app);
    let writer = Arc::clone(&state.writer);

    tauri::async_runtime::spawn_blocking(move || {
        let mut writer = lock_writer(&writer)?;
        if let Some(downloads) = downloads {
            match writer.begin(&downloads, start.clone()) {
                Ok(session) => return Ok(session),
                Err(_downloads_error) => {}
            }
        }
        let fallback = fallback?;
        writer
            .begin(&fallback, start)
            .map_err(|error| {
                ProfileWriterCommandError::io(
                    "failed to create profile recording",
                    error,
                )
            })
    })
    .await
    .map_err(|_| {
        ProfileWriterCommandError::new(
            "profile-task",
            "profile writer task failed",
        )
    })?
}

#[tauri::command]
async fn append(
    state: State<'_, ProfileWriterState>,
    session_id: String,
    ndjson: String,
) -> Result<(), ProfileWriterCommandError> {
    let writer = Arc::clone(&state.writer);
    tauri::async_runtime::spawn_blocking(move || {
        let mut writer = lock_writer(&writer)?;
        validate_active_session(&writer, &session_id)?;
        writer
            .append(&session_id, &ndjson)
            .map_err(|error| {
                ProfileWriterCommandError::io(
                    "failed to append profile recording",
                    error,
                )
            })
    })
    .await
    .map_err(|_| {
        ProfileWriterCommandError::new(
            "profile-task",
            "profile writer task failed",
        )
    })?
}

#[tauri::command]
async fn finish(
    state: State<'_, ProfileWriterState>,
    session_id: String,
    stop: ProfileRecordingStop,
) -> Result<String, ProfileWriterCommandError> {
    let writer = Arc::clone(&state.writer);
    tauri::async_runtime::spawn_blocking(move || {
        let mut writer = lock_writer(&writer)?;
        validate_active_session(&writer, &session_id)?;
        writer
            .finish(&session_id, stop)
            .map_err(|error| {
                ProfileWriterCommandError::io(
                    "failed to finish profile recording",
                    error,
                )
            })
    })
    .await
    .map_err(|_| {
        ProfileWriterCommandError::new(
            "profile-task",
            "profile writer task failed",
        )
    })?
}

#[must_use]
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("crystal-dev-profile")
        .setup(|app, _api| {
            app.manage(ProfileWriterState::default());
            app.add_capability(include_str!("../capabilities/development.json"))?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![begin, append, finish])
        .build()
}

#[cfg(test)]
mod tests {
    use std::{
        fs,
        sync::atomic::{AtomicU64, Ordering},
    };

    use serde_json::Value;

    use super::*;

    static TEST_COUNTER: AtomicU64 = AtomicU64::new(0);

    struct ScriptedWriter {
        bytes: Vec<u8>,
        max_write: usize,
        write_calls: usize,
        flush_calls: usize,
        fail_write_call: Option<usize>,
        fail_flush_call: Option<usize>,
    }

    impl Write for ScriptedWriter {
        fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
            let call = self.write_calls;
            self.write_calls += 1;
            if self.fail_write_call == Some(call) {
                self.fail_write_call = None;
                return Err(io::Error::other("injected write failure"));
            }
            let written = bytes.len().min(self.max_write);
            self.bytes.extend_from_slice(&bytes[..written]);
            Ok(written)
        }

        fn flush(&mut self) -> io::Result<()> {
            let call = self.flush_calls;
            self.flush_calls += 1;
            if self.fail_flush_call == Some(call) {
                self.fail_flush_call = None;
                return Err(io::Error::other("injected flush failure"));
            }
            Ok(())
        }
    }

    fn unique_test_directory() -> PathBuf {
        let counter = TEST_COUNTER.fetch_add(1, Ordering::Relaxed);
        std::env::temp_dir().join(format!(
            "crystal-profile-writer-{}-{}-{counter}",
            std::process::id(),
            unix_ms().unwrap()
        ))
    }

    fn start() -> ProfileRecordingStart {
        ProfileRecordingStart {
            started_at_unix_ms: 1_700_000_000_000,
            platform: "macos".to_owned(),
            build: "dev".to_owned(),
        }
    }

    fn stop(seq: u64) -> ProfileRecordingStop {
        ProfileRecordingStop {
            finished_at_unix_ms: 1_700_000_000_500,
            seq,
            react_commit_count: 1,
            render_frame_count: 1,
            dropped_count: 0,
        }
    }

    fn lines(path: &str) -> Vec<Value> {
        fs::read_to_string(path)
            .unwrap()
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect()
    }

    #[test]
    fn begin_creates_and_flushes_a_session_start_record() {
        let directory = unique_test_directory();
        let mut writer = ProfileWriter::default();
        let session = writer.begin(&directory, start()).unwrap();

        let records = lines(&session.path);
        assert_eq!(records.len(), 1);
        assert_eq!(records[0]["v"], 1);
        assert_eq!(records[0]["kind"], "session-start");
        assert_eq!(records[0]["sessionId"], session.session_id);
        assert_eq!(records[0]["seq"], 0);

        drop(writer);
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn append_preserves_batches_byte_for_byte_and_flushes_each_one() {
        let directory = unique_test_directory();
        let mut writer = ProfileWriter::default();
        let session = writer.begin(&directory, start()).unwrap();
        let first = "{\"kind\":\"react-commit\",\"seq\":1}\n";
        let second = "{\"kind\":\"render-frame\",\"seq\":2}\n";

        writer.append(&session.session_id, first).unwrap();
        assert!(fs::read_to_string(&session.path).unwrap().ends_with(first));
        writer.append(&session.session_id, second).unwrap();
        let contents = fs::read_to_string(&session.path).unwrap();
        assert!(contents.ends_with(&format!("{first}{second}")));

        drop(writer);
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn stale_session_ids_are_rejected() {
        let directory = unique_test_directory();
        let mut writer = ProfileWriter::default();
        writer.begin(&directory, start()).unwrap();

        let error = writer.append("stale", "{}\n").unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::PermissionDenied);

        drop(writer);
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn finish_writes_session_stop_closes_writer_and_returns_path() {
        let directory = unique_test_directory();
        let mut writer = ProfileWriter::default();
        let session = writer.begin(&directory, start()).unwrap();
        writer
            .append(
                &session.session_id,
                "{\"kind\":\"react-commit\",\"seq\":1}\n",
            )
            .unwrap();

        let path = writer.finish(&session.session_id, stop(1)).unwrap();
        assert_eq!(path, session.path);
        assert!(writer.active.is_none());
        let records = lines(&path);
        assert_eq!(records.last().unwrap()["kind"], "session-stop");
        assert_eq!(records.last().unwrap()["seq"], 2);

        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn begin_closes_an_abandoned_session_before_replacing_it() {
        let directory = unique_test_directory();
        let mut writer = ProfileWriter::default();
        let first = writer.begin(&directory, start()).unwrap();
        writer.append(&first.session_id, "{\"seq\":1}\n").unwrap();
        let second = writer.begin(&directory, start()).unwrap();

        assert_ne!(first.session_id, second.session_id);
        assert_ne!(first.path, second.path);
        assert!(fs::read_to_string(&first.path).unwrap().ends_with("{\"seq\":1}\n"));

        drop(writer);
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn an_existing_generated_filename_is_never_overwritten() {
        let directory = unique_test_directory();
        fs::create_dir_all(&directory).unwrap();
        let occupied_timestamp = unix_ms().unwrap();
        let occupied = directory.join(format!(
            "crystal-profile-{occupied_timestamp}.ndjson"
        ));
        fs::write(&occupied, "sentinel\n").unwrap();

        let mut writer = ProfileWriter::default();
        let session = writer
            .begin_at(&directory, start(), occupied_timestamp)
            .unwrap();

        assert_eq!(fs::read_to_string(&occupied).unwrap(), "sentinel\n");
        assert_ne!(Path::new(&session.path), occupied);

        drop(writer);
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn pending_append_resumes_after_a_partial_write_without_replaying_prefix() {
        let expected = b"large-batch-across-several-writes".to_vec();
        let mut pending = PendingAppend {
            bytes: expected.clone(),
            consumed: 0,
        };
        let mut writer = ScriptedWriter {
            bytes: Vec::new(),
            max_write: 7,
            write_calls: 0,
            flush_calls: 0,
            fail_write_call: Some(2),
            fail_flush_call: None,
        };

        write_pending_append(&mut writer, &mut pending).unwrap_err();
        assert_eq!(pending.consumed, 14);
        write_pending_append(&mut writer, &mut pending).unwrap();

        assert_eq!(writer.bytes, expected);
        assert_eq!(pending.consumed, pending.bytes.len());
    }

    #[test]
    fn pending_append_retries_flush_without_writing_batch_twice() {
        let expected = b"batch-buffered-before-flush".to_vec();
        let mut pending = PendingAppend {
            bytes: expected.clone(),
            consumed: 0,
        };
        let mut writer = ScriptedWriter {
            bytes: Vec::new(),
            max_write: usize::MAX,
            write_calls: 0,
            flush_calls: 0,
            fail_write_call: None,
            fail_flush_call: Some(1),
        };

        write_pending_append(&mut writer, &mut pending).unwrap_err();
        assert_eq!(pending.consumed, expected.len());
        write_pending_append(&mut writer, &mut pending).unwrap();

        assert_eq!(writer.bytes, expected);
        assert_eq!(writer.write_calls, 1);
    }
}
