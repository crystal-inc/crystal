#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

# A narrow verification mode uses the genuine prebuilt artifact and fails rather
# than falling back to a source Skia build. Normal no-argument builds stay unchanged.
prebuilt_only=false
if [ "$#" -gt 1 ]; then
  echo "usage: build-wasm.sh [--prebuilt-only]" >&2
  exit 2
fi
case "${1:-}" in
  '') ;;
  --prebuilt-only) prebuilt_only=true ;;
  *) echo "unknown build-wasm argument: $1" >&2; exit 2 ;;
esac
# Cargo resolves a relative override at the same current package directory.
cargo_output_root="${CARGO_TARGET_DIR:-target}"
case "$cargo_output_root" in
  /*) ;;
  *) cargo_output_root="$PWD/$cargo_output_root" ;;
esac

# Auto-locate emsdk so web and native dev/build commands work without the
# caller pre-sourcing emsdk. render-core is the SOLE renderer — there is no fallback backend — so a
# missing/failed wasm build must FAIL HARD, never stub-succeed: a build that "succeeds" without a
# render_core.wasm would leave the editor with no canvas at all.
if ! command -v emcc >/dev/null 2>&1; then
  for env_sh in "${EMSDK:+$EMSDK/emsdk_env.sh}" "$HOME/emsdk/emsdk_env.sh"; do
    [ -n "$env_sh" ] && [ -f "$env_sh" ] || continue
    # shellcheck disable=SC1090
    . "$env_sh" >/dev/null 2>&1 || true
    command -v emcc >/dev/null 2>&1 && break
  done
fi
if ! command -v emcc >/dev/null 2>&1; then
  echo "❌ render-core: emcc not found (emsdk not installed/active) — cannot build the wasm renderer." >&2
  echo "   Install emsdk + 'source ~/emsdk/emsdk_env.sh' (or set \$EMSDK). See docs/renderer-v2-toolchain.md." >&2
  exit 1
fi
# Requires an active emsdk (source emsdk_env.sh) — see docs/renderer-v2-toolchain.md.
# ERROR_ON_UNDEFINED_SYMBOLS=0 — required rust-skia workaround (their README + CI); without it the link fails.
# GL in EXPORTED_RUNTIME_METHODS — the WebGL context is created and registered by JS (GL.registerContext), not Rust.
# HEAPU8 + _malloc/_free — used for delta-buffer passing.
# Deliberately WITHOUT -sUSE_WEBGL2 (deprecated alias of MAX_WEBGL_VERSION) and WITHOUT -sOFFSCREEN_FRAMEBUFFER.
#
# EXCEPTION-HANDLING MODE. Skia's image codec (`Image::from_encoded` → libpng)
# uses C++ exceptions plus C setjmp/longjmp. The skia-safe 0.97.2 PREBUILT
# emscripten binaries are compiled with EMSCRIPTEN-STYLE
# EH/longjmp (they emit `invoke_` thunks), while rustc 1.96 compiles the `wasm32-unknown-emscripten`
# target's prebuilt `libstd` with NATIVE wasm-EH (`-fwasm-exceptions`). Linking code that uses BOTH (the
# codec's EH AND Rust std's `__cpp_exception`) is impossible while the two halves are in different EH
# modes — emcc asserts "invoke_ functions exported but exceptions and longjmp are both disabled", and
# forcing emscripten-EH `-s` flags then collides with libstd's `-fwasm-exceptions`.
#
# FIX: rebuild Rust's `std`/`core` in EMSCRIPTEN-EH mode (`-Zemscripten-wasm-eh=no`) via `-Z build-std`
# so BOTH halves agree, and select the matching emscripten longjmp/exception `-s` settings below. This
# needs the `rust-src` rustup component (`rustup component add rust-src`) and uses `RUSTC_BOOTSTRAP=1`
# to unlock the `-Z` flags on the stable toolchain. (Alternatives — building Skia from source with
# wasm-EH, or waiting for a wasm-EH skia-safe prebuilt — are heavier; this keeps the pinned prebuilt.)
export EMCC_CFLAGS="-sERROR_ON_UNDEFINED_SYMBOLS=0 -sDISABLE_EXCEPTION_CATCHING=0 -sSUPPORT_LONGJMP=emscripten \
 -sMODULARIZE=1 -sEXPORT_ES6=1 -sENVIRONMENT=web -sALLOW_MEMORY_GROWTH=1 \
 -sMAX_WEBGL_VERSION=2 -sMIN_WEBGL_VERSION=2 \
 -sEXPORTED_FUNCTIONS=_main,_renderer_build_id,_renderer_build_id_len,_init_gl,_reinit_gl,_apply_deltas,_set_viewport,_resize_surface,_claim_resource_budget,_read_resource_budget,_set_resource_budget,_discard_derived_resources,_set_fast_mode,_clear_fast_mode,_set_debug_tiles,_set_programs_paused,_set_phantom_check,_render,_needs_animation_frame,_set_modifier,_set_modifier_group,_update_modifier_group,_set_modifier_box,_set_modifier_corner,_clean_modifiers,_set_program_pointer,_program_pointer_maybe_live,_saved_layer_count,_read_frame_metrics,_register_animation_clip,_supports_animation_instance_transitions,_supports_frame_growth,_supports_animation_follow,_register_asset,_register_program,_unregister_program,_take_program_diagnostics,_program_diagnostics_len,_register_asset_rgba,_unregister_asset,_raster_prep_enable_remote,_raster_prep_job_words,_raster_prep_take_jobs,_raster_prep_jobs_len,_raster_prep_take_retired,_raster_prep_retired_len,_raster_prep_complete,_raster_prep_answer_buffer,_raster_prep_abandon,_raster_prep_finish_here,_raster_prep_result_release,_raster_prep_service_has,_raster_prep_service_put,_raster_prep_service_forget,_raster_prep_service_run,_raster_prep_result_len,_set_chrome,_set_background,_register_font,_unregister_font,_caret_rect_for,_selection_rects_for,_selection_rects_len,_pm_pos_at_point,_text_layout_snapshot,_text_layout_snapshot_len,_text_layout_metrics,_text_layout_metrics_len,_text_layout_payload_snapshot,_text_layout_payload_snapshot_len,_text_layout_payload_outlines,_text_layout_payload_outlines_len,_measure_register_font,_measure_text_layout_metrics,_measure_text_layout_metrics_len,_measure_text_layout_snapshot,_measure_text_layout_snapshot_len,_measure_text_layout_outlines,_measure_text_layout_outlines_len,_measure_label,_sample_pixels,_sample_pixels_len,_node_export_geometry,_export_node,_export_node_at,_export_selection,_export_region,_export_region_png,_export_step,_export_status,_export_cancel,_export_take,_export_take_len,_export_take_geometry,_export_node_pdf,_export_node_pdf_begin,_export_node_pdf_job_status,_export_node_pdf_take,_export_node_pdf_cancel,_export_node_pdf_status,_export_node_pdf_len,_export_node_pdf_report,_export_node_pdf_report_len,_malloc,_free \
 -sEXPORTED_RUNTIME_METHODS=GL,ccall,cwrap,HEAPU8,HEAPF32"

# Opt rustc's emscripten target OUT of native wasm-EH so the rebuilt std matches skia's prebuilt EH.
export RUSTC_BOOTSTRAP=1
if [ "${RENDER_CORE_WASM_INPUT_RUSTFLAGS+x}" = x ]; then
  export RENDER_CORE_WASM_INPUT_RUSTFLAGS
else
  export RENDER_CORE_WASM_INPUT_RUSTFLAGS="${RUSTFLAGS:-}"
fi
export RUSTFLAGS="${RUSTFLAGS:-} -Zemscripten-wasm-eh=no -Cpanic=abort"
# Rebuild std in the same EH mode (prebuilt libstd is wasm-EH and can't be reused).
#
# PANIC=ABORT. Emscripten-style EH routes every call that has a landing pad
# through a JavaScript `invoke_*` trampoline, and under `panic=unwind` that is
# nearly every Rust call: a profile of a zoomed-out canvas spent a large share
# of its render time in `invoke_*` / `getWasmTableEntry` around plain
# `ShapesPool::get` lookups. Nothing in the module catches a Rust panic — every
# entry point is `extern "C"`, where a panic aborts regardless — so aborting at
# the panic site is the behaviour the product already has, without paying for
# the unwinding machinery on every call. C++ exceptions inside Skia's codec are
# unaffected: they keep the emscripten EH settings below.
BUILD_STD=(-Z build-std=std,panic_abort)

TARGET=wasm32-unknown-emscripten
# Keep the array nonempty for stock macOS Bash under nounset.
cargo_build_args=(build --release --target "$TARGET" "${BUILD_STD[@]}")
if [ "$prebuilt_only" = true ]; then
  cargo_build_args+=(--features compile-only --locked --offline --jobs 1)
fi

# Work around a rust-skia 0.97.2 emscripten packaging bug: the prebuilt wasm
# binaries ship `lib*.a`, but the build script (updated for Skia milestone 148+)
# expects `lib*.wasm.a` and panics copying the missing source. We let the first
# build download + unpack the archive, then create the missing `*.wasm.a` aliases
# and build again — the second pass reuses the unpacked archive (no re-download),
# and the build script's `*.wasm.a` -> `*.a` copy becomes a no-op.
ensure_wasm_archives() {
  local a wa
  for a in "$cargo_output_root"/$TARGET/release/build/skia-bindings-*/out/skia/lib*.a; do
    [ -f "$a" ] || continue
    case "$a" in *.wasm.a) continue ;; esac
    wa="${a%.a}.wasm.a"
    [ -f "$wa" ] || cp "$a" "$wa"
  done
}

# Bind the artifact stamp to the exact inputs supplied to this compilation.
fingerprint=$(bash scripts/wasm-input-fingerprint.sh)
export RENDER_CORE_BUILD_ID="$fingerprint"

if ! cargo "${cargo_build_args[@]}"; then
  echo "[build-wasm] first pass failed; applying skia-bindings *.wasm.a workaround and retrying" >&2
  ensure_wasm_archives
  cargo "${cargo_build_args[@]}"
fi

OUT="$cargo_output_root/$TARGET/release"
mkdir -p dist
# Publish each artifact atomically: copy beside it, then rename over it. A copy
# interrupted half-way (Ctrl+C, a stopped dev stack) used to leave a truncated
# render_core.wasm in dist/ that the fingerprint below then declared current.
publish_artifact() {
  local name=$1 tmp="dist/.$1.tmp.$$"
  cp "$OUT/$name" "$tmp"
  mv "$tmp" "dist/$name"
}
trap 'rm -f dist/.render_core.js.tmp.$$ dist/.render_core.wasm.tmp.$$' EXIT
publish_artifact render_core.wasm
publish_artifact render_core.js
trap - EXIT
stamp=dist/.wasm-build-fingerprint
stamp_tmp="${stamp}.tmp.$$"
trap 'rm -f "$stamp_tmp"' EXIT
printf '%s\n' "$fingerprint" > "$stamp_tmp"
mv "$stamp_tmp" "$stamp"
trap - EXIT
gzip -9 -kc dist/render_core.wasm | wc -c | xargs -I{} echo "WASM gzip bytes: {}"
