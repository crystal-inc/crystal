//! GUARD: the render-thread message enum (`src/native_api/messages.rs::Msg`)
//! must stay a 1:1 mirror of the wasm export surface (`src/wasm_api.rs`).
//!
//! WHY THIS EXISTS: `messages.rs` claims "one variant per wasm export"; that
//! claim had NO automated check, and the equivalence has drifted once before in
//! this codebase's history. A new `#[no_mangle]` export added to `wasm_api.rs`
//! without a matching `Msg` variant means the native (Tauri/Metal) host silently
//! can't drive that export. This native test (plain `cargo test`, no metal/emsdk
//! needed — it READS the two source files as text, exactly like the sibling
//! `tests/wasm_exports_consistency.rs`) fails the moment the two drift.

use std::collections::BTreeSet;
use std::fs;

/// Exports in `wasm_api.rs` with NO `Msg` twin, by design. Mirrors the allow-list
/// documented in the `native_api::messages` module doc — keep the two in sync:
///   * `init_gl` / `reinit_gl` — construction (builder + spawn), not a message.
///   * `render` — the render loop owns rendering; TS never calls it.
///   * the `*_len` companions — the reply `Vec<u8>` carries its own length.
///   * `export_step` / `export_take` — the render loop owns stepping too.
///   * `unregister_font` — a wasm no-op stub that mutates no `RenderState`.
const EXPORTS_WITHOUT_MSG_TWIN: &[&str] = &[
    "init_gl",
    "reinit_gl",
    "render",
    "selection_rects_len",
    "text_layout_snapshot_len",
    "sample_pixels_len",
    // Replaced the per-entry-point `_len` companions (`export_node_len` /
    // `export_region_len`): only ONE export is ever in flight, so one take
    // buffer — and so one length — serves both `export_node` and `export_region`.
    "export_take_len",
    "export_node_pdf_len",
    // No `Msg` twin BY DESIGN, not by drift: the native render thread steps its
    // OWN export between frames and replies once with the finished bytes (see
    // `native_api::mod`), so there is no per-step message to send and nothing
    // left to take afterwards. A per-step message would be a thread round-trip
    // per 4 ms of work. Same reasoning as `render`, which the loop also owns.
    "export_step",
    "export_status",
    "export_cancel",
    "export_take",
    "unregister_font",
];

/// Every `#[no_mangle] pub extern "C" fn <name>` in `src/wasm_api.rs` (the same
/// parse `tests/wasm_exports_consistency.rs` uses).
fn wasm_api_exports() -> BTreeSet<String> {
    let src = fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/wasm_api.rs"))
        .expect("read src/wasm_api.rs");
    let lines: Vec<&str> = src.lines().collect();
    let mut out = BTreeSet::new();
    for (i, line) in lines.iter().enumerate() {
        let Some(rest) = line.trim_start().strip_prefix("pub extern \"C\" fn ") else {
            continue;
        };
        // Only `#[no_mangle]`-preceded fns become exported wasm symbols.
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

/// Every top-level variant identifier of `pub(crate) enum Msg { … }` in
/// `src/native_api/messages.rs`. Tracks brace depth so field names inside a
/// variant's `{ … }` (depth 2) are ignored — only depth-1 identifiers count.
fn msg_variants() -> BTreeSet<String> {
    let src = fs::read_to_string(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/src/native_api/messages.rs"
    ))
    .expect("read src/native_api/messages.rs");

    let mut out = BTreeSet::new();
    let mut depth: i32 = 0;
    let mut in_enum = false;
    for line in src.lines() {
        let trimmed = line.trim();
        // At depth 1 inside the enum, a line beginning with an uppercase
        // identifier is a variant (fields are lowercase and sit at depth 2).
        if in_enum && depth == 1 {
            let ident: String = trimmed
                .chars()
                .take_while(|c| c.is_alphanumeric() || *c == '_')
                .collect();
            if ident.chars().next().is_some_and(|c| c.is_ascii_uppercase()) {
                out.insert(ident);
            }
        }
        // Update brace depth AFTER classifying the line, so the enum's opening
        // `{` (which sets depth 1) doesn't mis-classify the header line.
        for c in line.chars() {
            match c {
                '{' => {
                    if !in_enum && trimmed.contains("enum Msg") {
                        in_enum = true;
                    }
                    depth += 1;
                }
                '}' => {
                    depth -= 1;
                    if in_enum && depth == 0 {
                        return out; // end of the enum body
                    }
                }
                _ => {}
            }
        }
    }
    out
}

/// `set_modifier_box` → `SetModifierBox`. Capitalizes each `_`-delimited segment.
fn snake_to_camel(snake: &str) -> String {
    snake
        .split('_')
        .map(|seg| {
            let mut chars = seg.chars();
            match chars.next() {
                Some(first) => first.to_ascii_uppercase().to_string() + chars.as_str(),
                None => String::new(),
            }
        })
        .collect()
}

#[test]
fn every_wasm_export_has_a_msg_twin_or_is_allow_listed() {
    let exports = wasm_api_exports();
    let variants = msg_variants();
    let excluded: BTreeSet<&str> = EXPORTS_WITHOUT_MSG_TWIN.iter().copied().collect();

    // Sanity: the parsers actually found something (a broken parse would make
    // the guard vacuously pass).
    assert!(
        exports.len() > 20,
        "parsed only {} wasm exports — the parser likely broke (expected ~30+)",
        exports.len()
    );
    assert!(
        variants.len() > 20,
        "parsed only {} Msg variants — the enum parser likely broke",
        variants.len()
    );

    // (1) Every export is either allow-listed or has a CamelCase `Msg` twin.
    let mut orphan_exports = Vec::new();
    for export in &exports {
        if excluded.contains(export.as_str()) {
            continue;
        }
        if !variants.contains(&snake_to_camel(export)) {
            orphan_exports.push(export.clone());
        }
    }
    assert!(
        orphan_exports.is_empty(),
        "wasm exports with NO `Msg` twin (add a variant to messages.rs, or list it \
         in EXPORTS_WITHOUT_MSG_TWIN): {orphan_exports:?}"
    );

    // (2) Every allow-list entry is a REAL export (catches a stale exclusion).
    let stale: Vec<&str> = EXPORTS_WITHOUT_MSG_TWIN
        .iter()
        .copied()
        .filter(|e| !exports.contains(*e))
        .collect();
    assert!(
        stale.is_empty(),
        "EXPORTS_WITHOUT_MSG_TWIN names that are not wasm exports (stale): {stale:?}"
    );

    // (3) Every `Msg` variant (minus the loop-only `Shutdown`) maps back to an
    // export — catches a variant with no export twin.
    let mut orphan_variants = Vec::new();
    for variant in &variants {
        if variant == "Shutdown" {
            continue; // lifecycle-only; no wasm export
        }
        if variant == "FrameCommit" {
            // Native-only TRANSPORT batching: the wasm host's calls are already
            // atomic within one JS tick, so it needs nothing to batch. See the
            // variant's doc comment in messages.rs.
            continue;
        }
        let has_export = exports.iter().any(|e| &snake_to_camel(e) == variant);
        if !has_export {
            orphan_variants.push(variant.clone());
        }
    }
    assert!(
        orphan_variants.is_empty(),
        "Msg variants with NO wasm export twin: {orphan_variants:?}"
    );
}
