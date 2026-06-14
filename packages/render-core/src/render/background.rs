//! PRODUCTION canvas-background pass (9b.5).
//!
//! Draws the CANVAS BASELINE that sits BEHIND all content: the page background
//! color, the dot grid, and the fine 1px pixel grid — in SCREEN space, BEFORE
//! the content tile blit (the grid is behind content). Mirrors the live PixiJS
//! `BackgroundRenderer` (`packages/renderer/src/rendering/BackgroundRenderer.ts`)
//! faithfully: the same `DOT_SPACING` / LOD thresholds, the same crossfade
//! between the dot grid (fading OUT as zoom rises) and the pixel grid (fading IN).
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

use crate::render::paint::Viewport;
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
/// The on-screen gap (CSS px = viewport scale) at/above which the 1px pixel grid
/// starts to appear (and fully present at 2×). Mirrors `PIXEL_GRID_MIN_SPACING`.
const PIXEL_GRID_MIN_SPACING: f32 = 8.0;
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

/// Pixel-grid presence at the given viewport scale: 0 below `PIXEL_GRID_MIN_SPACING`,
/// ramping 0→1 across the next `PIXEL_GRID_MIN_SPACING` of scale. Mirrors the TS
/// `gridPresence`. Used to crossfade the dot grid OUT as the pixel grid fades IN.
fn pixel_grid_presence(scale: f32) -> f32 {
    if scale < PIXEL_GRID_MIN_SPACING {
        0.0
    } else {
        (1.0_f32).min((scale - PIXEL_GRID_MIN_SPACING) / PIXEL_GRID_MIN_SPACING)
    }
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

/// Paint the canvas baseline into `canvas` in SCREEN/DEVICE space, BEFORE the
/// content blit: fill the whole surface with the page background color, then the
/// dot grid (unless the pattern is `Plain`, faded by the LOD crossfade), then the
/// fine pixel grid (faded in at high zoom). All sizes are device px (`* dpr`);
/// the spacing tracks the viewport so the grid lands under the content with no
/// swim (same `factor` the blit uses). A non-finite/zero `dpr` clamps to 1.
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

    let dot_color = rgb_color(bg.dot_color);

    // The crossfade presence: dots fade out as the pixel grid fades in.
    let grid_presence = pixel_grid_presence(scale);

    // ── PIXEL GRID (1px world lines, visible only when zoomed in) ───────────
    if grid_presence > 0.0 {
        draw_pixel_grid(canvas, viewport, factor, dot_color, grid_presence, dpr);
    }

    // ── DOT GRID (hidden when pattern is Plain, faded out as the pixel grid takes over) ──
    if bg.pattern != BackgroundPattern::Plain && grid_presence < 1.0 {
        draw_dot_grid(
            canvas,
            screen_w,
            screen_h,
            viewport,
            factor,
            scale,
            dot_color,
            1.0 - grid_presence,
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
    fn pixel_grid_hidden_below_threshold_full_above() {
        // Below PIXEL_GRID_MIN_SPACING → no pixel grid.
        assert_eq!(pixel_grid_presence(1.0), 0.0);
        assert_eq!(pixel_grid_presence(PIXEL_GRID_MIN_SPACING - 0.01), 0.0);
        // At 2× the threshold → fully present (clamped to 1).
        assert_eq!(pixel_grid_presence(PIXEL_GRID_MIN_SPACING * 2.0), 1.0);
        assert_eq!(pixel_grid_presence(50.0), 1.0);
        // Midway ramps linearly.
        let mid = pixel_grid_presence(PIXEL_GRID_MIN_SPACING * 1.5);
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
    fn crossfade_dots_out_pixel_grid_in() {
        // At a high zoom the pixel grid is fully present (1) so the dot fade (1 -
        // presence) is 0 → the dot grid suppresses itself, matching the TS
        // `gridPresence < 1` guard.
        let scale = PIXEL_GRID_MIN_SPACING * 2.0;
        assert_eq!(pixel_grid_presence(scale), 1.0);
        // The dot grid's caller multiplies its alpha by (1 - presence) = 0.
        let fade = 1.0 - pixel_grid_presence(scale);
        assert_eq!(fade, 0.0);
    }

    #[test]
    fn default_viewport_smoke() {
        // The math helpers don't panic at a typical default viewport.
        let v = vp(1.0, 2.0);
        assert!(dot_grid_spacing(v.scale, v.dpr).is_some());
        assert_eq!(pixel_grid_presence(v.scale), 0.0);
    }
}
