//! DISPOSABLE SPIKE — CRY-165 Task 1 (the mandatory differential spike).
//!
//! PRESERVED COPY. The worktree this was written in
//! (/Users/kamilmoskala/.codex/worktrees/ebe2/crystal) was deleted by an
//! external process mid-run. Restore this file to
//! `packages/render-core/tests/text_metrics_spike.rs` when the worktree is
//! recreated.
//!
//! Status when the worktree vanished: the file COMPILED and the first probe
//! (`cached_node_readback_returns_metrics_for_the_payload_just_pushed`, the
//! earlier RED-only version) had been RUN and observed failing exactly as
//! predicted. The full file below had been written but its first run was cut
//! off by the deletion.
//!
//! Deleted by Task 7. Nothing in `src/` depends on this file; it adds no
//! production code and changes no production behaviour.
//!
//! This is the Rust half of the spike. It answers the specification's
//! architecture gate — can render-core measure the CURRENT text payload
//! synchronously, without a previously painted scene? — and produces the
//! canonical (Skia/SkParagraph) side of the differential corpus. The TypeScript
//! half (`packages/renderer/scripts/text-metrics-spike.ts`) records what the
//! current TypeScript authority produces for the same corpus and merges both
//! into `packages/renderer/.text-metrics-spike/result.json`.
//!
//! Font corpus is Inter Regular (crate-bundled), Inter "Italic" (the bundled
//! ROMAN face with a synthesized oblique — render-core bundles no true italic)
//! and Lobster (the checked-in e2e fixture). Noto Serif and Roboto Mono binaries
//! are not in this repository and none are added here; their Figma rows are
//! carried through as `no-binary-in-repo`.

use std::fs;
use std::path::PathBuf;

use render_core::delta::generated_layout_v2::{
    AUTO_RESIZE_AUTO_BOTH, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION,
    HEADER_FLAG_BULK, KIND_TEXT, LIST_STYLE_NONE, OFFSET_BLENDMODE, OFFSET_FLAGS, OFFSET_H,
    OFFSET_ID, OFFSET_KIND, OFFSET_OPACITY, OFFSET_PARENT, OFFSET_SECTIONMASK, OFFSET_W, OFFSET_X,
    OFFSET_Y, OP_UPSERT, SECTION_BIT_TEXT, TEXT_ALIGN_LEFT, TEXT_SPAN_OFFSET_BYTELEN,
    TEXT_SPAN_OFFSET_COLOR, TEXT_SPAN_OFFSET_FONTID, TEXT_SPAN_OFFSET_FONTSIZE,
    TEXT_SPAN_OFFSET_FONTWEIGHT, TEXT_SPAN_OFFSET_LETTERSPACING, TEXT_SPAN_OFFSET_LINEHEIGHT,
    TEXT_SPAN_OFFSET_PMSTART, TEXT_SPAN_RECORD_SIZE, TEXT_TRUNCATION_NONE, UPSERT_CORE_SIZE,
    VERTICAL_ALIGN_TOP,
};
use render_core::render::text::{layout_text, layout_width, paint_text};
use render_core::scene::paint_data::{
    AutoResize, LetterSpacingUnit, LineHeightUnit, ListStyle, TextAlign, TextCase, TextDecoration,
};
use render_core::text::doc::{TextData, TextParagraph, TextSpan};
use render_core::text::fonts::{FontFlags, FontStore};
use skia_safe::{surfaces, Color, ColorType, ImageInfo};

const LOBSTER: &[u8] = include_bytes!("../../../e2e/fixtures/fonts/lobster-latin-400-normal.ttf");

const INTER: &str = "inter-400-normal";
const INTER_ITALIC: &str = "inter-400-italic";
const LOBSTER_ALIAS: &str = "lobster-400-normal";

/// The Figma capture's reference string. 13 grapheme clusters.
const REFERENCE: &str = "AV To fj Żółć";

/// Ink-scan padding around the laid-out box, in device px. Ink may sit left of
/// and above the layout origin (Lobster's swash, an accent at line-height 50),
/// so the scan surface is padded on every side and the reading is expressed
/// relative to the origin, which lets an inset go negative exactly as Figma's
/// readings do.
const INK_PAD: i32 = 220;

/// Dark-pixel threshold for the ink scan. The same value `examples/font_oracle`
/// uses. Anti-aliasing makes any threshold worth about one screen pixel of
/// tolerance, which is also what the Figma capture's own note records.
const INK_THRESHOLD: u8 = 240;

// ────────────────────────────────────────────────────────────────────────────
// Corpus
// ────────────────────────────────────────────────────────────────────────────

#[derive(Clone, Copy, PartialEq)]
enum Family {
    Inter,
    InterItalic,
    Lobster,
}

impl Family {
    fn alias(self) -> &'static str {
        match self {
            Family::Inter => INTER,
            Family::InterItalic => INTER_ITALIC,
            Family::Lobster => LOBSTER_ALIAS,
        }
    }
    fn italic(self) -> bool {
        matches!(self, Family::InterItalic)
    }
    fn label(self) -> &'static str {
        match self {
            Family::Inter => "Inter Regular",
            Family::InterItalic => "Inter Italic (synthesized oblique)",
            Family::Lobster => "Lobster Regular",
        }
    }
}

#[derive(Clone, Copy)]
enum LineHeight {
    Auto,
    Px(f32),
}

struct Case {
    id: &'static str,
    /// The corpus group this row belongs to, mirroring the Figma fixture's own
    /// sections so the two can be read side by side.
    group: &'static str,
    text: &'static str,
    family: Family,
    line_height: LineHeight,
    /// Letter spacing in PERCENT of the font size (Figma's own unit here).
    letter_spacing_percent: f32,
    /// `None` where no Figma row exists for this case (a robustness or
    /// in-repo-construction row).
    figma_width: Option<f32>,
    figma_height: Option<f32>,
    /// Recorded but never asserted: no Arabic and no emoji font exists in this
    /// repository, so these rows lay out as `.notdef` against Inter alone.
    asserted_against_figma: bool,
    note: &'static str,
}

const FONT_SIZE: f32 = 100.0;

fn corpus() -> Vec<Case> {
    let plain = |id, group, text, family, figma_width: Option<f32>, figma_height, note| Case {
        id,
        group,
        text,
        family,
        line_height: LineHeight::Auto,
        letter_spacing_percent: 0.0,
        figma_width,
        figma_height,
        asserted_against_figma: figma_width.is_some(),
        note,
    };
    vec![
        // ── shaping: separate vs contextual ──────────────────────────────
        plain("shaping/A", "shaping", "A", Family::Inter, Some(68.0), None, ""),
        plain("shaping/V", "shaping", "V", Family::Inter, Some(68.0), None, ""),
        plain("shaping/AV", "shaping", "AV", Family::Inter, Some(129.0), None, "kerned pair"),
        plain("shaping/T", "shaping", "T", Family::Inter, Some(65.0), None, ""),
        plain("shaping/o", "shaping", "o", Family::Inter, Some(60.0), None, ""),
        plain("shaping/To", "shaping", "To", Family::Inter, Some(116.0), None, "kerned pair"),
        plain("shaping/f", "shaping", "f", Family::Inter, Some(37.0), None, ""),
        plain("shaping/i", "shaping", "i", Family::Inter, Some(24.0), None, ""),
        plain("shaping/fi", "shaping", "fi", Family::Inter, Some(60.0), None, "ligature"),
        // ── normalization ────────────────────────────────────────────────
        plain(
            "normalization/e-acute-precomposed",
            "letterSpacing",
            "\u{00e9}",
            Family::Inter,
            Some(59.0),
            None,
            "U+00E9",
        ),
        plain(
            "normalization/e-acute-decomposed",
            "letterSpacing",
            "e\u{0301}",
            Family::Inter,
            Some(59.0),
            None,
            "e + U+0301, one grapheme cluster",
        ),
        // ── whitespace and explicit lines ────────────────────────────────
        plain("whitespace/A", "whitespaceAndLines", "A", Family::Inter, Some(68.0), Some(121.0), ""),
        plain("whitespace/A-trailing", "whitespaceAndLines", "A ", Family::Inter, Some(96.0), Some(121.0), ""),
        plain("whitespace/leading-A", "whitespaceAndLines", " A", Family::Inter, Some(96.0), Some(121.0), ""),
        plain("whitespace/leading-A-trailing", "whitespaceAndLines", " A ", Family::Inter, Some(124.0), Some(121.0), ""),
        plain("whitespace/A-two-trailing", "whitespaceAndLines", "A  ", Family::Inter, Some(124.0), Some(121.0), ""),
        plain(
            "whitespace/A-newline-VV",
            "whitespaceAndLines",
            "A\nVV",
            Family::Inter,
            Some(136.0),
            Some(242.0),
            "widest explicit line, two line boxes",
        ),
        // ── per-font vertical metrics + the reference string ─────────────
        plain("font/inter-reference", "fontCases", REFERENCE, Family::Inter, Some(591.0), Some(121.0), ""),
        plain("font/lobster-reference", "fontCases", REFERENCE, Family::Lobster, Some(503.0), Some(125.0), "negative right ink inset in Figma (-4)"),
        plain(
            "font/inter-italic-reference",
            "fontCases",
            REFERENCE,
            Family::InterItalic,
            Some(591.0),
            Some(121.0),
            "render-core bundles no true italic; Skia synthesizes oblique from the roman face",
        ),
        // ── single-glyph ink bands ───────────────────────────────────────
        plain("glyph/x", "glyphCases", "x", Family::Inter, Some(55.0), Some(121.0), ""),
        plain("glyph/H", "glyphCases", "H", Family::Inter, Some(75.0), Some(121.0), ""),
        plain("glyph/Aring-g", "glyphCases", "\u{00c5}g", Family::Inter, Some(129.0), Some(121.0), ""),
        // ── line height ──────────────────────────────────────────────────
        Case {
            id: "lineHeight/Aring-g-150px",
            group: "lineHeightCases",
            text: "\u{00c5}g",
            family: Family::Inter,
            line_height: LineHeight::Px(150.0),
            letter_spacing_percent: 0.0,
            figma_width: Some(129.0),
            figma_height: Some(150.0),
            asserted_against_figma: true,
            note: "explicit 150px line height, half-leading above and below",
        },
        Case {
            id: "lineHeight/Aring-g-50px-overflow",
            group: "inkOverflow",
            text: "\u{00c5}g",
            family: Family::Inter,
            line_height: LineHeight::Px(50.0),
            letter_spacing_percent: 0.0,
            figma_width: None,
            figma_height: None,
            asserted_against_figma: false,
            note: "IN-REPO substitute for Figma's Arabic bottom-overflow row (no Arabic \
                   font exists here): a 100px glyph band inside a 50px logical line box \
                   must overflow above AND below without the logical box growing",
        },
        // ── letter spacing ───────────────────────────────────────────────
        Case {
            id: "letterSpacing/reference-plus20",
            group: "letterSpacingCases",
            text: REFERENCE,
            family: Family::Inter,
            line_height: LineHeight::Auto,
            letter_spacing_percent: 20.0,
            figma_width: Some(831.0),
            figma_height: Some(121.0),
            asserted_against_figma: true,
            note: "Figma: +240 over 591 = 12 internal boundaries of 13 clusters",
        },
        Case {
            id: "letterSpacing/reference-minus10",
            group: "letterSpacingCases",
            text: REFERENCE,
            family: Family::Inter,
            line_height: LineHeight::Auto,
            letter_spacing_percent: -10.0,
            figma_width: Some(471.0),
            figma_height: Some(121.0),
            asserted_against_figma: true,
            note: "Figma: -120 under 591 = 12 internal boundaries",
        },
        Case {
            id: "letterSpacing/e-acute-precomposed-plus20",
            group: "letterSpacingCases",
            text: "\u{00e9}",
            family: Family::Inter,
            line_height: LineHeight::Auto,
            letter_spacing_percent: 20.0,
            figma_width: Some(59.0),
            figma_height: None,
            asserted_against_figma: true,
            note: "one cluster, zero internal boundaries — no trailing spacing",
        },
        Case {
            id: "letterSpacing/e-acute-decomposed-plus20",
            group: "letterSpacingCases",
            text: "e\u{0301}",
            family: Family::Inter,
            line_height: LineHeight::Auto,
            letter_spacing_percent: 20.0,
            figma_width: Some(59.0),
            figma_height: None,
            asserted_against_figma: true,
            note: "one cluster, zero internal boundaries — no trailing spacing",
        },
        // ── robustness (no font in this repo covers these) ───────────────
        plain(
            "robustness/arabic",
            "glyphCases",
            "\u{0633}\u{0644}\u{0627}\u{0645}",
            Family::Inter,
            None,
            None,
            "RECORDED ONLY: no Arabic font in this repo; lays out as .notdef against Inter. \
             Figma (with its own fallback) reported 187x121 with ink ~15px below the box.",
        ),
        plain(
            "robustness/emoji",
            "glyphCases",
            "A\u{1f642}",
            Family::Inter,
            None,
            None,
            "RECORDED ONLY: no emoji font in this repo. Figma reported 168x121.",
        ),
    ]
}

/// The Figma rows whose faces do not exist in this repository. Recorded so the
/// gap is visible rather than silently dropped.
const NO_BINARY_ROWS: &[(&str, &str, f32, f32)] = &[
    ("font/noto-serif-reference", "Noto Serif Regular", 588.0, 136.0),
    ("font/roboto-mono-reference", "Roboto Mono Regular", 781.0, 132.0),
];

// ────────────────────────────────────────────────────────────────────────────
// Measurement — the architecture-A call shape
// ────────────────────────────────────────────────────────────────────────────

fn fonts() -> FontStore {
    let mut store = FontStore::with_bundled();
    assert!(
        store.register(LOBSTER, LOBSTER_ALIAS, FontFlags::default()),
        "the checked-in Lobster fixture must decode"
    );
    store
}

fn span(text: &str, family: Family, line_height: LineHeight, letter_spacing_percent: f32) -> TextSpan {
    let (line_height_value, line_height_unit) = match line_height {
        LineHeight::Auto => (0.0, LineHeightUnit::Auto),
        LineHeight::Px(px) => (px, LineHeightUnit::Px),
    };
    TextSpan {
        font_id: 0,
        font_alias: family.alias().to_string(),
        pm_start: 0,
        text: text.to_string(),
        font_size: FONT_SIZE,
        font_weight: 400,
        color: 0x000000FF,
        letter_spacing: letter_spacing_percent,
        letter_spacing_unit: LetterSpacingUnit::Percent,
        line_height: line_height_value,
        line_height_unit,
        italic: family.italic(),
        text_case: TextCase::default(),
        decoration: TextDecoration::default(),
        decoration_style: 0,
        decoration_color: 0,
        decoration_thickness: 0.0,
        decoration_offset: 0.0,
    }
}

fn paragraph(text: &str, family: Family, line_height: LineHeight, ls: f32) -> TextParagraph {
    TextParagraph {
        align: TextAlign::Left,
        list_style: ListStyle::default(),
        paragraph_spacing: 0.0,
        paragraph_indent: 0.0,
        list_level: 0,
        spans: vec![span(text, family, line_height, ls)],
    }
}

/// One text payload, exactly as the delta reader would decode it. An explicit
/// `\n` becomes its own paragraph, which is what the engine's ProseMirror
/// document produces and what the delta's paragraph list carries.
fn text_data(text: &str, family: Family, line_height: LineHeight, ls: f32) -> TextData {
    TextData {
        auto_resize: AutoResize::AutoBoth,
        paragraphs: text
            .split('\n')
            .map(|line| paragraph(line, family, line_height, ls))
            .collect(),
        ..Default::default()
    }
}

#[derive(Clone, Debug, PartialEq)]
struct Metrics {
    revision: u64,
    logical_width: f32,
    logical_height: f32,
    first_line_block_size: f32,
    first_baseline_from_top: f32,
}

/// THE ARCHITECTURE-A CALL. A payload, a constraint, a revision — no
/// `RenderState`, no scene, no node id, and nothing that was ever painted.
fn measure(fonts: &FontStore, text: &TextData, revision: u64) -> Metrics {
    let box_w = layout_width(text.auto_resize, 0.0);
    let cached = layout_text(fonts, text, box_w, f32::MAX, revision, None);
    let first = cached.paragraphs.first().and_then(|p| p.get_line_metrics_at(0));
    Metrics {
        revision: cached.version,
        logical_width: cached.content_width,
        logical_height: cached.total_height,
        first_line_block_size: first.as_ref().map(|m| m.height as f32).unwrap_or(0.0),
        first_baseline_from_top: first.as_ref().map(|m| m.baseline as f32).unwrap_or(0.0),
    }
}

#[derive(Clone, Copy, Debug)]
struct Ink {
    x: f32,
    y: f32,
    width: f32,
    height: f32,
}

/// Raster the laid-out payload and read its ink bounds relative to the layout
/// origin — the same measurement the Figma capture took off its screenshots.
fn ink_bounds(fonts: &FontStore, text: &TextData) -> Option<Ink> {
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
    let info = ImageInfo::new((w, h), ColorType::RGBA8888, skia_safe::AlphaType::Premul, None);
    let mut pixels = vec![0u8; (w * h * 4) as usize];
    if !surface.read_pixels(&info, &mut pixels, (w * 4) as usize, (0, 0)) {
        return None;
    }
    let (mut min_x, mut min_y, mut max_x, mut max_y) = (i32::MAX, i32::MAX, i32::MIN, i32::MIN);
    for y in 0..h {
        for x in 0..w {
            let i = ((y * w + x) * 4) as usize;
            if pixels[i] < INK_THRESHOLD || pixels[i + 1] < INK_THRESHOLD || pixels[i + 2] < INK_THRESHOLD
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
    Some(Ink {
        x: (min_x - INK_PAD) as f32,
        y: (min_y - INK_PAD) as f32,
        width: (max_x - min_x + 1) as f32,
        height: (max_y - min_y + 1) as f32,
    })
}

// ────────────────────────────────────────────────────────────────────────────
// TEST 1 — shaping is contextual
// ────────────────────────────────────────────────────────────────────────────

#[test]
fn shaped_advances_are_contextual_not_a_sum_of_separately_measured_characters() {
    let fonts = fonts();
    let width = |text: &str| {
        measure(&fonts, &text_data(text, Family::Inter, LineHeight::Auto, 0.0), 1).logical_width
    };

    let (a, v, av) = (width("A"), width("V"), width("AV"));
    assert!(
        av < a + v,
        "AV must kern tighter than A + V measured apart: {av} vs {}",
        a + v
    );

    let (t, o, to) = (width("T"), width("o"), width("To"));
    assert!(
        to < t + o,
        "To must kern tighter than T + o measured apart: {to} vs {}",
        t + o
    );

    // FINDING D3: the bundled Inter applies NO `fi` ligature narrowing — shaped
    // and separate agree to within float noise (61.23 vs 61.229996, a 4e-6 gap),
    // where Figma measured -1. Kerning above IS contextual, so shaping works; the
    // ligature specifically is absent from this font binary. Asserted with an
    // epsilon so the row records the fact instead of failing on float equality.
    let (f, i, fi) = (width("f"), width("i"), width("fi"));
    let separate = f + i;
    assert!(
        fi <= separate + 1e-3,
        "fi must not be wider than f + i measured apart: {fi} vs {separate}"
    );
    assert!(
        (fi - separate).abs() < 1e-3,
        "D3 expects NO fi-ligature narrowing with the bundled Inter; \
         if this now narrows, the font binary changed: {fi} vs {separate}"
    );
}

// ────────────────────────────────────────────────────────────────────────────
// TEST 2 — GATE PROBE A: current-payload measurement, same call
// ────────────────────────────────────────────────────────────────────────────

/// The specification's mutation series on ONE node: text edit, font swap,
/// letter-spacing change, undo, redo. Every state is measured through the same
/// call the production authority would use.
fn mutation_series() -> Vec<(&'static str, TextData)> {
    let inter = |t: &str, ls: f32| text_data(t, Family::Inter, LineHeight::Auto, ls);
    let lobster = |t: &str, ls: f32| text_data(t, Family::Lobster, LineHeight::Auto, ls);
    vec![
        ("created", inter("A", 0.0)),
        ("text-edit", inter("AV To fj", 0.0)),
        ("font-swap", lobster("AV To fj", 0.0)),
        ("letter-spacing", lobster("AV To fj", 20.0)),
        ("undo", lobster("AV To fj", 0.0)),
        ("redo", lobster("AV To fj", 20.0)),
    ]
}

#[test]
fn current_payload_measurement_answers_in_the_same_call_with_no_painted_scene() {
    // No `RenderState` is constructed anywhere in this test. That is the claim:
    // the canonical measurement needs a font store and a payload, nothing else.
    let fonts = fonts();
    let series = mutation_series();

    let mut rows = Vec::new();
    for (index, (state, payload)) in series.iter().enumerate() {
        let request_revision = (index as u64) + 1;
        let metrics = measure(&fonts, payload, request_revision);
        assert_eq!(
            metrics.revision, request_revision,
            "stale text metrics for {state}: request {request_revision}, metrics {}",
            metrics.revision
        );
        assert!(
            metrics.logical_width.is_finite() && metrics.logical_width > 0.0,
            "{state} must measure to a finite positive width"
        );
        rows.push((state, metrics));
    }

    // Each mutation must actually MOVE the answer, or the series would prove
    // nothing about the metrics tracking the payload.
    for pair in rows.windows(2).take(4) {
        assert_ne!(
            pair[0].1.logical_width, pair[1].1.logical_width,
            "{} → {} must change the measured width",
            pair[0].0, pair[1].0
        );
    }

    // History independence (specification invariant 13): undo reproduces the
    // pre-change payload's metrics exactly, and redo reproduces the changed
    // payload's metrics exactly. Revision differs; geometry must not.
    let by_state = |name: &str| {
        rows.iter()
            .find(|(state, _)| **state == name)
            .map(|(_, metrics)| metrics.clone())
            .expect("state present")
    };
    let geometry = |m: &Metrics| {
        (
            m.logical_width,
            m.logical_height,
            m.first_line_block_size,
            m.first_baseline_from_top,
        )
    };
    assert_eq!(
        geometry(&by_state("undo")),
        geometry(&by_state("font-swap")),
        "undo must reproduce the pre-change payload's geometry exactly"
    );
    assert_eq!(
        geometry(&by_state("redo")),
        geometry(&by_state("letter-spacing")),
        "redo must reproduce the changed payload's geometry exactly"
    );

    // Order independence: replaying the series backwards on the SAME font store
    // gives the same answer per payload, so nothing measured earlier is retained.
    for (index, (state, payload)) in series.iter().enumerate().rev() {
        let replay = measure(&fonts, payload, 1000 + index as u64);
        assert_eq!(
            geometry(&replay),
            geometry(&by_state(state)),
            "{state} must measure identically on replay — no measurement may depend on \
             what was measured before it"
        );
    }
}

// ────────────────────────────────────────────────────────────────────────────
// TEST 3 — GATE PROBE B: the EXISTING cached node readback
//
// This is the architecture the specification rejects. The assertions state what
// a production measurement authority must do; they are recorded here as the
// gate's failure evidence for the rejected option.
// ────────────────────────────────────────────────────────────────────────────

const BLEND_NORMAL: u8 = 1;
const NODE: u32 = 1;

fn core_bytes(id: u32, w: f32, h: f32) -> Vec<u8> {
    let mut core = vec![0u8; UPSERT_CORE_SIZE];
    core[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&id.to_le_bytes());
    core[OFFSET_PARENT..OFFSET_PARENT + 4].copy_from_slice(&0u32.to_le_bytes());
    core[OFFSET_KIND] = KIND_TEXT;
    core[OFFSET_FLAGS] = CORE_FLAG_VISIBLE;
    core[OFFSET_BLENDMODE] = BLEND_NORMAL;
    core[OFFSET_X..OFFSET_X + 4].copy_from_slice(&64.0f32.to_le_bytes());
    core[OFFSET_Y..OFFSET_Y + 4].copy_from_slice(&64.0f32.to_le_bytes());
    core[OFFSET_W..OFFSET_W + 4].copy_from_slice(&w.to_le_bytes());
    core[OFFSET_H..OFFSET_H + 4].copy_from_slice(&h.to_le_bytes());
    core[OFFSET_OPACITY..OFFSET_OPACITY + 4].copy_from_slice(&1.0f32.to_le_bytes());
    core[OFFSET_SECTIONMASK..OFFSET_SECTIONMASK + 2]
        .copy_from_slice(&SECTION_BIT_TEXT.to_le_bytes());
    core
}

fn text_section(text: &str) -> Vec<u8> {
    let blob = text.as_bytes();
    let mut b = vec![
        AUTO_RESIZE_AUTO_BOTH,
        VERTICAL_ALIGN_TOP,
        TEXT_TRUNCATION_NONE,
        0,
    ];
    b.extend_from_slice(&(-1i32).to_le_bytes());
    b.extend_from_slice(&1u16.to_le_bytes());
    b.extend_from_slice(&[0u8; 2]);
    b.extend_from_slice(&1u16.to_le_bytes());
    b.push(TEXT_ALIGN_LEFT);
    b.push(LIST_STYLE_NONE);
    b.extend_from_slice(&0f32.to_le_bytes());
    b.extend_from_slice(&0f32.to_le_bytes());
    b.extend_from_slice(&0u16.to_le_bytes());
    b.extend_from_slice(&[0u8; 2]);
    let mut span = vec![0u8; TEXT_SPAN_RECORD_SIZE];
    span[TEXT_SPAN_OFFSET_FONTID..TEXT_SPAN_OFFSET_FONTID + 4].copy_from_slice(&1u32.to_le_bytes());
    span[TEXT_SPAN_OFFSET_PMSTART..TEXT_SPAN_OFFSET_PMSTART + 4]
        .copy_from_slice(&0u32.to_le_bytes());
    span[TEXT_SPAN_OFFSET_BYTELEN..TEXT_SPAN_OFFSET_BYTELEN + 4]
        .copy_from_slice(&(blob.len() as u32).to_le_bytes());
    span[TEXT_SPAN_OFFSET_FONTSIZE..TEXT_SPAN_OFFSET_FONTSIZE + 4]
        .copy_from_slice(&FONT_SIZE.to_le_bytes());
    span[TEXT_SPAN_OFFSET_FONTWEIGHT..TEXT_SPAN_OFFSET_FONTWEIGHT + 4]
        .copy_from_slice(&400i32.to_le_bytes());
    span[TEXT_SPAN_OFFSET_COLOR..TEXT_SPAN_OFFSET_COLOR + 4]
        .copy_from_slice(&0x000000FFu32.to_le_bytes());
    span[TEXT_SPAN_OFFSET_LETTERSPACING..TEXT_SPAN_OFFSET_LETTERSPACING + 4]
        .copy_from_slice(&0f32.to_le_bytes());
    span[TEXT_SPAN_OFFSET_LINEHEIGHT..TEXT_SPAN_OFFSET_LINEHEIGHT + 4]
        .copy_from_slice(&0f32.to_le_bytes());
    b.extend_from_slice(&span);
    b.extend_from_slice(blob);
    b
}

fn one_text_node_delta(text: &str, bulk: bool) -> Vec<u8> {
    let mut buf = Vec::new();
    buf.extend_from_slice(&DELTA_MAGIC_BYTES);
    buf.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    buf.extend_from_slice(&1u32.to_le_bytes());
    buf.extend_from_slice(&(if bulk { HEADER_FLAG_BULK } else { 0u16 }).to_le_bytes());
    let core = core_bytes(NODE, 400.0, 200.0);
    let sections = text_section(text);
    buf.push(OP_UPSERT);
    buf.extend_from_slice(&[0u8; 3]);
    buf.extend_from_slice(&((UPSERT_CORE_SIZE + sections.len()) as u32).to_le_bytes());
    buf.extend_from_slice(&core);
    buf.extend_from_slice(&sections);
    buf
}

#[cfg(feature = "metal")]
mod cached_node_readback {
    use super::*;
    use objc2::rc::Retained;
    use objc2_metal::{MTLCreateSystemDefaultDevice, MTLDevice};
    use render_core::render::{Clock, RenderState, Viewport};
    use skia_safe::gpu::{self, mtl, Budgeted, SurfaceOrigin};
    use skia_safe::AlphaType;

    const SURFACE: i32 = 1024;

    struct ZeroClock;
    impl Clock for ZeroClock {
        fn now_ms(&self) -> f64 {
            0.0
        }
    }

    fn make_metal() -> Option<(gpu::DirectContext, skia_safe::Surface)> {
        let device = MTLCreateSystemDefaultDevice()?;
        let command_queue = device.newCommandQueue()?;
        let backend = unsafe {
            mtl::BackendContext::new(
                Retained::as_ptr(&device) as mtl::Handle,
                Retained::as_ptr(&command_queue) as mtl::Handle,
            )
        };
        let mut ctx = gpu::direct_contexts::make_metal(&backend, None)?;
        let image_info = ImageInfo::new((SURFACE, SURFACE), ColorType::RGBA8888, AlphaType::Premul, None);
        let surface = gpu::surfaces::render_target(
            &mut ctx,
            Budgeted::Yes,
            &image_info,
            None,
            SurfaceOrigin::TopLeft,
            None,
            false,
            None,
        )?;
        Some((ctx, surface))
    }

    /// Records what `RenderState::text_extents(id)` — the existing readback the
    /// specification calls "one frame late" — answers across a payload arrival
    /// and a payload edit.
    pub(super) fn probe() -> serde_json::Value {
        let Some((ctx, screen)) = make_metal() else {
            return serde_json::json!({
                "available": false,
                "reason": "no system-default Metal device on this machine",
            });
        };
        let viewport = Viewport {
            scale: 1.0,
            dpr: 1.0,
            surface_w: SURFACE as f32,
            surface_h: SURFACE as f32,
            ..Viewport::default()
        };
        let mut state = RenderState::new(ctx, screen, viewport);
        render_core::testing::configure_test_background(&mut state);
        let clock = ZeroClock;

        assert_eq!(state.apply_deltas(&one_text_node_delta("A", true)), 0);
        let on_arrival = state.text_extents(NODE);
        state.render(1000.0, &clock);
        let after_render = state.text_extents(NODE);
        assert_eq!(state.apply_deltas(&one_text_node_delta("AV To fj", false)), 0);
        let after_edit_before_render = state.text_extents(NODE);
        state.render(1000.0, &clock);
        let after_edit_after_render = state.text_extents(NODE);

        serde_json::json!({
            "available": true,
            "call": "RenderState::text_extents(node_id)",
            "onPayloadArrivalBeforeRender": on_arrival,
            "afterFirstRender": after_render,
            "afterTextEditBeforeRender": after_edit_before_render,
            "afterTextEditAfterRender": after_edit_after_render,
            "currentPayloadAccepted": false,
            "sameFrame": on_arrival[0] > 0.0
                && after_edit_before_render != after_render,
        })
    }

    #[test]
    fn cached_node_readback_cannot_answer_for_the_current_payload() {
        let evidence = probe();
        if evidence["available"] == serde_json::json!(false) {
            eprintln!("text_metrics_spike: {}", evidence["reason"]);
            return;
        }
        let on_arrival = &evidence["onPayloadArrivalBeforeRender"];
        let after_render = &evidence["afterFirstRender"];
        let after_edit = &evidence["afterTextEditBeforeRender"];
        assert_eq!(
            on_arrival,
            &serde_json::json!([0.0, 0.0]),
            "GATE EVIDENCE: a node whose payload just arrived has no cached layout, so the \
             readback answers zero rather than the node's metrics"
        );
        assert_eq!(
            after_edit, after_render,
            "GATE EVIDENCE: after a text edit the readback still answers with the \
             PREVIOUSLY PAINTED layout — the definition of one frame late"
        );
    }
}

#[cfg(not(feature = "metal"))]
mod cached_node_readback {
    pub(super) fn probe() -> serde_json::Value {
        serde_json::json!({
            "available": false,
            "reason": "built without the metal feature; RenderState needs a GPU context",
        })
    }
}

// ────────────────────────────────────────────────────────────────────────────
// TEST 4 — record the corpus
// ────────────────────────────────────────────────────────────────────────────

fn output_path() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../renderer/.text-metrics-spike")
        .join("rust-rows.json")
}

#[test]
fn records_the_canonical_side_of_the_differential() {
    let fonts = fonts();
    let mut rows = Vec::new();

    for case in corpus() {
        let payload = text_data(case.text, case.family, case.line_height, case.letter_spacing_percent);
        let metrics = measure(&fonts, &payload, 1);
        let ink = ink_bounds(&fonts, &payload);
        assert!(
            metrics.logical_width.is_finite() && metrics.logical_height.is_finite(),
            "{} must measure to finite metrics (robustness rows included)",
            case.id
        );

        let insets = ink.map(|ink| {
            serde_json::json!({
                "left": ink.x,
                "top": ink.y,
                "right": metrics.logical_width - (ink.x + ink.width),
                "bottom": metrics.logical_height - (ink.y + ink.height),
            })
        });

        rows.push(serde_json::json!({
            "case": case.id,
            "group": case.group,
            "status": "measured",
            "text": case.text,
            "font": case.family.label(),
            "fontSizePx": FONT_SIZE,
            "lineHeight": match case.line_height {
                LineHeight::Auto => "auto".to_string(),
                LineHeight::Px(px) => format!("{px}px"),
            },
            "letterSpacingPercent": case.letter_spacing_percent,
            "rust": {
                "logicalWidth": metrics.logical_width,
                "logicalHeight": metrics.logical_height,
                "firstLineBlockSize": metrics.first_line_block_size,
                "firstBaselineFromTop": metrics.first_baseline_from_top,
                "inkBounds": ink.map(|ink| serde_json::json!({
                    "x": ink.x, "y": ink.y, "width": ink.width, "height": ink.height,
                })),
                "inkInsets": insets,
            },
            "figma": {
                "width": case.figma_width,
                "height": case.figma_height,
                "assertedAgainstFigma": case.asserted_against_figma,
            },
            "delta": {
                "width": case.figma_width.map(|f| metrics.logical_width - f),
                "height": case.figma_height.map(|f| metrics.logical_height - f),
            },
            "note": case.note,
        }));
    }

    for (id, font, width, height) in NO_BINARY_ROWS {
        rows.push(serde_json::json!({
            "case": id,
            "group": "fontCases",
            "status": "no-binary-in-repo",
            "text": REFERENCE,
            "font": font,
            "fontSizePx": FONT_SIZE,
            "lineHeight": "auto",
            "letterSpacingPercent": 0.0,
            "rust": serde_json::Value::Null,
            "figma": { "width": width, "height": height, "assertedAgainstFigma": false },
            "delta": serde_json::Value::Null,
            "note": "no font binary for this family exists in this repository and none was \
                     added; the Figma reading is carried through so the gap stays visible",
        }));
    }

    let width = |text: &str| {
        measure(&fonts, &text_data(text, Family::Inter, LineHeight::Auto, 0.0), 1).logical_width
    };
    let contextual = serde_json::json!({
        "AV": { "separate": width("A") + width("V"), "shaped": width("AV") },
        "To": { "separate": width("T") + width("o"), "shaped": width("To") },
        "fi": { "separate": width("f") + width("i"), "shaped": width("fi") },
    });

    let identity: Vec<serde_json::Value> = mutation_series()
        .iter()
        .enumerate()
        .map(|(index, (state, payload))| {
            let request_revision = (index as u64) + 1;
            let metrics = measure(&fonts, payload, request_revision);
            serde_json::json!({
                "case": state,
                "requestRevision": request_revision,
                "metricsRevision": metrics.revision,
                "logicalWidth": metrics.logical_width,
                "logicalHeight": metrics.logical_height,
            })
        })
        .collect();

    let document = serde_json::json!({
        "generatedBy": "packages/render-core/tests/text_metrics_spike.rs",
        "authority": "render-core render::text::layout_text (Rust / Skia SkParagraph)",
        "callShape": "layout_text(&FontStore, &TextData, box_w, box_h, revision, stroke) -> CachedText",
        "requiresRenderState": false,
        "requiresPreviousFrame": false,
        "inkScan": {
            "method": "raster the laid-out payload and read the dark-pixel bounding box",
            "darkPixelThreshold": INK_THRESHOLD,
            "toleranceNote": "anti-aliasing makes any threshold worth about one screen pixel",
        },
        "fontsAvailable": [
            { "family": "Inter Regular", "source": "packages/render-core/src/text/text_fonts/Inter-Regular.ttf (crate-bundled)" },
            { "family": "Inter Italic", "source": "the SAME roman file; Skia synthesizes an oblique — not Figma's true italic face" },
            { "family": "Lobster Regular", "source": "e2e/fixtures/fonts/lobster-latin-400-normal.ttf" }
        ],
        "fontsAbsent": ["Noto Serif", "Roboto Mono", "any Arabic face", "any emoji face"],
        "contextualShaping": contextual,
        "sameCallIdentity": identity,
        "cachedNodeReadbackProbe": cached_node_readback::probe(),
        "rows": rows,
    });

    let path = output_path();
    fs::create_dir_all(path.parent().expect("parent")).expect("create spike output directory");
    fs::write(&path, serde_json::to_string_pretty(&document).expect("serialize"))
        .expect("write spike rows");
    eprintln!("text_metrics_spike: wrote {}", path.display());
}
