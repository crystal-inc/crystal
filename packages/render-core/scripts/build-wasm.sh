#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
# Requires an active emsdk (source emsdk_env.sh) — see docs/renderer-v2-toolchain.md.
# ERROR_ON_UNDEFINED_SYMBOLS=0 — required rust-skia workaround (their README + CI); without it the link fails.
# GL in EXPORTED_RUNTIME_METHODS — the WebGL context is created and registered by JS (GL.registerContext), not Rust.
# HEAPU8 + _malloc/_free — delta-buffer passing (used from parts C/D onward).
# Deliberately WITHOUT -sUSE_WEBGL2 (deprecated alias of MAX_WEBGL_VERSION) and WITHOUT -sOFFSCREEN_FRAMEBUFFER.
export EMCC_CFLAGS="-sERROR_ON_UNDEFINED_SYMBOLS=0 \
 -sMODULARIZE=1 -sEXPORT_ES6=1 -sENVIRONMENT=web -sALLOW_MEMORY_GROWTH=1 \
 -sMAX_WEBGL_VERSION=2 -sMIN_WEBGL_VERSION=2 \
 -sEXPORTED_FUNCTIONS=_main,_init_gl,_draw_frame,_apply_deltas,_set_viewport,_render,_set_modifier,_set_modifier_box,_set_modifier_corner,_clean_modifiers,_saved_layer_count,_malloc,_free \
 -sEXPORTED_RUNTIME_METHODS=GL,ccall,cwrap,HEAPU8"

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

if ! cargo build --release --target "$TARGET"; then
  echo "[build-wasm] first pass failed; applying skia-bindings *.wasm.a workaround and retrying" >&2
  ensure_wasm_archives
  cargo build --release --target "$TARGET"
fi

OUT=target/$TARGET/release
mkdir -p dist
cp "$OUT"/render_core.js "$OUT"/render_core.wasm dist/
gzip -9 -kc dist/render_core.wasm | wc -c | xargs -I{} echo "WASM gzip bytes: {}"
