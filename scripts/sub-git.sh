#!/usr/bin/env bash
# Run a git command INSIDE a submodule. Sourced by ensure-links.sh,
# setup-submodules.sh and .githooks/_lib.sh.
#
# Why this exists: git exports GIT_DIR (and friends) into hook processes and
# into `git submodule foreach`-style contexts. Those variables pin the
# repository regardless of the working directory, so a plain
#
#   git -C .private/glaze-server log      # or: (cd .private/glaze-server && git log)
#
# still reads the SUPERPROJECT's object store and index — the submodule's own
# commits simply don't resolve, and the answers silently describe the wrong
# repo. Stripping the repo-scoping variables is what git itself does
# (`clear_local_git_env`) before recursing into a submodule.
#
# Usage: sub_git <submodule path> <git args…>

sub_git() {
  local sub="$1"
  shift
  env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE -u GIT_OBJECT_DIRECTORY \
    -u GIT_ALTERNATE_OBJECT_DIRECTORIES -u GIT_COMMON_DIR -u GIT_PREFIX \
    git -C "$sub" "$@"
}
