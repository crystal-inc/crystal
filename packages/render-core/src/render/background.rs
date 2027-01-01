//! PRODUCTION canvas-background pass (9b.5).
//!
//! Two screen-space passes, split by Z-ORDER around the content tile blit:
//!   • `paint_background`, the CANVAS BASELINE BEHIND all content: the page
//!     background color + the dot grid. Painted BEFORE the content tile blit.
//!   • `paint_pixel_grid_overlay`: the fine 1px pixel grid as a PRECISION
//!     OVERLAY OVER the content (after the tile blit, before chrome), so at high
//!     zoom the grid reads on TOP of elements, not just over empty canvas.
//! The pixel-grid overlay fades IN (a quick "appear" animation) to full at
//! `PIXEL_GRID_FULL`, and the dot grid fades OUT over `DOT_FADE_START`→`DOT_FADE_END`:
//! how those two bands sit relative to each other sets the transition (a brief
//! overlap where both show, or a clean hand-off), tunable via the constants below.
//! `DOT_SPACING`, the LOD thresholds, crossfade timing, and z-order below define
//! the canonical background behavior.
//!
//! WHY A RENDER-CORE PASS, NOT A CSS LAYER (decision I4): the eyedropper (9b.7)
//! reads pixels off the render-core WebGL canvas, so a CSS background under the
//! canvas would make the eyedropper sample transparent over empty regions. One
//! surface: the background is painted by Skia, into the same canvas as content.
//!
//! THE GRID INVARIANT (mirrors the chrome pass): dot radius + line widths are in
//! DEVICE px (`* dpr`), constant-size at any zoom; only the SPACING tracks the
//! viewport (world `DOT_SPACING` × the device factor). The grid stays crisp.
//!
//! The bg/dot colors arrive on the wire as 24-bit `0xRRGGBB`; the per-frame
//! dot/grid alpha is computed render-side from the viewport scale.

use crate::render::Viewport;
use skia_safe::{Canvas, Color, Paint, PaintStyle};

mod constants;
use constants::*;
// ── Grid visibility policy: the "when", not the "how" ──────────────────────
//
// ARCHITECTURE NOTE (raised 2026-07; intentionally NOT acted on: documented only).
// These constants + `pixel_grid_presence` / `dot_crossfade` below encode WHEN the
// dot grid and pixel grid are visible as the zoom changes (a crossfade curve), not
// just HOW they're drawn. Arguably the "when" is product/design POLICY that ought to
// live ABOVE render-core (the TS shell, or a design-token source) and cross the wire
// (like `bg_color` / `pattern` already do) leaving render-core to just draw at a
// given alpha. It lives here today because: (1) the background is painted INSIDE the
// Rust frame loop for the eyedropper (decision I4), so a per-frame alpha would add
// wire chatter for something that's a pure fn of the scale Rust already holds;
// (2) it matches render-core's LOD model, where zoom-driven visibility is a
// renderer concern. A clean future
// split: push these THRESHOLDS from TS over the wire once, keep the cheap per-frame
// evaluation here. Until then, this is the single source of truth for the timing.

/// The canvas-background pattern. Mirrors `CanvasBackgroundPattern` in
/// `@repo/workspace` (`'dots' | 'plain'`). `'plain'` suppresses the dot grid (the
/// pixel grid still appears at high zoom; it's a precision aid, not the pattern).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum BackgroundPattern {
    #[default]
    Dots,
    Plain,
}

impl BackgroundPattern {
    /// Decode the wire byte: 0 = dots (default), 1 = plain. Any other value falls
    /// back to dots (forward-compatible: an unknown pattern shows the default).
    pub fn from_wire(b: u8) -> Self {
        match b {
            1 => BackgroundPattern::Plain,
            _ => BackgroundPattern::Dots,
        }
    }
}

/// The decoded canvas-background state pushed from TS via `set_background`. The
/// colors are 24-bit `0xRRGGBB` with no alpha channel.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct BackgroundState {
    /// Page background color, `0xRRGGBB` (opaque: fills the whole canvas).
    pub bg_color: u32,
    /// Dot / pixel-grid line color, `0xRRGGBB`. The per-frame alpha is the LOD fade.
    pub dot_color: u32,
    pub pattern: BackgroundPattern,
}

/// Optional host-supplied background. Its default is absence, never a product value.
#[derive(Default)]
pub(crate) struct BackgroundSlot(Option<BackgroundState>);

impl BackgroundSlot {
    pub(crate) fn is_ready(&self) -> bool {
        self.0.is_some()
    }

    pub(crate) fn get(&self) -> Option<&BackgroundState> {
        self.0.as_ref()
    }

    pub(crate) fn set_from_wire(&mut self, bg_color: u32, dot_color: u32, pattern: u8) -> bool {
        let next = BackgroundState {
            bg_color,
            dot_color,
            pattern: BackgroundPattern::from_wire(pattern),
        };
        if self.0 == Some(next) {
            return false;
        }
        self.0 = Some(next);
        true
    }
}

/// An opaque skia `Color` from a 24-bit `0xRRGGBB` wire value.
#[inline]
fn rgb_color(rgb: u32) -> Color {
    Color::from_rgb(
        ((rgb >> 16) & 0xff) as u8,
        ((rgb >> 8) & 0xff) as u8,
        (rgb & 0xff) as u8,
    )
}

/// Linear 0→1 ramp of `x` across the band [`lo`, `hi`], clamped to [0, 1]. The one
/// place the crossfade math divides, so the one place that has to stay well-defined
/// for every tuning of the CONSTANTS: the dividing branch is reached only for
/// `lo < x < hi`, which forces `hi > lo`, so an empty or inverted band (`hi <= lo`)
/// can't divide by zero. It degrades to a hard STEP at `hi` (a collapsed fade is a
/// valid, NaN-free "instant" transition). A non-finite `x` still yields `NaN` (all
/// comparisons false → the dividing branch); callers reject that downstream via
/// their `> 0.0` guards.
#[cfg(not(feature = "blood"))]
fn ramp(x: f32, lo: f32, hi: f32) -> f32 {
    if x <= lo {
        0.0
    } else if x >= hi {
        1.0
    } else {
        (x - lo) / (hi - lo)
    }
}

/// Pixel-grid presence at the given viewport scale: FULL (1) at/above
/// `PIXEL_GRID_FULL`, fading IN linearly over the short band of width
/// `PIXEL_GRID_FADE_SPAN` just below it, and 0 beneath that, a quick "appear"
/// animation. The dot grid crossfades against this.
fn pixel_grid_presence(scale: f32) -> f32 {
    ramp(
        scale,
        PIXEL_GRID_FULL - PIXEL_GRID_FADE_SPAN,
        PIXEL_GRID_FULL,
    )
}

/// The dot grid's fade multiplier: 1 (full) at/below `DOT_FADE_START`, ramping
/// linearly DOWN to 0 at `DOT_FADE_END`, then 0 above (the inverse of a `ramp`).
/// Where this band sits relative to `PIXEL_GRID_FULL` decides whether the dots
/// dissolve over the grid or hand off to it (see the `DOT_FADE_END` constant).
fn dot_crossfade(scale: f32) -> f32 {
    1.0 - ramp(scale, DOT_FADE_START, DOT_FADE_END)
}

/// The dot grid's on-screen SPACING (device px) after the LOD doubling fold, and
/// its base alpha (BEFORE the crossfade). Returns `None` when the grid is too
/// dense to draw (below `DOT_MIN_SPACING`).
/// `factor = scale × dpr` is the world→device factor (so the spacing is constant
/// device px). The LOD math is computed in CSS px (TS works in screen px), so we
/// fold using `scale` and convert the final spacing to device px with `× dpr`.
#[cfg(not(feature = "blood"))]
fn dot_grid_spacing(scale: f32, dpr: f32) -> Option<(f32, f32)> {
    // On-screen spacing in CSS px = DOT_SPACING world × scale, doubled until it
    // clears the LOD threshold (so dense grids thin out).
    let mut css_spacing = DOT_SPACING * scale;
    // Guard a non-positive scale (shouldn't happen with a real viewport) so the
    // loop can't spin forever.
    if css_spacing <= 0.0 {
        return None;
    }
    while css_spacing < DOT_LOD_THRESHOLD {
        css_spacing *= 2.0;
    }
    if css_spacing < DOT_MIN_SPACING {
        return None;
    }
    let alpha = ((css_spacing - DOT_MIN_SPACING) / (DOT_LOD_THRESHOLD - DOT_MIN_SPACING)).min(1.0);
    Some((css_spacing * dpr, alpha))
}

#[cfg(not(feature = "blood"))]
fn grid_origin(viewport: &Viewport, step: f32) -> [f32; 2] {
    let factor = viewport.factor();
    let offset = |pan: f32| ((pan * factor % step) + step) % step;
    [offset(viewport.tx), offset(viewport.ty)]
}

/// Device-space grid parameters for newly exposed pixels in the Metal camera preview.
/// The dots are `[spacing, origin_x, origin_y, radius]`.
#[cfg(all(feature = "metal", target_os = "macos"))]
pub(crate) struct CameraGrid {
    pub dots: [f32; 4],
    pub opacity: f32,
}

#[cfg(all(feature = "metal", target_os = "macos"))]
pub(crate) fn camera_grid(bg: &BackgroundState, viewport: &Viewport) -> CameraGrid {
    let mut grid = CameraGrid {
        dots: [0.; 4],
        opacity: 0.,
    };
    let dpr = viewport.dpr;
    if bg.pattern == BackgroundPattern::Dots {
        if let Some((step, opacity)) = dot_grid_spacing(viewport.scale, dpr) {
            let [x, y] = grid_origin(viewport, step);
            grid.dots = [step, x, y, DOT_RADIUS_PX * dpr];
            grid.opacity = opacity * dot_crossfade(viewport.scale);
        }
    }
    grid
}

/// Paint the canvas BASELINE (behind content) into `canvas` in SCREEN/DEVICE
/// space, BEFORE the content blit: fill the whole surface with the page background
/// color, then the dot grid (unless the pattern is `Plain`, faded out by the
/// crossfade as the pixel-grid overlay fades in). The fine pixel grid is NOT
/// painted here. It's the separate `paint_pixel_grid_overlay` pass, drawn OVER
/// content. All sizes are device px (`* dpr`); the spacing tracks the viewport so
/// the dots land under the content with no swim (same `factor` the blit uses). A
/// non-finite/zero `dpr` clamps to 1.
pub fn paint_background(canvas: &Canvas, bg: &BackgroundState, viewport: &Viewport) {
    let dpr = if viewport.dpr.is_finite() && viewport.dpr > 0.0 {
        viewport.dpr
    } else {
        1.0
    };
    let scale = viewport.scale;
    let screen_w = viewport.surface_w;
    let screen_h = viewport.surface_h;

    // ── PAGE BACKGROUND COLOR (fills the whole surface) ─────────────────────
    // `clear` writes the opaque bg color edge-to-edge: replaces the old
    // hardcoded grey clear so the document's `canvasBackground.color` is honored.
    canvas.clear(rgb_color(bg.bg_color));

    // ── DOT GRID (the background baseline, BEHIND content) ──────────────────
    // Hidden when the pattern is Plain; otherwise faded out over the
    // DOT_FADE_START→DOT_FADE_END band: the dots hold full through normal working
    // zoom, then dissolve as the pixel-grid overlay (drawn later, OVER content)
    // takes over. See the crossfade constants above for the exact timing.
    if bg.pattern != BackgroundPattern::Plain {
        let fade = dot_crossfade(scale);
        if fade > 0.0 {
            draw_dot_grid(
                canvas,
                screen_w,
                screen_h,
                viewport,
                scale,
                rgb_color(bg.dot_color),
                fade,
                dpr,
            );
        }
    }
}

/// The fine 1px pixel-grid PRECISION OVERLAY: drawn OVER the content (after the
/// tile blit, before chrome) so at high zoom it reads on TOP of elements, not just
/// over empty canvas. Screen-wide: one world-unit-spaced device lattice, faded in
/// (`pixel_grid_presence`) over the short band below `PIXEL_GRID_FULL` and full at
/// or above it. A no-op below the fade-in band, so at normal working zoom it
/// costs a single comparison. Pattern-independent (a precision aid, not the page
/// pattern). It appears even when the pattern is `Plain`. The line color is the
/// document's `dot_color`; a non-finite/zero `dpr` clamps to 1.
pub fn paint_pixel_grid_overlay(canvas: &Canvas, bg: &BackgroundState, viewport: &Viewport) {
    let dpr = if viewport.dpr.is_finite() && viewport.dpr > 0.0 {
        viewport.dpr
    } else {
        1.0
    };
    let presence = pixel_grid_presence(viewport.scale);
    // Draw only for a POSITIVE presence: `presence > 0.0`, the same shape the dot
    // grid's `fade > 0.0` guard uses. This both skips the below-band no-op AND is
    // NaN-safe: a non-finite scale yields a NaN presence, and `NaN > 0.0` is false,
    // so nothing is drawn rather than feeding NaN into the alpha.
    if presence > 0.0 {
        draw_pixel_grid(
            canvas,
            viewport,
            viewport.factor(),
            rgb_color(bg.dot_color),
            presence,
            dpr,
        );
    }
}

/// The fine 1-world-unit pixel grid; visible only when the on-screen gap between
/// lines (= viewport scale) is wide enough to read:
/// device lines spaced one world unit apart (= `factor` device px), at an alpha of
/// `presence × 0.15`, 1px-per-dpr. Lines start at the pan-aligned offset so they
/// sit on whole world coordinates.
fn draw_pixel_grid(
    canvas: &Canvas,
    viewport: &Viewport,
    factor: f32,
    color: Color,
    presence: f32,
    dpr: f32,
) {
    let alpha = presence * PIXEL_GRID_MAX_ALPHA;
    if alpha <= 0.0 || factor <= 0.0 {
        return;
    }
    let screen_w = viewport.surface_w;
    let screen_h = viewport.surface_h;

    // The on-screen pixel-grid step is one world unit = `factor` device px. Lines
    // align to whole world coordinates: device pos = (world + pan) × factor, so
    // the first visible line sits at the pan offset modulo the step.
    let step = factor;
    let [offset_x, offset_y] = grid_origin(viewport, step);

    let mut paint = Paint::default();
    paint.set_anti_alias(false); // crisp 1px lines (the grid is screen-axis-aligned)
    paint.set_style(PaintStyle::Stroke);
    paint.set_color(color);
    paint.set_alpha_f(alpha);
    paint.set_stroke_width(HAIRLINE_PX * dpr);

    #[cfg(not(feature = "blood"))]
    {
        let mut x = offset_x;
        while x < screen_w {
            canvas.draw_line((x, 0.0), (x, screen_h), &paint);
            x += step;
        }
        let mut y = offset_y;
        while y < screen_h {
            canvas.draw_line((0.0, y), (screen_w, y), &paint);
            y += step;
        }
    }
    #[cfg(feature = "blood")]
    draw_grid_pattern(
        canvas,
        &paint,
        [offset_x, offset_y],
        [screen_w, screen_h],
        step,
        None,
    );
}

/// The dot grid: a lattice of small constant-device-px circles at the LOD-folded
/// spacing. The spacing doubles until it clears the LOD threshold, stays hidden
/// below `DOT_MIN_SPACING`, and ramps alpha over the LOD band before being
/// multiplied by the crossfade `fade`. Dots align to whole world coordinates via
/// the pan offset.
///
/// PERF NOTE (decision 8): a per-dot `draw_circle` loop; the grid is BEHIND
/// content + cheap (a 256² frame at the default band is a few hundred dots). The
/// `drawAtlas` form (one batched call) is the profile-gated phase-8 optimization;
/// correctness first.
#[allow(clippy::too_many_arguments)]
fn draw_dot_grid(
    canvas: &Canvas,
    screen_w: f32,
    screen_h: f32,
    viewport: &Viewport,
    scale: f32,
    color: Color,
    fade: f32,
    dpr: f32,
) {
    let Some((spacing, base_alpha)) = dot_grid_spacing(scale, dpr) else {
        return;
    };
    let alpha = base_alpha * fade;
    if alpha <= 0.0 || spacing <= 0.0 {
        return;
    }

    // Dots align to whole world coordinates: device pos = (world + pan) × factor.
    // The first visible dot sits at the pan offset modulo the (LOD-folded) spacing.
    let [offset_x, offset_y] = grid_origin(viewport, spacing);

    let radius = DOT_RADIUS_PX * dpr;

    let mut paint = Paint::default();
    paint.set_anti_alias(true);
    paint.set_style(PaintStyle::Fill);
    paint.set_color(color);
    paint.set_alpha_f(alpha);

    #[cfg(not(feature = "blood"))]
    {
        let mut x = offset_x;
        while x < screen_w {
            let mut y = offset_y;
            while y < screen_h {
                canvas.draw_circle((x, y), radius, &paint);
                y += spacing;
            }
            x += spacing;
        }
    }
    #[cfg(feature = "blood")]
    draw_grid_pattern(
        canvas,
        &paint,
        [offset_x, offset_y],
        [screen_w, screen_h],
        spacing,
        Some(radius),
    );
}

#[cfg(feature = "blood")]
#[repr(C)]
#[derive(Default)]
struct BloodGridPair {
    x: f32,
    y: f32,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_paint_grid_ramp(scale: f32, low: f32, high: f32) -> f32;
    fn crystal_paint_grid_spacing(
        scale: f32,
        dpr: f32,
        world_spacing: f32,
        lod_threshold: f32,
        min_spacing: f32,
        result: *mut BloodGridPair,
    ) -> bool;
    fn crystal_paint_grid_origin(tx: f32, ty: f32, factor: f32, step: f32) -> BloodGridPair;
    fn crystal_paint_grid_pattern(
        x0: f32,
        y0: f32,
        w: f32,
        h: f32,
        step: f32,
        radius: f32,
        dots: bool,
        context: u64,
    );
}

#[cfg(feature = "blood")]
fn ramp(x: f32, lo: f32, hi: f32) -> f32 {
    // SAFETY: this export accepts only scalar values.
    crate::blood::checked(|| unsafe { crystal_paint_grid_ramp(x, lo, hi) })
}

#[cfg(feature = "blood")]
fn dot_grid_spacing(scale: f32, dpr: f32) -> Option<(f32, f32)> {
    let mut result = BloodGridPair::default();
    // SAFETY: result is an exclusive, initialized out-parameter.
    let present = crate::blood::checked(|| unsafe {
        crystal_paint_grid_spacing(
            scale,
            dpr,
            DOT_SPACING,
            DOT_LOD_THRESHOLD,
            DOT_MIN_SPACING,
            &mut result,
        )
    });
    present.then_some((result.x, result.y))
}

#[cfg(feature = "blood")]
fn grid_origin(viewport: &Viewport, step: f32) -> [f32; 2] {
    // SAFETY: this export accepts only scalar values.
    let pair = crate::blood::checked(|| unsafe {
        crystal_paint_grid_origin(viewport.tx, viewport.ty, viewport.factor(), step)
    });
    [pair.x, pair.y]
}

#[cfg(feature = "blood")]
struct GridSink<'a> {
    canvas: &'a Canvas,
    paint: &'a Paint,
}

#[cfg(feature = "blood")]
#[unsafe(no_mangle)]
unsafe extern "C" fn crystal_paint_grid_dot(context: u64, x: f32, y: f32, radius: f32) {
    // SAFETY: draw_grid_pattern lends this sink for the duration of synchronous callbacks.
    let sink = unsafe { &*(context as *const GridSink<'_>) };
    sink.canvas.draw_circle((x, y), radius, sink.paint);
}

#[cfg(feature = "blood")]
#[unsafe(no_mangle)]
unsafe extern "C" fn crystal_paint_grid_line(context: u64, x0: f32, y0: f32, x1: f32, y1: f32) {
    // SAFETY: draw_grid_pattern lends this sink for the duration of synchronous callbacks.
    let sink = unsafe { &*(context as *const GridSink<'_>) };
    sink.canvas.draw_line((x0, y0), (x1, y1), sink.paint);
}

#[cfg(feature = "blood")]
fn draw_grid_pattern(
    canvas: &Canvas,
    paint: &Paint,
    [x, y]: [f32; 2],
    [w, h]: [f32; 2],
    step: f32,
    radius: Option<f32>,
) {
    let sink = GridSink { canvas, paint };
    let context = (&sink as *const GridSink<'_>) as u64;
    // SAFETY: the callback context points to a live sink for the duration of the call.
    crate::blood::checked(|| unsafe {
        crystal_paint_grid_pattern(
            x,
            y,
            w,
            h,
            step,
            radius.unwrap_or(0.0),
            radius.is_some(),
            context,
        )
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(all(feature = "metal", target_os = "macos"))]
    #[test]
    fn camera_edges_reuse_the_pan_aligned_grid_and_plain_background_policy() {
        let background = BackgroundState {
            bg_color: 0x112233,
            dot_color: 0x445566,
            pattern: BackgroundPattern::Dots,
        };
        let viewport = Viewport {
            tx: -3.,
            ty: 4.,
            dpr: 2.,
            ..Viewport::default()
        };
        let dots = camera_grid(&background, &viewport);
        let (step, _) = dot_grid_spacing(viewport.scale, viewport.dpr).unwrap();
        assert_eq!(
            dots.dots,
            [
                step,
                (-6.0_f32).rem_euclid(step),
                8.0_f32.rem_euclid(step),
                DOT_RADIUS_PX * 2.,
            ]
        );
        assert!(dots.opacity > 0.);

        let plain = BackgroundState {
            pattern: BackgroundPattern::Plain,
            ..background
        };
        assert_eq!(camera_grid(&plain, &viewport).opacity, 0.);
    }

    #[test]
    fn pattern_decodes_from_wire() {
        assert_eq!(BackgroundPattern::from_wire(0), BackgroundPattern::Dots);
        assert_eq!(BackgroundPattern::from_wire(1), BackgroundPattern::Plain);
        // Unknown → default (dots), forward-compatible.
        assert_eq!(BackgroundPattern::from_wire(99), BackgroundPattern::Dots);
    }

    #[test]
    fn background_slot_becomes_ready_only_after_the_host_sets_it() {
        let mut slot = BackgroundSlot::default();
        assert!(!slot.is_ready());
        assert_eq!(slot.get(), None);
        assert!(slot.set_from_wire(0x112233, 0x445566, 1));
        assert!(slot.is_ready());

        assert_eq!(
            slot.get(),
            Some(&BackgroundState {
                bg_color: 0x112233,
                dot_color: 0x445566,
                pattern: BackgroundPattern::Plain,
            })
        );
    }

    #[test]
    fn rgb_color_unpacks_24bit() {
        let c = rgb_color(0xF6F7F8);
        assert_eq!((c.r(), c.g(), c.b(), c.a()), (0xF6, 0xF7, 0xF8, 0xFF));
    }

    #[test]
    fn pixel_grid_zero_below_band_full_above() {
        let fade_start = PIXEL_GRID_FULL - PIXEL_GRID_FADE_SPAN;
        // 0 at/below the fade-in band; full at/above PIXEL_GRID_FULL (and staying full
        // further out); ~0.5 half-way through the band. All points derived from the
        // constants, so tuning them never breaks this.
        assert_eq!(pixel_grid_presence(fade_start), 0.0);
        assert_eq!(pixel_grid_presence(PIXEL_GRID_FULL), 1.0);
        assert_eq!(
            pixel_grid_presence(PIXEL_GRID_FULL + PIXEL_GRID_FADE_SPAN),
            1.0
        );
        let mid = pixel_grid_presence(fade_start + PIXEL_GRID_FADE_SPAN / 2.0);
        assert!((mid - 0.5).abs() < 1e-6, "mid presence = {mid}");
    }

    #[test]
    fn folded_dot_spacing_is_full_alpha_and_scales_in_device_pixels() {
        let (spacing, alpha) = dot_grid_spacing(1.0, 1.0).expect("grid visible at scale 1");
        assert!(
            spacing >= DOT_LOD_THRESHOLD,
            "spacing folded up to {spacing}"
        );
        assert_eq!(spacing, 32.0);
        assert_eq!(alpha, 1.0);

        let (high_dpr_spacing, _) = dot_grid_spacing(1.0, 2.0).expect("visible at high DPR");
        assert_eq!(high_dpr_spacing, spacing * 2.0);
        assert!((0.0..=1.0).contains(&pixel_grid_presence(1.0)));
        assert!((0.0..=1.0).contains(&dot_crossfade(1.0)));
    }

    #[test]
    fn dot_grid_hidden_for_nonpositive_scale() {
        assert_eq!(dot_grid_spacing(0.0, 1.0), None);
        assert_eq!(dot_grid_spacing(-1.0, 1.0), None);
    }

    #[test]
    fn dot_crossfade_full_below_start_zero_above_end() {
        let band = DOT_FADE_END - DOT_FADE_START;
        // 1 (full) at/below DOT_FADE_START, 0 at/above DOT_FADE_END (and further out),
        // ~0.5 half-way. All points derived from the constants.
        assert_eq!(dot_crossfade(DOT_FADE_START), 1.0);
        assert_eq!(dot_crossfade(DOT_FADE_END), 0.0);
        assert_eq!(dot_crossfade(DOT_FADE_END + band), 0.0);
        let mid = dot_crossfade((DOT_FADE_START + DOT_FADE_END) / 2.0);
        assert!((mid - 0.5).abs() < 1e-6, "mid fade = {mid}");
    }

    #[test]
    fn crossfades_are_monotonic_over_the_whole_zoom_range() {
        // The invariant that holds for ANY tuning of the bands: as the zoom climbs
        // the pixel grid only ever fades IN (non-decreasing) and the dots only ever
        // fade OUT (non-increasing), both staying in [0, 1]. Sampled over a range
        // derived from the constants, so changing the values never breaks this.
        let hi = (PIXEL_GRID_FULL + DOT_FADE_END) * 2.0;
        let steps = 200;
        let step = hi / steps as f32;
        let (mut prev_grid, mut prev_dots) = (pixel_grid_presence(0.0), dot_crossfade(0.0));
        for i in 1..=steps {
            let s = step * i as f32;
            let (g, d) = (pixel_grid_presence(s), dot_crossfade(s));
            assert!(g + 1e-6 >= prev_grid, "pixel grid dipped at scale {s}");
            assert!(d <= prev_dots + 1e-6, "dot crossfade rose at scale {s}");
            assert!((0.0..=1.0).contains(&g) && (0.0..=1.0).contains(&d));
            prev_grid = g;
            prev_dots = d;
        }
        // Far out: grid fully in, dots fully out.
        assert_eq!(pixel_grid_presence(hi), 1.0);
        assert_eq!(dot_crossfade(hi), 0.0);
    }

    #[test]
    fn ramp_stays_nan_free_when_the_band_collapses() {
        // The one dividing helper must be well-defined for EVERY tuning of the
        // constants: a zero-width or inverted band (hi <= lo) can't divide by zero
        // (the dividing branch is reached only for lo < x < hi) so it degrades to a
        // hard step, never NaN.
        for &(x, lo, hi) in &[
            (2.0_f32, 3.0, 3.0), // below a zero-width band
            (5.0, 3.0, 3.0),     // above a zero-width band
            (3.0, 4.0, 2.0),     // inside an inverted band
            (5.0, 4.0, 2.0),     // above an inverted band
        ] {
            let r = ramp(x, lo, hi);
            assert!(
                !r.is_nan() && (0.0..=1.0).contains(&r),
                "ramp({x}, {lo}, {hi}) = {r}"
            );
        }
        // A normal band still ramps linearly through the middle.
        assert!((ramp(3.5, 3.0, 4.0) - 0.5).abs() < 1e-6);
    }
}
