#!/usr/bin/env bash
# Shared helpers for the submodule-reconciliation hooks
# (post-checkout / post-merge / post-rewrite).
#
# Everything here is generic over scripts/links.manifest.sh: registering a new
# submodule is a data line there, never a code change here.

# Hooks cd to the superproject root before sourcing this file. A branch that
# predates the submodule wiring has no manifest — degrade to a no-op rather
# than fail the hook.
# `sub_git` is how a hook runs git INSIDE a submodule: git exports GIT_DIR into
# hook processes, so a plain `git -C <sub>` would still read the superproject.
if [ -f scripts/links.manifest.sh ] && [ -f scripts/sub-git.sh ]; then
  # shellcheck source=../scripts/links.manifest.sh
  source scripts/links.manifest.sh
  # shellcheck source=../scripts/sub-git.sh
  source scripts/sub-git.sh
else
  SUBMODULES=()
  sub_git() { return 1; }
fi

# 0 (true) if <sub>'s gitlink differs between two refs.
# A ref that doesn't carry the gitlink at all (the submodule was added or
# removed between the two revisions) reports UNCHANGED — same as before this
# helper became manifest-generic. Materializing a submodule that only exists on
# one side is `setup-submodules.sh`'s job, not the reconcile path's.
submodule_pointer_changed() {
  local sub="$1" old new
  old=$(git rev-parse "$2:$sub" 2>/dev/null) || return 1
  new=$(git rev-parse "$3:$sub" 2>/dev/null) || return 1
  [ "$old" != "$new" ]
}

# Print (one per line) every registered submodule whose pointer moved between
# two refs. Empty output = nothing to reconcile.
changed_submodules() {
  local sub
  [ "${#SUBMODULES[@]}" -gt 0 ] || return 0
  for sub in "${SUBMODULES[@]}"; do
    submodule_pointer_changed "$sub" "$1" "$2" && echo "$sub"
  done
  return 0
}

# Cheap, always-safe: restore the workspace symlinks. Run on every relevant git
# event so the links stay correct whether or not a pointer changed.
ensure_links() {
  bash scripts/ensure-links.sh || true
}

# Name WHICH lockfile moved, so the dev knows what the `pnpm install` is for.
# Compared across the two RECORDED POINTERS rather than the submodule's own
# HEAD~1..HEAD: a pointer can jump many commits at once, and the submodule may
# legitimately refuse to move at all (setup-submodules won't detach local work),
# in which case its own HEAD~1..HEAD says nothing about the bump.
warn_if_lockfile_changed() {
  local sub="$1" old="$2" new="$3"
  # Either commit missing locally (never fetched) → say nothing rather than guess.
  sub_git "$sub" cat-file -e "${old}^{commit}" 2>/dev/null || return 0
  sub_git "$sub" cat-file -e "${new}^{commit}" 2>/dev/null || return 0
  if ! sub_git "$sub" diff --quiet "$old" "$new" -- pnpm-lock.yaml 2>/dev/null; then
    echo ""
    echo "  ⚠  $sub/pnpm-lock.yaml changed — run \`pnpm install\` to sync deps."
  fi
}

# Heavy, only when at least one submodule pointer actually moved: follow the
# pointers (setup-submodules refuses to detach local work) and re-sync agent
# rules. The global steps run ONCE regardless of how many submodules moved; the
# lockfile warning is emitted per moved submodule.
reconcile_changed_submodules() {
  local old="$1" new="$2" changed sub
  changed="$(changed_submodules "$old" "$new")"
  [ -n "$changed" ] || return 0

  echo "[submodules] pointer changed (${changed//$'\n'/, }) — reconciling"
  bash scripts/setup-submodules.sh --update
  pnpm sync:rules

  while IFS= read -r sub; do
    [ -n "$sub" ] || continue
    warn_if_lockfile_changed "$sub" \
      "$(git rev-parse "$old:$sub")" "$(git rev-parse "$new:$sub")"
  done <<< "$changed"
}
