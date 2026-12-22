#!/usr/bin/env bash
set -euo pipefail
case "${OSTYPE:-}" in msys*|cygwin*) export PATH="/usr/bin:$PATH" ;; esac
SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
ROOT=${RENDER_CORE_WASM_ROOT:-$(cd "$SCRIPT_DIR/.." && pwd)}
cd "$ROOT"

# Git Bash is the Windows pnpm shell. Run the existing Linux build inside
# WSL, or verify a matching portable handoff from a trusted build machine.
# WSL's own Bash is Linux and therefore continues below without recursion.
case "${OSTYPE:-}" in
  msys*|cygwin*) exec node "$SCRIPT_DIR/../../../scripts/windows-wasm.mjs" ;;
esac

fingerprint=$(bash scripts/wasm-input-fingerprint.sh)
stamp=dist/.wasm-build-fingerprint

# Server setup uses this gate to check the actual JS/WASM exports.
# Portable cargo tests do not require Emsdk or a built artifact.
verify_measurement_exports() {
  node --test tests/wasm_measurement_exports.test.mjs
}

if [ -s dist/render_core.js ] \
  && [ -s dist/render_core.wasm ] \
  && [ -f "$stamp" ] \
  && [ "$(cat "$stamp")" = "$fingerprint" ]; then
  if verify_measurement_exports; then
    exit 0
  fi
  # The fingerprint says current but the artifacts do not load (e.g. a copy
  # truncated by an earlier interrupted build): rebuild them rather than fail.
  echo "render-core ensure: cached WASM failed verification; rebuilding" >&2
  rm -f "$stamp"
fi

build_script=${RENDER_CORE_WASM_BUILD_SCRIPT:-scripts/build-wasm.sh}
bash "$build_script"

if [ ! -s dist/render_core.js ] || [ ! -s dist/render_core.wasm ]; then
  echo "render-core ensure: build completed without both WASM artifacts" >&2
  exit 1
fi

verify_measurement_exports

stamp_tmp="${stamp}.tmp.$$"
trap 'rm -f "$stamp_tmp"' EXIT
printf '%s\n' "$fingerprint" > "$stamp_tmp"
mv "$stamp_tmp" "$stamp"
trap - EXIT
