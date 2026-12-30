//! Image detail: part of an image's source held at a higher resolution than
//! its whole-image texture.
//!
//! The whole-image texture is the size the image draws, but never above
//! `MAX_IMAGE_UPLOAD_PX`, so a photo zoomed in past that keeps drawing it
//! enlarged and reads soft beside vectors that stay sharp at any zoom. Only the
//! part on screen needs the sharper pixels, and that part is never larger than
//! the screen however far the zoom goes. So a draw that enlarges the whole
//! texture reports which part of the source it shows and at what resolution
//! (`ImageProvider::want_detail`); the host prepares that part off the render
//! thread and offers it back (`ImageProvider::detail`). A draw whose whole
//! visible part the detail covers draws from the detail alone, so there is one
//! source per pixel: no seam where the two meet and no double alpha.

use skia_safe::{canvas::SrcRectConstraint, Canvas, Image, Matrix, Paint, Rect};

use super::{
    image_sampling, keeps_hard_edges, texels_per_px, ImageProvider, NEAR_ONE_TO_ONE,
    ONE_TO_ONE_SLACK,
};
use crate::scene::paint_data::ImageRef;

/// Part of an image's source held at a higher resolution than its whole-image
/// texture.
pub struct ImageDetail<'a> {
    pub image: &'a Image,
    /// The part of the source it holds, in native source pixels.
    pub region: Rect,
    /// Its texels per source pixel.
    pub texels_per_source_px: f32,
}

/// What a draw asked of an image's detail: the part of the source it shows,
/// in native source pixels, and how many texels per source pixel draw it 1:1
/// (at most 1: the source has no more).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct DetailWant {
    pub region: Rect,
    pub texels_per_source_px: f32,
    /// The draw shows the source's pixels as hard-edged blocks, so a texture a
    /// little below `texels_per_source_px` will not do: it has blended them.
    pub hard_edges: bool,
}

impl DetailWant {
    /// The union of two draws' wants: both parts, at the finer resolution.
    pub fn union(self, other: DetailWant) -> DetailWant {
        let mut region = self.region;
        region.join(other.region);
        DetailWant {
            region,
            texels_per_source_px: self.texels_per_source_px.max(other.texels_per_source_px),
            hard_edges: self.hard_edges || other.hard_edges,
        }
    }
}

/// Draw `texture_src` of the whole-image `texture` (a `native`-pixel source)
/// into the LOCAL `dst`, from the provider's detail when the whole texture is
/// enlarged on screen and the detail covers the part of `dst` the canvas
/// shows. Reports what it would need otherwise. Returns whether it drew.
#[allow(clippy::too_many_arguments)]
pub(super) fn draw_from_detail(
    canvas: &Canvas,
    provider: &dyn ImageProvider,
    image_ref: &ImageRef,
    texture: &Image,
    native: (u32, u32),
    texture_src: Rect,
    dst: Rect,
    paint: &Paint,
) -> bool {
    let Some(want) = detail_want(canvas, image_ref, texture, native, texture_src, dst) else {
        return false;
    };
    provider.want_detail(image_ref.asset_id, want);
    let Some(detail) = provider.detail(image_ref.asset_id) else {
        return false;
    };
    // Finer than the whole texture, and not so fine it would be minified
    // without mips.
    let whole = texture.width() as f32 / native.0 as f32;
    let usable = detail.texels_per_source_px > whole
        && detail.texels_per_source_px <= want.texels_per_source_px * NEAR_ONE_TO_ONE;
    if !usable || !contains(&detail.region, &want.region) || detail.region.is_empty() {
        return false;
    }
    // The shown part, in the detail texture and in local space.
    let source = source_rect(texture, native, texture_src);
    let to_local = |r: Rect| {
        Rect::from_ltrb(
            dst.left + (r.left - source.left) * dst.width() / source.width(),
            dst.top + (r.top - source.top) * dst.height() / source.height(),
            dst.left + (r.right - source.left) * dst.width() / source.width(),
            dst.top + (r.bottom - source.top) * dst.height() / source.height(),
        )
    };
    let (sx, sy) = (
        detail.image.width() as f32 / detail.region.width(),
        detail.image.height() as f32 / detail.region.height(),
    );
    let shown = Rect::from_ltrb(
        source.left.max(detail.region.left),
        source.top.max(detail.region.top),
        source.right.min(detail.region.right),
        source.bottom.min(detail.region.bottom),
    );
    let detail_src = Rect::from_ltrb(
        (shown.left - detail.region.left) * sx,
        (shown.top - detail.region.top) * sy,
        (shown.right - detail.region.left) * sx,
        (shown.bottom - detail.region.top) * sy,
    );
    let local = to_local(shown);
    let sampling = image_sampling(
        false,
        texels_per_px(
            canvas,
            (detail_src.width(), detail_src.height()),
            (local.width(), local.height()),
        ),
        keeps_hard_edges(image_ref, detail.texels_per_source_px),
    );
    canvas.draw_image_rect_with_sampling_options(
        detail.image,
        Some((&detail_src, SrcRectConstraint::Strict)),
        local,
        sampling,
        paint,
    );
    true
}

/// What the draw of `texture_src` into `dst` asks of the detail, or `None`
/// when the whole texture already draws it at about its own size or the
/// source has nothing finer. "About" is not enough for hard pixel edges.
fn detail_want(
    canvas: &Canvas,
    image_ref: &ImageRef,
    texture: &Image,
    native: (u32, u32),
    texture_src: Rect,
    dst: Rect,
) -> Option<DetailWant> {
    if texture.width() as u32 >= native.0 && texture.height() as u32 >= native.1 {
        return None;
    }
    let texels = texels_per_px(
        canvas,
        (texture_src.width(), texture_src.height()),
        (dst.width(), dst.height()),
    );
    let source = source_rect(texture, native, texture_src);
    let source_px_per_px = texels_per_px(
        canvas,
        (source.width(), source.height()),
        (dst.width(), dst.height()),
    );
    let hard_edges = image_ref.pixelated && source_px_per_px <= 1.0 + ONE_TO_ONE_SLACK;
    if !texels.is_finite() || (!hard_edges && texels * NEAR_ONE_TO_ONE >= 1.0) {
        return None;
    }
    let matrix = canvas.local_to_device_as_3x3();
    let inverse = matrix.invert()?;
    let clip = Rect::from(canvas.device_clip_bounds()?);
    let shown_local = inverse.map_rect(clip).0;
    let mut shown = dst;
    if !shown.intersect(shown_local) {
        return None;
    }
    let region = Rect::from_ltrb(
        source.left + (shown.left - dst.left) * source.width() / dst.width(),
        source.top + (shown.top - dst.top) * source.height() / dst.height(),
        source.left + (shown.right - dst.left) * source.width() / dst.width(),
        source.top + (shown.bottom - dst.top) * source.height() / dst.height(),
    );
    let device_per_source = device_scale(&matrix) * dst.width() / source.width();
    Some(DetailWant {
        region,
        texels_per_source_px: if hard_edges {
            1.0
        } else {
            device_per_source.min(1.0)
        },
        hard_edges,
    })
}

/// `texture_src` in native source pixels.
fn source_rect(texture: &Image, native: (u32, u32), texture_src: Rect) -> Rect {
    let (kx, ky) = (
        native.0 as f32 / texture.width() as f32,
        native.1 as f32 / texture.height() as f32,
    );
    Rect::from_ltrb(
        texture_src.left * kx,
        texture_src.top * ky,
        texture_src.right * kx,
        texture_src.bottom * ky,
    )
}

/// The matrix's largest scale: the axis that needs the most texels.
fn device_scale(matrix: &Matrix) -> f32 {
    let scale = matrix.max_scale();
    if scale > 0.0 {
        scale
    } else {
        1.0
    }
}

/// Whether `outer` contains `inner`, up to a hundredth of a pixel.
fn contains(outer: &Rect, inner: &Rect) -> bool {
    const SLACK: f32 = 0.01;
    inner.left >= outer.left - SLACK
        && inner.top >= outer.top - SLACK
        && inner.right <= outer.right + SLACK
        && inner.bottom <= outer.bottom + SLACK
}
