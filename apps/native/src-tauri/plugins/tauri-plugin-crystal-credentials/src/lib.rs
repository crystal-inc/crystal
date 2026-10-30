//! Keeps the session refresh token of the native app in the macOS Keychain.
//!
//! The webview must never persist the refresh token itself — its storage is
//! readable by any script running in the page — so it asks this plugin to load,
//! save and clear it. The access token is not stored anywhere; it lives in
//! webview memory only.

mod keychain;
mod refresh;
mod store;

use std::sync::Arc;

use refresh::{AccessToken, HttpRefreshExchange, RefreshConfig, RefreshCoordinator, RefreshError};
use tauri::{
    plugin::{Builder, TauriPlugin},
    Manager, Runtime, State,
};

pub use keychain::{KeychainStore, REFRESH_TOKEN_ACCOUNT};
pub use store::{CredentialError, RefreshToken, RefreshTokenStore};

struct CredentialsState(Arc<RefreshCoordinator>);

/// Run a store call off the command thread. A Keychain call can block on a
/// system prompt (locked keychain, access confirmation); a synchronous Tauri
/// command runs on the main thread and would freeze the window behind it.
pub(crate) async fn run_blocking<T: Send + 'static>(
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
    state.0.load().await
}

#[tauri::command]
async fn save_refresh_token(
    state: State<'_, CredentialsState>,
    token: RefreshToken,
) -> Result<(), CredentialError> {
    state.0.save(token).await
}

#[tauri::command]
async fn clear_refresh_token(state: State<'_, CredentialsState>) -> Result<(), CredentialError> {
    state.0.clear().await
}

#[tauri::command]
async fn refresh_access_token(
    state: State<'_, CredentialsState>,
) -> Result<Option<AccessToken>, RefreshError> {
    state.0.start().await.map_err(|_| RefreshError::Network)?
}

#[must_use]
pub fn init<R: Runtime>() -> TauriPlugin<R, serde_json::Value> {
    with_store(|service| Arc::new(KeychainStore::new(service)))
}

fn with_store<R: Runtime>(
    store: impl FnOnce(String) -> Arc<dyn RefreshTokenStore> + Send + 'static,
) -> TauriPlugin<R, serde_json::Value> {
    Builder::<R, serde_json::Value>::new("crystal-credentials")
        .setup(move |app, _api| {
            // Read at RUN time from the running bundle's own config, so each
            // build (release, per-slot dev, per-worktree E2E) gets its own Keychain item.
            let service = app.config().identifier.clone();
            let config: RefreshConfig = app
                .config()
                .plugins
                .0
                .get("crystal-credentials")
                .cloned()
                .map(serde_json::from_value)
                .transpose()?
                .unwrap_or_default();
            let exchange = HttpRefreshExchange::new(&config)
                .map_err(|_| std::io::Error::other("invalid native session configuration"))?;
            app.manage(CredentialsState(Arc::new(RefreshCoordinator::new(
                store(service),
                Arc::new(exchange),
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
            refresh_access_token
        ])
        .build()
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;
    use tauri::utils::acl::capability::Capability;

    #[test]
    fn plugin_starts_with_the_real_lifecycle_configuration_shape() {
        let mut context = tauri::test::mock_context(tauri::test::noop_assets());
        // Mock contexts have no build-generated plugin manifest. Install the
        // same four command permissions before exercising dynamic capability setup.
        let permissions = [
            "load_refresh_token",
            "save_refresh_token",
            "clear_refresh_token",
            "refresh_access_token",
        ]
        .into_iter()
        .map(|command| {
            let identifier = format!("allow-{}", command.replace('_', "-"));
            (
                identifier.clone(),
                tauri::utils::acl::Permission {
                    identifier,
                    commands: tauri::utils::acl::Commands {
                        allow: vec![command.into()],
                        ..Default::default()
                    },
                    ..Default::default()
                },
            )
        })
        .collect();
        *context.runtime_authority_mut() = tauri::ipc::RuntimeAuthority::new(
            std::collections::BTreeMap::from([(
                "crystal-credentials".into(),
                tauri::utils::acl::manifest::Manifest {
                    permissions,
                    ..Default::default()
                },
            )]),
            Default::default(),
        );
        context.config_mut().plugins.0.insert(
            "crystal-credentials".into(),
            serde_json::json!({ "apiOrigin": "http://localhost:3011" }),
        );
        let plugin = super::with_store(|_| Arc::new(crate::store::testing::MemoryStore::default()));
        let app = tauri::test::mock_builder().plugin(plugin).build(context);
        assert!(
            app.is_ok(),
            "plugin initialization failed: {}",
            app.err().map(|error| error.to_string()).unwrap_or_default()
        );
    }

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
                "crystal-credentials:allow-load-refresh-token",
                "crystal-credentials:allow-refresh-access-token",
                "crystal-credentials:allow-save-refresh-token",
            ]
        );
        assert_eq!(capability.windows, ["main"]);
    }
}
