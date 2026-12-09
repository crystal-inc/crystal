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

// A new desktop target must provide a real association lookup before advertising the action.
#[cfg(not(target_os = "macos"))]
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
