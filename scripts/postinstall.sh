#!/usr/bin/env bash
set -euo pipefail

if [ "${GLAZE_PNPM_INSTALL_REENTRY:-0}" = "1" ]; then
  exit 0
fi

cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

pnpm sync:rules

setup_status=0
pnpm setup:submodules || setup_status=$?

if [ "$setup_status" -ne 0 ]; then
  if [ ! -f ".private/glaze-ai/packages/ai/package.json" ]; then
    echo "[postinstall] AI workspace unavailable; skipping optional AI dependency install." >&2
    exit 0
  fi

  exit "$setup_status"
fi

if [ ! -d "packages/ai/node_modules" ]; then
  GLAZE_PNPM_INSTALL_REENTRY=1 pnpm install --frozen-lockfile
fi
