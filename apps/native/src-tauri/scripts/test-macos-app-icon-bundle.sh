#!/bin/sh

set -eu

app_icon_bundle=${1:?"usage: test-macos-app-icon-bundle.sh /path/to/App.app"}
app_icon_bundle_info="$app_icon_bundle/Contents/Info.plist"
app_icon_bundle_resources="$app_icon_bundle/Contents/Resources"
app_icon_bundle_tmp_dir=$(mktemp -d "${TMPDIR:-/tmp}/crystal-app-icon-bundle-test.XXXXXX")

cleanup() {
  rm -rf -- "$app_icon_bundle_tmp_dir"
}
trap cleanup EXIT HUP INT TERM

if [ ! -f "$app_icon_bundle_info" ]; then
  echo "app bundle Info.plist not found: $app_icon_bundle_info" >&2
  exit 1
fi

app_icon_bundle_name=$(plutil -extract CFBundleIconName raw -o - "$app_icon_bundle_info" 2>/dev/null || true)
if [ "$app_icon_bundle_name" != "CrystalIcon" ]; then
  echo "expected CFBundleIconName=CrystalIcon, got: ${app_icon_bundle_name:-<missing>}" >&2
  exit 1
fi

if [ ! -s "$app_icon_bundle_resources/Assets.car" ]; then
  echo "native Icon Composer Assets.car is missing from the app bundle" >&2
  exit 1
fi

if [ ! -s "$app_icon_bundle_resources/icon.icns" ]; then
  echo "backward-compatible icon.icns is missing from the app bundle" >&2
  exit 1
fi

iconutil -c iconset -o "$app_icon_bundle_tmp_dir/fallback.iconset" \
  "$app_icon_bundle_resources/icon.icns"

app_icon_bundle_catalog_info=$(xcrun assetutil --info "$app_icon_bundle_resources/Assets.car")
printf '%s\n' "$app_icon_bundle_catalog_info" | grep -q 'NSAppearanceNameAqua'
printf '%s\n' "$app_icon_bundle_catalog_info" | grep -q 'NSAppearanceNameDarkAqua'

echo "macOS app bundle contains the native appearance-aware icon"
