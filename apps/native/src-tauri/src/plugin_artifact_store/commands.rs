use std::sync::Arc;
use tauri::State;

use super::error::{PluginArtifactStoreCommandError, PluginArtifactStoreError};
use super::store::{FileSystemPluginArtifactStore, PluginArtifactStoreState};
use super::types::{GrantState, Installation};

async fn with_store<T: Send + 'static>(
    state: State<'_, PluginArtifactStoreState>,
    operation: impl FnOnce(&mut FileSystemPluginArtifactStore) -> Result<T, PluginArtifactStoreError>
        + Send
        + 'static,
) -> Result<T, PluginArtifactStoreCommandError> {
    let store = Arc::clone(&state.inner);
    tauri::async_runtime::spawn_blocking(move || {
        let mut store = store
            .lock()
            .map_err(|_| PluginArtifactStoreCommandError::StorageFailure)?;
        operation(&mut store).map_err(PluginArtifactStoreCommandError::from)
    })
    .await
    .map_err(|_| PluginArtifactStoreCommandError::StorageFailure)?
}

#[tauri::command]
pub(crate) async fn plugin_artifact_store_list(
    state: State<'_, PluginArtifactStoreState>,
) -> Result<Vec<Installation>, PluginArtifactStoreCommandError> {
    with_store(state, |store| store.list_active()).await
}

#[tauri::command]
pub(crate) async fn plugin_artifact_store_read(
    plugin_id: String,
    state: State<'_, PluginArtifactStoreState>,
) -> Result<Option<Installation>, PluginArtifactStoreCommandError> {
    with_store(state, move |store| store.read_active(&plugin_id)).await
}

#[tauri::command]
pub(crate) async fn plugin_artifact_store_activate(
    installation: Installation,
    expected_active_digest: Option<String>,
    state: State<'_, PluginArtifactStoreState>,
) -> Result<(), PluginArtifactStoreCommandError> {
    with_store(state, move |store| {
        store.activate(&installation, expected_active_digest.as_deref())
    })
    .await
}

#[tauri::command]
pub(crate) async fn plugin_artifact_store_update_grants(
    grants: GrantState,
    expected_active_digest: String,
    state: State<'_, PluginArtifactStoreState>,
) -> Result<(), PluginArtifactStoreCommandError> {
    with_store(state, move |store| {
        store.update_grants(&grants, &expected_active_digest)
    })
    .await
}

#[tauri::command]
pub(crate) async fn plugin_artifact_store_remove(
    plugin_id: String,
    expected_active_digest: String,
    state: State<'_, PluginArtifactStoreState>,
) -> Result<(), PluginArtifactStoreCommandError> {
    with_store(state, move |store| {
        store.remove(&plugin_id, &expected_active_digest)
    })
    .await
}
