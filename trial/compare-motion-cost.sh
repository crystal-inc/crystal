#!/usr/bin/env bash
# Measures what a pan and a zoom cost in two versions, by turns on this computer:
# the longest single render call and the most memory (examples/motion_cost.rs).
# The head is this checkout; the base is built beside it in a worktree of its own.
#
#   bash scripts/compare-motion-cost.sh <base commit> <out.json> [rounds]
#
# Two equal commits show how much the numbers vary by themselves.
set -euo pipefail

BASE=$1
OUT=$2
ROUNDS=${3:-9}

cd "$(dirname "$0")/.."
export CARGO_TARGET_DIR=${CARGO_TARGET_DIR:-$PWD/target}
WORK=$(mktemp -d)
cleanup() {
  git worktree remove --force "$WORK/base" 2>/dev/null || true
  rm -rf "$WORK"
}
trap cleanup EXIT

build() { # <render-core folder> <side>
  (cd "$1" && cargo build --release --locked --features metal --example motion_cost)
  cp "$CARGO_TARGET_DIR/release/examples/motion_cost" "$WORK/$2"
}

git -c core.hooksPath=/dev/null worktree add --detach "$WORK/base" "$BASE"
# Both sides run the same scene and gestures: those of the head.
cp examples/motion_cost.rs "$WORK/base/packages/render-core/examples/"
build "$WORK/base/packages/render-core" base-bin
build "$PWD" head-bin

# The order turns around each round, so a computer that grows slower or faster
# meanwhile does so for both sides.
for ((round = 1; round <= ROUNDS; round++)); do
  sides=(base head)
  if ((round % 2 == 0)); then sides=(head base); fi
  for side in "${sides[@]}"; do
    for mode in calls memory; do
      "$WORK/$side-bin" "$mode" | jq -c --arg side "$side" '. + {side: $side}' >> "$WORK/runs"
    done
  done
  echo "round $round of $ROUNDS done" >&2
done
jq -s '{runs: .}' "$WORK/runs" > "$OUT"
