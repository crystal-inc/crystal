#!/usr/bin/env bash
# Ensure the workspace symlinks (manifest in links.manifest.sh) exist and point
# correctly. Cheap + idempotent — verifies in microseconds, repairs only if
# broken. Safe to run on every dev/build/test (wired into `pre*` + git hooks).
#
# Does NOT update, checkout, reset, or clean Git content. It creates/replaces
# symlink paths from the manifest and maintains skip-worktree only for the
# nested back-link's local symlink representation. A real initialized nested
# checkout is validated and preserved.
#
# Usage: bash scripts/ensure-links.sh   (or `pnpm ensure:links`)
set -euo pipefail

# Resolve repo root from this script's location, not CWD — robust even when
# invoked with CWD inside a submodule (where `git rev-parse --show-toplevel`
# would return the submodule's root instead of the superproject's).
cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=scripts/links.manifest.sh
source scripts/links.manifest.sh

NESTED_PUBLIC_CHECKOUT=".private/glaze-ai/.private/glaze"

is_valid_real_nested_public_checkout() {
  local checkout="$1"
  local actual_head checkout_root expected_head expected_root

  [ "$checkout" = "$NESTED_PUBLIC_CHECKOUT" ] || return 1
  [ -d "$checkout" ] && [ ! -L "$checkout" ] || return 1

  checkout_root="$(GIT_NO_REPLACE_OBJECTS=1 git -C "$checkout" rev-parse --show-toplevel 2>/dev/null)" || return 1
  checkout_root="$(cd "$checkout_root" 2>/dev/null && pwd -P)" || return 1
  expected_root="$(cd "$checkout" 2>/dev/null && pwd -P)" || return 1
  [ "$checkout_root" = "$expected_root" ] || return 1

  actual_head="$(GIT_NO_REPLACE_OBJECTS=1 git -C "$checkout" rev-parse HEAD 2>/dev/null)" || return 1
  expected_head="$(GIT_NO_REPLACE_OBJECTS=1 git -C .private/glaze-ai rev-parse HEAD:.private/glaze 2>/dev/null)" || return 1
  [ "$actual_head" = "$expected_head" ]
}

restore_link() {
  local link="$1" target="$2"

  # Already correct → nothing to do (the common, hot path).
  if [ -L "$link" ] && [ "$(readlink "$link")" = "$target" ]; then
    return 0
  fi

  # A recursively initialized fresh checkout uses the committed gitlink as a
  # real repository. Preserve it only when both its physical root and HEAD are
  # exactly the private tree's recorded nested public commit.
  if is_valid_real_nested_public_checkout "$link"; then
    return 0
  fi

  if [ -L "$link" ]; then
    # wrong symlink target → replace
    rm -f "$link"
  elif [ -e "$link" ]; then
    # not a symlink: an empty-dir stub from a clobbered gitlink (drop it) or
    # real content like a stray clone (refuse — never clobber it)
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

# The local back-link symlink intentionally differs from the private gitlink and
# needs skip-worktree. A real checkout must remain visible to Git, including
# malformed or foreign paths that this script refused above.
if [ -d ".private/glaze-ai" ]; then
  if [ -L "$NESTED_PUBLIC_CHECKOUT" ]; then
    GIT_NO_REPLACE_OBJECTS=1 git -C .private/glaze-ai update-index --skip-worktree .private/glaze
  else
    GIT_NO_REPLACE_OBJECTS=1 git -C .private/glaze-ai update-index --no-skip-worktree .private/glaze
  fi
fi

exit "$status"
