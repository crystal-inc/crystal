#!/usr/bin/env bash
# Run a git command INSIDE a submodule. Sourced by ensure-links.sh,
# setup-submodules.sh and .githooks/_lib.sh.
#
# Why this exists: git exports GIT_DIR (and friends) into hook processes and
# into `git submodule foreach`-style contexts. Those variables pin the
# repository regardless of the working directory, so a plain
#
#   git -C .private/crystal-server log      # or: (cd .private/crystal-server && git log)
#
# still reads the SUPERPROJECT's object store and index — the submodule's own
# commits simply don't resolve, and the answers silently describe the wrong
# repo. Stripping the repo-scoping variables is what git itself does
# (`clear_local_git_env`) before recursing into a submodule.
#
# The unset list below is git's OWN `local_repo_env` set (environment.c),
# reproduced in full rather than trimmed to the handful of variables a hook is
# most likely to export. The three easy ones to leave out are the ones that bite
# hardest, because they carry CONFIG rather than paths:
#   GIT_CONFIG_PARAMETERS / GIT_CONFIG_COUNT+GIT_CONFIG_KEY_n/GIT_CONFIG_VALUE_n
#   are how `git -c x=y …` propagates to every child process. Left in place, a
#   superproject `git -c core.fileMode=false commit` would silently apply that
#   override inside every submodule this helper touches — including the
#   `update-index --skip-worktree` write in ensure-links.sh.
# GIT_CONFIG_KEY_n / GIT_CONFIG_VALUE_n are indexed, so they cannot be named up
# front; the loop below scrubs them, bounded by GIT_CONFIG_COUNT.
#
# Usage: sub_git <submodule path> <git args…>

# git's local_repo_env, minus the indexed GIT_CONFIG_KEY_n / GIT_CONFIG_VALUE_n
# pairs (handled separately — they have no fixed names).
SUB_GIT_LOCAL_REPO_ENV=(
  GIT_ALTERNATE_OBJECT_DIRECTORIES
  GIT_CONFIG
  GIT_CONFIG_PARAMETERS
  GIT_CONFIG_COUNT
  GIT_OBJECT_DIRECTORY
  GIT_DIR
  GIT_WORK_TREE
  GIT_IMPLICIT_WORK_TREE
  GIT_GRAFT_FILE
  GIT_INDEX_FILE
  GIT_NO_REPLACE_OBJECTS
  GIT_REPLACE_REF_BASE
  GIT_PREFIX
  GIT_SUPER_PREFIX
  GIT_INTERNAL_SUPER_PREFIX
  GIT_SHALLOW_FILE
  GIT_COMMON_DIR
)

sub_git() {
  local sub="$1" var i
  shift

  local unset_args=()
  for var in "${SUB_GIT_LOCAL_REPO_ENV[@]}"; do
    unset_args+=(-u "$var")
  done
  # GIT_CONFIG_COUNT bounds how many GIT_CONFIG_KEY_n/VALUE_n pairs git reads.
  # Scrub every index it advertises; `env -u` on an unset name is a no-op, so an
  # inconsistent count costs nothing. A non-numeric value is nonsense git would
  # reject anyway — treat it as zero rather than let `[ -lt ]` fail the caller.
  local count="${GIT_CONFIG_COUNT:-0}"
  case "$count" in *[!0-9]* | '') count=0 ;; esac
  i=0
  while [ "$i" -lt "$count" ]; do
    unset_args+=(-u "GIT_CONFIG_KEY_${i}" -u "GIT_CONFIG_VALUE_${i}")
    i=$((i + 1))
  done

  env "${unset_args[@]}" git -C "$sub" "$@"
}
