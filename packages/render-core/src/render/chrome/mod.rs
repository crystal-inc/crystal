//! PRODUCTION screen-space chrome pass (7a.3).
//!
//! Draws the editing CHROME — selection boxes + transform handles, snap guides,
//! marquee, hover outline, container labels, remote cursors — from the decoded
//! `ChromeState` (7a.2), in SCREEN space, AFTER the content tile blit
//! (world→device projection + constant-device-px handles).
//!
//! THE INTERACTION-CHROME INVARIANT: every interaction stroke width, handle size,
//! and label/cursor font is `* dpr` (device px), NEVER `* scale`, so it stays crisp
//! and constant-size at any zoom. Persistent Component Set wrappers and layout
//! grids intentionally scale with their world geometry. All world geometry uses
//! the SAME `Viewport` mapping as `blit_visible` → sync-by-construction.
//!
//! All `ChromeState` colors are wire straight-alpha `0xRRGGBBAA`; the chrome
//! constants here are skia ARGB (`0xAARRGGBB`). `rgba_color` bridges the former,
//! `Color::from` the latter.
//!
//! Split across sibling modules (all device-px math, byte-identical relocation):
//! `consts` (CSS-px sizes + accents), `project` (world→device projection),
//! `selection` (handles + bounded draw plan + remote box), `handles`
//! (corner-radius / path-edit / pen guides), `labels` (container labels + remote
//! cursors), `overlays` (layout grids + measure lines).

mod consts;
mod handles;
mod labels;
mod overlays;
mod project;
mod selection;

#[cfg(test)]
mod tests;

use consts::{
    DROP_TARGET_STROKE_MUL, HAIRLINE_PX, HOVER_STROKE_PX, MARQUEE_FILL_ALPHA, SECONDARY_BOX_ALPHA,
    SNAP_GUIDE_RED,
};
use handles::{draw_corner_handles, draw_path_edit_vertices, draw_pen_guides};
use labels::{draw_cursors, draw_labels};
use overlays::{
    draw_auto_layout_marks, draw_component_set_outlines, draw_layout_grids, draw_measure_lines,
};
use project::{
    append_contour_device_path, contour_device_path, device_corners, stroke_corner_quad,
    world_to_device,
};
use selection::{draw_handles, draw_remote_selection};

// Re-exported for path stability: consumers reach these at
// `crate::render::chrome::{paint_chrome, selection_draw_plan,
// MAX_SECONDARY_SELECTION_BOXES}` exactly as before the folderization.
pub use selection::{MAX_SECONDARY_SELECTION_BOXES, selection_draw_plan};

use crate::render::Viewport;
use crate::render::paints::rgba_color;
use crate::scene::chrome_state::ChromeState;
use crate::text::fonts::FontStore;
use skia_safe::{Canvas, Color, Paint, PaintStyle, Rect};

/// Paint the full chrome over the already-composited content. Interaction sizes
/// are in DEVICE px (`* dpr`) so they stay crisp and constant at any zoom. Draws
/// in back-to-front order: layout grids → snap lines → marquee → hover → selection
/// (+ handles) → remote selections → Auto Layout marks → labels → cursors. Layout-grid bands and
/// persistent Component Set wrappers are world-scaled; interaction affordances
/// are constant device px. A non-finite-or-zero `dpr` is clamped
/// to 1. `show_labels` is the held LOD flag (8c.1): when false (far zoom-out,
/// below `LOD_MIN_LABEL`) the container-label pass is skipped.
pub fn paint_chrome(
    canvas: &Canvas, chrome: &ChromeState, viewport: &Viewport,
    fonts: &FontStore, show_labels: bool,
) {
    paint_chrome_with_strokes(canvas, chrome, viewport, fonts, show_labels,
        crate::render::coverage::draw_strokes);
}

/// Preserve the chrome paint order while the owning renderer chooses how to
/// rasterize prepared stroke batches. Geometry is projected exactly once.
pub(crate) fn paint_chrome_with_strokes(
    canvas: &Canvas, chrome: &ChromeState, viewport: &Viewport,
    fonts: &FontStore, show_labels: bool,
    mut draw_strokes: impl FnMut(&Canvas, &[crate::render::coverage::StrokeBatch]),
) {
    let dpr = if viewport.dpr.is_finite() && viewport.dpr > 0.0 {
        viewport.dpr
    } else {
        1.0
    };
    let hairline = HAIRLINE_PX * dpr;
    let selection_color = rgba_color(chrome.selection_color);
    let component_selection_color = rgba_color(chrome.component_selection_color);

    // ── LAYOUT-GRID OVERLAY BANDS (L2b) ─────────────────────────────────
    // Drawn FIRST — the design-aid grid sits UNDER every other chrome element
    // (snap lines, selection, handles) so it never obscures the interaction
    // chrome. World→device (scales with content), fills each band with the grid's
    // own low-alpha color.
    if !chrome.layout_grids.is_empty() {
        draw_layout_grids(canvas, &chrome.layout_grids, viewport);
    }

    // Persistent Component Set wrapper: above design-aid grids, below every
    // transient interaction affordance so selection always wins visually.
    if !chrome.component_set_outlines.is_empty() {
        draw_component_set_outlines(
            canvas,
            &chrome.component_set_outlines,
            viewport,
            component_selection_color,
        );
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

    // ── HOVER (1.5px selection-color outline, tracing the SHAPE) ────────
    // The wire carries the hovered element's own contour, so this traces a
    // star's arms and a rounded rect's corners rather than boxing them. An
    // element the hit test has no contour for arrives as the four corners of
    // its box and goes through the very same draw.
    if !chrome.hover.is_empty() {
        draw_contour(
            canvas,
            &chrome.hover,
            viewport,
            if chrome.hover_uses_component_accent {
                component_selection_color
            } else {
                selection_color
            },
            dpr,
        );
    }

    // ── SELECTION boxes + handles ───────────────────────────────────────
    // BLOK 3.4: the pass is BOUNDED — off-screen boxes are culled and the
    // Legacy rectangle highlights retain their cap. Member contours are culled
    // to the viewport and batched by accent, without dropping selected shapes.
    let plan = selection_draw_plan(&chrome.selection, viewport, MAX_SECONDARY_SELECTION_BOXES);
    // One path per accent: keep every visible member without thousands of draw
    // calls. Each contour starts its own subpath; shapes never get connected.
    let mut ordinary = skia_safe::PathBuilder::new();
    let mut component = skia_safe::PathBuilder::new();
    for &idx in &plan {
        let sel = &chrome.selection[idx];
        let path = if sel.uses_component_accent {
            &mut component
        } else {
            &mut ordinary
        };
        append_contour_device_path(path, &sel.contour, viewport);
    }
    use crate::render::coverage::StrokeBatch;
    draw_strokes(canvas, &[
        StrokeBatch::new(ordinary.detach(), selection_color, hairline),
        StrokeBatch::new(component.detach(), component_selection_color, hairline),
    ]);
    for &idx in &plan {
        let sel = &chrome.selection[idx];

        // Component-family selections use their transported accent; everything
        // else uses the theme selection color.
        let accent = if sel.uses_component_accent {
            component_selection_color
        } else {
            selection_color
        };

        if !sel.contour.is_empty() {
            continue;
        }
        let corners = device_corners(&sel.bbox, viewport);
        let mut stroke = Paint::default();
        stroke.set_anti_alias(true);
        stroke.set_style(PaintStyle::Stroke);
        stroke.set_color(accent);
        stroke.set_stroke_width(hairline);

        if sel.is_drop_target {
            // Drop target: a thicker SOLID outline in the selection color, so it
            // reads distinctly from a plain selection (the node being dropped
            // INTO) without the busier dashed look.
            stroke.set_stroke_width(hairline * DROP_TARGET_STROKE_MUL);
        } else if !sel.is_primary && !sel.show_handles {
            // A non-primary, handle-less box is a per-node outline in a
            // multi-selection — drawn lighter so the primary, handle-bearing
            // box reads as the main chrome. Preserves the accent RGB, drops the
            // alpha.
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
        draw_path_edit_vertices(
            canvas,
            &chrome.path_vertices,
            viewport,
            selection_color,
            dpr,
        );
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

    draw_auto_layout_marks(canvas, &chrome.auto_layout_marks, viewport, dpr);

    // ── LABELS (names + size badges, on the edge each was placed against) ──
    // LOD GATE (8c.1): below LOD_MIN_LABEL the held `show_labels` flag is off, so
    // container labels are not drawn below the threshold. The flag is computed with hysteresis upstream
    // so it doesn't flicker at the boundary.
    if show_labels && !chrome.labels.is_empty() {
        draw_labels(canvas, chrome, viewport, fonts, dpr);
    }

    // ── CURSORS (remote collaborator pointer + name) ────────────────────
    if !chrome.cursors.is_empty() {
        draw_cursors(canvas, chrome, viewport, fonts, dpr);
    }
}

/// Hover shares contour geometry with selected members, but keeps its own stroke width.
fn draw_contour(
    canvas: &Canvas,
    contour: &[crate::scene::chrome_state::ChromeContourVertex],
    viewport: &Viewport,
    color: Color,
    dpr: f32,
) {
    let path = contour_device_path(contour, viewport);
    draw_contour_path(canvas, &path, color, dpr);
}

fn draw_contour_path(canvas: &Canvas, path: &skia_safe::Path, color: Color, dpr: f32) {
    crate::render::coverage::draw_strokes(canvas, &[
        crate::render::coverage::StrokeBatch::new(path.clone(), color, HOVER_STROKE_PX * dpr),
    ]);
}
