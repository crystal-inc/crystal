//! PRODUCTION canvas-background pass (9b.5).
//!
//! Two screen-space passes, split by Z-ORDER around the content tile blit:
//!   • `paint_background` — the CANVAS BASELINE BEHIND all content: the page
//!     background color + the dot grid. Painted BEFORE the content tile blit.
//!   • `paint_pixel_grid_overlay` — the fine 1px pixel grid as a PRECISION
//!     OVERLAY OVER the content (after the tile blit, before chrome), so at high
//!     zoom the grid reads on TOP of elements, not just over empty canvas.
//! The pixel-grid overlay fades IN (a quick "appear" animation) to full at
//! `PIXEL_GRID_FULL`, and the dot grid fades OUT over `DOT_FADE_START`→`DOT_FADE_END`
//! — how those two bands sit relative to each other sets the transition (a brief
//! overlap where both show, or a clean hand-off), tunable via the constants below.
//! Same `DOT_SPACING` / LOD thresholds as the live PixiJS `BackgroundRenderer`
//! (`packages/renderer/src/rendering/BackgroundRenderer.ts`); the divergences are
//! the crossfade timing (that fallback couples the dots to a later grid onset) and
//! Z-ORDER (it keeps the pixel grid behind content) — render-core is canonical and
//! owns this timing plus the over-content overlay.
//!
//! WHY A RENDER-CORE PASS, NOT A CSS LAYER (decision I4): the eyedropper (9b.7)
//! reads pixels off the render-core WebGL canvas, so a CSS background under the
//! canvas would make the eyedropper sample transparent over empty regions. One
//! surface — the background is painted by Skia, into the same canvas as content.
//!
//! THE GRID INVARIANT (mirrors the chrome pass): dot radius + line widths are in
//! DEVICE px (`* dpr`), constant-size at any zoom; only the SPACING tracks the
//! viewport (world `DOT_SPACING` × the device factor). The grid stays crisp.
//!
//! The bg/dot colors arrive on the wire as 24-bit `0xRRGGBB` (the engine's
//! `cssToPixi` drops alpha); the per-frame dot/grid ALPHA is computed render-side
//! from the viewport scale (the LOD crossfade), exactly as the TS renderer does.

use crate::render::Viewport;
use skia_safe::{Canvas, Color, Paint, PaintStyle};

// ── Constants — mirror `packages/renderer/src/config.ts` ────────────────────
/// Dot grid world spacing (the grid's base unit, world px). Mirrors `DOT_SPACING`.
const DOT_SPACING: f32 = 1.0;
/// Dot radius in CSS px (× dpr at draw time → constant device size). Mirrors `DOT_RADIUS`.
const DOT_RADIUS_PX: f32 = 1.0;
/// Below this on-screen dot spacing (CSS px) the grid is doubled-up via the LOD
/// fold so it never gets too dense. Mirrors `DOT_LOD_THRESHOLD`.
const DOT_LOD_THRESHOLD: f32 = 24.0;
/// Below this on-screen dot spacing (CSS px) the dot grid is hidden. Mirrors `DOT_MIN_SPACING`.
const DOT_MIN_SPACING: f32 = 4.0;
// ── Grid visibility policy — the "when", not the "how" ──────────────────────
//
// ARCHITECTURE NOTE (raised 2026-07; intentionally NOT acted on — documented only).
// These constants + `pixel_grid_presence` / `dot_crossfade` below encode WHEN the
// dot grid and pixel grid are visible as the zoom changes (a crossfade curve), not
// just HOW they're drawn. Arguably the "when" is product/design POLICY that ought to
// live ABOVE render-core (the TS shell, or a design-token source) and cross the wire
// — like `bg_color` / `pattern` already do — leaving render-core to just draw at a
// given alpha. It lives here today because: (1) the background is painted INSIDE the
// Rust frame loop for the eyedropper (decision I4), so a per-frame alpha would add
// wire chatter for something that's a pure fn of the scale Rust already holds;
// (2) it MIRRORS the renderer's LOD model (`@repo/renderer` config + `core/lod`),
// where zoom-driven visibility is classically a renderer concern; (3) its
// `DOT_SPACING`/LOD thresholds still hand-mirror the retiring PixiJS
// `BackgroundRenderer` (the crossfade constants no longer do — see the module doc).
// A clean future
// split: push these THRESHOLDS from TS over the wire once, keep the cheap per-frame
// evaluation here. Until then, this is the single source of truth for the timing.

/// The pixel grid is FULLY present at/above this scale; below it the grid fades in
/// over the short band `PIXEL_GRID_FADE_SPAN` — a quick "appear" animation. Lower it
/// to show the grid at a closer zoom. (render-core is canonical: the retired PixiJS
/// fallback shows the grid only at a further zoom, behind content.)
const PIXEL_GRID_FULL: f32 = 5.0;
/// Width (in scale units) of the pixel grid's fade-in band immediately below
/// `PIXEL_GRID_FULL` — the "appear" animation. Smaller = a snappier fade-in.
const PIXEL_GRID_FADE_SPAN: f32 = 1.0;
/// The scale at which the dot grid BEGINS fading out — the dots hold full through
/// every zoom up to here. Raise it to keep the dots longer; lower it to clear them
/// sooner.
const DOT_FADE_START: f32 = 4.0;
/// The scale at which the dot grid has FULLY faded out. Where this sits relative to
/// `PIXEL_GRID_FULL` sets the transition: end it ABOVE where the grid is already
/// full and the dots dissolve OVER the grid (both briefly on screen); end it at/
/// below and the dots clear first (a hand-off). Tune to taste.
const DOT_FADE_END: f32 = 5.0;
/// Pixel-grid line alpha at full presence. Mirrors the TS `presence * 0.15`.
const PIXEL_GRID_MAX_ALPHA: f32 = 0.15;
/// Hairline width in CSS px (× dpr). The pixel grid is a 1px line at any zoom.
const HAIRLINE_PX: f32 = 1.0;

/// The canvas-background pattern. Mirrors `CanvasBackgroundPattern` in
/// `@repo/workspace` (`'dots' | 'plain'`). `'plain'` suppresses the dot grid (the
/// pixel grid still appears at high zoom — it's a precision aid, not the pattern).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum BackgroundPattern {
    #[default]
    Dots,
    Plain,
}

impl BackgroundPattern {
    /// Decode the wire byte: 0 = dots (default), 1 = plain. Any other value falls
    /// back to dots (forward-compatible — an unknown pattern shows the default).
    pub fn from_wire(b: u8) -> Self {
        match b {
            1 => BackgroundPattern::Plain,
            _ => BackgroundPattern::Dots,
        }
    }
}

/// The decoded canvas-background state pushed from TS via `set_background`. The
/// colors are 24-bit `0xRRGGBB` (the engine's `cssToPixi` output — no alpha).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct BackgroundState {
    /// Page background color, `0xRRGGBB` (opaque — fills the whole canvas).
    pub bg_color: u32,
    /// Dot / pixel-grid line color, `0xRRGGBB`. The per-frame alpha is the LOD fade.
    pub dot_color: u32,
    pub pattern: BackgroundPattern,
}

impl Default for BackgroundState {
    fn default() -> Self {
        // Mirrors `DEFAULT_CANVAS_BACKGROUND` (color `#f6f7f8`, pattern `dots`)
        // in @repo/workspace, plus a neutral light dot color (`#e0e0e0`, the TS
        // `--canvas-dot` default) — the baseline a fresh document shows.
        BackgroundState {
            bg_color: 0xF6F7F8,
            dot_color: 0xE0E0E0,
            pattern: BackgroundPattern::Dots,
        }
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
/// can't divide by zero — it degrades to a hard STEP at `hi` (a collapsed fade is a
/// valid, NaN-free "instant" transition). A non-finite `x` still yields `NaN` (all
/// comparisons false → the dividing branch); callers reject that downstream via
/// their `> 0.0` guards.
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
/// `PIXEL_GRID_FADE_SPAN` just below it, and 0 beneath that — a quick "appear"
/// animation. The dot grid crossfades against this.
fn pixel_grid_presence(scale: f32) -> f32 {
    ramp(scale, PIXEL_GRID_FULL - PIXEL_GRID_FADE_SPAN, PIXEL_GRID_FULL)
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
/// dense to draw (below `DOT_MIN_SPACING`). Mirrors the TS `drawDotGrid` head.
/// `factor = scale × dpr` is the world→device factor (so the spacing is constant
/// device px). The LOD math is computed in CSS px (TS works in screen px), so we
/// fold using `scale` and convert the final spacing to device px with `× dpr`.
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

/// Paint the canvas BASELINE (behind content) into `canvas` in SCREEN/DEVICE
/// space, BEFORE the content blit: fill the whole surface with the page background
/// color, then the dot grid (unless the pattern is `Plain`, faded out by the
/// crossfade as the pixel-grid overlay fades in). The fine pixel grid is NOT
/// painted here — it's the separate `paint_pixel_grid_overlay` pass, drawn OVER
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
    let factor = viewport.factor();
    let screen_w = viewport.surface_w;
    let screen_h = viewport.surface_h;

    // ── PAGE BACKGROUND COLOR (fills the whole surface) ─────────────────────
    // `clear` writes the opaque bg color edge-to-edge — replaces the old
    // hardcoded grey clear so the document's `canvasBackground.color` is honored.
    canvas.clear(rgb_color(bg.bg_color));

    // ── DOT GRID (the background baseline, BEHIND content) ──────────────────
    // Hidden when the pattern is Plain; otherwise faded out over the
    // DOT_FADE_START→DOT_FADE_END band — the dots hold full through normal working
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
                factor,
                scale,
                rgb_color(bg.dot_color),
                fade,
                dpr,
            );
        }
    }
}

/// The fine 1px pixel-grid PRECISION OVERLAY — drawn OVER the content (after the
/// tile blit, before chrome) so at high zoom it reads on TOP of elements, not just
/// over empty canvas. Screen-wide: one world-unit-spaced device lattice, faded in
/// (`pixel_grid_presence`) over the short band below `PIXEL_GRID_FULL` and full at
/// or above it. A no-op below the fade-in band, so at normal working zoom it
/// costs a single comparison. Pattern-independent (a precision aid, not the page
/// pattern) — it appears even when the pattern is `Plain`. The line color is the
/// document's `dot_color`; a non-finite/zero `dpr` clamps to 1.
pub fn paint_pixel_grid_overlay(canvas: &Canvas, bg: &BackgroundState, viewport: &Viewport) {
    let dpr = if viewport.dpr.is_finite() && viewport.dpr > 0.0 {
        viewport.dpr
    } else {
        1.0
    };
    let presence = pixel_grid_presence(viewport.scale);
    // Draw only for a POSITIVE presence — `presence > 0.0`, the same shape the dot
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

/// The fine 1-world-unit pixel grid — visible only when the on-screen gap between
/// lines (= viewport scale) is wide enough to read. Mirrors the TS `drawPixelGrid`:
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
    let pan_dx = viewport.tx * factor;
    let pan_dy = viewport.ty * factor;
    let offset_x = ((pan_dx % step) + step) % step;
    let offset_y = ((pan_dy % step) + step) % step;

    let mut paint = Paint::default();
    paint.set_anti_alias(false); // crisp 1px lines (the grid is screen-axis-aligned)
    paint.set_style(PaintStyle::Stroke);
    paint.set_color(color);
    paint.set_alpha_f(alpha);
    paint.set_stroke_width(HAIRLINE_PX * dpr);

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

/// The dot grid — a lattice of small constant-device-px circles at the LOD-folded
/// spacing. Mirrors the TS `drawDotGrid`: spacing doubled until it clears the LOD
/// threshold, hidden below `DOT_MIN_SPACING`, alpha ramped over the LOD band and
/// multiplied by the crossfade `fade`. Dots align to whole world coordinates via
/// the pan offset.
///
/// PERF NOTE (decision 8): a per-dot `draw_circle` loop — the grid is BEHIND
/// content + cheap (a 256² frame at the default band is a few hundred dots). The
/// `drawAtlas` form (one batched call) is the profile-gated phase-8 optimization;
/// correctness first.
#[allow(clippy::too_many_arguments)]
fn draw_dot_grid(
    canvas: &Canvas,
    screen_w: f32,
    screen_h: f32,
    viewport: &Viewport,
    factor: f32,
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
    let pan_dx = viewport.tx * factor;
    let pan_dy = viewport.ty * factor;
    let offset_x = ((pan_dx % spacing) + spacing) % spacing;
    let offset_y = ((pan_dy % spacing) + spacing) % spacing;

    let radius = DOT_RADIUS_PX * dpr;

    let mut paint = Paint::default();
    paint.set_anti_alias(true);
    paint.set_style(PaintStyle::Fill);
    paint.set_color(color);
    paint.set_alpha_f(alpha);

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

#[cfg(test)]
mod tests {
    use super::*;

    fn vp(scale: f32, dpr: f32) -> Viewport {
        Viewport {
            tx: 0.0,
            ty: 0.0,
            scale,
            dpr,
            surface_w: 256.0,
            surface_h: 256.0,
        }
    }

    #[test]
    fn pattern_decodes_from_wire() {
        assert_eq!(BackgroundPattern::from_wire(0), BackgroundPattern::Dots);
        assert_eq!(BackgroundPattern::from_wire(1), BackgroundPattern::Plain);
        // Unknown → default (dots), forward-compatible.
        assert_eq!(BackgroundPattern::from_wire(99), BackgroundPattern::Dots);
    }

    #[test]
    fn default_matches_workspace_default() {
        // Mirrors DEFAULT_CANVAS_BACKGROUND (#f6f7f8 / dots) in @repo/workspace.
        let d = BackgroundState::default();
        assert_eq!(d.bg_color, 0xF6F7F8);
        assert_eq!(d.pattern, BackgroundPattern::Dots);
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
        assert_eq!(pixel_grid_presence(PIXEL_GRID_FULL + PIXEL_GRID_FADE_SPAN), 1.0);
        let mid = pixel_grid_presence(fade_start + PIXEL_GRID_FADE_SPAN / 2.0);
        assert!((mid - 0.5).abs() < 1e-6, "mid presence = {mid}");
    }

    #[test]
    fn dot_grid_folds_until_above_lod_threshold() {
        // At scale 1, dpr 1: css spacing starts at 1 and doubles until ≥ 24 → 32.
        let (spacing, _alpha) = dot_grid_spacing(1.0, 1.0).expect("grid visible at scale 1");
        assert!(spacing >= DOT_LOD_THRESHOLD, "spacing folded up to {spacing}");
        assert_eq!(spacing, 32.0);
    }

    #[test]
    fn dot_grid_spacing_is_device_px() {
        // The returned spacing is in DEVICE px (× dpr) — at dpr 2 it doubles.
        let (s1, _) = dot_grid_spacing(1.0, 1.0).unwrap();
        let (s2, _) = dot_grid_spacing(1.0, 2.0).unwrap();
        assert_eq!(s2, s1 * 2.0);
    }

    #[test]
    fn dot_grid_alpha_full_at_or_above_threshold() {
        // When the folded spacing reaches DOT_LOD_THRESHOLD the alpha caps at 1.
        let (_s, alpha) = dot_grid_spacing(1.0, 1.0).unwrap();
        assert!((0.0..=1.0).contains(&alpha), "alpha in range: {alpha}");
        assert_eq!(alpha, 1.0, "32px folded spacing ≥ threshold → full alpha");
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
        // constants: a zero-width or inverted band (hi <= lo) can't divide by zero —
        // the dividing branch is reached only for lo < x < hi — so it degrades to a
        // hard step, never NaN.
        for &(x, lo, hi) in &[
            (2.0_f32, 3.0, 3.0), // below a zero-width band
            (5.0, 3.0, 3.0),     // above a zero-width band
            (3.0, 4.0, 2.0),     // inside an inverted band
            (5.0, 4.0, 2.0),     // above an inverted band
        ] {
            let r = ramp(x, lo, hi);
            assert!(!r.is_nan() && (0.0..=1.0).contains(&r), "ramp({x}, {lo}, {hi}) = {r}");
        }
        // A normal band still ramps linearly through the middle.
        assert!((ramp(3.5, 3.0, 4.0) - 0.5).abs() < 1e-6);
    }

    #[test]
    fn default_viewport_smoke() {
        // The math helpers don't panic at a typical default viewport and stay in range.
        let v = vp(1.0, 2.0);
        assert!(dot_grid_spacing(v.scale, v.dpr).is_some());
        assert!((0.0..=1.0).contains(&pixel_grid_presence(v.scale)));
        assert!((0.0..=1.0).contains(&dot_crossfade(v.scale)));
    }
}
