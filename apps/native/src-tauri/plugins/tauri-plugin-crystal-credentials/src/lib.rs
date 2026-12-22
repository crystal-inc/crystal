//! Keeps the native app's session refresh token in the system credential store.
//!
//! The webview must never persist the refresh token itself (its storage is
//! readable by any script running in the page) so it asks this plugin to load,
//! save and clear it. The access token is not stored anywhere; it lives in
//! webview memory only.

#[cfg(not(target_vendor = "apple"))]
mod desktop;
#[cfg(target_vendor = "apple")]
mod keychain;
mod locked_store;
mod store;

use std::sync::Arc;

use tauri::{
    plugin::{Builder, TauriPlugin},
    Manager, Runtime, State,
};

#[cfg(target_vendor = "apple")]
pub use keychain::{KeychainIdentityStore, KeychainStore};
pub use store::{
    CredentialError, LocalLibraryIdentity, LocalLibraryIdentityStore, RefreshToken,
    RefreshTokenStore, REFRESH_TOKEN_ACCOUNT,
};

use locked_store::{LockedIdentityStore, LockedRefreshTokenStore, PROFILE_LOCK};

struct CredentialsState(Arc<LockedRefreshTokenStore>);

#[cfg(feature = "e2e-memory-store")]
fn volatile_session(service: &str) -> bool {
    volatile_session_allowed(|name| std::env::var(name).ok(), service)
}

/// Both opt-ins must be exactly `1`, and the service must be a worktree E2E
/// identity: never the release identity or a dev slot's.
#[cfg(any(test, feature = "e2e-memory-store"))]
fn volatile_session_allowed(env: impl Fn(&str) -> Option<String>, service: &str) -> bool {
    env("CRYSTAL_E2E_VOLATILE_SESSION").as_deref() == Some("1")
        && env("CRYSTAL_E2E_BACKGROUND").as_deref() == Some("1")
        && service.starts_with("com.crystal.design.dev.w")
}

// Only an explicitly opted-in, isolated editor test can use a process-local
// session. Never fall back to memory or files on a system store error.
fn session_store(service: String) -> Arc<dyn RefreshTokenStore> {
    #[cfg(feature = "e2e-memory-store")]
    if volatile_session(&service) {
        return Arc::new(store::testing::MemoryStore::default());
    }
    #[cfg(target_vendor = "apple")]
    let store = KeychainStore::new(service);
    #[cfg(not(target_vendor = "apple"))]
    let store = desktop::DesktopStore(service);
    Arc::new(store)
}

#[must_use]
pub fn library_identity_store(
    service: String,
    directory: std::path::PathBuf,
) -> Arc<dyn LocalLibraryIdentityStore> {
    #[cfg(feature = "e2e-memory-store")]
    if volatile_session(&service) {
        return Arc::new(store::testing::MemoryIdentityStore::default());
    }
    #[cfg(target_vendor = "apple")]
    let store = KeychainIdentityStore::new(service);
    #[cfg(not(target_vendor = "apple"))]
    let store = desktop::DesktopStore(service);
    Arc::new(LockedIdentityStore::new(Arc::new(store), directory))
}

/// Keep system credential operations off the main thread, including when the
/// credential store is unavailable or the device is locked.
async fn run_blocking<T: Send + 'static>(
    call: impl FnOnce() -> Result<T, CredentialError> + Send + 'static,
) -> Result<T, CredentialError> {
    tauri::async_runtime::spawn_blocking(call)
        .await
        .unwrap_or(Err(CredentialError::StoreFailure))
}

#[tauri::command]
async fn load_refresh_token(
    state: State<'_, CredentialsState>,
) -> Result<Option<RefreshToken>, CredentialError> {
    let store = Arc::clone(&state.0);
    run_blocking(move || store.load()).await
}

#[tauri::command]
async fn save_refresh_token(
    state: State<'_, CredentialsState>,
    token: RefreshToken,
) -> Result<(), CredentialError> {
    let store = Arc::clone(&state.0);
    run_blocking(move || store.save(&token)).await
}

#[tauri::command]
async fn clear_refresh_token(state: State<'_, CredentialsState>) -> Result<(), CredentialError> {
    let store = Arc::clone(&state.0);
    run_blocking(move || store.clear()).await
}

#[tauri::command]
async fn compare_exchange_refresh_token(
    state: State<'_, CredentialsState>,
    expected: Option<RefreshToken>,
    replacement: Option<RefreshToken>,
) -> Result<bool, CredentialError> {
    let store = Arc::clone(&state.0);
    run_blocking(move || store.compare_exchange(expected.as_ref(), replacement.as_ref())).await
}

#[must_use]
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("crystal-credentials")
        .setup(|app, _api| {
            // Read at RUN time from the running bundle's own config, so each
            // build (release, per-slot dev, per-worktree E2E) gets its own credential.
            let service = app.config().identifier.clone();
            let directory = app.path().app_local_data_dir()?;
            std::fs::create_dir_all(&directory)?;
            app.manage(CredentialsState(Arc::new(LockedRefreshTokenStore::new(
                session_store(service),
                directory.join(PROFILE_LOCK),
            ))));
            // Granted here rather than in the app's capability files because
            // the E2E config replaces the app capability list wholesale; the
            // session must survive in every build that signs in.
            app.add_capability(include_str!("../capabilities/credentials.json"))?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_refresh_token,
            save_refresh_token,
            clear_refresh_token,
            compare_exchange_refresh_token
        ])
        .build()
}

#[cfg(test)]
mod tests {
    use tauri::utils::acl::capability::Capability;

    /// The capability is added at run time, so nothing at build time checks
    /// it; a typo would only surface as a denied command in the running app.
    #[test]
    fn the_capability_grants_exactly_the_credential_commands() {
        let capability: Capability =
            serde_json::from_str(include_str!("../capabilities/credentials.json"))
                .expect("capability parses");
        let mut granted: Vec<String> = capability
            .permissions
            .iter()
            .map(|permission| permission.identifier().get().to_owned())
            .collect();
        granted.sort();
        assert_eq!(
            granted,
            [
                "crystal-credentials:allow-clear-refresh-token",
                "crystal-credentials:allow-compare-exchange-refresh-token",
                "crystal-credentials:allow-load-refresh-token",
                "crystal-credentials:allow-save-refresh-token",
            ]
        );
        assert_eq!(capability.windows, ["main"]);
    }

    #[test]
    fn a_volatile_session_needs_both_opt_ins_and_a_worktree_e2e_identity() {
        let env = |volatile: Option<&'static str>, background: Option<&'static str>| {
            move |name: &str| match name {
                "CRYSTAL_E2E_VOLATILE_SESSION" => volatile.map(str::to_owned),
                "CRYSTAL_E2E_BACKGROUND" => background.map(str::to_owned),
                _ => None,
            }
        };
        let worktree = "com.crystal.design.dev.w898c3b4ab794";
        assert!(super::volatile_session_allowed(
            env(Some("1"), Some("1")),
            worktree
        ));
        for service in [
            "com.crystal.design",
            "com.crystal.design.dev.s0",
            "com.crystal.design.dev",
        ] {
            assert!(
                !super::volatile_session_allowed(env(Some("1"), Some("1")), service),
                "{service} must keep the Keychain"
            );
        }
        for (volatile, background) in [
            (None, None),
            (Some("1"), None),
            (None, Some("1")),
            (Some("1"), Some("0")),
            (Some("true"), Some("1")),
        ] {
            assert!(!super::volatile_session_allowed(
                env(volatile, background),
                worktree
            ));
        }
    }
}
