// Cross-language proof: TS wrote each fixture's `.bin` (the `DeltaSerializerV2`
// writer), the Rust reader (`apply_delta_v2`) reconstructs the pool, and
// `dump_json_v2` must EQUAL the committed `.expected.json` that TS authored
// from the SAME bytes (which also pins the REORDERed child order
// cross-language).
//
// This is NOT a tautology: the bytes come from the TS writer, the dump comes
// from the Rust reader + dump. Equality means the two independent halves agree
// on the binary delta boundary down to the f32 bits.
//
// Regenerate / bless the fixtures with:
//   UPDATE_FIXTURES=1 pnpm --filter @repo/renderer exec vitest run \
//     __tests__/render-core/genFixturesV2.test.ts

use std::fs;
use std::path::PathBuf;

use render_core::scene::{apply_delta_v2, dump_json_v2, Kind, ShapesPool};
use render_core::scene::paint_data::{
    AutoResize, LetterSpacingUnit, LineHeightUnit, TextAlign, TextDecoration, VerticalAlign,
};

fn fixtures_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("tests")
        .join("fixtures")
}

/// Apply the named `.bin` files (in order) into a fresh pool, dump it, and
/// assert byte-equality against `<expected_stem>.expected.json`.
fn assert_fixture_v2(bins: &[&str], expected_stem: &str) {
    let dir = fixtures_dir();
    let mut pool = ShapesPool::new();
    for bin in bins {
        let bytes = fs::read(dir.join(bin))
            .unwrap_or_else(|e| panic!("read fixture {bin}: {e}"));
        apply_delta_v2(&mut pool, &bytes)
            .unwrap_or_else(|e| panic!("apply_delta_v2 {bin}: {e:?}"));
    }
    let got = dump_json_v2(&pool);
    let expected_path = dir.join(format!("{expected_stem}.expected.json"));
    let expected = fs::read_to_string(&expected_path)
        .unwrap_or_else(|e| panic!("read {expected_stem}.expected.json: {e}"));
    assert_eq!(
        got,
        expected.trim(),
        "Rust pool dump diverged from the TS-authored expected.json for `{expected_stem}` \
         — the writer and reader disagree on the delta boundary"
    );
}

#[test]
fn v2_mixed_kinds() {
    // One node of every serializable kind, all five paint types, all four
    // effect types, an outside stroke, the corner tuple + smoothing,
    // flipHorizontal and blend bytes — in one bulk buffer.
    assert_fixture_v2(&["v2-mixed-kinds.bin"], "v2-mixed-kinds");
}

#[test]
fn v2_reorder_after_bulk() {
    // Bulk, then an incremental with a frame-level AND a root-level REORDER —
    // the expected dump's ordered `children` / `roots` lists pin the
    // post-reorder order.
    assert_fixture_v2(
        &[
            "v2-reorder-after-bulk.bulk.bin",
            "v2-reorder-after-bulk.delta.bin",
        ],
        "v2-reorder-after-bulk",
    );
}

#[test]
fn v2_remove_cascade_with_sections() {
    // Bulk with a frame holding sectioned children, then a REMOVE of the
    // frame — the cascade must drop the children; only the sibling survives.
    assert_fixture_v2(
        &[
            "v2-remove-cascade-with-sections.bulk.bin",
            "v2-remove-cascade-with-sections.delta.bin",
        ],
        "v2-remove-cascade-with-sections",
    );
}

#[test]
fn v2_text() {
    // The cross-language dump parity (Rust reader vs TS-authored expected.json).
    assert_fixture_v2(&["v2-text.bin"], "v2-text");

    // Direct structural assertions against the decoded TextData.
    let buf = std::fs::read(fixtures_dir().join("v2-text.bin")).expect("read v2-text.bin");
    let mut pool = ShapesPool::new();
    let applied = apply_delta_v2(&mut pool, &buf).expect("text delta applies");
    let id = applied.upserted[0];
    let shape = pool.get(id).unwrap();
    assert!(matches!(shape.kind, Kind::Text));

    let td = shape.text.as_ref().expect("text data present");
    assert_eq!(td.auto_resize, AutoResize::AutoHeight);
    assert_eq!(td.vertical_align, VerticalAlign::Top);
    assert_eq!(td.max_lines, None); // wire -1 sentinel → no cap
    assert_eq!(td.paragraphs.len(), 2);

    // Paragraph 0: left-aligned, two spans (bold + italic).
    let p0 = &td.paragraphs[0];
    assert_eq!(p0.align, TextAlign::Left);
    assert_eq!(p0.spans.len(), 2);

    let bold = &p0.spans[0];
    assert_eq!(bold.text, "Bold ");
    assert_eq!(bold.font_id, 1);
    assert_eq!(bold.font_weight, 700);
    assert_eq!(bold.color, 0xFF0000FF);
    assert!(!bold.italic);
    assert_eq!(bold.font_alias, "1-700-normal");

    let italic = &p0.spans[1];
    assert_eq!(italic.text, "italic");
    assert_eq!(italic.font_id, 2);
    assert!(italic.italic);
    assert_eq!(italic.font_alias, "2-400-italic");
    assert_eq!(italic.decoration, TextDecoration::Underline);
    assert_eq!(italic.line_height_unit, LineHeightUnit::Percent);
    assert_eq!(italic.letter_spacing_unit, LetterSpacingUnit::Px);

    // Paragraph 1: center-aligned, one span ("green").
    let p1 = &td.paragraphs[1];
    assert_eq!(p1.align, TextAlign::Center);
    assert_eq!(p1.spans.len(), 1);
    assert_eq!(p1.spans[0].text, "green");
    assert_eq!(p1.spans[0].color, 0x00FF00FF);
    assert_eq!(p1.spans[0].font_alias, "3-400-normal");
}

#[test]
fn v2_instance_snapshot() {
    // An instance node (kind=instance) carries its variant's interned id in the
    // CORE `_reserved` slot — this pins the Rust reader's `_reserved` →
    // `instance_variant` decode against the TS writer cross-language.
    assert_fixture_v2(&["v2-instance-snapshot.bin"], "v2-instance-snapshot");
}
