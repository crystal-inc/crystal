use std::{
    path::{Path, PathBuf},
    time::Duration,
};

use glaze_plugin_runtime_native::platform::macos::{
    AuthResult, ExecFailure, XpcHostConfig, XpcPluginClient,
};

use super::{
    ExecutionFailure, HandshakeFailure, IsolationAdapter, IsolationFailure, LaunchSpec,
    SandboxedProcess,
};

/// The bundled XPC service's identity. App-specific — the packaged host in the
/// `glaze-plugin-runtime-native` crate is bundle-id-agnostic; this app pins
/// `com.glaze.editor.plugin-host` here and passes the same id to the crate's
/// `build-macos-host.sh` in `build.rs`.
const SERVICE_NAME: &str = "com.glaze.editor.plugin-host";
const CODE_SIGNING_REQUIREMENT: &str = "identifier \"com.glaze.editor.plugin-host\"";
const BUNDLE_RELATIVE_PATH: &str = "XPCServices/GlazePluginHost.xpc";

/// Handshake / execute reply ceilings — a wedged service can't hang the host.
const AUTHENTICATE_TIMEOUT: Duration = Duration::from_secs(2);
const EXECUTE_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Clone, Debug)]
pub(crate) struct MacOsIsolationAdapter {
    service_bundle: PathBuf,
}

impl MacOsIsolationAdapter {
    pub(crate) fn from_resource_dir(resource_dir: &Path) -> Result<Self, IsolationFailure> {
        let bundle = resource_dir.join(BUNDLE_RELATIVE_PATH);
        validate_service_bundle(&bundle)?;
        Ok(Self {
            service_bundle: bundle,
        })
    }
}

impl IsolationAdapter for MacOsIsolationAdapter {
    type Process = XpcProcess;

    fn launch(&self, _spec: &LaunchSpec) -> Result<Self::Process, IsolationFailure> {
        validate_service_bundle(&self.service_bundle)?;
        let config = XpcHostConfig {
            service_name: SERVICE_NAME.to_owned(),
            code_signing_requirement: CODE_SIGNING_REQUIREMENT.to_owned(),
        };
        let client = XpcPluginClient::connect(&config)
            .map_err(|error| IsolationFailure::Spawn(format!("{error:?}")))?;
        Ok(XpcProcess {
            client: Some(client),
        })
    }
}

/// Wraps the packaged crate client. Owns the connection for the process's lifetime;
/// dropping (via [`SandboxedProcess::kill`] or `Drop`) cancels + releases it.
pub(crate) struct XpcProcess {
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
            // dropped here → the connection is cancelled + released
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
    if bundle_name != Some("GlazePluginHost.xpc") {
        return Err(IsolationFailure::Policy(
            "unexpected XPC service identity".into(),
        ));
    }
    let executable = bundle.join("Contents/MacOS/GlazePluginHost");
    let info = bundle.join("Contents/Info.plist");
    if !executable.is_file() || !info.is_file() {
        return Err(IsolationFailure::Unavailable(
            "bundled GlazePluginHost.xpc is unavailable".into(),
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    #[test]
    fn resolves_only_the_deterministic_bundled_xpc_identity() {
        let root = std::env::temp_dir().join(format!("glaze-xpc-test-{}", std::process::id()));
        let bundle = root.join(BUNDLE_RELATIVE_PATH);
        fs::create_dir_all(bundle.join("Contents/MacOS")).unwrap();
        fs::write(
            bundle.join("Contents/MacOS/GlazePluginHost"),
            b"signed helper fixture",
        )
        .unwrap();
        fs::write(bundle.join("Contents/Info.plist"), b"fixture").unwrap();

        let adapter = MacOsIsolationAdapter::from_resource_dir(&root).unwrap();
        assert_eq!(adapter.service_bundle, bundle);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn missing_or_renamed_service_is_terminally_unavailable() {
        let root = std::env::temp_dir().join(format!("glaze-xpc-missing-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        assert!(matches!(
            MacOsIsolationAdapter::from_resource_dir(&root),
            Err(IsolationFailure::Unavailable(_))
        ));
        assert!(matches!(
            validate_service_bundle(&root.join("developer-helper.xpc")),
            Err(IsolationFailure::Policy(_))
        ));
        fs::remove_dir_all(root).unwrap();
    }
}
