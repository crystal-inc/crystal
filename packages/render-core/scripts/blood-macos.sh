#!/usr/bin/env bash
# Build the experimental renderer or its Rust reference on Apple Silicon.
# The E2E app uses the workspace's isolated test profile in both cases.
set -euo pipefail
# Resolve overrides before changing to the crate and its pinned Rust toolchain.
if [[ -n "${BLOOD:-}" && "$BLOOD" != /* && "$BLOOD" == */* ]]; then
  export BLOOD="$PWD/$BLOOD"
fi
cd "$(dirname "$0")/.."
root="$(cd ../.. && pwd)"
if [[ "$(uname -sm)" != "Darwin arm64" ]]; then
  echo 'The Blood experiment requires Apple Silicon and macOS.' >&2
  exit 1
fi

case "${2:-}" in
  app|bench|probe) ;;
  *) echo 'Usage: scripts/blood-macos.sh (blood|rust) (app|bench|probe)' >&2; exit 2 ;;
esac
case "${1:-}" in
  blood) features=blood; export CRYSTAL_BLOOD=1 ;;
  rust) features=metal; export CRYSTAL_BLOOD=0 ;;
  *) echo 'Usage: scripts/blood-macos.sh (blood|rust) (app|bench|probe)' >&2; exit 2 ;;
esac

if [[ "$features" == blood ]]; then
  if [[ -z "${BLOOD:-}" ]]; then
    BLOOD="$(command -v blood || true)"
  fi
  if [[ -z "$BLOOD" ]]; then
    # Keep the compiler and its bundled standard library outside the source tree.
    dest="$PWD/target/blood-0.0.30-macos-arm64"
    if [[ ! -x "$dest/blood" ]]; then
      mkdir -p "$PWD/target"
      stage="$(mktemp -d "$PWD/target/blood-install.XXXXXXXX")"
      trap 'rm -rf "$stage"' EXIT
      curl -fsSL https://github.com/anomalyco/blood/releases/download/v0.0.30/blood-0.0.30-macos-arm64.tar.gz -o "$stage/blood.tar.gz"
      echo "302e8fa1c7cdf15822870f8c4577eb7fd1f4796f06beedba6f545f2ac55007ed  $stage/blood.tar.gz" | shasum -a 256 -c - >&2
      mkdir "$stage/compiler"
      tar -xzf "$stage/blood.tar.gz" -C "$stage/compiler"
      mv "$stage/compiler" "$dest"
    fi
    BLOOD="$dest/blood"
  fi
  export BLOOD
fi

case "${2:-}" in
  app) cd "$root"; pnpm e2e:build:macos ;;
  bench)
    # The existing runner skips absent scenes. Require a complete input set
    # here so a successful build cannot be confused with a successful replay.
    scenes=(mixed-1k mixed-10k rects-50k text-5k effects-2k effects-layered-1k
            effects-backdrop-500 instances-1k flat-100k real-file heavy-mixed)
    found=false
    for scene in "${scenes[@]}"; do
      if [[ -n "${BENCH_SCENE:-}" && "$scene" != "$BENCH_SCENE" ]]; then continue; fi
      found=true
      file="tests/fixtures/scenes/$scene.delta.bin"
      if [[ ! -s "$file" ]]; then
        (cd "$root" && UPDATE_FIXTURES=1 pnpm --filter @repo/product test genSceneFixtures) >&2
        [[ -s "$file" ]] || { echo "Missing $file" >&2; exit 1; }
      fi
    done
    "$found" || { echo "Unknown BENCH_SCENE: $BENCH_SCENE" >&2; exit 1; }
    BENCH_REQUIRE_METAL=1 cargo run --release --locked --features "$features" --example bench ;;
  probe)
    export CRYSTAL_PROBE_EFFECTS=1
    export CRYSTAL_PROBE_OUTPUT="${CRYSTAL_PROBE_OUTPUT:-$PWD/target/probe-$1}"
    cargo run --release --locked --features "$features" --example metal_offscreen_probe ;;
esac
