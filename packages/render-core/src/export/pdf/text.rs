//! Text emit (Task 5.4): each laid-out paragraph's positioned glyph runs (from
//! `Paragraph::visit`) are drawn via krilla `draw_glyphs(.., outlined: false)` so the
//! run's font program is SUBSET-EMBEDDED (selectable/searchable via a ToUnicode map),
//! matching the raster `paint_text` placement. A node with no laid-out layout records
//! `text-outlines-deferred`; a `.notdef` glyph records `unconverted-glyphs`; a face
//! that can't be embedded sets `ctx.hard_error` (never a silent outline).

use krilla::geom::Point as KPoint;
use krilla::paint::{Fill as KFill, FillRule as KFillRule};
use krilla::surface::Surface;
use krilla::text::{GlyphId as KGlyphId, KrillaGlyph};

use crate::render::text::{paragraph_text, positioned_runs, text_vertical_offset, PositionedRun};
use crate::scene::modifiers::EffectiveLocal;
use crate::scene::shape::Shape;

use super::effects::text_requires_raster;
use super::paint::build_fill;
use super::report::{DegradationCode, PdfExportError};
use super::walk::with_paint_blend;
use super::EmitCtx;

/// Emit a text node as SUBSET-EMBEDDED font glyphs. For each laid-out paragraph,
/// `Paragraph::visit` yields the positioned runs (glyph ids + positions + the face
/// that shaped them); each run is drawn via krilla `draw_glyphs(.., outlined:
/// false)` so its font program is embedded + subset, and a ToUnicode map is built
/// from the run's text (selectable/searchable). Placement matches the raster
/// `paint_text`: the paragraph's `(x_origin, vertical_align + block_offset)` frame,
/// then each glyph at its own `origin + position`. A node with no available layout
/// records `text-outlines-deferred`; a `.notdef` glyph records `unconverted-glyphs`;
/// a face that can't be embedded sets `ctx.hard_error` (never silent).
pub(super) fn emit_text(
    surface: &mut Surface<'_>,
    ctx: &mut EmitCtx<'_>,
    shape: &Shape,
    eff: &EffectiveLocal,
    id: u32,
) {
    // A failed island must never substitute black or a representative paint.
    if text_requires_raster(shape) {
        return;
    }
    let Some(text) = shape.text.as_ref() else {
        return;
    };
    // Collect the runs while holding the `&mut CachedText` (`visit` needs `&mut`),
    // then release the borrow before touching the embedder / report.
    let runs = {
        let Some(cached) = ctx.text_layouts.layout_mut(id) else {
            ctx.note(DegradationCode::TextOutlinesDeferred, id);
            return;
        };
        let v_offset = text_vertical_offset(Some(text), eff.h, cached.total_height);
        positioned_runs(cached, text, v_offset)
    };

    let shaped: Vec<_> = text.paragraphs.iter().map(paragraph_text).collect();
    let mut any_unconverted = false;
    for run in runs {
        let (Some(span), Some((para_text, _))) = (
            text.paragraphs[run.paragraph].spans.get(run.span),
            shaped.get(run.paragraph),
        ) else {
            continue;
        };
        let Some(fill) = span
            .fills
            .iter()
            .find(|fill| fill.visible && fill.opacity > 0.0)
        else {
            continue;
        };
        let Some(paint) = build_fill(
            fill,
            eff.w,
            eff.h,
            KFillRule::NonZero,
            ctx.report,
            ctx.node_ids.source_id(id),
        ) else {
            continue;
        };
        let kfont = match ctx.embedder.embed(&run.font.typeface()) {
            Ok(font) => font,
            Err(err) => {
                ctx.hard_error = Some(PdfExportError::Unsupported(err.reason()));
                return;
            }
        };
        with_paint_blend(surface, ctx, fill.blend_mode, id, |surface| {
            if draw_embedded_run(surface, &run, kfont, para_text, paint) {
                any_unconverted = true;
            }
        });
    }
    if any_unconverted {
        ctx.note(DegradationCode::UnconvertedGlyphs, id);
    }
}

/// Draw one embedded glyph run at its node-local origin. Each glyph is
/// placed by its own `origin + position` offset (pure-offset model, so no advance
/// accumulation to reason about), and its text range maps into the run's text slice
/// for the ToUnicode map. Returns `true` if any `.notdef` glyph was skipped.
fn draw_embedded_run(
    surface: &mut Surface<'_>,
    run: &PositionedRun,
    kfont: krilla::text::Font,
    para_text: &str,
    fill: KFill,
) -> bool {
    let size = run.font.size();
    if size <= 0.0 || run.glyphs.is_empty() {
        return false;
    }
    let run_start = run.utf8_starts.first().copied().unwrap_or(0) as usize;
    let run_end = run.utf8_starts.last().copied().unwrap_or(run_start as u32) as usize;
    let run_start = run_start.min(para_text.len());
    let run_end = run_end.min(para_text.len()).max(run_start);
    let text_slice = &para_text[run_start..run_end];

    let mut glyphs: Vec<KrillaGlyph> = Vec::with_capacity(run.glyphs.len());
    let mut any_unconverted = false;
    for i in 0..run.glyphs.len() {
        let gid = run.glyphs[i];
        // A `.notdef` (glyph 0) has no mapping/outline — skip + record, never a tofu.
        if gid == 0 {
            any_unconverted = true;
            continue;
        }
        let (px, py) = run.positions.get(i).copied().unwrap_or((0.0, 0.0));
        // Byte range of this glyph's cluster within the run text slice (for ToUnicode).
        let g_start = run.utf8_starts.get(i).copied().unwrap_or(0) as usize;
        let g_end = run
            .utf8_starts
            .get(i + 1)
            .copied()
            .unwrap_or(g_start as u32) as usize;
        let range = clamp_range(g_start, g_end, run_start, text_slice.len());
        glyphs.push(KrillaGlyph::new(
            KGlyphId::new(gid as u32),
            // Pure-offset placement: no accumulated advance; each glyph lands at its
            // own Skia position relative to the run baseline `start` (offsets are
            // normalized by `size`, per krilla). `x_offset` is Skia's y-down x; the
            // glyph offset y is FONT space (y-up), so a Skia y-down `py` negates.
            0.0,
            px / size,
            -py / size,
            0.0,
            range,
            None,
        ));
    }
    if glyphs.is_empty() {
        return any_unconverted;
    }

    // The run baseline origin lands in `start` — krilla's y-DOWN surface space (it
    // owns the flip to PDF text space). Putting the baseline here (not in a font-space
    // glyph offset) is what keeps the text on-page.
    surface.set_fill(Some(fill));
    surface.set_stroke(None);
    surface.draw_glyphs(
        KPoint::from_xy(run.origin.0, run.origin.1),
        &glyphs,
        kfont,
        text_slice,
        size,
        false,
    );
    any_unconverted
}

/// Clamp a glyph's absolute utf8 cluster range `[g_start, g_end)` into the run's
/// text slice (offsets relative to `run_start`, capped at `slice_len`). A degenerate
/// range collapses to empty — never out of bounds.
fn clamp_range(
    g_start: usize,
    g_end: usize,
    run_start: usize,
    slice_len: usize,
) -> std::ops::Range<usize> {
    let s = g_start.saturating_sub(run_start).min(slice_len);
    let e = g_end.saturating_sub(run_start).min(slice_len).max(s);
    s..e
}
