#!/usr/bin/env bash
# Single source of truth for the working-tree symlinks + submodules that wire
# external repos into glaze. Sourced by ensure-links.sh and setup-submodules.sh.
#
# Adding a new submodule/symlink = add a data line here. No logic changes.
#
# LINKS entries: "<link path, relative to repo root>|<symlink target, relative to the link's dir>"
# SUBMODULES:    submodule paths (relative to repo root) that setup initializes.

LINKS=(
  # glaze's pnpm workspace sees @repo/ai through this link
  "packages/ai|../.private/glaze-ai/packages/ai"
  # glaze-ai resolves @repo/{engine,workspace,shared,paint} back through the
  # superproject root (its committed @repo/* resolve via this back-link)
  ".private/glaze-ai/.private/glaze|../../.."
)

SUBMODULES=(
  ".private/glaze-ai"
)
