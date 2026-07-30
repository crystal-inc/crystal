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

# The first `pnpm install` of a fresh clone resolves the workspace BEFORE
# setup:submodules has created the symlinks, so the submodule-backed workspaces
# get no node_modules. Re-run install once when any of them is still missing its
# dependencies.
#
# The set of workspaces to check is DERIVED from scripts/links.manifest.sh — the
# manifest's workspace mounts (apps/server, packages/ai) are exactly the paths
# that carry installed deps. Special-casing `packages/ai` here used to mean that
# with the AI submodule already installed the second pass never ran, so
# apps/server/node_modules was never created and `pnpm --filter server
# check-types` failed on unresolved deps after a fresh clone.
# shellcheck source=scripts/links.manifest.sh
source scripts/links.manifest.sh

link_inside_submodule() {
  local link="$1" sub
  [ "${#SUBMODULES[@]}" -gt 0 ] || return 1
  for sub in "${SUBMODULES[@]}"; do
    case "$link" in "$sub"/*) return 0 ;; esac
  done
  return 1
}

needs_reinstall=0
if [ "${#LINKS[@]}" -gt 0 ]; then
  for entry in "${LINKS[@]}"; do
    link="${entry%%|*}"
    # Links that live INSIDE a submodule (the node_modules mirror, the back-link)
    # are plumbing, not workspaces — they hold no installed deps of their own.
    link_inside_submodule "$link" && continue
    # A dangling link means that submodule is unavailable; nothing to install.
    [ -d "$link" ] || continue
    if [ ! -d "$link/node_modules" ]; then
      echo "[postinstall] $link has no node_modules — re-running install." >&2
      needs_reinstall=1
    fi
  done
fi

if [ "$needs_reinstall" = "1" ]; then
  GLAZE_PNPM_INSTALL_REENTRY=1 pnpm install --frozen-lockfile
fi
