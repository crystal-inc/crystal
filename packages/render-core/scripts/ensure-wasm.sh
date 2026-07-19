#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

if [ -s dist/render_core.js ] && [ -s dist/render_core.wasm ]; then
  exit 0
fi

exec bash scripts/build-wasm.sh
