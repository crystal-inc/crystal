use std::{collections::BTreeSet, fmt};

#[cfg(target_os = "macos")]
use std::path::Path;

use serde::{Deserialize, Serialize};
#[cfg(target_os = "macos")]
use tauri::State;

#[cfg(target_os = "macos")]
use crate::plugin_store::{read_installed_manifest, PluginStoreState};

#[cfg(target_os = "macos")]
mod macos;

const MAX_EXECUTION_REQUEST_BYTES: usize = 20 * 1024 * 1024;

#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct SandboxLimits {
    pub(crate) memory_bytes: u64,
    pub(crate) cpu_millis: u64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct SandboxLaunchRequest {
    pub(crate) plugin_id: String,
    pub(crate) artifact_digest: [u8; 32],
    pub(crate) declared_permissions: BTreeSet<String>,
    pub(crate) granted_permissions: BTreeSet<String>,
    pub(crate) limits: SandboxLimits,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct LaunchSpec {
    pub(crate) plugin_id: String,
    pub(crate) artifact_digest: [u8; 32],
    pub(crate) granted_permissions: BTreeSet<String>,
    pub(crate) limits: SandboxLimits,
    pub(crate) ipc_secret: [u8; 32],
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum IsolationFailure {
    Unavailable(String),
    Policy(String),
    Spawn(String),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum HandshakeFailure {
    WrongSecret,
    InvalidProtocol,
    Closed,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum ExecutionFailure {
    Closed,
    InvalidProtocol,
    Runtime(String),
}

pub(crate) trait SandboxedProcess {
    fn authenticate(&mut self, secret: &[u8; 32]) -> Result<(), HandshakeFailure>;
    fn execute(&mut self, secret: &[u8; 32], request: &[u8]) -> Result<Vec<u8>, ExecutionFailure>;
    fn is_alive(&mut self) -> bool;
    fn kill(&mut self);
}

#[derive(Clone, Copy, Debug, Default)]
pub(crate) struct OsSecretSource;

impl SecretSource for OsSecretSource {
    fn secret(&self) -> Result<[u8; 32], String> {
        let mut secret = [0_u8; 32];
        getrandom::fill(&mut secret)
            .map_err(|error| format!("OS randomness unavailable: {error}"))?;
        Ok(secret)
    }
}

pub(crate) trait IsolationAdapter {
    type Process: SandboxedProcess;

    fn launch(&self, spec: &LaunchSpec) -> Result<Self::Process, IsolationFailure>;
}

pub(crate) trait SecretSource {
    fn secret(&self) -> Result<[u8; 32], String>;
}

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

#[derive(Debug)]
pub(crate) struct SandboxLaunchError {
    kind: SandboxLaunchErrorKind,
    message: String,
}

impl SandboxLaunchError {
    fn new(kind: SandboxLaunchErrorKind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
        }
    }
}

impl fmt::Display for SandboxLaunchError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "{:?}: {}", self.kind, self.message)
    }
}

impl std::error::Error for SandboxLaunchError {}

pub(crate) struct PluginSandboxLauncher<A, S> {
    adapter: A,
    secrets: S,
}

impl<A, S> PluginSandboxLauncher<A, S>
where
    A: IsolationAdapter,
    S: SecretSource,
{
    pub(crate) const fn new(adapter: A, secrets: S) -> Self {
        Self { adapter, secrets }
    }

    pub(crate) fn launch(
        &self,
        request: SandboxLaunchRequest,
    ) -> Result<SandboxHandle<A::Process>, SandboxLaunchError> {
        validate_request(&request)?;
        if !request
            .granted_permissions
            .is_subset(&request.declared_permissions)
        {
            return Err(SandboxLaunchError::new(
                SandboxLaunchErrorKind::CapabilityMismatch,
                "granted permissions must be a subset of the installed manifest",
            ));
        }
        let secret = self.secrets.secret().map_err(|message| {
            SandboxLaunchError::new(SandboxLaunchErrorKind::RuntimeUnavailable, message)
        })?;
        let spec = LaunchSpec {
            plugin_id: request.plugin_id.clone(),
            artifact_digest: request.artifact_digest,
            granted_permissions: request.granted_permissions,
            limits: request.limits,
            ipc_secret: secret,
        };
        let mut process = self.adapter.launch(&spec).map_err(map_isolation_failure)?;
        if !process.is_alive() {
            process.kill();
            return Err(SandboxLaunchError::new(
                SandboxLaunchErrorKind::PrematureExit,
                "sandbox helper exited before the authenticated handshake",
            ));
        }
        if let Err(error) = process.authenticate(&secret) {
            process.kill();
            return Err(SandboxLaunchError::new(
                SandboxLaunchErrorKind::HandshakeFailed,
                format!("authenticated helper handshake failed: {error:?}"),
            ));
        }
        if !process.is_alive() {
            process.kill();
            return Err(SandboxLaunchError::new(
                SandboxLaunchErrorKind::PrematureExit,
                "sandbox helper exited during the authenticated handshake",
            ));
        }
        Ok(SandboxHandle { secret, process })
    }
}

pub(crate) struct SandboxHandle<P: SandboxedProcess> {
    secret: [u8; 32],
    process: P,
}

impl<P: SandboxedProcess> SandboxHandle<P> {
    pub(crate) fn execute(&mut self, request: &[u8]) -> Result<Vec<u8>, ExecutionFailure> {
        self.process.execute(&self.secret, request)
    }
}

impl<P: SandboxedProcess> fmt::Debug for SandboxHandle<P> {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("SandboxHandle")
            .finish_non_exhaustive()
    }
}

impl<P: SandboxedProcess> Drop for SandboxHandle<P> {
    fn drop(&mut self) {
        self.process.kill();
    }
}

fn validate_request(request: &SandboxLaunchRequest) -> Result<(), SandboxLaunchError> {
    if request.plugin_id.is_empty() || request.plugin_id.contains('\0') {
        return Err(SandboxLaunchError::new(
            SandboxLaunchErrorKind::InvalidRequest,
            "plugin ID must be a non-empty opaque string",
        ));
    }
    if request.limits.memory_bytes < 1024 * 1024
        || request.limits.memory_bytes > 256 * 1024 * 1024
        || request.limits.cpu_millis == 0
        || request.limits.cpu_millis > 30_000
    {
        return Err(SandboxLaunchError::new(
            SandboxLaunchErrorKind::InvalidRequest,
            "sandbox limits are outside the supported policy",
        ));
    }
    Ok(())
}

fn map_isolation_failure(failure: IsolationFailure) -> SandboxLaunchError {
    match failure {
        IsolationFailure::Unavailable(message) => {
            SandboxLaunchError::new(SandboxLaunchErrorKind::RuntimeUnavailable, message)
        }
        IsolationFailure::Policy(message) | IsolationFailure::Spawn(message) => {
            SandboxLaunchError::new(SandboxLaunchErrorKind::IsolationFailed, message)
        }
    }
}

#[cfg(target_os = "macos")]
pub(crate) struct PlatformSandboxState {
    launcher: Result<PluginSandboxLauncher<macos::MacOsIsolationAdapter, OsSecretSource>, String>,
}

#[cfg(target_os = "macos")]
impl PlatformSandboxState {
    pub(crate) fn new(resource_dir: &Path) -> Self {
        Self {
            launcher: macos::MacOsIsolationAdapter::from_resource_dir(resource_dir)
                .map(|adapter| PluginSandboxLauncher::new(adapter, OsSecretSource))
                .map_err(|failure| format!("{failure:?}")),
        }
    }
}

#[cfg(target_os = "macos")]
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct SandboxExecuteCommand {
    plugin_id: String,
    artifact_digest: String,
    limits: SandboxLimits,
    request: Vec<u8>,
}

#[cfg(target_os = "macos")]
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SandboxCommandError {
    kind: SandboxLaunchErrorKind,
    message: String,
}

impl Serialize for SandboxLaunchErrorKind {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        serializer.serialize_str(match self {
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
        })
    }
}

#[cfg(target_os = "macos")]
#[tauri::command]
pub(crate) async fn plugin_sandbox_execute(
    input: SandboxExecuteCommand,
    state: State<'_, PlatformSandboxState>,
    store: State<'_, PluginStoreState>,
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
    let mut handle = launcher
        .launch(request)
        .map_err(|error| SandboxCommandError {
            kind: error.kind,
            message: error.message,
        })?;
    handle.execute(&input.request).map_err(|error| {
        command_error(
            SandboxLaunchErrorKind::IsolationFailed,
            format!("authenticated guest execution failed: {error:?}"),
        )
    })
}

#[cfg(target_os = "macos")]
fn command_error(kind: SandboxLaunchErrorKind, message: impl Into<String>) -> SandboxCommandError {
    SandboxCommandError {
        kind,
        message: message.into(),
    }
}

#[cfg(target_os = "macos")]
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
    use std::{
        collections::BTreeSet,
        sync::{Arc, Mutex},
    };

    use super::*;

    #[derive(Default)]
    struct FakeAdapter {
        outcome: Mutex<Option<Result<FakeProcess, IsolationFailure>>>,
        launches: Mutex<Vec<LaunchSpec>>,
    }

    impl IsolationAdapter for FakeAdapter {
        type Process = FakeProcess;

        fn launch(&self, spec: &LaunchSpec) -> Result<Self::Process, IsolationFailure> {
            self.launches.lock().unwrap().push(spec.clone());
            self.outcome.lock().unwrap().take().unwrap()
        }
    }

    #[derive(Clone)]
    struct FakeProcess {
        handshake: Result<(), HandshakeFailure>,
        alive: bool,
        killed: Arc<Mutex<bool>>,
    }

    impl SandboxedProcess for FakeProcess {
        fn authenticate(&mut self, _secret: &[u8; 32]) -> Result<(), HandshakeFailure> {
            self.handshake.clone()
        }

        fn execute(
            &mut self,
            secret: &[u8; 32],
            request: &[u8],
        ) -> Result<Vec<u8>, ExecutionFailure> {
            if secret != &[9; 32] || request != b"request" {
                return Err(ExecutionFailure::InvalidProtocol);
            }
            Ok(b"response".to_vec())
        }

        fn is_alive(&mut self) -> bool {
            self.alive
        }

        fn kill(&mut self) {
            *self.killed.lock().unwrap() = true;
        }
    }

    struct FixedSecret([u8; 32]);

    impl SecretSource for FixedSecret {
        fn secret(&self) -> Result<[u8; 32], String> {
            Ok(self.0)
        }
    }

    fn request() -> SandboxLaunchRequest {
        SandboxLaunchRequest {
            plugin_id: "plugin.example".into(),
            artifact_digest: [7; 32],
            declared_permissions: BTreeSet::from(["document:read".into()]),
            granted_permissions: BTreeSet::from(["document:read".into()]),
            limits: SandboxLimits {
                memory_bytes: 64 * 1024 * 1024,
                cpu_millis: 2_000,
            },
        }
    }

    #[test]
    fn launches_only_through_the_platform_adapter_and_authenticates_ipc() {
        let killed = Arc::new(Mutex::new(false));
        let adapter = FakeAdapter {
            outcome: Mutex::new(Some(Ok(FakeProcess {
                handshake: Ok(()),
                alive: true,
                killed: Arc::clone(&killed),
            }))),
            ..Default::default()
        };
        let launcher = PluginSandboxLauncher::new(adapter, FixedSecret([9; 32]));
        let _handle = launcher.launch(request()).unwrap();
        assert!(!*killed.lock().unwrap());
    }

    #[test]
    fn isolation_unavailability_is_terminal() {
        let adapter = FakeAdapter {
            outcome: Mutex::new(Some(Err(IsolationFailure::Unavailable(
                "policy missing".into(),
            )))),
            ..Default::default()
        };
        let error = PluginSandboxLauncher::new(adapter, FixedSecret([9; 32]))
            .launch(request())
            .unwrap_err();
        assert_eq!(error.kind, SandboxLaunchErrorKind::RuntimeUnavailable);
    }

    #[test]
    fn kills_process_on_handshake_failure_or_premature_exit() {
        for process in [
            FakeProcess {
                handshake: Err(HandshakeFailure::WrongSecret),
                alive: true,
                killed: Arc::new(Mutex::new(false)),
            },
            FakeProcess {
                handshake: Ok(()),
                alive: false,
                killed: Arc::new(Mutex::new(false)),
            },
        ] {
            let killed = Arc::clone(&process.killed);
            let adapter = FakeAdapter {
                outcome: Mutex::new(Some(Ok(process))),
                ..Default::default()
            };
            assert!(PluginSandboxLauncher::new(adapter, FixedSecret([9; 32]))
                .launch(request())
                .is_err());
            assert!(*killed.lock().unwrap());
        }
    }

    #[test]
    fn rejects_capability_mismatch_before_launch() {
        let adapter = FakeAdapter::default();
        let mut request = request();
        request
            .granted_permissions
            .insert("network:https://example.com".into());
        let error = PluginSandboxLauncher::new(adapter, FixedSecret([9; 32]))
            .launch(request)
            .unwrap_err();
        assert_eq!(error.kind, SandboxLaunchErrorKind::CapabilityMismatch);
    }

    #[cfg(target_os = "macos")]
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

    #[test]
    fn executes_only_on_the_authenticated_helper_and_kills_it_on_close() {
        let killed = Arc::new(Mutex::new(false));
        let adapter = FakeAdapter {
            outcome: Mutex::new(Some(Ok(FakeProcess {
                handshake: Ok(()),
                alive: true,
                killed: Arc::clone(&killed),
            }))),
            ..Default::default()
        };
        let mut handle = PluginSandboxLauncher::new(adapter, FixedSecret([9; 32]))
            .launch(request())
            .unwrap();
        assert_eq!(handle.execute(b"request").unwrap(), b"response");
        drop(handle);
        assert!(*killed.lock().unwrap());
    }
}
