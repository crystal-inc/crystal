// ── Device footprint + upload sizing (8e.1 gated mipmaps, 8e.2 downscale) ─────

use crate::scene::paint_data::ImageFit;

use super::fit_dst;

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

/// The device-pixel size the WHOLE source of `image` is painted at by one
/// occurrence, given the occurrence's box in its own units (`local`), the same
/// box's two edges in device pixels (`device`), and the source's `native` pixel
/// size. Every fit is honoured, so a source sampled at this size resolves the
/// occurrence exactly as the native source would:
///   * `fill` / `contain` / `cover` — the `fit_dst` rect the source maps onto;
///   * `crop` — the box divided by the cropped fraction of the source, because
///     only that fraction is stretched across the box;
///   * `tile` — one period, the native size × `tile_scale` in local units.
///
/// Unlike the canvas' `fit_device_footprint`, which sizes a shared GPU texture
/// and is stepped and capped for that, this answers an export, which draws one
/// fixed frame: anything it cannot measure answers the native size, never less.
pub fn image_source_device_footprint(
    image: &crate::scene::paint_data::ImageRef,
    local: (f32, f32),
    device: (f32, f32),
    native: (u32, u32),
) -> (f32, f32) {
    let (native_w, native_h) = (native.0 as f32, native.1 as f32);
    let full = (native_w, native_h);
    let (local_w, local_h) = local;
    let (device_w, device_h) = device;
    if ![local_w, local_h, device_w, device_h]
        .iter()
        .all(|v| v.is_finite() && *v > 0.0)
    {
        return full;
    }
    let size = match image.fit {
        ImageFit::Fill | ImageFit::Contain | ImageFit::Cover => {
            fit_device_footprint(image.fit, device_w, device_h, native_w, native_h, 1.0)
        }
        ImageFit::Crop => match super::crop::crop_unit_rect(image.crop) {
            Some((left, top, right, bottom)) if right > left && bottom > top => {
                (device_w / (right - left), device_h / (bottom - top))
            }
            _ => return full,
        },
        ImageFit::Tile => {
            let scale = match image.tile_scale {
                Some(s) if s.is_finite() && s > 0.0 => s,
                _ => 1.0,
            };
            (
                native_w * scale * device_w / local_w,
                native_h * scale * device_h / local_h,
            )
        }
    };
    if size.0.is_finite() && size.1.is_finite() {
        size
    } else {
        full
    }
}

/// The pixel size an export retains a `native`-sized source at, for the
/// largest device footprint (`footprint`, see [`image_source_device_footprint`])
/// any of its occurrences paints it at: that footprint rounded up per axis,
/// never above native (a larger raster adds no detail) and never below one
/// pixel. Each axis is sized on its own; every draw maps the source's own unit
/// space onto its destination, so a resident raster of another aspect is
/// sampled correctly. `None` for a degenerate source.
pub fn export_raster_target(footprint: (f32, f32), native: (u32, u32)) -> Option<(u32, u32)> {
    if native.0 == 0 || native.1 == 0 {
        return None;
    }
    let axis = |want: f32, native: u32| -> u32 {
        if !want.is_finite() || want >= native as f32 {
            native
        } else {
            (want.ceil().max(1.0) as u32).min(native)
        }
    };
    Some((axis(footprint.0, native.0), axis(footprint.1, native.1)))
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
    /// Atlas UVs address immutable full-source pixels; no resampling or mip bleed.
    pub atlas: bool,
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
            atlas: false,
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

/// Whether a RESIDENT texture of `resident` device pixels (`mipmapped` or not)
/// can draw an asset whose upload target is now `target`, so no re-upload is
/// needed. It can when it has at least the target's resolution on both axes and
/// samples down cleanly: a mip chain, or no downscale at all (exactly the
/// target).
///
/// A texture LARGER than the target is kept rather than replaced by a smaller
/// upload. Zooming out shrinks every image's footprint by a power-of-two step
/// after another; re-uploading each image at every step — a full CPU resample
/// of the native raster plus a GPU upload — was hundreds of uploads per zoom
/// on an image-heavy page, throttled into the frames after the gesture. The
/// larger mipmapped texture draws the smaller footprint at least as well (the
/// mip chain is box-filtered, the resample was a single bilinear pass), and
/// zooming back in finds it already resident. What it costs is VRAM, which the
/// cross-pool eviction reclaims under pressure: an evicted texture re-uploads
/// at the then-current target.
pub fn resident_texture_serves(
    resident: (u32, u32),
    mipmapped: bool,
    target: (u32, u32),
) -> bool {
    resident.0 >= target.0 && resident.1 >= target.1 && (mipmapped || resident == target)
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
