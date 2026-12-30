//! GUARD: everything that NAMES a wasm export must stay in lockstep with the
//! actual public `extern "C"` exports carrying `no_mangle` anywhere in the Rust
//! source tree; both
//! `scripts/build-wasm.sh`'s `-sEXPORTED_FUNCTIONS` list and the TypeScript
//! interfaces the browser host calls those exports through.
//!
//! WHY THIS EXISTS: neither `cargo check`/`cargo test` nor even
//! `cargo check --target wasm32-unknown-emscripten` runs the emscripten LINK step.
//! So a Rust export removed (or added) WITHOUT updating `EXPORTED_FUNCTIONS`
//! compiles + tests green natively, then the real wasm build fails with
//! `emcc: error: undefined exported symbol: "_<name>"`, or, the reverse, a new
//! export silently never reaches JS. This happened once (the GATE-spike removal
//! left `_draw_frame`/`_spike_*`/`_set_chrome_box` stale in the list).
//!
//! The TypeScript side fails LATER and QUIETER. Nothing in the TS toolchain knows
//! the Rust ABI: a renamed export leaves `tsc`, ESLint and every mocked unit test
//! green, and only the running browser discovers that `mod._export_node_len` is
//! `undefined`. That is exactly how the raster export shipped dead for a whole
//! task. So the TS declarations are pinned here too.
//!
//! Both are native tests (plain `cargo test`, no metal/emsdk needed; they just
//! READ source files as text). Keeping them in sync is the single source of truth
//! for the wasm ABI.

#[path = "support/wasm_api_source.rs"]
mod wasm_api_source;

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};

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
        "parsed only {} wasm_api exports: the parser likely broke (expected ~30+)",
        api.len()
    );
    let list = exported_functions_list();
    let runtime: BTreeSet<String> = RUNTIME_EXPORTS.iter().map(|s| s.to_string()).collect();

    // (1) Every wasm_api export MUST be in EXPORTED_FUNCTIONS; else the wasm build
    // drops a symbol JS needs (the `loadRenderCore` `ccall`/`_<name>` would be
    // undefined at runtime).
    let missing: Vec<String> = api.difference(&list).cloned().collect();
    assert!(
        missing.is_empty(),
        "wasm_api exports MISSING from -sEXPORTED_FUNCTIONS (scripts/build-wasm.sh): {missing:?}\n\
         Add `_<name>` to the list or the wasm build won't expose them to JS."
    );

    // (2) Every EXPORTED_FUNCTIONS entry MUST be a real wasm_api export (or an
    // allow-listed runtime entry): a stale name fails the emcc link with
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
                &[
                    "id",
                    "scale",
                    "format",
                    "quality",
                    "contents_only",
                    "text_working_bytes",
                ],
                "number",
            ),
        ),
        (
            "export_node_at",
            signature(
                &[
                    "id",
                    "scale",
                    "format",
                    "quality",
                    "contents_only",
                    "text_working_bytes",
                    "time_s",
                ],
                "number",
            ),
        ),
        (
            "export_selection",
            signature(
                &[
                    "ids_ptr",
                    "ids_len",
                    "scale",
                    "format",
                    "quality",
                    "contents_only",
                    "text_working_bytes",
                    "left",
                    "top",
                    "width",
                    "height",
                ],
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
                    "text_working_bytes",
                ],
                "number",
            ),
        ),
        ("export_step", signature(&[], "number")),
        ("export_status", signature(&["id"], "number")),
        ("export_cancel", signature(&["id"], "void")),
        ("export_take", signature(&["id"], "number")),
        ("export_take_len", signature(&[], "number")),
        ("export_node_pdf_status", signature(&[], "number")),
        (
            "export_node_pdf_begin",
            signature(&["id", "contents_only"], "number"),
        ),
        ("export_node_pdf_job_status", signature(&["id"], "number")),
        ("export_node_pdf_take", signature(&["id"], "number")),
        ("export_node_pdf_cancel", signature(&["id"], "void")),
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
/// `_sample_pixels`, `_measure_label`, …) are called as
/// `module._x(...)` with nothing checking they exist: the identical
/// invisible-break class, one folder over.
const TS_EXPORT_INTERFACES: &[(&str, &str, &[&str])] = &[
    (
        "../renderer/src",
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
        "../../apps/web/src",
        "RenderCoreModule",
        &["_apply_deltas", "_render", "_export_step", "_sample_pixels"],
    ),
    // The canonical text-metrics channel. Pinned for the same reason
    // as the two above: it is the geometry path's only source of truth for how
    // big a text node is, and a rename that reached only Rust would leave the
    // editor sizing every text node off an `undefined` call, in the browser,
    // with `tsc` and every unit test still green.
    (
        "../renderer/src",
        "RenderCoreTextMetricsExports",
        &["_text_layout_metrics", "_text_layout_metrics_len"],
    ),
    // The native shell's MEASUREMENT-ONLY instance. Same reason again, and one
    // degree worse: on native these three exports are the ONLY thing that sizes
    // a text node, because the painting core is on the far side of an async IPC
    // boundary and cannot answer inside the frame. A rename reaching only Rust
    // would leave native text at whatever box it already had (which for a
    // click-created node is 0 × 0) with `tsc` and every unit test green.
    (
        "../../apps/native/src",
        "RenderCoreTextMeasurementExports",
        &[
            "_measure_register_font",
            "_measure_text_layout_metrics",
            "_measure_text_layout_metrics_len",
        ],
    ),
];

/// The pinned interfaces that ADDRESS the region export. Named rather than
/// derived from `TS_EXPORT_INTERFACES`, so a `_export_region` member quietly
/// disappearing from one of them is a FAILURE here instead of a check that
/// silently stops running. A pinned interface outside this list (the
/// text-metrics channel) simply has no region call whose parameter order could
/// drift.
const REGION_ADAPTER_INTERFACES: &[(&str, &str)] = &[
    ("../renderer/src", "RenderCoreExportExports"),
    ("../../apps/web/src", "RenderCoreModule"),
];

/// Every `_foo` member declared inside `interface <name>` in a TypeScript file.
///
/// Accepts both member shapes: a method (`_export_step(budgetMs: number):
/// number;`) and a property holding a function (`_export_step: (b: number) =>
/// number;`), and both required and OPTIONAL (`_export_region?`) members. An
/// optional member is still a call the TS code makes when it is present, so a
/// name that no longer exists in Rust is just as dead.
fn ts_interface_underscore_members(root: &str, interface: &str) -> BTreeSet<String> {
    discover_ts_interface(&Path::new(env!("CARGO_MANIFEST_DIR")).join(root), interface)
        .into_keys()
        .map(|name| format!("_{name}"))
        .collect()
}

fn ts_interface_scalar_signatures(
    root: &str,
    interface: &str,
) -> BTreeMap<String, ScalarSignature> {
    discover_ts_interface(&Path::new(env!("CARGO_MANIFEST_DIR")).join(root), interface)
}

fn discover_ts_interface(root: &Path, interface: &str) -> BTreeMap<String, ScalarSignature> {
    let mut files = Vec::new();
    collect_typescript_files(root, &mut files);
    let mut matches = Vec::new();
    for path in files {
        let source = fs::read_to_string(&path)
            .unwrap_or_else(|error| panic!("read {}: {error}", path.display()));
        let declaration_count = named_interface_count(&source, interface);
        if declaration_count == 0 {
            continue;
        }
        let signatures = ts_interface_scalar_signatures_from_source(&source, interface);
        for _ in 0..declaration_count {
            matches.push((path.clone(), signatures.clone()));
        }
    }
    assert_eq!(
        matches.len(),
        1,
        "expected exactly one `{interface}` declaration under {}, found {} in {:?}",
        root.display(),
        matches.len(),
        matches.iter().map(|(path, _)| path).collect::<Vec<_>>()
    );
    matches.pop().expect("one TypeScript ABI declaration").1
}

fn collect_typescript_files(directory: &Path, files: &mut Vec<PathBuf>) {
    let entries = fs::read_dir(directory).unwrap_or_else(|error| {
        panic!(
            "read TypeScript source root {}: {error}",
            directory.display()
        )
    });
    for entry in entries {
        let path = entry.expect("read TypeScript source entry").path();
        if path.is_dir() {
            collect_typescript_files(&path, files);
        } else if path
            .extension()
            .is_some_and(|extension| matches!(extension.to_str(), Some("ts" | "tsx")))
        {
            files.push(path);
        }
    }
}

fn named_interface_count(source: &str, interface: &str) -> usize {
    lex_typescript(source)
        .windows(2)
        .filter(|pair| pair[0] == "interface" && pair[1] == interface)
        .count()
}

fn ts_interface_scalar_signatures_from_source(
    source: &str,
    interface: &str,
) -> BTreeMap<String, ScalarSignature> {
    let tokens = lex_typescript(source);
    let interface_index = tokens
        .windows(2)
        .position(|pair| pair[0] == "interface" && pair[1] == interface)
        .unwrap_or_else(|| panic!("interface `{interface}` not found"));
    let body_start = (interface_index + 2..tokens.len())
        .find(|index| tokens[*index] == "{")
        .unwrap_or_else(|| panic!("interface `{interface}` body missing"));
    let body_end = matching_ts_token(&tokens, body_start, "{", "}");
    let mut signatures = BTreeMap::new();
    let mut cursor = body_start + 1;
    while cursor < body_end {
        let token = &tokens[cursor];
        if !token.starts_with('_') || token.len() == 1 {
            cursor += 1;
            continue;
        }
        let name = token.trim_start_matches('_');
        let params_start = (cursor + 1..body_end)
            .take_while(|index| tokens[*index] != ";")
            .find(|index| tokens[*index] == "(")
            .unwrap_or_else(|| panic!("TypeScript ABI parameter list missing for _{name}"));
        let params_end = matching_ts_token(&tokens, params_start, "(", ")");
        let params = parse_ts_parameters(&tokens[params_start + 1..params_end], name);
        let declaration_end = (params_end + 1..body_end)
            .find(|index| tokens[*index] == ";")
            .unwrap_or_else(|| panic!("TypeScript ABI declaration terminator missing for _{name}"));
        let return_type = tokens[params_end + 1..declaration_end]
            .iter()
            .rev()
            .find(|token| matches!(token.as_str(), "number" | "void"))
            .unwrap_or_else(|| panic!("TypeScript ABI return type missing for _{name}"));
        assert!(
            matches!(return_type.as_str(), "number" | "void"),
            "non-scalar TypeScript ABI return"
        );
        signatures.insert(
            name.to_string(),
            ScalarSignature {
                params,
                return_type: return_type.clone(),
            },
        );
        cursor = declaration_end + 1;
    }
    signatures
}

/// Arguments that come all together or not at all are declared as
/// `...window: [] | [left: number, top: number]`. Each one is still a parameter
/// of the export, so the tuple is replaced by its named members.
fn expand_rest_tuple(tokens: &[String], member: &str) -> Vec<String> {
    let has = |index: usize, expected: &[&str]| {
        tokens
            .get(index..index + expected.len())
            .is_some_and(|found| found.iter().zip(expected).all(|(a, b)| a == b))
    };
    let Some(rest) = (0..tokens.len()).find(|index| has(*index, &[".", ".", "."])) else {
        return tokens.to_vec();
    };
    assert!(
        has(rest + 4, &[":", "[", "]", "|", "["]),
        "a rest parameter must be `[] | [named numbers]` in _{member}"
    );
    let open = rest + 8;
    let close = matching_ts_token(tokens, open, "[", "]");
    [
        &tokens[..rest],
        &tokens[open + 1..close],
        &tokens[close + 1..],
    ]
    .concat()
}

fn parse_ts_parameters(tokens: &[String], member: &str) -> Vec<(String, String)> {
    let tokens = expand_rest_tuple(tokens, member);
    let mut params = Vec::new();
    let mut start = 0;
    for index in 0..=tokens.len() {
        if index != tokens.len() && tokens[index] != "," {
            continue;
        }
        let param = &tokens[start..index];
        if !param.is_empty() {
            let colon = param
                .iter()
                .position(|token| token == ":")
                .unwrap_or_else(|| panic!("TypeScript parameter without type in _{member}"));
            let name = param[..colon]
                .iter()
                .find(|token| {
                    token
                        .chars()
                        .all(|character| character == '_' || character.is_ascii_alphanumeric())
                })
                .unwrap_or_else(|| panic!("TypeScript parameter name missing in _{member}"));
            let ty = param[colon + 1..].join("");
            assert_eq!(ty, "number", "non-scalar TypeScript ABI parameter");
            params.push((to_snake_case(name), "number".to_string()));
        }
        start = index + 1;
    }
    params
}

fn matching_ts_token(tokens: &[String], start: usize, open: &str, close: &str) -> usize {
    let mut depth = 0;
    for (index, token) in tokens.iter().enumerate().skip(start) {
        if token == open {
            depth += 1;
        } else if token == close {
            depth -= 1;
            if depth == 0 {
                return index;
            }
        }
    }
    panic!("unterminated TypeScript `{open}` delimiter")
}

fn lex_typescript(source: &str) -> Vec<String> {
    let bytes = source.as_bytes();
    let mut tokens = Vec::new();
    let mut cursor = 0;
    while cursor < bytes.len() {
        if bytes[cursor].is_ascii_whitespace() {
            cursor += 1;
        } else if bytes[cursor..].starts_with(b"//") {
            cursor += 2;
            while cursor < bytes.len() && bytes[cursor] != b'\n' {
                cursor += 1;
            }
        } else if bytes[cursor..].starts_with(b"/*") {
            cursor += 2;
            while cursor + 1 < bytes.len() && !bytes[cursor..].starts_with(b"*/") {
                cursor += 1;
            }
            cursor = (cursor + 2).min(bytes.len());
        } else if matches!(bytes[cursor], b'\'' | b'"' | b'`') {
            let quote = bytes[cursor];
            cursor += 1;
            while cursor < bytes.len() {
                if bytes[cursor] == b'\\' {
                    cursor = (cursor + 2).min(bytes.len());
                } else if bytes[cursor] == quote {
                    cursor += 1;
                    break;
                } else {
                    cursor += 1;
                }
            }
        } else if bytes[cursor] == b'_' || bytes[cursor].is_ascii_alphabetic() {
            let start = cursor;
            cursor += 1;
            while cursor < bytes.len()
                && (bytes[cursor] == b'_' || bytes[cursor].is_ascii_alphanumeric())
            {
                cursor += 1;
            }
            tokens.push(source[start..cursor].to_string());
        } else {
            tokens.push((bytes[cursor] as char).to_string());
            cursor += 1;
        }
    }
    tokens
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
    // exports: the loader legitimately declares them to move delta bytes.
    let runtime: BTreeSet<String> = RUNTIME_EXPORTS.iter().map(|s| s.to_string()).collect();

    for (root, interface, expected) in TS_EXPORT_INTERFACES {
        let declared = ts_interface_underscore_members(root, interface);
        // Name the members the parse MUST have found. A count would let a
        // partial parse that silently dropped two members still pass.
        let unparsed: Vec<&&str> = expected
            .iter()
            .filter(|name| !declared.contains(**name))
            .collect();
        assert!(
            unparsed.is_empty(),
            "the parser did not find {unparsed:?} in {interface} ({root}). It read {} members, \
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
            "{interface} ({root}) declares wasm exports that do NOT exist in wasm_api: \
             {missing:?}\n\
             Nothing in the TypeScript toolchain catches this; the call is `undefined` only at \
             runtime, in the browser. Update the interface (and its callers) or restore the export."
        );

        for (name, ts_signature) in ts_interface_scalar_signatures(root, interface) {
            if runtime.contains(&name) {
                continue;
            }
            assert_eq!(
                api.get(&name),
                Some(&ts_signature),
                "scalar ABI signature differs between Rust and {interface} for `_{name}`"
            );
        }
    }
}

#[test]
fn rust_abi_discovery_ignores_formatting_and_module_location() {
    let root = std::env::temp_dir().join(format!(
        "render-core-abi-layout-{}-{}",
        std::process::id(),
        std::thread::current().name().unwrap_or("unnamed")
    ));
    let relocated = root.join("relocated/deeper");
    fs::create_dir_all(&relocated).expect("create relocated ABI fixture");
    fs::write(
        relocated.join("adapter.rs"),
        r#"
            #[unsafe(
                no_mangle
            )]
            pub extern
                "C"
            fn export_region(
                viewport_x : f32,
                viewport_y: f32,
                scale: f32,
                width: f32,
                height: f32,
                dpr: f32,
                background: u32,
            )
                -> u32
            { 7 }
        "#,
    )
    .expect("write relocated ABI fixture");

    let exports = wasm_api_source::exports_under(&root);
    fs::remove_dir_all(&root).expect("remove relocated ABI fixture");

    assert_eq!(
        exports.get("export_region"),
        Some(&signature(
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
        ))
    );
}

fn rust_exports_from_fixture(source: &str) -> BTreeMap<String, ScalarSignature> {
    let root = std::env::temp_dir().join(format!(
        "render-core-abi-buffer-{}-{}",
        std::process::id(),
        std::thread::current().name().unwrap_or("unnamed")
    ));
    fs::create_dir_all(&root).expect("create buffer ABI fixture");
    fs::write(root.join("adapter.rs"), source).expect("write buffer ABI fixture");
    let outcome = std::panic::catch_unwind(|| wasm_api_source::exports_under(&root));
    fs::remove_dir_all(&root).expect("remove buffer ABI fixture");
    outcome.unwrap_or_else(|error| std::panic::resume_unwind(error))
}

#[test]
fn rust_abi_discovery_treats_f64_buffer_pointers_as_numeric_addresses() {
    let exports = rust_exports_from_fixture(
        r#"
            #[no_mangle]
            pub extern "C" fn read_float_buffer(
                generation: f64,
                samples: * const f64,
            ) -> *
                const f64
            { samples }
        "#,
    );
    assert_eq!(exports.len(), 1);
    assert_eq!(
        exports.get("read_float_buffer"),
        Some(&signature(&["generation", "samples"], "number"))
    );
}

#[test]
fn rust_abi_discovery_rejects_by_value_float_buffers() {
    let outcome = std::panic::catch_unwind(|| {
        rust_exports_from_fixture(
            r#"
                #[no_mangle]
                pub extern "C" fn read_float_buffer() -> [f64; 13] { [0.0; 13] }
            "#,
        )
    });
    let error = outcome.expect_err("a by-value array is not a scalar WASM ABI");
    assert_eq!(
        error
            .downcast_ref::<String>()
            .expect("parser panic message"),
        "unsupported scalar Rust ABI type `[f64;13]`"
    );
}

#[test]
fn typescript_abi_parser_ignores_interface_and_member_formatting() {
    let source = r#"
        export
        interface RenderCoreExportExports
        {
            _export_region
            :
            (
                viewportX : number,
                viewportY: number,
                scale: number,
                width: number,
                height: number,
                dpr: number,
                background: number
            )
            =>
            number
            ;
        }
    "#;

    assert_eq!(
        ts_interface_scalar_signatures_from_source(source, "RenderCoreExportExports")
            .get("export_region"),
        Some(&signature(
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
        ))
    );
}

#[test]
fn typescript_abi_parser_counts_the_members_of_an_optional_tuple() {
    let source = r#"
        interface Exports {
            _paint(scale: number, ...window: [] | [left: number, deviceTop: number]): number;
            _cancel: (id: number, ...at: [] | [x: number]) => void;
        }
    "#;
    let signatures = ts_interface_scalar_signatures_from_source(source, "Exports");
    assert_eq!(
        signatures.get("paint"),
        Some(&signature(&["scale", "left", "device_top"], "number"))
    );
    assert_eq!(
        signatures.get("cancel"),
        Some(&signature(&["id", "x"], "void"))
    );
}

#[test]
fn region_parameter_order_matches_every_host_adapter() {
    let expected = signature(
        &[
            "viewport_x",
            "viewport_y",
            "scale",
            "width",
            "height",
            "dpr",
            "background",
            "text_working_bytes",
        ],
        "number",
    );
    let rust = wasm_api_source::exports();
    assert_eq!(rust.get("export_region"), Some(&expected));

    for (root, interface) in REGION_ADAPTER_INTERFACES {
        let declarations = ts_interface_scalar_signatures(root, interface);
        assert_eq!(
            declarations.get("export_region"),
            Some(&expected),
            "region adapter order drifted in {interface} ({root})"
        );
    }
}

#[test]
fn typescript_interface_discovery_ignores_file_location() {
    let root = std::env::temp_dir().join(format!(
        "render-core-ts-abi-layout-{}-{}",
        std::process::id(),
        std::thread::current().name().unwrap_or("unnamed")
    ));
    let relocated = root.join("any/depth/renamed.ts");
    fs::create_dir_all(relocated.parent().expect("relocated parent"))
        .expect("create relocated TypeScript fixture");
    fs::write(
        &relocated,
        "export interface RelocatedAbi { _export_step(): number; }",
    )
    .expect("write relocated TypeScript fixture");

    let declarations = discover_ts_interface(&root, "RelocatedAbi");
    fs::remove_dir_all(&root).expect("remove relocated TypeScript fixture");

    assert_eq!(
        declarations.get("export_step"),
        Some(&signature(&[], "number"))
    );
}

#[test]
fn typescript_interface_discovery_rejects_duplicate_declarations() {
    let root = std::env::temp_dir().join(format!(
        "render-core-ts-abi-duplicate-{}-{}",
        std::process::id(),
        std::thread::current().name().unwrap_or("unnamed")
    ));
    fs::create_dir_all(&root).expect("create duplicate TypeScript fixture");
    for file in ["first.ts", "nested/second.ts"] {
        let path = root.join(file);
        fs::create_dir_all(path.parent().expect("duplicate fixture parent"))
            .expect("create duplicate fixture parent");
        fs::write(
            path,
            "export interface DuplicateAbi { _export_step(): number; }",
        )
        .expect("write duplicate TypeScript fixture");
    }

    let outcome = std::panic::catch_unwind(|| discover_ts_interface(&root, "DuplicateAbi"));
    fs::remove_dir_all(&root).expect("remove duplicate TypeScript fixture");

    assert!(
        outcome.is_err(),
        "duplicate interface declarations must fail"
    );
}
