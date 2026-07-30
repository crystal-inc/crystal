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

# <sub>'s recorded gitlink at <ref>, or empty when that ref doesn't carry it.
gitlink_at() {
  git rev-parse --verify --quiet "$2:$1" 2>/dev/null || true
}

# 0 (true) if <sub> needs reconciling between two refs.
#
# ADD (absent on old, present on new) COUNTS AS A CHANGE. This is the case that
# matters when a second submodule lands: without it, every teammate who pulls
# the adding commit gets no pointer diff, so the hook never initializes the new
# submodule and the checkout is silently incomplete.
#
# REMOVAL (present on old, absent on new) does NOT count. There is no pointer to
# follow, and handing setup-submodules a path git no longer tracks makes
# `git submodule update` fail on a pathspec that matches nothing. Cleaning up a
# retired submodule's directory stays a manual step — stated here rather than in
# a report so the next reader sees the limit at the code.
submodule_pointer_changed() {
  local sub="$1" old new
  old="$(gitlink_at "$sub" "$2")"
  new="$(gitlink_at "$sub" "$3")"
  [ -n "$new" ] || return 1
  [ "$old" != "$new" ]
}

# Print (one per line) every registered submodule whose pointer moved between
# two refs. Empty output = nothing to reconcile.
changed_submodules() {
  local sub
  [ "${#SUBMODULES[@]}" -gt 0 ] || return 0
  # A ref that doesn't resolve carries no information — and with the ADD rule
  # above, an unresolvable OLD would make every submodule look freshly added.
  # post-merge / post-rewrite pass ORIG_HEAD, which `git commit --amend` does not
  # set, so on a clone that never merged or rebased this is the common case; it
  # must be silence, not a spurious full reconcile.
  git rev-parse --verify --quiet "$1^{commit}" >/dev/null 2>&1 || return 0
  git rev-parse --verify --quiet "$2^{commit}" >/dev/null 2>&1 || return 0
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
  # New commit missing locally (never fetched, or the clone failed) → say
  # nothing rather than guess.
  sub_git "$sub" cat-file -e "${new}^{commit}" 2>/dev/null || return 0
  if [ -z "$old" ]; then
    # Freshly ADDED submodule: there is no "before" to diff. Every dependency it
    # declares is new, so warn whenever it ships a lockfile at all.
    sub_git "$sub" cat-file -e "${new}:pnpm-lock.yaml" 2>/dev/null || return 0
  else
    sub_git "$sub" cat-file -e "${old}^{commit}" 2>/dev/null || return 0
    sub_git "$sub" diff --quiet "$old" "$new" -- pnpm-lock.yaml 2>/dev/null && return 0
  fi
  echo ""
  echo "  ⚠  $sub/pnpm-lock.yaml changed — run \`pnpm install\` to sync deps."
}

# Full setup for a checkout that has no "before" state to diff — a fresh clone or
# `git worktree add`, where post-checkout receives an all-zero prev_HEAD. Nothing
# is initialized yet, so this always runs setup-submodules (no pointer diff to
# gate on).
#
# Interactivity is decided by whether stdin is a TTY, because both answers are
# right for their own case:
#   - a human who just typed `git clone` / `git worktree add` in a terminal SHOULD
#     get the ssh-passphrase / host-key prompt — answering it is the only way the
#     clone can succeed, and refusing to ask turns a solvable setup into a failure;
#   - with no TTY (CI, an IDE's git integration, a scripted worktree add) the very
#     same prompt is an invisible hang: the command blocks forever with no output
#     and no obvious culprit. Force the prompt-free fast failure instead.
#
# ALWAYS RETURNS 0, and on failure restores whatever links it can — same contract
# as reconcile_changed_submodules below, for the same reason (post-checkout's exit
# status IS `git checkout`'s).
bootstrap_full_setup() {
  # A branch predating the submodule wiring has nothing to set up.
  [ -f scripts/setup-submodules.sh ] || return 0

  local args=()
  [ -t 0 ] || args+=(--non-interactive)

  # ${arr[@]+…} keeps bash 3.2 from tripping on an empty array under `set -u`.
  if bash scripts/setup-submodules.sh ${args[@]+"${args[@]}"}; then
    pnpm sync:rules || echo "  ⚠  \`pnpm sync:rules\` failed — agent rules may be stale."
  else
    # setup-submodules runs under `set -e` and only reaches its own ensure-links
    # at the very end, so a failed clone leaves the workspace symlinks
    # uncreated — i.e. dangling apps/server + packages/ai with no warning.
    echo ""
    echo "  ⚠  could not initialize submodule(s) — this checkout is incomplete."
    if [ -t 0 ]; then
      echo "     Typically: no access to a private submodule, or the remote is unreachable."
    else
      echo "     Ran without a terminal, so the network call could not prompt for an"
      echo "     ssh passphrase or host key. Re-run it yourself to answer any prompt:"
    fi
    echo "     Fix access, then run \`pnpm setup:submodules --bootstrap\`."
    ensure_links
  fi
  return 0
}

# Heavy, only when at least one submodule pointer actually moved (or a submodule
# was added): follow the pointers (setup-submodules refuses to detach local
# work) and re-sync agent rules. The global steps run ONCE regardless of how many
# submodules changed; the lockfile warning is emitted per changed submodule.
#
# ALWAYS RETURNS 0. post-checkout's exit status IS `git checkout`'s, so a
# contributor without access to one submodule must land on a usable checkout
# with a clear message — never a failed checkout.
reconcile_changed_submodules() {
  local old="$1" new="$2" changed sub

  changed="$(changed_submodules "$old" "$new")"
  [ -n "$changed" ] || return 0

  echo "[submodules] pointer changed (${changed//$'\n'/, }) — reconciling"

  # --non-interactive: a hook must never leave `git checkout` blocked on an ssh
  # passphrase, an unknown host key, or an unreachable remote.
  if bash scripts/setup-submodules.sh --update --non-interactive; then
    pnpm sync:rules || echo "  ⚠  \`pnpm sync:rules\` failed — agent rules may be stale."
  else
    # Typically: no access to a private submodule, or the remote is unreachable.
    echo ""
    echo "  ⚠  could not reconcile submodule(s) — this checkout is incomplete:"
    echo "$changed" | sed 's/^/       /'
    echo "     Fix access, then run \`pnpm setup:submodules --bootstrap\`."
    # setup-submodules aborts before its own ensure-links on failure; restore
    # whatever links we still can so the rest of the workspace stays usable.
    ensure_links
    return 0
  fi

  while IFS= read -r sub; do
    [ -n "$sub" ] || continue
    warn_if_lockfile_changed "$sub" \
      "$(gitlink_at "$sub" "$old")" "$(gitlink_at "$sub" "$new")"
  done <<< "$changed"

  return 0
}
