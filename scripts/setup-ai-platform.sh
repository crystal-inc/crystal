#!/usr/bin/env bash
set -euo pipefail

# Bootstrap AI experiment platform: submodule at .private/, symlink at packages/ai,
# superproject post-merge/post-checkout hooks that re-run pnpm sync:rules when the
# AI submodule pointer moves, pnpm install. Idempotent — safe to run multiple times.

SUBMODULE_PATH=".private/glaze-ai"
SYMLINK_PATH="packages/ai"
SYMLINK_TARGET="../.private/glaze-ai/packages/ai"

bootstrap_core() {
  cd "$(git rev-parse --show-toplevel)"

  # Prevent recursive submodule operations. AI repo has a back-submodule to glaze
  # for standalone use; we don't want that initialized inside glaze's context.
  git config submodule.recurse false

  # Make git status ignore working tree changes inside the AI submodule — only SHA
  # changes (real pointer bumps) get reported in glaze's status output.
  git config -f .gitmodules submodule."$SUBMODULE_PATH".ignore dirty
  git config submodule."$SUBMODULE_PATH".ignore dirty

  # Initialize/update the AI submodule (without --recursive — see config above).
  git submodule update --init "$SUBMODULE_PATH"

  # Replace AI's nested back-submodule clone with a symlink to glaze itself.
  # AI's committed `packages/<name>` symlinks all resolve through this path
  # (`../.private/glaze/packages/<name>` from inside AI), so redirecting it to
  # the glaze superproject root routes them to glaze's real `packages/<name>`
  # without modifying any tracked file inside AI. Avoids the recursive clone
  # eating disk while keeping AI's git status untouched (and we only commit
  # from glaze anyway — `submodule.ignore = dirty` masks AI-side noise).
  NESTED_BACKMODULE="$SUBMODULE_PATH/.private/glaze"
  NESTED_BACKMODULE_TARGET="../../.."
  if [ -L "$NESTED_BACKMODULE" ]; then
    EXISTING="$(readlink "$NESTED_BACKMODULE")"
    if [ "$EXISTING" = "$NESTED_BACKMODULE_TARGET" ]; then
      echo "✓ $NESTED_BACKMODULE already symlinks to glaze superproject root"
    else
      echo "→ Repointing $NESTED_BACKMODULE ('$EXISTING' → '$NESTED_BACKMODULE_TARGET')"
      rm "$NESTED_BACKMODULE"
      ln -s "$NESTED_BACKMODULE_TARGET" "$NESTED_BACKMODULE"
    fi
  else
    if [ -d "$NESTED_BACKMODULE" ]; then
      echo "→ Removing AI's nested back-submodule clone at $NESTED_BACKMODULE"
      # deinit first — it can recreate the path as an empty dir, so we rm after.
      (cd "$SUBMODULE_PATH" && git submodule deinit -f .private/glaze 2>/dev/null) || true
      rm -rf "$NESTED_BACKMODULE"
    fi
    echo "→ Linking $NESTED_BACKMODULE → $NESTED_BACKMODULE_TARGET (glaze superproject root)"
    mkdir -p "$(dirname "$NESTED_BACKMODULE")"
    ln -s "$NESTED_BACKMODULE_TARGET" "$NESTED_BACKMODULE"
  fi

  # AI still has the nested back-submodule as a gitlink in its index. With the
  # path now a symlink, every `git status` inside AI errors out ("expected
  # submodule path not to be a symbolic link"). Local skip-worktree on the
  # gitlink tells AI's git to leave that index entry alone — keeps AI's own
  # status usable without modifying anything tracked or committed.
  (cd "$SUBMODULE_PATH" && git update-index --skip-worktree .private/glaze 2>/dev/null) || true

  # Sanity check: AI repo must have a @repo/ai package ready to symlink.
  if [ ! -f "$SUBMODULE_PATH/packages/ai/package.json" ]; then
    echo "✗ ERROR: Expected $SUBMODULE_PATH/packages/ai/package.json to exist."
    echo "  Did you complete Prerequisite #3 (User Action)?"
    echo "  See plan: 'Initialize the AI repo as a Turbo monorepo'"
    exit 1
  fi

  AI_PKG_NAME="$(node -p "require('./$SUBMODULE_PATH/packages/ai/package.json').name")"
  if [ "$AI_PKG_NAME" != "@repo/ai" ]; then
    echo "✗ ERROR: Expected package name '@repo/ai', got '$AI_PKG_NAME'."
    exit 1
  fi

  # Expose AI package to glaze's workspace via a relative symlink (pnpm picks
  # it up automatically through the existing 'packages/*' glob in pnpm-workspace.yaml).
  if [ ! -L "$SYMLINK_PATH" ]; then
    echo "→ Creating symlink $SYMLINK_PATH → $SYMLINK_TARGET"
    ln -s "$SYMLINK_TARGET" "$SYMLINK_PATH"
  else
    EXISTING="$(readlink "$SYMLINK_PATH")"
    if [ "$EXISTING" != "$SYMLINK_TARGET" ]; then
      echo "✗ ERROR: $SYMLINK_PATH is a symlink but points to '$EXISTING', expected '$SYMLINK_TARGET'."
      exit 1
    fi
    echo "✓ Symlink already exists at $SYMLINK_PATH"
  fi

  # No submodule post-commit hook is installed. The developer stages
  # `.private/glaze-ai` manually whenever they want to fold the new pointer
  # into a host commit — working-tree status already shows the submodule as
  # modified.

  # Superproject hooks: re-run sync:rules whenever the AI submodule pointer moves
  # (post-merge after a `git pull`, post-checkout after a branch switch). Both
  # install into the common git dir so every worktree picks them up.
  SUPER_HOOK_DIR="$(git rev-parse --git-common-dir)/hooks"
  mkdir -p "$SUPER_HOOK_DIR"

  POST_MERGE_HOOK="$SUPER_HOOK_DIR/post-merge"
  echo "→ Installing post-merge hook at $POST_MERGE_HOOK"
  cat > "$POST_MERGE_HOOK" <<'EOF'
#!/usr/bin/env bash
# Managed by scripts/setup-ai-platform.sh — auto-reconciles AI setup after merge.
TOPLEVEL="$(git rev-parse --show-toplevel)"
cd "$TOPLEVEL"

git diff-tree --name-only ORIG_HEAD HEAD 2>/dev/null | grep -qFx ".private/glaze-ai" || exit 0

echo "[ai-platform] AI submodule pointer changed — updating + re-bootstrapping"
git submodule update --init .private/glaze-ai
bash scripts/setup-ai-platform.sh --core
pnpm sync:rules

if ! (cd .private/glaze-ai && git diff --quiet HEAD~1 HEAD -- pnpm-lock.yaml 2>/dev/null); then
  echo ""
  echo "  ⚠  .private/glaze-ai/pnpm-lock.yaml changed — run \`pnpm install\` to sync deps."
fi
EOF
  chmod +x "$POST_MERGE_HOOK"

  POST_CHECKOUT_HOOK="$SUPER_HOOK_DIR/post-checkout"
  echo "→ Installing post-checkout hook at $POST_CHECKOUT_HOOK"
  cat > "$POST_CHECKOUT_HOOK" <<'EOF'
#!/usr/bin/env bash
# Managed by scripts/setup-ai-platform.sh — auto-reconciles AI setup.
# $1=prev_HEAD $2=new_HEAD $3=branch_checkout_flag (1=branch, 0=file)
[ "$3" = "1" ] || exit 0

ZERO=$(printf '0%.0s' {1..40})
TOPLEVEL="$(git rev-parse --show-toplevel)"
cd "$TOPLEVEL"

# Fresh worktree (git worktree add sets prev to all-zeros) → run bootstrap.
if [ "$1" = "$ZERO" ]; then
  echo "[ai-platform] Fresh worktree — running bootstrap"
  bash scripts/setup-ai-platform.sh --core
  pnpm sync:rules
  exit 0
fi

# Did the AI submodule pointer move?
git diff-tree --name-only "$1" "$2" 2>/dev/null | grep -qFx ".private/glaze-ai" || exit 0

echo "[ai-platform] AI submodule pointer changed — updating + re-bootstrapping"
git submodule update --init .private/glaze-ai
bash scripts/setup-ai-platform.sh --core
pnpm sync:rules

# Warn (don't auto-run) if AI's pnpm-lock.yaml moved.
if ! (cd .private/glaze-ai && git diff --quiet HEAD~1 HEAD -- pnpm-lock.yaml 2>/dev/null); then
  echo ""
  echo "  ⚠  .private/glaze-ai/pnpm-lock.yaml changed — run \`pnpm install\` to sync deps."
fi
EOF
  chmod +x "$POST_CHECKOUT_HOOK"
}

case "${1:-}" in
  --core)
    bootstrap_core
    ;;
  "")
    bootstrap_core
    echo "→ Running pnpm install"
    pnpm install
    echo ""
    echo "✓ AI platform bootstrap complete."
    echo "  - Submodule: $SUBMODULE_PATH"
    echo "  - Symlink:   $SYMLINK_PATH → $SYMLINK_TARGET"
    echo "  - Package:   @repo/ai (resolved via symlink)"
    ;;
  *)
    echo "Usage: $0 [--core]" >&2
    exit 1
    ;;
esac
