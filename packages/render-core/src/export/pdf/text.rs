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

use skia_safe::Typeface;

use crate::render::text::apply_text_case;
use crate::scene::modifiers::EffectiveLocal;
use crate::scene::paint_data::{AutoResize, VerticalAlign};
use crate::scene::shape::Shape;
use crate::text::doc::TextData;

use super::effects::text_requires_raster;
use super::paint::build_fill;
use super::report::{DegradationCode, PdfExportError};
use super::walk::with_paint_blend;
use super::EmitCtx;
use crate::scene::paint_data::Fill;

/// A positioned glyph run captured from `Paragraph::visit`. The visitor's slices
/// are only valid inside the closure, so we copy the glyph ids, per-glyph
/// positions, and utf8 boundaries into owned buffers; `typeface` is the exact face
/// (Inter / a fallback / emoji, at its instanced variation) that shaped the run,
/// carried out for the embedder.
struct RunData {
    typeface: Typeface,
    font_size: f32,
    /// The run's baseline origin in paragraph-local space.
    origin: (f32, f32),
    glyphs: Vec<u16>,
    /// Per-glyph positions relative to `origin` (paragraph pixels at `font_size`).
    positions: Vec<(f32, f32)>,
    /// `glyphs.len() + 1` utf8 byte offsets into the paragraph's built text.
    utf8_starts: Vec<u32>,
}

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
    // Capture every paragraph's positioned runs while holding the `&mut CachedText`
    // (`visit` needs `&mut`), then release the borrow before touching the embedder /
    // report (sibling ctx fields). `x0`/`y0` place the paragraph under the box.
    let per_para: Vec<(f32, f32, usize, Vec<RunData>)> = {
        let Some(cached) = ctx.text_layouts.layout_mut(id) else {
            ctx.note(DegradationCode::TextOutlinesDeferred, id);
            return;
        };
        let v_offset = text_v_offset(text, eff.h, cached.total_height);
        let mut per_para = Vec::with_capacity(cached.paragraphs.len());
        for p_idx in 0..cached.paragraphs.len() {
            let line_translations: Vec<_> = (0..cached.paragraphs[p_idx].line_number())
                .map(|line| cached.line_translation(p_idx, line))
                .collect();
            let para = &mut cached.paragraphs[p_idx];
            let x0 = cached.x_origins.get(p_idx).copied().unwrap_or(0.0);
            let y0 = v_offset + cached.block_offsets.get(p_idx).copied().unwrap_or(0.0);
            let mut runs: Vec<RunData> = Vec::new();
            para.visit(|line, info| {
                let Some(info) = info else {
                    return;
                };
                let count = info.count();
                if count == 0 {
                    return;
                }
                let origin = info.origin();
                runs.push(RunData {
                    typeface: info.font().typeface(),
                    font_size: info.font().size(),
                    origin: (origin.x, origin.y + line_translations[line]),
                    glyphs: info.glyphs().to_vec(),
                    positions: info.positions().iter().map(|p| (p.x, p.y)).collect(),
                    utf8_starts: info.utf8_starts().to_vec(),
                });
            });
            per_para.push((x0, y0, p_idx, runs));
        }
        per_para
    };

    let mut any_unconverted = false;
    for (x0, y0, p_idx, runs) in per_para {
        let Some(src_para) = text.paragraphs.get(p_idx) else {
            continue;
        };
        // The paragraph's built text (per-span `apply_text_case`, in order) — the
        // exact string `Paragraph` shaped, so `utf8_starts` index into it for both
        // per-run Fill and the ToUnicode map. `span_bounds` records each span's
        // byte end and effective Fill stack.
        let (para_text, span_bounds) = build_para_text(src_para);
        for run in runs {
            let at = run.utf8_starts.first().copied().unwrap_or(0) as usize;
            let Some(fill) = span_fills_at(&span_bounds, at)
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
            let kfont = match ctx.embedder.embed(&run.typeface) {
                Ok(font) => font,
                Err(err) => {
                    ctx.hard_error = Some(PdfExportError::Unsupported(err.reason()));
                    return;
                }
            };
            with_paint_blend(surface, ctx, fill.blend_mode, id, |surface| {
                if draw_embedded_run(surface, &run, kfont, x0, y0, &para_text, paint) {
                    any_unconverted = true;
                }
            });
        }
    }
    if any_unconverted {
        ctx.note(DegradationCode::UnconvertedGlyphs, id);
    }
}

/// Draw one embedded glyph run under the paragraph frame `(x0, y0)`. Each glyph is
/// placed by its own `origin + position` offset (pure-offset model, so no advance
/// accumulation to reason about), and its text range maps into the run's text slice
/// for the ToUnicode map. Returns `true` if any `.notdef` glyph was skipped.
#[allow(clippy::too_many_arguments)]
fn draw_embedded_run(
    surface: &mut Surface<'_>,
    run: &RunData,
    kfont: krilla::text::Font,
    x0: f32,
    y0: f32,
    para_text: &str,
    fill: KFill,
) -> bool {
    let size = run.font_size;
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
    // glyph offset) is what keeps the text on-page. The paragraph frame `(x0, y0)` is
    // the current CTM.
    surface.set_fill(Some(fill));
    surface.set_stroke(None);
    surface.draw_glyphs(
        KPoint::from_xy(x0 + run.origin.0, y0 + run.origin.1),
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

/// The paragraph's built text (each span's `apply_text_case` output, concatenated
/// in order — exactly what `Paragraph` shaped) plus per-span `(byte_end, fills)`
/// boundaries for run paint resolution.
fn build_para_text(para: &crate::text::doc::TextParagraph) -> (String, Vec<(usize, &[Fill])>) {
    let mut text = String::new();
    let mut bounds = Vec::with_capacity(para.spans.len());
    for span in &para.spans {
        let (t, _map) = apply_text_case(&span.text, span.text_case);
        text.push_str(&t);
        bounds.push((text.len(), span.fills.as_slice()));
    }
    (text, bounds)
}

/// Empty paint remains empty, including the end of an empty paragraph.
fn span_fills_at<'a>(bounds: &[(usize, &'a [Fill])], at: usize) -> &'a [Fill] {
    bounds
        .iter()
        .find(|(end, _)| at < *end)
        .map(|(_, fills)| *fills)
        .unwrap_or(&[])
}

/// The vertical-align block shift for a text node — identical to the raster
/// `walk.rs` rule: only a FIXED box has slack to distribute (auto modes hug the
/// content), clamped ≥ 0 so overflowing text never shifts up.
fn text_v_offset(text: &TextData, box_h: f32, total_height: f32) -> f32 {
    match text.auto_resize {
        AutoResize::Fixed => match text.vertical_align {
            VerticalAlign::Top => 0.0,
            VerticalAlign::Middle => ((box_h - total_height) / 2.0).max(0.0),
            VerticalAlign::Bottom => (box_h - total_height).max(0.0),
        },
        _ => 0.0,
    }
}
