//! GUARD: `scripts/build-wasm.sh`'s `-sEXPORTED_FUNCTIONS` list must stay in
//! lockstep with the actual `#[no_mangle] pub extern "C"` exports in
//! `src/wasm_api.rs`.
//!
//! WHY THIS EXISTS: neither `cargo check`/`cargo test` nor even
//! `cargo check --target wasm32-unknown-emscripten` runs the emscripten LINK step.
//! So a Rust export removed (or added) WITHOUT updating `EXPORTED_FUNCTIONS`
//! compiles + tests green natively, then the real wasm build fails with
//! `emcc: error: undefined exported symbol: "_<name>"` — or, the reverse, a new
//! export silently never reaches JS. This happened once (the GATE-spike removal
//! left `_draw_frame`/`_spike_*`/`_set_chrome_box` stale in the list). This native
//! test (plain `cargo test`, no metal/emsdk needed — it just READS the two source
//! files as text) catches the mismatch up front. Keeping the two in sync is the
//! single source of truth for the wasm ABI.

use std::collections::BTreeSet;
use std::fs;

/// Entries in `EXPORTED_FUNCTIONS` that are NOT `wasm_api.rs` exports: the binary
/// entrypoint (`main`, from `main.rs`) + the emscripten runtime allocator
/// (`malloc`/`free`). Everything else in the list MUST be a `wasm_api` export.
const RUNTIME_EXPORTS: &[&str] = &["main", "malloc", "free"];

/// Every `#[no_mangle] pub extern "C" fn <name>` in `src/wasm_api.rs`.
fn wasm_api_exports() -> BTreeSet<String> {
    let src = fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/wasm_api.rs"))
        .expect("read src/wasm_api.rs");
    let lines: Vec<&str> = src.lines().collect();
    let mut out = BTreeSet::new();
    for (i, line) in lines.iter().enumerate() {
        let Some(rest) = line.trim_start().strip_prefix("pub extern \"C\" fn ") else {
            continue;
        };
        // Require the nearest preceding non-blank line to be `#[no_mangle]` — only
        // those become exported wasm symbols.
        let prev = lines[..i].iter().rev().find(|l| !l.trim().is_empty());
        if prev.map(|p| p.trim()) != Some("#[no_mangle]") {
            continue;
        }
        let name: String = rest
            .chars()
            .take_while(|c| c.is_alphanumeric() || *c == '_')
            .collect();
        if !name.is_empty() {
            out.insert(name);
        }
    }
    out
}

/// The `-sEXPORTED_FUNCTIONS=_a,_b,…` list from `scripts/build-wasm.sh`, with the
/// leading `_` stripped from each entry.
fn exported_functions_list() -> BTreeSet<String> {
    let sh = fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/scripts/build-wasm.sh"))
        .expect("read scripts/build-wasm.sh");
    const MARKER: &str = "EXPORTED_FUNCTIONS=";
    let start = sh.find(MARKER).expect("EXPORTED_FUNCTIONS= in build-wasm.sh") + MARKER.len();
    let rest = &sh[start..];
    let end = rest.find(char::is_whitespace).unwrap_or(rest.len());
    rest[..end]
        .split(',')
        .map(|e| e.trim().trim_start_matches('_').to_string())
        .filter(|e| !e.is_empty())
        .collect()
}

#[test]
fn exported_functions_match_wasm_api_no_mangle_exports() {
    let api = wasm_api_exports();
    assert!(
        api.len() > 10,
        "parsed only {} wasm_api exports — the parser likely broke (expected ~30+)",
        api.len()
    );
    let list = exported_functions_list();
    let runtime: BTreeSet<String> = RUNTIME_EXPORTS.iter().map(|s| s.to_string()).collect();

    // (1) Every wasm_api export MUST be in EXPORTED_FUNCTIONS — else the wasm build
    // drops a symbol JS needs (the `loadRenderCore` `ccall`/`_<name>` would be
    // undefined at runtime).
    let missing: Vec<String> = api.difference(&list).cloned().collect();
    assert!(
        missing.is_empty(),
        "wasm_api.rs exports MISSING from -sEXPORTED_FUNCTIONS (scripts/build-wasm.sh): {missing:?}\n\
         Add `_<name>` to the list or the wasm build won't expose them to JS."
    );

    // (2) Every EXPORTED_FUNCTIONS entry MUST be a real wasm_api export (or an
    // allow-listed runtime entry) — a stale name fails the emcc link with
    // `undefined exported symbol: "_<name>"`.
    let extra: Vec<String> = list
        .difference(&api)
        .filter(|e| !runtime.contains(*e))
        .cloned()
        .collect();
    assert!(
        extra.is_empty(),
        "EXPORTED_FUNCTIONS names with NO matching `#[no_mangle]` export in wasm_api.rs \
         (stale → `emcc: undefined exported symbol`): {extra:?}\n\
         Remove them from scripts/build-wasm.sh (or add the wasm_api export)."
    );
}
