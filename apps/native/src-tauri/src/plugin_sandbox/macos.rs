use std::{
    ffi::{c_char, c_void, CStr, CString},
    path::{Path, PathBuf},
    ptr::NonNull,
};

use super::{
    ExecutionFailure, HandshakeFailure, IsolationAdapter, IsolationFailure, LaunchSpec,
    SandboxedProcess,
};

#[repr(C)]
struct XpcResponse {
    ptr: *mut u8,
    len: usize,
    status: i32,
}

const SERVICE_NAME: &str = "com.glaze.editor.plugin-host";
const CODE_SIGNING_REQUIREMENT: &str = "identifier \"com.glaze.editor.plugin-host\"";
const BUNDLE_RELATIVE_PATH: &str = "XPCServices/GlazePluginHost.xpc";

unsafe extern "C" {
    fn glaze_xpc_client_create(
        service_name: *const c_char,
        code_signing_requirement: *const c_char,
        error: *mut *mut c_char,
    ) -> *mut c_void;
    fn glaze_xpc_client_authenticate(
        client: *mut c_void,
        secret: *const u8,
        secret_len: usize,
        timeout_millis: u64,
    ) -> i32;
    fn glaze_xpc_client_is_alive(client: *mut c_void) -> bool;
    fn glaze_xpc_client_execute(
        client: *mut c_void,
        secret: *const u8,
        secret_len: usize,
        request: *const u8,
        request_len: usize,
        timeout_millis: u64,
    ) -> XpcResponse;
    fn glaze_xpc_response_free(response: XpcResponse);
    fn glaze_xpc_client_invalidate(client: *mut c_void);
    fn glaze_xpc_error_free(error: *mut c_char);
}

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
        let service = CString::new(SERVICE_NAME).expect("static service name");
        let requirement = CString::new(CODE_SIGNING_REQUIREMENT).expect("static requirement");
        let mut error = std::ptr::null_mut();
        // SAFETY: Both C strings outlive the call; ownership of any error is transferred to us.
        let client =
            unsafe { glaze_xpc_client_create(service.as_ptr(), requirement.as_ptr(), &mut error) };
        NonNull::new(client)
            .map(|client| XpcProcess {
                client: Some(client),
            })
            .ok_or_else(|| IsolationFailure::Spawn(take_error(error)))
    }
}

pub(crate) struct XpcProcess {
    client: Option<NonNull<c_void>>,
}

// The Objective-C bridge serializes connection state and NSXPCConnection is thread-safe.
unsafe impl Send for XpcProcess {}

impl SandboxedProcess for XpcProcess {
    fn authenticate(&mut self, secret: &[u8; 32]) -> Result<(), HandshakeFailure> {
        let client = self.client.ok_or(HandshakeFailure::Closed)?;
        // SAFETY: The retained bridge handle and secret buffer are valid for the call.
        match unsafe {
            glaze_xpc_client_authenticate(client.as_ptr(), secret.as_ptr(), secret.len(), 2_000)
        } {
            0 => Ok(()),
            1 => Err(HandshakeFailure::WrongSecret),
            2 => Err(HandshakeFailure::InvalidProtocol),
            _ => Err(HandshakeFailure::Closed),
        }
    }

    fn is_alive(&mut self) -> bool {
        self.client
            .is_some_and(|client| unsafe { glaze_xpc_client_is_alive(client.as_ptr()) })
    }

    fn execute(&mut self, secret: &[u8; 32], request: &[u8]) -> Result<Vec<u8>, ExecutionFailure> {
        let client = self.client.ok_or(ExecutionFailure::Closed)?;
        // SAFETY: The bridge handle and both borrowed byte slices are valid for the call.
        let response = unsafe {
            glaze_xpc_client_execute(
                client.as_ptr(),
                secret.as_ptr(),
                secret.len(),
                request.as_ptr(),
                request.len(),
                30_000,
            )
        };
        if response.status != 0 {
            return Err(match response.status {
                2 => ExecutionFailure::InvalidProtocol,
                3 => ExecutionFailure::Closed,
                _ => ExecutionFailure::Runtime("XPC guest execution failed".into()),
            });
        }
        if response.ptr.is_null() && response.len != 0 {
            return Err(ExecutionFailure::InvalidProtocol);
        }
        let bytes = if response.len == 0 {
            Vec::new()
        } else {
            // SAFETY: A successful response owns a readable allocation until freed below.
            unsafe { std::slice::from_raw_parts(response.ptr, response.len) }.to_vec()
        };
        unsafe { glaze_xpc_response_free(response) };
        Ok(bytes)
    }

    fn kill(&mut self) {
        if let Some(client) = self.client.take() {
            // SAFETY: Ownership of the retained handle is returned exactly once.
            unsafe { glaze_xpc_client_invalidate(client.as_ptr()) };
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

fn take_error(error: *mut c_char) -> String {
    if error.is_null() {
        return "could not connect to the bundled XPC service".into();
    }
    // SAFETY: The bridge returns a NUL-terminated allocation and transfers ownership.
    let message = unsafe { CStr::from_ptr(error) }
        .to_string_lossy()
        .into_owned();
    unsafe { glaze_xpc_error_free(error) };
    message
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
