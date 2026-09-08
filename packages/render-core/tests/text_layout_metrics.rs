//! CRY-165 — cross-checks the CANONICAL text-layout metrics against things a
//! unit test inside the crate cannot reach: an actual raster, a second font
//! binary, and the native render host.
//!
//! Three questions, one file:
//!
//!   1. **Are the raster-free ink bounds actually the ink?** `metrics.rs` unions
//!      positioned glyph bounds instead of rasterising and scanning dark pixels
//!      (the Task-1 spike's method, and the method the Figma reference corpus
//!      was measured with). The two must agree, or the cheap one is not the same
//!      measurement — so here the payload IS rastered and the two are compared.
//!   2. **Does Auto line height come from the font?** Answering that needs two
//!      font binaries, and only one is bundled in the crate. Lobster is the
//!      checked-in e2e fixture.
//!   3. **Do web and native agree?** Both hosts route through the SAME
//!      `measure_text_layout_payload`, so parity is asserted at that entrypoint
//!      with identical serialized payloads and identical registered font bytes;
//!      the native `RenderHost` message path is additionally driven end to end
//!      under the `metal` feature.

use render_core::render::text::{
    measure_text_layout, measure_text_layout_payload, paint_text, text_paint_extent, InkBounds,
    TextLayoutMetrics, TextMeasurementStore, TEXT_LAYOUT_METRICS_BYTES,
    TEXT_LAYOUT_METRICS_VERSION,
};
use render_core::render::text::{layout_text, layout_width};
use render_core::scene::paint_data::{
    AutoResize, LetterSpacingUnit, LineHeightUnit, ListStyle, TextAlign, TextCase, TextDecoration,
};
use render_core::text::doc::{TextData, TextParagraph, TextSpan};
use render_core::text::fonts::{FontFlags, FontStore};
use skia_safe::{surfaces, Color, ColorType, ImageInfo};

const LOBSTER: &[u8] = include_bytes!("../../../e2e/fixtures/fonts/lobster-latin-400-normal.ttf");

const INTER: &str = "inter-400-normal";
const LOBSTER_ALIAS: &str = "lobster-400-normal";
const REFERENCE: &str = "AV To fj Żółć";
const SIZE: f32 = 100.0;

/// Enough words, at `SIZE`, that the widths below land on different line counts.
#[cfg(feature = "metal")]
const WRAPPING_REFERENCE: &str = "AV To fj Żółć AV To fj Żółć AV To fj Żółć";

/// Descending, so each successive box must wrap to strictly MORE lines. The
/// test asserts that, which is what proves the width reached the layout.
#[cfg(feature = "metal")]
const WRAPPING_WIDTHS: [f32; 3] = [2400.0, 1200.0, 600.0];

/// Padding around the laid-out box for the raster cross-check, in device px.
/// Ink can sit LEFT OF and ABOVE the layout origin (a swash, an accent at a
/// small line height), so the scan surface is padded on every side and the
/// reading is expressed relative to the origin — which lets it go negative
/// exactly as the reference readings do.
const INK_PAD: i32 = 220;

/// Dark-pixel threshold for the raster scan — the Task-1 spike's value.
const INK_THRESHOLD: u8 = 240;

/// How far the raster-free bounds may sit OUTSIDE the dark-pixel scan on any
/// edge. Skia's glyph bounds are integral and cover the anti-aliased fringe the
/// scan's threshold drops, so the raster-free box is a small superset. Measured
/// maximum across this corpus: 1.53 px (the reference string's right edge in
/// Inter); every other edge lands at or under 1.0.
const INK_OUTSIDE_SLACK: f32 = 2.0;

/// …and how far it may sit INSIDE the scan. The scan reports whole PIXELS, so a
/// glyph edge at x = 585.9 lights the pixel column [585, 586) and the scan
/// reports 586 — up to one pixel of the scan's own discretisation, in the
/// direction that would otherwise look like the geometry being too tight.
/// Anything beyond one pixel here would mean the raster-free box genuinely
/// clips painted ink, which is the failure that matters.
const INK_INSIDE_SLACK: f32 = 1.0;

fn fonts() -> FontStore {
    let mut store = FontStore::with_bundled();
    assert!(
        store.register(LOBSTER, LOBSTER_ALIAS, FontFlags::default()),
        "the checked-in Lobster fixture must decode",
    );
    store
}

fn span(text: &str, alias: &str, line_height: (f32, LineHeightUnit), spacing: f32) -> TextSpan {
    TextSpan {
        font_id: 0,
        font_alias: alias.to_string(),
        pm_start: 0,
        text: text.to_string(),
        font_size: SIZE,
        font_weight: 400,
        color: 0x000000FF,
        letter_spacing: spacing,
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

fn payload(text: &str, alias: &str, line_height: (f32, LineHeightUnit), spacing: f32) -> TextData {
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
                spans: vec![span(line, alias, line_height, spacing)],
            })
            .collect(),
        ..Default::default()
    }
}

const AUTO: (f32, LineHeightUnit) = (0.0, LineHeightUnit::Auto);

fn measure(fonts: &FontStore, text: &TextData) -> TextLayoutMetrics {
    measure_text_layout(fonts, text, 0.0, f32::MAX, 1)
}

// ────────────────────────────────────────────────────────────────────────────
// 1. The raster-free ink bounds ARE the ink
// ────────────────────────────────────────────────────────────────────────────

/// Raster the laid-out payload and read the dark-pixel bounding box relative to
/// the layout origin — the Task-1 spike's `ink_bounds`, verbatim in method, kept
/// HERE (in a test) and out of `metrics.rs` (production), where per-node
/// per-frame rasterisation on the geometry path would be catastrophic and would
/// make ink resolution-dependent.
fn rastered_ink(fonts: &FontStore, text: &TextData) -> Option<InkBounds> {
    let box_w = layout_width(text.auto_resize, 0.0);
    let cached = layout_text(fonts, text, box_w, f32::MAX, 1, None);
    let w = (cached.content_width.ceil() as i32) + INK_PAD * 2;
    let h = (cached.total_height.ceil() as i32) + INK_PAD * 2;
    let mut surface = surfaces::raster_n32_premul((w, h))?;
    surface.canvas().clear(Color::WHITE);
    paint_text(
        surface.canvas(),
        fonts,
        &cached,
        INK_PAD as f32,
        INK_PAD as f32,
        0.0,
        1.0,
    );
    let info = ImageInfo::new(
        (w, h),
        ColorType::RGBA8888,
        skia_safe::AlphaType::Premul,
        None,
    );
    let mut pixels = vec![0u8; (w * h * 4) as usize];
    if !surface.read_pixels(&info, &mut pixels, (w * 4) as usize, (0, 0)) {
        return None;
    }
    let (mut min_x, mut min_y, mut max_x, mut max_y) = (i32::MAX, i32::MAX, i32::MIN, i32::MIN);
    for y in 0..h {
        for x in 0..w {
            let i = ((y * w + x) * 4) as usize;
            if pixels[i] < INK_THRESHOLD
                || pixels[i + 1] < INK_THRESHOLD
                || pixels[i + 2] < INK_THRESHOLD
            {
                min_x = min_x.min(x);
                min_y = min_y.min(y);
                max_x = max_x.max(x);
                max_y = max_y.max(y);
            }
        }
    }
    if min_x == i32::MAX {
        return None;
    }
    Some(InkBounds {
        x: (min_x - INK_PAD) as f32,
        y: (min_y - INK_PAD) as f32,
        width: (max_x - min_x + 1) as f32,
        height: (max_y - min_y + 1) as f32,
    })
}

#[test]
fn raster_free_ink_bounds_agree_with_a_dark_pixel_scan() {
    let fonts = fonts();
    let corpus: Vec<(&str, TextData)> = vec![
        ("A", payload("A", INTER, AUTO, 0.0)),
        ("Åg", payload("\u{00c5}g", INTER, AUTO, 0.0)),
        (
            "Åg @150px",
            payload("\u{00c5}g", INTER, (150.0, LineHeightUnit::Px), 0.0),
        ),
        (
            "Åg @50px (overflow)",
            payload("\u{00c5}g", INTER, (50.0, LineHeightUnit::Px), 0.0),
        ),
        ("reference/Inter", payload(REFERENCE, INTER, AUTO, 0.0)),
        ("reference/Lobster", payload(REFERENCE, LOBSTER_ALIAS, AUTO, 0.0)),
        ("reference +20%", payload(REFERENCE, INTER, AUTO, 20.0)),
        ("reference -10%", payload(REFERENCE, INTER, AUTO, -10.0)),
        ("two lines", payload("A\nVV", INTER, AUTO, 0.0)),
    ];

    for (label, text) in corpus {
        let raster_free = measure(&fonts, &text)
            .ink_bounds
            .unwrap_or_else(|| panic!("{label}: the raster-free path found no ink"));
        let rastered = rastered_ink(&fonts, &text)
            .unwrap_or_else(|| panic!("{label}: the raster found no ink"));

        // Every edge must agree. The two tolerances are NOT symmetric on
        // purpose: outside is anti-aliasing plus integral glyph bounds, and is
        // harmless (a conservative invalidation input); inside is the scan's own
        // pixel grid, and more than a pixel of it would mean the cheap geometry
        // genuinely clips painted ink.
        for (edge, outside) in [
            ("left", rastered.x - raster_free.x),
            ("top", rastered.y - raster_free.y),
            (
                "right",
                (raster_free.x + raster_free.width) - (rastered.x + rastered.width),
            ),
            (
                "bottom",
                (raster_free.y + raster_free.height) - (rastered.y + rastered.height),
            ),
        ] {
            assert!(
                outside <= INK_OUTSIDE_SLACK,
                "{label}: raster-free ink sits {outside} px outside the painted ink on the \
                 {edge} (limit {INK_OUTSIDE_SLACK}); raster-free {raster_free:?}, \
                 painted {rastered:?}",
            );
            assert!(
                outside >= -INK_INSIDE_SLACK,
                "{label}: raster-free ink sits {} px INSIDE the painted ink on the {edge} \
                 (limit {INK_INSIDE_SLACK}) — it would clip real glyphs; raster-free \
                 {raster_free:?}, painted {rastered:?}",
                -outside,
            );
        }
    }
}

// ────────────────────────────────────────────────────────────────────────────
// 2. Auto line height comes from the FONT, not from a constant
// ────────────────────────────────────────────────────────────────────────────

#[test]
fn auto_line_height_differs_between_two_real_font_binaries() {
    let fonts = fonts();
    let inter = measure(&fonts, &payload(REFERENCE, INTER, AUTO, 0.0));
    let lobster = measure(&fonts, &payload(REFERENCE, LOBSTER_ALIAS, AUTO, 0.0));

    // Measured: Inter 121, Lobster 125 at 100 px — and the reference tool reports
    // exactly those two numbers. No single multiplier produces both, which is why
    // Auto line height cannot be a constant anywhere: the TypeScript side's 1.2
    // (now `APPROXIMATE_LINE_HEIGHT_RATIO`, and no longer an authority for any
    // box) yields 120 for both faces.
    assert!(
        (inter.logical_height - 121.0).abs() < 0.01,
        "Inter Auto line height at 100 px: {}",
        inter.logical_height,
    );
    assert!(
        (lobster.logical_height - 125.0).abs() < 0.01,
        "Lobster Auto line height at 100 px: {}",
        lobster.logical_height,
    );
    assert!(
        (inter.logical_height - lobster.logical_height).abs() > 1.0,
        "two fonts must not share one Auto line height",
    );
}

#[test]
fn a_swash_overhangs_the_logical_box_without_enlarging_it() {
    let fonts = fonts();
    let metrics = measure(&fonts, &payload(REFERENCE, LOBSTER_ALIAS, AUTO, 0.0));
    let ink = metrics.ink_bounds.expect("Lobster paints ink");
    // The reference capture reads a NEGATIVE right inset for Lobster (-4): the
    // final glyph's tail is painted outside the node. The logical box must not
    // grow to swallow it.
    assert!(
        ink.x + ink.width > metrics.logical_width,
        "Lobster's tail must reach past the logical width: ink {ink:?}, box width {}",
        metrics.logical_width,
    );
}

#[test]
fn an_unregistered_family_still_measures_finitely() {
    // A run whose family has not been registered falls back rather than failing:
    // geometry must still get a number, and a later `register_font` re-measures.
    let fonts = FontStore::with_bundled();
    let metrics = measure(&fonts, &payload("A", "9999-400-normal", AUTO, 0.0));
    assert!(
        metrics.logical_width.is_finite() && metrics.logical_width > 0.0,
        "fallback still measures: {}",
        metrics.logical_width,
    );
    assert!(metrics.logical_height.is_finite() && metrics.logical_height > 0.0);
}

// ────────────────────────────────────────────────────────────────────────────
// 3. The painted extent covers the ink on EVERY side (spec invariants 3/4/11)
// ────────────────────────────────────────────────────────────────────────────

/// One reference case: a payload plus the LOGICAL box Scene Geometry writes for
/// it. For an Auto-box node the box IS the metrics' own logical size, so every
/// pixel of ink outside it is legal overhang the node still paints — and which
/// the invalidation / cull / export extent therefore has to cover.
fn overflow_corpus(fonts: &FontStore) -> Vec<(&'static str, TextData)> {
    vec![
        // Lobster's final tail is painted PAST the right edge of the box: the
        // reference capture reads a right inset of -4 at 100 px.
        ("Lobster right overhang", payload(REFERENCE, LOBSTER_ALIAS, AUTO, 0.0)),
        // Synthesized oblique (render-core bundles no italic face): the slant
        // pushes ink past the box on the inline axis.
        ("Inter Italic slant", italic_payload(REFERENCE, INTER, AUTO)),
        // 100 px glyphs in an explicit 50 px line box: ink reaches ABOVE the
        // layout origin and BELOW the block. The repo ships no Arabic or emoji
        // face, so this is the in-repo stand-in for the reference tool's Arabic
        // row — the same overflow geometry from a font we actually have.
        (
            "100px glyphs in a 50px line box",
            payload("\u{00c5}g", INTER, (50.0, LineHeightUnit::Px), 0.0),
        ),
        // A run whose authored underline offset + thickness put a painted band
        // well below every glyph. Neither field has a ceiling, so no constant
        // can bound it.
        ("authored underline offset", underlined_payload(fonts)),
    ]
}

fn italic_payload(text: &str, alias: &str, line_height: (f32, LineHeightUnit)) -> TextData {
    let mut data = payload(text, alias, line_height, 0.0);
    for para in data.paragraphs.iter_mut() {
        for run in para.spans.iter_mut() {
            run.italic = true;
        }
    }
    data
}

fn underlined_payload(_fonts: &FontStore) -> TextData {
    let mut data = payload("Underlined", INTER, AUTO, 0.0);
    for para in data.paragraphs.iter_mut() {
        for run in para.spans.iter_mut() {
            run.decoration = TextDecoration::Underline;
            run.decoration_offset = 90.0;
            run.decoration_thickness = 12.0;
        }
    }
    data
}

#[test]
fn the_painted_extent_covers_legal_ink_overhang_on_every_side() {
    let fonts = fonts();
    let mut clipped: Vec<String> = Vec::new();
    for (label, text) in overflow_corpus(&fonts) {
        // The logical box the node ends up with — metrics own it, and invariant
        // 3 says ink overhang must NOT enlarge it.
        let metrics = measure(&fonts, &text);
        let (box_w, box_h) = (metrics.logical_width, metrics.logical_height);
        let ink = metrics
            .ink_bounds
            .unwrap_or_else(|| panic!("{label}: the payload paints ink"));

        let cached = layout_text(
            &fonts,
            &text,
            layout_width(text.auto_resize, box_w),
            box_h,
            1,
            None,
        );
        let [l, t, r, b] = text_paint_extent(Some(&text), box_w, box_h, Some(&cached));

        let short: Vec<String> = [
            ("left", l - ink.x),
            ("top", t - ink.y),
            ("right", (ink.x + ink.width) - r),
            ("bottom", (ink.y + ink.height) - b),
        ]
        .into_iter()
        .filter(|(_, short_by)| *short_by > 0.0)
        .map(|(edge, short_by)| format!("{edge} by {short_by}"))
        .collect();
        if !short.is_empty() {
            clipped.push(format!(
                "{label}: short on {} — extent [{l}, {t}, {r}, {b}], ink {ink:?}",
                short.join(", "),
            ));
        }
    }
    assert!(
        clipped.is_empty(),
        "the painted extent stops short of ink the node legitimately draws, so that ink is \
         clipped / culled / missed by invalidation:\n  {}",
        clipped.join("\n  "),
    );
}

// ────────────────────────────────────────────────────────────────────────────
// 4. Web / native parity
// ────────────────────────────────────────────────────────────────────────────

/// The exact TEXT delta section bytes for a one-paragraph payload, hand-built
/// so both hosts are fed the SAME serialized document rather than two
/// `TextData`s the test constructed twice.
///
/// `auto_resize` is a PARAMETER rather than a constant because it decides
/// whether `box_w` reaches the layout at all: `layout_width` returns `f32::MAX`
/// for the auto-width modes, so an auto-both payload lays out unbounded and
/// every box width produces the identical result. A test that varies the width
/// of an auto-both payload is asserting the same thing repeatedly.
fn text_section_bytes_with_mode(
    text: &str,
    font_id: u32,
    spacing_percent: f32,
    auto_resize: u8,
) -> Vec<u8> {
    use render_core::delta::generated_layout_v2::{
        LETTER_SPACING_UNIT_PERCENT, LIST_STYLE_NONE, TEXT_ALIGN_LEFT, TEXT_SPAN_OFFSET_BYTELEN,
        TEXT_SPAN_OFFSET_COLOR, TEXT_SPAN_OFFSET_FONTID, TEXT_SPAN_OFFSET_FONTSIZE,
        TEXT_SPAN_OFFSET_FONTWEIGHT, TEXT_SPAN_OFFSET_LETTERSPACING,
        TEXT_SPAN_OFFSET_LETTERSPACINGUNIT, TEXT_SPAN_OFFSET_LINEHEIGHT, TEXT_SPAN_OFFSET_PMSTART,
        TEXT_SPAN_RECORD_SIZE, TEXT_TRUNCATION_NONE, VERTICAL_ALIGN_TOP,
    };
    let blob = text.as_bytes();
    let mut out = vec![auto_resize, VERTICAL_ALIGN_TOP, TEXT_TRUNCATION_NONE, 0];
    out.extend_from_slice(&(-1i32).to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&[0u8; 2]);
    out.extend_from_slice(&1u16.to_le_bytes());
    out.push(TEXT_ALIGN_LEFT);
    out.push(LIST_STYLE_NONE);
    out.extend_from_slice(&0f32.to_le_bytes());
    out.extend_from_slice(&0f32.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&[0u8; 2]);
    let mut record = vec![0u8; TEXT_SPAN_RECORD_SIZE];
    record[TEXT_SPAN_OFFSET_FONTID..TEXT_SPAN_OFFSET_FONTID + 4]
        .copy_from_slice(&font_id.to_le_bytes());
    record[TEXT_SPAN_OFFSET_PMSTART..TEXT_SPAN_OFFSET_PMSTART + 4]
        .copy_from_slice(&0u32.to_le_bytes());
    record[TEXT_SPAN_OFFSET_BYTELEN..TEXT_SPAN_OFFSET_BYTELEN + 4]
        .copy_from_slice(&(blob.len() as u32).to_le_bytes());
    record[TEXT_SPAN_OFFSET_FONTSIZE..TEXT_SPAN_OFFSET_FONTSIZE + 4]
        .copy_from_slice(&SIZE.to_le_bytes());
    record[TEXT_SPAN_OFFSET_FONTWEIGHT..TEXT_SPAN_OFFSET_FONTWEIGHT + 4]
        .copy_from_slice(&400i32.to_le_bytes());
    record[TEXT_SPAN_OFFSET_COLOR..TEXT_SPAN_OFFSET_COLOR + 4]
        .copy_from_slice(&0x000000FFu32.to_le_bytes());
    record[TEXT_SPAN_OFFSET_LETTERSPACING..TEXT_SPAN_OFFSET_LETTERSPACING + 4]
        .copy_from_slice(&spacing_percent.to_le_bytes());
    record[TEXT_SPAN_OFFSET_LETTERSPACINGUNIT] = LETTER_SPACING_UNIT_PERCENT;
    record[TEXT_SPAN_OFFSET_LINEHEIGHT..TEXT_SPAN_OFFSET_LINEHEIGHT + 4]
        .copy_from_slice(&0f32.to_le_bytes());
    out.extend_from_slice(&record);
    out.extend_from_slice(blob);
    out
}

/// The auto-both payload the unbounded parity cases use.
fn text_section_bytes(text: &str, font_id: u32, spacing_percent: f32) -> Vec<u8> {
    text_section_bytes_with_mode(
        text,
        font_id,
        spacing_percent,
        render_core::delta::generated_layout_v2::AUTO_RESIZE_AUTO_BOTH,
    )
}

/// A WRAPPING payload — `Fixed` is one of the two modes `layout_width` passes
/// `box_w` through to, so this is what makes a box width an input to the layout
/// rather than a number the mode discards.
#[cfg(feature = "metal")]
fn wrapping_text_section_bytes(text: &str, font_id: u32) -> Vec<u8> {
    text_section_bytes_with_mode(
        text,
        font_id,
        0.0,
        render_core::delta::generated_layout_v2::AUTO_RESIZE_FIXED,
    )
}

/// The payloads both hosts are asked to measure. Font id 1 is registered from
/// the Lobster bytes on each side, so parity covers a face that arrived over the
/// registration channel and not only the crate-bundled one.
fn parity_payloads() -> Vec<(&'static str, Vec<u8>)> {
    vec![
        ("bundled/A", text_section_bytes("A", 0, 0.0)),
        ("bundled/reference", text_section_bytes(REFERENCE, 0, 0.0)),
        (
            "bundled/reference +20%",
            text_section_bytes(REFERENCE, 0, 20.0),
        ),
        ("registered/reference", text_section_bytes(REFERENCE, 1, 0.0)),
    ]
}

fn decode(bytes: &[u8]) -> (u32, u32, f32, f32, u32, f32, f32, u32, f32, f32, f32, f32) {
    assert_eq!(bytes.len(), TEXT_LAYOUT_METRICS_BYTES);
    let u32_at = |off: usize| u32::from_le_bytes(bytes[off..off + 4].try_into().unwrap());
    let f32_at = |off: usize| f32::from_le_bytes(bytes[off..off + 4].try_into().unwrap());
    (
        u32_at(0),
        u32_at(4),
        f32_at(8),
        f32_at(12),
        u32_at(16),
        f32_at(20),
        f32_at(24),
        u32_at(28),
        f32_at(32),
        f32_at(36),
        f32_at(40),
        f32_at(44),
    )
}

/// The font store both hosts build: the crate-bundled Inter plus one face
/// registered over the runtime channel under family id 1.
fn parity_font_store() -> FontStore {
    let mut store = FontStore::with_bundled();
    assert!(store.register(LOBSTER, "1-400-normal", FontFlags::default()));
    store
}

/// The MEASUREMENT-ONLY store the native shell's in-webview wasm instance runs,
/// seeded through its own registration entrypoint with the same face the other
/// two sides get. Deliberately built by CALLING `register_font` rather than by
/// composing a `FontStore` by hand: the alias that registration derives is the
/// join between the font channel and a text span's numeric `font_id`, so a test
/// that spelled the alias itself would prove the layout matches while leaving
/// the one thing that can actually diverge unmeasured.
fn parity_measurement_store() -> TextMeasurementStore {
    let mut store = TextMeasurementStore::new();
    assert!(
        store.register_font(1, 1, LOBSTER, 400, 0, 0),
        "the measurement store decodes a face pushed over the registration channel",
    );
    store
}

/// The measurement-only path is the SHARED path.
///
/// It matters more here than the phrase usually does. On native this store is
/// the only thing that sizes a text node — the painting core is behind an async
/// IPC boundary and cannot answer inside the frame that needs the answer — so
/// "same Rust, same font bytes" is a claim about two DIFFERENT compiled
/// instances of render-core agreeing, and it is only worth anything tested.
#[test]
fn the_measurement_only_store_matches_the_shared_entrypoint() {
    for (label, document) in parity_payloads() {
        let expected = measure_text_layout_payload(&parity_font_store(), &document, 0.0, f32::MAX, 7)
            .unwrap_or_else(|_| panic!("{label}: the shared entrypoint measures"));
        let actual = parity_measurement_store()
            .measure(&document, 0.0, f32::MAX, 7)
            .unwrap_or_else(|_| panic!("{label}: the measurement store measures"));
        assert_eq!(
            actual, expected,
            "{label}: a surfaceless measurement must equal the painting core's, byte for byte",
        );
    }

    // …and a payload it cannot read is "no measurement", never a zero record.
    assert!(
        parity_measurement_store()
            .measure(&[0u8; 3], 0.0, f32::MAX, 1)
            .is_err(),
        "a truncated payload has no measurement",
    );
}

/// A face that never arrived measures against the SAME fallback on both sides.
///
/// This is the failure the structural font fan-out exists to prevent, stated as
/// a measurement: a store that had been built without the bundled faces would
/// still answer finitely and plausibly here, and differ from the painting core
/// by exactly the amount Inter differs from whatever it found instead.
#[test]
fn an_unregistered_family_falls_back_identically_in_the_measurement_store() {
    let document = text_section_bytes(REFERENCE, 99, 0.0);
    let expected = measure_text_layout_payload(&FontStore::with_bundled(), &document, 0.0, f32::MAX, 4)
        .expect("the shared entrypoint measures");
    assert_eq!(
        TextMeasurementStore::new()
            .measure(&document, 0.0, f32::MAX, 4)
            .expect("the measurement store measures"),
        expected,
        "an unresolved family must fall back to the same bundled face on both sides",
    );
}

#[test]
fn the_shared_entrypoint_is_deterministic_for_identical_payloads_and_fonts() {
    // Both hosts call `measure_text_layout_payload`; the ONLY thing that varies
    // between them is how the bytes travelled. So parity reduces to: the same
    // bytes and the same registered faces produce the same record, every time.
    for (label, document) in parity_payloads() {
        let first = measure_text_layout_payload(&parity_font_store(), &document, 0.0, f32::MAX, 7)
            .unwrap_or_else(|_| panic!("{label}: measures"));
        let second = measure_text_layout_payload(&parity_font_store(), &document, 0.0, f32::MAX, 7)
            .unwrap_or_else(|_| panic!("{label}: measures"));
        assert_eq!(
            first, second,
            "{label}: two independently built font stores must measure identically",
        );
        let (version, revision, width, height, has_line, ..) = decode(&first);
        assert_eq!(version, TEXT_LAYOUT_METRICS_VERSION);
        assert_eq!(revision, 7, "{label}: the request revision is echoed");
        assert!(width > 0.0 && height > 0.0, "{label}: {width}x{height}");
        assert_eq!(has_line, 1, "{label}: a laid-out payload has a first line");
    }
}

#[cfg(feature = "metal")]
mod native_host {
    use super::*;
    use render_core::native_api::{
        BuiltTarget, HostConfig, RenderDrivePolicy, RenderHost,
    };
    use render_core::platform::metal;
    use render_core::render::Viewport;

    const SURFACE: i32 = 256;

    fn spawn() -> Option<RenderHost> {
        metal::offscreen_pair(64, 64)?;
        RenderHost::spawn(
            || {
                let (ctx, screen) = metal::offscreen_pair(SURFACE, SURFACE)?;
                Some(BuiltTarget {
                    ctx,
                    screen,
                    target: Box::new(render_core::native_api::OffscreenTarget),
                    resize: Box::new(metal::offscreen_surface),
                })
            },
            HostConfig {
                viewport: Viewport {
                    scale: 1.0,
                    dpr: 1.0,
                    surface_w: SURFACE as f32,
                    surface_h: SURFACE as f32,
                    ..Viewport::default()
                },
                budget: None,
                frame_budget_ms: 16.0,
                render_drive: RenderDrivePolicy::Autonomous,
            },
        )
        .ok()
    }

    /// The native host answers the SAME record the shared entrypoint produces,
    /// for the same bytes and the same registered face — including one that
    /// arrived over the runtime font-registration channel, which is the only
    /// part of the font store the two hosts populate differently.
    #[test]
    fn the_native_host_returns_the_shared_entrypoints_record() {
        let Some(host) = spawn() else {
            eprintln!("text_layout_metrics native parity: no Metal device; skipping");
            return;
        };
        host.register_font(1, 1, LOBSTER.to_vec(), 400, 0, 0).unwrap();

        for (label, document) in parity_payloads() {
            let expected =
                measure_text_layout_payload(&parity_font_store(), &document, 0.0, f32::MAX, 7)
                    .unwrap_or_else(|_| panic!("{label}: the shared entrypoint measures"));
            let actual = host
                .text_layout_metrics(&document, 0.0, f32::MAX, 7)
                .expect("the host is alive");
            assert_eq!(
                actual,
                expected.to_vec(),
                "{label}: native must return the shared entrypoint's record byte for byte",
            );
        }

        // A malformed payload is "no measurement", not a zero-filled record: a
        // caller that mistook zeros for a measurement would collapse the box.
        assert!(
            host.text_layout_metrics(&[0u8; 3], 0.0, f32::MAX, 1)
                .expect("the host is alive")
                .is_empty(),
            "a truncated payload replies with an empty buffer",
        );

        host.shutdown();
    }

    /// THE Task-4 claim, end to end: the surfaceless store the native shell
    /// measures with and the Metal render host that paints agree byte for byte.
    ///
    /// These are the two instances that actually run side by side on native —
    /// one compiled to wasm inside the webview, one on the render thread — and
    /// they are fed here the way the product feeds them: the same serialized
    /// TEXT section, and the same font bytes pushed through each side's own
    /// registration entrypoint with the same `(family_id, face_id, weight,
    /// style, flags)` tuple. Nothing about the aliasing, the fallback chain or
    /// the layout is asserted separately; the encoded record covers all three,
    /// and a byte-for-byte equality is stronger than any tolerance a comparison
    /// of logical fields could state.
    #[test]
    fn the_measurement_store_and_the_native_host_agree() {
        let Some(host) = spawn() else {
            eprintln!("text_layout_metrics measurement parity: no Metal device; skipping");
            return;
        };
        host.register_font(1, 1, LOBSTER.to_vec(), 400, 0, 0).unwrap();
        let measurement = parity_measurement_store();

        for (label, document) in parity_payloads() {
            let painted = host
                .text_layout_metrics(&document, 0.0, f32::MAX, 7)
                .expect("the host is alive");
            let measured = measurement
                .measure(&document, 0.0, f32::MAX, 7)
                .unwrap_or_else(|_| panic!("{label}: the measurement store measures"));
            assert_eq!(
                measured.to_vec(),
                painted,
                "{label}: the in-webview measurement instance and the Metal painting host \
                 must return the same record",
            );
        }

        // The same equality under a WRAPPING constraint. This is the case the
        // unbounded payloads above cannot reach: two stores agreeing on one long
        // line say nothing about whether they choose the SAME line breaks, which
        // is where a divergent face or fallback chain would first show up.
        //
        // The payload is `Fixed` deliberately. `layout_width` returns `f32::MAX`
        // for the auto-width modes, so varying `box_w` on an auto-both payload
        // measures one unbounded layout several times over.
        let document = wrapping_text_section_bytes(WRAPPING_REFERENCE, 1);
        let mut heights = Vec::new();
        for box_w in WRAPPING_WIDTHS {
            let measured = measurement
                .measure(&document, box_w, f32::MAX, 11)
                .expect("the measurement store measures");
            assert_eq!(
                measured.to_vec(),
                host.text_layout_metrics(&document, box_w, f32::MAX, 11)
                    .expect("the host is alive"),
                "wrapping at box width {box_w} must break identically on both instances",
            );
            heights.push(decode(&measured).3);
        }
        // …and prove the widths were load-bearing. Equal heights would mean the
        // constraint never reached the layout and the assertions above compared
        // one answer to itself three times — the exact way this test was wrong
        // before.
        //
        // Measured: 125 / 250 / 375 at the three widths — one, two and three
        // lines of a 125-unit line box.
        assert!(
            heights.windows(2).all(|pair| pair[0] < pair[1]),
            "each narrower box must wrap to strictly more lines (taller result); \
             got heights {heights:?}",
        );

        host.shutdown();
    }

    /// R8: the measurement carries its own payload, so it must NOT be
    /// classified as a read-back. A read-back makes the loop drain the pending
    /// schedule to `Full` first — silently reacquiring on native the one-frame
    /// lag this whole change removes. Asserted behaviourally: a scene delta is
    /// applied (leaving the renderer dirty) and the measurement still answers
    /// immediately with the right numbers.
    #[test]
    fn a_dirty_renderer_measures_without_first_draining_a_frame() {
        let Some(host) = spawn() else {
            eprintln!("text_layout_metrics dirty-renderer probe: no Metal device; skipping");
            return;
        };
        assert_eq!(
            host.apply_deltas(render_core::testing::tiny_scene_delta_v2().0)
                .unwrap(),
            0,
        );
        let document = text_section_bytes(REFERENCE, 0, 0.0);
        let expected =
            measure_text_layout_payload(&FontStore::with_bundled(), &document, 0.0, f32::MAX, 3)
                .expect("the shared entrypoint measures");
        assert_eq!(
            host.text_layout_metrics(&document, 0.0, f32::MAX, 3)
                .expect("the host is alive"),
            expected.to_vec(),
            "a payload measurement does not depend on anything having been painted",
        );
        host.shutdown();
    }
}
