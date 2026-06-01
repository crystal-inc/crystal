#!/usr/bin/env bash
# Shared helpers for the submodule-reconciliation hooks
# (post-checkout / post-merge / post-rewrite).

# 0 (true) if the .private/glaze-ai gitlink differs between two refs.
submodule_pointer_changed() {
  local old new
  old=$(git rev-parse "$1:.private/glaze-ai" 2>/dev/null) || return 1
  new=$(git rev-parse "$2:.private/glaze-ai" 2>/dev/null) || return 1
  [ "$old" != "$new" ]
}

# Cheap, always-safe: restore the workspace symlinks. Run on every relevant git
# event so the links stay correct whether or not the pointer changed.
ensure_links() {
  bash scripts/ensure-links.sh || true
}

# Heavy, only when the submodule pointer actually moved: follow the pointer
# (setup-submodules refuses to detach local work) and re-sync agent rules.
reconcile_submodule() {
  echo "[submodules] pointer changed — reconciling"
  bash scripts/setup-submodules.sh --update
  pnpm sync:rules
  if ! (cd .private/glaze-ai && git diff --quiet HEAD~1 HEAD -- pnpm-lock.yaml 2>/dev/null); then
    echo ""
    echo "  ⚠  .private/glaze-ai/pnpm-lock.yaml changed — run \`pnpm install\` to sync deps."
  fi
}
