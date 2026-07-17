use std::sync::Arc;
use tauri::State;

use super::error::{PluginStoreCommandError, PluginStoreError};
use super::store::{PluginStore, PluginStoreState};
use super::types::{GrantState, Installation};

async fn with_store<T: Send + 'static>(
    state: State<'_, PluginStoreState>,
    operation: impl FnOnce(&mut PluginStore) -> Result<T, PluginStoreError> + Send + 'static,
) -> Result<T, PluginStoreCommandError> {
    let store = Arc::clone(&state.inner);
    tauri::async_runtime::spawn_blocking(move || {
        let mut store = store
            .lock()
            .map_err(|_| PluginStoreCommandError::StorageFailure)?;
        operation(&mut store).map_err(PluginStoreCommandError::from)
    })
    .await
    .map_err(|_| PluginStoreCommandError::StorageFailure)?
}

#[tauri::command]
pub(crate) async fn plugin_store_list(
    state: State<'_, PluginStoreState>,
) -> Result<Vec<Installation>, PluginStoreCommandError> {
    with_store(state, |store| store.list_active()).await
}

#[tauri::command]
pub(crate) async fn plugin_store_read(
    plugin_id: String,
    state: State<'_, PluginStoreState>,
) -> Result<Option<Installation>, PluginStoreCommandError> {
    with_store(state, move |store| store.read_active(&plugin_id)).await
}

#[tauri::command]
pub(crate) async fn plugin_store_activate(
    installation: Installation,
    expected_active_digest: Option<String>,
    state: State<'_, PluginStoreState>,
) -> Result<(), PluginStoreCommandError> {
    with_store(state, move |store| {
        store.activate(&installation, expected_active_digest.as_deref())
    })
    .await
}

#[tauri::command]
pub(crate) async fn plugin_store_update_grants(
    grants: GrantState,
    expected_active_digest: String,
    state: State<'_, PluginStoreState>,
) -> Result<(), PluginStoreCommandError> {
    with_store(state, move |store| {
        store.update_grants(&grants, &expected_active_digest)
    })
    .await
}

#[tauri::command]
pub(crate) async fn plugin_store_remove(
    plugin_id: String,
    expected_active_digest: String,
    state: State<'_, PluginStoreState>,
) -> Result<(), PluginStoreCommandError> {
    with_store(state, move |store| {
        store.remove(&plugin_id, &expected_active_digest)
    })
    .await
}
