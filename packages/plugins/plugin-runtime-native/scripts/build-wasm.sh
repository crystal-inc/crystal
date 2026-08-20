#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ARCH="$(uname -m)"
OS="$(uname -s)"

if [[ "$OS" != "Darwin" || "$ARCH" != "arm64" ]]; then
  echo "plugin-runtime-native: verified WASI SDK input is unavailable for $OS/$ARCH" >&2
  exit 1
fi

VERSION="24.0"
ARCHIVE="wasi-sdk-${VERSION}-arm64-macos.tar.gz"
EXPECTED="aeae999396d5f5caa5ce419f52e83c35869d5fd21d40af80acba2c80f51b0b3a"
CACHE="$ROOT/.toolchains"
SDK="$CACHE/wasi-sdk-${VERSION}-arm64-macos"
ARCHIVE_PATH="$CACHE/$ARCHIVE"

mkdir -p "$CACHE"
if [[ ! -f "$ARCHIVE_PATH" ]]; then
  curl --fail --location --proto '=https' --tlsv1.2 \
    "https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-24/$ARCHIVE" \
    --output "$ARCHIVE_PATH"
fi

ACTUAL="$(shasum -a 256 "$ARCHIVE_PATH" | awk '{print $1}')"
if [[ "$ACTUAL" != "$EXPECTED" ]]; then
  echo "plugin-runtime-native: WASI SDK checksum mismatch" >&2
  exit 1
fi

if [[ ! -x "$SDK/bin/clang" ]]; then
  rm -rf "$SDK"
  mkdir -p "$SDK"
  tar -xzf "$ARCHIVE_PATH" --strip-components 1 -C "$SDK"
fi

# RQUICKJS_SYS_NO_WASI_SDK stops rquickjs-sys from fetching its own SDK, which
# makes pointing cc-rs at the one above our job. cc-rs reads the target-suffixed
# CC/AR/CFLAGS, not a bare WASI_SDK — without them it silently falls through to
# the system clang, which has no wasm32 sysroot and fails on <stdlib.h>.
WASI_SDK_PATH="$SDK" \
WASI_SYSROOT="$SDK/share/wasi-sysroot" \
CC_wasm32_wasip1="$SDK/bin/clang" \
AR_wasm32_wasip1="$SDK/bin/llvm-ar" \
CFLAGS_wasm32_wasip1="--sysroot=$SDK/share/wasi-sysroot" \
RQUICKJS_SYS_NO_WASI_SDK=1 \
  cargo build --manifest-path "$ROOT/Cargo.toml" --target wasm32-wasip1 --release --lib

SOURCE="$ROOT/target/wasm32-wasip1/release/crystal_plugin_runtime_native.wasm"
DEST="$ROOT/../plugin-runtime/src/web/generated/quickjsGuest.wasm"
cp "$SOURCE" "$DEST"
shasum -a 256 "$DEST"
