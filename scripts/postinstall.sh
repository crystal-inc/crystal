#!/usr/bin/env bash
set -euo pipefail

if [ "${CRYSTAL_PNPM_INSTALL_REENTRY:-0}" = "1" ]; then
  exit 0
fi

cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# Everything below is DERIVED from the manifest — the single source of truth for
# which submodules exist and which workspace paths they mount. Adding a third
# private submodule is a data line there, never an edit here.
# shellcheck source=scripts/links.manifest.sh
source scripts/links.manifest.sh

# 0 (true) if <sub> is actually checked out. Same test setup-submodules.sh uses
# to decide whether to init: an uninitialized submodule is an empty directory
# with no .git, i.e. a bare gitlink stub.
submodule_initialized() {
  [ -e "$1/.git" ]
}

# The workspace mounts that resolve INTO <sub> — the paths a developer will see
# dangling. Derived from LINKS by matching the submodule path inside the symlink
# target, so it stays correct as mounts are added or renamed.
mounts_for_submodule() {
  local sub="$1" entry link target out=""
  [ "${#LINKS[@]}" -gt 0 ] || return 0
  for entry in "${LINKS[@]}"; do
    link="${entry%%|*}"
    target="${entry#*|}"
    # Skip links that live inside a submodule (the node_modules mirror, the
    # back-link) — plumbing, not workspaces a developer consumes.
    case "$link" in "$sub"/*) continue ;; esac
    case "$target" in *"$sub"/*) out="${out:+$out, }$link" ;; esac
  done
  printf '%s' "$out"
}

pnpm sync:rules

setup_status=0
pnpm setup:submodules || setup_status=$?

if [ "$setup_status" -ne 0 ]; then
  # Distinguish "a private submodule is out of reach" (expected for anyone
  # without access — the install must still finish) from any other setup failure
  # (a real bug, must surface). Previously this test named crystal-ai specifically,
  # so a developer WITH server access but WITHOUT AI access got exit 0 even when
  # the SERVER init had also failed: an incomplete install, reported green.
  #
  # Now every registered submodule is reported by name, so the message always
  # matches what is actually missing.
  unavailable=()
  if [ "${#SUBMODULES[@]}" -gt 0 ]; then
    for sub in "${SUBMODULES[@]}"; do
      submodule_initialized "$sub" || unavailable+=("$sub")
    done
  fi

  if [ "${#unavailable[@]}" -eq 0 ]; then
    # Every submodule is present, so inaccessibility is not the explanation.
    echo "[postinstall] setup:submodules failed with no uninitialized submodule to explain it — surfacing the failure." >&2
    exit "$setup_status"
  fi

  echo "[postinstall] private submodule(s) unavailable — continuing the install without them:" >&2
  for sub in "${unavailable[@]}"; do
    mounts="$(mounts_for_submodule "$sub")"
    echo "[postinstall]   - $sub${mounts:+ (mounts: $mounts)}" >&2
  done
  echo "[postinstall] Those workspaces are absent from this install. scripts/ensure-links.sh" >&2
  echo "[postinstall] still exits non-zero while any submodule is uninitialized, so apps/web's" >&2
  echo "[postinstall] pre-dev/build/test/check-types steps will fail until access is fixed." >&2
  echo "[postinstall] With access: \`pnpm setup:submodules --bootstrap\`." >&2
  exit 0
fi

# The first `pnpm install` of a fresh clone resolves the workspace BEFORE
# setup:submodules has created the symlinks, so the submodule-backed workspaces
# get no node_modules. Re-run install once when any of them is still missing its
# dependencies.
#
# The set of workspaces to check is DERIVED from the manifest — its workspace
# mounts (apps/server, packages/ai) are exactly the paths that carry installed
# deps. Special-casing `packages/ai` here used to mean that with the AI submodule
# already installed the second pass never ran, so apps/server/node_modules was
# never created and `pnpm --filter server check-types` failed on unresolved deps
# after a fresh clone.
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
  CRYSTAL_PNPM_INSTALL_REENTRY=1 pnpm install --frozen-lockfile
fi
