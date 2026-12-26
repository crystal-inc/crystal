//! OS file associations belong to the host, not to the shared preview UI.
//! Each desktop target supplies its own lookup; web has no native-open capability.
use std::path::Path;

#[cfg(target_os = "macos")]
pub fn can_open(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    use objc2_app_kit::NSWorkspace;
    use objc2_foundation::{NSString, NSURL};
    let Some(path) = path.to_str() else {
        return false;
    };
    objc2::rc::autoreleasepool(|_| {
        let url = NSURL::fileURLWithPath(&NSString::from_str(path));
        NSWorkspace::sharedWorkspace()
            .URLForApplicationToOpenURL(&url)
            .is_some()
    })
}

// A shell association can also mean "execute this script/shortcut". Limit the
// new hosts to document and media extensions the helper identifies explicitly.
#[cfg(any(windows, target_os = "linux"))]
pub fn can_open(path: &Path) -> bool {
    let Some(extension) = path.extension().and_then(|value| value.to_str()) else {
        return false;
    };
    let extension = extension.to_ascii_lowercase();
    if !matches!(
        extension.as_str(),
        "png"
            | "jpg"
            | "jpeg"
            | "webp"
            | "gif"
            | "svg"
            | "avif"
            | "heic"
            | "bmp"
            | "mp4"
            | "m4v"
            | "mov"
            | "webm"
            | "ogv"
            | "mp3"
            | "wav"
            | "m4a"
            | "ogg"
            | "pdf"
            | "txt"
            | "md"
            | "csv"
            | "json"
            | "html"
            | "xml"
    ) {
        return false;
    }
    let Ok(metadata) = path.symlink_metadata() else {
        return false;
    };
    if !metadata.is_file() {
        return false;
    }
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::Shell::{
            AssocQueryStringW, ASSOCF_INIT_IGNOREUNKNOWN, ASSOCF_VERIFY, ASSOCSTR_EXECUTABLE,
        };
        let association: Vec<_> = format!(".{extension}").encode_utf16().chain([0]).collect();
        let mut length = 0;
        // SAFETY: ask only for the size of the registered executable name.
        // No command or path from the association is interpreted by Crystal.
        let result = unsafe {
            AssocQueryStringW(
                ASSOCF_INIT_IGNOREUNKNOWN | ASSOCF_VERIFY,
                ASSOCSTR_EXECUTABLE,
                association.as_ptr(),
                windows_sys::core::w!("open"),
                std::ptr::null_mut(),
                &mut length,
            )
        };
        result >= 0 && length > 1
    }
    #[cfg(target_os = "linux")]
    {
        use gtk::gio::{content_type_guess, AppInfo};
        use std::os::unix::fs::PermissionsExt;
        if metadata.permissions().mode() & 0o111 != 0 {
            return false;
        }
        let (content_type, uncertain) = content_type_guess(Some(path), None);
        !uncertain && AppInfo::default_for_type(&content_type, false).is_some()
    }
}

#[cfg(not(any(target_os = "macos", windows, target_os = "linux")))]
pub fn can_open(_path: &Path) -> bool {
    false
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;
    #[test]
    fn directories_do_not_have_external_open_authority() {
        let directory = tempfile::tempdir().unwrap();
        assert!(!can_open(directory.path()));
    }

    #[test]
    fn resolves_existing_text_files_without_launching_an_application() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notes.txt");
        std::fs::write(&path, "Notes").unwrap();
        assert!(can_open(&path));
        std::fs::remove_file(&path).unwrap();
        assert!(!can_open(&path));
    }
}
