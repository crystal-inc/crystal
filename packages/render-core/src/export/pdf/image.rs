//! The image-asset input seam: a dependency-inverted resolver from an image
//! reference to the picture the document embeds, so the emitter never sees the
//! asset store (the same inversion as `ImageProvider` on the raster side); and
//! how that picture is placed on the page, by the canvas's own fit rules.

use std::hash::{Hash, Hasher};
use std::sync::Arc;

use krilla::geom::{Path as KPath, Size};
use krilla::image::{BitsPerComponent, CustomImage, Image, ImageColorspace};
use krilla::paint::{Fill as KFill, FillRule as KFillRule, Pattern};
use krilla::surface::Surface;
use skia_safe::codec::EncodedOrigin;
use skia_safe::{Matrix, Rect};

use super::convert::{matrix_to_krilla, norm, path_to_krilla};
use super::jpeg::without_metadata;
use crate::render::geometry::rounded_rect_path;
use crate::render::images::{needs_mask, source_rect, tile_size};
use crate::scene::modifiers::EffectiveLocal;
use crate::scene::paint_data::{ImageFit, ImageRef};

#[cfg(feature = "blood")]
#[repr(C)]
struct BloodFingerprint {
    first: u64,
    second: u64,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_export_pdf_image_bytes(width: i32, height: i32, retained: bool) -> u64;
    fn crystal_export_pdf_jpeg_bytes(len: u64) -> u64;
    fn crystal_export_pdf_rgba_pixels(width: u32, height: u32, len: u64) -> u64;
    fn crystal_export_pdf_split_rgba(
        rgba: *const u8,
        rgba_len: usize,
        rgb: *mut u8,
        rgb_len: usize,
        alpha: *mut u8,
        alpha_len: usize,
    ) -> BloodFingerprint;
}

/// Aggregate image working-set ceiling for one PDF export. The reservation is
/// shared by regular document assets and effect/instance islands. For pixels the
/// charge covers the largest of the real overlapping phases: bake surface + readback +
/// retained input; and, during serialization, retained RGBA + raw planar split +
/// encoded channels + Krilla image chunks + the final PDF copy. A JPEG file is
/// charged its copies (`file_bytes`). Per-copy object allowances cover XObject
/// dictionaries, xref entries and allocator metadata.
pub(crate) const MAX_PDF_IMAGE_WORKING_BYTES: u64 = 512 * 1024 * 1024;
#[cfg(not(feature = "blood"))]
const CONSERVATIVE_DEFLATE_BLOCK: u64 = 16 * 1024;
#[cfg(not(feature = "blood"))]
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

    #[cfg(feature = "blood")]
    pub(crate) fn required_bytes(width: i32, height: i32) -> Option<u64> {
        let bytes = crate::blood::checked(|| unsafe {
            crystal_export_pdf_image_bytes(width, height, true)
        });
        (bytes != 0).then_some(bytes)
    }

    #[cfg(not(feature = "blood"))]
    pub(crate) fn required_bytes(width: i32, height: i32) -> Option<u64> {
        let pixels = u64::try_from(width)
            .ok()?
            .checked_mul(u64::try_from(height).ok()?)?;
        if pixels == 0 {
            return None;
        }
        let rgba = pixels.checked_mul(4)?;
        let bake_peak = rgba.checked_mul(3)?;
        let output_peak = rgba
            .checked_mul(2)?
            .checked_add(Self::written_bytes(width, height)?)?;
        Some(
            bake_peak
                .checked_add(PDF_IMAGE_OBJECT_ALLOWANCE)?
                .max(output_peak),
        )
    }

    /// The most the writer sets aside for the pixels of a picture in the finished
    /// document: three times what they take as streams that did not get smaller.
    #[cfg(feature = "blood")]
    pub(crate) fn written_bytes(width: i32, height: i32) -> Option<u64> {
        let bytes = crate::blood::checked(|| unsafe {
            crystal_export_pdf_image_bytes(width, height, false)
        });
        (bytes != 0).then_some(bytes)
    }

    #[cfg(not(feature = "blood"))]
    pub(crate) fn written_bytes(width: i32, height: i32) -> Option<u64> {
        let pixels = u64::try_from(width)
            .ok()?
            .checked_mul(u64::try_from(height).ok()?)?;
        let rgb_stream = stored_stream_upper_bound(pixels.checked_mul(3)?)?;
        let alpha_stream = stored_stream_upper_bound(pixels)?;
        rgb_stream
            .checked_add(alpha_stream)?
            .checked_add(PDF_IMAGE_OBJECT_ALLOWANCE)?
            .checked_mul(3)
    }

    /// The charge of a JPEG file of `len` bytes: the copy the export keeps, the
    /// one in Krilla's chunks and the one in the final PDF. The writer sets as much
    /// aside for it in the finished document.
    #[cfg(feature = "blood")]
    pub(crate) fn file_bytes(len: u64) -> u64 {
        crate::blood::checked(|| unsafe { crystal_export_pdf_jpeg_bytes(len) })
    }

    #[cfg(not(feature = "blood"))]
    pub(crate) fn file_bytes(len: u64) -> u64 {
        len.saturating_add(PDF_IMAGE_OBJECT_ALLOWANCE)
            .saturating_mul(3)
    }

    pub(crate) fn reserve_rgba_bytes(&mut self, width: i32, height: i32) -> Option<u64> {
        let required = Self::required_bytes(width, height)?;
        #[cfg(feature = "blood")]
        if !crate::export::blood::reserve_bytes(&mut self.remaining, required) {
            return None;
        }
        #[cfg(not(feature = "blood"))]
        {
            if required > self.remaining {
                return None;
            }
            self.remaining -= required;
        }
        Some(required)
    }

    #[cfg(test)]
    pub(crate) fn reserve_rgba(&mut self, width: i32, height: i32) -> bool {
        self.reserve_rgba_bytes(width, height).is_some()
    }

    pub(crate) fn release_bytes(&mut self, bytes: u64) {
        #[cfg(feature = "blood")]
        {
            self.remaining = crate::export::blood::release_bytes(self.remaining, bytes, self.limit);
        }
        #[cfg(not(feature = "blood"))]
        {
            self.remaining = self.remaining.saturating_add(bytes).min(self.limit);
        }
    }

    #[cfg(feature = "blood")]
    pub(crate) fn reserve_bytes(&mut self, bytes: usize) -> bool {
        crate::export::blood::reserve_bytes(&mut self.remaining, bytes as u64)
    }

    #[cfg(not(feature = "blood"))]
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

#[cfg(not(feature = "blood"))]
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
    #[cfg(feature = "blood")]
    let (rgb, alpha, fingerprint) = {
        let pixels = crate::blood::checked(|| unsafe {
            crystal_export_pdf_rgba_pixels(width, height, rgba.len() as u64)
        }) as usize;
        if pixels == 0 {
            return None;
        }
        let mut rgb = vec![0; pixels * 3];
        let mut alpha = vec![0; pixels];
        let fingerprint = crate::blood::checked(|| unsafe {
            crystal_export_pdf_split_rgba(
                rgba.as_ptr(),
                rgba.len(),
                rgb.as_mut_ptr(),
                rgb.len(),
                alpha.as_mut_ptr(),
                alpha.len(),
            )
        });
        (rgb, alpha, [fingerprint.first, fingerprint.second])
    };
    #[cfg(not(feature = "blood"))]
    let (rgb, alpha, fingerprint) = {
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

        (rgb, alpha, fingerprint)
    };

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

/// A picture the document embeds once and every use of it draws.
#[derive(Clone)]
pub struct PdfPicture {
    image: Image,
    /// The pixel size of the upright source, which fits, crops and tiles are
    /// measured by; the embedded pixels may be fewer.
    native: (u32, u32),
    /// How the embedded pixels lie in the upright source.
    origin: EncodedOrigin,
}

impl PdfPicture {
    /// Straight-alpha RGBA8 pixels made from a source of `native` pixels.
    pub fn from_rgba8(
        pixels: Arc<[u8]>,
        width: u32,
        height: u32,
        native: (u32, u32),
    ) -> Option<Self> {
        Some(Self {
            image: image_from_rgba8(pixels, width, height)?,
            native,
            origin: EncodedOrigin::TopLeft,
        })
    }

    /// A JPEG file made from a source of `native` pixels, its own stored turned by
    /// `origin`.
    pub(crate) fn from_jpeg(
        file: &[u8],
        native: (u32, u32),
        origin: EncodedOrigin,
    ) -> Option<Self> {
        Some(Self {
            image: Image::from_jpeg_with_icc(without_metadata(file)?.into(), None, false).ok()?,
            native,
            origin,
        })
    }

    /// Draw the whole source over `dst`.
    fn draw(&self, surface: &mut Surface<'_>, dst: Rect) {
        let (native_w, native_h) = (self.native.0 as f32, self.native.1 as f32);
        // The embedded pixels, stretched over the source's as they are stored.
        let stored = if self.origin.swaps_width_height() {
            (native_h, native_w)
        } else {
            (native_w, native_h)
        };
        let Some(size) = Size::from_wh(stored.0, stored.1) else {
            return;
        };
        let place = Matrix::translate((dst.left, dst.top))
            * Matrix::scale((dst.width() / native_w, dst.height() / native_h))
            * self.origin.to_matrix((native_w as i32, native_h as i32));
        surface.push_transform(&matrix_to_krilla(&place));
        surface.draw_image(self.image.clone(), size);
        surface.pop();
    }
}

/// Draw `image`'s `picture` in a node's box as the canvas does
/// (`render::images::draw_image`): placed by its fit, clipped to the box where
/// it would leave it, and to `silhouette` when it is a fill of that shape.
pub(super) fn draw_picture(
    surface: &mut Surface<'_>,
    picture: &PdfPicture,
    image: &ImageRef,
    eff: &EffectiveLocal,
    smoothing: f32,
    silhouette: Option<(&KPath, KFillRule)>,
    opacity: f32,
) {
    let whole = Rect::from_wh(eff.w, eff.h);
    let boxed = needs_mask(image.fit, eff.corner_radius) || image.fit == ImageFit::Crop;
    let clip = boxed
        .then(|| rounded_rect_path(eff.w, eff.h, eff.corner_radius, smoothing))
        .as_ref()
        .and_then(path_to_krilla);
    let source = source_rect(image, (eff.w, eff.h), picture.native);
    let mut scopes = 0;
    // A tiled picture carries its opacity in its paint: macOS draws a pattern
    // inside a transparency group upside down.
    if opacity < 1.0 && source.is_some() {
        surface.push_opacity(norm(opacity));
        scopes += 1;
    }
    if let Some((path, rule)) = silhouette {
        surface.push_clip_path(path, &rule);
        scopes += 1;
    }
    if let Some(clip) = &clip {
        surface.push_clip_path(clip, &KFillRule::NonZero);
        scopes += 1;
    }
    match source {
        Some(dst) if dst.is_finite() && !dst.is_empty() => picture.draw(surface, dst),
        Some(_) => {}
        None => {
            let (width, height) = tile_size(image, picture.native);
            let mut builder = surface.stream_builder();
            let mut tile = builder.surface();
            picture.draw(&mut tile, Rect::from_wh(width, height));
            tile.finish();
            let pattern = Pattern {
                stream: builder.finish(),
                transform: krilla::geom::Transform::identity(),
                width,
                height,
            };
            if let Some(path) = path_to_krilla(&skia_safe::Path::rect(whole, None)) {
                surface.set_stroke(None);
                surface.set_fill(Some(KFill {
                    paint: pattern.into(),
                    opacity: norm(opacity),
                    rule: KFillRule::NonZero,
                }));
                surface.draw_path(&path);
            }
        }
    }
    for _ in 0..scopes {
        surface.pop();
    }
}

/// What tells one embedded picture from another: its asset and the tones
/// applied to its pixels. How it is placed is each use's own.
pub type PictureKey = (u32, Option<[u32; 7]>);

pub fn picture_key(image: &ImageRef) -> PictureKey {
    let tones = image
        .adjust
        .filter(|tones| tones.iter().any(|&tone| tone != 0.0));
    (image.asset_id, tones.map(|tones| tones.map(f32::to_bits)))
}

/// Resolves an image reference to the picture that stands for it. The
/// production wiring (`RenderState::export_node_pdf`) reads what the export
/// prepared; tests pass a static resolver. Keeps the emitter free of the
/// asset-store type (the same inversion as `ImageProvider` on the raster side).
#[derive(Clone)]
pub enum PdfImageResolution {
    Picture(PdfPicture),
    Missing,
    BudgetRejected,
}

pub trait PdfImageResolver {
    fn resolve(&self, image: &ImageRef) -> PdfImageResolution;
}

/// A resolver that never resolves: the default when a subtree has no images.
pub struct NoImages;

impl PdfImageResolver for NoImages {
    fn resolve(&self, _image: &ImageRef) -> PdfImageResolution {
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
