//! GUARD: the render-thread message enum (`src/native_api/messages.rs::Msg`)
//! must stay a 1:1 mirror of the wasm export surface (`src/wasm_api`).
//!
//! WHY THIS EXISTS: `messages.rs` claims "one variant per wasm export"; that
//! claim had NO automated check, and the equivalence has drifted once before in
//! this codebase's history. A new `#[no_mangle]` export added to `wasm_api`
//! without a matching `Msg` variant means the native (Tauri/Metal) host silently
//! can't drive that export. This native test (plain `cargo test`, no metal/emsdk
//! needed; it READS the two source files as text, exactly like the sibling
//! `tests/wasm_exports_consistency.rs`) fails the moment the two drift.

#[path = "support/wasm_api_source.rs"]
mod wasm_api_source;

use std::collections::BTreeSet;
use std::fs;

/// Exports in `wasm_api` with NO `Msg` twin, by design. Mirrors the allow-list
/// documented in the `native_api::messages` module doc; keep the two in sync:
///   * `init_gl` / `reinit_gl`: construction (builder + spawn), not a message.
///   * `render`: the render loop owns rendering; TS never calls it.
///   * the `*_len` companions: the reply `Vec<u8>` carries its own length.
///   * `export_step` / `export_status` / `export_take`: the render loop owns
///     stepping and addressed terminal publication.
///   * `unregister_font`: a wasm no-op stub that mutates no `RenderState`.
const EXPORTS_WITHOUT_MSG_TWIN: &[&str] = &[
    // Build identity is a plain `pub fn` on the lib crate, so the native host
    // calls `render_core::renderer_build_id()` directly. The wasm exports exist
    // only because a browser cannot reach a Rust fn without a `#[no_mangle]`
    // extern; there is no frame message to twin.
    "renderer_build_id",
    "renderer_build_id_len",
    "init_gl",
    "reinit_gl",
    "render",
    // The native loop reads this condition itself before sleeping or painting.
    "needs_animation_frame",
    // Group modifiers travel in the atomic FrameCommit modifier payload rather
    // than separate Msg variants (native_api/frame_commit.rs).
    "set_modifier_group",
    "update_modifier_group",
    // The program pointer travels in the FrameCommit too (TAG_SET_PROGRAM_POINTER).
    "set_program_pointer",
    // FrameCommitAck returns the conservative wake condition with each commit.
    "program_pointer_maybe_live",
    // Msg::TakeProgramDiagnostics returns a length-bearing Vec<u8>.
    "program_diagnostics_len",
    "selection_rects_len",
    "text_layout_snapshot_len",
    // The canonical text-metrics record is a FIXED-size buffer whose length the
    // native reply's `Vec<u8>` already carries; only the browser, which can hand
    // back nothing but a bare pointer, needs a separate length getter.
    "text_layout_metrics_len",
    "sample_pixels_len",
    // One addressed take buffer is consumed immediately after each terminal
    // status; the native host publishes the corresponding explicit outcome.
    "export_take_len",
    "export_node_pdf_len",
    // Synchronous wasm reports its terminal PDF status beside the raw pointer.
    // Native returns a request/reply value and therefore needs no status getter.
    "export_node_pdf_status",
    // Browser-only addressed PDF lifecycle. Native begins the same persistent
    // job from `Msg::ExportNodePdf`; its render loop owns stepping/status/take.
    "export_node_pdf_begin",
    "export_node_pdf_job_status",
    "export_node_pdf_take",
    "export_node_pdf_cancel",
    // The PDF degradation report reaches the native host INSIDE the
    // `ExportNodePdf` reply (`PdfExportOutcome::Completed(PdfExport { ... })`),
    // while terminal renderer errors use the other typed outcome variant. A
    // request-reply channel carries either in one round trip. The wasm side has
    // no such envelope (a `*const u8` return can hand back one buffer) so it
    // publishes status and report beside the bytes for the same call. Different
    // plumbing, same guarantee: every terminal result leaves the renderer.
    "export_node_pdf_report",
    "export_node_pdf_report_len",
    // No `Msg` twin BY DESIGN, not by drift: the native render thread steps its
    // OWN export between frames and replies once with the finished bytes (see
    // `native_api::mod`), so there is no per-step message to send and nothing
    // left to take afterwards. A per-step message would be a thread round-trip
    // per 4 ms of work. Same reasoning as `render`, which the loop also owns.
    "export_step",
    "export_status",
    "export_take",
    // Final framing rides with the native addressed artifact, not a second message.
    "export_take_geometry",
    // ExportNode carries NodeExportRequest.time_s; ExportRegion carries the
    // RegionExportFormat, including TransparentPng.
    "export_node_at",
    "export_region_png",
    "unregister_font",
    // Capability probes for a browser module that may predate the feature. A
    // native host ships with its render core, so it asks no thread for them.
    "supports_frame_growth",
    "supports_animation_instance_transitions",
    "supports_animation_follow",
    // The MEASUREMENT-ONLY exports. Their absence from `Msg` is the point of
    // them: they exist BECAUSE the native host cannot answer a measurement
    // synchronously (Tauri v2 has no synchronous JS→Rust call), so the native
    // shell loads this wasm module a second time and asks it in-process. A `Msg`
    // twin would be the very round trip they exist to avoid. The painting core
    // exposes its synchronous browser-side spelling separately.
    "measure_register_font",
    "measure_text_layout_metrics",
    "measure_text_layout_metrics_len",
    "text_layout_metrics",
    // Payload snapshots share the same surfaceless measurement-store boundary.
    // Web calls the live-core spelling; native's `textMeasurementCore` maps that
    // shared transport to the `measure_*` exports because a synchronous `Msg`
    // round trip is impossible. Neither spelling belongs on the render thread.
    "measure_text_layout_snapshot",
    "measure_text_layout_snapshot_len",
    "text_layout_payload_snapshot",
    "text_layout_payload_snapshot_len",
    // Export outlines cross the same boundary as payload snapshots.
    "measure_text_layout_outlines",
    "measure_text_layout_outlines_len",
    "text_layout_payload_outlines",
    "text_layout_payload_outlines_len",
    // Image preparation handed to a web worker (`raster_prep::remote`). The
    // native preparation pool runs on its own threads inside the render core,
    // so the host never ferries a job, an answer or a source between modules.
    "raster_prep_enable_remote",
    "raster_prep_job_words",
    "raster_prep_take_jobs",
    "raster_prep_jobs_len",
    "raster_prep_take_retired",
    "raster_prep_retired_len",
    "raster_prep_complete",
    "raster_prep_answer_buffer",
    "raster_prep_service_put",
    "raster_prep_service_has",
    "raster_prep_service_forget",
    "raster_prep_service_run",
    "raster_prep_result_len",
    "raster_prep_result_release",
];

/// Every top-level variant identifier of `pub(crate) enum Msg { … }` in
/// `src/native_api/messages.rs`. Tracks brace depth so field names inside a
/// variant's `{ … }` (depth 2) are ignored: only depth-1 identifiers count.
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
    let exports: BTreeSet<String> = wasm_api_source::exports().into_keys().collect();
    let variants = msg_variants();
    let excluded: BTreeSet<&str> = EXPORTS_WITHOUT_MSG_TWIN.iter().copied().collect();

    // Sanity: the parsers actually found something (a broken parse would make
    // the guard vacuously pass).
    assert!(
        exports.len() > 20,
        "parsed only {} wasm exports: the parser likely broke (expected ~30+)",
        exports.len()
    );
    assert!(
        variants.len() > 20,
        "parsed only {} Msg variants: the enum parser likely broke",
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
    // export: catches a variant with no export twin.
    let mut orphan_variants = Vec::new();
    for variant in &variants {
        if variant == "Shutdown" || variant == "AnimationDisplayAvailable" {
            continue; // native loop lifecycle and display wakeups; browser drives its own frames
        }
        if variant == "FrameCommit"
            || variant == "FrameCommitPresented"
            || variant == "FrameCommitBurst"
        {
            // Native-only TRANSPORT batching: the wasm host's calls are already
            // atomic within one JS tick, so it needs nothing to batch. The
            // presented form additionally waits for the native render thread's
            // presentation boundary, which the synchronous wasm host does not
            // have; the burst form is a debug-only test seam. See the variants'
            // doc comments in messages.rs.
            continue;
        }
        if variant == "ReadPresentationState" {
            continue; // native drawable presentation receipt; wasm renders in-process
        }
        if variant == "ScreenStill" {
            continue; // the screen reduced for a file's still, which a browser host leaves out
        }
        if variant == "Redraw" {
            continue; // exposed native window damage; a browser keeps its canvas contents
        }
        if variant == "SetResourceActive" {
            continue; // native render-loop lifecycle; wasm is driven in-process by its caller
        }
        if variant == "CancelSceneRetirement" {
            continue; // native idle release of a closed scene; the web host has none
        }
        if variant == "SetMemoryPressure" {
            // The macOS memory-pressure source reaches the native render
            // thread; a browser reports no system memory pressure to a page.
            continue;
        }
        if variant == "SetWindowSeen" {
            continue; // macOS window occlusion; a browser holds a hidden page's frames itself
        }
        if variant == "WaitUntilFull" {
            // Native-only explicit-drive control: the wasm host renders inside
            // the caller's own tick, so it has nothing to drain. See the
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
