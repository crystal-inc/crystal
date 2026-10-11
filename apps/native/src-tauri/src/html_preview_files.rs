//! Session-owned local HTML previews; no user-selected paths or persistent export files.
use std::{
    io::Write,
    os::unix::fs::{OpenOptionsExt, PermissionsExt},
    path::Path,
};

const MAX_HTML_BYTES: usize = 32 * 1024 * 1024;

#[derive(Default)]
pub(crate) struct HtmlPreviewFiles {
    directory: Option<tempfile::TempDir>,
    sequence: u64,
}
impl HtmlPreviewFiles {
    pub(crate) fn open(
        &mut self,
        html: &str,
        launch: impl FnOnce(&Path) -> Result<(), String>,
    ) -> Result<(), String> {
        if html.len() > MAX_HTML_BYTES {
            return Err("HTML preview exceeds the size limit".to_owned());
        }
        if self.directory.is_none() {
            self.directory = Some(
                tempfile::Builder::new()
                    .prefix("crystal-preview-")
                    .permissions(std::fs::Permissions::from_mode(0o700))
                    .tempdir()
                    .map_err(|error| error.to_string())?,
            );
        }
        let directory = self
            .directory
            .as_ref()
            .expect("preview directory initialized");
        self.sequence = self
            .sequence
            .checked_add(1)
            .ok_or_else(|| "HTML preview identity exhausted".to_owned())?;
        let path = directory
            .path()
            .join(format!("frame-{}.html", self.sequence));
        let result = (|| {
            let mut file = std::fs::OpenOptions::new()
                .write(true)
                .mode(0o600)
                .create_new(true)
                .open(&path)
                .map_err(|error| error.to_string())?;
            file.write_all(html.as_bytes())
                .map_err(|error| error.to_string())?;
            drop(file);
            launch(&path)
        })();
        if result.is_err() {
            let _ = std::fs::remove_file(&path);
        }
        result
    }
    pub(crate) fn clear(&mut self) {
        self.directory = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn gives_the_browser_complete_html_and_cleans_up_on_disposal() {
        let mut files = HtmlPreviewFiles::default();
        let mut preview = None;
        files
            .open("<!doctype html><title>Frame</title>", |path| {
                assert_eq!(path.extension().and_then(|v| v.to_str()), Some("html"));
                assert_eq!(
                    std::fs::read_to_string(path).unwrap(),
                    "<!doctype html><title>Frame</title>"
                );
                preview = Some(path.to_path_buf());
                Ok(())
            })
            .unwrap();
        let preview = preview.unwrap();
        assert!(preview.exists());
        drop(files);
        assert!(!preview.exists());
    }
    #[test]
    fn keeps_preview_files_and_their_directory_private_to_the_current_user() {
        use std::os::unix::fs::PermissionsExt;
        let mut files = HtmlPreviewFiles::default();
        files
            .open("Private design", |path| {
                assert_eq!(
                    std::fs::metadata(path).unwrap().permissions().mode() & 0o077,
                    0
                );
                assert_eq!(
                    std::fs::metadata(path.parent().unwrap())
                        .unwrap()
                        .permissions()
                        .mode()
                        & 0o077,
                    0
                );
                Ok(())
            })
            .unwrap();
    }
    #[test]
    fn keeps_multiple_frame_previews_available_for_reload() {
        let mut files = HtmlPreviewFiles::default();
        let mut paths = Vec::new();
        for title in ["First", "Second"] {
            files
                .open(title, |path| {
                    paths.push(path.to_path_buf());
                    Ok(())
                })
                .unwrap();
        }
        assert_ne!(paths[0], paths[1]);
        assert_eq!(std::fs::read_to_string(&paths[0]).unwrap(), "First");
        assert_eq!(std::fs::read_to_string(&paths[1]).unwrap(), "Second");
    }
    #[test]
    fn removes_a_failed_preview_and_preserves_later_attempts() {
        let mut files = HtmlPreviewFiles::default();
        let mut failed = None;
        assert!(files
            .open("Failed", |path| {
                failed = Some(path.to_path_buf());
                Err("No system browser".to_owned())
            })
            .is_err());
        assert!(!failed.unwrap().exists());
        assert!(files.open("Working", |_| Ok(())).is_ok());
    }
    #[test]
    fn rejects_oversized_html_before_launch() {
        let mut files = HtmlPreviewFiles::default();
        let oversized = "x".repeat(32 * 1024 * 1024 + 1);
        let result = files.open(&oversized, |_| panic!("must not launch"));
        assert!(result.unwrap_err().contains("limit"));
    }
}
