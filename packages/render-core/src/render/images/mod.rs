// Image painting (C.5): draw a decoded raster into an image node's box with
// the engine's three fit modes, rounded-corner / cover masking, mipmaps, and a
// gray placeholder (+ photo icon) when no asset is registered.
//
// TS parity source: the former TS renderer's `ImageLoader`.
//   * fit math, `fitSprite`: `fill` stretches to the
//     box, `contain` min-scales + centers (letterbox), `cover` max-scales +
//     centers and is CLIPPED to the box.
//   * mask, `needsMask` (ImageLoader.ts:177-181) + `updateMask`: a mask (the
//     rounded silhouette) is applied when cornerRadius > 0 OR fit == cover.
//   * placeholder, `drawPlaceholder` (ImageLoader.ts:30-57): fill the
//     silhouette `#E8E8E8`, and when the box is big enough (`iconSize > 4`)
//     draw the photo icon (frame rect stroke `#AAAAAA`, mountain polygon + sun
//     dot fill `#CCCCCC`).
//
// DECODE OWNERSHIP: this module never decodes. It takes an already-decoded
// `Option<&Image>` (None → placeholder); the `wasm_api` asset channel owns the
// `AssetStore` and lazily decodes referenced assets in a render() pre-pass,
// threading a read-only `ImageProvider` into the paint walk. This keeps image
// painting pure + unit-testable without the asset FFI.
//
// CONSCIOUS DEVIATION (matrix §7, recorded at C.9): the decode happens on the
// RENDER THREAD at first paint (the pre-pass), not off-thread. Off-thread
// decode is a phase-8 optimization.
//
// COORDINATE SPACE: like every other body painter, this draws in LOCAL space
// `(0, 0, w, h)`; the canvas matrix already carries the node's world placement
// (D10). The image's `src` rect is its full pixel extent; the `dst` rect is the
// fit-computed local rect.

use skia_safe::{
    canvas::SrcRectConstraint, sampling_options::FilterMode, Canvas, Image, MipmapMode, Paint,
    Path, Rect, SamplingOptions,
};

use crate::render::geometry::rounded_rect_path;
use crate::render::paints::apply_user_blend;
use crate::scene::modifiers::EffectiveLocal;
use crate::scene::paint_data::{BlendMode, ImageFit, ImageRef};

mod adjust;
#[cfg(feature = "blood")]
pub(crate) mod blood_image;
mod crop;
mod detail;
mod footprint;
mod placeholder;
mod tile;

use adjust::build_tone_color_filter;
pub(crate) use adjust::toned;
use crop::crop_src_rect;
use placeholder::draw_placeholder;
use tile::{tile_period, tile_shader};

pub use detail::{DetailWant, ImageDetail};

pub use footprint::{
    export_raster_target, fit_device_footprint, image_source_device_footprint,
    node_downscales_asset, resident_texture_serves, upload_target_dim, AssetFootprint,
    MAX_IMAGE_UPLOAD_PX,
};

#[cfg(test)]
mod tests;

/// A read-only lookup from an interned asset id to its decoded `Image`. The
/// `wasm_api` layer implements it over its `AssetStore` (decode-on-first-paint
/// pre-pass); the unit tests implement it over a tiny in-memory map. Threaded
/// into the paint walk so a `Kind::Image` node can resolve its bytes without
/// the renderer ever owning the asset channel.
pub trait ImageProvider {
    /// The decoded image for `asset_id` plus whether its resident GPU texture
    /// carries a mip chain (8e.1 gated mipmaps), or `None` when no asset is
    /// registered / it isn't uploaded yet / it failed to decode: the caller
    /// paints the placeholder instead. `mipmapped == true` → the texture was
    /// uploaded WITH mip levels (a visible node downscales it) so `draw_image`
    /// samples trilinear; `false` → plain bilinear (no mip mode, no aliasing
    /// risk since it's drawn at/above native size).
    fn image(&self, asset_id: u32) -> Option<(&Image, bool, (u32, u32))>;

    /// Part of `asset_id`'s source held sharper than its whole-image texture,
    /// when the host prepared one (`detail`).
    fn detail(&self, _asset_id: u32) -> Option<ImageDetail<'_>> {
        None
    }

    /// A draw enlarged `asset_id`'s whole-image texture and would show
    /// `want` from a detail (`detail`). A host that prepares details unions
    /// the wants of a frame.
    fn want_detail(&self, _asset_id: u32, _want: DetailWant) {}
}

/// An `ImageProvider` with no assets: every lookup misses. Used by paint-walk
/// callers (and tests) that never reference an image asset, so they always get
/// the placeholder. Cheaper than threading an empty map.
pub struct EmptyImageProvider;

impl ImageProvider for EmptyImageProvider {
    fn image(&self, _asset_id: u32) -> Option<(&Image, bool, (u32, u32))> {
        None
    }
}

/// How far from 1:1 a texture may be drawn and still be sampled as if it were
/// at its own size. An upload is sized to the image's footprint rounded up to
/// whole pixels, so a settled view draws it at 1:1 or a hair below.
const NEAR_ONE_TO_ONE: f32 = 1.1;

/// The sampling for one image draw, from how many texels land on one device
/// pixel (`texels_per_px`, the larger of the two axes).
///
/// * Near 1:1, Catmull-Rom. A footprint-sized texture is never aligned to the
///   pixel grid: its edge sits at a fraction of a pixel and its size differs
///   from the drawn size by under a pixel, so bilinear sampling lands between
///   two texels across most of the image and averages them, which halves fine
///   detail. The cubic keeps it, as a vector edge is kept.
/// * Magnified, bilinear: enlarging a texture past its pixels, a cubic would
///   ring around hard edges.
/// * Minified further (mid-gesture, before the settled view uploads the
///   smaller texture) trilinear when the texture carries mips (unbiased, see
///   `canvas_context_options`), so it never shimmers; plain bilinear when it
///   carries none, because then it is never drawn below its native size.
///
/// `hard_edges` (`keeps_hard_edges`) replaces the first two with the nearest
/// texel, so every pixel of the source is one solid block. Minified, it is
/// drawn as any other image: dropping texels would tear pixel art apart.
#[cfg(not(feature = "blood"))]
fn image_sampling(mipmapped: bool, texels_per_px: f32, hard_edges: bool) -> SamplingOptions {
    if hard_edges && texels_per_px <= 1.0 + ONE_TO_ONE_SLACK {
        return SamplingOptions::new(FilterMode::Nearest, MipmapMode::None);
    }
    if (1.0 / NEAR_ONE_TO_ONE..=NEAR_ONE_TO_ONE).contains(&texels_per_px) {
        return SamplingOptions::from(skia_safe::CubicResampler::catmull_rom());
    }
    let mip = if mipmapped && texels_per_px > 1.0 {
        MipmapMode::Linear
    } else {
        MipmapMode::None
    };
    SamplingOptions::new(FilterMode::Linear, mip)
}

#[cfg(feature = "blood")]
fn image_sampling(mipmapped: bool, texels_per_px: f32, hard_edges: bool) -> SamplingOptions {
    let policy = blood_image::sampling(mipmapped, texels_per_px, hard_edges);
    match policy {
        0 => SamplingOptions::new(FilterMode::Nearest, MipmapMode::None),
        1 => SamplingOptions::from(skia_safe::CubicResampler::catmull_rom()),
        2 => SamplingOptions::new(FilterMode::Linear, MipmapMode::Linear),
        3 => SamplingOptions::new(FilterMode::Linear, MipmapMode::None),
        _ => unreachable!("invalid image sampling policy {policy}"),
    }
}

/// Float slack around exactly one texel per device pixel.
const ONE_TO_ONE_SLACK: f32 = 1e-3;

/// Whether a draw from a texture holding `texels_per_source_px` texels for each
/// pixel of the source shows hard pixel edges: the image asks for them, and a
/// texel IS a source pixel. A texture brought down below the source (a stand-in
/// while a zoom settles) has only blended texels, whose blocks nobody drew.
fn keeps_hard_edges(image_ref: &ImageRef, texels_per_source_px: f32) -> bool {
    image_ref.pixelated && texels_per_source_px >= 1.0 - ONE_TO_ONE_SLACK
}

/// Texels per device pixel when `src` texels of an image are drawn into the
/// LOCAL `dst` size under the canvas's current matrix: the larger axis, at the
/// matrix's smallest scale. A perspective matrix reports infinity, so it keeps
/// the minifying sampling.
fn texels_per_px(canvas: &Canvas, src: (f32, f32), dst: (f32, f32)) -> f32 {
    let scale = canvas.local_to_device_as_3x3().min_scale();
    if scale <= 0.0 || dst.0 <= 0.0 || dst.1 <= 0.0 {
        return f32::INFINITY;
    }
    (src.0 / dst.0).max(src.1 / dst.1) / scale
}

/// The options every canvas `DirectContext` is made with, so that the image
/// sampling above means the same thing on Metal and WebGL.
///
/// Skia biases mipmapped texture fetches toward the larger level by default
/// (`sharpen_mipmapped_textures`). For a photo drawn between two levels that
/// is aliasing: at a zoom of 55–95 % the GPU still reads the full-size level,
/// fine detail turns to moiré that crawls as the zoom changes, and only an
/// exact power-of-two scale looks right. Unbiased trilinear sampling reads the
/// level the footprint needs.
pub fn canvas_context_options() -> skia_safe::gpu::ContextOptions {
    let mut options = skia_safe::gpu::ContextOptions::default();
    options.sharpen_mipmapped_textures = false;
    options
}

/// The fit-computed LOCAL destination rect for an image of pixel size
/// `(img_w, img_h)` in a `(box_w, box_h)` node box (TS parity: `fitSprite`).
///   * `Fill` → the whole box (stretch).
///   * `Contain` → min-scale, centered (letterbox bands stay the placeholder /
///     transparent).
///   * `Cover` → max-scale, centered; the overflow is trimmed by the cover clip
///     (see `draw_image`).
///   * `Crop` / `Tile` → the whole box: crop maps a source sub-rect onto the
///     box, tile repeats across the box, so both paint the full box extent
///     (their own draw path handles the source selection / repetition).
#[cfg(not(feature = "blood"))]
fn fit_dst(fit: ImageFit, box_w: f32, box_h: f32, img_w: f32, img_h: f32) -> Rect {
    match fit {
        ImageFit::Fill | ImageFit::Crop | ImageFit::Tile => Rect::from_wh(box_w, box_h),
        ImageFit::Contain | ImageFit::Cover => {
            // Degenerate image (0px): nothing to scale; collapse to the box.
            if img_w <= 0.0 || img_h <= 0.0 {
                return Rect::from_wh(box_w, box_h);
            }
            let sx = box_w / img_w;
            let sy = box_h / img_h;
            let scale = if matches!(fit, ImageFit::Contain) {
                sx.min(sy)
            } else {
                sx.max(sy)
            };
            let w = img_w * scale;
            let h = img_h * scale;
            let x = (box_w - w) * 0.5;
            let y = (box_h - h) * 0.5;
            Rect::from_xywh(x, y, w, h)
        }
    }
}

#[cfg(feature = "blood")]
fn fit_dst(fit: ImageFit, box_w: f32, box_h: f32, img_w: f32, img_h: f32) -> Rect {
    blood_image::fit(fit, box_w, box_h, img_w, img_h)
}

/// The LOCAL rect the WHOLE source of `image` lands on in a `w × h` box, for a
/// host that places the picture itself and clips it to the box (the PDF
/// export). `None` for a tile, which shows the source once per `tile_size`.
pub(crate) fn source_rect(
    image: &ImageRef,
    (w, h): (f32, f32),
    native: (u32, u32),
) -> Option<Rect> {
    let native = (native.0 as f32, native.1 as f32);
    match image.fit {
        ImageFit::Tile => None,
        ImageFit::Crop => {
            let part = crop_src_rect(native, image.crop);
            let (sx, sy) = (w / part.width(), h / part.height());
            Some(Rect::from_xywh(
                -part.left * sx,
                -part.top * sy,
                native.0 * sx,
                native.1 * sy,
            ))
        }
        fit => Some(fit_dst(fit, w, h, native.0, native.1)),
    }
}

/// The LOCAL size of one tile of `image` (`tile_period`).
pub(crate) fn tile_size(image: &ImageRef, native: (u32, u32)) -> (f32, f32) {
    tile_period(native, image.tile_scale)
}

/// Whether the node needs the rounded-silhouette clip (TS parity: `needsMask`).
/// Cover ALWAYS clips (it overflows the box); any positive corner radius clips.
/// `crop` and `tile` map/repeat exactly into the box (no overflow), so they need
/// the clip only for rounded corners: same as `fill`.
pub(crate) fn needs_mask(fit: ImageFit, corner_radius: [f32; 4]) -> bool {
    matches!(fit, ImageFit::Cover) || corner_radius.iter().any(|&r| r > 0.0)
}

/// One image body draw, described independently of WHERE it is being drawn.
///
/// Every image paint (a node body, a fill on any other kind) answers the same
/// five questions, and the two entry points below differ only in what they add
/// AROUND that answer (a silhouette clip and a blend mode). Carrying them as one
/// value keeps the two call paths from drifting into two slightly different
/// argument orders for the same thing.
///
/// * `eff`: the effective LOCAL box (`0, 0, w, h`) plus its corner radii; the
///   canvas matrix already carries the node's world placement.
/// * `image`: `Some((decoded asset, mipmapped, native size))`, or `None` → the
///   gray placeholder + icon. `None` covers BOTH an unregistered asset AND an
///   asset not yet decoded/uploaded this frame (8e.1 placeholder-then-upgrade:
///   the first reference paints this placeholder while the decode runs off the
///   critical path, then the upgraded frame paints the real pixels). The
///   `mipmapped` bool selects the per-image sampling mode (see `image_sampling`).
/// * `image_ref` (the paint reference): fit (TS parity: `fitSprite`), tone
///   adjustments, crop transform, tile scale.
/// * `smoothing`: corner smoothing for the silhouette / mask (squircle).
/// * `opacity`: accumulated ancestor opacity, folded into the image's and the
///   placeholder's alpha.
pub struct ImageDraw<'a> {
    pub eff: &'a EffectiveLocal,
    pub image: Option<(&'a Image, bool, (u32, u32))>,
    /// Where a sharper part of the image may come from when the draw enlarges
    /// its texture (`detail`); `None` draws the texture alone.
    pub detail: Option<&'a dyn ImageProvider>,
    pub image_ref: &'a ImageRef,
    pub smoothing: f32,
    pub opacity: f32,
}

/// Draw an image node's body in LOCAL space.
///
/// MASK (TS parity: `updateMask`): when `needs_mask` (cover OR rounded), the
/// image is clipped to the rounded silhouette before drawing; the cover
/// overflow and the corner cut both come from one clip. Fill/contain on a
/// sharp-cornered node need no clip (contain's letterbox stays empty; fill maps
/// exactly to the box).
pub fn draw_image(canvas: &Canvas, draw: ImageDraw<'_>) {
    draw_image_impl(canvas, &draw, None);
}

/// Draw an image PAINT inside another node's silhouette, under the fill's own
/// blend mode. Same body as `draw_image`, plus the clip that keeps it inside the
/// shape the fill belongs to.
#[allow(clippy::too_many_arguments)]
pub(crate) fn draw_image_fill(
    canvas: &Canvas,
    draw: ImageDraw<'_>,
    silhouette: &Path,
    blend_mode: BlendMode,
) {
    canvas.save();
    canvas.clip_path(silhouette, skia_safe::ClipOp::Intersect, true);
    draw_image_impl(canvas, &draw, Some(blend_mode));
    canvas.restore();
}

fn draw_image_impl(canvas: &Canvas, draw: &ImageDraw<'_>, blend_mode: Option<BlendMode>) {
    let &ImageDraw {
        eff,
        image,
        detail,
        image_ref,
        smoothing,
        opacity: world_opacity,
    } = draw;
    if eff.w <= 0.0 || eff.h <= 0.0 {
        return;
    }

    let Some((image, mipmapped, native_size)) = image else {
        draw_placeholder(canvas, eff, smoothing, world_opacity, blend_mode);
        return;
    };

    let fit = image_ref.fit;
    let hard_edges = keeps_hard_edges(
        image_ref,
        (image.width() as f32 / native_size.0 as f32)
            .min(image.height() as f32 / native_size.1 as f32),
    );

    // The mask clips BOTH the cover overflow and any corner cut to the rounded
    // silhouette. Pushed inside a save() so it pops cleanly.
    let masked = needs_mask(fit, eff.corner_radius);
    if masked {
        canvas.save();
        let clip = rounded_rect_path(eff.w, eff.h, eff.corner_radius, smoothing);
        canvas.clip_path(&clip, skia_safe::ClipOp::Intersect, true);
    }

    let mut paint = Paint::default();
    paint.set_anti_alias(true);
    // World opacity multiplies the image through the same accumulated chain
    // used by fills and strokes.
    paint.set_alpha_f(world_opacity);
    if let Some(blend_mode) = blend_mode {
        apply_user_blend(&mut paint, blend_mode);
    }
    // Tone adjustments (P2): a colour filter on the paint, so it applies whether
    // the image is drawn as a rect (fill/contain/cover/crop) OR a repeat shader
    // (tile). `None` for a neutral adjust ⇒ no filter ⇒ byte-identical output.
    if let Some(cf) = image_ref.adjust.and_then(build_tone_color_filter) {
        paint.set_color_filter(cf);
    }

    match fit {
        // TILE (P3): repeat the source across the box via an image shader, one
        // tile = the source's native pixel size × tileScale in LOCAL units.
        ImageFit::Tile => {
            let period = tile_period(native_size, image_ref.tile_scale);
            let texels = (image.width() as f32, image.height() as f32);
            let sampling =
                image_sampling(mipmapped, texels_per_px(canvas, texels, period), hard_edges);
            if let Some(shader) = tile_shader(image, native_size, image_ref.tile_scale, sampling) {
                paint.set_shader(shader);
                canvas.draw_rect(Rect::from_wh(eff.w, eff.h), &paint);
            }
        }
        // CROP (P3): sample a source sub-rect (from the crop transform) into the
        // whole box, like cover, but the region is author-selected, not centred.
        ImageFit::Crop => {
            let texels = (image.width() as f32, image.height() as f32);
            let src = crop_src_rect(texels, image_ref.crop);
            let dst = Rect::from_wh(eff.w, eff.h);
            let drawn = detail.is_some_and(|provider| {
                detail::draw_from_detail(
                    canvas,
                    provider,
                    image_ref,
                    image,
                    native_size,
                    src,
                    dst,
                    &paint,
                )
            });
            let sampling = image_sampling(
                mipmapped,
                texels_per_px(
                    canvas,
                    (src.width(), src.height()),
                    (dst.width(), dst.height()),
                ),
                hard_edges,
            );
            if !drawn {
                canvas.draw_image_rect_with_sampling_options(
                    image,
                    Some((&src, SrcRectConstraint::Strict)),
                    dst,
                    sampling,
                    &paint,
                );
            }
        }
        // FILL / CONTAIN / COVER: the existing fit math (whole source → dst rect).
        _ => {
            let dst = fit_dst(
                fit,
                eff.w,
                eff.h,
                image.width() as f32,
                image.height() as f32,
            );
            let texels = (image.width() as f32, image.height() as f32);
            let whole = Rect::from_wh(texels.0, texels.1);
            let drawn = detail.is_some_and(|provider| {
                detail::draw_from_detail(
                    canvas,
                    provider,
                    image_ref,
                    image,
                    native_size,
                    whole,
                    dst,
                    &paint,
                )
            });
            if !drawn {
                let sampling = image_sampling(
                    mipmapped,
                    texels_per_px(canvas, texels, (dst.width(), dst.height())),
                    hard_edges,
                );
                canvas.draw_image_rect_with_sampling_options(image, None, dst, sampling, &paint);
            }
        }
    }

    if masked {
        canvas.restore();
    }
}
