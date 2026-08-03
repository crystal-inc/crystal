//! GUARD: everything that NAMES a wasm export must stay in lockstep with the
//! actual `#[no_mangle] pub extern "C"` exports in the `src/wasm_api` module tree — both
//! `scripts/build-wasm.sh`'s `-sEXPORTED_FUNCTIONS` list and the TypeScript
//! interfaces the browser host calls those exports through.
//!
//! WHY THIS EXISTS: neither `cargo check`/`cargo test` nor even
//! `cargo check --target wasm32-unknown-emscripten` runs the emscripten LINK step.
//! So a Rust export removed (or added) WITHOUT updating `EXPORTED_FUNCTIONS`
//! compiles + tests green natively, then the real wasm build fails with
//! `emcc: error: undefined exported symbol: "_<name>"` — or, the reverse, a new
//! export silently never reaches JS. This happened once (the GATE-spike removal
//! left `_draw_frame`/`_spike_*`/`_set_chrome_box` stale in the list).
//!
//! The TypeScript side fails LATER and QUIETER. Nothing in the TS toolchain knows
//! the Rust ABI: a renamed export leaves `tsc`, ESLint and every mocked unit test
//! green, and only the running browser discovers that `mod._export_node_len` is
//! `undefined`. That is exactly how the raster export shipped dead for a whole
//! task. So the TS declarations are pinned here too.
//!
//! Both are native tests (plain `cargo test`, no metal/emsdk needed — they just
//! READ source files as text). Keeping them in sync is the single source of truth
//! for the wasm ABI.

#[path = "support/wasm_api_source.rs"]
mod wasm_api_source;

use std::collections::{BTreeMap, BTreeSet};
use std::fs;

use wasm_api_source::ScalarSignature;

/// Entries in `EXPORTED_FUNCTIONS` that are NOT `wasm_api` exports: the binary
/// entrypoint (`main`, from `main.rs`) + the emscripten runtime allocator
/// (`malloc`/`free`). Everything else in the list MUST be a `wasm_api` export.
const RUNTIME_EXPORTS: &[&str] = &["main", "malloc", "free"];

/// The `-sEXPORTED_FUNCTIONS=_a,_b,…` list from `scripts/build-wasm.sh`, with the
/// leading `_` stripped from each entry.
fn exported_functions_list() -> BTreeSet<String> {
    let sh = fs::read_to_string(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/scripts/build-wasm.sh"
    ))
    .expect("read scripts/build-wasm.sh");
    const MARKER: &str = "EXPORTED_FUNCTIONS=";
    let start = sh
        .find(MARKER)
        .expect("EXPORTED_FUNCTIONS= in build-wasm.sh")
        + MARKER.len();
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
    let api: BTreeSet<String> = wasm_api_source::exports().into_keys().collect();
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
        "wasm_api exports MISSING from -sEXPORTED_FUNCTIONS (scripts/build-wasm.sh): {missing:?}\n\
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
        "EXPORTED_FUNCTIONS names with NO matching `#[no_mangle]` export in wasm_api \
         (stale → `emcc: undefined exported symbol`): {extra:?}\n\
         Remove them from scripts/build-wasm.sh (or add the wasm_api export)."
    );
}

#[test]
fn addressed_export_adapter_signatures_are_exact() {
    let api = wasm_api_source::exports();
    let expected = BTreeMap::from([
        (
            "export_node",
            signature(
                &["id", "scale", "format", "quality", "contents_only"],
                "number",
            ),
        ),
        (
            "export_region",
            signature(
                &[
                    "viewport_x",
                    "viewport_y",
                    "scale",
                    "width",
                    "height",
                    "dpr",
                    "background",
                ],
                "number",
            ),
        ),
        ("export_step", signature(&[], "number")),
        ("export_status", signature(&["id"], "number")),
        ("export_cancel", signature(&["id"], "void")),
        ("export_take", signature(&["id"], "number")),
        ("export_take_len", signature(&[], "number")),
    ]);
    for (name, expected_signature) in expected {
        assert_eq!(
            api.get(name),
            Some(&expected_signature),
            "addressed export adapter signature drifted for `{name}`"
        );
    }
}

fn signature(params: &[&str], return_type: &str) -> ScalarSignature {
    ScalarSignature {
        params: params
            .iter()
            .map(|name| ((*name).to_string(), "number".to_string()))
            .collect(),
        return_type: return_type.to_string(),
    }
}

/// Every TypeScript interface that NAMES wasm exports, with the members whose
/// presence proves the parser actually read the interface (rather than silently
/// matching nothing after a formatting change).
///
/// Both sites need pinning. Structural assignability only ties the loader's SEVEN
/// export members to `RenderCoreExportExports`; the loader declares 36
/// `_`-prefixed members in total, and the other 29 (`_apply_deltas`,
/// `_text_extents`, `_sample_pixels`, `_measure_label`, …) are called as
/// `module._x(...)` with nothing checking they exist — the identical
/// invisible-break class, one folder over.
const TS_EXPORT_INTERFACES: &[(&str, &str, &[&str])] = &[
    (
        "../renderer/src/render-core/readback/export/web/WasmExportTransport.ts",
        "RenderCoreExportExports",
        &[
            "_export_node",
            "_export_step",
            "_export_status",
            "_export_cancel",
            "_export_take",
            "_export_take_len",
        ],
    ),
    (
        "../client/product/src/features/editor/core/render-core/loadRenderCore.ts",
        "RenderCoreModule",
        &["_apply_deltas", "_render", "_export_step", "_sample_pixels"],
    ),
];

/// Every `_foo` member declared inside `interface <name>` in a TypeScript file.
///
/// Accepts both member shapes — a method (`_export_step(budgetMs: number):
/// number;`) and a property holding a function (`_export_step: (b: number) =>
/// number;`) — and both required and OPTIONAL (`_export_region?`) members. An
/// optional member is still a call the TS code makes when it is present, so a
/// name that no longer exists in Rust is just as dead.
fn ts_interface_underscore_members(path: &str, interface: &str) -> BTreeSet<String> {
    let src = fs::read_to_string(format!("{}/{}", env!("CARGO_MANIFEST_DIR"), path))
        .unwrap_or_else(|error| panic!("read {path}: {error}"));
    let header = format!("export interface {interface} {{");
    let start = src
        .find(&header)
        .unwrap_or_else(|| panic!("`{header}` not found in {path}"))
        + header.len();
    // The interface body ends at the first `}` in column 0 (the file is
    // prettier-formatted, so nested braces are always indented).
    let body_len = src[start..]
        .find("\n}")
        .unwrap_or_else(|| panic!("unterminated `{interface}` in {path}"));

    let mut out = BTreeSet::new();
    for line in src[start..start + body_len].lines() {
        let Some(rest) = line.trim_start().strip_prefix('_') else {
            continue;
        };
        let name: String = rest
            .chars()
            .take_while(|c| c.is_alphanumeric() || *c == '_')
            .collect();
        // Keep only real member declarations: the name must be followed by the
        // optional marker, a call signature, or a type annotation.
        let tail = rest[name.len()..].trim_start();
        if name.is_empty() || !tail.starts_with(['?', '(', ':']) {
            continue;
        }
        out.insert(format!("_{name}"));
    }
    out
}

fn ts_interface_scalar_signatures(
    path: &str,
    interface: &str,
) -> BTreeMap<String, ScalarSignature> {
    let src = fs::read_to_string(format!("{}/{}", env!("CARGO_MANIFEST_DIR"), path))
        .unwrap_or_else(|error| panic!("read {path}: {error}"));
    let header = format!("export interface {interface} {{");
    let start = src
        .find(&header)
        .unwrap_or_else(|| panic!("`{header}` not found in {path}"))
        + header.len();
    let body_len = src[start..]
        .find("\n}")
        .unwrap_or_else(|| panic!("unterminated `{interface}` in {path}"));
    let body = &src[start..start + body_len];

    let mut signatures = BTreeMap::new();
    let mut cursor = 0;
    while let Some(member_offset) = body[cursor..].find('\n') {
        let line_start = cursor + member_offset + 1;
        let trimmed_start = line_start
            + body[line_start..]
                .find(|character: char| !character.is_whitespace())
                .unwrap_or(body.len() - line_start);
        if body.as_bytes().get(trimmed_start) != Some(&b'_') {
            cursor = line_start;
            continue;
        }
        let name_end = body[trimmed_start..]
            .find(|character: char| !(character.is_alphanumeric() || character == '_'))
            .map(|offset| trimmed_start + offset)
            .expect("TypeScript ABI member terminator");
        let name = &body[trimmed_start + 1..name_end];
        if matches!(name, "malloc" | "free") {
            cursor = name_end;
            continue;
        }
        let params_start = body[name_end..]
            .find('(')
            .map(|offset| name_end + offset)
            .expect("TypeScript ABI parameter list");
        let params_end = matching_paren(body, params_start);
        let declaration_end = body[params_end + 1..]
            .find(';')
            .map(|offset| params_end + 1 + offset)
            .expect("TypeScript ABI declaration terminator");
        let params = body[params_start + 1..params_end]
            .split(',')
            .filter(|param| !param.trim().is_empty())
            .map(|param| {
                let (param_name, ty) = param
                    .split_once(':')
                    .unwrap_or_else(|| panic!("TypeScript parameter without type: {param}"));
                assert_eq!(ty.trim(), "number", "non-scalar TypeScript ABI parameter");
                (to_snake_case(param_name.trim()), "number".to_string())
            })
            .collect();
        let tail = body[params_end + 1..declaration_end].trim();
        let return_type = tail
            .strip_prefix("=>")
            .or_else(|| tail.strip_prefix(':'))
            .unwrap_or_else(|| panic!("TypeScript ABI return type missing for _{name}"))
            .trim();
        assert!(
            matches!(return_type, "number" | "void"),
            "non-scalar TypeScript ABI return"
        );
        signatures.insert(
            name.to_string(),
            ScalarSignature {
                params,
                return_type: return_type.to_string(),
            },
        );
        cursor = declaration_end + 1;
    }
    signatures
}

fn matching_paren(source: &str, start: usize) -> usize {
    let mut depth = 0;
    for (offset, character) in source[start..].char_indices() {
        match character {
            '(' => depth += 1,
            ')' => {
                depth -= 1;
                if depth == 0 {
                    return start + offset;
                }
            }
            _ => {}
        }
    }
    panic!("unterminated TypeScript ABI parameter list");
}

fn to_snake_case(source: &str) -> String {
    let mut snake = String::new();
    for character in source.chars() {
        if character.is_ascii_uppercase() {
            snake.push('_');
            snake.push(character.to_ascii_lowercase());
        } else {
            snake.push(character);
        }
    }
    snake
}

#[test]
fn ts_export_declarations_match_wasm_api_exports() {
    let api = wasm_api_source::exports();
    // `_malloc` / `_free` are the emscripten runtime allocator, not wasm_api
    // exports — the loader legitimately declares them to move delta bytes.
    let runtime: BTreeSet<String> = RUNTIME_EXPORTS.iter().map(|s| s.to_string()).collect();

    for (path, interface, expected) in TS_EXPORT_INTERFACES {
        let declared = ts_interface_underscore_members(path, interface);
        // Name the members the parse MUST have found. A count would let a
        // partial parse that silently dropped two members still pass.
        let unparsed: Vec<&&str> = expected
            .iter()
            .filter(|name| !declared.contains(**name))
            .collect();
        assert!(
            unparsed.is_empty(),
            "the parser did not find {unparsed:?} in {interface} ({path}) — it read {} members, \
             so the interface's formatting probably changed under it",
            declared.len()
        );

        // Direction is TS ⊆ Rust. An interface legitimately omits exports it does
        // not use, but every member it DOES declare must be a symbol the wasm
        // build actually produces.
        let missing: Vec<String> = declared
            .iter()
            .filter(|name| {
                let bare = name.trim_start_matches('_');
                !api.contains_key(bare) && !runtime.contains(bare)
            })
            .cloned()
            .collect();
        assert!(
            missing.is_empty(),
            "{interface} ({path}) declares wasm exports that do NOT exist in wasm_api: \
             {missing:?}\n\
             Nothing in the TypeScript toolchain catches this — the call is `undefined` only at \
             runtime, in the browser. Update the interface (and its callers) or restore the export."
        );

        for (name, ts_signature) in ts_interface_scalar_signatures(path, interface) {
            assert_eq!(
                api.get(&name),
                Some(&ts_signature),
                "scalar ABI signature differs between Rust and {interface} for `_{name}`"
            );
        }
    }
}
