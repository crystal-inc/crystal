//! Keeps the session refresh token of the native app in the macOS Keychain.
//!
//! The webview must never persist the refresh token itself — its storage is
//! readable by any script running in the page — so it asks this plugin to load,
//! save and clear it. The access token is not stored anywhere; it lives in
//! webview memory only.

mod keychain;
mod store;

use std::sync::Arc;

use tauri::{
    plugin::{Builder, TauriPlugin},
    Manager, Runtime, State,
};

pub use keychain::{KeychainIdentityStore, KeychainStore, REFRESH_TOKEN_ACCOUNT};
pub use store::{
    CredentialError, LocalLibraryIdentity, LocalLibraryIdentityStore, RefreshToken,
    RefreshTokenStore,
};

struct CredentialsState(Arc<dyn RefreshTokenStore>);

/// Run a store call off the command thread. A Keychain call can block on a
/// system prompt (locked keychain, access confirmation); a synchronous Tauri
/// command runs on the main thread and would freeze the window behind it.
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

#[must_use]
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("crystal-credentials")
        .setup(|app, _api| {
            // Read at RUN time from the running bundle's own config, so each
            // build (release, per-slot dev, per-worktree E2E) gets its own Keychain item.
            let service = app.config().identifier.clone();
            app.manage(CredentialsState(Arc::new(KeychainStore::new(service))));
            // Granted here rather than in the app's capability files because
            // the E2E config replaces the app capability list wholesale; the
            // session must survive in every build that signs in.
            app.add_capability(include_str!("../capabilities/credentials.json"))?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_refresh_token,
            save_refresh_token,
            clear_refresh_token
        ])
        .build()
}

#[cfg(test)]
mod tests {
    use tauri::utils::acl::capability::Capability;

    /// The capability is added at run time, so nothing at build time checks
    /// it; a typo would only surface as a denied command in the running app.
    #[test]
    fn the_capability_grants_exactly_the_three_commands() {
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
                "crystal-credentials:allow-load-refresh-token",
                "crystal-credentials:allow-save-refresh-token",
            ]
        );
        assert_eq!(capability.windows, ["main"]);
    }
}
