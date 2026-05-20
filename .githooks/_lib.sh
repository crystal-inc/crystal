#!/usr/bin/env bash
# Shared helpers for AI submodule reconciliation hooks.
# Sourced from post-checkout / post-merge / post-rewrite.

ai_pointer_changed() {
  # Returns 0 (true) if the .private/glaze-ai gitlink differs between two refs.
  local OLD NEW
  OLD=$(git rev-parse "$1:.private/glaze-ai" 2>/dev/null) || return 1
  NEW=$(git rev-parse "$2:.private/glaze-ai" 2>/dev/null) || return 1
  [ "$OLD" != "$NEW" ]
}

ai_reconcile() {
  echo "[ai-platform] AI submodule pointer changed — updating + re-bootstrapping"
  git submodule update --init .private/glaze-ai
  bash scripts/setup-ai-platform.sh --core
  pnpm sync:rules

  # Warn (don't auto-run) if AI's pnpm-lock.yaml moved.
  if ! (cd .private/glaze-ai && git diff --quiet HEAD~1 HEAD -- pnpm-lock.yaml 2>/dev/null); then
    echo ""
    echo "  ⚠  .private/glaze-ai/pnpm-lock.yaml changed — run \`pnpm install\` to sync deps."
  fi
}
