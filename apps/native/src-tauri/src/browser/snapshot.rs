//! Live browser screenshot encoding stays within the tool transport budget.
//! Editable element captures retain their original lossless/alpha-preserving PNG path.
use base64::Engine;
use objc2::{rc::Retained, runtime::AnyObject};
use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage, NSImageCompressionFactor};
use objc2_foundation::{NSDictionary, NSNumber, NSString};

const MAX_DATA_URL: usize = 5_592_430;

pub(super) fn encode(image: &NSImage) -> Option<String> {
    let png = super::capture::png_data_url(image)?;
    if png.len() <= MAX_DATA_URL {
        return Some(png);
    }
    let tiff = image.TIFFRepresentation()?;
    let bitmap = NSBitmapImageRep::imageRepWithData(&tiff)?;
    let quality = NSNumber::new_f64(0.8);
    let properties: Retained<NSDictionary<NSString, AnyObject>> =
        NSDictionary::from_slices(&[unsafe { NSImageCompressionFactor }], &[quality.as_ref()]);
    let jpeg = unsafe {
        bitmap.representationUsingType_properties(NSBitmapImageFileType::JPEG, &properties)
    }?;
    let data = format!(
        "data:image/jpeg;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(jpeg.to_vec())
    );
    (data.len() <= MAX_DATA_URL).then_some(data)
}
