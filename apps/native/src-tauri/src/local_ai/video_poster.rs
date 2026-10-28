use block2::RcBlock;
use objc2::{rc::autoreleasepool, AnyThread};
use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep};
use objc2_av_foundation::{AVAsset, AVAssetImageGenerator};
use objc2_core_foundation::CGSize;
use objc2_core_graphics::CGImage;
use objc2_core_media::{kCMTimeZero, CMTime};
use objc2_foundation::{NSDictionary, NSError, NSString, NSURL};
use std::{path::Path, sync::mpsc, time::Duration};

/// Decode only the first frame, off the UI thread, at a bounded thumbnail size.
/// AVFoundation supplies codecs and orientation; no player or external process is started.
pub(super) fn first_frame(path: &Path) -> Option<Vec<u8>> {
    autoreleasepool(|_| unsafe {
        let url = NSURL::fileURLWithPath(&NSString::from_str(path.to_str()?));
        let asset = AVAsset::assetWithURL(&url);
        let generator = AVAssetImageGenerator::assetImageGeneratorWithAsset(&asset);
        generator.setAppliesPreferredTrackTransform(true);
        generator.setMaximumSize(CGSize::new(512.0, 384.0));
        generator.setRequestedTimeToleranceBefore(kCMTimeZero);
        generator.setRequestedTimeToleranceAfter(kCMTimeZero);
        let (sender, receiver) = mpsc::sync_channel(1);
        let callback = RcBlock::new(move |image: *mut CGImage, _: CMTime, _: *mut NSError| {
            let bytes = autoreleasepool(|_| {
                let image = image.as_ref()?;
                let bitmap = NSBitmapImageRep::initWithCGImage(NSBitmapImageRep::alloc(), image);
                bitmap
                    .representationUsingType_properties(
                        NSBitmapImageFileType::PNG,
                        &NSDictionary::new(),
                    )
                    .map(|data| data.to_vec())
            });
            let _ = sender.send(bytes);
        });
        generator.generateCGImageAsynchronouslyForTime_completionHandler(kCMTimeZero, &callback);
        // A corrupt local asset must not retain a decoder/request slot indefinitely.
        match receiver.recv_timeout(Duration::from_secs(10)) {
            Ok(bytes) => bytes,
            Err(_) => {
                generator.cancelAllCGImageGeneration();
                None
            }
        }
    })
}
