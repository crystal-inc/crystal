#!/usr/bin/env bash
# Initialize/repair external submodules + their workspace symlinks (manifest in
# links.manifest.sh). Heavy + rare: first setup, postinstall, hook reconcile.
# For the fast symlink-only invariant run on every dev/build, see ensure-links.sh.
#
# Usage:
#   bash scripts/setup-submodules.sh             # init-if-missing + ensure links
#   bash scripts/setup-submodules.sh --update    # also follow the recorded pointer,
#                                                 #   but ONLY when the submodule is
#                                                 #   clean + not on local work
#   bash scripts/setup-submodules.sh --bootstrap # also `pnpm install` (fresh clone)
#   bash scripts/setup-submodules.sh --help
set -euo pipefail

cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=scripts/links.manifest.sh
source scripts/links.manifest.sh

DO_UPDATE=0
DO_INSTALL=0
for arg in "$@"; do
  case "$arg" in
    --update) DO_UPDATE=1 ;;
    --bootstrap) DO_INSTALL=1 ;;
    -h|--help) sed -n '2,12p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unknown argument: $arg" >&2; exit 1 ;;
  esac
done

# Local config only — never edit the tracked .gitmodules. `ignore = dirty` lives
# committed in .gitmodules; recurse=false stops recursive submodule ops from
# cloning the nested back-submodule.
git config submodule.recurse false
git config core.hooksPath .githooks

# 0 (true) if the submodule has work we must not clobber: dirty tree, or HEAD on
# a branch (vs detached at the recorded pointer). The nested .private/glaze
# symlink↔gitlink mismatch is filtered out so it never counts as "dirty".
submodule_has_local_work() {
  local sub="$1" dirty
  dirty="$(git -C "$sub" status --porcelain 2>/dev/null | grep -v ' \.private/glaze$' || true)"
  [ -n "$dirty" ] && return 0
  git -C "$sub" symbolic-ref -q HEAD >/dev/null 2>&1 && return 0
  return 1
}

if [ "${#SUBMODULES[@]}" -gt 0 ]; then
  for sub in "${SUBMODULES[@]}"; do
    if [ ! -e "$sub/.git" ]; then
      echo "[setup] initializing $sub"
      git submodule update --init "$sub"
    elif [ "$DO_UPDATE" = "1" ]; then
      if submodule_has_local_work "$sub"; then
        echo "[setup] $sub has local work ($(git -C "$sub" branch --show-current 2>/dev/null || echo detached)) — NOT updating (refusing to detach)"
      else
        echo "[setup] $sub clean — updating to recorded pointer"
        git submodule update "$sub"
      fi
    else
      echo "[setup] $sub initialized — leaving HEAD/branch as-is (use --update to follow the pointer)"
    fi
  done
fi

# Symlinks AFTER init so their targets exist.
bash scripts/ensure-links.sh

if [ "$DO_INSTALL" = "1" ]; then
  echo "[setup] pnpm install"
  pnpm install
fi
