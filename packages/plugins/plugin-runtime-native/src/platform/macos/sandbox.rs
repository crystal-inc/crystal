//! The macOS [`IsolationAdapter`] — launches the guest inside the packaged
//! `CrystalPluginHost.xpc` service and speaks to it through the libxpc client.
//!
//! The service's identity ([`MacOsSandboxConfig`]) is the host app's value, derived
//! from its bundle id; the bundle's location + executable name are fixed by this
//! crate's packaging (`build-macos-host.sh`).

use std::path::{Path, PathBuf};
use std::time::Duration;

use crate::host::sandbox::{
    ExecutionFailure, HandshakeFailure, IsolationAdapter, IsolationFailure, LaunchSpec,
    SandboxedProcess,
};

use super::{AuthResult, ExecFailure, XpcHostConfig, XpcPluginClient};

/// The bundled XPC service's identity: its bundle id and the code-signing requirement
/// its binary must satisfy. App-supplied (derived from the host app's bundle id).
#[derive(Clone, Debug)]
pub struct MacOsSandboxConfig {
    pub service_name: String,
    pub code_signing_requirement: String,
}

/// The packaged service's location inside the app bundle + its executable name —
/// fixed by this crate's `build-macos-host.sh`.
const BUNDLE_RELATIVE_PATH: &str = "XPCServices/CrystalPluginHost.xpc";
const SERVICE_BUNDLE_NAME: &str = "CrystalPluginHost.xpc";
const SERVICE_EXECUTABLE: &str = "CrystalPluginHost";

/// Handshake / execute reply ceilings — a wedged service can't hang the host.
const AUTHENTICATE_TIMEOUT: Duration = Duration::from_secs(2);
const EXECUTE_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Clone, Debug)]
pub struct MacOsIsolationAdapter {
    config: MacOsSandboxConfig,
    service_bundle: PathBuf,
}

impl MacOsIsolationAdapter {
    /// Resolve + validate the bundled service under `resource_dir` for a service of
    /// the given identity.
    pub fn new(config: MacOsSandboxConfig, resource_dir: &Path) -> Result<Self, IsolationFailure> {
        let bundle = resource_dir.join(BUNDLE_RELATIVE_PATH);
        validate_service_bundle(&bundle)?;
        Ok(Self {
            config,
            service_bundle: bundle,
        })
    }
}

impl IsolationAdapter for MacOsIsolationAdapter {
    type Process = XpcProcess;

    fn launch(&self, _spec: &LaunchSpec) -> Result<Self::Process, IsolationFailure> {
        validate_service_bundle(&self.service_bundle)?;
        let config = XpcHostConfig {
            service_name: self.config.service_name.clone(),
            code_signing_requirement: self.config.code_signing_requirement.clone(),
        };
        let client = XpcPluginClient::connect(&config)
            .map_err(|error| IsolationFailure::Spawn(format!("{error:?}")))?;
        Ok(XpcProcess {
            client: Some(client),
        })
    }
}

/// A launched guest, backed by the libxpc client. Dropping (via `kill` or `Drop`)
/// cancels + releases the connection.
pub struct XpcProcess {
    client: Option<XpcPluginClient>,
}

impl SandboxedProcess for XpcProcess {
    fn authenticate(&mut self, secret: &[u8; 32]) -> Result<(), HandshakeFailure> {
        let client = self.client.as_ref().ok_or(HandshakeFailure::Closed)?;
        match client.authenticate(secret, AUTHENTICATE_TIMEOUT) {
            AuthResult::Accepted => Ok(()),
            AuthResult::Rejected => Err(HandshakeFailure::WrongSecret),
            AuthResult::Closed => Err(HandshakeFailure::Closed),
        }
    }

    fn is_alive(&mut self) -> bool {
        self.client.as_ref().is_some_and(XpcPluginClient::is_alive)
    }

    fn execute(&mut self, secret: &[u8; 32], request: &[u8]) -> Result<Vec<u8>, ExecutionFailure> {
        let client = self.client.as_ref().ok_or(ExecutionFailure::Closed)?;
        client
            .execute(secret, request, EXECUTE_TIMEOUT)
            .map_err(|error| match error {
                ExecFailure::Unauthorized | ExecFailure::Malformed => {
                    ExecutionFailure::InvalidProtocol
                }
                ExecFailure::Closed => ExecutionFailure::Closed,
            })
    }

    fn kill(&mut self) {
        if let Some(client) = self.client.take() {
            client.invalidate();
        }
    }
}

fn validate_service_bundle(bundle: &Path) -> Result<(), IsolationFailure> {
    if !bundle.is_absolute() {
        return Err(IsolationFailure::Policy(
            "XPC service path must be absolute".into(),
        ));
    }
    let bundle_name = bundle.file_name().and_then(|name| name.to_str());
    if bundle_name != Some(SERVICE_BUNDLE_NAME) {
        return Err(IsolationFailure::Policy(
            "unexpected XPC service identity".into(),
        ));
    }
    let executable = bundle.join("Contents/MacOS").join(SERVICE_EXECUTABLE);
    let info = bundle.join("Contents/Info.plist");
    if !executable.is_file() || !info.is_file() {
        return Err(IsolationFailure::Unavailable(
            "bundled CrystalPluginHost.xpc is unavailable".into(),
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    fn config() -> MacOsSandboxConfig {
        MacOsSandboxConfig {
            service_name: "com.example.app.plugin-host".into(),
            code_signing_requirement: "identifier \"com.example.app.plugin-host\"".into(),
        }
    }

    #[test]
    fn resolves_only_the_deterministic_bundled_xpc_identity() {
        let root = std::env::temp_dir().join(format!("crystal-xpc-test-{}", std::process::id()));
        let bundle = root.join(BUNDLE_RELATIVE_PATH);
        fs::create_dir_all(bundle.join("Contents/MacOS")).unwrap();
        fs::write(
            bundle.join("Contents/MacOS/CrystalPluginHost"),
            b"signed helper fixture",
        )
        .unwrap();
        fs::write(bundle.join("Contents/Info.plist"), b"fixture").unwrap();

        let adapter = MacOsIsolationAdapter::new(config(), &root).unwrap();
        assert_eq!(adapter.service_bundle, bundle);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn missing_or_renamed_service_is_terminally_unavailable() {
        let root = std::env::temp_dir().join(format!("crystal-xpc-missing-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        assert!(matches!(
            MacOsIsolationAdapter::new(config(), &root),
            Err(IsolationFailure::Unavailable(_))
        ));
        assert!(matches!(
            validate_service_bundle(&root.join("developer-helper.xpc")),
            Err(IsolationFailure::Policy(_))
        ));
        fs::remove_dir_all(root).unwrap();
    }
}
