#!/bin/sh
# Build + assemble the macOS XPC plugin host (`CrystalPluginHost.xpc`).
#
# The reusable half of the host lives in this crate; the ONE app-specific value is
# the bundle id. A consuming app calls:
#
#   scripts/build-macos-host.sh --bundle-id com.example.app.plugin-host \
#                               --out-dir  <a dir its bundler packages>
#
# It compiles the pure-Rust service bin, renders Info.plist from the template with
# the given bundle id, assembles + ad-hoc-signs the .xpc, and writes it to
# <out-dir>/CrystalPluginHost.xpc. The app's bundler re-signs it with the app identity.
set -eu

BUNDLE_ID=""
OUT_DIR=""
while [ $# -gt 0 ]; do
  case "$1" in
    --bundle-id) BUNDLE_ID="${2:?--bundle-id needs a value}"; shift 2 ;;
    --out-dir)   OUT_DIR="${2:?--out-dir needs a value}"; shift 2 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done
[ -n "$BUNDLE_ID" ] || { echo "missing --bundle-id" >&2; exit 2; }
[ -n "$OUT_DIR" ] || { echo "missing --out-dir" >&2; exit 2; }

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
CRATE_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
mkdir -p "$OUT_DIR"
OUT_DIR=$(CDPATH= cd -- "$OUT_DIR" && pwd)

# Serialize concurrent builds writing the SAME destination (cargo has its own lock
# for the compile; this guards the staging → destination copy).
LOCK="$OUT_DIR/.build-lock"

# `mkdir` is the atomic primitive; the pid beside it is what makes the lock
# RECOVERABLE. A build killed with SIGKILL — or one whose parent died first —
# never reaches the trap below, and the bare spin then waited forever on an owner
# that no longer existed. That wedged EVERY later build, with no child process, no
# CPU and no output: the only symptom was `cargo` sitting on `crystal-native(build)`.
lock_owner_alive() {
  [ -r "$LOCK/pid" ] || return 1
  read -r owner <"$LOCK/pid" 2>/dev/null || return 1
  [ -n "$owner" ] && kill -0 "$owner" 2>/dev/null
}

waited=0
until mkdir "$LOCK" 2>/dev/null; do
  if ! lock_owner_alive; then
    rm -rf "$LOCK"
    continue
  fi
  sleep 0.1
  waited=$((waited + 1))
  # A real concurrent build finishes in minutes. Past that, say so and fail rather
  # than hang — an unexplained wait is the failure mode this whole block exists to
  # remove.
  if [ "$waited" -ge 6000 ]; then
    echo "build-macos-host: gave up after 10 min waiting for $LOCK" >&2
    exit 1
  fi
done
printf '%s\n' "$$" >"$LOCK/pid"
STAGING=$(mktemp -d "${TMPDIR:-/tmp}/crystal-plugin-host.XXXXXX")
CONTENTS="$STAGING/CrystalPluginHost.xpc/Contents"
DESTINATION="$OUT_DIR/CrystalPluginHost.xpc"
trap 'rm -rf "$STAGING"; rm -rf "$LOCK"' EXIT HUP INT TERM

# 1. Compile the service bin (links libxpc via libSystem).
#
# Build-time crates (proc macros, build scripts) are not stripped. With an
# explicit MACOSX_DEPLOYMENT_TARGET, Xcode 27's linker (ld-27037) plus the
# release profile's default `strip = "debuginfo"` produces proc-macro dylibs
# dyld refuses to load ("mis-aligned LINKEDIT string pool"), so a clean build
# fails at `can't find crate for thiserror_impl`. Those dylibs never ship;
# the service binary itself is still stripped as before.
CARGO_PROFILE_RELEASE_BUILD_OVERRIDE_STRIP=none \
MACOSX_DEPLOYMENT_TARGET=13.0 cargo build \
  --manifest-path "$CRATE_DIR/Cargo.toml" \
  --release --features macos-host \
  --bin crystal-plugin-host-macos

# 2. Assemble the .xpc bundle.
mkdir -p "$CONTENTS/MacOS"
sed "s|\${BUNDLE_ID}|$BUNDLE_ID|g" "$CRATE_DIR/macos/Info.plist.tmpl" >"$CONTENTS/Info.plist"
# Cargo resolves a relative CARGO_TARGET_DIR against the invocation cwd; this
# script deliberately keeps that cwd while using --manifest-path above.
CARGO_OUTPUT_DIR="${CARGO_TARGET_DIR:-$CRATE_DIR/target}"
case "$CARGO_OUTPUT_DIR" in
  /*) ;;
  *) CARGO_OUTPUT_DIR="$PWD/$CARGO_OUTPUT_DIR" ;;
esac
cp "$CARGO_OUTPUT_DIR/release/crystal-plugin-host-macos" "$CONTENTS/MacOS/CrystalPluginHost"

# 3. Ad-hoc sign with the App Sandbox entitlements.
# Python installations can shadow Apple's xattr with one lacking recursive mode.
/usr/bin/xattr -cr "$STAGING/CrystalPluginHost.xpc"
codesign --force --sign - \
  --entitlements "$CRATE_DIR/macos/plugin-host.entitlements" \
  "$STAGING/CrystalPluginHost.xpc"
/usr/bin/xattr -cr "$STAGING/CrystalPluginHost.xpc"
codesign --verify --strict "$STAGING/CrystalPluginHost.xpc"

# 4. Publish to the destination.
rm -rf "$DESTINATION"
COPYFILE_DISABLE=1 cp -R "$STAGING/CrystalPluginHost.xpc" "$DESTINATION"
/usr/bin/xattr -cr "$DESTINATION"
# A File Provider volume may attach an empty FinderInfo xattr to a fresh bundle —
# metadata, not an input; drop it so the signature verifies.
/usr/bin/xattr -d com.apple.FinderInfo "$DESTINATION" 2>/dev/null || true
codesign --verify --strict "$DESTINATION"
