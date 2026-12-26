#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
ROOT=${RENDER_CORE_WASM_ROOT:-$(cd "$SCRIPT_DIR/.." && pwd)}
cd "$ROOT"

inputs=(
  Cargo.toml
  Cargo.lock
  build.rs
  rust-toolchain.toml
  scripts/build-wasm.sh
  scripts/ensure-wasm.sh
  scripts/wasm-input-fingerprint.sh
)
while IFS= read -r path; do
  inputs+=("$path")
done < <(find src -type f -print | LC_ALL=C sort)
if [ -d vendor ]; then
  while IFS= read -r path; do
    inputs+=("$path")
  done < <(find vendor -type f -print | LC_ALL=C sort)
fi

for path in "${inputs[@]}"; do
  if [ ! -f "$path" ]; then
    echo "render-core fingerprint: required input is missing: $path" >&2
    exit 1
  fi
done

# A portable handoff compares only source bytes, independent of which host
# built the artifacts. Keep both consumers on the same input list.
if [ "${1:-}" = --list-inputs ]; then
  printf '%s\0' "${inputs[@]}"
  exit 0
fi

if command -v sha256sum >/dev/null 2>&1; then
  HASH_COMMAND=(sha256sum)
elif command -v shasum >/dev/null 2>&1; then
  HASH_COMMAND=(shasum -a 256)
else
  echo "render-core fingerprint: neither sha256sum nor shasum is available" >&2
  exit 1
fi

hash_file() {
  "${HASH_COMMAND[@]}" "$1" | awk '{ print $1 }'
}

rustc_version=${RENDER_CORE_WASM_RUSTC_VERSION:-}
if [ -z "$rustc_version" ]; then
  if ! command -v rustc >/dev/null 2>&1; then
    echo "render-core fingerprint: rustc is unavailable" >&2
    exit 1
  fi
  if ! rustc_version=$(rustc -vV 2>&1); then
    echo "render-core fingerprint: rustc version command failed" >&2
    exit 1
  fi
fi

cargo_version=${RENDER_CORE_WASM_CARGO_VERSION:-}
if [ -z "$cargo_version" ]; then
  if ! command -v cargo >/dev/null 2>&1; then
    echo "render-core fingerprint: cargo is unavailable" >&2
    exit 1
  fi
  if ! cargo_version=$(cargo -V 2>&1); then
    echo "render-core fingerprint: cargo version command failed" >&2
    exit 1
  fi
fi

emcc_version=${RENDER_CORE_WASM_EMCC_VERSION:-}
if [ -z "$emcc_version" ]; then
  if ! command -v emcc >/dev/null 2>&1; then
    for env_sh in "${EMSDK:+$EMSDK/emsdk_env.sh}" "${HOME:+$HOME/emsdk/emsdk_env.sh}"; do
      [ -n "$env_sh" ] && [ -f "$env_sh" ] || continue
      # shellcheck disable=SC1090
      . "$env_sh" >/dev/null 2>&1 || true
      command -v emcc >/dev/null 2>&1 && break
    done
  fi
  if ! command -v emcc >/dev/null 2>&1; then
    echo "render-core fingerprint: emcc is unavailable" >&2
    exit 1
  fi
  if ! emcc_version=$(emcc --version 2>&1); then
    echo "render-core fingerprint: emcc version command failed" >&2
    exit 1
  fi
fi

input_rustflags=${RUSTFLAGS:-}
if [ "${RENDER_CORE_WASM_INPUT_RUSTFLAGS+x}" = x ]; then
  input_rustflags=$RENDER_CORE_WASM_INPUT_RUSTFLAGS
fi

{
  printf 'render-core-wasm-fingerprint-v2\n'
  printf 'rustc:%s\n' "$rustc_version"
  printf 'cargo:%s\n' "$cargo_version"
  printf 'emcc:%s\n' "$emcc_version"
  printf 'RUSTFLAGS:%s\n' "$input_rustflags"
  for path in "${inputs[@]}"; do
    printf 'input:%s:%s\n' "$path" "$(hash_file "$path")"
  done
} | "${HASH_COMMAND[@]}" | awk '{ print $1 }'
