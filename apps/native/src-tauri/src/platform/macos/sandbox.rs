use std::{collections::BTreeSet, path::Path};

use serde::{Deserialize, Serialize};
use tauri::State;

use crystal_plugin_runtime_native::host::sandbox::{
    ExecutionFailure, MacOsIsolationAdapter, MacOsSandboxConfig, OsSecretSource,
    PluginSandboxLauncher, SandboxLaunchErrorKind as LauncherErrorKind, SandboxLaunchRequest,
    SandboxLimits,
};

use crate::plugin_artifact_store::{read_installed_manifest, PluginArtifactStoreState};

const MAX_EXECUTION_REQUEST_BYTES: usize = 20 * 1024 * 1024;

/// The bundled XPC service's identity — this app's values, derived from its bundle id
/// and passed to the crate's `build-macos-host.sh` in `build.rs`.
const PLUGIN_HOST_SERVICE_NAME: &str = env!("CRYSTAL_PLUGIN_HOST_BUNDLE_ID");

fn plugin_host_code_signing_requirement(service_name: &str) -> String {
    format!("identifier \"{service_name}\"")
}

pub(crate) struct PlatformSandboxState {
    launcher: Result<PluginSandboxLauncher<MacOsIsolationAdapter, OsSecretSource>, String>,
}

impl PlatformSandboxState {
    pub(crate) fn new(resource_dir: &Path) -> Self {
        let config = MacOsSandboxConfig {
            service_name: PLUGIN_HOST_SERVICE_NAME.to_owned(),
            code_signing_requirement: plugin_host_code_signing_requirement(
                PLUGIN_HOST_SERVICE_NAME,
            ),
        };
        Self {
            launcher: MacOsIsolationAdapter::new(config, resource_dir)
                .map(|adapter| PluginSandboxLauncher::new(adapter, OsSecretSource))
                .map_err(|failure| format!("{failure:?}")),
        }
    }
}

/// The frontend-facing launch error kind (serialized to the plugin UI). Covers the
/// launcher's failures plus the store/authority failures this command derives.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum SandboxLaunchErrorKind {
    InvalidRequest,
    CapabilityMismatch,
    RuntimeUnavailable,
    IsolationFailed,
    HandshakeFailed,
    PrematureExit,
    ArtifactUnavailable,
    ArtifactChanged,
    ArtifactInvalid,
    GrantMismatch,
}

impl SandboxLaunchErrorKind {
    fn as_str(self) -> &'static str {
        match self {
            Self::InvalidRequest => "InvalidRequest",
            Self::CapabilityMismatch => "CapabilityMismatch",
            Self::RuntimeUnavailable => "RuntimeUnavailable",
            Self::IsolationFailed => "IsolationFailed",
            Self::HandshakeFailed => "HandshakeFailed",
            Self::PrematureExit => "PrematureExit",
            Self::ArtifactUnavailable => "ArtifactUnavailable",
            Self::ArtifactChanged => "ArtifactChanged",
            Self::ArtifactInvalid => "ArtifactInvalid",
            Self::GrantMismatch => "GrantMismatch",
        }
    }
}

impl From<LauncherErrorKind> for SandboxLaunchErrorKind {
    fn from(kind: LauncherErrorKind) -> Self {
        match kind {
            LauncherErrorKind::InvalidRequest => Self::InvalidRequest,
            LauncherErrorKind::CapabilityMismatch => Self::CapabilityMismatch,
            LauncherErrorKind::RuntimeUnavailable => Self::RuntimeUnavailable,
            LauncherErrorKind::IsolationFailed => Self::IsolationFailed,
            LauncherErrorKind::HandshakeFailed => Self::HandshakeFailed,
            LauncherErrorKind::PrematureExit => Self::PrematureExit,
        }
    }
}

impl Serialize for SandboxLaunchErrorKind {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        serializer.serialize_str(self.as_str())
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SandboxCommandError {
    kind: SandboxLaunchErrorKind,
    message: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct SandboxExecuteCommand {
    plugin_id: String,
    artifact_digest: String,
    limits: SandboxLimits,
    request: Vec<u8>,
}

/// Launch the plugin's guest and run one request on it. Re-derives the plugin's
/// authority (manifest + persisted grants) from the store, hands the crate launcher an
/// authorized request, and maps every failure to a stable frontend code.
#[tauri::command]
pub(crate) async fn plugin_sandbox_execute(
    input: SandboxExecuteCommand,
    state: State<'_, PlatformSandboxState>,
    store: State<'_, PluginArtifactStoreState>,
) -> Result<Vec<u8>, SandboxCommandError> {
    if input.request.len() > MAX_EXECUTION_REQUEST_BYTES {
        return Err(command_error(
            SandboxLaunchErrorKind::InvalidRequest,
            "guest execution request exceeds the host ceiling",
        ));
    }
    let digest = parse_digest(&input.artifact_digest).ok_or_else(|| {
        command_error(
            SandboxLaunchErrorKind::InvalidRequest,
            "artifact digest must be lowercase SHA-256",
        )
    })?;
    let installation = store
        .read_active(input.plugin_id.clone())
        .await
        .map_err(|_| {
            command_error(
                SandboxLaunchErrorKind::ArtifactUnavailable,
                "installed plugin is unavailable",
            )
        })?
        .ok_or_else(|| {
            command_error(
                SandboxLaunchErrorKind::ArtifactUnavailable,
                "installed plugin is unavailable",
            )
        })?;
    if installation.artifact.digest != input.artifact_digest {
        return Err(command_error(
            SandboxLaunchErrorKind::ArtifactChanged,
            "installed plugin digest changed before launch",
        ));
    }
    let manifest = read_installed_manifest(&installation.artifact.package_bytes).map_err(|_| {
        command_error(
            SandboxLaunchErrorKind::ArtifactInvalid,
            "installed plugin manifest is invalid",
        )
    })?;
    if manifest.id != installation.artifact.plugin_id
        || manifest.version != installation.artifact.version
    {
        return Err(command_error(
            SandboxLaunchErrorKind::ArtifactInvalid,
            "installed plugin identity does not match its manifest",
        ));
    }
    let declared_permissions: BTreeSet<String> = manifest.permissions.into_iter().collect();
    let granted_permissions: BTreeSet<String> =
        installation.grants.permissions.into_iter().collect();
    if !granted_permissions.is_subset(&declared_permissions) {
        return Err(command_error(
            SandboxLaunchErrorKind::GrantMismatch,
            "persisted grants are not a subset of the installed manifest",
        ));
    }
    let launcher = state.launcher.as_ref().map_err(|message| {
        command_error(SandboxLaunchErrorKind::RuntimeUnavailable, message.clone())
    })?;
    let request = SandboxLaunchRequest {
        plugin_id: input.plugin_id,
        artifact_digest: digest,
        declared_permissions,
        granted_permissions,
        limits: input.limits,
    };
    let mut handle = launcher.launch(request).map_err(|error| SandboxCommandError {
        kind: error.kind().into(),
        message: error.message().to_owned(),
    })?;
    handle.execute(&input.request).map_err(|error: ExecutionFailure| {
        command_error(
            SandboxLaunchErrorKind::IsolationFailed,
            format!("authenticated guest execution failed: {error:?}"),
        )
    })
}

fn command_error(kind: SandboxLaunchErrorKind, message: impl Into<String>) -> SandboxCommandError {
    SandboxCommandError {
        kind,
        message: message.into(),
    }
}

fn parse_digest(value: &str) -> Option<[u8; 32]> {
    if value.len() != 64
        || value
            .bytes()
            .any(|byte| !byte.is_ascii_hexdigit() || byte.is_ascii_uppercase())
    {
        return None;
    }
    let mut digest = [0_u8; 32];
    for (index, target) in digest.iter_mut().enumerate() {
        *target = u8::from_str_radix(&value[index * 2..index * 2 + 2], 16).ok()?;
    }
    Some(digest)
}

#[cfg(test)]
mod tests {
    use super::{
        plugin_host_code_signing_requirement, SandboxExecuteCommand, PLUGIN_HOST_SERVICE_NAME,
    };

    #[test]
    fn derives_the_service_name_from_the_optional_app_bundle_id() {
        let app_bundle_id = std::env::var("CRYSTAL_E2E_BUNDLE_ID")
            .unwrap_or_else(|_| "com.crystal.design".to_owned());

        assert_eq!(
            PLUGIN_HOST_SERVICE_NAME,
            format!("{app_bundle_id}.plugin-host")
        );
    }

    #[test]
    fn derives_the_signing_requirement_from_the_service_name() {
        assert_eq!(
            plugin_host_code_signing_requirement("com.crystal.test.plugin-host"),
            "identifier \"com.crystal.test.plugin-host\""
        );
    }

    #[test]
    fn command_payload_cannot_supply_declared_or_granted_permissions() {
        let payload = serde_json::json!({
            "pluginId": "plugin.example",
            "artifactDigest": "0".repeat(64),
            "declaredPermissions": ["network"],
            "grantedPermissions": ["network"],
            "limits": { "memoryBytes": 64 * 1024 * 1024, "cpuMillis": 2_000 },
            "request": []
        });

        assert!(serde_json::from_value::<SandboxExecuteCommand>(payload).is_err());
    }
}
