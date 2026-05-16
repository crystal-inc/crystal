#!/usr/bin/env bash
set -euo pipefail

# Bootstrap AI experiment platform: submodule at .private/, symlink at packages/ai,
# auto-bump git hook, pnpm install. Idempotent — safe to run multiple times.

REPO_URL="git@github.com:moskalakamil/designer-ai.git"
SUBMODULE_PATH=".private/designer-ai"
SYMLINK_PATH="packages/ai"
SYMLINK_TARGET="../.private/designer-ai/packages/ai"

cd "$(git rev-parse --show-toplevel)"

# 0. Local git config: prevent recursive submodule operations (AI repo has a back-submodule
#    to designer for standalone use; we don't want that initialized inside designer's context).
git config submodule.recurse false

# 1. Add submodule at .private/designer-ai if not present
if [ ! -f .gitmodules ] || ! grep -q "$SUBMODULE_PATH" .gitmodules 2>/dev/null; then
  echo "→ Adding submodule at $SUBMODULE_PATH"
  mkdir -p .private
  git submodule add "$REPO_URL" "$SUBMODULE_PATH"
else
  echo "✓ Submodule already exists at $SUBMODULE_PATH"
fi

# 1b. Set ignore=dirty so submodule's working tree changes (e.g. deleted nested
#     back-submodule, intermediate file edits) don't show in designer's git status.
#     Only commit-SHA changes will be reported.
git config -f .gitmodules submodule."$SUBMODULE_PATH".ignore dirty
git config submodule."$SUBMODULE_PATH".ignore dirty

# 2. Initialize/update submodule (NOT --recursive — we don't want AI's nested back-submodule
#    to be cloned locally; designer is already available as the superproject)
git submodule update --init "$SUBMODULE_PATH"

# 2b. Remove AI's nested back-submodule clone if it exists (e.g. from a previous --recursive run).
#    AI repo contains `.gitmodules` with `.private/designer → fnwk/designer` for standalone use,
#    but inside designer's context we don't need it — designer IS the superproject.
NESTED_BACKMODULE="$SUBMODULE_PATH/.private/designer"
if [ -d "$NESTED_BACKMODULE" ] || [ -L "$NESTED_BACKMODULE" ]; then
  echo "→ Removing AI's nested back-submodule clone at $NESTED_BACKMODULE (not needed from designer's side)"
  rm -rf "$NESTED_BACKMODULE"
  # Also drop the submodule registration from AI's local git config so future
  # `git submodule update` in AI (run from designer's --recursive call) won't re-fetch it.
  (cd "$SUBMODULE_PATH" && git submodule deinit -f .private/designer 2>/dev/null) || true
fi

# 3. Sanity check: the AI repo must have packages/ai/ with @repo/ai package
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

# 4. Create relative symlink packages/ai → ../.private/designer-ai/packages/ai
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

# 5. Install auto-bump git hook in the submodule's gitdir.
#    The hook fires when a commit lands in the AI submodule, then creates a "bump"
#    commit in designer (the superproject) to advance the submodule pointer.
HOOK_DIR="$(cd "$SUBMODULE_PATH" && git rev-parse --absolute-git-dir)/hooks"
HOOK_PATH="$HOOK_DIR/post-commit"

# Always overwrite — keeps the hook in sync with the script's current version.
echo "→ Installing post-commit auto-bump hook at $HOOK_PATH"
mkdir -p "$HOOK_DIR"
cat > "$HOOK_PATH" <<'EOF'
#!/usr/bin/env bash
# Auto-bump submodule pointer in superproject when this submodule receives a commit.
#
# CRITICAL: unset GIT_DIR/GIT_WORK_TREE/etc inherited from the submodule's gitdir
# environment. Without this, subsequent `git` commands operate on the submodule
# (creating a recursive loop), not the superproject.

SUPER="$(git rev-parse --show-superproject-working-tree)"
[ -z "$SUPER" ] && exit 0

unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_PREFIX

cd "$SUPER"
git add .private/designer-ai

# Skip if nothing actually changed (no need for empty bump commits — and this is
# an additional safety net against recursion).
git diff --cached --quiet -- .private/designer-ai && exit 0

SHA="$(cd .private/designer-ai && git rev-parse --short HEAD)"
MSG="$(cd .private/designer-ai && git log -1 --pretty=%s | head -c 100)"
git commit -m "bump ai submodule: $SHA ($MSG)" 2>/dev/null || true
EOF
chmod +x "$HOOK_PATH"

# 6. pnpm install — designer's packages/* glob follows the symlink to find @repo/ai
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
