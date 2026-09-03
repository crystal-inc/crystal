#!/bin/sh

set -eu

app_bundle=${1:?'usage: test-macos-app-bundle-metadata.sh /path/to/App.app'}
app_bundle_info="$app_bundle/Contents/Info.plist"
script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
tauri_config="$script_dir/../tauri.conf.json"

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
expected_bundle_identifier=$(plutil -extract identifier raw -o - "$tauri_config")
expect_plist_value CFBundleIdentifier "$expected_bundle_identifier"
expect_plist_value CFBundleExecutable Crystal

echo "macOS app bundle carries the Crystal name and identifier"
