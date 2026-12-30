//! Unit tests for the text layout / paint / read-back subsystem.

use super::style::span_to_text_style;
use super::*;
use crate::scene::paint_data::{
    AutoResize, BlendMode, LetterSpacingUnit, LineHeightUnit, ListStyle, Paint, Stroke, StrokeCap,
    StrokePosition, TextAlign, TextCase, TextDecoration, TextTruncation, VerticalAlign,
};
use crate::text::doc::{TextData, TextParagraph, TextSpan};
use crate::text::fonts::FontStore;

fn span(text: &str, alias: &str, size: f32, color: u32) -> TextSpan {
    TextSpan {
        font_id: 0,
        font_alias: alias.to_string(),
        pm_start: 0,
        text: text.to_string(),
        font_size: size,
        font_weight: 400,
        fills: vec![crate::scene::paint_data::Fill {
            visible: true,
            opacity: 1.0,
            blend_mode: crate::scene::paint_data::BlendMode::Normal,
            paint: crate::scene::paint_data::Paint::Solid { rgba: color },
        }],
        letter_spacing: 0.0,
        letter_spacing_unit: LetterSpacingUnit::default(),
        line_height: 0.0,
        line_height_unit: LineHeightUnit::default(),
        italic: false,
        text_case: TextCase::default(),
        decoration: TextDecoration::default(),
        decoration_style: 0,
        decoration_color: 0,
        decoration_thickness: 0.0,
        decoration_offset: 0.0,
    }
}

fn paragraph(spans: Vec<TextSpan>) -> TextParagraph {
    TextParagraph {
        align: TextAlign::default(),
        list_style: ListStyle::default(),
        paragraph_spacing: 0.0,
        paragraph_indent: 0.0,
        list_level: 0,
        wrap_strategy: Default::default(),
        spans,
    }
}

#[test]
fn text_stroke_selection_resumes_one_candidate_at_a_time() {
    const CANDIDATES: usize = 1_024;
    let hidden = Stroke {
        visible: false,
        blend_mode: BlendMode::Normal,
        position: StrokePosition::Center,
        cap: StrokeCap::Butt,
        opacity: 1.0,
        width: 1.0,
        dash: Vec::new(),
        dash_phase: 0.0,
        paint: Paint::Solid { rgba: 0xff0000ff },
        border_contour: None,
    };
    let strokes = vec![hidden; CANDIDATES];
    let mut cursor = TextStrokeSelectionCursor::new();
    let mut inspected = 0usize;
    loop {
        match cursor.advance(&strokes) {
            TextStrokeSelectionStep::Inspected => inspected += 1,
            TextStrokeSelectionStep::Complete(stroke) => {
                assert_eq!(stroke, None);
                break;
            }
        }
    }
    assert_eq!(inspected, CANDIDATES);
}

#[test]
fn effective_layout_box_uses_modifier_width_when_active() {
    // No active modifier → the committed box is used verbatim (fixed mode).
    assert_eq!(
        effective_layout_box(AutoResize::Fixed, (200.0, 80.0), None),
        (200.0, 80.0),
    );
    // Active resize modifier → its live width/height win over the committed box.
    assert_eq!(
        effective_layout_box(AutoResize::Fixed, (200.0, 80.0), Some((90.0, 50.0))),
        (90.0, 50.0),
    );
    // Auto-width hugs content regardless of modifier (lays out unbounded), so the
    // modifier width does NOT clamp wrapping. It only changes the box height.
    let (w, h) = effective_layout_box(AutoResize::AutoWidth, (200.0, 80.0), Some((90.0, 50.0)));
    assert_eq!(w, f32::MAX);
    assert_eq!(h, 50.0);
}

#[test]
fn narrower_modifier_width_wraps_into_more_lines() {
    // Resizing a text box NARROWER must re-wrap the paragraph into MORE lines
    // live (the live-resize bug): the layout honors the active modifier width.
    let fonts = FontStore::with_bundled();
    let text = TextData {
        paragraphs: vec![paragraph(vec![span(
            "The quick brown fox jumps over the lazy dog",
            "inter-400-normal",
            20.0,
            0x000000FF,
        )])],
        ..Default::default()
    };

    // Committed (wide) box: derive the constraint with NO modifier.
    let (cw, ch) = effective_layout_box(AutoResize::Fixed, (400.0, 100.0), None);
    let wide = layout_text(&fonts, &text, cw, ch, 1, None);
    let wide_lines: usize = wide.paragraphs[0].get_line_metrics().len();

    // Active resize modifier shrinks the width: same node, same content.
    let (nw, nh) = effective_layout_box(AutoResize::Fixed, (400.0, 100.0), Some((120.0, 100.0)));
    let narrow = layout_text(&fonts, &text, nw, nh, 1, None);
    let narrow_lines: usize = narrow.paragraphs[0].get_line_metrics().len();

    assert!(narrow.total_height > wide.total_height);

    assert!(
        narrow_lines > wide_lines,
        "narrow modifier ({nw}) should wrap into more lines than committed ({cw}): \
             narrow={narrow_lines} wide={wide_lines}",
    );
}

#[test]
fn styled_paragraphs_keep_list_origins_and_block_spacing() {
    let fonts = FontStore::with_bundled();
    let mut bullet = paragraph(vec![span(
        "First item",
        "inter-400-normal",
        16.0,
        0x000000FF,
    )]);
    bullet.list_style = ListStyle::Dot;
    let mut second = paragraph(vec![span("second", "inter-400-normal", 16.0, 0x000000FF)]);
    second.paragraph_spacing = 30.0;
    let text = TextData {
        paragraphs: vec![bullet, second],
        ..Default::default()
    };
    let cached = layout_text(&fonts, &text, 400.0, f32::MAX, 1, None);
    // Body text is pushed right into the column past the gutter.
    assert_eq!(cached.x_origins[0], 24.0);
    let prefix = cached.prefixes[0].as_ref().expect("bullet prefix");
    assert!(prefix.paragraph.longest_line() > 0.0);
    // Marker sits inside the gutter, left of the body text (x = 24).
    assert!(prefix.x > 0.0 && prefix.x < cached.x_origins[0]);
    assert!(prefix.y > 0.0);

    let first_height = cached.paragraphs[0].height();
    assert!(first_height > 0.0);
    assert!((cached.block_offsets[1] - first_height - 30.0).abs() < 0.01);
}

#[test]
fn upper_preserves_grapheme_count_mapping() {
    let (t, map) = apply_text_case("aß", TextCase::Upper); // ß → "SS"
    assert_eq!(t, "ASS");
    assert_eq!(map, vec![0, 1, 1]); // out chars A,S,S → source idx 0,1,1
}

#[test]
fn lower_and_title_and_smallcaps_map_correctly() {
    // Lower: identity-length mapping.
    let (t, map) = apply_text_case("HeLLo", TextCase::Lower);
    assert_eq!(t, "hello");
    assert_eq!(map, vec![0, 1, 2, 3, 4]);

    // Title: first letter of each whitespace word uppercased, rest lower.
    let (t, map) = apply_text_case("hello world", TextCase::Title);
    assert_eq!(t, "Hello World");
    assert_eq!(map, vec![0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

    // SmallCaps does NOT transform the string (it's a font feature) → identity.
    let (t, map) = apply_text_case("abc", TextCase::SmallCaps);
    assert_eq!(t, "abc");
    assert_eq!(map, vec![0, 1, 2]);

    // None → identity.
    let (t, map) = apply_text_case("abc", TextCase::None);
    assert_eq!(t, "abc");
    assert_eq!(map, vec![0, 1, 2]);
}

#[test]
fn layout_produces_one_paragraph_per_logical_paragraph_with_stacked_offsets() {
    let fonts = FontStore::with_bundled();
    let text = TextData {
        paragraphs: vec![
            paragraph(vec![span(
                "The quick brown fox",
                "inter-400-normal",
                24.0,
                0x000000FF,
            )]),
            paragraph(vec![span(
                "jumps over",
                "inter-400-normal",
                24.0,
                0x000000FF,
            )]),
        ],
        ..Default::default()
    };
    let cached = layout_text(&fonts, &text, 1000.0, f32::MAX, 7, None);

    assert_eq!(cached.version, 7);
    assert_eq!(cached.box_w, 1000.0);
    assert_eq!(cached.paragraphs.len(), 2);
    assert_eq!(cached.block_offsets.len(), 2);
    // First paragraph sits at the top; the second is below it.
    assert_eq!(cached.block_offsets[0], 0.0);
    assert!(cached.block_offsets[1] > 0.0);
    assert!(cached.total_height >= cached.block_offsets[1]);
    // B.1 leaves indent + list markers untouched.
    assert_eq!(cached.x_origins, vec![0.0, 0.0]);
    assert!(cached.prefixes.iter().all(|p| p.is_none()));
}

#[test]
fn empty_text_lays_out_to_zero_paragraphs() {
    let fonts = FontStore::with_bundled();
    let cached = layout_text(&fonts, &TextData::default(), 500.0, f32::MAX, 1, None);
    assert!(cached.paragraphs.is_empty());
    assert_eq!(cached.total_height, 0.0);
}

fn long_paragraph() -> TextData {
    paragraph_text(paragraph(vec![span(
        "The quick brown fox jumps over the lazy dog and keeps running far past the box edge",
        "inter-400-normal",
        18.0,
        0x000000FF,
    )]))
}

fn paragraph_text(p: TextParagraph) -> TextData {
    TextData {
        paragraphs: vec![p],
        ..Default::default()
    }
}

fn line_count(cached: &CachedText) -> usize {
    cached
        .paragraphs
        .iter()
        .map(|p| p.get_line_metrics().len())
        .sum()
}

#[test]
fn ending_truncation_obeys_line_and_height_caps() {
    let fonts = FontStore::with_bundled();
    let mut text = long_paragraph();

    // Without truncation, a tiny box keeps every line.
    let tall = line_count(&layout_text(&fonts, &text, 160.0, f32::MAX, 1, None));
    let tiny = line_count(&layout_text(&fonts, &text, 160.0, 1.0, 1, None));
    assert_eq!(tall, tiny);

    text.truncation = TextTruncation::Ending;
    text.max_lines = Some(2);
    // In a tall box only the explicit line cap applies.
    let capped = line_count(&layout_text(&fonts, &text, 160.0, 1000.0, 1, None));
    assert_eq!(capped, 2);

    text.max_lines = None;
    // Learn the authored line height and leave enough space for three lines.
    let unbounded = layout_text(&fonts, &text, 160.0, f32::MAX, 1, None);
    let unbounded_lines = line_count(&unbounded);
    assert!(unbounded_lines > 3, "needs to overflow 3 lines");
    let line_h = unbounded.total_height / unbounded_lines as f32;
    let box_h = line_h * 3.0 + line_h * 0.5;
    let capped = line_count(&layout_text(&fonts, &text, 160.0, box_h, 1, None));
    assert_eq!(capped, 3);

    // A zero-height box still keeps one line with the ellipsis.
    let capped = line_count(&layout_text(&fonts, &text, 160.0, 0.0, 1, None));
    assert_eq!(capped, 1);

    // Three single-line paragraphs, budget of 2 → first two kept, third
    // dropped from the cache.
    let mut text = TextData {
        paragraphs: vec![
            paragraph(vec![span("one", "inter-400-normal", 18.0, 0x000000FF)]),
            paragraph(vec![span("two", "inter-400-normal", 18.0, 0x000000FF)]),
            paragraph(vec![span("three", "inter-400-normal", 18.0, 0x000000FF)]),
        ],
        ..Default::default()
    };
    text.truncation = TextTruncation::Ending;
    text.max_lines = Some(2);
    let cached = layout_text(&fonts, &text, 400.0, 1000.0, 1, None);
    assert_eq!(cached.paragraphs.len(), 2);
}

#[test]
fn bundled_arabic_fallback_shapes_the_figma_reference_without_tofu_metrics() {
    use crate::text::fonts::FontFlags;

    let mut fonts = FontStore::with_bundled();
    let node = |text| TextData {
        auto_resize: AutoResize::AutoBoth,
        paragraphs: vec![paragraph(vec![span(
            text,
            "inter-400-normal",
            100.0,
            0x000000FF,
        )])],
        ..Default::default()
    };
    let latin_before_fallback = measure_text_layout(&fonts, &node("A"), 0.0, f32::MAX, 1);

    let noto_arabic =
        include_bytes!("../../../../client/product/src/assets/fonts/NotoSansArabic-Regular.ttf");
    assert!(fonts.register(
        noto_arabic,
        "noto-arabic-400-normal",
        FontFlags {
            is_fallback: true,
            is_emoji: false,
        },
    ));

    let measured = measure_text_layout(&fonts, &node("سلام"), 0.0, f32::MAX, 1);
    let latin_measured = measure_text_layout(&fonts, &node("A"), 0.0, f32::MAX, 1);
    let mixed_measured = measure_text_layout(&fonts, &node("Aسلام"), 0.0, f32::MAX, 1);

    assert!(
        (186.0..=188.0).contains(&measured.logical_width),
        "Noto Sans Arabic 2.013 should match Figma's 187 px reference, got {}",
        measured.logical_width,
    );
    assert!(
        (measured.logical_height - 121.0).abs() < 0.01,
        "fallback glyphs must keep the authored Inter auto line box, got {}",
        measured.logical_height,
    );
    assert!(
        (measured.first_line.unwrap().baseline_from_top
            - latin_measured.first_line.unwrap().baseline_from_top)
            .abs()
            < 0.01,
        "fallback glyphs must keep the authored Inter baseline: Arabic {:?}, Latin {:?}",
        measured.first_line,
        latin_measured.first_line,
    );
    assert_eq!(
        latin_measured, latin_before_fallback,
        "registering a fallback must not change Inter-only geometry",
    );
    assert!(
        measured
            .ink_bounds
            .is_some_and(|ink| ink.y + ink.height > measured.logical_height),
        "Arabic ink should retain its natural overflow below the authored line box: {:?}",
        measured.ink_bounds,
    );
    assert!(
        (mixed_measured.logical_height - 121.0).abs() < 0.01,
        "mixed-script fallback must not combine Inter and Noto metrics into a taller box, got {}",
        mixed_measured.logical_height,
    );
}

#[test]
fn appended_fallback_families_participate_in_layout() {
    use crate::text::fonts::FontFlags;

    let mut fonts = FontStore::with_bundled();
    let s = span("Hello", "inter-400-normal", 16.0, 0x000000FF);
    {
        // An empty chain leaves only the authored run family.
        assert!(fonts.fallback_for(400, false).is_none());
        let style = span_to_text_style(&fonts, &s);
        let fams = style.font_families();
        let families: Vec<&str> = fams.iter().collect();
        assert_eq!(families, vec!["inter-400-normal"]);
    }

    // Reuse the bundled Inter data under an alias to exercise family ordering
    // without depending on an additional font file.
    let inter = include_bytes!("../../text/text_fonts/Inter-Regular.ttf");
    fonts.register(
        inter,
        "noto-fallback",
        FontFlags {
            is_fallback: true,
            is_emoji: false,
        },
    );
    assert!(
        fonts.fallback_for(400, false).is_some(),
        "registering a fallback must populate the chain"
    );
    let style = span_to_text_style(&fonts, &s);
    let fams = style.font_families();
    let families: Vec<&str> = fams.iter().collect();
    assert_eq!(families.first(), Some(&"inter-400-normal"));
    assert!(
        families.contains(&"noto-fallback"),
        "fallback alias must be appended to the family list, got {families:?}"
    );

    let text = TextData {
        paragraphs: vec![paragraph(vec![span(
            "Hello Świat Привет",
            "inter-400-normal",
            24.0,
            0x000000FF,
        )])],
        ..Default::default()
    };
    let cached = layout_text(&fonts, &text, 400.0, f32::MAX, 1, None);
    assert_eq!(cached.paragraphs.len(), 1);
    assert!(cached.total_height > 0.0);
}

#[test]
fn emoji_alias_is_present_in_run_families_when_registered() {
    // An emoji font registered with is_emoji + is_fallback rides the chain;
    // the run's family list must include it so emoji graphemes can resolve.
    use crate::text::fonts::FontFlags;
    let mut fonts = FontStore::with_bundled();
    let inter = include_bytes!("../../text/text_fonts/Inter-Regular.ttf");
    fonts.register(
        inter,
        "emoji",
        FontFlags {
            is_fallback: true,
            is_emoji: true,
        },
    );
    let s = span("hi", "inter-400-normal", 16.0, 0x000000FF);
    let style = span_to_text_style(&fonts, &s);
    let fams = style.font_families();
    let families: Vec<&str> = fams.iter().collect();
    assert!(families.contains(&"emoji"), "got {families:?}");
    // Not duplicated even though it's both is_fallback and is_emoji.
    assert_eq!(families.iter().filter(|f| **f == "emoji").count(), 1);
}

// ─────────────────────── GEOMETRY READ-BACK (C.1) ──────────────────────

/// Build a two-paragraph node where each span's `pm_start` follows PM's
/// position model (position 0 inside `doc`; +1 to enter each paragraph block;
/// text contributes `text.length`). Paragraph 1 = "Hello" (pm 1..6), close +1
/// (pm 6), open next +1 → "World" at pm 7..12.
fn two_paragraph_node() -> TextData {
    let mut p1 = span("Hello", "inter-400-normal", 24.0, 0x000000FF);
    p1.pm_start = 1;
    let mut p2 = span("World", "inter-400-normal", 24.0, 0x000000FF);
    p2.pm_start = 7;
    TextData {
        paragraphs: vec![paragraph(vec![p1]), paragraph(vec![p2])],
        ..Default::default()
    }
}

#[test]
fn paragraph_layout_exposes_carets_hit_positions_and_selection() {
    let fonts = FontStore::with_bundled();
    let cached = layout_text(&fonts, &two_paragraph_node(), 1000.0, f32::MAX, 1, None);
    assert_eq!(cached.pm_ranges.len(), 2);
    assert_eq!(cached.pm_ranges[0].pm_start, 1);
    assert_eq!(cached.pm_ranges[0].code_unit_len, 5);
    assert_eq!(cached.pm_ranges[1].pm_start, 7);
    assert_eq!(cached.pm_ranges[1].code_unit_len, 5);
    // No textCase transform → identity mapping (no per-paragraph map).
    assert!(cached.pm_ranges[0].source_to_painted.is_none());
    assert!(cached.pm_ranges[1].source_to_painted.is_none());

    // Within paragraph 1: caret advances left-to-right.
    let (x0, y0, h0) = caret_rect_for(&cached, 1); // before 'H'
    let (x1, _, _) = caret_rect_for(&cached, 2); // before 'e'
    assert!(
        x1 > x0,
        "caret should advance within a paragraph: {x0} -> {x1}"
    );
    assert!(h0 > 0.0, "caret height should be positive");
    // Paragraph 2's caret sits BELOW paragraph 1 (stacked block offset).
    let (_, y_p2, _) = caret_rect_for(&cached, 7); // before 'W'
    assert!(
        y_p2 > y0,
        "second paragraph caret is below the first: {y0} -> {y_p2}"
    );
    // The second paragraph's first-char y matches its block offset region.
    assert!(y_p2 >= cached.block_offsets[1] - 1.0);

    // pm 7 is the start of paragraph 2: the caret lands on paragraph 2's
    // leading edge, not paragraph 1's trailing edge (different y).
    let (_, y_p1_end, _) = caret_rect_for(&cached, 6); // end of paragraph 1
    assert!(y_p2 > y_p1_end, "boundary yields to the next line");

    // Select from inside paragraph 1 (pm 3) through inside paragraph 2 (pm 9).
    let rects = selection_rects_for(&cached, 3, 9);
    assert!(
        rects.len() >= 2,
        "selection touches both paragraphs: {rects:?}"
    );
    // Rects on different lines have different y (one per paragraph here).
    let ys: Vec<f32> = rects.iter().map(|r| r.1).collect();
    assert!(
        ys.windows(2).any(|w| (w[0] - w[1]).abs() > 0.5),
        "selection rects span more than one line: {ys:?}"
    );
    // Every rect has positive extent, and a collapsed selection has none.
    assert!(rects.iter().all(|r| r.2 > 0.0 && r.3 > 0.0));
    assert!(selection_rects_for(&cached, 4, 4).is_empty());

    // For several PM positions, the caret rect's point maps back to the pos.
    for pm in [1u32, 2, 3, 4, 7, 8, 9] {
        let (x, y, h) = caret_rect_for(&cached, pm);
        // Probe slightly to the RIGHT of the caret + mid-height so we land
        // squarely inside the following glyph's cell, not on the boundary.
        let probe_x = x + 1.0;
        let probe_y = y + h * 0.5;
        let got = pm_pos_at_point(&cached, probe_x, probe_y);
        assert_eq!(got, pm, "point round-trip for pm {pm}: got {got}");
    }

    // A point well above the text resolves into paragraph 1 (pm 1..6).
    let pos = pm_pos_at_point(&cached, 0.0, -100.0);
    assert!((1..=6).contains(&pos), "clamped into paragraph 1: {pos}");
}

#[test]
fn caret_maps_through_upper_textcase_length_change() {
    // 'ß' → "SS" under UPPER: source 1 code unit, painted 2. The source→painted
    // map must let the caret land correctly past the transformed run.
    let fonts = FontStore::with_bundled();
    let mut s = span("aßb", "inter-400-normal", 24.0, 0x000000FF);
    s.pm_start = 1;
    s.text_case = TextCase::Upper;
    let text = TextData {
        paragraphs: vec![paragraph(vec![s])],
        ..Default::default()
    };
    let cached = layout_text(&fonts, &text, 1000.0, f32::MAX, 1, None);
    // A length-changing transform builds the per-paragraph source→painted map.
    let range = &cached.pm_ranges[0];
    assert_eq!(range.code_unit_len, 3, "source is 3 code units: a ß b");
    let map = range.source_to_painted.as_ref().expect("transform map");
    // source offsets: 0(a) 1(ß) 2(b) 3(end) → painted: 0 1 3 4 ('A' 'SS' 'B').
    assert_eq!(map, &vec![0, 1, 3, 4]);
    // Caret before 'b' (source pm 3) must sit AFTER the painted "SS" (2 units).
    let (x_before_ss, _, _) = caret_rect_for(&cached, 2); // before ß → after 'A'
    let (x_before_b, _, _) = caret_rect_for(&cached, 3); // before b → after "SS"
    assert!(
        x_before_b > x_before_ss,
        "caret advances across the 2-unit painted 'SS': {x_before_ss} -> {x_before_b}"
    );
}

#[test]
fn snapshot_serializes_per_paragraph_lines_and_runs() {
    let fonts = FontStore::with_bundled();
    let text = two_paragraph_node();
    let cached = layout_text(&fonts, &text, 1000.0, f32::MAX, 1, None);
    let buf = serialize_layout_snapshot(&cached, &text, 0.0, 731);
    assert_eq!(u64::from_le_bytes(buf[1..9].try_into().unwrap()), 731);
    // Header: version byte, the explicit writer revision, then line_count.
    assert_eq!(buf[0], LAYOUT_SNAPSHOT_VERSION);
    assert_ne!(cached.version, 731);
    let line_count = u32::from_le_bytes(buf[9..13].try_into().unwrap());
    assert_eq!(line_count, 2);
    // First line: read block_start, baseline, height, x_origin, pm_start,
    // pm_end, run_count (offset starts after the version byte).
    let mut off = 13usize;
    let read_f32 = |b: &[u8], o: usize| f32::from_le_bytes(b[o..o + 4].try_into().unwrap());
    let read_u32 = |b: &[u8], o: usize| u32::from_le_bytes(b[o..o + 4].try_into().unwrap());
    let block_start = read_f32(&buf, off);
    let baseline = read_f32(&buf, off + 4);
    let height = read_f32(&buf, off + 8);
    let _x_origin = read_f32(&buf, off + 12);
    let pm_start = read_u32(&buf, off + 16);
    let pm_end = read_u32(&buf, off + 20);
    let run_count = read_u32(&buf, off + 24);
    let first_metrics = cached.paragraphs[0].get_line_metrics_at(0).unwrap();
    assert!(
        (block_start - (first_metrics.baseline - first_metrics.ascent) as f32).abs() < 0.01,
        "first visual line starts at its painted top"
    );
    assert!(baseline > 0.0 && height > 0.0);
    assert_eq!(pm_start, 1);
    assert_eq!(pm_end, 6);
    assert_eq!(run_count, 1);
    off += 28;
    // First (only) run of line 0: pm 1..6, positive width.
    let run_pm_start = read_u32(&buf, off);
    let run_pm_end = read_u32(&buf, off + 4);
    let _x_offset = read_f32(&buf, off + 8);
    let width = read_f32(&buf, off + 12);
    assert_eq!(run_pm_start, 1);
    assert_eq!(run_pm_end, 6);
    assert!(width > 0.0, "run has a measured width");
    off += 16;
    // sourceText: "Hello" (5 bytes, pre-textCase).
    let src_len = read_u32(&buf, off) as usize;
    off += 4;
    assert_eq!(src_len, 5);
    assert_eq!(&buf[off..off + src_len], b"Hello");
    off += src_len;
    let painted_len = read_u32(&buf, off) as usize;
    off += 4;
    assert_eq!(&buf[off..off + painted_len], b"Hello");
    off += painted_len;
    // step_count == source code units == 5; advances strictly increasing,
    // run-local (relative to the run's own left edge, first ~ width of 'H').
    let step_count = read_u32(&buf, off) as usize;
    off += 4;
    assert_eq!(step_count, 5);
    let mut prev_advance = 0.0_f32;
    for i in 0..step_count {
        let src_cu = read_u32(&buf, off);
        let advance = read_f32(&buf, off + 4);
        off += 8;
        assert_eq!(src_cu, i as u32, "step source offset is its index");
        assert!(
            advance > prev_advance,
            "glyph advances increase: {prev_advance} -> {advance}"
        );
        prev_advance = advance;
    }
    // The last step's advance ≈ the run width (cumulative trailing edge).
    assert!((prev_advance - width).abs() < 0.5);
}

#[test]
fn snapshot_keeps_authored_text_and_exposes_the_exact_textcase_paint() {
    let fonts = FontStore::with_bundled();
    for (source, text_case, expected_paint) in [
        ("aßb", TextCase::Upper, "ASSB"),
        ("HeLLo", TextCase::Lower, "hello"),
        ("hello world", TextCase::Title, "Hello World"),
        ("abc", TextCase::SmallCaps, "abc"),
    ] {
        let mut s = span(source, "inter-400-normal", 24.0, 0x000000FF);
        s.pm_start = 1;
        s.text_case = text_case;
        let text = TextData {
            paragraphs: vec![paragraph(vec![s])],
            ..Default::default()
        };
        let cached = layout_text(&fonts, &text, 1000.0, f32::MAX, 17, None);
        let buf = serialize_layout_snapshot(&cached, &text, 0.0, cached.version);
        let read_u32 = |offset: usize| {
            u32::from_le_bytes(buf[offset..offset + 4].try_into().unwrap()) as usize
        };
        let mut offset = 13 + 28 + 16;
        let source_len = read_u32(offset);
        offset += 4;
        assert_eq!(
            &buf[offset..offset + source_len],
            source.as_bytes(),
            "authored source remains unchanged for {text_case:?}",
        );
        offset += source_len;
        let painted_len = read_u32(offset);
        offset += 4;
        assert_eq!(
            &buf[offset..offset + painted_len],
            expected_paint.as_bytes(),
            "snapshot exposes exact painted text for {text_case:?}",
        );
    }
}

#[test]
fn snapshot_serializes_wrapped_visual_lines_in_painted_coordinates() {
    let fonts = FontStore::with_bundled();
    let mut s = span(
        "The quick brown fox jumps over the lazy dog",
        "inter-400-normal",
        24.0,
        0x000000FF,
    );
    s.pm_start = 1;
    let text = TextData {
        paragraphs: vec![paragraph(vec![s])],
        ..Default::default()
    };
    let cached = layout_text(&fonts, &text, 150.0, 300.0, 91, None);
    let visual_lines = cached.paragraphs[0].get_line_metrics();
    assert!(visual_lines.len() > 1, "fixture must wrap");

    let v_offset = 37.0;
    let buf = serialize_layout_snapshot(&cached, &text, v_offset, cached.version);
    let line_count = u32::from_le_bytes(buf[9..13].try_into().unwrap()) as usize;
    assert_eq!(line_count, visual_lines.len());

    let first_block_start = f32::from_le_bytes(buf[13..17].try_into().unwrap());
    let first_baseline = f32::from_le_bytes(buf[17..21].try_into().unwrap());
    let metrics = &visual_lines[0];
    assert!(
        (first_block_start
            - (v_offset + cached.block_offsets[0] + metrics.baseline as f32
                - metrics.ascent as f32))
            .abs()
            < 0.01
    );
    assert!(
        (first_baseline - (v_offset + cached.block_offsets[0] + metrics.baseline as f32)).abs()
            < 0.01
    );
}

#[test]
fn snapshot_preserves_center_and_right_alignment_with_vertical_paint_offsets() {
    let fonts = FontStore::with_bundled();
    for align in [TextAlign::Center, TextAlign::Right] {
        let mut first = span("AV ", "inter-400-normal", 24.0, 0x000000FF);
        first.pm_start = 1;
        let mut second = span("To", "inter-700-normal", 24.0, 0x000000FF);
        second.pm_start = 4;
        second.font_weight = 700;
        let mut para = paragraph(vec![first, second]);
        para.align = align;
        let text = TextData {
            paragraphs: vec![para],
            auto_resize: AutoResize::Fixed,
            vertical_align: VerticalAlign::Bottom,
            ..Default::default()
        };
        let cached = layout_text(&fonts, &text, 300.0, 180.0, 92, None);
        let metrics = cached.paragraphs[0].get_line_metrics_at(0).unwrap();
        assert!(
            metrics.left > 0.0,
            "fixture must carry horizontal alignment"
        );

        let v_offset = 180.0 - cached.total_height;
        let buf = serialize_layout_snapshot(&cached, &text, v_offset, cached.version);
        let block_start = f32::from_le_bytes(buf[13..17].try_into().unwrap());
        let x_origin = f32::from_le_bytes(buf[25..29].try_into().unwrap());
        assert!(
            (block_start
                - (v_offset + cached.block_offsets[0] + metrics.baseline as f32
                    - metrics.ascent as f32))
                .abs()
                < 0.01
        );
        assert!(
            (x_origin - (cached.x_origins[0] + metrics.left as f32)).abs() < 0.01,
            "{align:?} line origin must remain in painted coordinates"
        );
    }
}

#[test]
fn snapshot_advances_position_caret_mid_word() {
    // The glyph-complete snapshot must let a caret land BETWEEN glyphs of a
    // word: the precision the editor needs after the flip. We decode the
    // run's advances and check the mid-word offset matches what the discrete
    // `caret_rect_for` query reports for the same PM position (same SkParagraph
    // layout, so they must agree within sub-pixel).
    let fonts = FontStore::with_bundled();
    let mut s = span("Hello", "inter-400-normal", 24.0, 0x000000FF);
    s.pm_start = 1;
    let text = TextData {
        paragraphs: vec![paragraph(vec![s])],
        ..Default::default()
    };
    let cached = layout_text(&fonts, &text, 1000.0, f32::MAX, 1, None);
    let buf = serialize_layout_snapshot(&cached, &text, 0.0, cached.version);

    // Walk to the run's advances (header + line header + run header + source).
    let read_f32 = |b: &[u8], o: usize| f32::from_le_bytes(b[o..o + 4].try_into().unwrap());
    let read_u32 = |b: &[u8], o: usize| u32::from_le_bytes(b[o..o + 4].try_into().unwrap());
    let mut off = 13usize + 24 + 4; // version+revision+count, line geom, run_count
    off += 16; // run pm_start/pm_end/x_offset/width
    let x_offset = read_f32(&buf, off - 8);
    let src_len = read_u32(&buf, off) as usize;
    off += 4 + src_len;
    let painted_len = read_u32(&buf, off) as usize;
    off += 4 + painted_len;
    let step_count = read_u32(&buf, off) as usize;
    off += 4;
    let mut advances = Vec::with_capacity(step_count);
    for _ in 0..step_count {
        advances.push(read_f32(&buf, off + 4));
        off += 8;
    }

    // Caret before 'l' (the 3rd char, pm 3 → run-local source offset 2): the
    // run-local x is advances[2 - 1] (trailing edge of source unit 1, 'e').
    // The discrete caret query for pm 3 reports the same paragraph-local x.
    let mid_local = x_offset + advances[1];
    let (caret_x, _, _) = caret_rect_for(&cached, 3);
    assert!(
        (mid_local - caret_x).abs() < 0.5,
        "snapshot advance positions caret mid-word: {mid_local} vs query {caret_x}"
    );
}

#[test]
fn snapshot_advances_track_multi_run_line() {
    // Two runs on one paragraph (regular + bold). The second run's advances
    // are RUN-LOCAL (start near 0), and the second run's x_offset accounts for
    // the first run's width, so a caret across the run boundary is precise.
    let fonts = FontStore::with_bundled();
    let mut r0 = span("Hello ", "inter-400-normal", 24.0, 0x000000FF);
    r0.pm_start = 1;
    let mut r1 = span("World", "inter-700-normal", 24.0, 0x000000FF);
    r1.pm_start = 7;
    r1.font_weight = 700;
    let text = TextData {
        paragraphs: vec![paragraph(vec![r0, r1])],
        ..Default::default()
    };
    let cached = layout_text(&fonts, &text, 1000.0, f32::MAX, 1, None);
    let buf = serialize_layout_snapshot(&cached, &text, 0.0, cached.version);

    let read_f32 = |b: &[u8], o: usize| f32::from_le_bytes(b[o..o + 4].try_into().unwrap());
    let read_u32 = |b: &[u8], o: usize| u32::from_le_bytes(b[o..o + 4].try_into().unwrap());
    // Skip version + line_count + line geom (24) → run_count.
    let mut off = 13usize + 24;
    let run_count = read_u32(&buf, off);
    off += 4;
    assert_eq!(run_count, 2);
    // Run 0.
    let r0_x_offset = read_f32(&buf, off + 8);
    let r0_width = read_f32(&buf, off + 12);
    off += 16;
    let r0_src_len = read_u32(&buf, off) as usize;
    off += 4 + r0_src_len;
    let r0_painted_len = read_u32(&buf, off) as usize;
    off += 4 + r0_painted_len;
    let r0_steps = read_u32(&buf, off) as usize;
    off += 4 + r0_steps * 8;
    assert!(r0_x_offset.abs() < 0.5, "first run starts at the line left");
    // Run 1: x_offset ≈ run 0's right edge; its advances are run-local.
    let r1_x_offset = read_f32(&buf, off + 8);
    off += 16;
    let r1_src_len = read_u32(&buf, off) as usize;
    assert_eq!(&buf[off + 4..off + 4 + r1_src_len], b"World");
    off += 4 + r1_src_len;
    let r1_painted_len = read_u32(&buf, off) as usize;
    off += 4 + r1_painted_len;
    let r1_steps = read_u32(&buf, off) as usize;
    off += 4;
    let first_advance = read_f32(&buf, off + 4);
    assert!(
        r1_x_offset >= r0_x_offset + r0_width - 0.5,
        "second run is offset past the first: {r1_x_offset} vs {}",
        r0_x_offset + r0_width
    );
    assert!(
        r1_steps == 5 && first_advance > 0.0,
        "run-local advances start near 0"
    );
    // Caret at the run boundary (pm 7, start of "World"): the snapshot places
    // it at run1.x_offset, matching the discrete query.
    let (caret_x, _, _) = caret_rect_for(&cached, 7);
    assert!(
        (r1_x_offset - caret_x).abs() < 1.0,
        "run-boundary caret matches: snapshot {r1_x_offset} vs query {caret_x}"
    );
}

#[test]
fn truncated_tail_caret_clamps_to_visible_edge() {
    // A single-line-budget ellipsized paragraph: a caret PM pos in the HIDDEN
    // tail must clamp to the visible trailing edge (not index past the painted
    // glyphs → empty rect / NaN). With max_lines = 1 the wrapped text past the
    // first visible line is ellipsized away.
    let fonts = FontStore::with_bundled();
    let mut s = span(
        "The quick brown fox jumps over the lazy dog again and again",
        "inter-400-normal",
        24.0,
        0x000000FF,
    );
    s.pm_start = 1;
    let text = TextData {
        paragraphs: vec![paragraph(vec![s])],
        truncation: TextTruncation::Ending,
        max_lines: Some(1),
        ..Default::default()
    };
    // Narrow box forces wrapping; box height irrelevant (max_lines caps it).
    let cached = layout_text(&fonts, &text, 160.0, f32::MAX, 1, None);
    // The paragraph was ellipsized → a painted cap is recorded.
    let cap = cached.pm_ranges[0]
        .painted_code_unit_len
        .expect("ellipsized paragraph records a painted cap");
    assert!(cap > 0, "painted cap is positive");

    // A caret deep in the hidden tail (near the source end) resolves to a
    // finite rect on the first visible line, at-or-before the visible edge.
    let (x_edge, _, _) = caret_rect_for(&cached, cached.pm_ranges[0].pm_start + cap);
    let tail_pos = cached.pm_ranges[0].pm_start + cached.pm_ranges[0].code_unit_len;
    let (x_tail, y_tail, h_tail) = caret_rect_for(&cached, tail_pos);
    assert!(x_tail.is_finite() && y_tail.is_finite() && h_tail.is_finite());
    assert!(
        x_tail <= x_edge + 0.5,
        "hidden-tail caret clamps to the visible edge: tail {x_tail} <= edge {x_edge}"
    );
    // A selection reaching into the hidden tail still yields finite rects.
    let rects = selection_rects_for(&cached, cached.pm_ranges[0].pm_start, tail_pos);
    assert!(
        !rects.is_empty(),
        "selection into the tail still bands the visible text"
    );
    assert!(rects.iter().all(|r| r.0.is_finite() && r.2.is_finite()));
}

// ───────────── NUMERIC-FONT-ID PUSH PATH (9b.6) ─────────────
//
// The flip bug: the TS serializer writes each span's font as a NUMERIC id
// (`fontIdFor` → 1, 2, …), so a wire span resolves its family to the alias
// `{id}-{weight}-{style}` (see `apply_delta_v2::font_alias`). The font push
// registers Inter's bytes via `register_font(id, face_id, bytes, weight, style)`,
// which keys the face under the SAME alias. These tests prove a span carrying
// the numeric alias resolves to the REAL Inter face (not the fallback), so
// real document text renders as Inter once the push lands.

/// The canonical run→alias the wire span resolves to AND `register_font`
/// keys on: `{id}-{weight}-{style}`, kept in lockstep with the three Rust
/// copies + the TS `fontAlias`.
fn numeric_alias(id: u32, weight: u32, italic: bool) -> String {
    format!("{id}-{weight}-{}", if italic { "italic" } else { "normal" })
}

#[test]
fn font_pushed_under_numeric_id_renders_as_real_inter() {
    // Push Inter under the SERIALIZER's numeric id (id=7): what the bootstrap
    // font-push does via `register_font(7, 7, inter_bytes, 400, normal)`. The wire
    // span carries `font_id=7` → family alias "7-400-normal".
    use crate::text::fonts::FontFlags;
    let inter = include_bytes!("../../text/text_fonts/Inter-Regular.ttf");

    let mut pushed = FontStore::new();
    let alias = numeric_alias(7, 400, false);
    assert!(
        pushed.register(inter, &alias, FontFlags::default()),
        "numeric-id Inter registration must decode"
    );

    // A span carrying the numeric alias (id=7) lays out with positive width:
    // the face resolved + shaped glyphs.
    let text = TextData {
        paragraphs: vec![paragraph(vec![span(
            "The quick brown fox",
            &alias,
            24.0,
            0x000000FF,
        )])],
        ..Default::default()
    };
    let cached = layout_text(&pushed, &text, 1000.0, f32::MAX, 1, None);
    let w = cached.content_width;
    assert!(w > 0.0, "numeric-id Inter must shape glyphs");

    // CROSS-CHECK: the numeric-aliased face IS Inter; its content width
    // matches the SAME text laid out against the bundled literal-alias Inter
    // (same bytes → same face → identical metrics). A fallback/tofu face
    // would measure differently.
    let bundled = FontStore::with_bundled();
    let bundled_text = TextData {
        paragraphs: vec![paragraph(vec![span(
            "The quick brown fox",
            "inter-400-normal",
            24.0,
            0x000000FF,
        )])],
        ..Default::default()
    };
    let bundled_cached = layout_text(&bundled, &bundled_text, 1000.0, f32::MAX, 1, None);
    let bw = bundled_cached.content_width;
    assert!(
        (w - bw).abs() < 0.5,
        "numeric-id face must be Inter (width {w} vs bundled Inter {bw})"
    );
}

#[test]
fn non_bundled_font_pushed_under_numeric_id_changes_production_layout() {
    use crate::text::fonts::FontFlags;
    let lobster =
        include_bytes!("../../../../../testing/e2e/fixtures/fonts/lobster-latin-400-normal.ttf");
    let alias = numeric_alias(5, 400, false);
    let probe = "Crystal 2026";

    let mut pushed = FontStore::with_bundled();
    let unresolved_text = TextData {
        paragraphs: vec![paragraph(vec![span(probe, &alias, 96.0, 0x000000FF)])],
        ..Default::default()
    };
    let fallback_layout = layout_text(&pushed, &unresolved_text, 2000.0, f32::MAX, 1, None);
    assert!(
        pushed.register(lobster, &alias, FontFlags::default()),
        "the exact E2E fixture must decode through the production FontStore"
    );
    let lobster_text = TextData {
        paragraphs: vec![paragraph(vec![span(probe, &alias, 96.0, 0x000000FF)])],
        ..Default::default()
    };
    let lobster_layout = layout_text(&pushed, &lobster_text, 2000.0, f32::MAX, 1, None);

    let inter_text = TextData {
        paragraphs: vec![paragraph(vec![span(
            probe,
            "inter-400-normal",
            96.0,
            0x000000FF,
        )])],
        ..Default::default()
    };
    let inter_layout = layout_text(&pushed, &inter_text, 2000.0, f32::MAX, 1, None);

    let lobster_width = lobster_layout.content_width;
    let fallback_width = fallback_layout.content_width;
    let inter_width = inter_layout.content_width;
    assert!(lobster_width > 0.0);
    assert!(
        (lobster_width - fallback_width).abs() > 1.0,
        "a late numeric Lobster registration must replace the collection's cached miss: {lobster_width} vs {fallback_width}"
    );
    assert!((fallback_width - inter_width).abs() < 0.5);
}

#[test]
fn logical_font_family_keeps_canonical_face_when_subset_arrives_later() {
    use crate::text::fonts::FontFlags;
    let lobster =
        include_bytes!("../../../../../testing/e2e/fixtures/fonts/lobster-latin-400-normal.ttf");
    let inter = include_bytes!("../../text/text_fonts/Inter-Regular.ttf");
    let family_alias = numeric_alias(5, 400, false);
    let subset_alias = format!("{family_alias}@2147483648");
    let probe = "Crystal 2026";

    let mut family = FontStore::new();
    assert!(family.register_family_face(
        lobster,
        &family_alias,
        &family_alias,
        true,
        FontFlags::default(),
    ));
    assert!(family.register_family_face(
        inter,
        &family_alias,
        &subset_alias,
        false,
        FontFlags::default(),
    ));

    let actual = TextData {
        paragraphs: vec![paragraph(vec![span(
            probe,
            &family_alias,
            96.0,
            0x000000FF,
        )])],
        ..Default::default()
    };
    let actual_layout = layout_text(&family, &actual, 2000.0, f32::MAX, 1, None);

    let mut lobster_reference = FontStore::new();
    assert!(lobster_reference.register(lobster, "lobster-reference", FontFlags::default(),));
    let expected = TextData {
        paragraphs: vec![paragraph(vec![span(
            probe,
            "lobster-reference",
            96.0,
            0x000000FF,
        )])],
        ..Default::default()
    };
    let expected_layout = layout_text(&lobster_reference, &expected, 2000.0, f32::MAX, 1, None);

    let actual_width = actual_layout.content_width;
    let expected_width = expected_layout.content_width;
    assert!(
        (actual_width - expected_width).abs() < 0.5,
        "a later subset face must not replace the canonical face: {actual_width} vs {expected_width}",
    );
}

#[test]
fn logical_font_family_uses_secondary_face_for_a_missing_script() {
    use crate::text::fonts::FontFlags;
    let lobster =
        include_bytes!("../../../../../testing/e2e/fixtures/fonts/lobster-latin-400-normal.ttf");
    let inter = include_bytes!("../../text/text_fonts/Inter-Regular.ttf");
    let family_alias = numeric_alias(5, 400, false);
    let subset_alias = format!("{family_alias}@2147483648");
    let probe = "Ж";

    let mut family = FontStore::new();
    assert!(family.register_family_face(
        lobster,
        &family_alias,
        &family_alias,
        true,
        FontFlags::default(),
    ));
    assert!(family.register_family_face(
        inter,
        &family_alias,
        &subset_alias,
        false,
        FontFlags::default(),
    ));
    let actual = TextData {
        paragraphs: vec![paragraph(vec![span(
            probe,
            &family_alias,
            96.0,
            0x000000FF,
        )])],
        ..Default::default()
    };
    let actual_layout = layout_text(&family, &actual, 2000.0, f32::MAX, 1, None);

    let mut inter_reference = FontStore::new();
    assert!(inter_reference.register(inter, "inter-reference", FontFlags::default(),));
    let expected = TextData {
        paragraphs: vec![paragraph(vec![span(
            probe,
            "inter-reference",
            96.0,
            0x000000FF,
        )])],
        ..Default::default()
    };
    let expected_layout = layout_text(&inter_reference, &expected, 2000.0, f32::MAX, 1, None);

    let actual_width = actual_layout.content_width;
    let expected_width = expected_layout.content_width;
    assert!(
        (actual_width - expected_width).abs() < 0.5,
        "a glyph absent from the canonical face must resolve through the family's secondary face: {actual_width} vs {expected_width}",
    );
}

#[test]
fn span_weight_and_style_select_the_matching_numeric_face() {
    // Each (weight, style) slot pushes under its own numeric alias. The span's
    // weight/style build the alias it resolves to: proving the push must use
    // the face whose weight/style match the id's tuple (the cross-check the TS
    // round-trip test asserts on the write side).
    use crate::text::fonts::FontFlags;
    let inter = include_bytes!("../../text/text_fonts/Inter-Regular.ttf");

    let mut fonts = FontStore::new();
    // The four bundled slots, registered under the numeric scheme (ids the
    // serializer would assign to Inter's four tuples).
    for (id, weight, italic) in [
        (1u32, 400u32, false),
        (2, 700, false),
        (3, 400, true),
        (4, 700, true),
    ] {
        let alias = numeric_alias(id, weight, italic);
        assert!(fonts.register(inter, &alias, FontFlags::default()));
        assert!(fonts.uses_family(&alias));
    }

    // A bold-italic span (id=4) resolves its own numeric alias, not another
    // slot's: `span_to_text_style` puts the run's own family first.
    let mut s = span(
        "Bold italic",
        &numeric_alias(4, 700, true),
        22.0,
        0x000000FF,
    );
    s.font_weight = 700;
    s.italic = true;
    let style = span_to_text_style(&fonts, &s);
    let fams = style.font_families();
    let families: Vec<&str> = fams.iter().collect();
    assert_eq!(families.first(), Some(&"4-700-italic"));
}

#[test]
fn single_line_ink_survives_the_signed_16_bit_glyph_boundary() {
    assert_full_single_line_ink(32_768);
}

#[test]
fn single_line_ink_survives_the_unsigned_16_bit_glyph_boundary() {
    assert_full_single_line_ink(65_536);
}

fn assert_full_single_line_ink(glyph_count: usize) {
    let fonts = FontStore::with_bundled();
    let text = TextData {
        paragraphs: vec![paragraph(vec![span(
            &"x".repeat(glyph_count),
            "inter-400-normal",
            16.0,
            0x000000FF,
        )])],
        ..Default::default()
    };
    let cached = layout_text(&fonts, &text, 2_000_000.0, 80.0, 1, None);
    assert!(cached.content_width > glyph_count as f32);
    let ink = cached.paint_ink.expect("a line of x glyphs paints ink");
    assert!(
        (ink.right() - cached.content_width).abs() < 16.0,
        "ink must reach the last of {glyph_count} glyphs: {ink:?} vs {}",
        cached.content_width,
    );
}

/// The rect the tile index, the tile cull and the export framing cover for a text
/// node. It NEVER shrinks below the box, it grows to the laid-out block, and it
/// grows to the ink in all FOUR directions: a text node that is indexed only for
/// the tiles its box touches is pruned by the paint walk in every tile its marks
/// escape into, which is the "ragged cut" bug, in whichever direction it happens.
#[test]
fn text_paint_extent_covers_the_box_the_block_and_the_ink() {
    let fonts = FontStore::with_bundled();
    let text = TextData {
        paragraphs: vec![paragraph(vec![span(
            "Overflow",
            "inter-400-normal",
            100.0,
            0x000000FF,
        )])],
        auto_resize: AutoResize::Fixed,
        ..Default::default()
    };

    // No cached layout yet (first frame, before the pre-pass) → the box alone. The
    // pre-pass re-derives this node's range the moment it lays out.
    assert_eq!(
        text_paint_extent(Some(&text), 40.0, 80.0, None),
        [0.0, 0.0, 40.0, 80.0],
    );

    // 100 px glyphs in a 40 × 80 box: the block is taller than the box AND the ink
    // reaches left of the origin and right of the box.
    let cached = layout_text(&fonts, &text, 40.0, 80.0, 1, None);
    let ink = cached.paint_ink.expect("the payload paints ink");
    let [l, t, r, b] = text_paint_extent(Some(&text), 40.0, 80.0, Some(&cached));
    assert!(l <= ink.x && l <= 0.0, "left {l} vs ink {ink:?}");
    assert!(t <= ink.y && t <= 0.0, "top {t} vs ink {ink:?}");
    assert!(
        r >= ink.x + ink.width && r >= 40.0,
        "right {r} vs ink {ink:?}",
    );
    assert!(
        b >= ink.y + ink.height && b >= cached.total_height.max(80.0),
        "bottom {b} vs ink {ink:?}, block {}",
        cached.total_height,
    );
    // The reference payload overflows on more than one side.
    assert!(
        r > 40.0,
        "the reference payload must overflow to the RIGHT: {r}"
    );
}

/// A FIXED box with slack distributes it as a vertical-align shift, and the
/// extent has to describe where the glyphs were actually drawn: the same shift
/// `paint_text` applies. The auto modes hug their content, so there is no slack
/// and no shift.
#[test]
fn text_paint_extent_follows_the_vertical_align_shift() {
    let fonts = FontStore::with_bundled();
    // A 10 px line box for 20 px glyphs, so the descender hangs below the block
    // whatever the platform's glyph scaler: at the font's own line height a
    // hinted FreeType `g` (Linux, the browser) ends inside it.
    let mut run = span("Ag", "inter-400-normal", 20.0, 0x000000FF);
    run.line_height = 10.0;
    run.line_height_unit = LineHeightUnit::Px;
    let mut text = TextData {
        paragraphs: vec![paragraph(vec![run])],
        auto_resize: AutoResize::Fixed,
        vertical_align: VerticalAlign::Bottom,
        ..Default::default()
    };
    let cached = layout_text(&fonts, &text, 400.0, 400.0, 1, None);
    assert!(
        cached.total_height < 400.0,
        "the fixture must leave slack to distribute: {}",
        cached.total_height,
    );

    let bottom_aligned = text_paint_extent(Some(&text), 400.0, 400.0, Some(&cached));
    text.vertical_align = VerticalAlign::Top;
    let top_aligned = text_paint_extent(Some(&text), 400.0, 400.0, Some(&cached));

    // Top-aligned, the block fits inside the box, so the extent IS the box.
    assert_eq!(top_aligned[3], 400.0);
    // Bottom-aligned, the whole block is pushed to the foot of the box, and
    // whatever the ink hangs below its own block now hangs below the BOX. The
    // amount is the ink's own overhang, not a pad.
    let ink = cached.paint_ink.expect("glyphs");
    let ink_below_block = (ink.y + ink.height - cached.total_height).max(0.0);
    assert!(
        ink_below_block > 0.0,
        "the fixture must have a descender: {ink:?}"
    );
    assert_eq!(bottom_aligned[3], 400.0 + ink_below_block);
    assert!(
        bottom_aligned[1] >= top_aligned[1],
        "bottom-aligned ink starts lower: {bottom_aligned:?} vs {top_aligned:?}",
    );

    // An AUTO mode has no slack to distribute, so the shift is zero whatever the
    // alignment says.
    text.auto_resize = AutoResize::AutoBoth;
    text.vertical_align = VerticalAlign::Bottom;
    assert_eq!(
        text_paint_extent(Some(&text), 400.0, 400.0, Some(&cached)),
        top_aligned,
    );
}

/// An authored underline is not a glyph, so glyph bounds cannot see it, and
/// `decoration_offset` / `decoration_thickness` are per-run with no ceiling, so
/// no constant can stand in for them. The node paints that band, so the ink and
/// the extent both have to reach it.
#[test]
fn authored_decorations_are_part_of_the_painted_ink() {
    let fonts = FontStore::with_bundled();
    let plain_span = span("Underlined", "inter-400-normal", 100.0, 0x000000FF);
    let plain = TextData {
        paragraphs: vec![paragraph(vec![plain_span.clone()])],
        ..Default::default()
    };
    let mut underlined_span = plain_span;
    underlined_span.decoration = TextDecoration::Underline;
    underlined_span.decoration_offset = 90.0;
    underlined_span.decoration_thickness = 12.0;
    let underlined = TextData {
        paragraphs: vec![paragraph(vec![underlined_span])],
        ..Default::default()
    };

    let plain_cached = layout_text(&fonts, &plain, f32::MAX, f32::MAX, 1, None);
    let underlined_cached = layout_text(&fonts, &underlined, f32::MAX, f32::MAX, 1, None);
    let plain_ink = plain_cached.paint_ink.expect("glyphs");
    let underlined_ink = underlined_cached.paint_ink.expect("glyphs + the band");

    // The band's own geometry: it hangs off the line box's bottom by the authored
    // offset and then by its own thickness. Sized from those two fields, not from
    // any constant, so doubling either moves this number.
    let line_bottom = plain_cached.total_height;
    assert!(
        underlined_ink.y + underlined_ink.height >= line_bottom + 90.0 + 12.0,
        "the underline band must be inside the ink: {underlined_ink:?}, line bottom {line_bottom}",
    );
    assert!(
        underlined_ink.y + underlined_ink.height > plain_ink.y + plain_ink.height,
        "an underlined run paints lower than the same run without one",
    );

    // …and the extent every clipping consumer reads covers it.
    let [_, _, _, bottom] = text_paint_extent(
        Some(&underlined),
        underlined_cached.content_width,
        underlined_cached.total_height,
        Some(&underlined_cached),
    );
    assert!(
        bottom >= underlined_ink.y + underlined_ink.height,
        "extent bottom {bottom} vs ink {underlined_ink:?}",
    );

    // A run that authors NEITHER field is left to the line box: Skia places the
    // line from the font's own metrics, so no extra reach is added.
    let mut default_span = span("Underlined", "inter-400-normal", 100.0, 0x000000FF);
    default_span.decoration = TextDecoration::Underline;
    let defaulted = TextData {
        paragraphs: vec![paragraph(vec![default_span])],
        ..Default::default()
    };
    let defaulted_cached = layout_text(&fonts, &defaulted, f32::MAX, f32::MAX, 1, None);
    assert_eq!(defaulted_cached.paint_ink, plain_ink.into());
}

/// P0 #2: `paint_text` must apply the text node's OWN opacity, before the
/// fix it ignored the parameter entirely (`paint_text_shadows`, painted
/// right next to it for the same node, already faded correctly, so the
/// bug was an inconsistency WITHIN one node, not a missing concept).
/// CPU-raster (no GPU/Metal needed): draws the same cached layout at
/// three opacities and compares raw pixel buffers directly.
#[test]
fn paint_text_applies_node_opacity_and_hides_glyphs_at_zero() {
    let fonts = FontStore::with_bundled();
    let text = TextData {
        paragraphs: vec![paragraph(vec![span(
            "Opacity",
            "inter-400-normal",
            40.0,
            0x000000FF,
        )])],
        ..Default::default()
    };
    let cached = layout_text(&fonts, &text, 200.0, f32::MAX, 1, None);

    const W: i32 = 64;
    const H: i32 = 64;
    let info = skia_safe::ImageInfo::new_n32_premul((W, H), None);
    let row_bytes = (W * 4) as usize;

    let read_back = |canvas: &skia_safe::Canvas| -> Vec<u8> {
        let mut buf = vec![0u8; row_bytes * H as usize];
        assert!(
            canvas.read_pixels(&info, &mut buf, row_bytes, (0, 0)),
            "read_pixels"
        );
        buf
    };

    let render_at_opacity = |opacity: f32| -> Vec<u8> {
        let mut surface = skia_safe::surfaces::raster_n32_premul((W, H)).expect("raster surface");
        let canvas = surface.canvas();
        canvas.clear(skia_safe::Color::WHITE);
        paint_text(canvas, &cached, 4.0, 4.0, 0.0, opacity);
        read_back(canvas)
    };

    let blank = {
        let mut surface = skia_safe::surfaces::raster_n32_premul((W, H)).expect("raster surface");
        surface.canvas().clear(skia_safe::Color::WHITE);
        read_back(surface.canvas())
    };

    let opaque = render_at_opacity(1.0);
    let faded = render_at_opacity(0.3);
    let invisible = render_at_opacity(0.0);

    assert_ne!(
        opaque, blank,
        "sanity check: opacity 1.0 must actually paint something"
    );
    assert_ne!(
        opaque, faded,
        "opacity 0.3 must NOT be pixel-identical to opacity 1.0 (the fade bug)"
    );
    assert_eq!(
        invisible, blank,
        "opacity 0.0 must paint nothing: identical to an untouched blank canvas"
    );
}

#[test]
fn auto_width_raster_keeps_single_cluster_ink_at_its_natural_x() {
    let fonts = FontStore::with_bundled();
    let render_left_edge = |spacing: f32| -> i32 {
        let mut run = span("\u{00e9}", "inter-400-normal", 100.0, 0x000000FF);
        run.letter_spacing = spacing;
        run.letter_spacing_unit = LetterSpacingUnit::Px;
        let text = TextData {
            auto_resize: AutoResize::AutoBoth,
            paragraphs: vec![paragraph(vec![run])],
            ..Default::default()
        };
        let cached = layout_text(&fonts, &text, f32::MAX, f32::MAX, 1, None);
        const W: i32 = 160;
        const H: i32 = 140;
        let mut surface = skia_safe::surfaces::raster_n32_premul((W, H)).expect("raster surface");
        let canvas = surface.canvas();
        canvas.clear(skia_safe::Color::WHITE);
        paint_text(canvas, &cached, 32.0, 4.0, 0.0, 1.0);

        let info = skia_safe::ImageInfo::new_n32_premul((W, H), None);
        let row_bytes = (W * 4) as usize;
        let mut pixels = vec![0u8; row_bytes * H as usize];
        assert!(canvas.read_pixels(&info, &mut pixels, row_bytes, (0, 0)));
        pixels
            .chunks_exact(4)
            .enumerate()
            .find_map(|(index, pixel)| {
                (pixel[0] < 250 || pixel[1] < 250 || pixel[2] < 250).then_some(index as i32 % W)
            })
            .expect("glyph paints pixels")
    };

    let natural = render_left_edge(0.0);
    assert_eq!(render_left_edge(20.0), natural);
    assert_eq!(render_left_edge(-10.0), natural);
}

// ── CP-D: TEXT (characters) override helpers ────────────────────────────

#[test]
fn override_text_hash_is_stable_and_distinguishes_strings() {
    // Same string → same digest (the pre-pass bake key must match the walk lookup).
    assert_eq!(override_text_hash("Submit"), override_text_hash("Submit"));
    // Different strings → different digests (distinct override layouts).
    assert_ne!(override_text_hash("Submit"), override_text_hash("Go"));
}

#[test]
fn override_text_data_replaces_content_in_the_base_style() {
    // Base node: one paragraph, one span "Base" at 24px / red, the base STYLE.
    let base = TextData {
        paragraphs: vec![paragraph(vec![span(
            "Base",
            "inter-400-normal",
            24.0,
            0xFF0000FF,
        )])],
        ..Default::default()
    };
    let out = override_text_data(&base, "Submit").expect("base has a span");
    assert_eq!(out.paragraphs.len(), 1);
    assert_eq!(
        out.paragraphs[0].spans.len(),
        1,
        "the override collapses to ONE run"
    );
    let s = &out.paragraphs[0].spans[0];
    assert_eq!(s.text, "Submit", "content replaced by the override string");
    // The base style is preserved on the override run.
    assert_eq!(s.font_size, 24.0);
    assert_eq!(s.fills[0].paint, Paint::Solid { rgba: 0xFF0000FF });
    assert_eq!(s.font_alias, "inter-400-normal");
}

#[test]
fn override_text_data_is_none_for_an_empty_doc() {
    // A node with no paragraph/span has no base style → skip gracefully (never panic).
    assert!(override_text_data(&TextData::default(), "x").is_none());
}

#[test]
fn override_layout_differs_from_base_for_a_different_string_and_matches_for_the_same() {
    // The per-(node) override layout is `layout_text(override_text_data(...))`. A
    // DIFFERENT override string yields a DIFFERENT laid-out width than the node's
    // own base text; the SAME string reproduces the base geometry (a no-override
    // instance, string == base, is byte-identical to the base layout).
    let fonts = FontStore::with_bundled();
    let base = TextData {
        paragraphs: vec![paragraph(vec![span(
            "Base",
            "inter-400-normal",
            20.0,
            0x000000FF,
        )])],
        ..Default::default()
    };
    let base_layout = layout_text(&fonts, &base, f32::MAX, f32::MAX, 1, None);

    // A much wider override → a wider laid-out content width.
    let wide = override_text_data(&base, "Submit the whole form now").unwrap();
    let wide_layout = layout_text(&fonts, &wide, f32::MAX, f32::MAX, 1, None);
    assert!(
        wide_layout.content_width > base_layout.content_width + 1.0,
        "a longer override string lays out WIDER than the base: override={} base={}",
        wide_layout.content_width,
        base_layout.content_width,
    );

    // The SAME string as the base reproduces the base geometry.
    let same = override_text_data(&base, "Base").unwrap();
    let same_layout = layout_text(&fonts, &same, f32::MAX, f32::MAX, 1, None);
    assert!(
        (same_layout.content_width - base_layout.content_width).abs() < 0.5,
        "an override equal to the base lays out identically: override={} base={}",
        same_layout.content_width,
        base_layout.content_width,
    );
}

#[test]
fn list_marker_is_included_in_layout_memory_admission() {
    let mut text = TextData {
        paragraphs: vec![paragraph(vec![span(
            "item",
            "inter-400-normal",
            16.0,
            0x000000FF,
        )])],
        ..Default::default()
    };
    for has_stroke in [false, true] {
        text.paragraphs[0].list_style = ListStyle::None;
        let plain = text_layout_working_bytes(&text, has_stroke).unwrap();
        text.paragraphs[0].list_style = ListStyle::Dot;
        let listed = text_layout_working_bytes(&text, has_stroke).unwrap();
        assert!(
            listed >= plain + 64 * 1024,
            "prepared marker needs its own paragraph allowance"
        );
    }
}

// ───────────────────────────── CANONICAL METRICS ─────────────────────────────
//
// The behaviour contract of `render::text::metrics`: the ONE answer to "how
// big is this text", taken from the same layout that paints it.
//
// Fixture numbers are asserted with a small epsilon where the font binary is
// fixed (Inter is crate-bundled, so its advances cannot drift under us), and as
// RELATIONSHIPS wherever a font version legitimately could move the number.
// The letter-spacing rows are the exception that must be exact: they encode a
// measured product defect (SkParagraph emits one trailing gap the reference
// tool does not) and a fix that stops being a fix the moment it is approximate.
mod canonical_metrics {
    use super::super::{
        caret_rect_for, encode_text_layout_metrics, layout_text, measure_text_layout,
        measure_text_layout_payload, selection_rects_for, serialize_layout_snapshot,
        snapshot_text_layout_payload, TextLayoutMeasurementError, TextLayoutMetrics,
        LAYOUT_SNAPSHOT_VERSION, MAX_SYNC_TEXT_MEASUREMENT_BYTES, TEXT_LAYOUT_METRICS_BYTES,
        TEXT_LAYOUT_METRICS_VERSION,
    };
    use crate::scene::paint_data::{
        AutoResize, LetterSpacingUnit, LineHeightUnit, ListStyle, TextAlign, TextCase,
        TextDecoration,
    };
    use crate::text::doc::{TextData, TextParagraph, TextSpan};
    use crate::text::fonts::FontStore;

    /// The Figma capture's reference string. THIRTEEN grapheme clusters, so
    /// letter spacing must land on TWELVE internal boundaries.
    const REFERENCE: &str = "AV To fj Żółć";
    const CLUSTERS: f32 = 13.0;
    const SIZE: f32 = 100.0;

    /// Auto line height for the bundled Inter at 100 px, measured. The reference
    /// tool reports the same 121. Heights are already exact and MUST NOT move.
    const INTER_AUTO_LINE_HEIGHT: f32 = 121.0;

    fn styled(text: &str, line_height: (f32, LineHeightUnit), spacing_percent: f32) -> TextSpan {
        TextSpan {
            font_id: 0,
            font_alias: "inter-400-normal".to_string(),
            pm_start: 0,
            text: text.to_string(),
            font_size: SIZE,
            font_weight: 400,
            fills: vec![crate::scene::paint_data::Fill {
                visible: true,
                opacity: 1.0,
                blend_mode: crate::scene::paint_data::BlendMode::Normal,
                paint: crate::scene::paint_data::Paint::Solid { rgba: 0x000000FF },
            }],
            letter_spacing: spacing_percent,
            letter_spacing_unit: LetterSpacingUnit::Percent,
            line_height: line_height.0,
            line_height_unit: line_height.1,
            italic: false,
            text_case: TextCase::default(),
            decoration: TextDecoration::default(),
            decoration_style: 0,
            decoration_color: 0,
            decoration_thickness: 0.0,
            decoration_offset: 0.0,
        }
    }

    /// One Auto-box payload. An explicit `\n` becomes its own paragraph, which
    /// is exactly what the engine's ProseMirror document produces.
    fn payload(text: &str, line_height: (f32, LineHeightUnit), spacing_percent: f32) -> TextData {
        TextData {
            auto_resize: AutoResize::AutoBoth,
            paragraphs: text
                .split('\n')
                .map(|line| TextParagraph {
                    align: TextAlign::Left,
                    list_style: ListStyle::default(),
                    paragraph_spacing: 0.0,
                    paragraph_indent: 0.0,
                    list_level: 0,
                    wrap_strategy: Default::default(),
                    spans: vec![styled(line, line_height, spacing_percent)],
                })
                .collect(),
            ..Default::default()
        }
    }

    const AUTO: (f32, LineHeightUnit) = (0.0, LineHeightUnit::Auto);

    #[test]
    fn logical_wire_matches_painted_layout_without_building_paint_ink() {
        use super::super::metrics::{encode_text_layout_metrics, logical_metrics};
        use crate::scene::paint_data::TextTruncation;
        let fonts = FontStore::with_bundled();
        for label in [
            REFERENCE,
            " ",
            "",
            "First line wraps here.\nSecond line.",
            "A🚀ß",
        ] {
            for mode in [AutoResize::Fixed, AutoResize::AutoBoth] {
                for truncate in [TextTruncation::None, TextTruncation::Ending] {
                    for spacing in [0.0, 12.0] {
                        let mut text = payload(label, (15.5, LineHeightUnit::Px), spacing);
                        text.auto_resize = mode;
                        text.truncation = truncate;
                        text.max_lines = Some(2);
                        for p in &mut text.paragraphs {
                            p.list_style = ListStyle::Decimal;
                            p.spans[0].decoration = TextDecoration::Underline;
                        }
                        let full = measure_text_layout(&fonts, &text, 82., 33., 42);
                        let logical = logical_metrics(&fonts, &text, 82., 33., 42);
                        assert_eq!(
                            encode_text_layout_metrics(&logical),
                            encode_text_layout_metrics(&full)
                        );
                        assert_eq!(logical.ink_bounds, None);
                        if label == REFERENCE {
                            assert!(full.ink_bounds.is_some());
                        }
                    }
                }
            }
        }
    }

    fn measure(text: &str) -> TextLayoutMetrics {
        measure_text_layout(
            &FontStore::with_bundled(),
            &payload(text, AUTO, 0.0),
            0.0,
            f32::MAX,
            1,
        )
    }

    fn measure_spaced(text: &str, spacing_percent: f32) -> TextLayoutMetrics {
        measure_text_layout(
            &FontStore::with_bundled(),
            &payload(text, AUTO, spacing_percent),
            0.0,
            f32::MAX,
            1,
        )
    }

    fn width(text: &str) -> f32 {
        measure(text).logical_width
    }

    // ── shaping is contextual ───────────────────────────────────────────────

    #[test]
    fn shaped_width_is_not_a_sum_of_separately_measured_characters() {
        // Kerning: the pair is TIGHTER than the two glyphs measured apart. A
        // per-grapheme measurement cannot produce this, so the test fails the
        // moment shaped advances are replaced by a sum.
        assert!(
            width("AV") < width("A") + width("V"),
            "AV must kern tighter than A + V: {} vs {}",
            width("AV"),
            width("A") + width("V"),
        );
        assert!(
            width("To") < width("T") + width("o"),
            "To must kern tighter than T + o: {} vs {}",
            width("To"),
            width("T") + width("o"),
        );
        // `fi` is asserted only as "never WIDER than apart": the crate-bundled
        // Inter applies no ligature narrowing here, while a
        // face that does would make it strictly narrower. Both are correct
        // shaping; a per-grapheme sum that came out wider is not.
        assert!(
            width("fi") <= width("f") + width("i") + 1e-3,
            "fi must not be WIDER than f + i: {} vs {}",
            width("fi"),
            width("f") + width("i"),
        );
    }

    // ── whitespace and explicit newlines stay significant ───────────────────

    #[test]
    fn leading_and_trailing_spaces_widen_the_logical_box() {
        assert!(
            width("A ") > width("A"),
            "a trailing space must widen the box: {} vs {}",
            width("A "),
            width("A"),
        );
        assert!(
            width(" A") > width("A"),
            "a leading space must widen the box: {} vs {}",
            width(" A"),
            width("A"),
        );
        assert!(
            width("A  ") > width("A "),
            "a second trailing space must widen it again: {} vs {}",
            width("A  "),
            width("A "),
        );
        // Both edges together add both spaces.
        assert!(
            (width(" A ") - width("A  ")).abs() < 0.01,
            "one space on each side occupies the same width as two on one: {} vs {}",
            width(" A "),
            width("A  "),
        );
    }

    #[test]
    fn an_explicit_newline_takes_the_widest_line_and_two_line_boxes() {
        let two_lines = measure("A\nVV");
        assert!(
            (two_lines.logical_width - width("VV")).abs() < 0.01,
            "the widest explicit line owns the width: {} vs VV {}",
            two_lines.logical_width,
            width("VV"),
        );
        assert!(
            (two_lines.logical_height - INTER_AUTO_LINE_HEIGHT * 2.0).abs() < 0.01,
            "two explicit lines stack two line boxes: {}",
            two_lines.logical_height,
        );

        let ink = two_lines.ink_bounds.expect("two lines paint ink");
        assert!(
            ink.y + ink.height > INTER_AUTO_LINE_HEIGHT,
            "the ink box must reach into the SECOND line box: {ink:?}",
        );
    }

    // ── per-font Auto height and explicit line height ───────────────────────

    #[test]
    fn auto_line_height_comes_from_font_metrics_and_explicit_px_is_honoured() {
        // Auto for the bundled Inter at 100 px is exactly 121: NOT the 120 a
        // 1.2 multiplier would produce. The multiplier is measurably wrong.
        let fonts = FontStore::with_bundled();
        let measure_height = |text: &str, line_height| {
            measure_text_layout(&fonts, &payload(text, line_height, 0.0), 0.0, f32::MAX, 1)
        };
        let measure_a = measure_height("A", AUTO);
        let measure_ag = measure_height("\u{00c5}g", AUTO);
        for (text, metrics) in [
            ("A", &measure_a),
            ("x", &measure_height("x", AUTO)),
            ("H", &measure_height("H", AUTO)),
            ("\u{00c5}g", &measure_ag),
        ] {
            assert!(
                (metrics.logical_height - INTER_AUTO_LINE_HEIGHT).abs() < 0.01,
                "Auto line height for {text:?} must be {INTER_AUTO_LINE_HEIGHT}, got {}",
                metrics.logical_height,
            );
        }

        let explicit = measure_height("\u{00c5}g", (150.0, LineHeightUnit::Px));
        assert!(
            (explicit.logical_height - 150.0).abs() < 0.01,
            "an explicit 150 px line height must produce a 150 px block: {}",
            explicit.logical_height,
        );
        let first = explicit.first_line.expect("a one-line payload has a line");
        assert!(
            (first.block_size - 150.0).abs() < 0.01,
            "the first line box is the explicit line height: {}",
            first.block_size,
        );
        // Half-leading: the baseline sits BELOW where it would at Auto, because
        // the extra 29 px is split above and below the glyph band.
        let auto_first = measure_ag.first_line.expect("line");
        assert!(
            first.baseline_from_top > auto_first.baseline_from_top,
            "explicit line height adds half-leading above the baseline: {} vs {}",
            first.baseline_from_top,
            auto_first.baseline_from_top,
        );

        let first = measure_a.first_line.expect("a one-line payload has a line");
        assert!(
            (first.block_size - INTER_AUTO_LINE_HEIGHT).abs() < 0.01,
            "first-line block size: {}",
            first.block_size,
        );
        assert!(
            first.baseline_from_top > 0.0 && first.baseline_from_top < first.block_size,
            "baseline {} must lie within the line box {}",
            first.baseline_from_top,
            first.block_size,
        );
    }

    // ── letter-spacing contract ─────────────────────────────────────────────
    //
    // These three are the measured evidence. SkParagraph widens an N-cluster
    // line by N full spacings (half before and half after every cluster); the
    // product contract puts spacing on the N−1 INTERNAL boundaries only.

    #[test]
    fn letter_spacing_changes_only_internal_boundary_widths() {
        let fonts = FontStore::with_bundled();
        let measure_payload = |text: &TextData| measure_text_layout(&fonts, text, 0.0, f32::MAX, 1);
        let base = measure_payload(&payload(REFERENCE, AUTO, 0.0)).logical_width;
        for spacing in [20.0, -10.0] {
            let text = payload(REFERENCE, AUTO, spacing);
            let measured = measure_payload(&text);
            let unit = SIZE * spacing / 100.0;
            let expected = unit * (CLUSTERS - 1.0);
            let delta = measured.logical_width - base;
            assert!(
                (delta - expected).abs() < 0.01,
                "{spacing}% over 13 clusters must affect 12 boundaries ({expected}), got {delta}",
            );
            assert!(
                (measured.logical_height - INTER_AUTO_LINE_HEIGHT).abs() < 0.01,
                "{spacing}% spacing must not change block height",
            );

            if spacing > 0.0 {
                let cached = layout_text(&fonts, &text, f32::MAX, f32::MAX, 1, None);
                assert!(
                    (cached.content_width - measured.logical_width).abs() < 0.01,
                    "the canonical cache and metrics must expose one logical width",
                );
            }
        }

        let mut pixels = payload(REFERENCE, AUTO, 0.0);
        for para in &mut pixels.paragraphs {
            for span in &mut para.spans {
                span.letter_spacing = 20.0;
                span.letter_spacing_unit = LetterSpacingUnit::Px;
            }
        }
        let spaced = measure_payload(&pixels).logical_width;
        assert!(
            (spaced - base - 20.0 * (CLUSTERS - 1.0)).abs() < 0.01,
            "px spacing must also land on 12 boundaries: base {base}, spaced {spaced}",
        );
    }

    #[test]
    fn a_single_grapheme_cluster_gets_no_letter_spacing_at_all() {
        // Zero internal boundaries → zero added width, precomposed or decomposed.
        for text in ["\u{00e9}", "e\u{0301}"] {
            let base = width(text);
            let spaced = measure_spaced(text, 20.0).logical_width;
            assert!(
                (spaced - base).abs() < 0.01,
                "one cluster has no internal boundary, so +20% must add nothing to \
                 {text:?}: base {base}, spaced {spaced}",
            );
        }
    }

    #[test]
    fn auto_width_spacing_preserves_a_single_clusters_natural_left_ink_inset() {
        let fonts = FontStore::with_bundled();
        for text in ["\u{00e9}", "e\u{0301}"] {
            let base = layout_text(
                &fonts,
                &payload(text, AUTO, 0.0),
                f32::MAX,
                f32::MAX,
                1,
                None,
            );
            let base_x = base.paint_ink.expect("base glyph ink").x;
            for spacing in [20.0, -10.0] {
                let spaced = layout_text(
                    &fonts,
                    &payload(text, AUTO, spacing),
                    f32::MAX,
                    f32::MAX,
                    1,
                    None,
                );
                let spaced_x = spaced.paint_ink.expect("spaced glyph ink").x;
                assert!(
                    (spaced_x - base_x).abs() < 0.01,
                    "{text:?} at {spacing}% must preserve its natural left ink inset: \
                     base {base_x}, spaced {spaced_x}",
                );
            }
        }
    }

    #[test]
    fn auto_width_caret_selection_and_snapshot_share_the_corrected_origin() {
        let fonts = FontStore::with_bundled();
        for spacing in [20.0, -10.0] {
            let text = payload("A", AUTO, spacing);
            let cached = layout_text(&fonts, &text, f32::MAX, f32::MAX, 1, None);
            let expected_origin = -(SIZE * spacing / 100.0) / 2.0;

            assert!((cached.x_origins[0] - expected_origin).abs() < 0.01);

            let (caret_x, _, _) = caret_rect_for(&cached, 0);
            let selection_x = selection_rects_for(&cached, 0, 1)[0].0;
            assert!(
                (caret_x - selection_x).abs() < 0.01,
                "caret and selection must share the painted leading edge: {caret_x} vs {selection_x}",
            );

            let snapshot = serialize_layout_snapshot(&cached, &text, 0.0, cached.version);
            assert_eq!(snapshot[0], LAYOUT_SNAPSHOT_VERSION);
            let header_bytes = 1 + std::mem::size_of::<u64>() + std::mem::size_of::<u32>();
            let x_origin_offset = header_bytes + 3 * std::mem::size_of::<f32>();
            let snapshot_origin = f32::from_le_bytes(
                snapshot[x_origin_offset..x_origin_offset + std::mem::size_of::<f32>()]
                    .try_into()
                    .unwrap(),
            );
            let first_run_x_offset = header_bytes
                + 4 * std::mem::size_of::<f32>()
                + 3 * std::mem::size_of::<u32>()
                + 2 * std::mem::size_of::<u32>();
            let run_x = f32::from_le_bytes(
                snapshot[first_run_x_offset..first_run_x_offset + std::mem::size_of::<f32>()]
                    .try_into()
                    .unwrap(),
            );
            assert!(
                (snapshot_origin + run_x - selection_x).abs() < 0.01,
                "snapshot line+run origin {} must equal painted selection {selection_x}",
                snapshot_origin + run_x,
            );
        }
    }

    #[test]
    fn hard_newline_paragraphs_each_remove_their_own_spacing_edges() {
        let fonts = FontStore::with_bundled();
        let text = payload("A\nVV", AUTO, 20.0);
        let cached = layout_text(&fonts, &text, f32::MAX, f32::MAX, 1, None);
        let expected = measure_spaced("VV", 20.0).logical_width;

        assert_eq!(cached.paragraphs.len(), 2);
        assert!(cached.x_origins.iter().all(|x| (*x + 10.0).abs() < 0.01));
        assert!(
            (cached.content_width - expected).abs() < 0.01,
            "the widest corrected hard-newline paragraph owns the node width: {} vs {expected}",
            cached.content_width,
        );
    }

    #[test]
    fn mixed_span_letter_spacing_removes_only_the_two_ends() {
        // THE CONVENTION, pinned. Skia puts S/2 on each side of every cluster,
        // so a boundary between two runs gets the AVERAGE of their rates and the
        // two ENDS get half of the first and half of the last. "ABCD" split as
        // ["AB" at +40%, "CD" at 0%] therefore wants:
        //     A|B  (40 + 40)/2 = 40
        //     B|C  (40 +  0)/2 = 20
        //     C|D  ( 0 +  0)/2 =  0
        //   internal total ......... 60
        // Skia's own total is 2×40 + 2×0 = 80, of which the ends are
        // (40 + 0)/2 = 20. Removing only the LAST run's rate would remove 0 and
        // leave the width 20 px wide, which is exactly the case that
        // distinguishes the two conventions.
        let fonts = FontStore::with_bundled();
        let base = width("ABCD");

        let mut mixed = payload("ABCD", AUTO, 0.0);
        mixed.paragraphs[0].spans = vec![
            styled("AB", AUTO, 40.0),
            TextSpan {
                pm_start: 2,
                ..styled("CD", AUTO, 0.0)
            },
        ];
        let measured = measure_text_layout(&fonts, &mixed, 0.0, f32::MAX, 1).logical_width;
        let cached = layout_text(&fonts, &mixed, f32::MAX, f32::MAX, 1, None);

        assert!(
            (measured - base - 60.0).abs() < 0.01,
            "mixed +40%/0% over 4 clusters must add the three INTERNAL boundaries \
             (40 + 20 + 0 = 60), not Skia's 80 and not the 80 that removing only the \
             last run's rate would leave: base {base}, measured {measured}, \
             delta {}",
            measured - base,
        );
        assert!((cached.x_origins[0] + 20.0).abs() < 0.01);
        assert!((cached.content_width - measured).abs() < 0.01);

        // Reversing the two rates is the mirror image, and pins that the rule
        // reads BOTH ends rather than one of them by luck:
        //     A|B (0+0)/2=0, B|C (0+40)/2=20, C|D (40+40)/2=40 → 60 again.
        let mut reversed = payload("ABCD", AUTO, 0.0);
        reversed.paragraphs[0].spans = vec![
            styled("AB", AUTO, 0.0),
            TextSpan {
                pm_start: 2,
                ..styled("CD", AUTO, 40.0)
            },
        ];
        let mirrored = measure_text_layout(&fonts, &reversed, 0.0, f32::MAX, 1).logical_width;
        assert!(
            (mirrored - measured).abs() < 0.01,
            "the rule is symmetric in the two ends: {measured} vs {mirrored}",
        );
    }

    #[test]
    fn wrapped_mixed_spacing_retains_skias_visual_line_edges() {
        // Characterization: the cache has one origin per logical paragraph, not
        // per visual line. Until that model changes, fixed/auto-height wrapping
        // must retain Skia's outer half-gaps instead of applying a paragraph-wide
        // shift that would only be correct for the first visual line.
        let fonts = FontStore::with_bundled();
        let mut text = payload("AAAA BBBB", AUTO, 0.0);
        text.auto_resize = AutoResize::Fixed;
        text.paragraphs[0].spans = vec![
            styled("AAAA ", AUTO, 40.0),
            TextSpan {
                pm_start: 5,
                ..styled("BBBB", AUTO, -10.0)
            },
        ];
        let cached = layout_text(&fonts, &text, 260.0, f32::MAX, 1, None);

        assert!(cached.paragraphs[0].get_line_metrics().len() > 1);
        assert_eq!(cached.x_origins[0], 0.0);
        assert!(
            (cached.content_width - cached.paragraphs[0].max_intrinsic_width()).abs() < 0.01,
            "wrapped modes retain Skia's uncorrected paragraph-wide intrinsic extent",
        );
    }

    // ── the empty document: a click-created node's FIRST frame ──────────────

    #[test]
    fn an_empty_paragraph_measures_the_line_box_its_style_implies() {
        // A click-created Auto-box node has an empty document, and its first
        // visible frame must already be the right size. Skia sizes a paragraph
        // with no text from the ParagraphStyle DEFAULT (≈14 px → a 17 px line,
        // whatever the run declared) and emits no line metrics at all; both are
        // corrected, so a zero-length run carrying a real style measures exactly
        // the line box that same style produces with text in it.
        let fonts = FontStore::with_bundled();
        for (label, line_height, reference) in [
            ("100px Auto", AUTO, "A"),
            ("100px / 150px", (150.0, LineHeightUnit::Px), "A"),
        ] {
            let mut empty = payload("", line_height, 0.0);
            empty.paragraphs[0].spans = vec![styled("", line_height, 0.0)];
            let measured = measure_text_layout(&fonts, &empty, 0.0, f32::MAX, 1);

            if line_height == AUTO {
                assert!((measured.logical_height - 121.0).abs() < 0.01);
            }

            let mut with_text = payload(reference, line_height, 0.0);
            with_text.paragraphs[0].spans = vec![styled(reference, line_height, 0.0)];
            let expected = measure_text_layout(&fonts, &with_text, 0.0, f32::MAX, 1);

            assert_eq!(
                measured.logical_width, 0.0,
                "{label}: an empty document occupies no width",
            );
            assert!(
                (measured.logical_height - expected.logical_height).abs() < 0.01,
                "{label}: the empty block height must be the styled line height \
                 ({}), not Skia's default: {}",
                expected.logical_height,
                measured.logical_height,
            );
            let first = measured.first_line.unwrap_or_else(|| {
                panic!("{label}: an empty document still has a line to type on")
            });
            let reference_first = expected.first_line.expect("reference line");
            assert!(
                (first.block_size - reference_first.block_size).abs() < 0.01
                    && (first.baseline_from_top - reference_first.baseline_from_top).abs() < 0.01,
                "{label}: the caret's line box must match the one text lands in: \
                 {first:?} vs {reference_first:?}",
            );
            assert!(
                measured.ink_bounds.is_none(),
                "{label}: an empty document paints nothing",
            );
        }

        let mut small = payload("", AUTO, 0.0);
        small.paragraphs[0].spans[0].font_size = 24.0;
        let measured = measure_text_layout(&fonts, &small, 0.0, f32::MAX, 1);
        assert!((measured.logical_height - 29.0).abs() < 0.01);
    }

    #[test]
    fn a_blank_line_between_two_paragraphs_keeps_its_full_height() {
        // Geometry and paint must give the blank paragraph the same styled line
        // height as its neighbours.
        let fonts = FontStore::with_bundled();
        let mut doc = payload(
            "A

B", AUTO, 0.0,
        );
        for para in doc.paragraphs.iter_mut() {
            if para.spans.first().is_some_and(|span| span.text.is_empty()) {
                para.spans = vec![styled("", AUTO, 0.0)];
            }
        }
        let metrics = measure_text_layout(&fonts, &doc, 0.0, f32::MAX, 1);
        assert!(
            (metrics.logical_height - INTER_AUTO_LINE_HEIGHT * 3.0).abs() < 0.01,
            "three line boxes, one of them blank: {}",
            metrics.logical_height,
        );
    }

    #[test]
    fn a_paragraph_with_no_run_at_all_reports_no_line_rather_than_a_guess() {
        // Zero spans carries no style, so there is nothing to measure a line box
        // in. The caller synthesizes a zero-length run carrying the
        // caret's resolved style; until it does, the honest answer is "no line".
        let fonts = FontStore::with_bundled();
        let mut styleless = payload("", AUTO, 0.0);
        styleless.paragraphs[0].spans = Vec::new();
        let metrics = measure_text_layout(&fonts, &styleless, 0.0, f32::MAX, 1);
        assert!(metrics.first_line.is_none());
        assert_eq!(metrics.logical_width, 0.0);
    }

    // ── ink bounds: legal overhang, raster-free ─────────────────────────────

    #[test]
    fn ink_stays_inside_the_logical_box_for_ordinary_latin() {
        // `H`, not `A`: at 100 px the run is at Inter's opsz 32, whose `A` has a
        // left side bearing of 20/2048 em (0.98 px), less than the pixel Skia's
        // glyph bounds round out by, so its reported ink starts at -1 although
        // the outline itself does not overhang.
        let metrics = measure("H");
        let ink = metrics.ink_bounds.expect("H paints ink");
        assert!(ink.x >= 0.0 && ink.y >= 0.0, "no overhang for H: {ink:?}");
        assert!(
            ink.x + ink.width <= metrics.logical_width + 0.01
                && ink.y + ink.height <= metrics.logical_height + 0.01,
            "H's ink fits its own box: ink {ink:?} box {}x{}",
            metrics.logical_width,
            metrics.logical_height,
        );
    }

    #[test]
    fn a_line_height_smaller_than_the_glyph_band_overflows_without_growing_the_box() {
        // The in-repo stand-in for the reference tool's Arabic bottom-overflow
        // row (no Arabic face exists here): a 100 px glyph band inside a 50 px
        // line box must overflow ABOVE and BELOW while the box stays 50.
        let metrics = measure_text_layout(
            &FontStore::with_bundled(),
            &payload("\u{00c5}g", (50.0, LineHeightUnit::Px), 0.0),
            0.0,
            f32::MAX,
            1,
        );
        assert!(
            (metrics.logical_height - 50.0).abs() < 0.01,
            "legal overhang must NOT enlarge the logical node: {}",
            metrics.logical_height,
        );
        let ink = metrics.ink_bounds.expect("Åg paints ink");
        assert!(
            ink.y < 0.0,
            "the ring accent must reach above the line box: {ink:?}",
        );
        assert!(
            ink.y + ink.height > metrics.logical_height,
            "the descender must reach below the line box: {ink:?} box height {}",
            metrics.logical_height,
        );
    }

    #[test]
    fn whitespace_only_text_paints_no_ink() {
        let metrics = measure("   ");
        assert!(
            metrics.logical_width > 0.0,
            "spaces still occupy width: {}",
            metrics.logical_width,
        );
        assert!(
            metrics.ink_bounds.is_none(),
            "spaces paint nothing, so there is no ink box: {:?}",
            metrics.ink_bounds,
        );
    }

    // ── history independence (spec invariant 13) ────────────────────────────

    #[test]
    fn measuring_the_same_payload_twice_gives_the_same_answer() {
        let fonts = FontStore::with_bundled();
        let series = [("A", 0.0), (REFERENCE, 0.0), (REFERENCE, 20.0), ("A", 0.0)];
        let geometry = |metrics: &TextLayoutMetrics| {
            (
                metrics.logical_width.to_bits(),
                metrics.logical_height.to_bits(),
            )
        };
        let forward: Vec<_> = series
            .iter()
            .enumerate()
            .map(|(index, (text, spacing))| {
                geometry(&measure_text_layout(
                    &fonts,
                    &payload(text, AUTO, *spacing),
                    0.0,
                    f32::MAX,
                    index as u32 + 1,
                ))
            })
            .collect();
        // Same payload, later in the series and at a different revision: an
        // undo/redo must reproduce geometry exactly, bit for bit.
        assert_eq!(forward[0], forward[3], "undo must reproduce geometry");
        // And replaying backwards must not depend on what was measured before.
        for (index, (text, spacing)) in series.iter().enumerate().rev() {
            let replay = geometry(&measure_text_layout(
                &fonts,
                &payload(text, AUTO, *spacing),
                0.0,
                f32::MAX,
                1000 + index as u32,
            ));
            assert_eq!(replay, forward[index], "replay must match, index {index}");
        }
    }

    #[test]
    fn the_measurement_echoes_the_requested_revision() {
        for revision in [0u32, 1, 7, u32::MAX] {
            let metrics = measure_text_layout(
                &FontStore::with_bundled(),
                &payload("A", AUTO, 0.0),
                0.0,
                f32::MAX,
                revision,
            );
            assert_eq!(metrics.revision, revision);
        }
    }

    // ── the wire ────────────────────────────────────────────────────────────

    #[test]
    fn the_encoded_record_is_the_documented_little_endian_layout() {
        let metrics = measure("A");
        let bytes = encode_text_layout_metrics(&metrics);
        assert_eq!(bytes.len(), TEXT_LAYOUT_METRICS_BYTES);
        let u32_at = |off: usize| u32::from_le_bytes(bytes[off..off + 4].try_into().unwrap());
        let f32_at = |off: usize| f32::from_le_bytes(bytes[off..off + 4].try_into().unwrap());
        assert_eq!(u32_at(0), TEXT_LAYOUT_METRICS_VERSION);
        assert_eq!(u32_at(4), metrics.revision);
        assert_eq!(f32_at(8), metrics.logical_width);
        assert_eq!(f32_at(12), metrics.logical_height);
        assert_eq!(u32_at(16), 1);
        let first = metrics.first_line.expect("line");
        assert_eq!(f32_at(20), first.block_size);
        assert_eq!(f32_at(24), first.baseline_from_top);
    }

    /// The exact bytes the delta encoder writes for a TEXT section, built here
    /// by hand so the payload entrypoint is exercised over the real wire rather
    /// than over a `TextData` the test constructed.
    fn text_section_bytes(text: &str, font_id: u32) -> Vec<u8> {
        use crate::delta::generated_layout_v2::{
            AUTO_RESIZE_AUTO_BOTH, LIST_STYLE_NONE, TEXT_ALIGN_LEFT, TEXT_SPAN_OFFSET_BYTELEN,
            TEXT_SPAN_OFFSET_FILLSBYTELENGTH, TEXT_SPAN_OFFSET_FONTID, TEXT_SPAN_OFFSET_FONTSIZE,
            TEXT_SPAN_OFFSET_FONTWEIGHT, TEXT_SPAN_OFFSET_LETTERSPACING,
            TEXT_SPAN_OFFSET_LINEHEIGHT, TEXT_SPAN_OFFSET_PMSTART, TEXT_SPAN_RECORD_SIZE,
            TEXT_TRUNCATION_NONE, VERTICAL_ALIGN_TOP,
        };
        let blob = text.as_bytes();
        let mut out = vec![
            AUTO_RESIZE_AUTO_BOTH,
            VERTICAL_ALIGN_TOP,
            TEXT_TRUNCATION_NONE,
            0,
        ];
        out.extend_from_slice(&(-1i32).to_le_bytes()); // maxLines
        out.extend_from_slice(&1u16.to_le_bytes()); // paragraphCount
        out.extend_from_slice(&[0u8; 2]);
        out.extend_from_slice(&1u16.to_le_bytes()); // spanCount
        out.push(TEXT_ALIGN_LEFT);
        out.push(LIST_STYLE_NONE);
        out.extend_from_slice(&0f32.to_le_bytes()); // paragraphSpacing
        out.extend_from_slice(&0f32.to_le_bytes()); // paragraphIndent
        out.extend_from_slice(&0u16.to_le_bytes()); // listLevel
        out.extend_from_slice(&[0u8; 2]);
        let mut span = vec![0u8; TEXT_SPAN_RECORD_SIZE];
        span[TEXT_SPAN_OFFSET_FONTID..TEXT_SPAN_OFFSET_FONTID + 4]
            .copy_from_slice(&font_id.to_le_bytes());
        span[TEXT_SPAN_OFFSET_PMSTART..TEXT_SPAN_OFFSET_PMSTART + 4]
            .copy_from_slice(&0u32.to_le_bytes());
        span[TEXT_SPAN_OFFSET_BYTELEN..TEXT_SPAN_OFFSET_BYTELEN + 4]
            .copy_from_slice(&(blob.len() as u32).to_le_bytes());
        span[TEXT_SPAN_OFFSET_FONTSIZE..TEXT_SPAN_OFFSET_FONTSIZE + 4]
            .copy_from_slice(&SIZE.to_le_bytes());
        span[TEXT_SPAN_OFFSET_FONTWEIGHT..TEXT_SPAN_OFFSET_FONTWEIGHT + 4]
            .copy_from_slice(&400i32.to_le_bytes());
        span[TEXT_SPAN_OFFSET_FILLSBYTELENGTH..TEXT_SPAN_OFFSET_FILLSBYTELENGTH + 4]
            .copy_from_slice(&2u32.to_le_bytes());
        span[TEXT_SPAN_OFFSET_LETTERSPACING..TEXT_SPAN_OFFSET_LETTERSPACING + 4]
            .copy_from_slice(&0f32.to_le_bytes());
        span[TEXT_SPAN_OFFSET_LINEHEIGHT..TEXT_SPAN_OFFSET_LINEHEIGHT + 4]
            .copy_from_slice(&0f32.to_le_bytes());
        out.extend_from_slice(&span);
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(blob);
        out
    }

    fn empty_text_structure(paragraphs: usize, spans_per_paragraph: usize) -> Vec<u8> {
        use crate::delta::generated_layout_v2::{
            AUTO_RESIZE_FIXED, LIST_STYLE_NONE, TEXT_ALIGN_LEFT, TEXT_SPAN_OFFSET_FILLSBYTELENGTH,
            TEXT_SPAN_OFFSET_FONTSIZE, TEXT_SPAN_OFFSET_FONTWEIGHT, TEXT_SPAN_RECORD_SIZE,
            TEXT_TRUNCATION_NONE, VERTICAL_ALIGN_TOP,
        };
        let mut out = vec![
            AUTO_RESIZE_FIXED,
            VERTICAL_ALIGN_TOP,
            TEXT_TRUNCATION_NONE,
            0,
        ];
        out.extend_from_slice(&(-1i32).to_le_bytes());
        out.extend_from_slice(&(paragraphs as u16).to_le_bytes());
        out.extend_from_slice(&[0u8; 2]);
        for _ in 0..paragraphs {
            out.extend_from_slice(&(spans_per_paragraph as u16).to_le_bytes());
            out.push(TEXT_ALIGN_LEFT);
            out.push(LIST_STYLE_NONE);
            out.extend_from_slice(&[0u8; 12]);
            for _ in 0..spans_per_paragraph {
                let mut record = vec![0u8; TEXT_SPAN_RECORD_SIZE];
                record[TEXT_SPAN_OFFSET_FONTSIZE..TEXT_SPAN_OFFSET_FONTSIZE + 4]
                    .copy_from_slice(&SIZE.to_le_bytes());
                record[TEXT_SPAN_OFFSET_FONTWEIGHT..TEXT_SPAN_OFFSET_FONTWEIGHT + 4]
                    .copy_from_slice(&400i32.to_le_bytes());
                record[TEXT_SPAN_OFFSET_FILLSBYTELENGTH..TEXT_SPAN_OFFSET_FILLSBYTELENGTH + 4]
                    .copy_from_slice(&2u32.to_le_bytes());
                out.extend_from_slice(&record);
                out.extend_from_slice(&0u16.to_le_bytes());
            }
        }
        out
    }

    #[test]
    fn the_payload_entrypoint_decodes_the_real_text_section_wire() {
        let fonts = FontStore::with_bundled();
        // fontId 0 + weight 400 + normal → the alias `0-400-normal`, which is not
        // registered, so Skia style-matches. Register the tuple explicitly so the
        // row is measured against the bundled Inter rather than a fallback.
        let bytes =
            measure_text_layout_payload(&fonts, &text_section_bytes("A", 0), 0.0, f32::MAX, 42)
                .expect("a well-formed TEXT section measures");
        assert_eq!(bytes.len(), TEXT_LAYOUT_METRICS_BYTES);
        assert_eq!(
            u32::from_le_bytes(bytes[0..4].try_into().unwrap()),
            TEXT_LAYOUT_METRICS_VERSION,
        );
        assert_eq!(u32::from_le_bytes(bytes[4..8].try_into().unwrap()), 42);
        assert!(
            f32::from_le_bytes(bytes[8..12].try_into().unwrap()) > 0.0,
            "a decoded payload measures to a positive width",
        );
    }

    #[test]
    fn payload_snapshot_echoes_revision_and_shares_the_sync_admission_limit() {
        let fonts = FontStore::with_bundled();
        let payload = text_section_bytes("SAME SAME SAME SAME", 0);
        let bytes = snapshot_text_layout_payload(&fonts, &payload, 32.0, 180.0, 73)
            .expect("an admitted current payload has canonical positions");
        assert_eq!(bytes[0], LAYOUT_SNAPSHOT_VERSION);
        assert_eq!(u64::from_le_bytes(bytes[1..9].try_into().unwrap()), 73);
        assert!(u32::from_le_bytes(bytes[9..13].try_into().unwrap()) > 0);

        let over = vec![0u8; MAX_SYNC_TEXT_MEASUREMENT_BYTES + 1];
        assert_eq!(
            snapshot_text_layout_payload(&fonts, &over, 32.0, 180.0, 73),
            Err(TextLayoutMeasurementError::LimitExceeded {
                actual_bytes: MAX_SYNC_TEXT_MEASUREMENT_BYTES + 1,
                max_bytes: MAX_SYNC_TEXT_MEASUREMENT_BYTES,
            }),
        );
    }

    #[test]
    fn a_malformed_payload_measures_nothing_rather_than_guessing() {
        let fonts = FontStore::with_bundled();
        let good = text_section_bytes("A", 0);
        // Every strict prefix of a valid section is truncated somewhere.
        for cut in [0usize, 1, 4, 11, 12, 20, good.len() - 1] {
            assert!(
                matches!(
                    measure_text_layout_payload(&fonts, &good[..cut], 0.0, f32::MAX, 1),
                    Err(TextLayoutMeasurementError::InvalidInput)
                ),
                "a section truncated at {cut} must not produce metrics",
            );
        }
        // A non-finite constraint is not a measurement either.
        assert!(
            matches!(
                measure_text_layout_payload(&fonts, &good, f32::NAN, f32::MAX, 1),
                Err(TextLayoutMeasurementError::InvalidInput)
            ),
            "a NaN box width must not produce metrics",
        );
    }

    #[test]
    fn synchronous_measurement_admits_below_and_at_the_byte_limit_then_rejects_above_it() {
        let fonts = FontStore::with_bundled();
        // One paragraph + one span includes a two-byte empty Fill list.
        for total in [
            MAX_SYNC_TEXT_MEASUREMENT_BYTES - 1,
            MAX_SYNC_TEXT_MEASUREMENT_BYTES,
        ] {
            let text = "a".repeat(total - 82);
            let payload = text_section_bytes(&text, 0);
            assert_eq!(payload.len(), total);
            assert!(
                measure_text_layout_payload(&fonts, &payload, 600.0, f32::MAX, 1).is_ok(),
                "{total} bytes is inside the synchronous admission boundary",
            );
        }

        let text = "a".repeat(MAX_SYNC_TEXT_MEASUREMENT_BYTES + 1 - 82);
        let payload = text_section_bytes(&text, 0);
        assert_eq!(payload.len(), MAX_SYNC_TEXT_MEASUREMENT_BYTES + 1);
        assert_eq!(
            measure_text_layout_payload(&fonts, &payload, 600.0, f32::MAX, 1),
            Err(TextLayoutMeasurementError::LimitExceeded {
                actual_bytes: MAX_SYNC_TEXT_MEASUREMENT_BYTES + 1,
                max_bytes: MAX_SYNC_TEXT_MEASUREMENT_BYTES,
            }),
        );
    }

    #[test]
    fn impossible_declared_counts_fail_before_the_text_parser_allocates_for_them() {
        let fonts = FontStore::with_bundled();
        let mut paragraph_bomb = vec![0u8; 12];
        paragraph_bomb[8..10].copy_from_slice(&u16::MAX.to_le_bytes());
        assert!(matches!(
            measure_text_layout_payload(&fonts, &paragraph_bomb, 600.0, f32::MAX, 1),
            Err(TextLayoutMeasurementError::InvalidInput)
        ));

        let mut span_bomb = vec![0u8; 28];
        span_bomb[8..10].copy_from_slice(&1u16.to_le_bytes());
        span_bomb[12..14].copy_from_slice(&u16::MAX.to_le_bytes());
        assert!(matches!(
            measure_text_layout_payload(&fonts, &span_bomb, 600.0, f32::MAX, 1),
            Err(TextLayoutMeasurementError::InvalidInput)
        ));
    }

    #[test]
    fn the_byte_boundary_also_admits_pathological_empty_paragraph_and_span_shapes() {
        let fonts = FontStore::with_bundled();
        for (label, payload) in [
            ("255 paragraphs", empty_text_structure(255, 0)),
            ("75 spans", empty_text_structure(1, 75)),
            ("58 one-span paragraphs", empty_text_structure(58, 1)),
        ] {
            assert!(payload.len() <= MAX_SYNC_TEXT_MEASUREMENT_BYTES, "{label}");
            assert!(
                measure_text_layout_payload(&fonts, &payload, 600.0, f32::MAX, 1).is_ok(),
                "{label} is fully charged by its encoded bytes and remains admissible",
            );
        }
    }
}

#[test]
fn fractional_authored_line_height_is_shared_by_layout_caret_and_measurement() {
    let fonts = FontStore::with_bundled();
    let mut run = span(
        "First line\nSecond line\nThird line",
        "inter-400-normal",
        17.0,
        0x000000ff,
    );
    run.line_height = 23.25;
    run.line_height_unit = LineHeightUnit::Px;
    let text = TextData {
        paragraphs: vec![paragraph(vec![run])],
        ..Default::default()
    };
    let cached = layout_text(&fonts, &text, 641.0, 200.0, 1, None);
    assert!(
        (cached.total_height - 69.75).abs() < 0.001,
        "authored 23.25 × 3: {}",
        cached.total_height
    );
    let first = caret_rect_for(&cached, 0);
    let second = caret_rect_for(&cached, 11);
    let third = caret_rect_for(&cached, 23);
    assert!((second.1 - first.1 - 23.25).abs() < 0.001);
    assert!((third.1 - second.1 - 23.25).abs() < 0.001);
    for pos in [0, 11, 23] {
        let caret = caret_rect_for(&cached, pos);
        assert_eq!(
            pm_pos_at_point(&cached, caret.0 + 0.001, caret.1 + caret.2 / 2.0),
            pos
        );
    }
    let measurement = measure_text_layout(&fonts, &text, 641.0, 200.0, 2);
    assert_eq!(measurement.logical_height, cached.total_height);
    assert_eq!(measurement.first_line.unwrap().block_size, 23.25);
}

#[test]
fn fractional_line_height_truncation_uses_authored_height_budget() {
    let fonts = FontStore::with_bundled();
    let mut run = span("First\nSecond\nThird", "inter-400-normal", 17.0, 0x000000ff);
    run.line_height = 23.25;
    run.line_height_unit = LineHeightUnit::Px;
    let text = TextData {
        paragraphs: vec![paragraph(vec![run])],
        truncation: TextTruncation::Ending,
        ..Default::default()
    };
    let cached = layout_text(&fonts, &text, 300.0, 46.25, 1, None);
    assert_eq!(
        cached.paragraphs[0].get_line_metrics().len(),
        1,
        "two authored lines require 46.5 px"
    );
    assert!((cached.total_height - 23.25).abs() < 0.001);
}

fn fractional_fixture(content: &str, height: f32) -> TextData {
    let mut run = span(content, "inter-400-normal", 17.0, 0x000000ff);
    run.line_height = height;
    run.line_height_unit = LineHeightUnit::Px;
    TextData {
        paragraphs: vec![paragraph(vec![run])],
        ..Default::default()
    }
}

fn fractional_raster(draw: impl FnOnce(&skia_safe::Canvas)) -> Vec<u8> {
    let info = skia_safe::ImageInfo::new_n32_premul((1200, 480), None);
    let mut surface = skia_safe::surfaces::raster_n32_premul((1200, 480)).unwrap();
    let canvas = surface.canvas();
    canvas.clear(skia_safe::Color::WHITE);
    canvas.scale((4.0, 4.0));
    draw(canvas);
    let mut pixels = vec![0; 1200 * 480 * 4];
    assert!(canvas.read_pixels(&info, &mut pixels, 1200 * 4, (0, 0)));
    pixels
}

#[test]
fn fractional_paint_and_strokes_match_native_lines_at_authored_origins() {
    let fonts = FontStore::with_bundled();
    let strings = ["First line", "Second line", "Third line"];
    for height in [23.25, 23.75] {
        for position in [
            None,
            Some(StrokePosition::Center),
            Some(StrokePosition::Inside),
            Some(StrokePosition::Outside),
        ] {
            let stroke = position.map(|position| TextStroke {
                width: 1.5,
                color: 0xff0000ff,
                position,
            });
            let text = fractional_fixture(&strings.join("\n"), height);
            let cached = layout_text(&fonts, &text, 280.0, 100.0, 1, stroke);
            let lines: Vec<_> = strings
                .iter()
                .map(|content| {
                    layout_text(
                        &fonts,
                        &fractional_fixture(content, height),
                        280.0,
                        100.0,
                        1,
                        stroke,
                    )
                })
                .collect();
            let actual =
                fractional_raster(|canvas| paint_text(canvas, &cached, 4.0, 8.0, 0.0, 0.6));
            let expected = fractional_raster(|canvas| {
                for (index, line) in lines.iter().enumerate() {
                    paint_text(canvas, line, 4.0, 8.0 + index as f32 * height, 0.0, 0.6);
                }
            });
            assert_eq!(
                actual, expected,
                "fractional glyph/stroke raster: height={height} position={position:?}"
            );
        }
    }
}

#[test]
fn fractional_shadow_and_ink_follow_the_same_authored_line_origins() {
    use crate::scene::paint_data::{Effect, EffectKind};
    let fonts = FontStore::with_bundled();
    let height = 23.25;
    let strings = ["First line", "Second line", "Third line"];
    let text = fractional_fixture(&strings.join("\n"), height);
    let cached = layout_text(&fonts, &text, 280.0, 100.0, 1, None);
    let lines: Vec<_> = strings
        .iter()
        .map(|content| {
            layout_text(
                &fonts,
                &fractional_fixture(content, height),
                280.0,
                100.0,
                1,
                None,
            )
        })
        .collect();
    let shadow = Effect {
        program: None,
        kind: EffectKind::DropShadow,
        visible: true,
        blend_mode: BlendMode::Normal,
        rgba: 0x0033ffff,
        offset: (2.0, 1.0),
        radius: 0.0,
        spread: 0.0,
    };
    let actual = fractional_raster(|canvas| {
        paint_text_shadows(
            canvas,
            &cached,
            4.0,
            8.0,
            0.0,
            std::slice::from_ref(&shadow),
            0.7,
        )
    });
    let expected = fractional_raster(|canvas| {
        for (index, line) in lines.iter().enumerate() {
            paint_text_shadows(
                canvas,
                line,
                4.0,
                8.0 + index as f32 * height,
                0.0,
                std::slice::from_ref(&shadow),
                0.7,
            );
        }
    });
    assert_eq!(actual, expected, "glyph shadow uses corrected line replay");
    let ink = cached.paint_ink.unwrap();
    let last = lines.last().unwrap().paint_ink.unwrap();
    assert!((ink.y + ink.height - (last.y + last.height + 2.0 * height)).abs() < 0.001);
}

#[test]
fn fractional_snapshot_selection_and_empty_lines_use_corrected_metrics() {
    let fonts = FontStore::with_bundled();
    let text = fractional_fixture("A\nB\nC", 23.25);
    let cached = layout_text(&fonts, &text, 280.0, 100.0, 9, None);
    let selection = selection_rects_for(&cached, 0, 5);
    assert_eq!(selection.len(), 3);
    for pair in selection.windows(2) {
        assert!((pair[1].1 - pair[0].1 - 23.25).abs() < 0.001);
    }
    let snapshot = serialize_layout_snapshot(&cached, &text, 7.0, 9);
    let read = |offset: usize| f32::from_le_bytes(snapshot[offset..offset + 4].try_into().unwrap());
    let read_len = |offset: usize| {
        u32::from_le_bytes(snapshot[offset..offset + 4].try_into().unwrap()) as usize
    };
    let mut offset = 13;
    let mut previous_baseline: Option<f32> = None;
    for _ in 0..3 {
        assert_eq!(read(offset + 8), 23.25);
        let baseline = read(offset + 4);
        if let Some(previous) = previous_baseline {
            assert!((baseline - previous - 23.25_f32).abs() < 0.001);
        }
        previous_baseline = Some(baseline);
        let run_count = read_len(offset + 24);
        offset += 28;
        for _ in 0..run_count {
            offset += 16;
            let source_len = read_len(offset);
            offset += 4 + source_len;
            let painted_len = read_len(offset);
            offset += 4 + painted_len;
            let steps = read_len(offset);
            offset += 4 + steps * 8;
        }
    }
    let empty = fractional_fixture("", 23.25);
    let empty_cached = layout_text(&fonts, &empty, 280.0, 100.0, 10, None);
    assert_eq!(empty_cached.total_height, 23.25);
    assert_eq!(caret_rect_for(&empty_cached, 0).2, 23.25);
    assert_eq!(
        measure_text_layout(&fonts, &empty, 280.0, 100.0, 10)
            .first_line
            .unwrap()
            .block_size,
        23.25
    );
}

#[test]
fn fractional_replay_preserves_integer_and_unsupported_rich_text_paths() {
    let fonts = FontStore::with_bundled();
    for height in [23.0, 23.25] {
        let mut text = fractional_fixture("ffi\ntext", height);
        text.paragraphs[0].spans[0].decoration = TextDecoration::Underline;
        let cached = layout_text(&fonts, &text, 280.0, 100.0, 1, None);
        assert!(cached.fractional_paragraphs[0].is_none());
        assert_eq!(cached.total_height, cached.paragraphs[0].height());
        let actual = fractional_raster(|canvas| paint_text(canvas, &cached, 4.0, 8.0, 0.0, 1.0));
        let expected = fractional_raster(|canvas| cached.paragraphs[0].paint(canvas, (4.0, 8.0)));
        assert_eq!(actual, expected);
    }
    let integer = layout_text(
        &fonts,
        &fractional_fixture("A\nB", 23.0),
        280.0,
        100.0,
        1,
        None,
    );
    assert!(integer.fractional_paragraphs[0].is_none());
    let mut mixed = fractional_fixture("f", 23.25);
    let mut second = mixed.paragraphs[0].spans[0].clone();
    second.text = "fi".into();
    second.fills[0].paint = Paint::Solid { rgba: 0xff0000ff };
    second.pm_start = 1;
    mixed.paragraphs[0].spans.push(second);
    assert!(layout_text(&fonts, &mixed, 280.0, 100.0, 2, None).fractional_paragraphs[0].is_none());
}

#[test]
fn fractional_constraint_keeps_a_caption_on_one_line_when_its_advance_fits() {
    let fonts = FontStore::with_bundled();
    let mut run = span("Centered caption", "inter-400-normal", 20.0, 0x12263aff);
    run.line_height = 26.0;
    run.line_height_unit = LineHeightUnit::Px;
    let text = TextData {
        auto_resize: AutoResize::AutoHeight,
        paragraphs: vec![paragraph(vec![run])],
        ..Default::default()
    };
    let wide = layout_text(&fonts, &text, 1000.0, 100.0, 1, None);
    let advance = wide.paragraphs[0].max_intrinsic_width();
    // A CSS pixel constraint on its 1/64 grid, above the actual shaped advance
    // and below its integer ceiling. Skia must use this width verbatim.
    let width = advance.ceil() - 1.0 / 64.0;
    assert!(
        width >= advance && width < advance.ceil(),
        "fixture advance={advance} width={width}"
    );
    let fractional = layout_text(&fonts, &text, width, 100.0, 2, None);
    assert_eq!(
        fractional.paragraphs[0].get_line_metrics().len(),
        1,
        "caption advance {advance} fits authored width {width}"
    );
    assert_eq!(fractional.total_height, 26.0);
    assert_eq!(fractional.paragraphs[0].max_width(), width);
    let integer = layout_text(&fonts, &text, advance.ceil(), 100.0, 3, None);
    assert_eq!(integer.paragraphs[0].get_line_metrics().len(), 1);
    let too_narrow = layout_text(&fonts, &text, advance.floor(), 100.0, 4, None);
    assert!(too_narrow.paragraphs[0].get_line_metrics().len() > 1);
}

#[test]
fn fractional_trailing_empty_line_does_not_overlap_the_preceding_caret_range() {
    let fonts = FontStore::with_bundled();
    let text = fractional_fixture("A\n\nB\n", 23.25);
    let cached = layout_text(&fonts, &text, 280.0, 100.0, 1, None);
    assert_eq!(cached.total_height, 93.0);
    let before_b = caret_rect_for(&cached, 3);
    let after_b = caret_rect_for(&cached, 4);
    let final_empty = caret_rect_for(&cached, 5);
    assert_eq!(
        before_b.1, after_b.1,
        "caret after B belongs to B's visual line"
    );
    assert!((final_empty.1 - before_b.1 - 23.25).abs() < 0.001);
    let selection = selection_rects_for(&cached, 0, 5);
    assert_eq!(
        selection.len(),
        3,
        "A, the blank line and B have one band each"
    );
    for pair in selection.windows(2) {
        assert!((pair[1].1 - pair[0].1 - 23.25).abs() < 0.001);
    }
    let snapshot = serialize_layout_snapshot(&cached, &text, 0.0, 1);
    let read_u32 = |offset: usize| {
        u32::from_le_bytes(snapshot[offset..offset + 4].try_into().unwrap()) as usize
    };
    let mut cursor = 13;
    let mut ranges = Vec::new();
    for _ in 0..read_u32(9) {
        ranges.push((read_u32(cursor + 16), read_u32(cursor + 20)));
        let runs = read_u32(cursor + 24);
        cursor += 28;
        for _ in 0..runs {
            cursor += 16;
            let source = read_u32(cursor);
            cursor += 4 + source;
            let painted = read_u32(cursor);
            cursor += 4 + painted;
            let steps = read_u32(cursor);
            cursor += 4 + steps * 8;
        }
    }
    assert_eq!(
        ranges.last(),
        Some(&(5, 5)),
        "snapshot's final empty line has an empty source range"
    );
}

#[test]
fn css_quantized_fractional_width_accepts_one_quantum_without_shifting_alignment() {
    let fonts = FontStore::with_bundled();
    let mut text = fractional_fixture("Centered caption", 23.25);
    let wide = layout_text(&fonts, &text, 1000.5, 100.0, 1, None);
    let advance = wide.paragraphs[0].max_intrinsic_width();
    let width = advance - 15.0 / 1024.0;
    for (align, factor) in [
        (TextAlign::Left, 0.0),
        (TextAlign::Center, 0.5),
        (TextAlign::Right, 1.0),
    ] {
        text.paragraphs[0].align = align;
        let cached = layout_text(&fonts, &text, width, 100.0, 2, None);
        let metrics = cached.paragraphs[0].get_line_metrics();
        assert_eq!(
            metrics.len(),
            1,
            "a CSS quantization-sized gap must not wrap: {align:?}"
        );
        assert_eq!(cached.box_w, width);
        assert!(
            (metrics[0].left as f32 + cached.x_origins[0] - (width - advance) * factor).abs()
                < 0.001
        );
        let narrow = layout_text(&fonts, &text, advance - 2.0 / 64.0, 100.0, 3, None);
        assert!(
            narrow.paragraphs[0].get_line_metrics().len() > 1,
            "a gap greater than 1/64 still wraps"
        );
    }
}

fn painted_visual_lines(cached: &CachedText, text: &str) -> Vec<String> {
    let units: Vec<_> = text.encode_utf16().collect();
    cached.paragraphs[0]
        .get_line_metrics()
        .iter()
        .map(|line| {
            String::from_utf16_lossy(&units[line.start_index..line.end_index])
                .trim()
                .to_string()
        })
        .collect()
}

#[test]
fn authored_balance_reflows_the_title_and_preserves_full_column_centering() {
    use crate::text::doc::TextWrapStrategy;
    let fonts = FontStore::with_bundled();
    let content = "Less repetition. More imagination.";
    let mut run = span(content, "inter-400-normal", 28.0, 0x000000ff);
    run.line_height = 34.0;
    run.line_height_unit = LineHeightUnit::Px;
    let mut para = paragraph(vec![run]);
    para.align = TextAlign::Center;
    para.wrap_strategy = TextWrapStrategy::Balance;
    let text = TextData {
        paragraphs: vec![para],
        auto_resize: AutoResize::AutoHeight,
        ..Default::default()
    };
    let balanced = layout_text(&fonts, &text, 340.0, 200.0, 1, None);
    assert_eq!(
        painted_visual_lines(&balanced, content),
        ["Less repetition.", "More imagination."]
    );
    for line in balanced.paragraphs[0].get_line_metrics() {
        assert!(
            (line.left as f32 + balanced.x_origins[0] - (340.0 - line.width as f32) / 2.0).abs()
                < 0.02
        );
    }
    let narrower = layout_text(&fonts, &text, 180.0, 200.0, 2, None);
    assert!(
        narrower.paragraphs[0].get_line_metrics().len() > 2,
        "balance remains responsive to its constraint"
    );
}

#[test]
fn authored_pretty_avoids_a_one_word_last_line_without_adding_a_line() {
    use crate::text::doc::TextWrapStrategy;
    let fonts = FontStore::with_bundled();
    let content = "Crystal is an AI design editor for user interfaces. Create with AI agents, design autocomplete, and a collaborative canvas, so that your ideas get more of your time.";
    let mut run = span(content, "inter-400-normal", 16.56, 0x000000ff);
    run.letter_spacing = -0.2484;
    run.letter_spacing_unit = LetterSpacingUnit::Px;
    run.line_height = 24.84;
    run.line_height_unit = LineHeightUnit::Px;
    let mut para = paragraph(vec![run]);
    para.align = TextAlign::Center;
    let mut text = TextData {
        paragraphs: vec![para],
        auto_resize: AutoResize::AutoHeight,
        ..Default::default()
    };
    let greedy = layout_text(&fonts, &text, 600.0, 200.0, 1, None);
    assert_eq!(
        painted_visual_lines(&greedy, content).last().unwrap(),
        "time.",
        "fixture exposes a one-word widow"
    );
    text.paragraphs[0].wrap_strategy = TextWrapStrategy::Pretty;
    let pretty = layout_text(&fonts, &text, 600.0, 200.0, 2, None);
    let lines = painted_visual_lines(&pretty, content);
    assert_eq!(lines.len(), greedy.paragraphs[0].get_line_metrics().len());
    assert!(
        lines.last().unwrap().split_whitespace().count() >= 2,
        "pretty keeps at least two final words: {lines:?}"
    );
}

#[test]
fn paragraph_wrap_strategy_flags_decode_without_expanding_the_wire_header() {
    use crate::delta::generated_layout_v2::{
        TEXT_CONTAINER_HEADER_SIZE, TEXT_PARAGRAPH_HEADER_SIZE, TEXT_PARAGRAPH_OFFSET_FLAGS,
    };
    use crate::text::doc::TextWrapStrategy;
    let mut payload = vec![0; TEXT_CONTAINER_HEADER_SIZE + TEXT_PARAGRAPH_HEADER_SIZE];
    payload[4..8].copy_from_slice(&(-1_i32).to_le_bytes());
    payload[8..10].copy_from_slice(&1_u16.to_le_bytes());
    for (flag, expected) in [
        (0_u16, TextWrapStrategy::Wrap),
        (1, TextWrapStrategy::Balance),
        (2, TextWrapStrategy::Pretty),
    ] {
        let offset = TEXT_CONTAINER_HEADER_SIZE + TEXT_PARAGRAPH_OFFSET_FLAGS;
        payload[offset..offset + 2].copy_from_slice(&flag.to_le_bytes());
        assert_eq!(
            crate::scene::apply_delta_v2::parse_text_section(&payload)
                .unwrap()
                .paragraphs[0]
                .wrap_strategy,
            expected
        );
    }
    let offset = TEXT_CONTAINER_HEADER_SIZE + TEXT_PARAGRAPH_OFFSET_FLAGS;
    payload[offset..offset + 2].copy_from_slice(&3_u16.to_le_bytes());
    assert!(crate::scene::apply_delta_v2::parse_text_section(&payload).is_err());
}

#[test]
fn authored_balance_changes_line_breaks_without_changing_intrinsic_width() {
    use crate::text::doc::TextWrapStrategy;
    let fonts = FontStore::with_bundled();
    let mut text = fractional_fixture("Less repetition. More imagination.", 34.0);
    text.paragraphs[0].spans[0].font_size = 28.0;
    text.paragraphs[0].align = TextAlign::Center;
    text.paragraphs[0].wrap_strategy = TextWrapStrategy::Balance;
    let cached = layout_text(&fonts, &text, 340.0, 200.0, 1, None);
    assert_eq!(
        cached.content_width,
        cached.paragraphs[0].max_intrinsic_width(),
        "the full-column paint-origin correction is not an intrinsic text advance"
    );
}

#[test]
fn authored_balance_centers_negative_spacing_when_line_breaker_rounds_an_advance() {
    use crate::text::doc::TextWrapStrategy;
    let fonts = FontStore::with_bundled();
    let mut text = fractional_fixture("Less repetition. More imagination.", 34.0);
    let para = &mut text.paragraphs[0];
    para.spans[0].font_size = 28.0;
    para.spans[0].letter_spacing = -0.8;
    para.spans[0].letter_spacing_unit = LetterSpacingUnit::Px;
    para.align = TextAlign::Center;
    para.wrap_strategy = TextWrapStrategy::Balance;
    let cached = layout_text(&fonts, &text, 340.0, 200.0, 1, None);
    for line in cached.paragraphs[0].get_line_metrics() {
        let center = line.left as f32 + cached.x_origins[0] + line.width as f32 / 2.0;
        assert!(
            (center - 170.0).abs() < 0.02,
            "balanced line keeps full-column center: {center}"
        );
    }
}

#[test]
fn authored_balance_stroke_uses_the_fill_line_breaks_under_an_ending_cap() {
    use crate::text::doc::TextWrapStrategy;
    let fonts = FontStore::with_bundled();
    let mut text = fractional_fixture("Less repetition. More imagination.", 34.0);
    text.paragraphs[0].spans[0].font_size = 28.0;
    text.paragraphs[0].align = TextAlign::Center;
    text.paragraphs[0].wrap_strategy = TextWrapStrategy::Balance;
    text.truncation = TextTruncation::Ending;
    text.max_lines = Some(2);
    let cached = layout_text(
        &fonts,
        &text,
        340.0,
        200.0,
        1,
        Some(TextStroke {
            width: 1.5,
            color: 0xff0000ff,
            position: StrokePosition::Center,
        }),
    );
    let fill = cached.paragraphs[0].get_line_metrics();
    let stroke = cached.stroke_paragraphs.as_ref().unwrap()[0].get_line_metrics();
    assert_eq!(fill.len(), 2);
    assert_eq!(stroke.len(), fill.len());
    for (fill, stroke) in fill.iter().zip(stroke.iter()) {
        assert_eq!(
            (stroke.start_index, stroke.end_index),
            (fill.start_index, fill.end_index)
        );
        assert_eq!(
            (stroke.left, stroke.width, stroke.baseline),
            (fill.left, fill.width, fill.baseline)
        );
    }
}

#[test]
fn authored_wrap_strategy_is_visible_in_semantic_dumps_without_changing_zero_flags() {
    use crate::scene::{
        shape::{Kind, Shape},
        shapes_pool::ShapesPool,
    };
    use crate::text::doc::TextWrapStrategy;
    let mut pool = ShapesPool::new();
    let mut shape = Shape {
        id: 1,
        kind: Kind::Text,
        text: Some(fractional_fixture("Title", 23.25)),
        ..Default::default()
    };
    pool.upsert(shape.clone());
    assert!(!crate::scene::dump::dump_json_v2(&pool).contains("wrap_strategy"));
    shape.text.as_mut().unwrap().paragraphs[0].wrap_strategy = TextWrapStrategy::Balance;
    pool.upsert(shape);
    assert!(crate::scene::dump::dump_json_v2(&pool).contains("\"wrap_strategy\":1"));
}

#[test]
fn layered_fills_paint_glyphs_without_painting_the_box() {
    use crate::render::images::EmptyImageProvider;
    use crate::scene::paint_data::Fill;
    let fonts = FontStore::with_bundled();
    let mut run = span("MMMM", "inter-400-normal", 64., 0xff0000ff);
    run.fills.push(Fill {
        visible: true,
        opacity: 0.5,
        blend_mode: BlendMode::Normal,
        paint: Paint::Solid { rgba: 0x0000ffff },
    });
    let text = TextData {
        paragraphs: vec![paragraph(vec![run])],
        ..Default::default()
    };
    let mut cached = layout_text(&fonts, &text, 300., 100., 1, None);
    prepare_text_paints(&fonts, &text, &mut cached, &EmptyImageProvider, 300., 100.);
    let mut surface = skia_safe::surfaces::raster_n32_premul((300, 100)).unwrap();
    surface.canvas().clear(skia_safe::Color::TRANSPARENT);
    paint_text(surface.canvas(), &cached, 0., 0., 0., 1.);
    let image = surface.image_snapshot();
    let mut pixels = vec![0u8; 300 * 100 * 4];
    let info = skia_safe::ImageInfo::new(
        (300, 100),
        skia_safe::ColorType::RGBA8888,
        skia_safe::AlphaType::Premul,
        None,
    );
    assert!(image.read_pixels(
        &info,
        &mut pixels,
        300 * 4,
        (0, 0),
        skia_safe::image::CachingHint::Disallow
    ));
    assert!(
        pixels.chunks_exact(4).any(|p| p[3] > 250
            && p[0] > 110
            && p[0] < 145
            && p[2] > 110
            && p[2] < 145),
        "opaque glyph interior must composite blue over red"
    );
    assert_eq!(
        &pixels[(99 * 300 + 299) * 4..(99 * 300 + 300) * 4],
        &[0, 0, 0, 0],
        "Fill never paints the box"
    );
    let before = cached.fill_layers[0][0].paragraph.height();
    for _ in 0..4 {
        assert!(!prepare_text_paints(
            &fonts,
            &text,
            &mut cached,
            &EmptyImageProvider,
            300.,
            100.
        ));
        paint_text(surface.canvas(), &cached, 0., 0., 0., 1.);
    }
    assert_eq!(cached.fill_layers[0].len(), 2);
    assert_eq!(cached.fill_layers[0][0].paragraph.height(), before);
}

#[test]
fn gradient_fills_use_the_node_box_across_paragraph_and_fractional_offsets() {
    use crate::render::{images::EmptyImageProvider, paints::skia_paint};
    use crate::scene::paint_data::{Fill, GradientStop};
    let fonts = FontStore::with_bundled();
    let fill = Fill {
        visible: true,
        opacity: 1.,
        blend_mode: BlendMode::Normal,
        paint: Paint::Linear {
            angle: 25.,
            transform: None,
            stops: vec![
                GradientStop {
                    position: 0.,
                    rgba: 0xff0000ff,
                },
                GradientStop {
                    position: 1.,
                    rgba: 0x0000ffff,
                },
            ],
        },
    };
    for (fractional, list_style) in [
        (false, ListStyle::None),
        (true, ListStyle::None),
        (false, ListStyle::Dot),
        (true, ListStyle::Decimal),
    ] {
        let mut run = span("MMMM", "inter-400-normal", 40., 0);
        run.fills = vec![fill.clone()];
        if fractional {
            run.line_height_unit = LineHeightUnit::Px;
            run.line_height = 47.5;
        }
        let mut para = paragraph(vec![run]);
        para.align = TextAlign::Center;
        para.list_style = list_style;
        let text = TextData {
            auto_resize: AutoResize::Fixed,
            vertical_align: VerticalAlign::Bottom,
            paragraphs: vec![para.clone(), para],
            ..Default::default()
        };
        let mut cached = layout_text(&fonts, &text, 300., 180., 1, None);
        prepare_text_paints(&fonts, &text, &mut cached, &EmptyImageProvider, 300., 180.);
        let v = text_vertical_offset(Some(&text), 180., cached.total_height);
        let mut actual = skia_safe::surfaces::raster_n32_premul((300, 180)).unwrap();
        actual.canvas().clear(skia_safe::Color::TRANSPARENT);
        paint_text(actual.canvas(), &cached, 0., 0., v, 1.);
        let mut expected = skia_safe::surfaces::raster_n32_premul((300, 180)).unwrap();
        expected.canvas().draw_rect(
            skia_safe::Rect::from_wh(300., 180.),
            &skia_paint(&fill.paint, 1., 300., 180., false, true),
        );
        let info = skia_safe::ImageInfo::new(
            (300, 180),
            skia_safe::ColorType::RGBA8888,
            skia_safe::AlphaType::Unpremul,
            None,
        );
        let mut a = vec![0u8; 300 * 180 * 4];
        let mut e = a.clone();
        actual.image_snapshot().read_pixels(
            &info,
            &mut a,
            300 * 4,
            (0, 0),
            skia_safe::image::CachingHint::Disallow,
        );
        expected.image_snapshot().read_pixels(
            &info,
            &mut e,
            300 * 4,
            (0, 0),
            skia_safe::image::CachingHint::Disallow,
        );
        let mut compared = 0;
        for (a, e) in a.chunks_exact(4).zip(e.chunks_exact(4)) {
            if a[3] == 255 {
                compared += 1;
                assert!(
                    a[..3]
                        .iter()
                        .zip(&e[..3])
                        .all(|(a, e)| (*a as i16 - *e as i16).abs() <= 2),
                    "node-local gradient mismatch fractional={fractional}: {a:?} vs {e:?}"
                );
            }
        }
        assert!(compared > 500);
    }
}

fn text_fill_pixels(cached: &CachedText) -> Vec<u8> {
    let mut surface = skia_safe::surfaces::raster_n32_premul((300, 100)).unwrap();
    surface.canvas().clear(skia_safe::Color::TRANSPARENT);
    paint_text(surface.canvas(), cached, 0., 0., 0., 1.);
    let info = skia_safe::ImageInfo::new(
        (300, 100),
        skia_safe::ColorType::RGBA8888,
        skia_safe::AlphaType::Unpremul,
        None,
    );
    let mut pixels = vec![0u8; 300 * 100 * 4];
    assert!(surface.image_snapshot().read_pixels(
        &info,
        &mut pixels,
        300 * 4,
        (0, 0),
        skia_safe::image::CachingHint::Disallow
    ));
    pixels
}

#[test]
fn empty_range_fill_does_not_fall_back_to_another_color() {
    let fonts = FontStore::with_bundled();
    let mut run = span("MMMM", "inter-400-normal", 64., 0xff0000ff);
    run.fills.clear();
    let text = TextData {
        paragraphs: vec![paragraph(vec![run])],
        ..Default::default()
    };
    let cached = layout_text(&fonts, &text, 300., 100., 1, None);
    assert!(text_fill_pixels(&cached).iter().all(|value| *value == 0));
}

#[test]
fn image_fill_refreshes_after_readiness_and_replacement_without_relayout() {
    use crate::render::images::{EmptyImageProvider, ImageProvider};
    use crate::scene::paint_data::{Fill, ImageFit, ImageRef};
    struct Images(skia_safe::Image);
    impl ImageProvider for Images {
        fn image(&self, id: u32) -> Option<(&skia_safe::Image, bool, (u32, u32))> {
            (id == 7).then_some((&self.0, false, (1, 1)))
        }
    }
    fn image(color: skia_safe::Color) -> Images {
        let mut s = skia_safe::surfaces::raster_n32_premul((1, 1)).unwrap();
        s.canvas().clear(color);
        Images(s.image_snapshot())
    }
    let fonts = FontStore::with_bundled();
    let mut run = span("MMMM", "inter-400-normal", 64., 0);
    run.fills = vec![Fill {
        visible: true,
        opacity: 1.,
        blend_mode: BlendMode::Normal,
        paint: Paint::Image {
            image: ImageRef {
                asset_id: 7,
                fit: ImageFit::Fill,
                ..Default::default()
            },
        },
    }];
    let text = TextData {
        paragraphs: vec![paragraph(vec![run])],
        ..Default::default()
    };
    let mut cached = layout_text(&fonts, &text, 300., 100., 1, None);
    assert!(prepare_text_paints(
        &fonts,
        &text,
        &mut cached,
        &EmptyImageProvider,
        300.,
        100.
    ));
    let missing = text_fill_pixels(&cached);
    let red = image(skia_safe::Color::RED);
    let blue = image(skia_safe::Color::BLUE);
    assert!(prepare_text_paints(
        &fonts,
        &text,
        &mut cached,
        &red,
        300.,
        100.
    ));
    assert!(!prepare_text_paints(
        &fonts,
        &text,
        &mut cached,
        &red,
        300.,
        100.
    ));
    let ready = text_fill_pixels(&cached);
    assert!(ready.chunks_exact(4).any(|p| p == [255, 0, 0, 255]));
    assert_ne!(ready, missing);
    assert!(prepare_text_paints(
        &fonts,
        &text,
        &mut cached,
        &blue,
        300.,
        100.
    ));
    let replaced = text_fill_pixels(&cached);
    assert!(replaced.chunks_exact(4).any(|p| p == [0, 0, 255, 255]));
    assert_eq!(cached.version, 1);
    assert_eq!(cached.fill_layers[0].len(), 1);
    let canonical_height = cached.paragraphs[0].height();
    release_text_paints(&mut cached);
    assert!(cached.fill_layers.is_empty());
    assert!(cached.fill_decorations.is_empty());
    assert!(text_paints_need_refresh(&cached, &blue, 300., 100.));
    assert_eq!(cached.paragraphs[0].height(), canonical_height);
    assert!(prepare_text_paints(
        &fonts,
        &text,
        &mut cached,
        &blue,
        300.,
        100.
    ));
    assert_eq!(text_fill_pixels(&cached), replaced);
}

#[cfg(target_os = "macos")]
#[test]
fn native_decoration_masks_do_not_repaint_color_emoji_or_ligatures() {
    use crate::render::images::EmptyImageProvider;
    use crate::scene::paint_data::{Fill, GradientStop};
    let bytes = std::fs::read("/System/Library/Fonts/Apple Color Emoji.ttc")
        .expect("system color emoji fixture");
    let mut fonts = FontStore::with_bundled();
    assert!(fonts.register(
        &bytes,
        "emoji",
        crate::text::fonts::FontFlags {
            is_fallback: true,
            is_emoji: true
        }
    ));
    let mut run = span("ffi 😀", "inter-400-normal", 64., 0);
    run.fills = vec![Fill {
        visible: true,
        opacity: 1.,
        blend_mode: BlendMode::Normal,
        paint: Paint::Linear {
            stops: vec![
                GradientStop {
                    position: 0.,
                    rgba: 0xff0000ff,
                },
                GradientStop {
                    position: 1.,
                    rgba: 0x0000ffff,
                },
            ],
            angle: 0.,
            transform: None,
        },
    }];
    let mut text = TextData {
        paragraphs: vec![paragraph(vec![run])],
        ..Default::default()
    };
    let mut plain = layout_text(&fonts, &text, 300., 100., 1, None);
    prepare_text_paints(&fonts, &text, &mut plain, &EmptyImageProvider, 300., 100.);
    let plain_pixels = text_fill_pixels(&plain);
    assert!(
        plain_pixels
            .chunks_exact(4)
            .any(|p| p[0] > 200 && p[1] > 150 && p[2] < 100),
        "fixture must render intrinsic emoji color"
    );
    text.paragraphs[0].spans[0].decoration = TextDecoration::Underline;
    let mut decorated = layout_text(&fonts, &text, 300., 100., 2, None);
    prepare_text_paints(
        &fonts,
        &text,
        &mut decorated,
        &EmptyImageProvider,
        300.,
        100.,
    );
    let decorated_pixels = text_fill_pixels(&decorated);
    let baseline = plain.paragraphs[0].alphabetic_baseline().floor() as usize;
    assert_eq!(
        &decorated_pixels[..baseline * 300 * 4],
        &plain_pixels[..baseline * 300 * 4],
        "decoration-only mask must not recolor emoji or repeat antialiased ligatures"
    );
}

#[test]
fn inherited_gradient_decoration_uses_the_full_fill() {
    use crate::render::images::EmptyImageProvider;
    use crate::scene::paint_data::{Fill, GradientStop};
    let fonts = FontStore::with_bundled();
    let mut run = span("MMMM", "inter-400-normal", 64., 0);
    run.fills = vec![Fill {
        visible: true,
        opacity: 1.,
        blend_mode: BlendMode::Normal,
        paint: Paint::Linear {
            stops: vec![
                GradientStop {
                    position: 0.,
                    rgba: 0xff0000ff,
                },
                GradientStop {
                    position: 1.,
                    rgba: 0x0000ffff,
                },
            ],
            angle: 0.,
            transform: None,
        },
    }];
    let mut text = TextData {
        paragraphs: vec![paragraph(vec![run])],
        ..Default::default()
    };
    let mut plain = layout_text(&fonts, &text, 300., 100., 1, None);
    prepare_text_paints(&fonts, &text, &mut plain, &EmptyImageProvider, 300., 100.);
    let plain = text_fill_pixels(&plain);
    text.paragraphs[0].spans[0].decoration = TextDecoration::Underline;
    let mut decorated = layout_text(&fonts, &text, 300., 100., 2, None);
    prepare_text_paints(
        &fonts,
        &text,
        &mut decorated,
        &EmptyImageProvider,
        300.,
        100.,
    );
    let decorated = text_fill_pixels(&decorated);
    let extra: Vec<_> = plain
        .chunks_exact(4)
        .zip(decorated.chunks_exact(4))
        .filter_map(|(p, d)| (p[3] == 0 && d[3] > 250).then_some(d))
        .collect();
    assert!(
        extra.len() > 100,
        "native inherited underline must remain visible"
    );
    assert!(
        extra.iter().any(|p| p[0] as i16 - p[2] as i16 > 30)
            && extra.iter().any(|p| p[2] as i16 - p[0] as i16 > 30),
        "inherited underline must carry the gradient across its width"
    );
}

#[test]
fn image_glyph_fill_reuses_fit_crop_tile_and_tone_in_node_space() {
    use crate::render::images::{draw_image, ImageDraw, ImageProvider};
    use crate::scene::paint_data::{Fill, ImageFit, ImageRef};
    struct Images(skia_safe::Image);
    impl ImageProvider for Images {
        fn image(&self, _: u32) -> Option<(&skia_safe::Image, bool, (u32, u32))> {
            Some((&self.0, false, (4, 2)))
        }
    }
    let mut source = skia_safe::surfaces::raster_n32_premul((4, 2)).unwrap();
    source.canvas().clear(skia_safe::Color::RED);
    let mut blue = skia_safe::Paint::default();
    blue.set_color(skia_safe::Color::BLUE);
    source
        .canvas()
        .draw_rect(skia_safe::Rect::from_xywh(2., 0., 2., 2.), &blue);
    let images = Images(source.image_snapshot());
    let fonts = FontStore::with_bundled();
    for fit in [
        ImageFit::Fill,
        ImageFit::Contain,
        ImageFit::Cover,
        ImageFit::Crop,
        ImageFit::Tile,
    ] {
        let image = ImageRef {
            asset_id: 7,
            fit,
            crop: Some([0.5, 0., 0.5, 0., 1., 0.]),
            tile_scale: Some(20.),
            adjust: Some([0.2, 0., 0., 0., 0., 0., 0.]),
            ..Default::default()
        };
        let mut run = span("MMMM", "inter-400-normal", 64., 0);
        run.fills = vec![Fill {
            visible: true,
            opacity: 1.,
            blend_mode: BlendMode::Normal,
            paint: Paint::Image { image },
        }];
        let text = TextData {
            paragraphs: vec![paragraph(vec![run])],
            ..Default::default()
        };
        let mut cached = layout_text(&fonts, &text, 300., 100., 1, None);
        prepare_text_paints(&fonts, &text, &mut cached, &images, 300., 100.);
        let actual = text_fill_pixels(&cached);
        let mut expected = skia_safe::surfaces::raster_n32_premul((300, 100)).unwrap();
        expected.canvas().clear(skia_safe::Color::TRANSPARENT);
        let eff = crate::scene::modifiers::EffectiveLocal {
            x: 0.,
            y: 0.,
            w: 300.,
            h: 100.,
            rotation: 0.,
            skew: 0.,
            flip_horizontal: false,
            corner_radius: [0.; 4],
        };
        draw_image(
            expected.canvas(),
            ImageDraw {
                detail: None,
                eff: &eff,
                image: images.image(7),
                image_ref: &image,
                smoothing: 0.,
                opacity: 1.,
            },
        );
        let info = skia_safe::ImageInfo::new(
            (300, 100),
            skia_safe::ColorType::RGBA8888,
            skia_safe::AlphaType::Unpremul,
            None,
        );
        let mut reference = vec![0u8; 300 * 100 * 4];
        assert!(expected.image_snapshot().read_pixels(
            &info,
            &mut reference,
            300 * 4,
            (0, 0),
            skia_safe::image::CachingHint::Disallow
        ));
        let mut compared = 0;
        for (actual, expected) in actual.chunks_exact(4).zip(reference.chunks_exact(4)) {
            if actual[3] == 255 {
                compared += 1;
                assert!(
                    actual
                        .iter()
                        .zip(expected)
                        .all(|(a, e)| (*a as i16 - *e as i16).abs() <= 2),
                    "image fit {fit:?}: {actual:?} vs {expected:?}"
                );
            }
        }
        assert!(compared > 100);
    }
}

/// A program paints a node-local box, which a glyph run does not have: a
/// program fill on text draws nothing, while the same text with a solid fill
/// draws glyphs (the control).
#[test]
fn program_fill_on_text_draws_nothing() {
    let fonts = FontStore::with_bundled();
    let ink = |paint: Paint| {
        let mut s = span("Program text", "inter-400-normal", 32.0, 0);
        s.fills[0].paint = paint;
        let text = TextData {
            paragraphs: vec![paragraph(vec![s])],
            ..Default::default()
        };
        let cached = layout_text(&fonts, &text, 400.0, f32::MAX, 1, None);
        let mut surface = skia_safe::surfaces::raster_n32_premul((400, 80)).unwrap();
        surface.canvas().clear(skia_safe::Color::WHITE);
        paint_text(surface.canvas(), &cached, 0.0, 0.0, 0.0, 1.0);
        let info = skia_safe::ImageInfo::new_n32_premul((400, 80), None);
        let mut px = vec![0u8; 400 * 80 * 4];
        assert!(surface.read_pixels(&info, &mut px, 400 * 4, (0, 0)));
        px.iter().filter(|&&b| b != 255).count()
    };
    assert!(
        ink(Paint::Solid { rgba: 0x000000FF }) > 0,
        "control draws glyphs"
    );
    assert_eq!(
        ink(Paint::Program {
            wire_id: 9,
            knobs: Vec::new()
        }),
        0
    );
}

// ───────────────────────── OPTICAL SIZE (opsz) ─────────────────────────

/// Width of `text` shaped through the store's own collection with the bundled
/// Inter at an EXPLICIT `wght`/`opsz` instance: the reference a run of that
/// size must match once it gets automatic optical sizing.
fn width_at_instance(fonts: &FontStore, text: &str, size: f32, weight: f32, opsz: f32) -> f32 {
    use skia_safe::font_arguments::{variation_position::Coordinate, VariationPosition};
    use skia_safe::textlayout::{ParagraphBuilder, ParagraphStyle, TextStyle};
    use skia_safe::{FontArguments, FourByteTag};

    let mut style = TextStyle::new();
    style.set_font_size(size);
    style.set_font_families(&["inter-400-normal"]);
    let coords = [
        Coordinate {
            axis: FourByteTag::from_chars('w', 'g', 'h', 't'),
            value: weight,
        },
        Coordinate {
            axis: FourByteTag::from_chars('o', 'p', 's', 'z'),
            value: opsz,
        },
    ];
    let args = FontArguments::new().set_variation_design_position(VariationPosition {
        coordinates: &coords,
    });
    style.set_font_arguments(Some(&args));
    let mut paragraph_style = ParagraphStyle::new();
    paragraph_style.set_text_style(&style);
    let mut builder = ParagraphBuilder::new(&paragraph_style, fonts.collection());
    builder.push_style(&style);
    builder.add_text(text);
    let mut paragraph = builder.build();
    paragraph.layout(f32::MAX);
    paragraph.max_intrinsic_width()
}

fn laid_out_width(fonts: &FontStore, text: &str, size: f32, weight: i32) -> f32 {
    let mut s = span(text, "inter-400-normal", size, 0x000000FF);
    s.font_weight = weight;
    let data = TextData {
        paragraphs: vec![paragraph(vec![s])],
        ..Default::default()
    };
    layout_text(fonts, &data, 100_000.0, f32::MAX, 1, None).content_width
}

/// Browsers set a variable font's `opsz` axis to the font size in CSS px
/// (`font-optical-sizing: auto`). The bundled Inter has `opsz` 14–32 (default
/// 14) and its large-size masters are tighter, so without this a 32px Inter
/// line lays out ~8% wider than the same text in Chrome.
#[test]
fn optical_size_follows_the_font_size_within_the_faces_axis_range() {
    const TEXT: &str = "The quick brown fox jumps over the lazy dog Weight 300 design";
    let fonts = FontStore::with_bundled();

    // The axis is real for this face: its two ends differ by well over 5%.
    let opsz14 = width_at_instance(&fonts, TEXT, 32.0, 400.0, 14.0);
    let opsz32 = width_at_instance(&fonts, TEXT, 32.0, 400.0, 32.0);
    assert!(opsz32 < opsz14 * 0.95, "opsz32 {opsz32} vs opsz14 {opsz14}");

    for weight in [300, 400, 700] {
        let w = weight as f32;
        // In range: opsz = font size.
        for size in [20.0_f32, 24.0, 32.0] {
            let got = laid_out_width(&fonts, TEXT, size, weight);
            let want = width_at_instance(&fonts, TEXT, size, w, size);
            assert!(
                (got - want).abs() < 0.01,
                "{weight} at {size}px: laid out {got}, opsz={size} instance {want}"
            );
        }
        // Below the axis: the face's minimum (14).
        let got = laid_out_width(&fonts, TEXT, 12.0, weight);
        let want = width_at_instance(&fonts, TEXT, 12.0, w, 14.0);
        assert!(
            (got - want).abs() < 0.01,
            "{weight} at 12px: {got} vs opsz14 {want}"
        );
        // Above the axis: the face's maximum (32).
        let got = laid_out_width(&fonts, TEXT, 48.0, weight);
        let want = width_at_instance(&fonts, TEXT, 48.0, w, 32.0);
        assert!(
            (got - want).abs() < 0.01,
            "{weight} at 48px: {got} vs opsz32 {want}"
        );
    }
}
