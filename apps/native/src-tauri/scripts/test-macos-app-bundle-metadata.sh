#!/bin/sh

set -eu

app_bundle=${1:?'usage: test-macos-app-bundle-metadata.sh /path/to/App.app'}
app_bundle_info="$app_bundle/Contents/Info.plist"

if [ ! -f "$app_bundle_info" ]; then
  echo "app bundle Info.plist not found: $app_bundle_info" >&2
  exit 1
fi

expect_plist_value() {
  key=$1
  expected=$2
  actual=$(plutil -extract "$key" raw -o - "$app_bundle_info" 2>/dev/null || true)

  if [ "$actual" != "$expected" ]; then
    echo "expected $key=$expected, got: ${actual:-<missing>}" >&2
    exit 1
  fi
}

expect_plist_value CFBundleDisplayName Crystal
expect_plist_value CFBundleName Crystal
expect_plist_value CFBundleIdentifier com.glaze.editor
expect_plist_value CFBundleExecutable glaze-native

echo "macOS app bundle exposes Crystal while retaining its technical identity"
