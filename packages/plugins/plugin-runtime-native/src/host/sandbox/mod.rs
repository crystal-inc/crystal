//! Launches an isolated guest process and drives its authenticated handshake.
//!
//! [`PluginSandboxLauncher`] is generic over an [`IsolationAdapter`] (the per-OS
//! transport — [`MacOsIsolationAdapter`] on macOS) and a [`SecretSource`]. It takes an
//! already-authorized [`SandboxLaunchRequest`] (the host app checks the request's grants
//! against the installed manifest first) and returns a [`SandboxHandle`] whose `execute`
//! runs guest requests over the authenticated channel. A fresh OS-random secret
//! authenticates each launch; any handshake or liveness failure kills the process.

use std::collections::BTreeSet;
use std::fmt;

use serde::Deserialize;

// The macOS `IsolationAdapter` lives with the rest of the platform's macOS code
// under `platform::macos`; re-exported here so the public path
// `host::sandbox::{MacOsIsolationAdapter, MacOsSandboxConfig}` stays stable. This
// tree is otherwise platform-agnostic (no `#[cfg(target_os = …)]`).
#[cfg(all(target_os = "macos", feature = "macos-host", feature = "native-host"))]
pub use crate::platform::macos::{MacOsIsolationAdapter, MacOsSandboxConfig};

/// Resource ceilings for one guest execution.
#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SandboxLimits {
    pub memory_bytes: u64,
    pub cpu_millis: u64,
}

/// An authorized request to launch a plugin's guest: identity, the digest of its
/// installed artifact, its declared + granted permissions, and its limits.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SandboxLaunchRequest {
    pub plugin_id: String,
    pub artifact_digest: [u8; 32],
    pub declared_permissions: BTreeSet<String>,
    pub granted_permissions: BTreeSet<String>,
    pub limits: SandboxLimits,
}

/// What the launcher hands an [`IsolationAdapter`]: the request minus the declared
/// set, plus the freshly-generated session secret.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LaunchSpec {
    pub plugin_id: String,
    pub artifact_digest: [u8; 32],
    pub granted_permissions: BTreeSet<String>,
    pub limits: SandboxLimits,
    pub ipc_secret: [u8; 32],
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum IsolationFailure {
    Unavailable(String),
    Policy(String),
    Spawn(String),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum HandshakeFailure {
    WrongSecret,
    Closed,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ExecutionFailure {
    Closed,
    InvalidProtocol,
}

/// One launched, isolated guest process the launcher drives.
pub trait SandboxedProcess {
    fn authenticate(&mut self, secret: &[u8; 32]) -> Result<(), HandshakeFailure>;
    fn execute(&mut self, secret: &[u8; 32], request: &[u8]) -> Result<Vec<u8>, ExecutionFailure>;
    fn is_alive(&mut self) -> bool;
    fn kill(&mut self);
}

/// The per-OS transport that spawns an isolated guest for a [`LaunchSpec`].
pub trait IsolationAdapter {
    type Process: SandboxedProcess;
    fn launch(&self, spec: &LaunchSpec) -> Result<Self::Process, IsolationFailure>;
}

/// Source of the per-launch session secret.
pub trait SecretSource {
    fn secret(&self) -> Result<[u8; 32], String>;
}

/// OS-randomness-backed [`SecretSource`].
#[derive(Clone, Copy, Debug, Default)]
pub struct OsSecretSource;

impl SecretSource for OsSecretSource {
    fn secret(&self) -> Result<[u8; 32], String> {
        let mut secret = [0_u8; 32];
        getrandom::fill(&mut secret)
            .map_err(|error| format!("OS randomness unavailable: {error}"))?;
        Ok(secret)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SandboxLaunchErrorKind {
    InvalidRequest,
    CapabilityMismatch,
    RuntimeUnavailable,
    IsolationFailed,
    HandshakeFailed,
    PrematureExit,
}

#[derive(Debug)]
pub struct SandboxLaunchError {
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

    pub fn kind(&self) -> SandboxLaunchErrorKind {
        self.kind
    }

    pub fn message(&self) -> &str {
        &self.message
    }
}

impl fmt::Display for SandboxLaunchError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "{:?}: {}", self.kind, self.message)
    }
}

impl std::error::Error for SandboxLaunchError {}

/// Launches guests through a platform [`IsolationAdapter`], authenticating each with a
/// fresh secret from a [`SecretSource`].
pub struct PluginSandboxLauncher<A, S> {
    adapter: A,
    secrets: S,
}

impl<A, S> PluginSandboxLauncher<A, S>
where
    A: IsolationAdapter,
    S: SecretSource,
{
    pub const fn new(adapter: A, secrets: S) -> Self {
        Self { adapter, secrets }
    }

    pub fn launch(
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

/// A launched, authenticated guest. `execute` runs a request; `Drop` kills the process.
pub struct SandboxHandle<P: SandboxedProcess> {
    secret: [u8; 32],
    process: P,
}

impl<P: SandboxedProcess> SandboxHandle<P> {
    pub fn execute(&mut self, request: &[u8]) -> Result<Vec<u8>, ExecutionFailure> {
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

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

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
        assert_eq!(error.kind(), SandboxLaunchErrorKind::RuntimeUnavailable);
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
            assert!(
                PluginSandboxLauncher::new(adapter, FixedSecret([9; 32]))
                    .launch(request())
                    .is_err()
            );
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
        assert_eq!(error.kind(), SandboxLaunchErrorKind::CapabilityMismatch);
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
