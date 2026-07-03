// Image painting (C.5): draw a decoded raster into an image node's box with
// the engine's three fit modes, rounded-corner / cover masking, mipmaps, and a
// gray placeholder (+ photo icon) when no asset is registered.
//
// TS parity source: `packages/renderer/src/traits/ImageLoader.ts`.
//   * fit math — `fitSprite` (ImageLoader.ts:227-248): `fill` stretches to the
//     box, `contain` min-scales + centers (letterbox), `cover` max-scales +
//     centers and is CLIPPED to the box.
//   * mask — `needsMask` (ImageLoader.ts:177-181) + `updateMask`: a mask (the
//     rounded silhouette) is applied when cornerRadius > 0 OR fit == cover.
//   * placeholder — `drawPlaceholder` (ImageLoader.ts:30-57): fill the
//     silhouette `#E8E8E8`, and when the box is big enough (`iconSize > 4`)
//     draw the photo icon (frame rect stroke `#AAAAAA`, mountain polygon + sun
//     dot fill `#CCCCCC`).
//
// DECODE OWNERSHIP — this module never decodes. It takes an already-decoded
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
// `(0, 0, w, h)` — the canvas matrix already carries the node's world placement
// (D10). The image's `src` rect is its full pixel extent; the `dst` rect is the
// fit-computed local rect.

use skia_safe::{
    sampling_options::FilterMode, Canvas, Color, Image, MipmapMode, Paint, PaintStyle, Path,
    PathBuilder, Point, Rect, SamplingOptions,
};

use crate::render::geometry::rounded_rect_path;
use crate::scene::modifiers::EffectiveLocal;
use crate::scene::paint_data::ImageFit;

/// ImageLoader.ts placeholder fill `#E8E8E8` (line 36).
const PLACEHOLDER_FILL: Color = Color::new(0xFF_E8_E8_E8);
/// ImageLoader.ts photo-icon frame stroke `#AAAAAA` (line 44).
const ICON_STROKE: Color = Color::new(0xFF_AA_AA_AA);
/// ImageLoader.ts photo-icon mountain + sun fill `#CCCCCC` (lines 52/55).
const ICON_FILL: Color = Color::new(0xFF_CC_CC_CC);

/// A read-only lookup from an interned asset id to its decoded `Image`. The
/// `wasm_api` layer implements it over its `AssetStore` (decode-on-first-paint
/// pre-pass); the unit tests implement it over a tiny in-memory map. Threaded
/// into the paint walk so a `Kind::Image` node can resolve its bytes without
/// the renderer ever owning the asset channel.
pub trait ImageProvider {
    /// The decoded image for `asset_id` plus whether its resident GPU texture
    /// carries a mip chain (8e.1 gated mipmaps), or `None` when no asset is
    /// registered / it isn't uploaded yet / it failed to decode — the caller
    /// paints the placeholder instead. `mipmapped == true` → the texture was
    /// uploaded WITH mip levels (a visible node downscales it) so `draw_image`
    /// samples trilinear; `false` → plain bilinear (no mip mode, no aliasing
    /// risk since it's drawn at/above native size).
    fn image(&self, asset_id: u32) -> Option<(&Image, bool)>;
}

/// An `ImageProvider` with no assets — every lookup misses. Used by paint-walk
/// callers (and tests) that never reference an image asset, so they always get
/// the placeholder. Cheaper than threading an empty map.
pub struct EmptyImageProvider;

impl ImageProvider for EmptyImageProvider {
    fn image(&self, _asset_id: u32) -> Option<(&Image, bool)> {
        None
    }
}

/// Per-image linear sampling, mip-mode gated on whether the texture carries a
/// mip chain (8e.1). When `mipmapped` (a visible node downscales the asset) the
/// `MipmapMode::Linear` trilinear path kills the zoom-out aliasing a single
/// full-res level would speckle. When NOT mipmapped (the asset is only ever
/// drawn at/above its native pixel size — UI icons, 1:1 photos) the texture has
/// no mip levels to sample, so `MipmapMode::None` plain bilinear is correct AND
/// avoids paying the +1/3 mip-chain VRAM the asset never needs. `FilterMode` is
/// always `Linear` (smooth magnify either way).
fn image_sampling(mipmapped: bool) -> SamplingOptions {
    let mip = if mipmapped {
        MipmapMode::Linear
    } else {
        MipmapMode::None
    };
    SamplingOptions::new(FilterMode::Linear, mip)
}

/// The fit-computed LOCAL destination rect for an image of pixel size
/// `(img_w, img_h)` in a `(box_w, box_h)` node box (TS parity: `fitSprite`).
///   * `Fill` → the whole box (stretch).
///   * `Contain` → min-scale, centered (letterbox bands stay the placeholder /
///     transparent).
///   * `Cover` → max-scale, centered; the overflow is trimmed by the cover clip
///     (see `draw_image`).
fn fit_dst(fit: ImageFit, box_w: f32, box_h: f32, img_w: f32, img_h: f32) -> Rect {
    match fit {
        ImageFit::Fill => Rect::from_wh(box_w, box_h),
        ImageFit::Contain | ImageFit::Cover => {
            // Degenerate image (0px) — nothing to scale; collapse to the box.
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

/// Whether the node needs the rounded-silhouette clip (TS parity: `needsMask`).
/// Cover ALWAYS clips (it overflows the box); any positive corner radius clips.
fn needs_mask(fit: ImageFit, corner_radius: [f32; 4]) -> bool {
    matches!(fit, ImageFit::Cover) || corner_radius.iter().any(|&r| r > 0.0)
}

/// The device-pixel footprint a node ACTUALLY paints its image at, honoring the
/// fit mode (FIX #7 — fit-aware footprint, 8e.2). Sizing the upload from the raw
/// node BOX under-resolves `cover`/`fill` in a box whose aspect doesn't match the
/// source: `cover` scales the image up to COVER the box (the overflow is
/// clipped, not absent), so the painted rect can be LARGER than the box in the
/// axis that ISN'T dictating the scale — e.g. an 800×100 banner covered by a
/// 1000×1000 source scales by the width (800/1000 = 0.8) to an 800×800 `dst`,
/// not the box's own 800×100. Sizing the upload from the box's raw AABB there
/// starves the actually-sampled 800-tall region down to a fraction of what's
/// needed. Returns the `fit_dst` rect (the same rect `draw_image` paints)
/// scaled to device pixels by `factor` (= scale × dpr).
pub fn fit_device_footprint(
    fit: ImageFit,
    box_w: f32,
    box_h: f32,
    native_w: f32,
    native_h: f32,
    factor: f32,
) -> (f32, f32) {
    let dst = fit_dst(fit, box_w, box_h, native_w, native_h);
    (dst.width() * factor, dst.height() * factor)
}

/// Per-asset device-footprint aggregate across every referencing VISIBLE node
/// this frame (8e.1 gated mipmaps + 8e.2 footprint-downscale). Two SEPARATE
/// rollups are kept from the same per-node footprints, because they answer two
/// different questions:
///   * `max_w`/`max_h` — the LARGEST footprint. Drives the UPLOAD SIZE (Lever
///     1): the ONE shared texture must be large enough to stay sharp for the
///     sharpest referencing use (a thumbnail sharing a hero's asset must not
///     starve the hero's resolution).
///   * `min_w`/`min_h` — the SMALLEST footprint. Drives the MIPMAP GATE (FIX
///     #6): mipmaps should attach iff ANY referencing node downscales the
///     asset — that reduces to "the per-axis MIN footprint is below native",
///     NOT "the per-axis MAX footprint is below native" (the pre-fix bug).
///
///     Proof: `node_downscales_asset` per node is `dw < native_w || dh <
///     native_h`. ORing that over every referencing node factors as
///     `(OR_i dw_i < native_w) || (OR_i dh_i < native_h)` =
///     `(min_i dw_i < native_w) || (min_i dh_i < native_h)` — EXACTLY
///     `node_downscales_asset(min_w, min_h, native_w, native_h)`. So a shared
///     hero (upscaled, no downscale) + thumbnail (downscaled) asset — the
///     pre-fix MAX-based check pinned the decision at the hero's at/above-native
///     footprint and never saw the thumbnail's downscale — now correctly mips
///     via the MIN aggregate.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct AssetFootprint {
    pub max_w: f32,
    pub max_h: f32,
    pub min_w: f32,
    pub min_h: f32,
}

impl AssetFootprint {
    /// A fresh aggregate with no node folded in yet. `max` starts at the
    /// smallest possible value (0) so the first `accumulate` sets it; `min`
    /// starts at +infinity so the first `accumulate` sets it too.
    pub fn new() -> Self {
        Self {
            max_w: 0.0,
            max_h: 0.0,
            min_w: f32::INFINITY,
            min_h: f32::INFINITY,
        }
    }

    /// Fold one more referencing node's device footprint `(dw, dh)` into the
    /// running MAX (sizing) and MIN (mip-gate) aggregates.
    pub fn accumulate(&mut self, dw: f32, dh: f32) {
        self.max_w = self.max_w.max(dw);
        self.max_h = self.max_h.max(dh);
        self.min_w = self.min_w.min(dw);
        self.min_h = self.min_h.min(dh);
    }

    /// Whether the mip gate should fire for this asset against a
    /// `(native_w, native_h)`-pixel source (FIX #6: the MIN-based "ANY node
    /// downscales" check — see the struct doc for the proof).
    pub fn wants_mipmaps(&self, native_w: f32, native_h: f32) -> bool {
        node_downscales_asset(self.min_w, self.min_h, native_w, native_h)
    }
}

impl Default for AssetFootprint {
    fn default() -> Self {
        Self::new()
    }
}

/// The DOWNSCALE RULE for the gated-mipmap decision (8e.1): does a node whose
/// on-screen draw size is `(device_w, device_h)` device pixels draw a
/// `(native_w, native_h)`-pixel asset BELOW its native size in EITHER dimension?
///
/// Mipmaps only help when downscaling (minification): a destination footprint
/// spanning many source texels aliases hard without a pre-averaged mip chain. At
/// or above native size (magnification) there's nothing to pre-filter — a mip
/// chain is +1/3 wasted VRAM. The decision is per-asset: the engine ORs this over
/// every referencing visible node's footprint, so an asset shrunk by ANY of them
/// is uploaded mipmapped (the conservative "if ever downscaled, mip" choice). The
/// device footprint folds `scale × dpr` (the same factor a tile bakes at); the
/// fit mode is irrelevant — `contain`/`cover` scale uniformly and `fill` can
/// shrink either axis, so an either-axis below-native test covers all three.
pub fn node_downscales_asset(device_w: f32, device_h: f32, native_w: f32, native_h: f32) -> bool {
    // A degenerate native size (0px) can't be "below native" meaningfully — treat
    // as no-downscale (the placeholder/empty path handles 0px assets elsewhere).
    if native_w <= 0.0 || native_h <= 0.0 {
        return false;
    }
    device_w < native_w || device_h < native_h
}

/// Hard ceiling on an UPLOADED image texture's longest edge in device pixels
/// (8e.2 footprint-downscale). A node drawn larger than this still uploads at
/// most a `MAX_IMAGE_UPLOAD_PX`-edge texture — the cap protects VRAM against a
/// huge node (or a giant native asset shown at/above native) blowing the budget
/// on one texture. 2048 is a sane working ceiling: it covers a full retina
/// screen at 1:1 while keeping a single heavy image at ~16MB instead of ~48MB.
pub const MAX_IMAGE_UPLOAD_PX: u32 = 2048;

/// Snap a continuous device footprint edge to a coarse power-of-two STEP ladder
/// (8e.2). A zoom-in grows the footprint continuously, but the uploaded texture
/// edge only jumps when the footprint crosses a power-of-two rung — so a slow
/// zoom re-uploads at most once per doubling, not every frame. Mirrors the
/// `ZOOM_LADDER` stepping the snapshot bake uses (constant within a band ⇒ no
/// per-frame re-upload), but on the raw pixel edge rather than the zoom scale.
///
/// Returns the SMALLEST power of two `>= footprint` (so the upload never has
/// LESS resolution than the node draws at), floored at 1. A non-finite / <= 0
/// footprint returns 1 (the degenerate-tiny path; the 0px asset is handled
/// upstream).
fn step_up_pow2(footprint: f32) -> u32 {
    if !footprint.is_finite() || footprint <= 1.0 {
        return 1;
    }
    let mut step = 1u32;
    // Grow until the rung covers the footprint. `footprint` is bounded by the
    // surface size × MAX_SNAPSHOT_RESOLUTION in practice; the cap below clamps
    // anything pathological, so this loop is short.
    while (step as f32) < footprint && step < (1u32 << 30) {
        step <<= 1;
    }
    step
}

/// The device-pixel size to UPLOAD an asset's GPU texture at, for a node whose
/// on-screen draw footprint is `(device_w, device_h)` against a `(native_w,
/// native_h)`-pixel source (8e.2 footprint-downscale — Lever 1). This is THE
/// VRAM lever: a 4000×3000 photo shown at 200px uploads a ~256² texture
/// (~0.25MB) instead of the full ~48MB.
///
/// Rules, in order:
///   * a degenerate source (0px) → `None` (nothing to upload; placeholder path).
///   * the upload edge is STEPPED (`step_up_pow2`) off the footprint so a
///     continuous zoom re-uploads only on a power-of-two crossing, not per frame.
///   * NEVER UPSCALE: the upload edge is capped at the native pixel size — a
///     node drawn above native still only uploads the native texture (uploading
///     bigger than the source can't add detail, only waste VRAM).
///   * capped at `MAX_IMAGE_UPLOAD_PX` so one giant node/asset can't blow VRAM.
///   * ASPECT-PRESERVING: the stepped/capped factor is taken on the dimension
///     whose limit binds hardest and applied to BOTH axes, so the uploaded
///     texture keeps the source's aspect ratio (no distortion — `draw_image`'s
///     fit math expects the source aspect).
///
/// Returns the upload `(w, h)` in device pixels (≈ the displayed footprint,
/// clamped to [1, native] per axis). When it equals the native size the caller
/// uploads `cpu_source` directly (no resize); otherwise it resizes first.
pub fn upload_target_dim(
    device_w: f32,
    device_h: f32,
    native_w: u32,
    native_h: u32,
) -> Option<(u32, u32)> {
    if native_w == 0 || native_h == 0 {
        return None;
    }
    // Stepped device edge per axis, then never above native (no upscale) and
    // never above the hard cap.
    let cap = MAX_IMAGE_UPLOAD_PX;
    let want_w = step_up_pow2(device_w).clamp(1, native_w.min(cap));
    let want_h = step_up_pow2(device_h).clamp(1, native_h.min(cap));

    // Preserve the source aspect ratio: take the per-axis downscale factor that
    // binds hardest (the smallest want/native), apply it to both axes. This
    // keeps the texture proportional so `fit_dst` (which scales by the source
    // aspect) is undistorted. Round to nearest, floor at 1.
    let fx = want_w as f32 / native_w as f32;
    let fy = want_h as f32 / native_h as f32;
    let factor = fx.min(fy).min(1.0);
    let out_w = ((native_w as f32 * factor).round() as u32).clamp(1, native_w);
    let out_h = ((native_h as f32 * factor).round() as u32).clamp(1, native_h);
    Some((out_w, out_h))
}

/// The photo-icon glyph (TS parity: `drawPlaceholder` lines 42-56), drawn
/// centered in the box. `icon_size = min(w, h) * 0.25`; suppressed when
/// `icon_size <= 4` (ImageLoader.ts:42). All coordinates are LOCAL.
fn draw_placeholder_icon(canvas: &Canvas, w: f32, h: f32, world_opacity: f32) {
    let icon_size = w.min(h) * 0.25;
    if icon_size <= 4.0 {
        return;
    }
    let cx = w * 0.5;
    let cy = h * 0.5;

    // Frame rect — stroke `#AAAAAA`, width 1.5 (ImageLoader.ts:43-44).
    let frame = Rect::from_xywh(
        cx - icon_size,
        cy - icon_size * 0.75,
        icon_size * 2.0,
        icon_size * 1.5,
    );
    let mut stroke_paint = Paint::default();
    stroke_paint.set_anti_alias(true);
    stroke_paint.set_style(PaintStyle::Stroke);
    stroke_paint.set_stroke_width(1.5);
    stroke_paint.set_color(ICON_STROKE);
    stroke_paint.set_alpha_f(stroke_paint.alpha_f() * world_opacity);
    canvas.draw_rect(frame, &stroke_paint);

    // Mountain polygon — fill `#CCCCCC` (ImageLoader.ts:46-52). The TS path is
    // an open polyline that PixiJS implicitly closes on fill; we close it.
    let mut pb = PathBuilder::new();
    pb.move_to((cx - icon_size * 0.6, cy + icon_size * 0.4));
    pb.line_to((cx - icon_size * 0.1, cy - icon_size * 0.1));
    pb.line_to((cx + icon_size * 0.3, cy + icon_size * 0.1));
    pb.line_to((cx + icon_size * 0.6, cy - icon_size * 0.2));
    pb.line_to((cx + icon_size * 0.6, cy + icon_size * 0.4));
    pb.line_to((cx - icon_size * 0.6, cy + icon_size * 0.4));
    pb.close();
    let mountain: Path = pb.detach();

    let mut fill_paint = Paint::default();
    fill_paint.set_anti_alias(true);
    fill_paint.set_color(ICON_FILL);
    fill_paint.set_alpha_f(fill_paint.alpha_f() * world_opacity);
    canvas.draw_path(&mountain, &fill_paint);

    // Sun dot — fill `#CCCCCC` (ImageLoader.ts:54-55).
    canvas.draw_circle(
        Point::new(cx - icon_size * 0.3, cy - icon_size * 0.25),
        icon_size * 0.15,
        &fill_paint,
    );
}

/// Paint the gray placeholder (silhouette fill `#E8E8E8` + photo icon). Used
/// when no asset is registered for the node (TS parity: `drawPlaceholder`).
fn draw_placeholder(
    canvas: &Canvas,
    eff: &EffectiveLocal,
    smoothing: f32,
    world_opacity: f32,
) {
    let path = rounded_rect_path(eff.w, eff.h, eff.corner_radius, smoothing);
    let mut paint = Paint::default();
    paint.set_anti_alias(true);
    paint.set_color(PLACEHOLDER_FILL);
    paint.set_alpha_f(paint.alpha_f() * world_opacity);
    canvas.draw_path(&path, &paint);

    draw_placeholder_icon(canvas, eff.w, eff.h, world_opacity);
}

/// Draw an image node's body in LOCAL space.
///
/// * `image` — `Some((decoded asset, mipmapped))`, or `None` → the gray
///   placeholder + icon. `None` covers BOTH an unregistered asset AND an asset
///   not yet decoded/uploaded this frame (8e.1 placeholder-then-upgrade — the
///   first reference paints this placeholder while the decode runs off the
///   critical path, then the upgraded frame paints the real pixels). The
///   `mipmapped` bool selects the per-image sampling mode (see `image_sampling`).
/// * `fit` — fill / contain / cover (TS parity: `fitSprite`).
/// * `smoothing` — corner smoothing for the silhouette / mask (squircle).
/// * `world_opacity` — accumulated ancestor opacity, folded into the image's
///   and the placeholder's alpha.
///
/// MASK (TS parity: `updateMask`): when `needs_mask` (cover OR rounded), the
/// image is clipped to the rounded silhouette before drawing — the cover
/// overflow and the corner cut both come from one clip. Fill/contain on a
/// sharp-cornered node need no clip (contain's letterbox stays empty; fill maps
/// exactly to the box).
pub fn draw_image(
    canvas: &Canvas,
    eff: &EffectiveLocal,
    image: Option<(&Image, bool)>,
    fit: ImageFit,
    smoothing: f32,
    world_opacity: f32,
) {
    if eff.w <= 0.0 || eff.h <= 0.0 {
        return;
    }

    let Some((image, mipmapped)) = image else {
        draw_placeholder(canvas, eff, smoothing, world_opacity);
        return;
    };

    let dst = fit_dst(fit, eff.w, eff.h, image.width() as f32, image.height() as f32);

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
    // World opacity multiplies the image (PixiJS sprite inherits container
    // alpha — the same accumulated chain fills/strokes use).
    paint.set_alpha_f(world_opacity);
    canvas.draw_image_rect_with_sampling_options(
        image,
        None,
        dst,
        image_sampling(mipmapped),
        &paint,
    );

    if masked {
        canvas.restore();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use skia_safe::{surfaces, EncodedImageFormat, Surface};

    /// Encode a tiny PNG: a 2×2 checkerboard of RED (top-left, bottom-right) and
    /// BLUE (top-right, bottom-left) — a known asset whose halves let fit math
    /// be probed (which color lands where after scale+center). Built with Skia
    /// so the bytes are a real, decodable PNG (the "tiny 4×4 PNG literal" the
    /// task asks for, produced deterministically rather than hardcoded).
    fn checker_png() -> Vec<u8> {
        let mut surface = surfaces::raster_n32_premul((2, 2)).expect("raster 2x2");
        let canvas = surface.canvas();
        let mut p = Paint::default();
        p.set_color(Color::from_rgb(255, 0, 0));
        canvas.draw_rect(Rect::from_xywh(0.0, 0.0, 1.0, 1.0), &p);
        canvas.draw_rect(Rect::from_xywh(1.0, 1.0, 1.0, 1.0), &p);
        p.set_color(Color::from_rgb(0, 0, 255));
        canvas.draw_rect(Rect::from_xywh(1.0, 0.0, 1.0, 1.0), &p);
        canvas.draw_rect(Rect::from_xywh(0.0, 1.0, 1.0, 1.0), &p);
        let image = surface.image_snapshot();
        image
            .encode(None, EncodedImageFormat::PNG, None)
            .expect("png")
            .as_bytes()
            .to_vec()
    }

    /// A solid `w`×`h` PNG of one RGB color — for fit positioning probes where a
    /// uniform color reads cleanly inside vs outside the painted dst rect.
    fn solid_png(w: i32, h: i32, color: Color) -> Vec<u8> {
        let mut surface = surfaces::raster_n32_premul((w, h)).expect("raster solid");
        surface.canvas().clear(color);
        let image = surface.image_snapshot();
        image
            .encode(None, EncodedImageFormat::PNG, None)
            .expect("png")
            .as_bytes()
            .to_vec()
    }

    fn decode(png: &[u8]) -> Image {
        Image::from_encoded(skia_safe::Data::new_copy(png)).expect("decode png")
    }

    fn box_eff(w: f32, h: f32, corner_radius: [f32; 4]) -> EffectiveLocal {
        EffectiveLocal {
            x: 0.0,
            y: 0.0,
            w,
            h,
            rotation: 0.0,
            corner_radius,
        }
    }

    /// Paint `draw_image` into a fresh `surf_w`×`surf_h` surface (cleared white
    /// so transparent letterbox bands read as white).
    fn paint_to_surface(
        surf_w: i32,
        surf_h: i32,
        eff: &EffectiveLocal,
        image: Option<(&Image, bool)>,
        fit: ImageFit,
        smoothing: f32,
        world_opacity: f32,
    ) -> Surface {
        let mut surface = surfaces::raster_n32_premul((surf_w, surf_h)).expect("raster surface");
        surface.canvas().clear(Color::WHITE);
        draw_image(surface.canvas(), eff, image, fit, smoothing, world_opacity);
        surface
    }

    fn read_px(surface: &mut Surface, x: i32, y: i32) -> [u8; 4] {
        let image = surface.image_snapshot();
        let info = skia_safe::ImageInfo::new(
            (1, 1),
            skia_safe::ColorType::RGBA8888,
            skia_safe::AlphaType::Unpremul,
            None,
        );
        let mut px = [0u8; 4];
        assert!(image.read_pixels(
            &info,
            &mut px,
            4,
            (x, y),
            skia_safe::image::CachingHint::Allow
        ));
        px
    }

    fn assert_close(got: [u8; 4], want: [u8; 4], tol: i16, ctx: &str) {
        for (i, (&g, &w)) in got.iter().zip(want.iter()).enumerate() {
            let d = (g as i16 - w as i16).abs();
            assert!(d <= tol, "{ctx}: channel {i} got {got:?} want {want:?}");
        }
    }

    // ── (a) fit fill / contain / cover positioning ───────────────────────────

    #[test]
    fn fill_stretches_to_the_whole_box() {
        // Non-square box (200×100), square image → fill stretches edge-to-edge.
        // Every box corner is covered (no letterbox).
        let img = decode(&checker_png());
        let eff = box_eff(200.0, 100.0, [0.0; 4]);
        let mut surface =
            paint_to_surface(200, 100, &eff, Some((&img, true)), ImageFit::Fill, 0.0, 1.0);
        // TL quadrant = red, TR = blue, BL = blue, BR = red (the checker
        // stretched). Sample well inside each quadrant.
        assert_close(read_px(&mut surface, 40, 20), [255, 0, 0, 255], 6, "fill TL red");
        assert_close(read_px(&mut surface, 160, 20), [0, 0, 255, 255], 6, "fill TR blue");
        assert_close(read_px(&mut surface, 40, 80), [0, 0, 255, 255], 6, "fill BL blue");
        assert_close(read_px(&mut surface, 160, 80), [255, 0, 0, 255], 6, "fill BR red");
    }

    #[test]
    fn contain_letterboxes_a_square_image_in_a_wide_box() {
        // 200×100 box, 100×100 solid green image, contain → min-scale = 100/100
        // = 1 vs 200/100 = 2 → scale 1, dst 100×100 centered at x = 50. Side
        // bands [0,50) and [150,200) stay WHITE (transparent over white clear).
        let img = solid_png(100, 100, Color::from_rgb(0, 200, 0));
        let img = decode(&img);
        let eff = box_eff(200.0, 100.0, [0.0; 4]);
        let mut surface =
            paint_to_surface(200, 100, &eff, Some((&img, true)), ImageFit::Contain, 0.0, 1.0);
        // Left letterbox band — empty (white).
        assert_close(read_px(&mut surface, 10, 50), [255, 255, 255, 255], 4, "contain left band");
        // Center — the green image.
        assert_close(read_px(&mut surface, 100, 50), [0, 200, 0, 255], 6, "contain center");
        // Right letterbox band — empty.
        assert_close(read_px(&mut surface, 190, 50), [255, 255, 255, 255], 4, "contain right band");
    }

    #[test]
    fn cover_fills_the_box_and_clips_overflow() {
        // 200×100 box, 100×100 green image, cover → max-scale = max(2, 1) = 2 →
        // dst 200×200 centered at y = -50, clipped to the box. EVERY box pixel
        // is green (no empty band) AND nothing paints outside [0,100) in y.
        let img = solid_png(100, 100, Color::from_rgb(0, 200, 0));
        let img = decode(&img);
        let eff = box_eff(200.0, 100.0, [0.0; 4]);
        let mut surface =
            paint_to_surface(200, 120, &eff, Some((&img, true)), ImageFit::Cover, 0.0, 1.0);
        // Corners + center inside the box — all green (full cover).
        assert_close(read_px(&mut surface, 5, 5), [0, 200, 0, 255], 6, "cover TL");
        assert_close(read_px(&mut surface, 195, 95), [0, 200, 0, 255], 6, "cover BR");
        assert_close(read_px(&mut surface, 100, 50), [0, 200, 0, 255], 6, "cover center");
        // Below the box (y = 110) — clipped → still white.
        assert_close(read_px(&mut surface, 100, 110), [255, 255, 255, 255], 4, "cover clip below box");
    }

    // ── (b) mask at corner radius ────────────────────────────────────────────

    #[test]
    fn rounded_corner_clips_the_image_at_the_corner() {
        // 100×100 box, fill green image, corner radius 30 → the TL corner pixel
        // (1,1) is OUTSIDE the rounded silhouette → clipped (white); the center
        // is green.
        let img = solid_png(50, 50, Color::from_rgb(0, 200, 0));
        let img = decode(&img);
        let eff = box_eff(100.0, 100.0, [30.0; 4]);
        let mut surface =
            paint_to_surface(100, 100, &eff, Some((&img, true)), ImageFit::Fill, 0.0, 1.0);
        assert_close(read_px(&mut surface, 1, 1), [255, 255, 255, 255], 4, "rounded TL corner clipped");
        assert_close(read_px(&mut surface, 50, 50), [0, 200, 0, 255], 6, "rounded center painted");
    }

    // ── (c) placeholder when the asset is unregistered ───────────────────────

    #[test]
    fn missing_asset_paints_the_gray_placeholder() {
        // No image → silhouette filled `#E8E8E8` (ImageLoader.ts:36). Sample a
        // spot away from the centered icon (top-left interior).
        let eff = box_eff(200.0, 200.0, [0.0; 4]);
        let mut surface =
            paint_to_surface(200, 200, &eff, None, ImageFit::Fill, 0.0, 1.0);
        assert_close(read_px(&mut surface, 10, 10), [0xE8, 0xE8, 0xE8, 255], 2, "placeholder gray");
    }

    // ── (e) placeholder WITH icon (the photo glyph) ──────────────────────────

    #[test]
    fn placeholder_draws_the_photo_icon_when_the_box_is_big_enough() {
        // 200×200 → icon_size = 50 (> 4). The sun dot is a `#CCCCCC` fill at
        // (cx - 12.5, cy - 7.5) r = 7.5 = (87.5, 92.5) — sample its center.
        let eff = box_eff(200.0, 200.0, [0.0; 4]);
        let mut surface =
            paint_to_surface(200, 200, &eff, None, ImageFit::Fill, 0.0, 1.0);
        // Sun dot center → icon fill `#CCCCCC`.
        assert_close(read_px(&mut surface, 88, 92), [0xCC, 0xCC, 0xCC, 255], 6, "icon sun dot fill");
        // The icon frame stroke runs the rect at x = cx - icon_size = 50 (width
        // 1.5, anti-aliased over the #E8E8E8 placeholder). The stroke DARKENS
        // the gray toward #AAAAAA — assert it's meaningfully darker than the
        // placeholder fill (an exact #AAAAAA pin would land on the AA edge band).
        let stroke_px = read_px(&mut surface, 50, 100);
        assert!(
            stroke_px[0] < 0xE8 && stroke_px[0] >= 0xAA,
            "icon frame stroke darkens the placeholder, got {stroke_px:?}"
        );
    }

    #[test]
    fn placeholder_icon_suppressed_on_a_tiny_box() {
        // 12×12 → icon_size = 3 (<= 4) → no icon, just the gray fill everywhere.
        let eff = box_eff(12.0, 12.0, [0.0; 4]);
        let mut surface = paint_to_surface(12, 12, &eff, None, ImageFit::Fill, 0.0, 1.0);
        assert_close(read_px(&mut surface, 6, 6), [0xE8, 0xE8, 0xE8, 255], 2, "tiny box: gray, no icon");
    }

    // ── (d) mipmaps: zoom-out has no hard aliasing (sanity, not pixel-exact) ──

    #[test]
    fn mipmaps_downscale_without_hard_aliasing() {
        // A 64×64 checkerboard of 1px red/blue cells drawn into a tiny 8×8 box
        // (8:1 downscale → each dest pixel's footprint spans an 8×8 block of
        // alternating cells). With mipmaps + linear sampling the footprint is
        // AVERAGED to a red+blue mid-purple — both R and B carry meaningful
        // values everywhere — instead of the hard per-pixel red/blue speckle a
        // nearest-neighbor sample would produce. Sanity (not pixel-exact): the
        // whole box reads averaged, no pure-channel cell survives.
        let n = 64;
        let mut big = surfaces::raster_n32_premul((n, n)).expect("raster 64");
        {
            let canvas = big.canvas();
            for ty in 0..n {
                for tx in 0..n {
                    let red = (tx + ty) % 2 == 0;
                    let mut p = Paint::default();
                    p.set_color(if red {
                        Color::from_rgb(255, 0, 0)
                    } else {
                        Color::from_rgb(0, 0, 255)
                    });
                    canvas.draw_rect(
                        Rect::from_xywh(tx as f32, ty as f32, 1.0, 1.0),
                        &p,
                    );
                }
            }
        }
        let img = big
            .image_snapshot()
            .with_default_mipmaps()
            .expect("mipmaps");

        let eff = box_eff(8.0, 8.0, [0.0; 4]);
        let mut surface = paint_to_surface(8, 8, &eff, Some((&img, true)), ImageFit::Fill, 0.0, 1.0);
        // Every box pixel must be an averaged red+blue — neither pure red
        // ([255,0,*]) nor pure blue ([0,0,255]) survives the downscale.
        for y in 0..8 {
            for x in 0..8 {
                let px = read_px(&mut surface, x, y);
                assert!(
                    px[0] > 30 && px[2] > 30,
                    "expected an averaged red+blue (smooth downscale) at ({x},{y}), got {px:?}"
                );
            }
        }
    }

    // ── (8e.1) gated mipmaps: sampling mode + at-native correctness ──────────

    #[test]
    fn image_sampling_mode_is_gated_on_mipmapped() {
        // The mip mode is the ONLY thing the gate flips: a downscaled (mipmapped)
        // texture samples trilinear (`MipmapMode::Linear`); an at/above-native
        // (plain) texture has no mip levels, so `MipmapMode::None`. The filter
        // mode stays `Linear` either way (smooth magnify).
        let mip = image_sampling(true);
        let plain = image_sampling(false);
        assert_eq!(mip.mipmap, MipmapMode::Linear, "downscaled → trilinear mip");
        assert_eq!(plain.mipmap, MipmapMode::None, "at-native → no mip mode");
        assert_eq!(mip.filter, FilterMode::Linear, "filter linear (mip)");
        assert_eq!(plain.filter, FilterMode::Linear, "filter linear (plain)");
    }

    #[test]
    fn at_native_non_mipmapped_image_paints_its_color() {
        // The at/above-native path: a 50×50 asset uploaded WITHOUT mipmaps
        // (`mipmapped = false`, the gate's plain-upload branch) drawn 1:1 into a
        // 50×50 box. With no mip chain + `MipmapMode::None` the base level is
        // sampled directly — the solid color must paint cleanly, proving the
        // non-mipmapped path renders correctly (no reliance on a mip chain it
        // doesn't carry).
        let img = decode(&solid_png(50, 50, Color::from_rgb(0, 200, 0)));
        let eff = box_eff(50.0, 50.0, [0.0; 4]);
        let mut surface =
            paint_to_surface(50, 50, &eff, Some((&img, false)), ImageFit::Fill, 0.0, 1.0);
        assert_close(read_px(&mut surface, 25, 25), [0, 200, 0, 255], 6, "at-native green");
    }

    #[test]
    fn downscale_decision_mips_when_any_node_shrinks_below_native() {
        // The pure downscale rule (8e.1): an asset is mipmapped iff ANY referencing
        // VISIBLE node draws it below its native pixel size. A 100px-native asset
        // drawn into a 200px device box does NOT downscale (it upscales → no mip
        // needed); into an 80px device box it DOES.
        let native = 100.0;
        assert!(!node_downscales_asset(200.0, 200.0, native, native), "upscale: no mip");
        assert!(node_downscales_asset(80.0, 80.0, native, native), "downscale: mip");

        // Mixed footprints across nodes, run through the PRODUCTION aggregation
        // (`AssetFootprint`) — NOT a hand-rolled `.any()` composed independently
        // of the real code path. A test that composes its own aggregation can
        // pass while the production aggregation (which used MAX, not MIN — FIX
        // #6) computes something else entirely; routing through `AssetFootprint`
        // is what actually exercises the bug/fix.
        let mut mixed = AssetFootprint::new();
        mixed.accumulate(200.0, 200.0); // one node upscales
        mixed.accumulate(80.0, 80.0); // another downscales
        assert!(mixed.wants_mipmaps(native, native), "any-node-downscales → mipmapped");

        // All upscale → no mip.
        let mut all_up = AssetFootprint::new();
        all_up.accumulate(200.0, 200.0);
        all_up.accumulate(150.0, 150.0);
        assert!(!all_up.wants_mipmaps(native, native), "all-upscale → not mipmapped");
    }

    // ── FIX #6: mipmap gate must use MIN (ANY node downscales), not MAX ───────

    #[test]
    fn mip_gate_uses_min_footprint_so_any_downscaling_node_wins() {
        // Shared asset: hero draws it upscaled (300 vs native 200 → no
        // downscale), thumbnail draws it downscaled (40 vs native 200 →
        // downscale). The mip gate must fire because ANY node downscales, even
        // though the hero's SIZING footprint (MAX) stays at/above native.
        let native = (200.0_f32, 200.0_f32);
        let mut agg = AssetFootprint::new();
        agg.accumulate(300.0, 300.0); // hero: upscale
        agg.accumulate(40.0, 40.0); // thumbnail: downscale

        assert_eq!(
            (agg.max_w, agg.max_h),
            (300.0, 300.0),
            "the SIZING footprint stays the hero's larger (MAX) footprint"
        );
        assert!(
            agg.wants_mipmaps(native.0, native.1),
            "ANY node downscales (the thumbnail) → mipmapped"
        );
        // Pin the PRE-FIX bug: a MAX-based mip decision on this same aggregate
        // would wrongly say "no mip" (the hero's footprint is at/above native).
        assert!(
            !node_downscales_asset(agg.max_w, agg.max_h, native.0, native.1),
            "the old MAX-based decision is the wrong answer here — pins the bug this fix removes"
        );
    }

    // ── FIX #7: fit-aware footprint must follow fit_dst, not the raw box ─────

    #[test]
    fn fit_device_footprint_uses_the_cover_dst_rect_not_the_raw_box() {
        // An 800×100 banner box covered by a 1000×1000 native asset scales by
        // the WIDTH (800/1000 = 0.8 — the axis that dictates cover's max-scale)
        // to an 800×800 dst, NOT the box's own 800×100. The footprint used to
        // size the upload must reflect the 800×800 dst (what's actually
        // painted, even though only the center 100px-tall strip survives the
        // clip) — sizing from the raw box would starve the height axis to a
        // small fraction of what's sampled.
        let (dw, dh) = fit_device_footprint(ImageFit::Cover, 800.0, 100.0, 1000.0, 1000.0, 1.0);
        assert_eq!((dw, dh), (800.0, 800.0), "cover footprint follows the dictating edge");
        assert_ne!((dw, dh), (800.0, 100.0), "must NOT equal the raw AABB box — the pre-fix bug");
    }

    #[test]
    fn fit_device_footprint_applies_the_device_factor() {
        // Same cover geometry, but at a 2× device factor (scale × dpr) — the
        // dst rect scales linearly with it, same as the pre-fix AABB path did.
        let (dw, dh) = fit_device_footprint(ImageFit::Cover, 800.0, 100.0, 1000.0, 1000.0, 2.0);
        assert_eq!((dw, dh), (1600.0, 1600.0));
    }

    #[test]
    fn fit_device_footprint_fill_matches_the_box_exactly() {
        // `fill` maps exactly to the box regardless of native size — the
        // AABB-based footprint was never wrong for this fit mode.
        let (dw, dh) = fit_device_footprint(ImageFit::Fill, 200.0, 80.0, 500.0, 500.0, 1.0);
        assert_eq!((dw, dh), (200.0, 80.0));
    }

    // ── (8e.2) upload-target downscale: texture sized to displayed footprint ──

    #[test]
    fn upload_target_downscales_a_huge_asset_to_its_small_footprint() {
        // A 4000×3000 photo shown at ~200px device → the upload edge steps to the
        // smallest power-of-two >= 200 (256), applied aspect-preserving. The
        // texture is TINY vs native (4000×3000) — the VRAM lever. Asserting the
        // uploaded dims ≈ footprint, NOT native, is the core Lever-1 contract.
        let (w, h) = upload_target_dim(200.0, 150.0, 4000, 3000).expect("dims");
        assert!(w <= 256 && h <= 256, "downscaled near footprint, got {w}×{h}");
        assert!(w < 4000 && h < 3000, "not native: {w}×{h}");
        // Aspect ratio preserved (4:3 ≈ 1.333).
        let ar = w as f32 / h as f32;
        assert!((ar - 4.0 / 3.0).abs() < 0.05, "aspect ~4:3, got {ar}");
    }

    #[test]
    fn upload_target_never_upscales_above_native() {
        // A 100×100 asset drawn at 800px device → the upload is capped at native
        // (100×100): uploading bigger than the source can't add detail. The 1:1
        // (at-native) case returns exactly native so the caller skips the resize.
        assert_eq!(upload_target_dim(800.0, 800.0, 100, 100), Some((100, 100)));
        assert_eq!(upload_target_dim(100.0, 100.0, 100, 100), Some((100, 100)));
    }

    #[test]
    fn upload_target_caps_a_giant_at_max_upload_px() {
        // A 8000×8000 native asset drawn larger than the cap → the upload edge is
        // clamped to MAX_IMAGE_UPLOAD_PX (2048), so one heavy image can't blow the
        // VRAM budget on a single texture.
        let (w, h) =
            upload_target_dim(9000.0, 9000.0, 8000, 8000).expect("dims");
        assert!(
            w <= MAX_IMAGE_UPLOAD_PX && h <= MAX_IMAGE_UPLOAD_PX,
            "capped at {MAX_IMAGE_UPLOAD_PX}, got {w}×{h}"
        );
    }

    #[test]
    fn upload_target_is_stepped_no_reupload_within_a_band() {
        // The stepping contract: a continuous zoom that grows the footprint within
        // one power-of-two band yields the SAME upload dims (no re-upload). 200 and
        // 250 both step to 256; 130 also steps to 256 → identical target.
        let a = upload_target_dim(200.0, 200.0, 4000, 4000).unwrap();
        let b = upload_target_dim(250.0, 250.0, 4000, 4000).unwrap();
        let c = upload_target_dim(130.0, 130.0, 4000, 4000).unwrap();
        assert_eq!(a, b, "no re-upload within a step band (200 vs 250)");
        assert_eq!(a, c, "no re-upload within a step band (130 vs 200)");
        // Crossing the band (260 → 512 rung) DOES change the target.
        let d = upload_target_dim(600.0, 600.0, 4000, 4000).unwrap();
        assert_ne!(a, d, "crossing the band re-uploads sharper");
    }

    #[test]
    fn upload_target_degenerate_source_is_none() {
        assert_eq!(upload_target_dim(100.0, 100.0, 0, 100), None);
        assert_eq!(upload_target_dim(100.0, 100.0, 100, 0), None);
    }

    // ── world opacity ────────────────────────────────────────────────────────

    #[test]
    fn world_opacity_fades_both_image_and_placeholder() {
        // Image at opacity 0.5 over white → green premul halves: unpremul stays
        // [0,200,0] with alpha 128.
        let img = solid_png(50, 50, Color::from_rgb(0, 200, 0));
        let img = decode(&img);
        let eff = box_eff(50.0, 50.0, [0.0; 4]);
        let mut surface =
            paint_to_surface(50, 50, &eff, Some((&img, true)), ImageFit::Fill, 0.0, 0.5);
        // On the white clear, half-alpha green composites to [128, 228, 128].
        let px = read_px(&mut surface, 25, 25);
        assert!(px[0] > 100 && px[0] < 160, "opacity-blended R, got {px:?}");
        assert!(px[1] > 200, "green channel still high, got {px:?}");

        // Placeholder at opacity 0.5 over white: #E8E8E8 (232) blends to ~244.
        let mut surface2 = paint_to_surface(50, 50, &eff, None, ImageFit::Fill, 0.0, 0.5);
        let pp = read_px(&mut surface2, 5, 5);
        assert!(pp[0] > 238 && pp[0] < 250, "faded placeholder gray, got {pp:?}");
    }

    #[test]
    fn empty_provider_misses_every_lookup() {
        let p = EmptyImageProvider;
        assert!(p.image(0).is_none());
        assert!(p.image(42).is_none());
    }

    // ── full-walk golden: Kind::Image through paint_tile + an ImageProvider ──

    use crate::render::paint::paint_tile;
    use crate::render::Viewport;
    use crate::scene::modifiers::Modifiers;
    use crate::scene::paint_data::ImageRef;
    use crate::scene::shape::{Kind, Shape};
    use crate::scene::shapes_pool::ShapesPool;
    use crate::testing::{assert_image_close, golden_update_requested};
    use std::collections::HashMap;
    use std::path::PathBuf;

    /// A `HashMap`-backed `ImageProvider` for tests (the asset channel's role,
    /// minus the FFI + decode-on-first-paint — the goldens decode up front).
    /// Each entry carries the decoded `Image` + its mipmapped flag (8e.1). The
    /// golden scene registers its asset mipmapped (`true`) — a referencing node
    /// downscales it (contain min-scale 0.8) — so the trilinear sampling matches
    /// the pre-8e.1 blanket-mipmap baseline byte-for-byte.
    struct MapProvider(HashMap<u32, (Image, bool)>);
    impl ImageProvider for MapProvider {
        fn image(&self, asset_id: u32) -> Option<(&Image, bool)> {
            self.0.get(&asset_id).map(|(img, mip)| (img, *mip))
        }
    }

    fn image_node(id: u32, x: f32, y: f32, w: f32, h: f32, asset_id: u32, fit: ImageFit) -> Shape {
        Shape {
            id,
            parent: 0,
            kind: Kind::Image,
            x,
            y,
            w,
            h,
            image: Some(ImageRef { asset_id, fit }),
            ..Shape::default()
        }
    }

    fn image_fit_golden_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("golden")
            .join("image_fit.png")
    }

    /// Render an image scene through the FULL paint walk (the `Kind::Image`
    /// dispatch in `paint_subtree`): four 100×100 image boxes laid across tile
    /// (0,0) — one per fit (fill / contain / cover) of a 100×100 solid-green
    /// asset, plus one referencing an UNREGISTERED asset (→ placeholder + icon).
    /// The contain box uses a wide 200×80 box so its letterbox bands show; the
    /// cover + rounded box pins the mask. This is the integration twin of the
    /// unit tests above — it proves the wire `ImageRef` → provider → draw_image
    /// path, not just `draw_image` in isolation.
    fn render_image_scene_png() -> Vec<u8> {
        let mut pool = ShapesPool::new();

        // fill (square asset stretched into a wide box)
        pool.upsert(image_node(1, 10.0, 10.0, 180.0, 80.0, 7, ImageFit::Fill));
        // contain (letterboxed in a wide box)
        pool.upsert(image_node(2, 10.0, 110.0, 180.0, 80.0, 7, ImageFit::Contain));
        // cover + rounded corners (clipped overflow + rounded mask)
        let mut covered = image_node(3, 10.0, 210.0, 180.0, 80.0, 7, ImageFit::Cover);
        covered.corner_radius = [16.0; 4];
        pool.upsert(covered);
        // placeholder (asset 99 is never registered) + photo icon
        pool.upsert(image_node(4, 220.0, 10.0, 160.0, 160.0, 99, ImageFit::Fill));

        let asset = decode(&solid_png(100, 100, Color::from_rgb(0, 200, 0)))
            .with_default_mipmaps()
            .expect("mipmaps");
        let mut map = HashMap::new();
        // mipmapped: a referencing node downscales it (contain min-scale 0.8) →
        // the golden samples trilinear, matching the blanket-mipmap baseline.
        map.insert(7u32, (asset, true));
        let provider = MapProvider(map);

        let vp = Viewport {
            tx: 0.0,
            ty: 0.0,
            scale: 1.0,
            dpr: 1.0,
            surface_w: 512.0,
            surface_h: 512.0,
        };
        let mut surface = surfaces::raster_n32_premul((512, 512)).expect("raster surface");
        paint_tile(
            surface.canvas(),
            (0, 0),
            &pool,
            &Modifiers::new(),
            &vp,
            &provider,
            &crate::render::instances::EmptyInstanceProvider,
            &crate::text::fonts::FontStore::new(),
            &crate::render::text::EmptyTextLayoutProvider,
            &crate::render::effect_cache::EmptyEffectSnapshotProvider,
            // Full detail at scale 1.0 (no hysteresis on the test seed).
            crate::render::lod::lod_flags_for(vp.scale),
            false, // fast_mode off — full fidelity
            None,
        );

        let image = surface.image_snapshot();
        image
            .encode(None, EncodedImageFormat::PNG, None)
            .expect("png")
            .as_bytes()
            .to_vec()
    }

    #[test]
    fn image_scene_matches_golden() {
        let png = render_image_scene_png();
        let path = image_fit_golden_path();
        if golden_update_requested() {
            std::fs::create_dir_all(path.parent().unwrap()).expect("create golden dir");
            std::fs::write(&path, &png).expect("write golden");
            eprintln!("image_scene_matches_golden: wrote baseline to {}", path.display());
            return;
        }
        assert!(
            path.exists(),
            "missing golden {} — run with UPDATE_GOLDEN=1 to (re)generate",
            path.display()
        );
        let expected = std::fs::read(&path).expect("read golden");
        assert_image_close(&png, &expected, 2, 0.01);
    }
}
