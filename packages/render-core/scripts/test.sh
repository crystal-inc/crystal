#!/usr/bin/env bash
# On macOS the Metal feature unlocks the golden/eviction/perf-gate test files
# (they are #![cfg(feature = "metal")] — without it 12/15 test files compile
# to nothing). Elsewhere (Linux CI, containers) skia-safe's metal feature
# cannot build, so fall back to the plain suite.
# --no-fail-fast: during TDD phases the tree may carry intentionally-RED tests
# for confirmed findings until their fixes land — without this flag cargo stops
# at the first red target and never reports the rest of the suite. (Also just
# better reporting: one run always shows the full red/green map.)
set -euo pipefail
if [[ "$(uname -s)" == "Darwin" ]]; then
  exec cargo test --features metal --no-fail-fast "$@"
else
  exec cargo test --no-fail-fast "$@"
fi
