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
#   bash scripts/setup-submodules.sh --non-interactive
#                                                 # never let the network call prompt;
#                                                 #   fail fast instead. For git hooks.
#   bash scripts/setup-submodules.sh --help
set -euo pipefail

cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=scripts/links.manifest.sh
source scripts/links.manifest.sh
# shellcheck source=scripts/sub-git.sh
source scripts/sub-git.sh

DO_UPDATE=0
DO_INSTALL=0
NON_INTERACTIVE=0
for arg in "$@"; do
  case "$arg" in
    --update) DO_UPDATE=1 ;;
    --bootstrap) DO_INSTALL=1 ;;
    --non-interactive) NON_INTERACTIVE=1 ;;
    -h|--help) sed -n '2,15p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unknown argument: $arg" >&2; exit 1 ;;
  esac
done

# `git submodule update` is the ONLY network call in this script. Run from a git
# hook it must never be able to block waiting for the user: an ssh key passphrase
# with no loaded agent, an unknown host key, or an unreachable remote would each
# hang the user's `git checkout` with no visible cause and no obvious way to tell
# what is stuck. --non-interactive turns all three into a prompt-free fast
# failure that the caller reports and recovers from.
#
# Applied as a per-command env prefix, deliberately: a human running this script
# directly SHOULD still get the passphrase / host-key prompt, and nothing else in
# this script (or in the caller's shell) has its environment changed.
#
# The base command is the developer's OWN ssh invocation with the batch flags
# appended, and it has TWO sources that must both be honoured. Setting
# GIT_SSH_COMMAND overrides git's `core.sshCommand` config, so seeding the base
# from the env var alone would DISCARD a custom identity/config that a developer
# set through `git config core.sshCommand …` — the guarded reconcile would then
# authenticate as nobody, fail, and print "this checkout is incomplete" on every
# checkout, looking like a bug in this tooling. Precedence below mirrors git's:
# env var wins over config, config wins over bare `ssh`.
resolve_ssh_command() {
  if [ -n "${GIT_SSH_COMMAND:-}" ]; then
    printf '%s' "$GIT_SSH_COMMAND"
    return 0
  fi
  local configured
  configured="$(git config --get core.sshCommand 2>/dev/null || true)"
  printf '%s' "${configured:-ssh}"
}

submodule_update() {
  if [ "$NON_INTERACTIVE" = "1" ]; then
    GIT_TERMINAL_PROMPT=0 \
      GIT_SSH_COMMAND="$(resolve_ssh_command) -oBatchMode=yes -oConnectTimeout=10" \
      git submodule update "$@"
  else
    git submodule update "$@"
  fi
}

# Local config only — never edit the tracked .gitmodules. `ignore = dirty` lives
# committed in .gitmodules; recurse=false stops recursive submodule ops from
# cloning the nested back-submodule.
git config submodule.recurse false
git config core.hooksPath .githooks

# 0 (true) if the submodule has work we must not clobber: a dirty tree, HEAD on a
# branch, or a detached HEAD carrying commits the recorded pointer doesn't have
# (updating would orphan them). The nested .private/glaze symlink↔gitlink
# mismatch is filtered out so it never counts as "dirty".
submodule_has_local_work() {
  local sub="$1" dirty recorded head
  dirty="$(sub_git "$sub" status --porcelain 2>/dev/null | grep -v ' \.private/glaze$' || true)"
  [ -n "$dirty" ] && return 0
  sub_git "$sub" symbolic-ref -q HEAD >/dev/null 2>&1 && return 0
  # Detached HEAD: safe to update only when HEAD is an ancestor of the recorded
  # pointer (a clean fast-forward — nothing to lose). Ahead, diverged, or
  # unverifiable (pointer not fetched) → treat as local work and refuse.
  recorded="$(git ls-files -s "$sub" 2>/dev/null | awk '{print $2; exit}')"
  head="$(sub_git "$sub" rev-parse HEAD 2>/dev/null || true)"
  if [ -n "$recorded" ] && [ -n "$head" ] && [ "$recorded" != "$head" ]; then
    sub_git "$sub" merge-base --is-ancestor "$head" "$recorded" 2>/dev/null || return 0
  fi
  return 1
}

if [ "${#SUBMODULES[@]}" -gt 0 ]; then
  for sub in "${SUBMODULES[@]}"; do
    if [ ! -e "$sub/.git" ]; then
      echo "[setup] initializing $sub"
      submodule_update --init "$sub"
    elif [ "$DO_UPDATE" = "1" ]; then
      if submodule_has_local_work "$sub"; then
        # --show-current is empty (exit 0) on a detached HEAD, so `||` won't fire.
        branch="$(sub_git "$sub" branch --show-current 2>/dev/null || true)"
        echo "[setup] $sub has local work (${branch:-detached}) — NOT updating (refusing to detach)"
      else
        echo "[setup] $sub clean — updating to recorded pointer"
        submodule_update "$sub"
      fi
    else
      echo "[setup] $sub initialized — leaving HEAD/branch as-is (use --update to follow the pointer)"
    fi
    # A submodule that ships its own hooks: point its git at them so they fire on
    # direct ops inside it (e.g. a merge run from within the submodule restoring
    # its own back-link). Skipped until the submodule actually ships .githooks.
    if [ -e "$sub/.git" ] && [ -d "$sub/.githooks" ]; then
      sub_git "$sub" config core.hooksPath .githooks
    fi
  done
fi

# Symlinks AFTER init so their targets exist.
bash scripts/ensure-links.sh

if [ "$DO_INSTALL" = "1" ]; then
  echo "[setup] pnpm install"
  pnpm install
fi
