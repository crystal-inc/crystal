// Cross-language proof: TS wrote each fixture's `.bin`, the Rust reader
// reconstructs the pool, and `dump_json` must EQUAL the committed
// `.expected.json` that TS authored from the SAME bytes.
//
// This is NOT a tautology: the bytes come from the TS `DeltaSerializer`, the
// dump comes from the Rust `apply_delta` + `dump_json`. Equality means the two
// independent halves agree on the binary delta boundary down to the f32 bits.
//
// Regenerate / bless the fixtures with:
//   UPDATE_FIXTURES=1 pnpm --filter @repo/renderer exec vitest run \
//     __tests__/render-core/genFixtures.test.ts

// v2 fixtures (v2-*.bin) follow the same protocol with the v2 halves:
// TS `DeltaSerializerV2` wrote the bytes, the Rust `apply_delta_v2` applies
// them, `dump_json_v2` must EQUAL the committed expected.json (which also pins
// the legacy fill_rgba BRIDGE and the REORDERed child order cross-language).
// Regenerate with the same UPDATE_FIXTURES=1 run on genFixturesV2.test.ts.

use std::fs;
use std::path::PathBuf;

use render_core::scene::{apply_delta, apply_delta_v2, dump_json, dump_json_v2, ShapesPool};

fn fixtures_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("tests")
        .join("fixtures")
}

/// Apply the named `.bin` files (in order) into a fresh pool, dump it, and
/// assert byte-equality against `<expected_stem>.expected.json`.
fn assert_fixture(bins: &[&str], expected_stem: &str) {
    let dir = fixtures_dir();
    let mut pool = ShapesPool::new();
    for bin in bins {
        let bytes = fs::read(dir.join(bin))
            .unwrap_or_else(|e| panic!("read fixture {bin}: {e}"));
        apply_delta(&mut pool, &bytes)
            .unwrap_or_else(|e| panic!("apply_delta {bin}: {e:?}"));
    }
    let got = dump_json(&pool);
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

/// v2 twin of `assert_fixture`: apply with `apply_delta_v2`, dump with
/// `dump_json_v2`.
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
        "Rust v2 pool dump diverged from the TS-authored expected.json for `{expected_stem}` \
         — the v2 writer and reader disagree on the delta boundary"
    );
}

#[test]
fn empty_after_bulk() {
    assert_fixture(&["empty-after-bulk.bin"], "empty-after-bulk");
}

#[test]
fn hierarchy_3_levels() {
    assert_fixture(&["hierarchy-3-levels.bin"], "hierarchy-3-levels");
}

#[test]
fn incremental_after_edit() {
    // bulk first, then the incremental delta (move + remove) — the expected
    // dump is the state AFTER both.
    assert_fixture(
        &[
            "incremental-after-edit.bulk.bin",
            "incremental-after-edit.delta.bin",
        ],
        "incremental-after-edit",
    );
}

#[test]
fn v2_mixed_kinds() {
    // One node of every serializable kind, all five paint types, three effect
    // types, the corner tuple + smoothing, flipHorizontal, blend bytes, and
    // the legacy fill_rgba bridge — in one bulk buffer.
    assert_fixture_v2(&["v2-mixed-kinds.bin"], "v2-mixed-kinds");
}

#[test]
fn v2_reorder_after_bulk() {
    // Bulk, then an incremental with a REORDER — the expected dump's ordered
    // `children` lists pin the post-reorder order.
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
