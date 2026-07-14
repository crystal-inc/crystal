#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

# Auto-locate emsdk so `pnpm web:dev` / `desktop:dev` (which build this via turbo) work WITHOUT the
# caller pre-sourcing emsdk. If emcc still isn't on PATH after trying $EMSDK and ~/emsdk, warn and
# exit 0 (NON-FATAL) so a frontend-only dev without emsdk is never blocked — the editor then falls
# back to PixiJS (?renderer=pixi) since render-core (the default) has no wasm to load.
if ! command -v emcc >/dev/null 2>&1; then
  for env_sh in "${EMSDK:+$EMSDK/emsdk_env.sh}" "$HOME/emsdk/emsdk_env.sh"; do
    [ -n "$env_sh" ] && [ -f "$env_sh" ] || continue
    # shellcheck disable=SC1090
    . "$env_sh" >/dev/null 2>&1 || true
    command -v emcc >/dev/null 2>&1 && break
  done
fi
if ! command -v emcc >/dev/null 2>&1; then
  echo "⚠️  render-core: emcc not found (emsdk not installed/active) — skipping the wasm build." >&2
  echo "    The editor will use the PixiJS fallback. Install emsdk + 'source ~/emsdk/emsdk_env.sh'" >&2
  echo "    (or set \$EMSDK) to build the render-core wasm. See docs/renderer-v2-toolchain.md." >&2
  exit 0
fi
# Requires an active emsdk (source emsdk_env.sh) — see docs/renderer-v2-toolchain.md.
# ERROR_ON_UNDEFINED_SYMBOLS=0 — required rust-skia workaround (their README + CI); without it the link fails.
# GL in EXPORTED_RUNTIME_METHODS — the WebGL context is created and registered by JS (GL.registerContext), not Rust.
# HEAPU8 + _malloc/_free — delta-buffer passing (used from parts C/D onward).
# Deliberately WITHOUT -sUSE_WEBGL2 (deprecated alias of MAX_WEBGL_VERSION) and WITHOUT -sOFFSCREEN_FRAMEBUFFER.
#
# EXCEPTION-HANDLING MODE (Task C.5 — the EH-mismatch fix). C.5 is the FIRST consumer of Skia's image
# codec (`Image::from_encoded` → libpng) in the wasm binary, and that path uses C++ exceptions +
# C setjmp/longjmp. The skia-safe 0.97.2 PREBUILT emscripten binaries are compiled with EMSCRIPTEN-STYLE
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
 -sEXPORTED_FUNCTIONS=_main,_init_gl,_reinit_gl,_apply_deltas,_set_viewport,_resize_surface,_set_fast_mode,_clear_fast_mode,_set_debug_tiles,_set_phantom_check,_render,_set_modifier,_set_modifier_box,_set_modifier_corner,_clean_modifiers,_saved_layer_count,_read_frame_metrics,_register_asset,_register_asset_rgba,_unregister_asset,_set_chrome,_set_background,_register_font,_unregister_font,_caret_rect_for,_selection_rects_for,_selection_rects_len,_pm_pos_at_point,_text_layout_snapshot,_text_layout_snapshot_len,_text_extents,_measure_label,_sample_pixels,_sample_pixels_len,_export_node,_export_node_len,_export_node_bounds_x,_export_node_bounds_y,_export_node_bounds_w,_export_node_bounds_h,_malloc,_free \
 -sEXPORTED_RUNTIME_METHODS=GL,ccall,cwrap,HEAPU8,HEAPF32"

# Opt rustc's emscripten target OUT of native wasm-EH so the rebuilt std matches skia's prebuilt EH.
export RUSTC_BOOTSTRAP=1
export RUSTFLAGS="${RUSTFLAGS:-} -Zemscripten-wasm-eh=no"
# Rebuild std/panic_unwind in the same EH mode (prebuilt libstd is wasm-EH and can't be reused).
BUILD_STD=(-Z build-std=std,panic_unwind)

TARGET=wasm32-unknown-emscripten

# Work around a rust-skia 0.97.2 emscripten packaging bug: the prebuilt wasm
# binaries ship `lib*.a`, but the build script (updated for Skia milestone 148+)
# expects `lib*.wasm.a` and panics copying the missing source. We let the first
# build download + unpack the archive, then create the missing `*.wasm.a` aliases
# and build again — the second pass reuses the unpacked archive (no re-download),
# and the build script's `*.wasm.a` -> `*.a` copy becomes a no-op.
ensure_wasm_archives() {
  local a wa
  for a in target/$TARGET/release/build/skia-bindings-*/out/skia/lib*.a; do
    [ -f "$a" ] || continue
    case "$a" in *.wasm.a) continue ;; esac
    wa="${a%.a}.wasm.a"
    [ -f "$wa" ] || cp "$a" "$wa"
  done
}

if ! cargo build --release --target "$TARGET" "${BUILD_STD[@]}"; then
  echo "[build-wasm] first pass failed; applying skia-bindings *.wasm.a workaround and retrying" >&2
  ensure_wasm_archives
  cargo build --release --target "$TARGET" "${BUILD_STD[@]}"
fi

OUT=target/$TARGET/release
mkdir -p dist
cp "$OUT"/render_core.js "$OUT"/render_core.wasm dist/
gzip -9 -kc dist/render_core.wasm | wc -c | xargs -I{} echo "WASM gzip bytes: {}"
