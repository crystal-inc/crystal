#!/usr/bin/env bash
# Ensure the workspace symlinks (manifest in links.manifest.sh) exist and point
# correctly. Cheap + idempotent — verifies in microseconds, repairs only if
# broken. Safe to run on every dev/build/test (wired into `pre*` + git hooks).
#
# Does NOT touch git state: no `submodule update`, no checkout/reset/clean, no
# pnpm, no sync:rules. Only ever creates/replaces the SYMLINK paths in the
# manifest — never tracked submodule content. So it can never disturb local
# work on a submodule branch.
#
# Usage: bash scripts/ensure-links.sh   (or `pnpm ensure:links`)
set -euo pipefail

# Resolve repo root from this script's location, not CWD — robust even when
# invoked with CWD inside a submodule (where `git rev-parse --show-toplevel`
# would return the submodule's root instead of the superproject's).
cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=scripts/links.manifest.sh
source scripts/links.manifest.sh

restore_link() {
  local link="$1" target="$2"

  # Already correct → nothing to do (the common, hot path).
  if [ -L "$link" ] && [ "$(readlink "$link")" = "$target" ]; then
    return 0
  fi

  if [ -L "$link" ]; then
    # Wrong symlink target → replace.
    rm -f "$link"
  elif [ -e "$link" ]; then
    # Not a symlink. Only safe to remove the empty-dir stub a clobbered
    # submodule gitlink leaves behind. Refuse anything with real content.
    if [ -d "$link" ] && [ -z "$(ls -A "$link" 2>/dev/null)" ]; then
      rmdir "$link"
    else
      echo "[links] REFUSING to replace non-empty/non-symlink path: $link" >&2
      return 1
    fi
  fi

  mkdir -p "$(dirname "$link")"
  ln -s "$target" "$link"
  echo "[links] restored $link -> $target"
}

# A symlink whose target lives inside a submodule dangles until the submodule
# is initialized — fail fast with guidance rather than leave a broken link that
# blows up cryptically later (e.g. a fresh clone/worktree before bootstrap).
# (The `${#…}` count guard avoids `set -u` tripping on an empty array in bash 3.2.)
if [ "${#SUBMODULES[@]}" -gt 0 ]; then
  for sub in "${SUBMODULES[@]}"; do
    if [ ! -e "$sub/.git" ]; then
      echo "[links] submodule not initialized: $sub" >&2
      echo "[links] run \`pnpm setup:submodules --bootstrap\` first." >&2
      exit 1
    fi
  done
fi

status=0
if [ "${#LINKS[@]}" -gt 0 ]; then
  for entry in "${LINKS[@]}"; do
    restore_link "${entry%%|*}" "${entry##*|}" || status=1
  done
fi

# The nested back-link is a symlink locally but a gitlink in glaze-ai's index;
# skip-worktree keeps `git status` inside glaze-ai from erroring on it.
if [ -d ".private/glaze-ai" ]; then
  (cd .private/glaze-ai && git update-index --skip-worktree .private/glaze 2>/dev/null) || true
fi

exit "$status"
