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
  # …and @repo/ai-mcp, which serves the render agent's tools over MCP to an
  # external coding-agent CLI (the ACP path)
  "packages/ai-mcp|../.private/glaze-ai/packages/ai-mcp"
  # pnpm creates package-local dependency links relative to the logical
  # packages/ai workspace path. Mirror the root node_modules into the physical
  # submodule path so those links resolve after traversing the workspace symlink.
  ".private/glaze-ai/node_modules|../../node_modules"
  # glaze-ai resolves @repo/{engine,workspace,shared,paint} back through the
  # superproject root (its committed @repo/* resolve via this back-link)
  ".private/glaze-ai/.private/glaze|../../.."

  # glaze's pnpm workspace sees the server through this link
  "apps/server|../.private/glaze-server/apps/server"
  # mirror root node_modules into the physical submodule path so pnpm's
  # package-local links resolve after traversing the workspace symlink
  ".private/glaze-server/node_modules|../../node_modules"
  # glaze-server resolves @repo/{api-contracts,shared} + @glaze/plugin-runtime
  # back through the superproject root
  ".private/glaze-server/.private/glaze|../../.."
)

SUBMODULES=(
  ".private/glaze-ai"
  ".private/glaze-server"
)
