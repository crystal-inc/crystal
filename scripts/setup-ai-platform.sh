#!/usr/bin/env bash
set -euo pipefail

# Bootstrap AI experiment platform: submodule at .private/, symlink at packages/ai,
# auto-bump git hook, pnpm install. Idempotent — safe to run multiple times.

REPO_URL="git@github.com:moskalakamil/designer-ai.git"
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

# Install the auto-bump hook. It fires when a commit lands in the AI submodule
# and creates a follow-up "bump" commit in designer to advance the submodule pointer.
# CRITICAL: the hook MUST unset GIT_DIR/GIT_WORK_TREE inherited from the submodule's
# gitdir environment — otherwise subsequent `git` commands in the hook would still
# operate on the submodule and create a recursive loop.
HOOK_DIR="$(cd "$SUBMODULE_PATH" && git rev-parse --absolute-git-dir)/hooks"
HOOK_PATH="$HOOK_DIR/post-commit"
echo "→ Installing post-commit auto-bump hook at $HOOK_PATH"
mkdir -p "$HOOK_DIR"
cat > "$HOOK_PATH" <<'EOF'
#!/usr/bin/env bash
# Auto-bump submodule pointer in superproject when this submodule receives a commit.
# Unsets inherited GIT_* env vars so subsequent `git` commands operate on the
# superproject, not the submodule (preventing a recursive commit loop).

SUPER="$(git rev-parse --show-superproject-working-tree)"
[ -z "$SUPER" ] && exit 0

unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_PREFIX

cd "$SUPER"
git add .private/designer-ai

# Skip if nothing actually changed — additional safety net against recursion.
git diff --cached --quiet -- .private/designer-ai && exit 0

SHA="$(cd .private/designer-ai && git rev-parse --short HEAD)"
MSG="$(cd .private/designer-ai && git log -1 --pretty=%s | head -c 100)"
git commit -m "bump ai submodule: $SHA ($MSG)" 2>/dev/null || true
EOF
chmod +x "$HOOK_PATH"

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
echo "  - Hook:      $HOOK_PATH"
echo ""
echo "Next: implement Task 2 (bridge types)."
