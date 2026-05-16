#!/usr/bin/env bash
set -euo pipefail

# Bootstrap AI experiment platform: submodule at .private/, symlink at packages/ai,
# auto-bump git hook, pnpm install. Idempotent — safe to run multiple times.

REPO_URL="git@github.com:moskalakamil/designer-ai.git"
SUBMODULE_PATH=".private/designer-ai"
SYMLINK_PATH="packages/ai"
SYMLINK_TARGET="../.private/designer-ai/packages/ai"

cd "$(git rev-parse --show-toplevel)"

# 1. Add submodule at .private/designer-ai if not present
if [ ! -f .gitmodules ] || ! grep -q "$SUBMODULE_PATH" .gitmodules 2>/dev/null; then
  echo "→ Adding submodule at $SUBMODULE_PATH"
  mkdir -p .private
  git submodule add "$REPO_URL" "$SUBMODULE_PATH"
else
  echo "✓ Submodule already exists at $SUBMODULE_PATH"
fi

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

# 5. Install auto-bump git hook in the submodule's gitdir
HOOK_DIR="$(cd "$SUBMODULE_PATH" && git rev-parse --absolute-git-dir)/hooks"
HOOK_PATH="$HOOK_DIR/post-commit"

if [ ! -f "$HOOK_PATH" ]; then
  echo "→ Installing post-commit auto-bump hook at $HOOK_PATH"
  mkdir -p "$HOOK_DIR"
  cat > "$HOOK_PATH" <<'EOF'
#!/usr/bin/env bash
SUPER="$(git rev-parse --show-superproject-working-tree)"
[ -z "$SUPER" ] && exit 0
cd "$SUPER"
git add .private/designer-ai
SHA="$(cd .private/designer-ai && git rev-parse --short HEAD)"
MSG="$(cd .private/designer-ai && git log -1 --pretty=%s)"
git commit -m "bump ai submodule: $SHA ($MSG)" --allow-empty 2>/dev/null || true
EOF
  chmod +x "$HOOK_PATH"
else
  echo "✓ post-commit hook already installed at $HOOK_PATH"
fi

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
