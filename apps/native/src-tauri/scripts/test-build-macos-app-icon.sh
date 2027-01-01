#!/bin/sh

set -eu

app_icon_test_script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
app_icon_source=${1:-"$app_icon_test_script_dir/../icons/CrystalIcon.icon"}
app_icon_generator="$app_icon_test_script_dir/build-macos-app-icon.sh"
app_icon_test_tmp_dir=$(mktemp -d "${TMPDIR:-/tmp}/crystal-app-icon-test.XXXXXX")
app_icon_test_output="$app_icon_test_tmp_dir/output"

cleanup() {
  rm -rf -- "$app_icon_test_tmp_dir"
}
trap cleanup EXIT HUP INT TERM

mkdir -p "$app_icon_test_output"
jq -f "$app_icon_test_script_dir/dark-icon-fills.jq" "$app_icon_source/icon.json" |
  jq -e 'all(.. | objects | .["fill-specializations"]? | arrays;
    map(select(.appearance == "dark"))[0] as $dark |
    $dark == null or map(select(.appearance == null))[0].value == $dark.value
  )' >/dev/null

"$app_icon_generator" "$app_icon_source" "$app_icon_test_output"

for app_icon_output in Assets.car icon.icns icon-light.icns icon-dark.icns; do
  if [ ! -s "$app_icon_test_output/$app_icon_output" ]; then
    echo "missing generated app icon output: $app_icon_output" >&2
    exit 1
  fi
done

iconutil -c iconset -o "$app_icon_test_tmp_dir/light.iconset" \
  "$app_icon_test_output/icon-light.icns"
iconutil -c iconset -o "$app_icon_test_tmp_dir/dark.iconset" \
  "$app_icon_test_output/icon-dark.icns"

if cmp -s "$app_icon_test_output/icon-light.icns" "$app_icon_test_output/icon-dark.icns"; then
  echo "light and dark development fallbacks must be different" >&2
  exit 1
fi

xcrun assetutil --info "$app_icon_test_output/Assets.car" > "$app_icon_test_tmp_dir/catalog.json"
grep -q 'NSAppearanceNameAqua' "$app_icon_test_tmp_dir/catalog.json"
grep -q 'NSAppearanceNameDarkAqua' "$app_icon_test_tmp_dir/catalog.json"

echo "macOS Icon Composer outputs are valid"
