use objc2_app_kit::{NSPasteboard, NSPasteboardTypeHTML};

fn clipboard_html(pasteboard: &NSPasteboard) -> Option<String> {
    pasteboard
        .stringForType(unsafe { NSPasteboardTypeHTML })
        .map(|html| html.to_string())
}

/// The clipboard's HTML as the other app wrote it. WebKit sanitizes HTML on
/// paste, which drops the design data some tools keep in it. The product asks
/// only while handling the reader's own paste.
#[tauri::command]
pub async fn read_clipboard_html(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let (sender, result) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        let _ = sender.send(clipboard_html(&NSPasteboard::generalPasteboard()));
    })
    .map_err(|error| error.to_string())?;
    result.await.map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use objc2_app_kit::NSPasteboardTypeString;
    use objc2_foundation::NSString;

    #[test]
    fn reads_html_as_written_and_nothing_from_plain_text() {
        // Use a named pasteboard to avoid changing the user's clipboard.
        let pasteboard = NSPasteboard::pasteboardWithUniqueName();
        let html = "<!--<x data-embed=\"{\"a\":1}\"></x>--><b>Zażółć</b>";
        pasteboard.clearContents();
        assert!(pasteboard
            .setString_forType(&NSString::from_str(html), unsafe { NSPasteboardTypeHTML }));
        assert_eq!(clipboard_html(&pasteboard).as_deref(), Some(html));

        pasteboard.clearContents();
        assert!(
            pasteboard.setString_forType(&NSString::from_str("text"), unsafe {
                NSPasteboardTypeString
            })
        );
        assert_eq!(clipboard_html(&pasteboard), None);
        pasteboard.clearContents();
    }
}
