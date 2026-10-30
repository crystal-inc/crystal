use std::sync::{
    atomic::{AtomicBool, AtomicUsize, Ordering},
    mpsc, Condvar, Mutex as StdMutex,
};

use super::*;
use crate::store::testing::MemoryStore;

fn pair(generation: usize) -> IssuedPair {
    IssuedPair::parse(&serde_json::to_vec(&serde_json::json!({
        "accessToken": format!("fixture-access-{generation}"),
        "accessTokenExpiresAt": 3600000,
        "refreshToken": format!("fixture-refresh-{generation}"),
        "refreshTokenExpiresAt": 86400000,
        "principal": {"userId":"fixture-user", "sessionId":"fixture-session", "email":"fixture@example.com", "roles":["user"]}
    })).unwrap()).unwrap()
}

struct HeldExchange {
    generation: AtomicUsize,
    started: mpsc::SyncSender<()>,
    gate: Arc<(StdMutex<bool>, Condvar)>,
}

impl RefreshExchange for HeldExchange {
    fn exchange(&self, token: RefreshToken) -> ExchangeFuture<'_> {
        Box::pin(async move {
            let generation = self.generation.fetch_add(1, Ordering::SeqCst);
            // Replaying a spent fixture token fails, just like the real authority.
            assert_eq!(
                token,
                RefreshToken::new(format!("fixture-refresh-{generation}"))
            );
            if generation == 0 {
                self.started.send(()).unwrap();
                let gate = Arc::clone(&self.gate);
                tauri::async_runtime::spawn_blocking(move || {
                    let (lock, ready) = &*gate;
                    let _guard = ready
                        .wait_while(lock.lock().unwrap(), |released| !*released)
                        .unwrap();
                })
                .await
                .unwrap();
            }
            Ok(Some(pair(generation + 1)))
        })
    }
}

fn held_owner() -> (
    Arc<RefreshCoordinator>,
    Arc<MemoryStore>,
    Arc<HeldExchange>,
    mpsc::Receiver<()>,
) {
    let store = Arc::new(MemoryStore::default());
    store
        .save(&RefreshToken::new("fixture-refresh-0".into()))
        .unwrap();
    let (started, received) = mpsc::sync_channel(1);
    let exchange = Arc::new(HeldExchange {
        generation: AtomicUsize::new(0),
        started,
        gate: Arc::new((StdMutex::new(false), Condvar::new())),
    });
    (
        Arc::new(RefreshCoordinator::new(store.clone(), exchange.clone())),
        store,
        exchange,
        received,
    )
}

fn release(exchange: &HeldExchange) {
    let (lock, ready) = &*exchange.gate;
    *lock.lock().unwrap() = true;
    ready.notify_all();
}

#[test]
fn losing_the_document_receiver_does_not_lose_the_rotated_token() {
    let (owner, store, exchange, started) = held_owner();
    let old_document = owner.start();
    started
        .recv_timeout(std::time::Duration::from_secs(5))
        .unwrap();
    // The webview is replaced after the authority spent the token and before its response.
    drop(old_document);
    let new_document = owner.start();
    assert_eq!(exchange.generation.load(Ordering::SeqCst), 1);
    release(&exchange);
    let access = tauri::async_runtime::block_on(new_document)
        .unwrap()
        .unwrap()
        .unwrap();
    assert_eq!(
        serde_json::to_string(&access).unwrap(),
        "\"fixture-access-1\""
    );
    assert_eq!(
        store.load().unwrap(),
        Some(RefreshToken::new("fixture-refresh-1".into()))
    );
    assert_eq!(exchange.generation.load(Ordering::SeqCst), 1);
    tauri::async_runtime::block_on(owner.start())
        .unwrap()
        .unwrap();
    assert_eq!(exchange.generation.load(Ordering::SeqCst), 2);
}

#[test]
fn logout_and_new_sign_in_cannot_be_overwritten_by_a_late_refresh() {
    for sign_out in [false, true] {
        let (owner, store, exchange, started) = held_owner();
        let refreshing = owner.start();
        started
            .recv_timeout(std::time::Duration::from_secs(5))
            .unwrap();
        let writing_owner = owner.clone();
        let writing = tauri::async_runtime::spawn(async move {
            if sign_out {
                writing_owner.clear().await
            } else {
                writing_owner
                    .save(RefreshToken::new("fixture-new-family".into()))
                    .await
            }
        });
        release(&exchange);
        tauri::async_runtime::block_on(refreshing).unwrap().unwrap();
        tauri::async_runtime::block_on(writing).unwrap().unwrap();
        assert_eq!(
            store.load().unwrap(),
            if sign_out {
                None
            } else {
                Some(RefreshToken::new("fixture-new-family".into()))
            }
        );
    }
}

struct FixedExchange(Result<Option<IssuedPair>, RefreshError>);

impl RefreshExchange for FixedExchange {
    fn exchange(&self, _: RefreshToken) -> ExchangeFuture<'_> {
        Box::pin(async {
            match &self.0 {
                Ok(None) => Ok(None),
                Err(error) => Err(*error),
                _ => unreachable!(),
            }
        })
    }
}

#[test]
fn only_a_definitive_refusal_clears_the_kept_token() {
    for result in [
        Ok(None),
        Err(RefreshError::Network),
        Err(RefreshError::Http),
        Err(RefreshError::InvalidResponse),
    ] {
        let refused = matches!(result, Ok(None));
        let store = Arc::new(MemoryStore::default());
        store
            .save(&RefreshToken::new("fixture-refresh".into()))
            .unwrap();
        let owner = Arc::new(RefreshCoordinator::new(
            store.clone(),
            Arc::new(FixedExchange(result)),
        ));
        let _result = tauri::async_runtime::block_on(owner.start()).unwrap();
        assert_eq!(store.load().unwrap().is_none(), refused);
    }
}

#[test]
fn only_build_configured_http_loopback_or_https_origins_are_accepted() {
    for origin in [
        "https://api.crystal.design",
        "http://localhost:3011",
        "http://127.0.0.1:3111",
        "http://[::1]:3011",
    ] {
        assert_eq!(
            refresh_endpoint(origin).unwrap().path(),
            "/auth/native/refresh"
        );
    }
    for origin in [
        "http://example.com",
        "file:///tmp/test",
        "https://user:password@example.com",
        "https://example.com/path",
        "https://example.com/?secret=x",
        "https://example.com/#x",
    ] {
        assert_eq!(
            refresh_endpoint(origin).err(),
            Some(RefreshError::InvalidOrigin)
        );
    }
}

#[test]
fn malformed_response_and_errors_never_return_a_refresh_token() {
    let value = serde_json::to_value(pair(1).access_token).unwrap();
    assert_eq!(value, "fixture-access-1");
    assert_eq!(
        IssuedPair::parse(b"{\"refreshToken\":\"fixture-secret\"}").err(),
        Some(RefreshError::InvalidResponse)
    );
    assert_eq!(
        serde_json::to_string(&RefreshError::Network).unwrap(),
        "\"network\""
    );
}

#[test]
fn the_http_exchange_uses_the_fixed_native_route_without_cookies_or_redirects() {
    use std::{
        io::{Read, Write},
        net::TcpListener,
    };
    for (status, payload, expected_error) in [
        (200, serde_json::json!({
            "accessToken":"fixture-access-http", "accessTokenExpiresAt":3600000,
            "refreshToken":"fixture-refresh-http", "refreshTokenExpiresAt":86400000,
            "principal":{"userId":"fixture-user","sessionId":"fixture-session","email":"fixture@example.com","roles":["user"]}
        }).to_string(), None),
        (302, "{}".into(), Some(RefreshError::Http)),
        (500, "{}".into(), Some(RefreshError::Http)),
        (200, "{\"refreshToken\":\"fixture-secret\"}".into(), Some(RefreshError::InvalidResponse)),
    ] {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream.set_read_timeout(Some(std::time::Duration::from_secs(5))).unwrap();
            let mut request = Vec::new();
            loop {
                let mut chunk = [0; 1024];
                let length = stream.read(&mut chunk).unwrap();
                assert!(length > 0);
                request.extend_from_slice(&chunk[..length]);
                let text = String::from_utf8_lossy(&request);
                if let Some((headers, body)) = text.split_once("\r\n\r\n") {
                    let length: usize = headers.lines().find_map(|line| line.to_lowercase().strip_prefix("content-length: ").map(str::to_owned)).unwrap().parse().unwrap();
                    if body.len() >= length { break; }
                }
            }
            let request = String::from_utf8(request).unwrap();
            let (headers, body) = request.split_once("\r\n\r\n").unwrap();
            assert!(headers.starts_with("POST /auth/native/refresh HTTP/1.1\r\n"));
            assert!(headers.to_lowercase().contains("\r\norigin: tauri://localhost"));
            assert!(!headers.to_lowercase().contains("\r\ncookie:"));
            assert!(!headers.to_lowercase().contains("\r\nauthorization:"));
            assert_eq!(serde_json::from_str::<serde_json::Value>(body).unwrap(), serde_json::json!({"refreshToken":"fixture-refresh-request"}));
            write!(stream, "HTTP/1.1 {status} Fixture\r\nContent-Type: application/json\r\nLocation: /must-not-follow\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{payload}", payload.len()).unwrap();
        });
        let store = Arc::new(MemoryStore::default());
        store.save(&RefreshToken::new("fixture-refresh-request".into())).unwrap();
        let exchange = HttpRefreshExchange::new(&RefreshConfig { api_origin: origin }).unwrap();
        let owner = Arc::new(RefreshCoordinator::new(store.clone(), Arc::new(exchange)));
        let result = tauri::async_runtime::block_on(owner.start()).unwrap();
        match expected_error {
            Some(expected) => {
                assert_eq!(result.err(), Some(expected));
                assert_eq!(store.load().unwrap(), Some(RefreshToken::new("fixture-refresh-request".into())));
            }
            None => {
                assert_eq!(serde_json::to_string(&result.unwrap()).unwrap(), "\"fixture-access-http\"");
                assert_eq!(store.load().unwrap(), Some(RefreshToken::new("fixture-refresh-http".into())));
            }
        }
        server.join().unwrap();
    }
}

struct FailsFirstReplacement {
    store: MemoryStore,
    fail_next: AtomicBool,
    fail_clear: AtomicBool,
}

impl RefreshTokenStore for FailsFirstReplacement {
    fn load(&self) -> Result<Option<RefreshToken>, CredentialError> {
        self.store.load()
    }
    fn save(&self, token: &RefreshToken) -> Result<(), CredentialError> {
        if self.fail_next.swap(false, Ordering::SeqCst) {
            Err(CredentialError::StoreFailure)
        } else {
            self.store.save(token)
        }
    }
    fn clear(&self) -> Result<(), CredentialError> {
        if self.fail_clear.swap(false, Ordering::SeqCst) {
            Err(CredentialError::StoreFailure)
        } else {
            self.store.clear()
        }
    }
}

struct OnceSpentExchange(AtomicUsize);
impl RefreshExchange for OnceSpentExchange {
    fn exchange(&self, _: RefreshToken) -> ExchangeFuture<'_> {
        Box::pin(async {
            if self.0.fetch_add(1, Ordering::SeqCst) == 0 {
                Ok(Some(pair(1)))
            } else {
                Ok(None)
            }
        })
    }
}

#[test]
fn a_failed_replacement_save_is_retried_before_any_further_exchange() {
    let store = Arc::new(FailsFirstReplacement {
        store: MemoryStore::default(),
        fail_next: AtomicBool::new(false),
        fail_clear: AtomicBool::new(false),
    });
    store
        .save(&RefreshToken::new("fixture-refresh-0".into()))
        .unwrap();
    store.fail_next.store(true, Ordering::SeqCst);
    let exchange = Arc::new(OnceSpentExchange(AtomicUsize::new(0)));
    let owner = Arc::new(RefreshCoordinator::new(store.clone(), exchange.clone()));
    assert_eq!(
        tauri::async_runtime::block_on(owner.start()).unwrap().err(),
        Some(RefreshError::Store)
    );
    let retry = tauri::async_runtime::block_on(owner.start())
        .unwrap()
        .unwrap();
    assert_eq!(
        serde_json::to_string(&retry).unwrap(),
        "\"fixture-access-1\""
    );
    assert_eq!(exchange.0.load(Ordering::SeqCst), 1);
    assert_eq!(
        store.load().unwrap(),
        Some(RefreshToken::new("fixture-refresh-1".into()))
    );
}

#[test]
fn a_new_sign_in_owns_the_pending_credential_even_when_its_save_fails() {
    let store = Arc::new(FailsFirstReplacement {
        store: MemoryStore::default(),
        fail_next: AtomicBool::new(false),
        fail_clear: AtomicBool::new(false),
    });
    store
        .save(&RefreshToken::new("fixture-refresh-0".into()))
        .unwrap();
    store.fail_next.store(true, Ordering::SeqCst);
    let exchange = Arc::new(OnceSpentExchange(AtomicUsize::new(0)));
    let owner = Arc::new(RefreshCoordinator::new(store.clone(), exchange.clone()));
    assert_eq!(
        tauri::async_runtime::block_on(owner.start()).unwrap().err(),
        Some(RefreshError::Store)
    );
    store.fail_next.store(true, Ordering::SeqCst);
    assert_eq!(
        tauri::async_runtime::block_on(owner.save(RefreshToken::new("fixture-new-family".into()))),
        Err(CredentialError::StoreFailure)
    );
    assert_eq!(
        tauri::async_runtime::block_on(owner.load()).unwrap(),
        Some(RefreshToken::new("fixture-new-family".into()))
    );
    assert_eq!(exchange.0.load(Ordering::SeqCst), 1);
}

#[test]
fn clearing_a_failed_save_discards_its_pending_credential() {
    let store = Arc::new(FailsFirstReplacement {
        store: MemoryStore::default(),
        fail_next: AtomicBool::new(false),
        fail_clear: AtomicBool::new(false),
    });
    store
        .save(&RefreshToken::new("fixture-refresh-0".into()))
        .unwrap();
    store.fail_next.store(true, Ordering::SeqCst);
    let exchange = Arc::new(OnceSpentExchange(AtomicUsize::new(0)));
    let owner = Arc::new(RefreshCoordinator::new(store.clone(), exchange.clone()));
    assert_eq!(
        tauri::async_runtime::block_on(owner.start()).unwrap().err(),
        Some(RefreshError::Store)
    );
    tauri::async_runtime::block_on(owner.clear()).unwrap();
    assert_eq!(tauri::async_runtime::block_on(owner.load()).unwrap(), None);
    assert!(tauri::async_runtime::block_on(owner.start())
        .unwrap()
        .unwrap()
        .is_none());
    assert_eq!(exchange.0.load(Ordering::SeqCst), 1);
}

#[test]
fn an_http_deadline_releases_the_owner_for_both_header_and_body_stalls() {
    use std::{
        io::{Read, Write},
        net::TcpListener,
        time::Duration,
    };
    for body_stall in [false, true] {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let (started, waiting) = mpsc::sync_channel(1);
        let (release, held) = mpsc::sync_channel(1);
        let server = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let mut request = [0; 2048];
            assert!(socket.read(&mut request).unwrap() > 0);
            if body_stall {
                socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 1000\r\n\r\n{").unwrap();
                socket.flush().unwrap();
            }
            started.send(()).unwrap();
            held.recv_timeout(Duration::from_secs(5)).unwrap();
        });
        let store = Arc::new(MemoryStore::default());
        store
            .save(&RefreshToken::new("fixture-refresh-stall".into()))
            .unwrap();
        let exchange = HttpRefreshExchange::with_deadlines(
            &RefreshConfig { api_origin: origin },
            Duration::from_millis(80),
            Duration::from_millis(80),
        )
        .unwrap();
        let owner = Arc::new(RefreshCoordinator::new(store.clone(), Arc::new(exchange)));
        let pending = owner.start();
        let (finished, result) = mpsc::sync_channel(1);
        let waiter = std::thread::spawn(move || {
            finished
                .send(tauri::async_runtime::block_on(pending).unwrap())
                .unwrap();
        });
        waiting.recv_timeout(Duration::from_secs(5)).unwrap();
        let bounded = result.recv_timeout(Duration::from_secs(1)).ok();
        let before_socket_release = bounded.is_some();
        release.send(()).unwrap();
        let outcome =
            bounded.unwrap_or_else(|| result.recv_timeout(Duration::from_secs(5)).unwrap());
        waiter.join().unwrap();
        server.join().unwrap();
        assert!(
            before_socket_release,
            "native refresh remained blocked until the stalled socket closed"
        );
        assert_eq!(outcome.err(), Some(RefreshError::Network));
        assert_eq!(
            store.load().unwrap(),
            Some(RefreshToken::new("fixture-refresh-stall".into()))
        );
        tauri::async_runtime::block_on(owner.clear()).unwrap();
        assert_eq!(store.load().unwrap(), None);
    }
}

#[test]
fn a_failed_clear_is_retried_before_loading_or_spending_any_credential() {
    let store = Arc::new(FailsFirstReplacement {
        store: MemoryStore::default(),
        fail_next: AtomicBool::new(false),
        fail_clear: AtomicBool::new(false),
    });
    store
        .save(&RefreshToken::new("fixture-refresh-0".into()))
        .unwrap();
    store.fail_next.store(true, Ordering::SeqCst);
    let exchange = Arc::new(OnceSpentExchange(AtomicUsize::new(0)));
    let owner = Arc::new(RefreshCoordinator::new(store.clone(), exchange.clone()));
    assert_eq!(
        tauri::async_runtime::block_on(owner.start()).unwrap().err(),
        Some(RefreshError::Store)
    );
    store.fail_clear.store(true, Ordering::SeqCst);
    assert_eq!(
        tauri::async_runtime::block_on(owner.clear()),
        Err(CredentialError::StoreFailure)
    );
    assert!(tauri::async_runtime::block_on(owner.start())
        .unwrap()
        .unwrap()
        .is_none());
    assert_eq!(exchange.0.load(Ordering::SeqCst), 1);
    assert_eq!(store.load().unwrap(), None);
}
