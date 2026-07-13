//! Slice marker (B.6): the screen-stable dashed rounded outline — the only
//! thing a slice paints. All constants are SCREEN (CSS) px, divided by the zoom
//! factor before drawing in local space.

use skia_safe::{Canvas, Color, Paint, PathBuilder, PathDirection, Rect};

use crate::render::geometry::{clamp_radii, rrect_with_radii};
use crate::render::strokes::{set_stroke_geometry, DashPattern};
use crate::scene::modifiers::EffectiveLocal;
use crate::scene::paint_data::StrokeCap;

// ── Slice marker (B.6) — TS parity source: SliceShape.ts ─────────────────────
// The dashed outline is an INTERNAL painting rule, not wire data: the wire
// sends no fills/strokes for slices, and the marker pass ignores any that
// arrive. All constants are SCREEN pixels (CSS px — matrix §1 "w px ekranu"):
// at zoom 2× a dash still reads as 10 CSS px, and on a dpr-2 display it spans
// 20 device px exactly like today's PixiJS output (which divides by
// `viewport.scale` only; resolution handles dpr). Each constant is divided by
// the zoom factor (NOT ×dpr) before drawing in world/local space.

/// SliceShape.ts `SLICE_OUTLINE_COLOR` — subtle gray, readable but
/// unobtrusive on the default canvas.
const SLICE_OUTLINE_COLOR: Color = Color::new(0xFF_BB_BB_BB);
/// SliceShape.ts `SLICE_DASH_PX` / `SLICE_GAP_PX` / `SLICE_THICKNESS_PX` /
/// `SLICE_CORNER_RADIUS_PX` — device-pixel sizes.
const SLICE_DASH_PX: f32 = 10.0;
const SLICE_GAP_PX: f32 = 5.0;
const SLICE_THICKNESS_PX: f32 = 1.0;
const SLICE_CORNER_RADIUS_PX: f32 = 6.0;

/// Paint a slice's screen-stable dashed rounded outline — the ONLY thing a
/// slice paints (no fills, no effects; no LOD rule either — it's a marker, so
/// it keeps painting at any zoom, matching TS where only labels have LOD).
///
/// v2 KILLS the TS hand-tessellation (helpers.ts `drawDashedRoundedPath`:
/// KAPPA quarter-circle cubics + per-segment dash walking + tangent-tail
/// tapers, matrix §1 — "Cała ręczna tessellacja znika"): one rounded-rect
/// path + Skia `dash_path_effect` over the nominal contour (the D7 dash
/// machinery from `render/strokes.rs`).
///
/// DETERMINISTIC DASH ORIGIN: `PathBuilder::add_rrect(rrect, CW, Some(0))` —
/// start_index 0 is the LEFT END OF THE TOP EDGE (just past the TL arc; Skia
/// `RRectPointIterator` point 0 = `(left + tl.rx, top)`), winding clockwise,
/// and `(index & 1) != (dir == CW)` means the contour opens with the top-edge
/// LINE. Phase 0 therefore starts the first dash at a fixed, symmetric spot —
/// no phase correction (matrix §1, slice row). The dash pattern is measured
/// along the path in LOCAL space, so it is identical in every tile (no seams)
/// and under any pan.
pub(super) fn draw_slice_marker(
    canvas: &Canvas,
    eff: &EffectiveLocal,
    world_opacity: f32,
    screen_scale: f32,
    anti_alias: bool,
) {
    // TS parity: SliceShape.redraw bails on a degenerate box.
    if eff.w <= 0.0 || eff.h <= 0.0 || screen_scale <= 0.0 {
        return;
    }
    let inv = 1.0 / screen_scale;
    // The fixed 6-device-px radius still respects the per-edge clamp so
    // a tiny slice degrades like every other rounded rect.
    let radii = clamp_radii(eff.w, eff.h, [SLICE_CORNER_RADIUS_PX * inv; 4]);
    let rrect = rrect_with_radii(Rect::from_wh(eff.w, eff.h), radii);
    let path = PathBuilder::new()
        .add_rrect(rrect, PathDirection::CW, Some(0))
        .detach();

    let mut paint = Paint::default();
    paint.set_anti_alias(anti_alias);
    paint.set_color(SLICE_OUTLINE_COLOR);
    // Same accumulated-ancestor-opacity chain as fills/strokes; the marker
    // itself is fully opaque (TS draws it at alpha 1).
    paint.set_alpha_f(paint.alpha_f() * world_opacity);
    let intervals = [SLICE_DASH_PX * inv, SLICE_GAP_PX * inv];
    set_stroke_geometry(
        &mut paint,
        SLICE_THICKNESS_PX * inv,
        StrokeCap::Butt,
        Some(DashPattern { intervals: &intervals, phase: 0.0 }),
    );
    canvas.draw_path(&path, &paint);
}
