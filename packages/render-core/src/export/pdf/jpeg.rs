//! What a document takes of a JPEG file.

#[cfg(not(feature = "blood"))]
use std::ops::Range;

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_export_pdf_jpeg(
        file: *const u8,
        file_len: usize,
        out: *mut u8,
        out_len: usize,
    ) -> u64;
}

#[cfg(feature = "blood")]
fn copy_drawing_parts(file: &[u8], out: &mut [u8]) -> usize {
    crate::blood::checked(|| unsafe {
        crystal_export_pdf_jpeg(file.as_ptr(), file.len(), out.as_mut_ptr(), out.len())
    }) as usize
}

/// One marker of a file and where what it covers ends.
#[cfg(any(not(feature = "blood"), test))]
struct Segment {
    marker: u8,
    end: usize,
}

#[cfg(any(not(feature = "blood"), test))]
const START: u8 = 0xD8;
#[cfg(any(not(feature = "blood"), test))]
const END: u8 = 0xD9;
#[cfg(any(not(feature = "blood"), test))]
const SCAN: u8 = 0xDA;

#[cfg(any(not(feature = "blood"), test))]
fn segment(file: &[u8], at: usize) -> Option<Segment> {
    if *file.get(at)? != 0xFF {
        return None;
    }
    let marker = *file.get(at + 1)?;
    let end = match marker {
        // A fill byte before the marker itself.
        0xFF => at + 1,
        // Markers without a body.
        0x01 | 0xD0..=END => at + 2,
        _ => at + 2 + usize::from(u16::from_be_bytes([*file.get(at + 2)?, *file.get(at + 3)?])),
    };
    (end <= file.len()).then_some(Segment { marker, end })
}

/// Whether every PDF reader shows `file` as the canvas does.
#[cfg(feature = "blood")]
pub(crate) fn is_plain_jpeg(file: &[u8]) -> bool {
    copy_drawing_parts(file, &mut []) != 0
}

#[cfg(not(feature = "blood"))]
pub(crate) fn is_plain_jpeg(file: &[u8]) -> bool {
    drawing_parts(file).is_some()
}

/// A plain `file` with only what draws it. A document says nothing of where and
/// when a photo was taken, and holds no thumbnail, no second picture behind the
/// first and no colour profile: the canvas shows the stored values.
#[cfg(feature = "blood")]
pub(super) fn without_metadata(file: &[u8]) -> Option<Vec<u8>> {
    let count = copy_drawing_parts(file, &mut []);
    if count == 0 {
        return None;
    }
    let mut bytes = vec![0; count];
    assert_eq!(copy_drawing_parts(file, &mut bytes), count);
    Some(bytes)
}

#[cfg(not(feature = "blood"))]
pub(super) fn without_metadata(file: &[u8]) -> Option<Vec<u8>> {
    let parts = drawing_parts(file)?.into_iter().map(|part| &file[part]);
    Some(parts.collect::<Vec<_>>().concat())
}

/// The parts that draw a photo in grey or in luma and chroma, eight bits a
/// sample, baseline or progressive. `None` for anything else, and for a file that
/// is damaged or not whole: readers disagree on those, so their pixels go into
/// the document as the canvas decodes them.
#[cfg(not(feature = "blood"))]
fn drawing_parts(file: &[u8]) -> Option<Vec<Range<usize>>> {
    if segment(file, 0)?.marker != START {
        return None;
    }
    let start = 0..2;
    let mut parts = vec![start];
    let mut at = 2;
    let (mut components, mut quantized, mut coded, mut scanned) = (0, false, false, false);
    let mut unmixed = false;
    loop {
        let Segment { marker, mut end } = segment(file, at)?;
        let whole = &file[at..end];
        let draws = match marker {
            0xC0..=0xC2 if components == 0 => {
                components = frame_components(whole)?;
                true
            }
            0xC4 => {
                coded = true;
                true
            }
            0xDB => {
                quantized = true;
                true
            }
            0xDD => true,
            SCAN if quantized && coded && (components == 1 || components == 3 && !unmixed) => {
                scanned = true;
                end = samples_end(file, end)?;
                true
            }
            END if scanned => {
                parts.push(at..end);
                return Some(parts);
            }
            // Without a word on it, readers take three components as luma and
            // chroma, which is what these say too, unless one names them unmixed.
            0xE0..=0xEF | 0xFE => {
                unmixed |= whole.get(4..9) == Some(b"Adobe") && whole.get(15) == Some(&0);
                false
            }
            0xFF => false,
            _ => return None,
        };
        if draws {
            parts.push(at..end);
        }
        at = end;
    }
}

/// How many components the frame header `whole` declares, of a frame that can be
/// plain.
#[cfg(not(feature = "blood"))]
fn frame_components(whole: &[u8]) -> Option<u8> {
    let sized = whole.get(5..7)? != [0, 0] && whole.get(7..9)? != [0, 0];
    let named = |at: usize| whole.get(at).copied();
    let components = named(9)?;
    let plain = match components {
        1 => true,
        // Components of these names are red, green and blue as they are.
        3 => [named(10)?, named(13)?, named(16)?] != *b"RGB",
        _ => false,
    };
    (named(4)? == 8 && sized && plain).then_some(components)
}

/// Where the coded samples that start at `at` end: at the next marker that is
/// not one of their own. `None` when the file ends before.
#[cfg(not(feature = "blood"))]
fn samples_end(file: &[u8], mut at: usize) -> Option<usize> {
    loop {
        at += file.get(at..)?.iter().position(|&byte| byte == 0xFF)?;
        match file.get(at + 1)? {
            0x00 | 0xD0..=0xD7 => at += 2,
            0xFF => at += 1,
            _ => return Some(at),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn jpeg_of(color: skia_safe::ColorType) -> Vec<u8> {
        let info = skia_safe::ImageInfo::new((64, 48), color, skia_safe::AlphaType::Opaque, None);
        let mut surface = skia_safe::surfaces::raster(&info, None, None).expect("raster");
        let canvas = surface.canvas();
        canvas.clear(skia_safe::Color::from_rgb(200, 90, 30));
        let paint = skia_safe::Paint::default();
        canvas.draw_circle((30.0, 20.0), 13.0, &paint);
        let encoded = surface
            .image_snapshot()
            .encode(None, skia_safe::EncodedImageFormat::JPEG, 95)
            .expect("encode");
        encoded.as_bytes().to_vec()
    }

    fn jpeg() -> Vec<u8> {
        jpeg_of(skia_safe::ColorType::RGBA8888)
    }

    fn with_segment(file: &[u8], marker: u8, body: &[u8]) -> Vec<u8> {
        let mut out = vec![0xFF, START, 0xFF, marker];
        out.extend_from_slice(&(body.len() as u16 + 2).to_be_bytes());
        out.extend_from_slice(body);
        out.extend_from_slice(&file[2..]);
        out
    }

    /// Where the first segment of `marker` starts.
    fn place(file: &[u8], marker: u8) -> usize {
        let mut at = 0;
        loop {
            let found = segment(file, at).expect("a segment");
            if found.marker == marker {
                return at;
            }
            at = found.end;
        }
    }

    fn pixels(file: &[u8]) -> Vec<u8> {
        let image = skia_safe::Image::from_encoded(skia_safe::Data::new_copy(file)).expect("image");
        let info = image
            .image_info()
            .with_color_type(skia_safe::ColorType::RGBA8888);
        let mut pixels = vec![0u8; info.compute_byte_size(info.min_row_bytes())];
        let hint = skia_safe::image::CachingHint::Disallow;
        assert!(image.read_pixels(&info, &mut pixels, info.min_row_bytes(), (0, 0), hint));
        pixels
    }

    #[test]
    fn only_what_draws_a_photo_is_kept() {
        let plain = jpeg();
        let kept = without_metadata(&plain).expect("a plain photo");
        assert_eq!(pixels(&kept), pixels(&plain));
        let mut photo = with_segment(
            &plain,
            0xE0,
            b"JFIF\0\x01\x01\0\0\x01\0\x01\x01\x01 a thumbnail",
        );
        photo = with_segment(&photo, 0xE1, b"Exif\0\0 \xFF\xC3 a place");
        photo = with_segment(&photo, 0xE2, b"ICC_PROFILE\0\x01\x01 a profile");
        photo = with_segment(&photo, 0xEE, b"Adobe\0\x64\0\0\0\0\x01");
        photo = with_segment(&photo, 0xFE, b"a comment");
        photo.extend_from_slice(&with_segment(&plain, 0xE1, b"Exif\0\0 a second picture"));
        assert!(is_plain_jpeg(&photo));
        assert_eq!(without_metadata(&photo), Some(kept));
    }

    #[test]
    fn a_photo_in_grey_is_plain() {
        let grey = jpeg_of(skia_safe::ColorType::Gray8);
        assert_eq!(grey[place(&grey, 0xC0) + 9], 1);
        // Grey has nothing to mix, whatever this says of it.
        assert!(is_plain_jpeg(&with_segment(
            &grey,
            0xEE,
            b"Adobe\0\x64\0\0\0\0\0"
        )));
    }

    #[test]
    fn a_file_readers_disagree_on_is_not_plain() {
        let plain = jpeg();
        let (scan, frame) = (place(&plain, SCAN), place(&plain, 0xC0));
        let without = |marker: u8| {
            let mut file = plain.clone();
            while let Some(at) = (0..place(&file, SCAN))
                .find(|&at| file[at..].starts_with(&[0xFF, marker]) && segment(&file, at).is_some())
            {
                let end = segment(&file, at).expect("a segment").end;
                file.drain(at..end);
            }
            file
        };
        let mut named = plain.clone();
        for (component, name) in b"RGB".iter().enumerate() {
            named[frame + 10 + 3 * component] = *name;
        }
        let mut garbage = plain.clone();
        garbage.splice(scan..scan, *b"Exif a place");
        let mut lossless = plain.clone();
        lossless[frame + 1] = 0xC3;
        for (what, file) in [
            (
                "cut in its samples",
                plain[..scan + (plain.len() - scan) / 2].to_vec(),
            ),
            ("without its end", plain[..plain.len() - 2].to_vec()),
            ("cut before its samples", plain[..scan].to_vec()),
            ("without tables", without(0xC4)),
            ("without quantization", without(0xDB)),
            ("garbage between segments", garbage),
            ("red, green and blue by name", named),
            (
                "red, green and blue by its marker",
                with_segment(&plain, 0xEE, b"Adobe\0\x64\0\0\0\0\0"),
            ),
            ("lossless", lossless),
            ("a PNG", b"\x89PNG\r\n\x1a\n".to_vec()),
            ("nothing", Vec::new()),
        ] {
            assert!(!is_plain_jpeg(&file), "{what}");
            assert_eq!(without_metadata(&file), None, "{what}");
        }
    }
}
