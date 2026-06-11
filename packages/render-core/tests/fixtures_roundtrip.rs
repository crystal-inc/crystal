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

use std::fs;
use std::path::PathBuf;

use render_core::scene::{apply_delta, dump_json, ShapesPool};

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
