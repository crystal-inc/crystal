//! RegisteredApplications maps each supported URL scheme to a ProgID. Let
//! the shell resolve its open verb, never parse or execute a command template.
use super::ExternalBrowser;
use std::collections::HashSet;
use windows_registry::{CLASSES_ROOT, CURRENT_USER, LOCAL_MACHINE};
use windows_sys::{
    core::w,
    Win32::{
        System::Com::{
            CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
        },
        UI::{
            Shell::{
                ShellExecuteExW, SEE_MASK_CLASSNAME, SEE_MASK_FLAG_NO_UI, SEE_MASK_NOASYNC,
                SHELLEXECUTEINFOW,
            },
            WindowsAndMessaging::SW_SHOWNORMAL,
        },
    },
};

pub(super) fn handlers(scheme: &str) -> Vec<(ExternalBrowser, String)> {
    let mut seen = HashSet::new();
    let mut browsers = Vec::new();
    for root in [CURRENT_USER, LOCAL_MACHINE] {
        let Ok(registered) = root.open(r"SOFTWARE\RegisteredApplications") else {
            continue;
        };
        let Ok(values) = registered.values() else {
            continue;
        };
        for (name, path) in values {
            let Ok(capabilities) = String::try_from(path).and_then(|path| root.open(path)) else {
                continue;
            };
            if capabilities.get_u32("Hidden").unwrap_or_default() != 0 {
                continue;
            }
            let Ok(id) = capabilities
                .open("URLAssociations")
                .and_then(|key| key.get_string(scheme))
            else {
                continue;
            };
            // Only a named class can be selected. ShellExecute also accepts paths
            // and extensions in lpClass, which are outside the browser contract.
            if id.is_empty()
                || id.starts_with('.')
                || !id
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
                || CLASSES_ROOT.open(format!(r"{id}\shell\open")).is_err()
                || !seen.insert(id.to_ascii_lowercase())
            {
                continue;
            }
            let name = capabilities
                .get_string("ApplicationName")
                .ok()
                .filter(|label| !label.is_empty() && !label.starts_with('@'))
                .unwrap_or(name);
            browsers.push((
                ExternalBrowser {
                    id: id.clone(),
                    name,
                    icon: None,
                },
                id,
            ));
        }
    }
    browsers
}

pub(super) fn launch(id: String, url: &str) -> Result<(), String> {
    let class: Vec<_> = id.encode_utf16().chain([0]).collect();
    let target: Vec<_> = url.encode_utf16().chain([0]).collect();
    let mut info = SHELLEXECUTEINFOW {
        cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_CLASSNAME | SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI,
        lpVerb: w!("open"),
        lpFile: target.as_ptr(),
        lpClass: class.as_ptr(),
        nShow: SW_SHOWNORMAL,
        ..Default::default()
    };
    // SAFETY: this worker owns the COM initialization and balances both S_OK
    // and S_FALSE. All strings stay NUL-terminated through the synchronous call.
    unsafe {
        if CoInitializeEx(
            std::ptr::null(),
            (COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) as u32,
        ) < 0
        {
            return Err("Could not initialize the Windows shell".into());
        }
        let result = if ShellExecuteExW(&mut info) == 0 {
            Err(std::io::Error::last_os_error().to_string())
        } else {
            Ok(())
        };
        CoUninitialize();
        result
    }
}
