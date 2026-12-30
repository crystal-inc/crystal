#![cfg(target_os = "macos")]
#[allow(dead_code)]
#[path = "../src/native_crash.rs"]
mod native_crash;
#[allow(dead_code)]
#[path = "../src/native_crash_delivery.rs"]
mod native_crash_delivery;
#[path = "../src/tls_provider.rs"]
mod tls_provider;
use crate::native_crash::Spool;

#[test]
fn owner_isolation_survives_reopening() {
    let root = tempfile::tempdir().unwrap();
    let spool = Spool::open(root.path().to_owned()).unwrap();
    spool
        .store_for_test(
            "00000000-0000-4000-8000-000000000001",
            Some("owner-a"),
            b"test",
        )
        .unwrap();
    assert_eq!(
        Spool::open(root.path().to_owned())
            .unwrap()
            .pending(Some("owner-a"))
            .unwrap()
            .len(),
        1
    );
    assert!(spool.pending(Some("owner-b")).unwrap().is_empty());
    assert!(spool.pending(None).unwrap().is_empty());
}
#[test]
fn oversized_report_is_refused() {
    let root = tempfile::tempdir().unwrap();
    let spool = Spool::open(root.path().to_owned()).unwrap();
    assert!(spool
        .store_for_test(
            "00000000-0000-4000-8000-000000000002",
            None,
            &vec![0; 16 * 1024 * 1024 + 1]
        )
        .is_err());
    assert!(spool.pending(None).unwrap().is_empty());
}
#[test]
fn report_count_is_bounded() {
    let root = tempfile::tempdir().unwrap();
    let spool = Spool::open(root.path().to_owned()).unwrap();
    for n in 0..20 {
        spool
            .store_for_test(&format!("00000000-0000-4000-8000-{n:012}"), None, b"x")
            .unwrap();
    }
    assert!(spool
        .store_for_test("00000000-0000-4000-8000-000000000099", None, b"x")
        .is_err());
    assert_eq!(spool.pending(None).unwrap().len(), 20);
}

fn flushes(work: impl FnOnce()) -> usize {
    native_crash::FLUSHES.with(|count| count.set(0));
    work();
    native_crash::FLUSHES.with(|count| count.get())
}
fn launch_files(root: &std::path::Path) -> Vec<String> {
    let mut names: Vec<_> = std::fs::read_dir(root.join("launches"))
        .unwrap()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    names
}
// The app starts the spool before its window and clears the authority on its main thread, where
// every other native call waits behind it.
#[test]
fn starting_and_clearing_a_launch_never_waits_for_the_disk() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().to_owned();
    assert_eq!(
        flushes(|| {
            let started = native_crash::init(path).unwrap();
            let service = CrashService::new(started.spool.clone(), started.launch, None).unwrap();
            for _ in 0..3 {
                service
                    .set_privacy_policy(NativePrivacyPolicy::default())
                    .unwrap();
            }
            assert_eq!(
                launch_files(root.path()),
                [
                    format!("{}.json", started.launch),
                    format!("{}.policy.json", started.launch)
                ]
            );
            drop(started);
        }),
        0
    );
    assert!(launch_files(root.path()).is_empty());
}
#[test]
fn erasing_a_report_still_reaches_the_disk() {
    let root = tempfile::tempdir().unwrap();
    let spool = Spool::open(root.path().to_owned()).unwrap();
    let id = "00000000-0000-4000-8000-000000000001";
    spool.store_for_test(id, None, b"MDMP").unwrap();
    let service = CrashService::new(spool.clone(), uuid::Uuid::new_v4(), None).unwrap();
    let clear = || {
        service
            .set_privacy_policy(NativePrivacyPolicy::default())
            .unwrap()
    };
    assert!(flushes(clear) > 0);
    assert_eq!(
        std::fs::read_dir(root.path().join("envelopes"))
            .unwrap()
            .count(),
        0
    );
    let erased = || {
        serde_json::from_slice::<serde_json::Value>(
            &std::fs::read(root.path().join("health.json")).unwrap(),
        )
        .unwrap()["privacyErased"]
            .clone()
    };
    assert_eq!(erased(), 1);
    // Nothing is left to erase or count.
    assert_eq!(flushes(clear), 0);
    assert_eq!(erased(), 1);
}

use crate::native_crash_delivery::{Configuration, CrashService, NativePrivacyPolicy};
fn test_consent() -> native_crash::NativeConsent {
    native_crash::NativeConsent {
        account_generation: 1,
        device_generation: 2,
        device_id: "00000000-0000-4000-8000-000000000099".into(),
    }
}
fn allow_raw(owner: &str) -> NativePrivacyPolicy {
    NativePrivacyPolicy {
        allowed: true,
        account_id: Some(owner.into()),
        consent: Some(test_consent()),
    }
}
use std::{
    io::{Read, Write},
    net::TcpListener,
    sync::{Arc, Mutex},
    thread,
};
fn server(
    count: usize,
    statuses: Vec<u16>,
) -> (String, Arc<Mutex<Vec<String>>>, thread::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    let requests = Arc::new(Mutex::new(Vec::new()));
    let seen = requests.clone();
    let thread = thread::spawn(move || {
        let mut ingests = 0;
        for incoming in listener.incoming().take(count) {
            let mut stream = incoming.unwrap();
            stream
                .set_read_timeout(Some(std::time::Duration::from_secs(5)))
                .unwrap();
            let mut buf = Vec::new();
            let mut chunk = [0; 4096];
            loop {
                let n = stream.read(&mut chunk).unwrap();
                if n == 0 {
                    break;
                }
                buf.extend_from_slice(&chunk[..n]);
                if let Some(end) = buf.windows(4).position(|x| x == b"\r\n\r\n") {
                    let header = String::from_utf8_lossy(&buf[..end]);
                    let len = header
                        .lines()
                        .find_map(|l| {
                            l.to_ascii_lowercase()
                                .strip_prefix("content-length: ")
                                .and_then(|v| v.parse::<usize>().ok())
                        })
                        .unwrap_or(0);
                    if buf.len() >= end + 4 + len {
                        break;
                    }
                }
            }
            let req = String::from_utf8_lossy(&buf).to_string();
            if req.starts_with("GET /auth/session")
                || req.starts_with("POST /rpc/productAnalytics/reserve")
            {
                assert!(req
                    .to_ascii_lowercase()
                    .contains("origin: tauri://localhost\r\n"));
            }
            let is_ingest = req.starts_with("POST /api/1/envelope/");
            let status = if is_ingest {
                let v = statuses[ingests];
                ingests += 1;
                v
            } else {
                200
            };
            let body = if req.starts_with("GET /auth/session") {
                if req
                    .to_ascii_lowercase()
                    .contains("authorization: bearer owner-b")
                {
                    r#"{"principal":{"userId":"owner-b"}}"#
                } else {
                    r#"{"principal":{"userId":"owner-a"}}"#
                }
            } else if req.starts_with("POST /rpc/productAnalytics/reserve") {
                r#"{"json":{"allowed":true,"expiresAt":"2099-01-01T00:00:00Z"}}"#
            } else {
                "{}"
            };
            seen.lock().unwrap().push(req);
            if status == 0 {
                continue;
            }
            write!(
                stream,
                "HTTP/1.1 {status} OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            )
            .unwrap();
        }
    });
    (address, requests, thread)
}
#[tokio::test(flavor = "current_thread")]
async fn rate_limit_and_failed_ingest_are_retained_and_retries_reserve_again() {
    let (url, requests, thread) = server(10, vec![429, 500, 200]);
    let tmp = tempfile::tempdir().unwrap();
    let spool = Spool::open(tmp.path().to_owned()).unwrap();
    let id = "00000000-0000-4000-8000-000000000001";
    spool
        .store_with_consent_for_test(id, Some("owner-a"), Some(test_consent()), br#"{"event_id":"00000000-0000-4000-8000-000000000001","dsn":"http://dummy@localhost/1"}
{"type":"attachment","length":4}
MDMP"#)
        .unwrap();
    let config = Configuration::new(
        "remote",
        &url,
        &format!("{url}/1").replace("http://", "http://key@"),
        true,
    )
    .unwrap();
    let service = CrashService::new(spool.clone(), uuid::Uuid::new_v4(), Some(config)).unwrap();
    service
        .set_identity(Some("Bearer test".into()))
        .await
        .unwrap();
    service.set_privacy_policy(allow_raw("owner-a")).unwrap();
    assert!(service.upload(id, "Bearer test").await.is_err());
    assert_eq!(service.pending().unwrap().len(), 1);
    assert!(service.upload(id, "Bearer test").await.is_err());
    assert_eq!(service.pending().unwrap().len(), 1);
    service.upload(id, "Bearer test").await.unwrap();
    assert!(service.pending().unwrap().is_empty());
    thread.join().unwrap();
    let seen = requests.lock().unwrap();
    let reservations: Vec<_> = seen
        .iter()
        .filter(|r| r.starts_with("POST /rpc/productAnalytics/reserve"))
        .collect();
    assert_eq!(reservations.len(), 3);
    assert!(reservations
        .iter()
        .all(|r| r.contains("\"accountGeneration\":1") && r.contains("\"deviceGeneration\":2")));
    assert_ne!(reservations[0], reservations[1]);
    assert_ne!(reservations[1], reservations[2]);
}
#[test]
fn local_mode_cannot_construct_delivery() {
    assert!(Configuration::new(
        "local",
        "http://127.0.0.1:1",
        "http://key@127.0.0.1:1/1",
        true
    )
    .is_err());
}

#[test]
fn expired_and_interrupted_reports_are_reconciled_with_health_counts() {
    use std::os::unix::ffi::OsStrExt;
    let root = tempfile::tempdir().unwrap();
    let spool = Spool::open(root.path().to_owned()).unwrap();
    let id = "00000000-0000-4000-8000-000000000001";
    spool.store_for_test(id, None, b"test").unwrap();
    let path = root.path().join("envelopes").join(format!("{id}.envelope"));
    let cpath = std::ffi::CString::new(path.as_os_str().as_bytes()).unwrap();
    let times = [
        libc::timespec {
            tv_sec: 1,
            tv_nsec: 0,
        },
        libc::timespec {
            tv_sec: 1,
            tv_nsec: 0,
        },
    ];
    assert_eq!(
        unsafe { libc::utimensat(libc::AT_FDCWD, cpath.as_ptr(), times.as_ptr(), 0) },
        0
    );
    let orphan = root
        .path()
        .join("envelopes/00000000-0000-4000-8000-000000000002.envelope");
    std::fs::write(&orphan, b"incomplete").unwrap();
    assert!(spool.pending(None).unwrap().is_empty());
    let health = serde_json::to_value(spool.health_snapshot().unwrap()).unwrap();
    assert_eq!(health["expired"], 1);
    assert_eq!(health["recoveredIncomplete"], 1);
    assert!(!orphan.exists());
}
#[test]
fn combined_size_cannot_exceed_64_mib() {
    let root = tempfile::tempdir().unwrap();
    let spool = Spool::open(root.path().to_owned()).unwrap();
    let full = vec![0; 16 * 1024 * 1024];
    for n in 0..4 {
        spool
            .store_for_test(&format!("00000000-0000-4000-8000-{n:012}"), None, &full)
            .unwrap();
    }
    assert!(spool
        .store_for_test("00000000-0000-4000-8000-000000000099", None, b"x")
        .is_err());
    let health = serde_json::to_value(spool.health_snapshot().unwrap()).unwrap();
    assert_eq!(health["capacity"], 1);
}

#[tokio::test(flavor = "current_thread")]
async fn account_switch_never_offers_or_uploads_previous_owner_report() {
    let (url, requests, thread) = server(2, vec![]);
    let root = tempfile::tempdir().unwrap();
    let spool = Spool::open(root.path().to_owned()).unwrap();
    let id = "00000000-0000-4000-8000-000000000001";
    spool
        .store_with_consent_for_test(
            id,
            Some("owner-a"),
            Some(test_consent()),
            br#"{"event_id":"00000000-0000-4000-8000-000000000001"}
{"type":"attachment","length":4}
MDMP"#,
        )
        .unwrap();
    let config = Configuration::new(
        "remote",
        &url,
        &format!("{url}/1").replace("http://", "http://key@"),
        true,
    )
    .unwrap();
    let service = CrashService::new(spool.clone(), uuid::Uuid::new_v4(), Some(config)).unwrap();
    service
        .set_identity(Some("Bearer owner-a".into()))
        .await
        .unwrap();
    service.set_privacy_policy(allow_raw("owner-a")).unwrap();
    assert_eq!(service.pending().unwrap().len(), 1);
    service
        .set_identity(Some("Bearer owner-b".into()))
        .await
        .unwrap();
    assert!(service.pending().unwrap().is_empty());
    assert!(service.upload(id, "Bearer owner-b").await.is_err());
    assert_eq!(spool.pending(Some("owner-a")).unwrap().len(), 1);
    thread.join().unwrap();
    assert!(requests
        .lock()
        .unwrap()
        .iter()
        .all(|r| r.starts_with("GET /auth/session")));
}
#[tokio::test(flavor = "current_thread")]
async fn logout_cancels_inflight_delivery_and_preserves_report() {
    use std::sync::atomic::{AtomicBool, Ordering};
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let seen = Arc::new(AtomicBool::new(false));
    let release = Arc::new(AtomicBool::new(false));
    let (seen_server, release_server) = (seen.clone(), release.clone());
    let server = thread::spawn(move || {
        for incoming in listener.incoming().take(4) {
            let mut stream = incoming.unwrap();
            stream
                .set_read_timeout(Some(std::time::Duration::from_secs(10)))
                .unwrap();
            let mut buf = Vec::new();
            let mut chunk = [0; 4096];
            loop {
                let n = stream.read(&mut chunk).unwrap();
                if n == 0 {
                    break;
                }
                buf.extend_from_slice(&chunk[..n]);
                if let Some(end) = buf.windows(4).position(|x| x == b"\r\n\r\n") {
                    let h = String::from_utf8_lossy(&buf[..end]);
                    let len = h
                        .lines()
                        .find_map(|l| {
                            l.to_ascii_lowercase()
                                .strip_prefix("content-length: ")
                                .and_then(|v| v.parse::<usize>().ok())
                        })
                        .unwrap_or(0);
                    if buf.len() >= end + 4 + len {
                        break;
                    }
                }
            }
            let req = String::from_utf8_lossy(&buf);
            let body = if req.starts_with("GET /auth/session") {
                r#"{"principal":{"userId":"owner-a"}}"#
            } else if req.starts_with("POST /rpc/productAnalytics/reserve") {
                r#"{"json":{"allowed":true,"expiresAt":"2099-01-01T00:00:00Z"}}"#
            } else {
                seen_server.store(true, Ordering::SeqCst);
                while !release_server.load(Ordering::SeqCst) {
                    thread::sleep(std::time::Duration::from_millis(5));
                }
                "{}"
            };
            let _ = write!(
                stream,
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
        }
    });
    let root = tempfile::tempdir().unwrap();
    let spool = Spool::open(root.path().to_owned()).unwrap();
    let id = "00000000-0000-4000-8000-000000000001";
    spool
        .store_with_consent_for_test(
            id,
            Some("owner-a"),
            Some(test_consent()),
            br#"{"event_id":"00000000-0000-4000-8000-000000000001"}
{"type":"attachment","length":4}
MDMP"#,
        )
        .unwrap();
    let config = Configuration::new(
        "remote",
        &url,
        &format!("{url}/1").replace("http://", "http://key@"),
        true,
    )
    .unwrap();
    let service =
        Arc::new(CrashService::new(spool.clone(), uuid::Uuid::new_v4(), Some(config)).unwrap());
    service
        .set_identity(Some("Bearer owner-a".into()))
        .await
        .unwrap();
    service.set_privacy_policy(allow_raw("owner-a")).unwrap();
    let upload_service = service.clone();
    let upload = tokio::spawn(async move { upload_service.upload(id, "Bearer owner-a").await });
    tokio::time::timeout(std::time::Duration::from_secs(10), async {
        while !seen.load(Ordering::SeqCst) {
            tokio::time::sleep(std::time::Duration::from_millis(5)).await;
        }
    })
    .await
    .unwrap();
    service.set_identity(None).await.unwrap();
    release.store(true, Ordering::SeqCst);
    assert!(upload.await.unwrap().is_err());
    server.join().unwrap();
    assert_eq!(spool.pending(Some("owner-a")).unwrap().len(), 1);
    assert!(service.pending().unwrap().is_empty());
}

#[tokio::test(flavor = "current_thread")]
async fn lost_ingest_response_preserves_report() {
    let (url, _, server) = server(4, vec![0]);
    let root = tempfile::tempdir().unwrap();
    let spool = Spool::open(root.path().to_owned()).unwrap();
    let id = "00000000-0000-4000-8000-000000000001";
    spool
        .store_with_consent_for_test(
            id,
            Some("owner-a"),
            Some(test_consent()),
            br#"{"event_id":"00000000-0000-4000-8000-000000000001"}
{"type":"attachment","length":4}
MDMP"#,
        )
        .unwrap();
    let config = Configuration::new(
        "remote",
        &url,
        &format!("{url}/1").replace("http://", "http://key@"),
        true,
    )
    .unwrap();
    let service = CrashService::new(spool.clone(), uuid::Uuid::new_v4(), Some(config)).unwrap();
    service
        .set_identity(Some("Bearer owner-a".into()))
        .await
        .unwrap();
    service.set_privacy_policy(allow_raw("owner-a")).unwrap();
    assert!(service.upload(id, "Bearer owner-a").await.is_err());
    server.join().unwrap();
    assert_eq!(spool.pending(Some("owner-a")).unwrap().len(), 1);
}

#[tokio::test(flavor = "current_thread")]
async fn anonymous_report_is_not_retrospectively_shared_after_login() {
    let (url, requests, server) = server(1, vec![]);
    let root = tempfile::tempdir().unwrap();
    let spool = Spool::open(root.path().to_owned()).unwrap();
    let id = "00000000-0000-4000-8000-000000000001";
    spool
        .store_for_test(id, None, b"private raw memory")
        .unwrap();
    let config = Configuration::new(
        "remote",
        &url,
        &format!("{url}/1").replace("http://", "http://key@"),
        true,
    )
    .unwrap();
    let service = CrashService::new(spool.clone(), uuid::Uuid::new_v4(), Some(config)).unwrap();
    service
        .set_identity(Some("Bearer owner-a".into()))
        .await
        .unwrap();
    service.set_privacy_policy(allow_raw("owner-a")).unwrap();
    assert!(service.pending().unwrap().is_empty());
    assert!(spool.pending(None).unwrap().is_empty());
    server.join().unwrap();
    assert_eq!(requests.lock().unwrap().len(), 1);
}

#[test]
fn raw_report_provenance_and_withdrawal_survive_reopening() {
    use native_crash::NativeConsent;
    let root = tempfile::tempdir().unwrap();
    let spool = Spool::open(root.path().to_owned()).unwrap();
    let launch = uuid::Uuid::new_v4();
    let consent = NativeConsent {
        account_generation: 1,
        device_generation: 2,
        device_id: "00000000-0000-4000-8000-000000000099".into(),
    };
    let id = "00000000-0000-4000-8000-000000000001";
    spool
        .set_capture_authority(launch, Some("owner-a"), Some(&consent))
        .unwrap();
    spool.store_launch_for_test(id, launch, b"MDMP").unwrap();
    let reopened = Spool::open(root.path().to_owned()).unwrap();
    assert_eq!(
        reopened.pending(Some("owner-a")).unwrap()[0].consent,
        Some(consent)
    );
    reopened
        .set_capture_authority(launch, Some("owner-a"), None)
        .unwrap();
    assert!(spool.pending(Some("owner-a")).unwrap().is_empty());
    spool.store_launch_for_test(id, launch, b"MDMP").unwrap();
    assert!(spool.pending(Some("owner-a")).unwrap().is_empty());
}

#[test]
fn invalid_raw_policy_and_default_off_cannot_select_reports() {
    use native_crash_delivery::NativePrivacyPolicy;
    let root = tempfile::tempdir().unwrap();
    let spool = Spool::open(root.path().to_owned()).unwrap();
    let service = CrashService::new(spool, uuid::Uuid::new_v4(), None).unwrap();
    assert!(service.pending().unwrap().is_empty());
    assert!(service
        .set_privacy_policy(NativePrivacyPolicy {
            allowed: true,
            account_id: Some("owner-a".into()),
            consent: None,
        })
        .is_err());
    assert!(service.pending().unwrap().is_empty());
}

#[tokio::test(flavor = "current_thread")]
async fn withdrawal_cancels_inflight_raw_delivery_and_purges_report() {
    use std::sync::atomic::{AtomicBool, Ordering};
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let seen = Arc::new(AtomicBool::new(false));
    let release = Arc::new(AtomicBool::new(false));
    let (seen_server, release_server) = (seen.clone(), release.clone());
    let server = thread::spawn(move || {
        for incoming in listener.incoming().take(4) {
            let mut stream = incoming.unwrap();
            stream
                .set_read_timeout(Some(std::time::Duration::from_secs(10)))
                .unwrap();
            let mut buf = Vec::new();
            let mut chunk = [0; 4096];
            loop {
                let n = stream.read(&mut chunk).unwrap();
                if n == 0 {
                    break;
                }
                buf.extend_from_slice(&chunk[..n]);
                if let Some(end) = buf.windows(4).position(|x| x == b"\r\n\r\n") {
                    let h = String::from_utf8_lossy(&buf[..end]);
                    let len = h
                        .lines()
                        .find_map(|l| {
                            l.to_ascii_lowercase()
                                .strip_prefix("content-length: ")
                                .and_then(|v| v.parse::<usize>().ok())
                        })
                        .unwrap_or(0);
                    if buf.len() >= end + 4 + len {
                        break;
                    }
                }
            }
            let req = String::from_utf8_lossy(&buf);
            let body = if req.starts_with("GET /auth/session") {
                r#"{"principal":{"userId":"owner-a"}}"#
            } else if req.starts_with("POST /rpc/productAnalytics/reserve") {
                r#"{"json":{"allowed":true,"expiresAt":"2099-01-01T00:00:00Z"}}"#
            } else {
                seen_server.store(true, Ordering::SeqCst);
                while !release_server.load(Ordering::SeqCst) {
                    thread::sleep(std::time::Duration::from_millis(5));
                }
                "{}"
            };
            let _ = write!(
                stream,
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
        }
    });
    let root = tempfile::tempdir().unwrap();
    let spool = Spool::open(root.path().to_owned()).unwrap();
    let id = "00000000-0000-4000-8000-000000000001";
    spool
        .store_with_consent_for_test(
            id,
            Some("owner-a"),
            Some(test_consent()),
            br#"{"event_id":"00000000-0000-4000-8000-000000000001"}
{"type":"attachment","length":4}
MDMP"#,
        )
        .unwrap();
    let config = Configuration::new(
        "remote",
        &url,
        &format!("{url}/1").replace("http://", "http://key@"),
        true,
    )
    .unwrap();
    let service =
        Arc::new(CrashService::new(spool.clone(), uuid::Uuid::new_v4(), Some(config)).unwrap());
    service
        .set_identity(Some("Bearer owner-a".into()))
        .await
        .unwrap();
    service.set_privacy_policy(allow_raw("owner-a")).unwrap();
    let upload_service = service.clone();
    let upload = tokio::spawn(async move { upload_service.upload(id, "Bearer owner-a").await });
    tokio::time::timeout(std::time::Duration::from_secs(10), async {
        while !seen.load(Ordering::SeqCst) {
            tokio::time::sleep(std::time::Duration::from_millis(5)).await;
        }
    })
    .await
    .unwrap();
    service
        .set_privacy_policy(NativePrivacyPolicy::default())
        .unwrap();
    release.store(true, Ordering::SeqCst);
    assert!(upload.await.unwrap().is_err());
    server.join().unwrap();
    assert!(spool.pending(Some("owner-a")).unwrap().is_empty());
    assert!(service.pending().unwrap().is_empty());
}
