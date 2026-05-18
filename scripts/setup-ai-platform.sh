#!/usr/bin/env bash
set -euo pipefail

# Bootstrap AI experiment platform: submodule at .private/, symlink at packages/ai,
# auto-bump git hook, pnpm install. Idempotent — safe to run multiple times.
#
# Requires AI_REPO_URL to be set — either as a shell env var or a GitHub Actions secret
# mapped to the environment. Example: AI_REPO_URL=git@github.com:your-org/designer-ai.git

REPO_URL="${AI_REPO_URL:?Set AI_REPO_URL env var or a GitHub Actions secret to the submodule clone URL}"
SUBMODULE_PATH=".private/designer-ai"
SYMLINK_PATH="packages/ai"
SYMLINK_TARGET="../.private/designer-ai/packages/ai"

cd "$(git rev-parse --show-toplevel)"

# Prevent recursive submodule operations. AI repo has a back-submodule to designer
# for standalone use; we don't want that initialized inside designer's context.
git config submodule.recurse false

# Add submodule at .private/designer-ai if not present.
if [ ! -f .gitmodules ] || ! grep -q "$SUBMODULE_PATH" .gitmodules 2>/dev/null; then
  echo "→ Adding submodule at $SUBMODULE_PATH"
  mkdir -p .private
  git submodule add "$REPO_URL" "$SUBMODULE_PATH"
else
  echo "✓ Submodule already exists at $SUBMODULE_PATH"
fi

# Make git status ignore working tree changes inside the AI submodule — only SHA
# changes (real pointer bumps) get reported in designer's status output.
git config -f .gitmodules submodule."$SUBMODULE_PATH".ignore dirty
git config submodule."$SUBMODULE_PATH".ignore dirty

# Initialize/update the AI submodule (without --recursive — see config above).
git submodule update --init "$SUBMODULE_PATH"

# Remove AI's nested back-submodule clone if it exists (e.g. from a previous
# --recursive run). Designer IS the superproject, so AI's back-reference is
# redundant locally.
NESTED_BACKMODULE="$SUBMODULE_PATH/.private/designer"
if [ -d "$NESTED_BACKMODULE" ] || [ -L "$NESTED_BACKMODULE" ]; then
  echo "→ Removing AI's nested back-submodule clone at $NESTED_BACKMODULE"
  rm -rf "$NESTED_BACKMODULE"
  (cd "$SUBMODULE_PATH" && git submodule deinit -f .private/designer 2>/dev/null) || true
fi

# Sanity check: AI repo must have a @repo/ai package ready to symlink.
if [ ! -f "$SUBMODULE_PATH/packages/ai/package.json" ]; then
  echo "✗ ERROR: Expected $SUBMODULE_PATH/packages/ai/package.json to exist."
  echo "  Did you complete Prerequisite #3 (User Action)?"
  echo "  See plan: 'Initialize designer-ai as Turbo monorepo'"
  exit 1
fi

AI_PKG_NAME="$(node -p "require('./$SUBMODULE_PATH/packages/ai/package.json').name")"
if [ "$AI_PKG_NAME" != "@repo/ai" ]; then
  echo "✗ ERROR: Expected package name '@repo/ai', got '$AI_PKG_NAME'."
  exit 1
fi

# Expose AI package to designer's workspace via a relative symlink (pnpm picks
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
# `.private/designer-ai` manually whenever they want to fold the new pointer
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
# Managed by scripts/setup-ai-platform.sh — re-syncs rules when the AI submodule pointer moves.
git diff-tree --name-only ORIG_HEAD HEAD 2>/dev/null | grep -q "^.private/designer-ai$" || exit 0
echo "[ai-platform] AI submodule pointer changed — running pnpm sync:rules"
pnpm sync:rules
EOF
chmod +x "$POST_MERGE_HOOK"

POST_CHECKOUT_HOOK="$SUPER_HOOK_DIR/post-checkout"
echo "→ Installing post-checkout hook at $POST_CHECKOUT_HOOK"
cat > "$POST_CHECKOUT_HOOK" <<'EOF'
#!/usr/bin/env bash
# Managed by scripts/setup-ai-platform.sh — re-syncs rules when the AI submodule pointer moves.
# $1=prev_HEAD $2=new_HEAD $3=branch_checkout_flag (1=branch, 0=file)
[ "$3" = "1" ] || exit 0
git diff-tree --name-only "$1" "$2" 2>/dev/null | grep -q "^.private/designer-ai$" || exit 0
echo "[ai-platform] AI submodule pointer changed — running pnpm sync:rules"
pnpm sync:rules
EOF
chmod +x "$POST_CHECKOUT_HOOK"

# Wire everything via pnpm — designer's packages/* glob resolves the symlink
# and finds @repo/ai. Symlinks @repo/typescript-config + @repo/eslint-config
# into packages/ai/node_modules/@repo/ for AI's tsconfig + eslint config extends.
echo "→ Running pnpm install"
pnpm install

echo ""
echo "✓ AI platform bootstrap complete."
echo "  - Submodule: $SUBMODULE_PATH"
echo "  - Symlink:   $SYMLINK_PATH → $SYMLINK_TARGET"
echo "  - Package:   @repo/ai (resolved via symlink)"
echo "  - Hooks:     $HOOK_PATH"
echo "               $POST_MERGE_HOOK"
echo "               $POST_CHECKOUT_HOOK"
echo ""
echo "Next: implement Task 2 (bridge types)."
