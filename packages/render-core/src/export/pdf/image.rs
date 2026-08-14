//! The image-asset input seam: a dependency-inverted resolver from an interned
//! asset id to straight-alpha RGBA8 bytes, so the emitter never sees the asset
//! store (the same inversion as `ImageProvider` on the raster side).

use std::hash::{Hash, Hasher};
use std::sync::Arc;

use krilla::image::{BitsPerComponent, CustomImage, Image, ImageColorspace};

/// A cheap-to-clone/hash custom-image adapter. Krilla's Emscripten-only patch
/// applies its safe stored-zlib encoder solely at this explicit seam; every
/// native target and every non-image PDF stream keeps the upstream compressor.
#[derive(Clone)]
struct PdfRgbaImage {
    rgb: Arc<[u8]>,
    alpha: Arc<[u8]>,
    size: (u32, u32),
    fingerprint: [u64; 2],
}

impl Hash for PdfRgbaImage {
    fn hash<H: Hasher>(&self, state: &mut H) {
        self.size.hash(state);
        self.fingerprint[0].hash(state);
        self.fingerprint[1].hash(state);
    }
}

impl CustomImage for PdfRgbaImage {
    fn color_channel(&self) -> &[u8] {
        &self.rgb
    }

    fn alpha_channel(&self) -> Option<&[u8]> {
        Some(&self.alpha)
    }

    fn bits_per_component(&self) -> BitsPerComponent {
        BitsPerComponent::Eight
    }

    fn size(&self) -> (u32, u32) {
        self.size
    }

    fn icc_profile(&self) -> Option<&[u8]> {
        None
    }

    fn color_space(&self) -> ImageColorspace {
        ImageColorspace::Rgb
    }
}

pub(super) fn image_from_rgba8(rgba: Vec<u8>, width: u32, height: u32) -> Option<Image> {
    if width == 0 || height == 0 {
        return None;
    }
    let pixels = usize::try_from(width)
        .ok()?
        .checked_mul(usize::try_from(height).ok()?)?;
    if rgba.len() != pixels.checked_mul(4)? {
        return None;
    }

    let mut rgb = Vec::with_capacity(pixels.checked_mul(3)?);
    let mut alpha = Vec::with_capacity(pixels);
    let mut fingerprint = [0xcbf2_9ce4_8422_2325, 0x9e37_79b9_7f4a_7c15];
    for pixel in rgba.chunks_exact(4) {
        rgb.extend_from_slice(&pixel[..3]);
        alpha.push(pixel[3]);
        for &byte in pixel {
            fingerprint[0] ^= u64::from(byte);
            fingerprint[0] = fingerprint[0].wrapping_mul(0x0000_0100_0000_01b3);
            fingerprint[1] = fingerprint[1]
                .rotate_left(7)
                .wrapping_add(u64::from(byte))
                .wrapping_mul(0x9e37_79b1_85eb_ca87);
        }
    }

    Image::from_custom(
        PdfRgbaImage {
            rgb: rgb.into(),
            alpha: alpha.into(),
            size: (width, height),
            fingerprint,
        },
        false,
    )
    .ok()
}

/// Resolves an interned image asset id to straight-alpha RGBA8 bytes + pixel
/// dimensions. The production wiring (`RenderState::export_node_pdf`) reads the
/// retained CPU raster the raster export already materializes; tests pass a
/// static resolver. Keeps the emitter free of the asset-store type (the same
/// inversion as `ImageProvider` on the raster side).
pub trait PdfImageResolver {
    fn resolve(&self, asset_id: u32) -> Option<(Vec<u8>, u32, u32)>;
}

/// A resolver that never resolves — the default when a subtree has no images.
pub struct NoImages;

impl PdfImageResolver for NoImages {
    fn resolve(&self, _asset_id: u32) -> Option<(Vec<u8>, u32, u32)> {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn custom_image_rejects_malformed_rgba() {
        assert!(image_from_rgba8(vec![0; 7], 2, 1).is_none());
        assert!(image_from_rgba8(vec![], 0, 1).is_none());
    }

    #[test]
    fn custom_image_accepts_exact_rgba() {
        assert!(image_from_rgba8(vec![20, 40, 60, 80, 1, 2, 3, 4], 2, 1).is_some());
    }
}
