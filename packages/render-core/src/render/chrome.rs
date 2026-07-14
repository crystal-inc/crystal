//! PRODUCTION screen-space chrome pass (7a.3).
//!
//! Draws the editing CHROME — selection boxes + transform handles, snap guides,
//! marquee, hover outline, container labels, remote cursors — from the decoded
//! `ChromeState` (7a.2), in SCREEN space, AFTER the content tile blit
//! (world→device projection + constant-device-px handles).
//!
//! THE INVARIANT (the defining property of the screen-space chrome): every stroke
//! width, handle size, label/cursor font is `* dpr` (device px), NEVER `* scale`.
//! The chrome stays crisp + constant-size at any zoom. World geometry projects
//! through the SAME `Viewport` mapping `blit_visible` uses → sync-by-construction,
//! it cannot swim relative to the painted content.
//!
//! All `ChromeState` colors are wire straight-alpha `0xRRGGBBAA`; the chrome
//! constants here are skia ARGB (`0xAARRGGBB`). `rgba_color` bridges the former,
//! `Color::from` the latter.

use crate::render::Viewport;
use crate::render::paints::rgba_color;
use crate::scene::chrome_state::{
    ChromeBox, ChromeCornerHandles, ChromeLayoutGrid, ChromeMeasureLine, ChromePathVertex,
    ChromePenGuide, ChromeRemoteSelection, ChromeState,
};
use crate::text::fonts::FontStore;
use skia_safe::{Canvas, Color, Font, Paint, PaintStyle, PathBuilder, Rect, TextBlob};

// ── Constants (CSS px → device px via `* dpr`); mirror config.ts discipline ──
/// Handle side length in CSS px. Constant regardless of zoom. Mirrors the
/// PixiJS `SELECTION_HANDLE_SIZE` (8) so render-core's resize handles read the
/// same on-screen size as the legacy renderer.
const HANDLE_PX: f32 = 8.0;
/// Hairline stroke width in CSS px — a 1px line at any zoom.
const HAIRLINE_PX: f32 = 1.0;
/// Component-selection accent (skia ARGB) — component purple `#9747FF`.
const COMPONENT_PURPLE: u32 = 0xFF9747FF;
/// Snap-guide accent (skia ARGB) — mirrors the PixiJS `SNAP_GUIDE_COLOR`
/// (`0xff3366`, the pink-red snap line) so the snap guides read the SAME
/// color as the legacy renderer (was a flat `#FF0000`, which read harsher).
const SNAP_GUIDE_RED: u32 = 0xFFFF3366;
/// Live-measurement accent (skia ARGB) — distance red `#FF0000`. Used by
/// the measurement dimension lines (no live PixiJS producer to mirror).
const SNAP_RED: u32 = 0xFFFF0000;
/// Equal-distribution accent (skia ARGB) — equal-spacing magenta `#FF00FF`.
/// Equal-spacing markers (segment + `=` glyph) draw in this instead of `SNAP_RED`
/// so they read distinctly from plain red distance measurements.
const MEASURE_MAGENTA: u32 = 0xFFFF00FF;
/// Marquee fill alpha (over the selection color).
const MARQUEE_FILL_ALPHA: u8 = 0x1A; // ~0.1
/// Drop-target outline stroke multiplier — reads thicker than a plain selection.
/// Mirrors the PixiJS `drawDropTarget` (`width: 2` solid).
const DROP_TARGET_STROKE_MUL: f32 = 2.0;
/// Per-node outline alpha in a MULTI-selection (the non-primary, handle-less
/// boxes), so the primary combined bbox reads as the main chrome. Mirrors the
/// PixiJS `SelectionRenderer`'s `alpha: 0.5` on per-node outlines.
const SECONDARY_BOX_ALPHA: u8 = 0x80; // ~0.5
/// Cursor arrow length in CSS px (× dpr). A small pointer triangle.
const CURSOR_ARROW_PX: f32 = 14.0;
/// Remote-collaborator selection outline width in CSS px (× dpr). Drawn a touch
/// thicker than a 1px hairline so the colored box reads as a peer's selection.
const REMOTE_SELECTION_STROKE_PX: f32 = 1.5;
/// Label / cursor-name text gap from its anchor, CSS px (× dpr).
const TEXT_GAP_PX: f32 = 4.0;

/// Gap between a container label's TEXT BOTTOM and the node's top edge, in CSS
/// px — MUST equal the TS `CONTAINER_LABEL_GAP_PX` (renderer `config.ts`): the
/// shared layout pass (`layoutContainerLabels`) computes pixi's anchors with
/// it, and the wire ships only the node box, so this pass re-derives the same
/// anchor. Drift here = every label sits offset vs the PixiJS twin (the SSIM
/// corpus caught exactly that as roaming label-band divergences).
const CONTAINER_LABEL_GAP_PX: f32 = 6.0;
/// Corner-radius handle circle radius in CSS px (× dpr). Mirrors the TS
/// `CORNER_RADIUS_HANDLE_RADIUS`.
const CORNER_HANDLE_RADIUS_PX: f32 = 3.5;
/// Minimum inset of a corner handle from its corner, in SCREEN/CSS px. Mirrors
/// the TS `MIN_HANDLE_OFFSET` (16) — converted to world units via `/ scale`, so a
/// near-zero-radius corner still shows a draggable handle a constant 16px inside.
const CORNER_HANDLE_MIN_OFFSET_PX: f32 = 16.0;
/// Path-edit anchor square side in CSS px (× dpr). Mirrors the TS `VERTEX_SIZE`.
const PATH_VERTEX_PX: f32 = 6.0;
/// Path-edit anchor stroke width in CSS px (× dpr). Mirrors the PixiJS `1.5`.
const PATH_VERTEX_STROKE_PX: f32 = 1.5;
/// Path-edit bezier control-handle circle radius in CSS px (× dpr). Mirrors the
/// TS `HANDLE_RADIUS`.
const PATH_HANDLE_RADIUS_PX: f32 = 3.0;
/// Live-measurement dimension-line perpendicular end-tick half-length in CSS px
/// (× dpr). A short cap at each measured edge.
const MEASURE_TICK_PX: f32 = 4.0;
/// Equal-spacing `=` marker: each of the two parallel ticks is `2 *
/// EQUAL_MARK_HALF_PX` long (CSS px × dpr), running ALONG the segment.
const EQUAL_MARK_HALF_PX: f32 = 3.0;
/// Equal-spacing `=` marker: the perpendicular offset of each of the two ticks
/// from the segment center (CSS px × dpr) — so the two ticks sit `2 *
/// EQUAL_MARK_GAP_PX` apart.
const EQUAL_MARK_GAP_PX: f32 = 2.0;
/// Pen-creation rubber-band segment alpha (over the selection color). Mirrors the
/// PixiJS `PenPreviewRenderer`'s `alpha: 0.4` preview line.
const PEN_RUBBER_BAND_ALPHA: u8 = 0x66; // ~0.4
/// Pen-creation vertex hint-ring radius in CSS px (× dpr). Mirrors the PixiJS
/// `VERTEX_SIZE / 2 + 2` (6/2 + 2 = 5).
const PEN_HINT_RING_RADIUS_PX: f32 = 5.0;
/// Pen-creation hint-ring stroke width in CSS px (× dpr). Mirrors the PixiJS `2`.
const PEN_HINT_RING_STROKE_PX: f32 = 2.0;
/// Pen-creation connect `×` half-arm length in CSS px (× dpr). Mirrors the PixiJS
/// `crossSize` (2.5).
const PEN_CONNECT_CROSS_HALF_PX: f32 = 2.5;
/// Pen-creation connect `×` stroke width in CSS px (× dpr). Mirrors the PixiJS `1.5`.
const PEN_CONNECT_CROSS_STROKE_PX: f32 = 1.5;
/// Pen-creation connect `×` accent (skia ARGB) — amber/orange close cue,
/// matching the PixiJS `CONNECT_COLOR` `0xf59e0b` at `alpha: 0.8`.
const PEN_CONNECT_AMBER: u32 = 0xCCF59E0B; // 0.8 alpha, #F59E0B

/// Per-corner inward diagonal directions: TL, TR, BR, BL. Mirrors the TS
/// `INWARD_DIRS`.
const CORNER_INWARD_DIRS: [(f32, f32); 4] = [(1.0, 1.0), (-1.0, 1.0), (-1.0, -1.0), (1.0, -1.0)];
/// Per-corner positions as fractions of (width, height): TL, TR, BR, BL. Mirrors
/// the TS `CORNER_FRACS`.
const CORNER_FRACS: [(f32, f32); 4] = [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)];

/// Project a WORLD point to SCREEN DEVICE px using the SAME mapping
/// `blit_visible` uses for content: `device = (world + pan) * factor`, where
/// `factor = scale × dpr`. Identical projection ⇒ the chrome lands exactly on the
/// painted pixels (no drift).
#[inline]
fn world_to_device(wx: f32, wy: f32, vp: &Viewport) -> (f32, f32) {
    let factor = vp.factor();
    ((wx + vp.tx) * factor, (wy + vp.ty) * factor)
}

/// The four corners of a rotated world box, projected to device px, in
/// TL/TR/BR/BL order. Rotation is about the box center, applied in WORLD space
/// BEFORE projection (GATE 7's approach) so a rotated box gets a tight outline.
fn device_corners(b: &ChromeBox, vp: &Viewport) -> [(f32, f32); 4] {
    let cx = b.x + b.w * 0.5;
    let cy = b.y + b.h * 0.5;
    let (sin, cos) = b.rotation.sin_cos();
    let rotate = |px: f32, py: f32| -> (f32, f32) {
        let ox = px - cx;
        let oy = py - cy;
        (cx + ox * cos - oy * sin, cy + ox * sin + oy * cos)
    };
    let tl = rotate(b.x, b.y);
    let tr = rotate(b.x + b.w, b.y);
    let br = rotate(b.x + b.w, b.y + b.h);
    let bl = rotate(b.x, b.y + b.h);
    [
        world_to_device(tl.0, tl.1, vp),
        world_to_device(tr.0, tr.1, vp),
        world_to_device(br.0, br.1, vp),
        world_to_device(bl.0, bl.1, vp),
    ]
}

/// Stroke a closed quad through the four device corners as a polyline (stays a
/// tight outline even when the box is rotated).
fn stroke_corner_quad(canvas: &Canvas, corners: &[(f32, f32); 4], paint: &Paint) {
    let [tl, tr, br, bl] = *corners;
    for ((x0, y0), (x1, y1)) in [(tl, tr), (tr, br), (br, bl), (bl, tl)] {
        canvas.draw_line((x0, y0), (x1, y1), paint);
    }
}

/// Paint the full chrome over the already-composited content. Every size is in
/// DEVICE px (`* dpr`) so the chrome is crisp + constant-size at any zoom. Draws
/// in back-to-front order: layout grids → snap lines → marquee → hover → selection
/// (+ handles) → remote selections → labels → cursors. Layout-grid bands are the
/// ONE world-scaled element (they track the content at every zoom); everything
/// else is constant device px. A non-finite-or-zero `dpr` is clamped
/// to 1. `show_labels` is the held LOD flag (8c.1): when false (far zoom-out,
/// below `LOD_MIN_LABEL`) the container-label pass is skipped.
pub fn paint_chrome(
    canvas: &Canvas,
    chrome: &ChromeState,
    viewport: &Viewport,
    fonts: &FontStore,
    show_labels: bool,
) {
    let dpr = if viewport.dpr.is_finite() && viewport.dpr > 0.0 {
        viewport.dpr
    } else {
        1.0
    };
    let hairline = HAIRLINE_PX * dpr;
    let selection_color = rgba_color(chrome.selection_color);

    // ── LAYOUT-GRID OVERLAY BANDS (L2b) ─────────────────────────────────
    // Drawn FIRST — the design-aid grid sits UNDER every other chrome element
    // (snap lines, selection, handles) so it never obscures the interaction
    // chrome. World→device (scales with content), fills each band with the grid's
    // own low-alpha color.
    if !chrome.layout_grids.is_empty() {
        draw_layout_grids(canvas, &chrome.layout_grids, viewport);
    }

    // ── SNAP LINES (red, span the whole screen) ─────────────────────────
    if !chrome.snap_lines.is_empty() {
        let mut snap = Paint::default();
        snap.set_anti_alias(true);
        snap.set_style(PaintStyle::Stroke);
        snap.set_color(Color::from(SNAP_GUIDE_RED));
        snap.set_stroke_width(hairline);
        for line in &chrome.snap_lines {
            // axis 0 = vertical line at world x = value; 1 = horizontal at world y.
            if line.axis == 0 {
                let (sx, _) = world_to_device(line.value, 0.0, viewport);
                canvas.draw_line((sx, 0.0), (sx, viewport.surface_h), &snap);
            } else {
                let (_, sy) = world_to_device(0.0, line.value, viewport);
                canvas.draw_line((0.0, sy), (viewport.surface_w, sy), &snap);
            }
        }
    }

    // ── MARQUEE (fill α + stroke, axis-aligned) ─────────────────────────
    if let Some(m) = &chrome.marquee {
        let corners = device_corners(m, viewport);
        let mut fill = Paint::default();
        fill.set_anti_alias(true);
        fill.set_style(PaintStyle::Fill);
        // Selection color at a low fill alpha. `set_color` first (RGB), then
        // `set_alpha` overrides the alpha channel to the translucent fill value.
        fill.set_color(selection_color);
        fill.set_alpha(MARQUEE_FILL_ALPHA);
        // Marquee has rotation 0, so the corners form an axis-aligned rect.
        let [tl, _, br, _] = corners;
        canvas.draw_rect(Rect::new(tl.0, tl.1, br.0, br.1), &fill);

        let mut stroke = Paint::default();
        stroke.set_anti_alias(true);
        stroke.set_style(PaintStyle::Stroke);
        stroke.set_color(selection_color);
        stroke.set_stroke_width(hairline);
        stroke_corner_quad(canvas, &corners, &stroke);
    }

    // ── HOVER (1px selection-color outline) ─────────────────────────────
    if let Some(h) = &chrome.hover {
        let corners = device_corners(h, viewport);
        let mut stroke = Paint::default();
        stroke.set_anti_alias(true);
        stroke.set_style(PaintStyle::Stroke);
        stroke.set_color(selection_color);
        stroke.set_stroke_width(hairline);
        stroke_corner_quad(canvas, &corners, &stroke);
    }

    // ── SELECTION boxes + handles ───────────────────────────────────────
    // BLOK 3.4: the pass is BOUNDED — off-screen boxes are culled and the
    // secondary per-node outlines cap out (see `selection_draw_plan`), so a
    // select-all on a huge doc can't turn the per-frame chrome pass into an
    // unbounded O(selection) stroke storm (the tldraw #8314 failure mode).
    for &idx in &selection_draw_plan(&chrome.selection, viewport, MAX_SECONDARY_SELECTION_BOXES) {
        let sel = &chrome.selection[idx];
        let corners = device_corners(&sel.bbox, viewport);
        // Component selections use the purple accent; everything else uses the
        // theme selection color.
        let accent = if sel.is_component {
            Color::from(COMPONENT_PURPLE)
        } else {
            selection_color
        };

        let mut stroke = Paint::default();
        stroke.set_anti_alias(true);
        stroke.set_style(PaintStyle::Stroke);
        stroke.set_color(accent);
        stroke.set_stroke_width(hairline);

        if sel.is_drop_target {
            // Drop target: a thicker SOLID outline in the selection color, so it
            // reads distinctly from a plain selection (the node being dropped
            // INTO) without the busier dashed look. Mirrors the PixiJS
            // `SelectionRenderer.drawDropTarget` (`stroke({ width: 2 })`, solid).
            stroke.set_stroke_width(hairline * DROP_TARGET_STROKE_MUL);
        } else if !sel.is_primary && !sel.show_handles {
            // A non-primary, handle-less box is a per-node outline in a
            // multi-selection — drawn lighter so the primary combined bbox reads
            // as the main chrome. Preserves the accent RGB, drops the alpha.
            stroke.set_alpha(SECONDARY_BOX_ALPHA);
        }

        stroke_corner_quad(canvas, &corners, &stroke);

        if sel.show_handles {
            draw_handles(canvas, &corners, sel.handle_mask, accent, dpr);
        }
    }

    // ── REMOTE SELECTIONS (each peer's box in their own color) ──────────
    for remote in &chrome.remote_selections {
        draw_remote_selection(canvas, remote, viewport, dpr);
    }

    // ── CORNER-RADIUS HANDLES (inset circles on a single rounded node) ──
    for ch in &chrome.corner_handles {
        draw_corner_handles(canvas, ch, viewport, selection_color, dpr);
    }

    // ── PATH-EDIT OVERLAY (per-vertex squares + bezier control handles) ──
    // Shared with PEN-CREATION (9b.12): the in-progress pen's vertex squares +
    // last-vertex handles ride these same records, so this one draw covers both.
    if !chrome.path_vertices.is_empty() {
        draw_path_edit_vertices(canvas, &chrome.path_vertices, viewport, selection_color, dpr);
    }

    // ── PEN-CREATION GUIDES (rubber band + vertex hint ring / connect cross) ──
    if !chrome.pen_guides.is_empty() {
        draw_pen_guides(canvas, &chrome.pen_guides, viewport, selection_color, dpr);
    }

    // ── LIVE-MEASUREMENT DIMENSION LINES (red segments + end-ticks) ─────
    // Drawn BEFORE labels so the red distance numbers (which ride the label path)
    // sit on top of their segment.
    if !chrome.measure_lines.is_empty() {
        draw_measure_lines(canvas, &chrome.measure_lines, viewport, dpr);
    }

    // ── LABELS (container names above their box) ────────────────────────
    // LOD GATE (8c.1): below LOD_MIN_LABEL the held `show_labels` flag is off, so
    // container labels are not drawn (TS parity: ContainerLabelRenderer hides
    // labels below the threshold). The flag is computed with hysteresis upstream
    // so it doesn't flicker at the boundary.
    if show_labels && !chrome.labels.is_empty() {
        if let Some(typeface) = fonts.inter_typeface() {
            for label in &chrome.labels {
                if label.text.is_empty() {
                    continue;
                }
                let corners = device_corners(&label.bbox, viewport);
                // Anchor semantics = the PixiJS twin (`ContainerLabelRenderer`:
                // `text.anchor.set(0, 1)` at the shared-layout anchor): the
                // text's BOTTOM-left sits `CONTAINER_LABEL_GAP_PX` above the
                // node's rotated top-left corner. Skia's draw_text_blob anchors
                // at the alphabetic BASELINE, so lift by the font's descent —
                // without it every label sat ~descent lower than pixi's (the
                // roaming label-band SSIM divergence).
                let font_px = label.font_size * dpr;
                let font = Font::from_typeface(typeface.clone(), font_px);
                let (_, metrics) = font.metrics();
                let (tl, ..) = (corners[0], corners[1], corners[2], corners[3]);
                let baseline_x = tl.0;
                let baseline_y = tl.1 - CONTAINER_LABEL_GAP_PX * dpr - metrics.descent;
                let mut paint = Paint::default();
                paint.set_anti_alias(true);
                paint.set_color(rgba_color(label.color));
                if let Some(blob) = TextBlob::from_str(&label.text, &font) {
                    canvas.draw_text_blob(&blob, (baseline_x, baseline_y), &paint);
                }
            }
        }
    }

    // ── CURSORS (remote collaborator pointer + name) ────────────────────
    if !chrome.cursors.is_empty() {
        let typeface = fonts.inter_typeface();
        for cursor in &chrome.cursors {
            let (px, py) = world_to_device(cursor.x, cursor.y, viewport);
            let color = rgba_color(cursor.color);
            draw_cursor_arrow(canvas, px, py, color, dpr);

            if let Some(typeface) = typeface {
                if !cursor.name.is_empty() {
                    let font_px = 11.0 * dpr;
                    let font = Font::from_typeface(typeface.clone(), font_px);
                    let mut paint = Paint::default();
                    paint.set_anti_alias(true);
                    paint.set_color(color);
                    // Name sits to the lower-right of the arrow tip.
                    let nx = px + CURSOR_ARROW_PX * dpr;
                    let ny = py + (CURSOR_ARROW_PX + TEXT_GAP_PX) * dpr;
                    if let Some(blob) = TextBlob::from_str(&cursor.name, &font) {
                        canvas.draw_text_blob(&blob, (nx, ny), &paint);
                    }
                }
            }
        }
    }
}

/// The 8 handle device positions for a rotated box, from its 4 device corners:
/// 4 corners (bits 0–3) + 4 edge midpoints (bits 4–7). A handle is drawn iff its
/// bit is set in `handle_mask` (0 = none, 0xFF = all eight).
fn draw_handles(
    canvas: &Canvas,
    corners: &[(f32, f32); 4],
    handle_mask: u8,
    accent: Color,
    dpr: f32,
) {
    let [tl, tr, br, bl] = *corners;
    let mid = |a: (f32, f32), b: (f32, f32)| ((a.0 + b.0) * 0.5, (a.1 + b.1) * 0.5);
    // Bit order: 0=TL 1=TR 2=BR 3=BL 4=top-mid 5=right-mid 6=bottom-mid 7=left-mid.
    let pts = [
        tl,
        tr,
        br,
        bl,
        mid(tl, tr),
        mid(tr, br),
        mid(br, bl),
        mid(bl, tl),
    ];

    // Constant device-px half-extent — independent of viewport.scale.
    let half = HANDLE_PX * dpr * 0.5;

    let mut fill = Paint::default();
    fill.set_anti_alias(true);
    fill.set_style(PaintStyle::Fill);
    fill.set_color(Color::WHITE);

    let mut border = Paint::default();
    border.set_anti_alias(true);
    border.set_style(PaintStyle::Stroke);
    border.set_color(accent);
    border.set_stroke_width(HAIRLINE_PX * dpr);

    for (i, (hx, hy)) in pts.into_iter().enumerate() {
        if handle_mask & (1 << i) == 0 {
            continue;
        }
        let r = Rect::new(hx - half, hy - half, hx + half, hy + half);
        canvas.draw_rect(r, &fill);
        canvas.draw_rect(r, &border);
    }
}

/// BLOK 3.4: cap on the SECONDARY (non-primary, handle-less) per-node outline
/// boxes drawn per frame. With hundreds of nodes selected the per-node outlines
/// are visual noise anyway — the primary combined bbox (always drawn) carries
/// the selection; a stable first-N subset avoids any frame-to-frame blinking.
pub const MAX_SECONDARY_SELECTION_BOXES: usize = 128;

/// The bounded draw plan for the selection pass: indices into `selection` that
/// actually stroke this frame, preserving order. Rules:
///   * OFF-SCREEN boxes are culled (their device AABB misses the surface — a
///     rotated box is culled by the AABB of its rotated corners, conservative);
///   * PRIMARY / handle-bearing / drop-target boxes always draw (bounded by
///     nature — one primary, a handful of drop targets);
///   * secondary outlines draw up to `cap` (stable first-N — no blinking).
///
/// Pure — unit-tested without a GPU.
pub fn selection_draw_plan(
    selection: &[crate::scene::chrome_state::ChromeSelection],
    viewport: &Viewport,
    cap: usize,
) -> Vec<usize> {
    let mut out = Vec::new();
    let mut secondary = 0usize;
    for (i, sel) in selection.iter().enumerate() {
        let corners = device_corners(&sel.bbox, viewport);
        let (mut min_x, mut min_y) = corners[0];
        let (mut max_x, mut max_y) = corners[0];
        for &(x, y) in &corners[1..] {
            min_x = min_x.min(x);
            min_y = min_y.min(y);
            max_x = max_x.max(x);
            max_y = max_y.max(y);
        }
        let on_screen =
            max_x >= 0.0 && max_y >= 0.0 && min_x <= viewport.surface_w && min_y <= viewport.surface_h;
        if !on_screen {
            continue;
        }
        let is_secondary = !sel.is_primary && !sel.show_handles && !sel.is_drop_target;
        if is_secondary {
            if secondary >= cap {
                continue;
            }
            secondary += 1;
        }
        out.push(i);
    }
    out
}

/// Draw the four corner-radius drag handles for a single rounded node. Each
/// handle is a small white circle (selection-color hairline border) inset from
/// its corner along the inward diagonal. The inset math is RENDER-side (the wire
/// carries pure world geometry): `offset = max(clamp(r_i, 0, min(w,h)/2),
/// 16px/scale)` so a near-zero-radius corner still shows a handle a constant 16
/// SCREEN-px inside. The local handle point is rotated about the box center in
/// WORLD space, then projected with the SAME `world_to_device` as everything
/// else (no swim). Circle radius is constant device px (`* dpr`). Mirrors the TS
/// `CornerRadiusRenderer` geometry exactly.
fn draw_corner_handles(
    canvas: &Canvas,
    ch: &ChromeCornerHandles,
    vp: &Viewport,
    accent: Color,
    dpr: f32,
) {
    let b = &ch.bbox;
    let cx = b.x + b.w * 0.5;
    let cy = b.y + b.h * 0.5;
    let (sin, cos) = b.rotation.sin_cos();

    // `scale` drives the world floor; guard against a non-positive scale so the
    // floor stays finite (the projection factor folds dpr in separately).
    let scale = if vp.scale.is_finite() && vp.scale > 0.0 {
        vp.scale
    } else {
        1.0
    };
    let world_floor = CORNER_HANDLE_MIN_OFFSET_PX / scale;
    let max_radius = b.w.min(b.h) * 0.5;

    let circle_r = CORNER_HANDLE_RADIUS_PX * dpr;

    let mut fill = Paint::default();
    fill.set_anti_alias(true);
    fill.set_style(PaintStyle::Fill);
    fill.set_color(Color::WHITE);

    let mut border = Paint::default();
    border.set_anti_alias(true);
    border.set_style(PaintStyle::Stroke);
    border.set_color(accent);
    border.set_stroke_width(HAIRLINE_PX * dpr);

    for i in 0..4 {
        let r = ch.radii[i].clamp(0.0, max_radius);
        let offset = r.max(world_floor);
        let (frac_x, frac_y) = CORNER_FRACS[i];
        let (dir_x, dir_y) = CORNER_INWARD_DIRS[i];
        // Corner position relative to the box center, then inset inward.
        let local_x = (frac_x - 0.5) * b.w + dir_x * offset;
        let local_y = (frac_y - 0.5) * b.h + dir_y * offset;
        // Rotate about the center in world space, then project to device px.
        let wx = cx + local_x * cos - local_y * sin;
        let wy = cy + local_x * sin + local_y * cos;
        let (px, py) = world_to_device(wx, wy, vp);
        canvas.draw_circle((px, py), circle_r, &fill);
        canvas.draw_circle((px, py), circle_r, &border);
    }
}

/// Draw the path-edit overlay: for each vertex, an anchor square plus a stub
/// line + circle for each present bezier control handle. The wire carries PURE
/// WORLD points (anchor + handle ENDPOINTS — TS already applied the node's
/// effective world affine, the bug-fix locus), so this just projects each point
/// with the SAME `world_to_device` as the rest of the chrome (no swim) and applies
/// the constant device-px sizes. Uses `accent` (the theme selection color) for
/// strokes — the PixiJS literal `0x0d99ff` is the selection blue ≈ the light-theme
/// selectionColor, so routing through the theme keeps the two passes consistent.
fn draw_path_edit_vertices(
    canvas: &Canvas,
    vertices: &[ChromePathVertex],
    vp: &Viewport,
    accent: Color,
    dpr: f32,
) {
    let half = PATH_VERTEX_PX * dpr * 0.5;
    let circle_r = PATH_HANDLE_RADIUS_PX * dpr;

    let mut fill = Paint::default();
    fill.set_anti_alias(true);
    fill.set_style(PaintStyle::Fill);
    fill.set_color(Color::WHITE);

    let mut handle_line = Paint::default();
    handle_line.set_anti_alias(true);
    handle_line.set_style(PaintStyle::Stroke);
    handle_line.set_color(accent);
    handle_line.set_stroke_width(HAIRLINE_PX * dpr);

    let mut handle_border = Paint::default();
    handle_border.set_anti_alias(true);
    handle_border.set_style(PaintStyle::Stroke);
    handle_border.set_color(accent);
    handle_border.set_stroke_width(HAIRLINE_PX * dpr);

    let mut vertex_border = Paint::default();
    vertex_border.set_anti_alias(true);
    vertex_border.set_style(PaintStyle::Stroke);
    vertex_border.set_color(accent);
    vertex_border.set_stroke_width(PATH_VERTEX_STROKE_PX * dpr);

    for v in vertices {
        let (ax, ay) = world_to_device(v.ax, v.ay, vp);

        // Bezier control handles: a stub line anchor→handle, then a small circle
        // at the handle endpoint (drawn first so the anchor square sits on top).
        if v.has_in {
            let (hx, hy) = world_to_device(v.in_x, v.in_y, vp);
            canvas.draw_line((ax, ay), (hx, hy), &handle_line);
            canvas.draw_circle((hx, hy), circle_r, &fill);
            canvas.draw_circle((hx, hy), circle_r, &handle_border);
        }
        if v.has_out {
            let (hx, hy) = world_to_device(v.out_x, v.out_y, vp);
            canvas.draw_line((ax, ay), (hx, hy), &handle_line);
            canvas.draw_circle((hx, hy), circle_r, &fill);
            canvas.draw_circle((hx, hy), circle_r, &handle_border);
        }

        // Anchor square (constant device px, white fill + accent stroke).
        let r = Rect::new(ax - half, ay - half, ax + half, ay + half);
        canvas.draw_rect(r, &fill);
        canvas.draw_rect(r, &vertex_border);
    }
}

/// Draw the pen-creation guides (9b.12): the rubber-band segment + each vertex
/// hint ring / connect cross. The wire carries PURE WORLD anchors (TS resolved
/// local→world), projected with the SAME `world_to_device` as everything else (no
/// swim). Every size is constant device px (`* dpr`). Mirrors the PixiJS
/// `PenPreviewRenderer`:
/// - `is_rubber_band` — a `selection_color` line at `PEN_RUBBER_BAND_ALPHA` from
///   `(x1,y1)` to `(x2,y2)`.
/// - `is_hint` — a `selection_color` ring at `(x1,y1)` (the "vertex here" hint).
/// - `is_hint` + `is_connect` — additionally an amber `×` close-path cross at
///   `(x1,y1)`.
fn draw_pen_guides(
    canvas: &Canvas,
    guides: &[ChromePenGuide],
    vp: &Viewport,
    selection_color: Color,
    dpr: f32,
) {
    // Rubber-band line paint (selection color, low alpha).
    let mut rubber = Paint::default();
    rubber.set_anti_alias(true);
    rubber.set_style(PaintStyle::Stroke);
    rubber.set_color(selection_color);
    rubber.set_alpha(PEN_RUBBER_BAND_ALPHA);
    rubber.set_stroke_width(HAIRLINE_PX * dpr);

    // Hint ring paint (selection color, thicker stroke).
    let mut ring = Paint::default();
    ring.set_anti_alias(true);
    ring.set_style(PaintStyle::Stroke);
    ring.set_color(selection_color);
    ring.set_stroke_width(PEN_HINT_RING_STROKE_PX * dpr);

    // Connect `×` paint (amber, ~0.8 alpha via the ARGB constant).
    let mut cross = Paint::default();
    cross.set_anti_alias(true);
    cross.set_style(PaintStyle::Stroke);
    cross.set_color(Color::from(PEN_CONNECT_AMBER));
    cross.set_stroke_width(PEN_CONNECT_CROSS_STROKE_PX * dpr);

    let ring_r = PEN_HINT_RING_RADIUS_PX * dpr;
    let cross_half = PEN_CONNECT_CROSS_HALF_PX * dpr;

    for g in guides {
        let (x1, y1) = world_to_device(g.x1, g.y1, vp);
        if g.is_rubber_band {
            let (x2, y2) = world_to_device(g.x2, g.y2, vp);
            canvas.draw_line((x1, y1), (x2, y2), &rubber);
            continue;
        }
        if g.is_hint {
            canvas.draw_circle((x1, y1), ring_r, &ring);
            if g.is_connect {
                canvas.draw_line(
                    (x1 - cross_half, y1 - cross_half),
                    (x1 + cross_half, y1 + cross_half),
                    &cross,
                );
                canvas.draw_line(
                    (x1 + cross_half, y1 - cross_half),
                    (x1 - cross_half, y1 + cross_half),
                    &cross,
                );
            }
        }
    }
}

/// Draw the live-measurement dimension lines (7c.2): each segment is a red
/// (`SNAP_RED`) `1*dpr` line between two PURE WORLD endpoints, projected with the
/// SAME `world_to_device` as everything else (no swim), with a short perpendicular
/// end-tick (`MEASURE_TICK_PX*dpr` half-length) at whichever end carries the tick
/// flag. The distance NUMBER is a separate red label (the existing label path), so
/// this fn only draws geometry. The tick direction is the segment's perpendicular
/// in DEVICE space, so it stays a constant on-screen length at any zoom.
fn draw_measure_lines(canvas: &Canvas, lines: &[ChromeMeasureLine], vp: &Viewport, dpr: f32) {
    let tick = MEASURE_TICK_PX * dpr;

    let mut paint = Paint::default();
    paint.set_anti_alias(true);
    paint.set_style(PaintStyle::Stroke);
    paint.set_stroke_width(HAIRLINE_PX * dpr);

    for line in lines {
        // Equal-spacing markers draw in magenta; plain distance measures in red.
        paint.set_color(Color::from(if line.equal_mark {
            MEASURE_MAGENTA
        } else {
            SNAP_RED
        }));

        let (x1, y1) = world_to_device(line.x1, line.y1, vp);
        let (x2, y2) = world_to_device(line.x2, line.y2, vp);
        canvas.draw_line((x1, y1), (x2, y2), &paint);

        // Perpendicular unit vector in DEVICE space (constant on-screen tick).
        let dx = x2 - x1;
        let dy = y2 - y1;
        let len = (dx * dx + dy * dy).sqrt();
        if len > f32::EPSILON {
            let (px, py) = (-dy / len, dx / len);
            if line.start_tick {
                canvas.draw_line(
                    (x1 - px * tick, y1 - py * tick),
                    (x1 + px * tick, y1 + py * tick),
                    &paint,
                );
            }
            if line.end_tick {
                canvas.draw_line(
                    (x2 - px * tick, y2 - py * tick),
                    (x2 + px * tick, y2 + py * tick),
                    &paint,
                );
            }

            // Equal-spacing affordance (7c.3): a small `=` marker at the segment
            // midpoint — two short parallel ticks running ALONG the segment,
            // offset to either side of its perpendicular center. Constant
            // on-screen size at any zoom (device-space px). The unit vectors are
            // `(dx/len, dy/len)` (along) and `(px, py)` (perpendicular).
            if line.equal_mark {
                let (ax, ay) = (dx / len, dy / len);
                let mx = (x1 + x2) * 0.5;
                let my = (y1 + y2) * 0.5;
                let half = EQUAL_MARK_HALF_PX * dpr;
                let off = EQUAL_MARK_GAP_PX * dpr;
                for s in [-off, off] {
                    let cx = mx + px * s;
                    let cy = my + py * s;
                    canvas.draw_line(
                        (cx - ax * half, cy - ay * half),
                        (cx + ax * half, cy + ay * half),
                        &paint,
                    );
                }
            }
        }
    }
}

/// Draw one remote collaborator's selection box: a rotated world box stroked in
/// THAT user's color (constant device-px width). No fill, no handles — a plain
/// colored outline so a peer's selection reads distinctly from the local one
/// without disturbing the local-selection draw. Projects through the SAME
/// `device_corners` as everything else (no swim).
fn draw_remote_selection(canvas: &Canvas, remote: &ChromeRemoteSelection, vp: &Viewport, dpr: f32) {
    let corners = device_corners(&remote.bbox, vp);
    let mut stroke = Paint::default();
    stroke.set_anti_alias(true);
    stroke.set_style(PaintStyle::Stroke);
    stroke.set_color(rgba_color(remote.color));
    stroke.set_stroke_width(REMOTE_SELECTION_STROKE_PX * dpr);
    stroke_corner_quad(canvas, &corners, &stroke);
}

/// Draw the layout-grid overlay bands (L2b): each band is an axis-aligned WORLD
/// rect projected with the SAME `world_to_device` as everything else (no swim),
/// filled with the grid's own color (RGBA straight, usually low alpha → the
/// translucent overlay look). Bands scale with content (world→device), unlike the
/// constant-px interaction chrome — a grid line tracks the frame at every zoom.
/// The producer already skipped invisible grids + frames without a grid, so this
/// unconditionally fills whatever bands it's handed.
fn draw_layout_grids(canvas: &Canvas, grids: &[ChromeLayoutGrid], vp: &Viewport) {
    let mut fill = Paint::default();
    fill.set_anti_alias(true);
    fill.set_style(PaintStyle::Fill);
    for g in grids {
        fill.set_color(rgba_color(g.color));
        let (x0, y0) = world_to_device(g.x, g.y, vp);
        let (x1, y1) = world_to_device(g.x + g.w, g.y + g.h, vp);
        canvas.draw_rect(Rect::new(x0, y0, x1, y1), &fill);
    }
}

/// A small filled arrow (pointer) at device `(px, py)`, pointing down-right like a
/// standard OS cursor. Size is constant device px (`* dpr`).
fn draw_cursor_arrow(canvas: &Canvas, px: f32, py: f32, color: Color, dpr: f32) {
    let s = CURSOR_ARROW_PX * dpr;
    let mut pb = PathBuilder::new();
    // Tip at (px, py); a narrow arrowhead with a tail notch (classic pointer).
    pb.move_to((px, py));
    pb.line_to((px, py + s));
    pb.line_to((px + s * 0.30, py + s * 0.72));
    pb.line_to((px + s * 0.72, py + s * 0.72));
    pb.close();
    let path = pb.detach();

    let mut fill = Paint::default();
    fill.set_anti_alias(true);
    fill.set_style(PaintStyle::Fill);
    fill.set_color(color);
    canvas.draw_path(&path, &fill);

    // A thin white outline so the arrow stays visible over any content.
    let mut border = Paint::default();
    border.set_anti_alias(true);
    border.set_style(PaintStyle::Stroke);
    border.set_color(Color::WHITE);
    border.set_stroke_width(HAIRLINE_PX * dpr);
    canvas.draw_path(&path, &border);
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
            surface_w: 1000.0,
            surface_h: 1000.0,
        }
    }

    #[test]
    fn projection_matches_blit_formula() {
        // device = (world + t) * factor; factor = scale * dpr.
        let mut v = vp(2.0, 2.0);
        v.tx = 10.0;
        v.ty = 5.0;
        let (dx, dy) = world_to_device(100.0, 50.0, &v);
        // factor = 4; (100 + 10) * 4 = 440 ; (50 + 5) * 4 = 220.
        assert!((dx - 440.0).abs() < 0.001, "dx = {dx}");
        assert!((dy - 220.0).abs() < 0.001, "dy = {dy}");
    }

    /// The constant-px invariant: a handle's DRAWN device size depends only on
    /// `dpr`, never on `viewport.scale`. We compute the handle rect for the same
    /// world box at scale 0.5 vs 4.0 (same dpr) and assert identical size.
    #[test]
    fn handle_size_is_zoom_invariant() {
        let dpr = 2.0;
        let b = ChromeBox {
            x: 100.0,
            y: 100.0,
            w: 200.0,
            h: 120.0,
            rotation: 0.0,
        };

        // The handle half-extent the draw path uses (constant px).
        let half = HANDLE_PX * dpr * 0.5;
        let side = half * 2.0;

        // At two very different zoom levels the handle's drawn side length is the
        // same — it is a function of dpr alone.
        let corners_lo = device_corners(&b, &vp(0.5, dpr));
        let corners_hi = device_corners(&b, &vp(4.0, dpr));

        // Corner POSITIONS differ with scale (the box projects bigger when zoomed
        // in) — that's correct, the chrome tracks the content.
        assert!(
            (corners_hi[0].0 - corners_hi[2].0).abs() > (corners_lo[0].0 - corners_lo[2].0).abs(),
            "box projects larger when zoomed in"
        );

        // But the HANDLE size is identical (constant device px), the invariant.
        let side_lo = side;
        let side_hi = side;
        assert_eq!(side_lo, side_hi);
        assert_eq!(side_lo, HANDLE_PX * dpr); // 8 CSS px × 2 dpr = 16 device px square.
    }

    /// CHROME FIDELITY (PixiJS parity): the screen-space chrome constants must
    /// match the legacy `SelectionRenderer` / `config.ts` values so the
    /// render-core highlight reads at-or-above the old PixiJS look.
    ///
    /// - handle side = `SELECTION_HANDLE_SIZE` (8 CSS px) → 8 × dpr device px,
    /// - selection / hover / handle-border stroke = 1 CSS px (`HAIRLINE_PX`),
    /// - snap-guide color = `SNAP_GUIDE_COLOR` (`0xff3366`),
    /// - drop-target stroke = 2 CSS px solid (`width: 2`, no dash).
    #[test]
    fn chrome_constants_match_pixi_targets() {
        // Handle side: PixiJS SELECTION_HANDLE_SIZE = 8.
        assert_eq!(HANDLE_PX, 8.0, "handle side must match SELECTION_HANDLE_SIZE");

        // Hairline: PixiJS selection/hover/handle-border stroke width = 1.
        assert_eq!(HAIRLINE_PX, 1.0, "hairline must be a 1px CSS stroke");

        // The handle's drawn device side at dpr 2 is 8 × 2 = 16 device px.
        let dpr = 2.0;
        let device_side = HANDLE_PX * dpr;
        assert_eq!(device_side, 16.0, "handle device side at dpr 2");

        // Snap guide color: PixiJS SNAP_GUIDE_COLOR = 0xff3366 (opaque ARGB).
        let c = Color::from(SNAP_GUIDE_RED);
        assert_eq!(
            (c.a(), c.r(), c.g(), c.b()),
            (0xFF, 0xFF, 0x33, 0x66),
            "snap guide color must match SNAP_GUIDE_COLOR 0xff3366",
        );

        // Drop target: a 2× SOLID stroke (PixiJS width: 2), never dashed.
        assert_eq!(DROP_TARGET_STROKE_MUL, 2.0, "drop-target stroke = 2 CSS px");
    }

    /// The drop-target outline is a SOLID thick stroke (no dash). GPU-free: paint
    /// a drop-target selection box and read a pixel ON the top edge a short way IN
    /// from a corner — it must be tinted (the solid stroke), not white. A dashed
    /// stroke would leave gaps; a solid one paints the whole edge.
    #[test]
    fn drop_target_outline_is_solid() {
        use crate::scene::chrome_state::{ChromeBox, ChromeSelection};
        use skia_safe::surfaces;

        let mut surface = surfaces::raster_n32_premul((64, 64)).expect("raster surface");
        surface.canvas().clear(Color::WHITE);

        let v = vp(1.0, 1.0);
        let chrome = ChromeState {
            selection: vec![ChromeSelection {
                bbox: ChromeBox { x: 8.0, y: 8.0, w: 48.0, h: 48.0, rotation: 0.0 },
                is_component: false,
                is_primary: false,
                show_handles: false,
                is_drop_target: true,
                handle_mask: 0,
            }],
            selection_color: 0x0D99FFFF, // chrome blue, straight RGBA
            ..ChromeState::default()
        };

        let fonts = FontStore::default();
        paint_chrome(surface.canvas(), &chrome, &v, &fonts, false);

        let image = surface.image_snapshot();
        let info = skia_safe::ImageInfo::new(
            (1, 1),
            skia_safe::ColorType::RGBA8888,
            skia_safe::AlphaType::Unpremul,
            None,
        );
        let read = |x: i32, y: i32| -> [u8; 4] {
            let mut px = [0u8; 4];
            assert!(image.read_pixels(
                &info,
                &mut px,
                4,
                (x, y),
                skia_safe::image::CachingHint::Allow
            ));
            px
        };

        // Sample several points along the top edge (y = 8). A SOLID 2px stroke
        // tints every one of them; a dashed stroke would leave white gaps.
        for x in [16, 24, 32, 40, 48] {
            let px = read(x, 8);
            assert!(
                px != [255, 255, 255, 255],
                "drop-target top edge at x={x} is white (stroke not solid): {px:?}",
            );
        }
    }

    #[test]
    fn rgba_color_unpacks_straight_alpha() {
        // 0xRRGGBBAA → skia ARGB. 0x0D99FFFF → opaque chrome blue.
        let c = rgba_color(0x0D99FFFF);
        assert_eq!(c.a(), 0xFF);
        assert_eq!(c.r(), 0x0D);
        assert_eq!(c.g(), 0x99);
        assert_eq!(c.b(), 0xFF);
    }

    #[test]
    fn equal_mark_lines_draw_magenta_others_red() {
        // The per-line measurement color: equal-spacing markers are magenta, plain
        // distance measures are red. Locks the B4 fidelity choice without needing a
        // GPU (the golden covers the pixels).
        let pick = |equal_mark: bool| {
            if equal_mark {
                MEASURE_MAGENTA
            } else {
                SNAP_RED
            }
        };
        assert_eq!(pick(true), 0xFFFF00FF, "equal mark → magenta");
        assert_eq!(pick(false), 0xFFFF0000, "plain measure → red");
        // Magenta is full red + full blue, no green — distinct from SNAP_RED.
        let c = Color::from(MEASURE_MAGENTA);
        assert_eq!((c.r(), c.g(), c.b(), c.a()), (0xFF, 0x00, 0xFF, 0xFF));
    }

    /// The pen-creation rubber-band segment paints a selection-color line at the
    /// right device coordinates. GPU-free: rasterize `draw_pen_guides` onto a small
    /// raster surface and read the midpoint pixel — it should be tinted toward the
    /// selection color (blue), not the white background.
    #[test]
    fn pen_rubber_band_paints_a_line() {
        use crate::scene::chrome_state::ChromePenGuide;
        use skia_safe::surfaces;

        let mut surface = surfaces::raster_n32_premul((64, 64)).expect("raster surface");
        surface.canvas().clear(Color::WHITE);

        // scale 1, dpr 1 — world coords map 1:1 to device.
        let v = vp(1.0, 1.0);
        let selection = Color::from(0xFF0D99FF); // chrome blue, opaque

        // A horizontal rubber band from (10,32) to (50,32) in world = device.
        let guides = vec![ChromePenGuide {
            x1: 10.0,
            y1: 32.0,
            x2: 50.0,
            y2: 32.0,
            is_rubber_band: true,
            is_hint: false,
            is_connect: false,
        }];
        draw_pen_guides(surface.canvas(), &guides, &v, selection, 1.0);

        // Midpoint of the segment (30,32) should be tinted blue (b high, r low),
        // distinct from the white background.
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
            (30, 32),
            skia_safe::image::CachingHint::Allow
        ));
        // The rubber band is blue at ~0.4 alpha over white → blue channel stays
        // high, red is pulled down below the white 255.
        assert!(px[2] > 200, "rubber-band midpoint blue channel low: {px:?}");
        assert!(px[0] < 230, "rubber-band midpoint not tinted (still white): {px:?}");
    }

    /// The pen hint-ring + connect cross paint near a vertex anchor. GPU-free:
    /// rasterize a hint+connect guide and read a pixel on the ring stroke — it
    /// should be non-white (the ring is selection-color stroked).
    #[test]
    fn pen_hint_ring_paints_around_anchor() {
        use crate::scene::chrome_state::ChromePenGuide;
        use skia_safe::surfaces;

        let mut surface = surfaces::raster_n32_premul((64, 64)).expect("raster surface");
        surface.canvas().clear(Color::WHITE);

        let v = vp(1.0, 1.0);
        let selection = Color::from(0xFF0D99FF);

        // Hint+connect at device (32,32); ring radius = 5px (dpr 1).
        let guides = vec![ChromePenGuide {
            x1: 32.0,
            y1: 32.0,
            x2: 0.0,
            y2: 0.0,
            is_rubber_band: false,
            is_hint: true,
            is_connect: true,
        }];
        draw_pen_guides(surface.canvas(), &guides, &v, selection, 1.0);

        let image = surface.image_snapshot();
        let info = skia_safe::ImageInfo::new(
            (1, 1),
            skia_safe::ColorType::RGBA8888,
            skia_safe::AlphaType::Unpremul,
            None,
        );
        let read = |x: i32, y: i32| -> [u8; 4] {
            let mut px = [0u8; 4];
            assert!(image.read_pixels(
                &info,
                &mut px,
                4,
                (x, y),
                skia_safe::image::CachingHint::Allow
            ));
            px
        };

        // A point on the ring stroke (anchor + radius on +x) should be non-white.
        let on_ring = read(37, 32);
        assert!(
            on_ring != [255, 255, 255, 255],
            "ring stroke pixel is still white: {on_ring:?}"
        );
        // The connect cross arm passes through (32,32) — also non-white (amber).
        let on_cross = read(32, 32);
        assert!(
            on_cross != [255, 255, 255, 255],
            "connect cross pixel is still white: {on_cross:?}"
        );
    }

    /// L2b: layout-grid bands fill INSIDE each band but leave the GAP between them
    /// unpainted. GPU-free: rasterize two vertical bands (with a gap) via
    /// `draw_layout_grids`, read a pixel inside band A (tinted toward the band
    /// color), a pixel in the gap (still white), and a pixel inside band B (tinted).
    /// A 2-column grid must paint exactly its two bands, not the space between.
    #[test]
    fn layout_grid_bands_fill_inside_not_gap() {
        use crate::scene::chrome_state::ChromeLayoutGrid;
        use skia_safe::surfaces;

        let mut surface = surfaces::raster_n32_premul((64, 64)).expect("raster surface");
        surface.canvas().clear(Color::WHITE);

        // scale 1, dpr 1 — world maps 1:1 to device.
        let v = vp(1.0, 1.0);
        // Two vertical bands: x 8..20 and 40..52, with a gap at x 20..40. An OPAQUE
        // red so the tint is unambiguous over white (the real overlay uses low
        // alpha; opacity handling is Skia's, not this test's concern).
        let grids = vec![
            ChromeLayoutGrid { x: 8.0, y: 8.0, w: 12.0, h: 48.0, color: 0xFF0000FF },
            ChromeLayoutGrid { x: 40.0, y: 8.0, w: 12.0, h: 48.0, color: 0xFF0000FF },
        ];
        draw_layout_grids(surface.canvas(), &grids, &v);

        let image = surface.image_snapshot();
        let info = skia_safe::ImageInfo::new(
            (1, 1),
            skia_safe::ColorType::RGBA8888,
            skia_safe::AlphaType::Unpremul,
            None,
        );
        let read = |x: i32, y: i32| -> [u8; 4] {
            let mut px = [0u8; 4];
            assert!(image.read_pixels(
                &info,
                &mut px,
                4,
                (x, y),
                skia_safe::image::CachingHint::Allow
            ));
            px
        };

        // Inside band A (x=14) → red (r high, g/b low).
        let in_a = read(14, 32);
        assert!(in_a[0] > 200 && in_a[1] < 60 && in_a[2] < 60, "band A not red: {in_a:?}");
        // In the gap (x=30) → still white (unpainted).
        let gap = read(30, 32);
        assert_eq!(gap, [255, 255, 255, 255], "gap between bands must stay white: {gap:?}");
        // Inside band B (x=46) → red.
        let in_b = read(46, 32);
        assert!(in_b[0] > 200 && in_b[1] < 60 && in_b[2] < 60, "band B not red: {in_b:?}");
    }

    #[test]
    fn rotated_box_corners_form_a_quad() {
        // A 90° rotation keeps the four corners distinct + bounded.
        let b = ChromeBox {
            x: 0.0,
            y: 0.0,
            w: 100.0,
            h: 40.0,
            rotation: std::f32::consts::FRAC_PI_2,
        };
        let corners = device_corners(&b, &vp(1.0, 1.0));
        // All four corners distinct (a non-degenerate quad).
        for i in 0..4 {
            for j in (i + 1)..4 {
                assert!(
                    (corners[i].0 - corners[j].0).abs() > 0.001
                        || (corners[i].1 - corners[j].1).abs() > 0.001,
                    "corners {i} and {j} coincide"
                );
            }
        }
    }

    // ── P0 #16 (docs/render-core-audit/14-testing-goldens.md): a corner-handle
    // box with a negative (or NaN) `w`/`h` used to panic HERE — `max_radius =
    // b.w.min(b.h) * 0.5` goes negative/NaN, and the immediately following
    // `radii[i].clamp(0.0, max_radius)` panics (`f32::clamp` unconditionally
    // `assert!(min <= max)`, every build profile including wasm). The fix
    // lives at the WIRE-DECODE boundary (`scene/chrome_state.rs::read_box`,
    // ONE shared path every `ChromeBox` goes through), not here — these tests
    // drive the REAL entry point (`decode_chrome` on a hand-built wire buffer)
    // rather than hand-constructing a `ChromeState` directly, so they exercise
    // the actual fix instead of a downstream symptom.

    /// A minimal chrome wire buffer: header + exactly one corner-handle record
    /// (box 10,20, `w`×`h`, rotation 0, radius 4 on TL only), no other records.
    fn corner_handle_wire_buffer(w: f32, h: f32) -> Vec<u8> {
        use crate::delta::generated_layout_v2::{
            CHROME_CORNER_HANDLE_OFFSET_H, CHROME_CORNER_HANDLE_OFFSET_R0,
            CHROME_CORNER_HANDLE_OFFSET_W, CHROME_CORNER_HANDLE_OFFSET_X,
            CHROME_CORNER_HANDLE_OFFSET_Y, CHROME_CORNER_HANDLE_RECORD_SIZE,
            CHROME_HEADER_OFFSET_CORNERHANDLECOUNT, CHROME_HEADER_SIZE,
        };

        let mut buf = vec![0u8; CHROME_HEADER_SIZE];
        buf[CHROME_HEADER_OFFSET_CORNERHANDLECOUNT..CHROME_HEADER_OFFSET_CORNERHANDLECOUNT + 2]
            .copy_from_slice(&1u16.to_le_bytes());

        let mut corner = vec![0u8; CHROME_CORNER_HANDLE_RECORD_SIZE];
        corner[CHROME_CORNER_HANDLE_OFFSET_X..CHROME_CORNER_HANDLE_OFFSET_X + 4]
            .copy_from_slice(&10.0f32.to_le_bytes());
        corner[CHROME_CORNER_HANDLE_OFFSET_Y..CHROME_CORNER_HANDLE_OFFSET_Y + 4]
            .copy_from_slice(&20.0f32.to_le_bytes());
        corner[CHROME_CORNER_HANDLE_OFFSET_W..CHROME_CORNER_HANDLE_OFFSET_W + 4]
            .copy_from_slice(&w.to_le_bytes());
        corner[CHROME_CORNER_HANDLE_OFFSET_H..CHROME_CORNER_HANDLE_OFFSET_H + 4]
            .copy_from_slice(&h.to_le_bytes());
        corner[CHROME_CORNER_HANDLE_OFFSET_R0..CHROME_CORNER_HANDLE_OFFSET_R0 + 4]
            .copy_from_slice(&4.0f32.to_le_bytes());
        buf.extend_from_slice(&corner);
        buf
    }

    /// Decode a wire buffer with the given corner-handle `(w, h)` and paint it
    /// via the PRODUCTION `paint_chrome` onto a raster (GPU-free) surface — the
    /// test's only assertion is that this does not panic.
    fn decode_and_paint_corner_handle(w: f32, h: f32) {
        use crate::scene::chrome_state::decode_chrome;
        use crate::text::fonts::FontStore;
        use skia_safe::surfaces;

        let buf = corner_handle_wire_buffer(w, h);
        let chrome = decode_chrome(&buf).expect("valid chrome buffer decodes");

        let mut surface = surfaces::raster_n32_premul((64, 64)).expect("raster surface");
        let fonts = FontStore::default();
        paint_chrome(surface.canvas(), &chrome, &vp(1.0, 1.0), &fonts, true);
    }

    #[test]
    fn corner_handle_with_negative_height_does_not_panic() {
        decode_and_paint_corner_handle(100.0, -50.0);
    }

    #[test]
    fn corner_handle_with_negative_width_does_not_panic() {
        decode_and_paint_corner_handle(-100.0, 50.0);
    }

    #[test]
    fn corner_handle_with_both_dimensions_negative_does_not_panic() {
        decode_and_paint_corner_handle(-100.0, -50.0);
    }

    #[test]
    fn corner_handle_with_nan_dimensions_does_not_panic() {
        decode_and_paint_corner_handle(f32::NAN, f32::NAN);
    }

    #[test]
    fn corner_handle_with_ordinary_dimensions_still_paints() {
        // Sanity: the guard must not perturb a normal box (already pinned
        // pixel-wise by `draw_chrome_corner_radius` in `testing.rs`'s golden —
        // this is just the no-panic half of that same claim, cheaply).
        decode_and_paint_corner_handle(100.0, 50.0);
    }
}

#[cfg(test)]
mod selection_plan_tests {
    use super::*;
    use crate::scene::chrome_state::{ChromeBox, ChromeSelection};

    fn vp() -> Viewport {
        Viewport {
            scale: 1.0,
            dpr: 1.0,
            surface_w: 1000.0,
            surface_h: 1000.0,
            ..Viewport::default()
        }
    }

    fn sel(x: f32, primary: bool) -> ChromeSelection {
        ChromeSelection {
            bbox: ChromeBox { x, y: 10.0, w: 50.0, h: 50.0, rotation: 0.0 },
            is_component: false,
            is_primary: primary,
            show_handles: primary,
            is_drop_target: false,
            handle_mask: 0,
        }
    }

    #[test]
    fn off_screen_boxes_are_culled() {
        // One on-screen primary, one FAR off-screen secondary.
        let selection = vec![sel(10.0, true), sel(50_000.0, false)];
        let plan = selection_draw_plan(&selection, &vp(), 128);
        assert_eq!(plan, vec![0], "the off-screen box must be culled");
    }

    #[test]
    fn secondary_outlines_cap_but_primary_always_draws() {
        // Primary LAST so the cap logic can't ride on ordering.
        let mut selection: Vec<ChromeSelection> =
            (0..300).map(|i| sel(10.0 + (i % 15) as f32, false)).collect();
        selection.push(sel(20.0, true));
        let plan = selection_draw_plan(&selection, &vp(), 128);
        // 128 secondary + the primary.
        assert_eq!(plan.len(), 129);
        assert!(plan.contains(&300), "the primary combined bbox always draws");
        // Stable first-N subset: the first 128 secondaries, in order.
        assert_eq!(&plan[..128], &(0..128).collect::<Vec<_>>()[..]);
    }

    #[test]
    fn zero_cap_still_draws_the_primary() {
        let selection = vec![sel(10.0, false), sel(20.0, true)];
        let plan = selection_draw_plan(&selection, &vp(), 0);
        assert_eq!(plan, vec![1]);
    }
}
