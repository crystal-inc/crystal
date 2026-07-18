#!/bin/sh
# Build + assemble the macOS XPC plugin host (`GlazePluginHost.xpc`).
#
# The reusable half of the host lives in this crate; the ONE app-specific value is
# the bundle id. A consuming app calls:
#
#   scripts/build-macos-host.sh --bundle-id com.example.app.plugin-host \
#                               --out-dir  <a dir its bundler packages>
#
# It compiles the pure-Rust service bin, renders Info.plist from the template with
# the given bundle id, assembles + ad-hoc-signs the .xpc, and writes it to
# <out-dir>/GlazePluginHost.xpc. The app's bundler re-signs it with the app identity.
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
until mkdir "$LOCK" 2>/dev/null; do
  sleep 0.1
done
STAGING=$(mktemp -d "${TMPDIR:-/tmp}/glaze-plugin-host.XXXXXX")
CONTENTS="$STAGING/GlazePluginHost.xpc/Contents"
DESTINATION="$OUT_DIR/GlazePluginHost.xpc"
trap 'rm -rf "$STAGING"; rmdir "$LOCK"' EXIT HUP INT TERM

# 1. Compile the service bin (links libxpc via libSystem).
MACOSX_DEPLOYMENT_TARGET=13.0 cargo build \
  --manifest-path "$CRATE_DIR/Cargo.toml" \
  --release --features macos-host \
  --bin glaze-plugin-host-macos

# 2. Assemble the .xpc bundle.
mkdir -p "$CONTENTS/MacOS"
sed "s|\${BUNDLE_ID}|$BUNDLE_ID|g" "$CRATE_DIR/macos/Info.plist.tmpl" >"$CONTENTS/Info.plist"
cp "$CRATE_DIR/target/release/glaze-plugin-host-macos" "$CONTENTS/MacOS/GlazePluginHost"

# 3. Ad-hoc sign with the App Sandbox entitlements.
xattr -cr "$STAGING/GlazePluginHost.xpc"
codesign --force --sign - \
  --entitlements "$CRATE_DIR/macos/plugin-host.entitlements" \
  "$STAGING/GlazePluginHost.xpc"
xattr -cr "$STAGING/GlazePluginHost.xpc"
codesign --verify --strict "$STAGING/GlazePluginHost.xpc"

# 4. Publish to the destination.
rm -rf "$DESTINATION"
COPYFILE_DISABLE=1 cp -R "$STAGING/GlazePluginHost.xpc" "$DESTINATION"
xattr -cr "$DESTINATION"
# A File Provider volume may attach an empty FinderInfo xattr to a fresh bundle —
# metadata, not an input; drop it so the signature verifies.
xattr -d com.apple.FinderInfo "$DESTINATION" 2>/dev/null || true
codesign --verify --strict "$DESTINATION"
