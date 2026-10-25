//! Text emit tests: deferred-degradation on missing layout, embedded-font (not
//! outline) output, multi-weight/unicode coverage, and the hard-error paths for a
//! face that can't be embedded.

use std::collections::HashMap;

use skia_safe::Typeface;

use crate::export::pdf::{
    emit_pdf, DegradationCode, ExportReport, FontEmbedError, NoEffects, NoImages, PdfExportError,
    PdfFontEmbedder, SkiaTypefaceEmbedder,
};
use crate::render::text::CachedText;
use crate::scene::modifiers::Modifiers;
use crate::scene::shape::{Kind, Shape};
use crate::scene::shapes_pool::ShapesPool;

use super::{base_shape, contains, emit, is_pdf, page_and_base};

/// A `PdfFontEmbedder` that always fails with a fixed reason — lets the
/// hard-error paths (prohibited / unrecoverable bytes) be driven end-to-end
/// without needing a real restricted / broken font on disk.
struct FailingEmbedder(FontEmbedError);
impl PdfFontEmbedder for FailingEmbedder {
    fn embed(&mut self, _tf: &Typeface) -> Result<krilla::text::Font, FontEmbedError> {
        Err(self.0)
    }
}

/// Build a single-span text node + its laid-out `CachedText` (bundled Inter),
/// keyed by id, for the glyph-outline tests. No GPU — `layout_text` is CPU.
fn text_shape_with_layout(id: u32, s: &str, w: f32, h: f32) -> (Shape, HashMap<u32, CachedText>) {
    use crate::text::doc::{TextData, TextParagraph, TextSpan};
    let span = TextSpan {
        font_id: 0,
        font_alias: "inter-400-normal".to_string(),
        pm_start: 0,
        text: s.to_string(),
        font_size: 24.0,
        font_weight: 400,
        fills: vec![crate::scene::paint_data::Fill {
            visible: true,
            opacity: 1.0,
            blend_mode: crate::scene::paint_data::BlendMode::Normal,
            paint: crate::scene::paint_data::Paint::Solid { rgba: 0x0000_00ff },
        }],
        letter_spacing: 0.0,
        letter_spacing_unit: Default::default(),
        line_height: 0.0,
        line_height_unit: Default::default(),
        italic: false,
        text_case: Default::default(),
        decoration: Default::default(),
        decoration_style: 0,
        decoration_color: 0,
        decoration_thickness: 0.0,
        decoration_offset: 0.0,
    };
    let text = TextData {
        paragraphs: vec![TextParagraph {
            align: Default::default(),
            list_style: Default::default(),
            paragraph_spacing: 0.0,
            paragraph_indent: 0.0,
            list_level: 0,
            wrap_strategy: Default::default(),
            spans: vec![span],
        }],
        ..Default::default()
    };
    let mut shape = base_shape(id, Kind::Text, 0.0, 0.0, w, h);
    shape.text = Some(text.clone());
    let cached = crate::render::text::layout_text(
        &crate::text::fonts::FontStore::with_bundled(),
        &text,
        w,
        h,
        1,
        None,
    );
    let mut map = HashMap::new();
    map.insert(id, cached);
    (shape, map)
}

#[test]
fn text_node_without_a_layout_records_a_deferred_degradation_never_silent() {
    let mut pool = ShapesPool::new();
    let mut text = base_shape(1, Kind::Text, 0.0, 0.0, 100.0, 40.0);
    text.text = Some(crate::text::doc::TextData::default());
    pool.upsert(text);
    // `emit` passes an EMPTY text-layout map → no layout for the node.
    let (bytes, report) = emit(&pool, 1).expect("emit");
    assert!(is_pdf(&bytes));
    assert!(report.has(DegradationCode::TextOutlinesDeferred));
    assert_eq!(report.degradations[0].code.code(), "text-outlines-deferred");
}

/// Emit a text scene with the production embedder, returning `(bytes, report)`.
fn emit_text_embedded(
    pool: &ShapesPool,
    id: u32,
    layouts: &mut HashMap<u32, CachedText>,
) -> Result<(Vec<u8>, ExportReport), PdfExportError> {
    let m = Modifiers::new();
    let (w, h, base) = page_and_base(pool, id);
    emit_pdf(
        pool,
        &m,
        id,
        w,
        h,
        &base,
        &NoImages,
        &NoEffects,
        layouts,
        &mut SkiaTypefaceEmbedder::new(),
    )
}

#[test]
fn text_node_with_layout_embeds_a_font_not_just_paths() {
    let mut pool = ShapesPool::new();
    let (shape, mut layouts) = text_shape_with_layout(1, "Hello", 200.0, 40.0);
    pool.upsert(shape);

    let (bytes, report) = emit_text_embedded(&pool, 1, &mut layouts).expect("emit");
    assert!(is_pdf(&bytes));
    // A real layout was supplied → NOT deferred, and Inter has no color-emoji /
    // notdef glyphs for "Hello" → a lossless emit.
    assert!(!report.has(DegradationCode::TextOutlinesDeferred));
    assert!(
        report.degradations.is_empty(),
        "opaque Latin text is lossless"
    );

    // The upgrade over Task 5.3: the font PROGRAM is embedded (a FontFile), and
    // the text is a real Type0/CIDFontType2 font — NOT filled outline paths.
    assert!(
        contains(&bytes, b"FontFile"),
        "an embedded font program (FontFile) must be present"
    );
    assert!(contains(&bytes, b"Type0"), "text is a composite Type0 font");
    assert!(
        contains(&bytes, b"CIDFontType2"),
        "TrueType glyphs embed as a CIDFontType2 descendant"
    );
    // ToUnicode gives selectable/searchable text (the reason to embed vs outline).
    assert!(
        contains(&bytes, b"ToUnicode"),
        "a ToUnicode map makes the text selectable/searchable"
    );
}

#[test]
fn unicode_text_embeds_a_font() {
    // Cyrillic + Latin — still covered by bundled Inter's real-script range, so
    // the glyphs embed (no fallback, no unconverted).
    let mut pool = ShapesPool::new();
    let (shape, mut layouts) = text_shape_with_layout(1, "Привет Hello", 300.0, 40.0);
    pool.upsert(shape);

    let (bytes, report) = emit_text_embedded(&pool, 1, &mut layouts).expect("emit");
    assert!(is_pdf(&bytes));
    assert!(
        contains(&bytes, b"FontFile"),
        "non-Latin text embeds a font"
    );
    assert!(
        report.degradations.is_empty(),
        "real-script Inter text is lossless"
    );
}

#[test]
fn multiple_weights_each_embed() {
    // Two paragraphs, regular (400) + bold (700) off the single variable Inter.
    // Each instances at its own `wght`, so each is embedded — the emit is a
    // valid, lossless PDF carrying an embedded font program.
    use crate::text::doc::{TextData, TextParagraph, TextSpan};
    fn span(text: &str, weight: i32) -> TextSpan {
        TextSpan {
            font_id: 0,
            font_alias: format!("inter-{weight}-normal"),
            pm_start: 0,
            text: text.to_string(),
            font_size: 24.0,
            font_weight: weight,
            fills: vec![crate::scene::paint_data::Fill {
                visible: true,
                opacity: 1.0,
                blend_mode: crate::scene::paint_data::BlendMode::Normal,
                paint: crate::scene::paint_data::Paint::Solid { rgba: 0x0000_00ff },
            }],
            letter_spacing: 0.0,
            letter_spacing_unit: Default::default(),
            line_height: 0.0,
            line_height_unit: Default::default(),
            italic: false,
            text_case: Default::default(),
            decoration: Default::default(),
            decoration_style: 0,
            decoration_color: 0,
            decoration_thickness: 0.0,
            decoration_offset: 0.0,
        }
    }
    fn para(text: &str, weight: i32) -> TextParagraph {
        TextParagraph {
            align: Default::default(),
            list_style: Default::default(),
            paragraph_spacing: 0.0,
            paragraph_indent: 0.0,
            list_level: 0,
            wrap_strategy: Default::default(),
            spans: vec![span(text, weight)],
        }
    }
    let mut pool = ShapesPool::new();
    let text = TextData {
        paragraphs: vec![para("Regular", 400), para("Bold", 700)],
        ..Default::default()
    };
    let mut shape = base_shape(1, Kind::Text, 0.0, 0.0, 300.0, 80.0);
    shape.text = Some(text.clone());
    let cached = crate::render::text::layout_text(
        &crate::text::fonts::FontStore::with_bundled(),
        &text,
        300.0,
        80.0,
        1,
        None,
    );
    let mut layouts = HashMap::new();
    layouts.insert(1, cached);
    pool.upsert(shape);

    let (bytes, report) = emit_text_embedded(&pool, 1, &mut layouts).expect("emit");
    assert!(is_pdf(&bytes));
    assert!(
        contains(&bytes, b"FontFile"),
        "multi-weight text embeds fonts"
    );
    assert!(
        report.degradations.is_empty(),
        "opaque Latin text is lossless"
    );
}

#[test]
fn embedded_text_carries_real_glyph_geometry() {
    // A node WITH layout embeds a font program + subset; the SAME node with NO
    // layout defers (nothing to embed). The embedded PDF is substantially larger,
    // proving the glyph program was actually written, not just a font stub.
    let mut pool = ShapesPool::new();
    let (shape, mut layouts) = text_shape_with_layout(1, "Hello world", 300.0, 40.0);
    pool.upsert(shape);

    let (embedded, _) = emit_text_embedded(&pool, 1, &mut layouts).expect("emit");
    let (deferred, deferred_report) =
        emit_text_embedded(&pool, 1, &mut HashMap::new()).expect("emit");
    assert!(deferred_report.has(DegradationCode::TextOutlinesDeferred));
    assert!(
        embedded.len() > deferred.len() + 300,
        "embedded font subset adds real bytes: {} vs {}",
        embedded.len(),
        deferred.len()
    );
}

#[test]
fn missing_font_bytes_is_a_typed_hard_error_not_a_silent_outline() {
    let mut pool = ShapesPool::new();
    let (shape, mut layouts) = text_shape_with_layout(1, "Hello", 200.0, 40.0);
    pool.upsert(shape);
    let m = Modifiers::new();
    let (w, h, base) = page_and_base(&pool, 1);

    let mut embedder = FailingEmbedder(FontEmbedError::BytesUnavailable);
    let result = emit_pdf(
        &pool,
        &m,
        1,
        w,
        h,
        &base,
        &NoImages,
        &NoEffects,
        &mut layouts,
        &mut embedder,
    );
    assert_eq!(
        result,
        Err(PdfExportError::Unsupported("font-bytes-unavailable")),
        "a face with no bytes is a HARD error, never a silent outline"
    );
}

#[test]
fn prohibited_embedding_is_a_typed_hard_error() {
    let mut pool = ShapesPool::new();
    let (shape, mut layouts) = text_shape_with_layout(1, "Hello", 200.0, 40.0);
    pool.upsert(shape);
    let m = Modifiers::new();
    let (w, h, base) = page_and_base(&pool, 1);

    let mut embedder = FailingEmbedder(FontEmbedError::EmbeddingProhibited);
    let result = emit_pdf(
        &pool,
        &m,
        1,
        w,
        h,
        &base,
        &NoImages,
        &NoEffects,
        &mut layouts,
        &mut embedder,
    );
    assert_eq!(
        result,
        Err(PdfExportError::Unsupported("font-embedding-prohibited")),
        "a fsType-restricted face aborts the export honestly"
    );
}

#[test]
fn text_fill_policy_rasterizes_composed_layers_and_keeps_solid_text_vector() {
    use crate::export::pdf::{effect_disposition, EffectDisposition};
    use crate::scene::paint_data::{BlendMode, Fill, Paint};
    let (mut shape, _) = text_shape_with_layout(1, "Paint", 200.0, 40.0);
    assert!(matches!(
        effect_disposition(&shape),
        EffectDisposition::Plain
    ));
    let span = &mut shape.text.as_mut().unwrap().paragraphs[0].spans[0];
    span.fills.push(Fill {
        visible: true,
        opacity: 0.5,
        blend_mode: BlendMode::Normal,
        paint: Paint::Solid { rgba: 0xff0000ff },
    });
    assert!(matches!(
        effect_disposition(&shape),
        EffectDisposition::Rasterize
    ));
}

#[test]
fn transparent_text_never_falls_back_to_black_glyphs() {
    let mut pool = ShapesPool::new();
    let (mut shape, mut layouts) = text_shape_with_layout(1, "Clear", 200.0, 40.0);
    shape.text.as_mut().unwrap().paragraphs[0].spans[0]
        .fills
        .clear();
    pool.upsert(shape);
    let (bytes, report) = emit_text_embedded(&pool, 1, &mut layouts).expect("emit");
    assert!(is_pdf(&bytes));
    assert!(
        !contains(&bytes, b"FontFile"),
        "no glyph paint means no embedded black text"
    );
    assert!(report.degradations.is_empty());
}

#[test]
fn a_single_linear_text_fill_keeps_embedded_selectable_glyphs_and_shading() {
    use crate::scene::paint_data::{GradientStop, Paint};
    let mut pool = ShapesPool::new();
    let (mut shape, mut layouts) = text_shape_with_layout(1, "Gradient", 200.0, 40.0);
    shape.text.as_mut().unwrap().paragraphs[0].spans[0].fills[0].paint = Paint::Linear {
        stops: vec![
            GradientStop {
                position: 0.0,
                rgba: 0xff0000ff,
            },
            GradientStop {
                position: 1.0,
                rgba: 0x0000ffff,
            },
        ],
        angle: 0.0,
        transform: None,
    };
    pool.upsert(shape);
    let (bytes, report) = emit_text_embedded(&pool, 1, &mut layouts).expect("emit");
    assert!(contains(&bytes, b"FontFile"));
    assert!(contains(&bytes, b"ToUnicode"));
    assert!(contains(&bytes, b"Shading"));
    assert!(report.degradations.is_empty());
}

#[test]
fn text_image_fill_is_discovered_and_classified_for_the_shared_island_path() {
    use crate::export::pdf::{effect_disposition, EffectDisposition};
    use crate::scene::paint_data::{ImageRef, Paint};
    let (mut shape, _) = text_shape_with_layout(1, "Photo", 200.0, 40.0);
    shape.text.as_mut().unwrap().paragraphs[0].spans[0].fills[0].paint = Paint::Image {
        image: ImageRef {
            asset_id: 77,
            ..Default::default()
        },
    };
    assert_eq!(
        shape
            .visible_image_refs()
            .map(|image| image.asset_id)
            .collect::<Vec<_>>(),
        vec![77]
    );
    assert!(matches!(
        effect_disposition(&shape),
        EffectDisposition::Rasterize
    ));
}
