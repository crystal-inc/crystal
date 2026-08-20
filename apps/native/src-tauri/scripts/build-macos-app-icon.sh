#!/bin/sh

set -eu

app_icon_script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
app_icon_source=${1:-"$app_icon_script_dir/../icons/CrystalIcon.icon"}
app_icon_output_dir=${2:-"$app_icon_script_dir/../icons"}

if [ "$(uname -s)" != "Darwin" ]; then
  echo "macOS app icon generation requires macOS" >&2
  exit 1
fi

if [ ! -d "$app_icon_source" ] || [ ! -f "$app_icon_source/icon.json" ]; then
  echo "Icon Composer source package not found: $app_icon_source" >&2
  exit 1
fi

if ! command -v xcrun >/dev/null 2>&1 || ! xcrun --find actool >/dev/null 2>&1; then
  echo "macOS app icon generation requires Xcode actool" >&2
  exit 1
fi

app_icon_name=$(basename "$app_icon_source" .icon)
app_icon_tmp_dir=$(mktemp -d "${TMPDIR:-/tmp}/crystal-app-icon-build.XXXXXX")
app_icon_native_output="$app_icon_tmp_dir/native"
app_icon_dark_output="$app_icon_tmp_dir/dark"
app_icon_dark_source="$app_icon_tmp_dir/source/$app_icon_name.icon"

cleanup() {
  rm -rf -- "$app_icon_tmp_dir"
}
trap cleanup EXIT HUP INT TERM

compile_icon() {
  app_icon_compile_source=$1
  app_icon_compile_output=$2
  app_icon_compile_plist=$3

  mkdir -p "$app_icon_compile_output"
  xcrun actool "$app_icon_compile_source" \
    --compile "$app_icon_compile_output" \
    --app-icon "$app_icon_name" \
    --output-partial-info-plist "$app_icon_compile_plist" \
    --enable-on-demand-resources NO \
    --target-device mac \
    --minimum-deployment-target 13.0 \
    --platform macosx \
    --output-format human-readable-text \
    --notices \
    --warnings \
    --errors
}

compile_icon \
  "$app_icon_source" \
  "$app_icon_native_output" \
  "$app_icon_tmp_dir/native-info.plist"

mkdir -p "$(dirname "$app_icon_dark_source")"
ditto "$app_icon_source" "$app_icon_dark_source"

app_icon_dark_json="$app_icon_dark_source/icon.json"
app_icon_dark_background=$(plutil -extract 'fill-specializations.1.value' json -o - "$app_icon_dark_json")
app_icon_dark_foreground=$(plutil -extract 'groups.0.layers.0.fill-specializations.1.value' json -o - "$app_icon_dark_json")

plutil -replace 'fill-specializations.0.value' -json "$app_icon_dark_background" "$app_icon_dark_json"
plutil -replace 'groups.0.layers.0.fill-specializations.0.value' -json "$app_icon_dark_foreground" "$app_icon_dark_json"

compile_icon \
  "$app_icon_dark_source" \
  "$app_icon_dark_output" \
  "$app_icon_tmp_dir/dark-info.plist"

if [ ! -s "$app_icon_native_output/Assets.car" ] || \
   [ ! -s "$app_icon_native_output/$app_icon_name.icns" ] || \
   [ ! -s "$app_icon_dark_output/$app_icon_name.icns" ]; then
  echo "Xcode actool did not produce the expected macOS icon assets" >&2
  exit 1
fi

mkdir -p "$app_icon_output_dir"
install -m 0644 "$app_icon_native_output/Assets.car" "$app_icon_output_dir/.Assets.car.tmp"
install -m 0644 "$app_icon_native_output/$app_icon_name.icns" "$app_icon_output_dir/.icon.icns.tmp"
install -m 0644 "$app_icon_native_output/$app_icon_name.icns" "$app_icon_output_dir/.icon-light.icns.tmp"
install -m 0644 "$app_icon_dark_output/$app_icon_name.icns" "$app_icon_output_dir/.icon-dark.icns.tmp"

mv "$app_icon_output_dir/.Assets.car.tmp" "$app_icon_output_dir/Assets.car"
mv "$app_icon_output_dir/.icon.icns.tmp" "$app_icon_output_dir/icon.icns"
mv "$app_icon_output_dir/.icon-light.icns.tmp" "$app_icon_output_dir/icon-light.icns"
mv "$app_icon_output_dir/.icon-dark.icns.tmp" "$app_icon_output_dir/icon-dark.icns"

echo "generated macOS app icon assets in $app_icon_output_dir"
