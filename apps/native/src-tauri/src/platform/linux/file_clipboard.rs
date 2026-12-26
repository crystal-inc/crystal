//! GTK serves the desktop clipboard on both X11 and Wayland. Request typed
//! file transfers asynchronously so the application can service GTK events.
use gtk::{gdk, glib, Clipboard};
use std::path::PathBuf;

fn local_file(uri: &str) -> Option<PathBuf> {
    if uri.contains('\0') {
        return None;
    }
    let (path, host) = glib::filename_from_uri(uri).ok()?;
    if host.is_some_and(|host| !host.eq_ignore_ascii_case("localhost")) {
        return None;
    }
    // The IPC contract requires a UTF-8 path. Never grant a lossy substitute.
    (path.is_absolute() && path.to_str().is_some()).then_some(path)
}

pub(crate) fn request_paths(complete: impl FnOnce(Vec<PathBuf>) + 'static) {
    let clipboard = Clipboard::get(&gdk::SELECTION_CLIPBOARD);
    let uris = gdk::Atom::intern("text/uri-list");
    clipboard.request_contents(&uris, move |clipboard, data| {
        if data.length() > 0 && data.data_type() == uris {
            complete(
                data.uris()
                    .iter()
                    .filter_map(|uri| local_file(uri))
                    .collect(),
            );
            return;
        }

        // Some GNOME file managers expose only their own copy/cut format.
        let files = gdk::Atom::intern("x-special/gnome-copied-files");
        clipboard.request_contents(&files, move |_, data| {
            if data.length() <= 0 || data.data_type() != files {
                return complete(Vec::new());
            }
            let bytes = data.data();
            let Ok(payload) = std::str::from_utf8(&bytes) else {
                return complete(Vec::new());
            };
            let mut lines = payload.lines();
            if !matches!(lines.next(), Some("copy" | "cut")) {
                return complete(Vec::new());
            }
            complete(lines.filter_map(local_file).collect());
        });
    });
}
