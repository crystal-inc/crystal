//! The image-asset input seam: a dependency-inverted resolver from an interned
//! asset id to straight-alpha RGBA8 bytes, so the emitter never sees the asset
//! store (the same inversion as `ImageProvider` on the raster side).

use std::hash::{Hash, Hasher};
use std::sync::Arc;

use krilla::image::{BitsPerComponent, CustomImage, Image, ImageColorspace};

/// Aggregate image working-set ceiling for one PDF export. The reservation is
/// shared by regular document assets and effect/instance islands. Its charge
/// covers the largest of the real overlapping phases: bake surface + readback +
/// retained input; and, during serialization, retained RGBA + raw planar split +
/// encoded channels + Krilla image chunks + the final PDF copy. Per-copy object
/// allowances cover XObject dictionaries, xref entries and allocator metadata.
pub(crate) const MAX_PDF_IMAGE_WORKING_BYTES: u64 = 192 * 1024 * 1024;
const CONSERVATIVE_DEFLATE_BLOCK: u64 = 16 * 1024;
const PDF_IMAGE_OBJECT_ALLOWANCE: u64 = 1024;

pub(crate) struct PdfImageMemoryBudget {
    limit: u64,
    remaining: u64,
}

impl PdfImageMemoryBudget {
    pub(crate) fn production() -> Self {
        Self {
            limit: MAX_PDF_IMAGE_WORKING_BYTES,
            remaining: MAX_PDF_IMAGE_WORKING_BYTES,
        }
    }

    #[cfg(test)]
    pub(crate) fn with_bytes(remaining: u64) -> Self {
        Self {
            limit: remaining,
            remaining,
        }
    }

    pub(crate) fn required_bytes(width: i32, height: i32) -> Option<u64> {
        let pixels = u64::try_from(width)
            .ok()?
            .checked_mul(u64::try_from(height).ok()?)?;
        if pixels == 0 {
            return None;
        }
        let rgba = pixels.checked_mul(4)?;
        let rgb_stream = stored_stream_upper_bound(pixels.checked_mul(3)?)?;
        let alpha_stream = stored_stream_upper_bound(pixels)?;
        let encoded = rgb_stream.checked_add(alpha_stream)?;
        let bake_peak = rgba.checked_mul(3)?;
        let serialized_copies = encoded.checked_mul(3)?;
        let serialized_object_overhead = PDF_IMAGE_OBJECT_ALLOWANCE.checked_mul(3)?;
        let output_peak = rgba
            .checked_mul(2)?
            .checked_add(serialized_copies)?
            .checked_add(serialized_object_overhead)?;
        Some(
            bake_peak
                .checked_add(PDF_IMAGE_OBJECT_ALLOWANCE)?
                .max(output_peak),
        )
    }

    pub(crate) fn reserve_rgba_bytes(&mut self, width: i32, height: i32) -> Option<u64> {
        let required = Self::required_bytes(width, height)?;
        if required > self.remaining {
            return None;
        }
        self.remaining -= required;
        Some(required)
    }

    #[cfg(test)]
    pub(crate) fn reserve_rgba(&mut self, width: i32, height: i32) -> bool {
        self.reserve_rgba_bytes(width, height).is_some()
    }

    pub(crate) fn release_bytes(&mut self, bytes: u64) {
        self.remaining = self.remaining.saturating_add(bytes).min(self.limit);
    }

    pub(crate) fn reserve_bytes(&mut self, bytes: usize) -> bool {
        let Ok(bytes) = u64::try_from(bytes) else {
            return false;
        };
        if bytes > self.remaining {
            return false;
        }
        self.remaining -= bytes;
        true
    }

    pub(crate) fn remaining_bytes(&self) -> usize {
        usize::try_from(self.remaining).unwrap_or(usize::MAX)
    }
}

fn stored_stream_upper_bound(raw_bytes: u64) -> Option<u64> {
    let blocks =
        raw_bytes.checked_add(CONSERVATIVE_DEFLATE_BLOCK - 1)? / CONSERVATIVE_DEFLATE_BLOCK;
    // zlib header + stored-block headers + payload + Adler-32.
    6u64.checked_add(blocks.max(1).checked_mul(5)?)?
        .checked_add(raw_bytes)
}

/// A cheap-to-clone/hash custom-image adapter. Krilla's Emscripten-only patch
/// applies its safe stored-zlib encoder solely at this explicit seam; every
/// native target and every non-image PDF stream keeps the upstream compressor.
#[derive(Clone, Eq, PartialEq)]
struct PdfRgbaImage {
    rgb: Arc<[u8]>,
    alpha: Arc<[u8]>,
    size: (u32, u32),
    fingerprint: [u64; 2],
}

impl Hash for PdfRgbaImage {
    fn hash<H: Hasher>(&self, state: &mut H) {
        self.size.hash(state);
        // Krilla uses this hash as the custom-image dedup identity. The legacy
        // 128-bit fingerprint remains a cheap discriminator, but it cannot be
        // the equality proof: a collision must never alias two pixel payloads.
        self.fingerprint[0].hash(state);
        self.fingerprint[1].hash(state);
        self.rgb.hash(state);
        self.alpha.hash(state);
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

pub(super) fn image_from_rgba8(rgba: Arc<[u8]>, width: u32, height: u32) -> Option<Image> {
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
pub enum PdfImageResolution {
    Rgba {
        pixels: Arc<[u8]>,
        width: u32,
        height: u32,
    },
    Missing,
    BudgetRejected,
}

pub(super) enum PdfImageMaterialization {
    Image(Image),
    Missing,
    BudgetRejected,
}

impl PdfImageMaterialization {
    pub(super) fn from_resolution(resolution: PdfImageResolution) -> Self {
        match resolution {
            PdfImageResolution::Rgba {
                pixels,
                width,
                height,
            } if width > 0 && height > 0 => image_from_rgba8(pixels, width, height)
                .map(Self::Image)
                .unwrap_or(Self::Missing),
            PdfImageResolution::Rgba { .. } | PdfImageResolution::Missing => Self::Missing,
            PdfImageResolution::BudgetRejected => Self::BudgetRejected,
        }
    }
}

pub trait PdfImageResolver {
    fn resolve(&self, asset_id: u32) -> PdfImageResolution;
}

/// A resolver that never resolves — the default when a subtree has no images.
pub struct NoImages;

impl PdfImageResolver for NoImages {
    fn resolve(&self, _asset_id: u32) -> PdfImageResolution {
        PdfImageResolution::Missing
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::hash_map::DefaultHasher;

    fn custom_image_hash(image: &PdfRgbaImage) -> u64 {
        let mut state = DefaultHasher::new();
        image.hash(&mut state);
        state.finish()
    }

    #[test]
    fn custom_image_rejects_malformed_rgba() {
        assert!(image_from_rgba8(vec![0; 7].into(), 2, 1).is_none());
        assert!(image_from_rgba8(Vec::new().into(), 0, 1).is_none());
    }

    #[test]
    fn custom_image_accepts_exact_rgba() {
        assert!(image_from_rgba8(vec![20, 40, 60, 80, 1, 2, 3, 4].into(), 2, 1).is_some());
    }

    #[test]
    fn custom_image_identity_survives_a_legacy_fingerprint_collision() {
        let first = PdfRgbaImage {
            rgb: vec![1, 2, 3].into(),
            alpha: vec![4].into(),
            size: (1, 1),
            fingerprint: [7, 11],
        };
        let second = PdfRgbaImage {
            rgb: vec![9, 8, 7].into(),
            alpha: vec![6].into(),
            size: (1, 1),
            fingerprint: [7, 11],
        };

        assert_ne!(custom_image_hash(&first), custom_image_hash(&second));
    }
}
