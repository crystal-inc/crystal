use objc2::ClassType;
use objc2_app_kit::{NSPasteboard, NSPasteboardTypeFileURL, NSPasteboardURLReadingFileURLsOnlyKey};
use objc2_foundation::{NSArray, NSDictionary, NSNumber, NSURL};
use std::path::PathBuf;

fn clipboard_file_paths(pasteboard: &NSPasteboard) -> Vec<PathBuf> {
    // Finder writes typed file URLs. Text containing a path or a file:// URL
    // remains text and must never grant access to the referenced file.
    let file_types = NSArray::from_slice(&[unsafe { NSPasteboardTypeFileURL }]);
    if pasteboard.availableTypeFromArray(&file_types).is_none() {
        return Vec::new();
    }
    let classes = NSArray::from_slice(&[NSURL::class()]);
    let file_urls_only = NSNumber::numberWithBool(true);
    let options = NSDictionary::from_slices(
        &[unsafe { NSPasteboardURLReadingFileURLsOnlyKey }],
        &[&*file_urls_only as &objc2::runtime::AnyObject],
    );
    // SAFETY: NSURL implements pasteboard reading and the URL-only option
    // takes an NSNumber boolean.
    let Some(objects) =
        (unsafe { pasteboard.readObjectsForClasses_options(&classes, Some(&options)) })
    else {
        return Vec::new();
    };
    objects
        .iter()
        .filter_map(|object| object.downcast::<NSURL>().ok())
        .filter(|url| url.isFileURL())
        .filter_map(|url| url.path())
        .map(|path| PathBuf::from(path.to_string()))
        .filter(|path| path.is_absolute())
        .collect()
}

pub(crate) fn request_paths(complete: impl FnOnce(Vec<PathBuf>)) {
    complete(clipboard_file_paths(&NSPasteboard::generalPasteboard()));
}

#[cfg(test)]
mod tests {
    use super::*;
    use objc2::runtime::ProtocolObject;
    use objc2_app_kit::{NSPasteboardTypeString, NSPasteboardWriting};
    use objc2_foundation::NSString;

    #[test]
    fn reads_multiple_typed_file_urls_and_ignores_plain_text_paths() {
        // Use a named pasteboard to avoid changing the user's clipboard.
        let pasteboard = NSPasteboard::pasteboardWithUniqueName();
        let video = NSURL::fileURLWithPath_isDirectory(&NSString::from_str("/tmp/Clip.mov"), false);
        let folder = NSURL::fileURLWithPath_isDirectory(&NSString::from_str("/tmp/Examples"), true);
        pasteboard.clearContents();
        let objects = NSArray::from_slice(&[
            ProtocolObject::<dyn NSPasteboardWriting>::from_ref(&*video),
            ProtocolObject::<dyn NSPasteboardWriting>::from_ref(&*folder),
        ]);
        assert!(pasteboard.writeObjects(&objects));
        assert_eq!(
            clipboard_file_paths(&pasteboard),
            [
                PathBuf::from("/tmp/Clip.mov"),
                PathBuf::from("/tmp/Examples")
            ]
        );

        pasteboard.clearContents();
        assert!(pasteboard
            .setString_forType(&NSString::from_str("file:///tmp/Clip.mov"), unsafe {
                NSPasteboardTypeString
            },));
        assert!(clipboard_file_paths(&pasteboard).is_empty());
        pasteboard.clearContents();
    }
}
