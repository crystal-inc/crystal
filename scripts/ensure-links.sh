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
# shellcheck source=scripts/sub-git.sh
source scripts/sub-git.sh

restore_link() {
  local link="$1" target="$2"

  # Already correct → nothing to do (the common, hot path).
  if [ -L "$link" ] && [ "$(readlink "$link")" = "$target" ]; then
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

# A symlink whose target lives inside a submodule dangles until the submodule is
# initialized — still report that loudly (non-zero exit + guidance), but do it
# PER SUBMODULE and AFTER doing the work we can. With more than one submodule, a
# single uninitialized one must not block every other package's link: an
# one inaccessible private workspace must not prevent other links from healing.
# (The `${#…}` count guard avoids `set -u` tripping on an empty array in bash 3.2.)
uninitialized=()
if [ "${#SUBMODULES[@]}" -gt 0 ]; then
  for sub in "${SUBMODULES[@]}"; do
    [ -e "$sub/.git" ] || uninitialized+=("$sub")
  done
fi

# Links whose PATH lives inside an uninitialized submodule are skipped: creating
# them would `mkdir -p` content into the slot git still needs for the clone.
# Links that merely POINT into one are created anyway — a dangling symlink is
# harmless and self-heals the moment the submodule appears.
link_blocked() {
  local link="$1" sub
  [ "${#uninitialized[@]}" -gt 0 ] || return 1
  for sub in "${uninitialized[@]}"; do
    case "$link" in "$sub"/*) return 0 ;; esac
  done
  return 1
}

status=0
if [ "${#LINKS[@]}" -gt 0 ]; then
  for entry in "${LINKS[@]}"; do
    link_blocked "${entry%%|*}" && continue
    restore_link "${entry%%|*}" "${entry##*|}" || status=1
  done
fi

if [ "${#uninitialized[@]}" -gt 0 ]; then
  for sub in "${uninitialized[@]}"; do
    echo "[links] submodule not initialized: $sub" >&2
  done
  echo "[links] run \`pnpm setup:submodules --bootstrap\` first." >&2
  status=1
fi

# A manifest link whose PATH lives inside a submodule (the nested back-link) is
# a symlink locally but tracked — as a gitlink — in that submodule's own index;
# skip-worktree keeps `git status` inside the submodule from erroring on it.
# Derived from the manifest, so a new submodule's back-link is covered by its
# data line alone. Untracked in-submodule links (node_modules) are skipped.
if [ "${#SUBMODULES[@]}" -gt 0 ] && [ "${#LINKS[@]}" -gt 0 ]; then
  for sub in "${SUBMODULES[@]}"; do
    [ -e "$sub/.git" ] || continue
    for entry in "${LINKS[@]}"; do
      link="${entry%%|*}"
      case "$link" in "$sub"/*) ;; *) continue ;; esac
      rel="${link#"$sub"/}"
      sub_git "$sub" ls-files --error-unmatch -- "$rel" >/dev/null 2>&1 || continue
      sub_git "$sub" update-index --skip-worktree -- "$rel" 2>/dev/null || true
    done
  done
fi

exit "$status"
