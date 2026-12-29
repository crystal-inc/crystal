#[cfg(not(target_os = "macos"))]
fn main() {
    eprintln!("native_crash_probe requires macOS");
}

#[cfg(target_os = "macos")]
#[allow(dead_code)]
#[path = "../src/native_crash.rs"]
mod native_crash;
#[cfg(target_os = "macos")]
#[path = "../src/tls_provider.rs"]
mod tls_provider;
// `harness = false` compiles out the module's unit tests, leaving their imports unused.
#[cfg(target_os = "macos")]
#[allow(dead_code, unused_imports)]
#[path = "../src/native_crash_delivery.rs"]
mod native_crash_delivery;
#[cfg(target_os = "macos")]
use std::{
    fs,
    io::{Read, Write},
    net::TcpListener,
    os::unix::{fs::PermissionsExt, io::AsRawFd},
    process::{Command, Stdio},
    time::{Duration, Instant},
};

/// Modes whose crash nobody may see: the reporter is gone, or never came.
#[cfg(target_os = "macos")]
const UNWATCHED: [&str; 7] = [
    "anonymous",
    "unverified",
    "declined",
    "withdrawn",
    "withdrawn-late",
    "logout",
    "wrong-owner",
];
/// Modes that wait for `SILENCE` once the reporter runs.
#[cfg(target_os = "macos")]
const LATE: [&str; 2] = ["late", "withdrawn-late"];
/// An app says nothing to its reporter for hours, and then it crashes. This is
/// long enough to find a limit of a few seconds.
#[cfg(target_os = "macos")]
const SILENCE: Duration = Duration::from_secs(6);

#[cfg(target_os = "macos")]
fn raw_policy() -> native_crash_delivery::NativePrivacyPolicy {
    native_crash_delivery::NativePrivacyPolicy {
        allowed: true,
        account_id: Some("owner-a".into()),
        consent: Some(native_crash::NativeConsent {
            account_generation: 1,
            device_generation: 1,
            device_id: "00000000-0000-4000-8000-000000000099".into(),
        }),
    }
}
#[cfg(target_os = "macos")]
fn crash(kind: &str) -> ! {
    match kind {
        "segfault" => unsafe {
            std::ptr::null_mut::<u8>().write_volatile(1);
            unreachable!()
        },
        "stack-overflow" => {
            #[allow(unconditional_recursion)]
            fn recurse(depth: u64) -> u64 {
                let frame = std::hint::black_box([depth; 512]);
                recurse(depth + 1) + frame[0]
            }
            std::process::exit(recurse(0) as i32)
        }
        _ => std::process::abort(),
    }
}
#[cfg(target_os = "macos")]
fn main() {
    if std::env::var_os("CRYSTAL_CRASH_PROBE_GRANDCHILD").is_some() {
        crash("segfault");
    }
    if let Ok(mode) = std::env::var("CRYSTAL_CRASH_PROBE_CHILD") {
        let root = std::path::PathBuf::from(std::env::var_os("CRYSTAL_CRASH_PROBE_ROOT").unwrap());
        let initialized = native_crash::init(root.clone()).unwrap();
        if mode != "anonymous" {
            let api = std::env::var("CRYSTAL_CRASH_PROBE_API").unwrap();
            let dsn = api.replace("http://", "http://key@") + "/1";
            let config =
                native_crash_delivery::Configuration::new("remote", &api, &dsn, true).unwrap();
            let service = native_crash_delivery::CrashService::new(
                initialized.spool.clone(),
                initialized.launch,
                Some(config),
            )
            .unwrap();
            let runtime = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .unwrap();
            if mode != "unverified" {
                runtime
                    .block_on(service.set_identity(Some("Bearer probe".into())))
                    .unwrap();
            }
            if mode == "unattached" {
                // End the app once its reporter listens, before it connects.
                std::thread::spawn(|| loop {
                    let listening = fs::read_dir(std::env::temp_dir())
                        .unwrap()
                        .flatten()
                        .any(|entry| entry.path().join("s").exists());
                    if listening {
                        unsafe { libc::_exit(1) };
                    }
                });
            }
            service
                .set_privacy_policy(if mode == "declined" {
                    Default::default()
                } else {
                    raw_policy()
                })
                .unwrap();
            if LATE.contains(&mode.as_str()) {
                std::thread::sleep(SILENCE);
            }
            if matches!(mode.as_str(), "withdrawn" | "withdrawn-late" | "reopted") {
                service.set_privacy_policy(Default::default()).unwrap();
            }
            if mode == "reopted" {
                service.set_privacy_policy(raw_policy()).unwrap();
            }
            if mode == "logout" {
                runtime.block_on(service.set_identity(None)).unwrap();
            }
            if mode == "wrong-owner" {
                let mut policy = raw_policy();
                policy.account_id = Some("owner-b".into());
                service.set_privacy_policy(policy).unwrap();
            }
            if mode == "authority-gone" {
                // The reporter reads the permission itself when the app crashes.
                fs::remove_dir_all(root.join("launches")).unwrap();
            }
        }
        if UNWATCHED.contains(&mode.as_str()) {
            // Not even an ended child: whoever may not report has no reporter.
            let child = unsafe { libc::waitpid(-1, std::ptr::null_mut(), libc::WNOHANG) };
            assert_eq!(child, -1, "a reporter stayed without permission");
        }
        let held = if mode == "busy-spool" {
            let file = fs::OpenOptions::new()
                .read(true)
                .write(true)
                .open(root.join("lock"))
                .unwrap();
            assert_eq!(unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX) }, 0);
            Some(file)
        } else {
            None
        };
        std::hint::black_box(&held);
        unsafe {
            let limit = libc::rlimit {
                rlim_cur: 0,
                rlim_max: 0,
            };
            libc::setrlimit(libc::RLIMIT_CORE, &limit);
        }
        if mode == "crashing-subprocess" {
            // A subprocess inherits the app's exception ports. Its crash must
            // end it with the default signal instead of resuming it forever.
            let mut child = std::process::Command::new(std::env::current_exe().unwrap())
                .env("CRYSTAL_CRASH_PROBE_GRANDCHILD", "1")
                .spawn()
                .unwrap();
            let deadline = Instant::now() + Duration::from_secs(10);
            let status = loop {
                if let Some(status) = child.try_wait().unwrap() {
                    break Some(status);
                }
                if Instant::now() > deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    break None;
                }
                std::thread::sleep(Duration::from_millis(20));
            };
            use std::os::unix::process::ExitStatusExt;
            let died = status.and_then(|s| s.signal());
            std::process::exit(if matches!(died, Some(libc::SIGSEGV | libc::SIGBUS)) {
                0
            } else {
                2
            });
        }
        crash(mode.rsplit_once(':').map_or("abort", |(_, kind)| kind));
    }
    let only = std::env::var("CRYSTAL_CRASH_PROBE_ONLY").ok();
    // The modes that wait run next to the others.
    let mut beside = Vec::new();
    if only.is_none() {
        for mode in LATE {
            let probe = Command::new(std::env::current_exe().unwrap())
                .env("CRYSTAL_CRASH_PROBE_ONLY", mode)
                .spawn()
                .unwrap();
            beside.push((mode, probe));
        }
    }
    for mode in [
        "anonymous",
        "unverified",
        "declined",
        "withdrawn",
        "withdrawn-late",
        "logout",
        "wrong-owner",
        "reopted",
        "owned",
        "owned:segfault",
        "owned:stack-overflow",
        "late",
        "crashing-subprocess",
        "authority-gone",
        "busy-spool",
        "unattached",
        "canonical-tmp",
        "near-limit-tmp",
        "long-tmp",
    ] {
        if only
            .as_ref()
            .map_or(LATE.contains(&mode), |only| only != mode)
        {
            continue;
        }
        let authorized = matches!(
            mode,
            "owned"
                | "owned:segfault"
                | "owned:stack-overflow"
                | "late"
                | "reopted"
                | "canonical-tmp"
                | "near-limit-tmp"
                | "long-tmp"
        );
        let owner = Some("owner-a");
        let root = tempfile::tempdir().unwrap();
        native_crash::Spool::open(root.path().to_owned()).unwrap();
        // A directory vnode records even a transient SDK raw dump that is
        // removed before the parent gets scheduled again.
        let raw = fs::File::open(root.path().join("raw")).unwrap();
        let queue = unsafe { libc::kqueue() };
        assert!(queue >= 0);
        let watch = libc::kevent {
            ident: raw.as_raw_fd() as usize,
            filter: libc::EVFILT_VNODE,
            flags: libc::EV_ADD | libc::EV_CLEAR,
            fflags: libc::NOTE_WRITE,
            data: 0,
            udata: std::ptr::null_mut(),
        };
        assert_eq!(
            unsafe { libc::kevent(queue, &watch, 1, std::ptr::null_mut(), 0, std::ptr::null()) },
            0
        );
        let (api, server) = if mode != "anonymous" && mode != "unverified" {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let api = format!("http://{}", listener.local_addr().unwrap());
            let server = std::thread::spawn(move || {
                let (mut stream, _) = listener.accept().unwrap();
                let mut request = [0; 4096];
                let _ = stream.read(&mut request).unwrap();
                let body = r#"{"principal":{"userId":"owner-a"}}"#;
                write!(
                    stream,
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                )
                .unwrap();
            });
            (api, Some(server))
        } else {
            ("http://127.0.0.1:1".into(), None)
        };
        let custom_tmp = tempfile::tempdir_in("/tmp").unwrap();
        let child_tmp = match mode {
            "canonical-tmp" => fs::canonicalize(std::env::temp_dir()).unwrap(),
            "unattached" => custom_tmp.path().to_owned(),
            "near-limit-tmp" | "long-tmp" => {
                use std::os::unix::ffi::OsStrExt;
                let target = if mode == "near-limit-tmp" { 69 } else { 70 };
                let base = custom_tmp.path().as_os_str().as_bytes().len();
                let path = custom_tmp.path().join("x".repeat(target - base - 1));
                fs::create_dir(&path).unwrap();
                path
            }
            _ => std::path::PathBuf::from("/tmp"),
        };
        let started = Instant::now();
        let mut app = Command::new(std::env::current_exe().unwrap())
            .env_clear()
            .env("HOME", std::env::var_os("HOME").unwrap())
            .env("TMPDIR", child_tmp)
            .env("CRYSTAL_CRASH_PROBE_ROOT", root.path())
            .env("CRYSTAL_CRASH_PROBE_CHILD", mode)
            .env("CRYSTAL_CRASH_PROBE_API", api)
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        // The app and its reporter share this pipe, so it ends with the last of
        // them.
        let mut output = app.stderr.take().unwrap();
        let (ended, all_ended) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let _ = std::io::copy(&mut output, &mut std::io::sink());
            let _ = ended.send(());
        });
        let status = app.wait().unwrap();
        if mode == "crashing-subprocess" {
            assert!(
                status.success(),
                "a crashing subprocess of a watched app did not die of its signal"
            );
        } else {
            assert!(!status.success());
        }
        if UNWATCHED.contains(&mode) {
            // Withdrawal detaches the handler: the crash takes the default
            // path instead of reaching the reporter or its consent gate.
            use std::os::unix::process::ExitStatusExt;
            assert_eq!(status.signal(), Some(libc::SIGABRT));
        }
        if mode == "busy-spool" {
            println!(
                "busy-spool: fatal child returned in {:?}",
                started.elapsed()
            );
            assert!(
                started.elapsed() < Duration::from_secs(3),
                "busy spool waited for the five-second crash IPC deadline: {:?}",
                started.elapsed()
            );
        }
        assert!(
            all_ended.recv_timeout(Duration::from_secs(20)).is_ok(),
            "{mode}: the reporter outlived its app"
        );
        if let Some(server) = server {
            server.join().unwrap();
        }
        let deadline = Instant::now() + Duration::from_secs(20);
        let spool = native_crash::Spool::open(root.path().to_owned()).unwrap();
        if !authorized {
            // Continue observing past the SDK five-second deadline: denial
            // must not turn into a delayed capture after the parent dies.
            std::thread::sleep(Duration::from_secs(if mode == "busy-spool" {
                6
            } else {
                1
            }));
            let mut event = watch;
            let zero = libc::timespec {
                tv_sec: 0,
                tv_nsec: 0,
            };
            assert_eq!(
                unsafe { libc::kevent(queue, std::ptr::null(), 0, &mut event, 1, &zero) },
                0,
                "denied native crash created or removed raw memory on disk"
            );
            assert!(spool.pending(None).unwrap().is_empty());
            assert!(fs::read_dir(root.path().join("envelopes"))
                .unwrap()
                .next()
                .is_none());
            if mode == "busy-spool" {
                let health = serde_json::to_value(spool.health_snapshot().unwrap()).unwrap();
                assert_eq!(
                    health["captureBusy"], 1,
                    "busy capture must be visible in health"
                );
            }
            println!("{mode}: no raw dump or envelope created without capture authority");
            unsafe {
                libc::close(queue);
            }
            continue;
        }
        let reports = loop {
            let reports = spool.pending(owner).unwrap();
            if !reports.is_empty() {
                break reports;
            }
            assert!(
                Instant::now() < deadline,
                "reporter failed to persist a fatal envelope"
            );
            std::thread::sleep(Duration::from_millis(50));
        };
        unsafe {
            libc::close(queue);
        }
        assert!(fs::read_dir(root.path().join("raw"))
            .unwrap()
            .next()
            .is_none());
        assert_eq!(reports.len(), 1);
        assert!(spool.pending(Some("owner-b")).unwrap().is_empty());
        let path = root
            .path()
            .join("envelopes")
            .join(format!("{}.envelope", reports[0].event_id));
        let envelope = sentry::Envelope::from_path(&path).unwrap();
        assert_eq!(envelope.uuid().unwrap().to_string(), reports[0].event_id);
        assert!(envelope.items().any(|item| matches!(item, sentry::protocol::EnvelopeItem::Attachment(a) if a.ty == Some(sentry::protocol::AttachmentType::Minidump) && a.buffer.starts_with(b"MDMP"))));
        assert_eq!(
            fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o600
        );
        assert_eq!(
            fs::metadata(root.path()).unwrap().permissions().mode() & 0o777,
            0o700
        );
        if authorized {
            // Reopen the saved report as a new host and upload only after a
            // fresh loopback identity check and byte reservation.
            let expected = fs::read(&path).unwrap();
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let api = format!("http://{}", listener.local_addr().unwrap());
            let sink = std::thread::spawn(move || {
                let mut delivered = Vec::new();
                let mut reserved_bytes = 0;
                for incoming in listener.incoming().take(4) {
                    let mut stream = incoming.unwrap();
                    stream
                        .set_read_timeout(Some(Duration::from_secs(10)))
                        .unwrap();
                    let mut data = Vec::new();
                    let mut buffer = [0; 8192];
                    let end = loop {
                        let n = stream.read(&mut buffer).unwrap();
                        assert!(n > 0);
                        data.extend_from_slice(&buffer[..n]);
                        if let Some(end) = data.windows(4).position(|x| x == b"\r\n\r\n") {
                            let headers = String::from_utf8_lossy(&data[..end]);
                            let length = headers
                                .lines()
                                .find_map(|line| {
                                    line.to_ascii_lowercase()
                                        .strip_prefix("content-length: ")
                                        .and_then(|v| v.parse::<usize>().ok())
                                })
                                .unwrap_or(0);
                            if data.len() >= end + 4 + length {
                                break end;
                            }
                        }
                    };
                    let headers = String::from_utf8_lossy(&data[..end]);
                    let body = if headers.starts_with("GET /auth/session") {
                        r#"{"principal":{"userId":"owner-a"}}"#
                    } else if headers.starts_with("POST /rpc/productAnalytics/reserve") {
                        let reservation: serde_json::Value =
                            serde_json::from_slice(&data[end + 4..]).unwrap();
                        reserved_bytes = reservation["json"]["bytes"].as_u64().unwrap() as usize;
                        r#"{"json":{"allowed":true,"expiresAt":"2099-01-01T00:00:00Z"}}"#
                    } else {
                        assert!(headers.starts_with("POST /api/1/envelope/"));
                        delivered = data[end + 4..].to_vec();
                        "{}"
                    };
                    write!(
                        stream,
                        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    )
                    .unwrap();
                }
                (delivered, reserved_bytes)
            });
            let dsn = api.replace("http://", "http://key@") + "/1";
            let config =
                native_crash_delivery::Configuration::new("remote", &api, &dsn, true).unwrap();
            let reopened = native_crash::Spool::open(root.path().to_owned()).unwrap();
            let service = native_crash_delivery::CrashService::new(
                reopened.clone(),
                uuid::Uuid::new_v4(),
                Some(config),
            )
            .unwrap();
            tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .unwrap()
                .block_on(async {
                    service
                        .set_identity(Some("Bearer probe".into()))
                        .await
                        .unwrap();
                    service.set_privacy_policy(raw_policy()).unwrap();
                    service
                        .upload(&reports[0].event_id, "Bearer probe")
                        .await
                        .unwrap();
                });
            let (delivered, reserved_bytes) = sink.join().unwrap();
            assert_eq!(reserved_bytes, delivered.len());
            let header_end = delivered.iter().position(|b| *b == b'\n').unwrap();
            let original_header_end = expected.iter().position(|b| *b == b'\n').unwrap();
            let header: serde_json::Value =
                serde_json::from_slice(&delivered[..header_end]).unwrap();
            assert_eq!(header["dsn"], dsn);
            assert_eq!(
                uuid::Uuid::parse_str(header["event_id"].as_str().unwrap())
                    .unwrap()
                    .to_string(),
                reports[0].event_id
            );
            assert_eq!(&delivered[header_end..], &expected[original_header_end..]);
            assert!(reopened.pending(Some("owner-a")).unwrap().is_empty());
        }
        println!("{mode}: persisted fatal minidump for expected owner");
    }
    for (mode, mut probe) in beside {
        assert!(probe.wait().unwrap().success(), "{mode} failed");
    }
}
