#!/bin/sh
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
RUNTIME_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/../../../../../packages/plugins/plugin-runtime-native" && pwd)
LOCK="$SCRIPT_DIR/.build-lock"

until mkdir "$LOCK" 2>/dev/null; do
  sleep 0.1
done
STAGING=$(mktemp -d "${TMPDIR:-/tmp}/glaze-plugin-host.XXXXXX")
OUTPUT="$STAGING/GlazePluginHost.xpc/Contents"
DESTINATION="$SCRIPT_DIR/build/GlazePluginHost.xpc"
trap 'rm -rf "$STAGING"; rmdir "$LOCK"' EXIT HUP INT TERM

MACOSX_DEPLOYMENT_TARGET=13.0 cargo build --manifest-path "$RUNTIME_DIR/Cargo.toml" --release --lib
mkdir -p "$OUTPUT/MacOS"
cp "$SCRIPT_DIR/Info.plist" "$OUTPUT/Info.plist"

xcrun clang \
  -mmacosx-version-min=13.0 \
  -fobjc-arc \
  -framework Foundation \
  "$SCRIPT_DIR/main.m" \
  "$RUNTIME_DIR/target/release/libglaze_plugin_runtime_native.a" \
  -o "$OUTPUT/MacOS/GlazePluginHost"

xattr -cr "$STAGING/GlazePluginHost.xpc"
codesign --force --sign - \
  --entitlements "$SCRIPT_DIR/plugin-host.entitlements" \
  "$STAGING/GlazePluginHost.xpc"
xattr -cr "$STAGING/GlazePluginHost.xpc"
codesign --verify --strict "$STAGING/GlazePluginHost.xpc"

rm -rf "$DESTINATION"
mkdir -p "$SCRIPT_DIR/build"
COPYFILE_DISABLE=1 cp -R "$STAGING/GlazePluginHost.xpc" "$DESTINATION"
xattr -cr "$DESTINATION"
# The workspace lives on a File Provider volume that may immediately attach an
# empty FinderInfo xattr to newly created bundles. It is metadata, not an input.
xattr -d com.apple.FinderInfo "$DESTINATION" 2>/dev/null || true
codesign --verify --strict "$DESTINATION"
