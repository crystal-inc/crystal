//! Per-tile CHEAP text paint: blit the already-laid-out paragraphs (glyph blobs),
//! the stroke-alignment recipes, decoration overlays, glyph drop-shadows, and the
//! list-marker prefix. NO layout here.

use skia_safe::{
    canvas::SaveLayerRec,
    image_filters,
    textlayout::{Paragraph, ParagraphBuilder, ParagraphStyle, TextStyle},
    BlendMode, Canvas, Paint, Rect,
};

use crate::render::paints::rgba_color;
use crate::scene::paint_data::StrokePosition;
use crate::text::fonts::FontStore;

use super::{CachedText, ListPrefix};

/// PER-TILE PAINT (CHEAP): draw the already-laid-out paragraphs at node-local
/// origin `(x, y)`, shifted by the vertical-align offset `v_offset` (B.7; 0.0
/// in B.1). Reuses the cached glyph blobs — the tile clip on the canvas
/// discards the off-tile parts. Does NO layout. `fonts` is taken for the
/// list-marker prefix path (B.6); B.1 doesn't read it yet.
///
/// NODE OPACITY (P0 #2 fix): `opacity` is the node's own accumulated paint-walk
/// opacity (`body_opacity` in `walk.rs` — same value every other leaf draw call
/// folds in). `SkParagraph::paint` takes no `Paint`/alpha argument, so unlike
/// fills/strokes (which multiply the alpha directly into the `Paint` they draw
/// with) there is no per-call alpha to fold into — the fix mirrors
/// `paint_text_shadows` below (and the D2 group-opacity layer in `walk.rs`):
/// the WHOLE body (fill/stroke glyphs, list markers, decoration overlays) paints
/// into one alpha `save_layer` when `opacity < 1.0`. At `opacity == 1.0` (the
/// overwhelming common case, and every existing golden) no layer is pushed —
/// byte-identical to the pre-fix path.
pub fn paint_text(
    canvas: &Canvas,
    fonts: &FontStore,
    cached: &CachedText,
    x: f32,
    y: f32,
    v_offset: f32,
    opacity: f32,
) {
    let needs_opacity_layer = opacity < 1.0;
    if needs_opacity_layer {
        let mut layer_paint = Paint::default();
        layer_paint.set_alpha_f(opacity.clamp(0.0, 1.0));
        canvas.save_layer(&SaveLayerRec::default().paint(&layer_paint));
    }

    // Per-paragraph painters, factored so the three stroke-alignment recipes can
    // compose them. The stroke band is already baked at the right width by
    // `build_stroke_paragraphs` (raw for center, doubled for inside/outside); here
    // we only choose the COMPOSITING recipe per position.
    //
    // `paint_fill_paras` = the glyph fill paragraphs only (no list prefixes). It
    // doubles as the SrcIn coverage mask for the inside recipe, so it must stay
    // prefix-free (a prefix would extend the mask and stroke the bullet).
    let paint_fill_paras = || {
        for (i, para) in cached.paragraphs.iter().enumerate() {
            // PAINT BREAKDOWN: one glyph run (laid-out paragraph) blitted.
            crate::metrics::with_paint(|p| p.glyph_runs = p.glyph_runs.saturating_add(1));
            para.paint(
                canvas,
                (
                    x + cached.x_origins[i],
                    y + v_offset + cached.block_offsets[i],
                ),
            );
        }
    };
    // List markers (bullets / numbers) in the gutter — part of the visible fill,
    // never stroked. Painted once with the fill.
    let paint_prefixes = || {
        for (i, prefix) in cached.prefixes.iter().enumerate() {
            if let Some(prefix) = prefix {
                let block_top = y + v_offset + cached.block_offsets[i];
                draw_list_prefix(canvas, fonts, prefix, x + prefix.x, block_top);
            }
        }
    };
    let paint_stroke = |paras: &[Paragraph]| {
        for (i, para) in paras.iter().enumerate() {
            para.paint(
                canvas,
                (
                    x + cached.x_origins[i],
                    y + v_offset + cached.block_offsets[i],
                ),
            );
        }
    };

    match cached.stroke_paragraphs.as_deref() {
        // CENTER: raw-width stroke straddling the outline, painted OVER the fill.
        Some(stroke_paras) if matches!(cached.stroke_position, StrokePosition::Center) => {
            paint_prefixes();
            paint_fill_paras();
            paint_stroke(stroke_paras);
        }
        // OUTSIDE: the doubled stroke UNDER the fill — the fill glyphs hide its
        // inner half, leaving the outer band. Opaque-fill correct; a translucent
        // fill would let the inner half bleed (the DstOut-knockout variant is a
        // follow-up tightening).
        Some(stroke_paras) if matches!(cached.stroke_position, StrokePosition::Outside) => {
            paint_stroke(stroke_paras);
            paint_prefixes();
            paint_fill_paras();
        }
        // INSIDE: clip the doubled stroke to the glyph silhouette with a SrcIn
        // layer, then place the fill BEHIND it with DstOver. The
        // fill paragraphs double as the coverage mask (opaque-fill correct).
        Some(stroke_paras) => {
            canvas.save_layer(&SaveLayerRec::default()); // composite group
            canvas.save_layer(&SaveLayerRec::default()); // mask group
            paint_fill_paras(); // mask coverage (the glyph silhouette)
            let mut src_in = Paint::default();
            src_in.set_blend_mode(BlendMode::SrcIn);
            canvas.save_layer(&SaveLayerRec::default().paint(&src_in));
            paint_stroke(stroke_paras); // kept where the mask is opaque → inner half
            canvas.restore(); // SrcIn → inner-stroke band (mask consumed)
            canvas.restore(); // mask group
            let mut dst_over = Paint::default();
            dst_over.set_blend_mode(BlendMode::DstOver);
            canvas.save_layer(&SaveLayerRec::default().paint(&dst_over));
            paint_fill_paras(); // real fill, placed BEHIND the inner stroke
            canvas.restore(); // DstOver
            canvas.restore(); // composite group
            paint_prefixes();
        }
        // No visible stroke — plain fill.
        None => {
            paint_prefixes();
            paint_fill_paras();
        }
    }

    // D5: blit the cached self-painted underline segments (offset runs). The
    // line sits at the run's baseline + the requested offset, in the SAME space
    // the glyphs were painted (node origin + the paragraph's block offset). This
    // is pure draw — geometry was measured in `layout_text`, none here.
    for ov in &cached.decoration_overlays {
        let px = x + cached.x_origins[ov.paragraph];
        let py = y + v_offset + cached.block_offsets[ov.paragraph];
        let top = py + ov.baseline_y + ov.offset;
        let mut paint = Paint::default();
        paint.set_anti_alias(true);
        paint.set_color(ov.color);
        canvas.draw_rect(
            Rect::from_xywh(px + ov.x0, top, ov.x1 - ov.x0, ov.thickness),
            &paint,
        );
    }

    if needs_opacity_layer {
        canvas.restore();
    }
}

/// PAINT a node-level drop shadow CAST BY THE TEXT GLYPHS (B.9). The generic
/// `effects::draw_drop_shadows` path can't shadow text — a text node's
/// `geometry::silhouette` is `None` (no box outline), so its drop-shadow geometry
/// short-circuits to nothing. The shadow of TEXT is the shadow of its painted
/// glyphs, so we re-paint the cached paragraphs INTO a `save_layer` whose paint
/// carries a `drop_shadow_only` image filter (the SHADOW of the layer content,
/// without the content itself) — Skia produces the blurred + offset glyph
/// silhouette, the body glyphs then paint on top in `paint_text`. σ = radius / 2
/// (matching `effects::shadow_sigma`).
///
/// Called by the paint walk for `Kind::Text` BEFORE `paint_text`, so the shadow
/// lands under the fill (and stroke) glyphs. `world_opacity` folds into the
/// shadow color alpha (the same chain fills use). Shadows paint in effect-array
/// order, first one bottom-most (TS parity, matching `draw_drop_shadows`). No-op
/// when the node has no visible drop shadow.
pub fn paint_text_shadows(
    canvas: &Canvas,
    cached: &CachedText,
    x: f32,
    y: f32,
    v_offset: f32,
    effects: &[crate::scene::paint_data::Effect],
    world_opacity: f32,
) {
    for effect in effects {
        // Glyph shadows are cast from the laid-out runs, not from the node's
        // silhouette, so only the kinds the registry marks as glyph-casting
        // participate here.
        if !effect.visible || !crate::render::effects::shadows_text_glyphs(effect) {
            continue;
        }
        let sigma = effect.radius * 0.5;
        // Straight-alpha 0xRRGGBBAA → Skia (a, r, g, b), then fold world opacity.
        let color = rgba_color(effect.rgba);
        let Some(filter) =
            image_filters::drop_shadow_only(effect.offset, (sigma, sigma), color, None, None, None)
        else {
            continue;
        };
        let mut layer_paint = Paint::default();
        layer_paint.set_image_filter(filter);
        layer_paint.set_alpha_f(world_opacity);
        canvas.save_layer(&SaveLayerRec::default().paint(&layer_paint));
        for (i, para) in cached.paragraphs.iter().enumerate() {
            para.paint(
                canvas,
                (
                    x + cached.x_origins[i],
                    y + v_offset + cached.block_offsets[i],
                ),
            );
        }
        canvas.restore();
    }
}
/// Paint one list marker as a tiny throwaway one-span paragraph. `inline_x` is
/// the marker's inline origin (node origin + gutter), `block_top` the paragraph's
/// top in the same space as the body. The marker is positioned so its OWN
/// first-line baseline lands on `prefix.baseline_y` (the body's first-line
/// baseline), keeping the marker visually on the text baseline. Laying out 1–3
/// glyphs per list paragraph is cheap — the body text is still blitted from cache.
fn draw_list_prefix(
    canvas: &Canvas,
    fonts: &FontStore,
    prefix: &ListPrefix,
    inline_x: f32,
    block_top: f32,
) {
    let mut pstyle = ParagraphStyle::new();
    pstyle.set_text_align(skia_safe::textlayout::TextAlign::Left);
    let mut builder = ParagraphBuilder::new(&pstyle, fonts.collection().clone());
    let mut style = TextStyle::new();
    style.set_font_size(prefix.font_size);
    style.set_font_families(&["inter-400-normal"]);
    style.set_color(rgba_color(prefix.color));
    builder.push_style(&style);
    builder.add_text(&prefix.glyph);
    builder.pop();
    let mut marker = builder.build();
    marker.layout(f32::INFINITY);
    // Skia paints a paragraph from its top-left; offset so the marker's own
    // baseline aligns with the body's first-line baseline.
    let marker_baseline = marker
        .get_line_metrics_at(0)
        .map(|m| m.baseline as f32)
        .unwrap_or(prefix.font_size * 0.8);
    let top = block_top + prefix.baseline_y - marker_baseline;
    marker.paint(canvas, (inline_x, top));
}
