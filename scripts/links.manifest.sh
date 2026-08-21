#!/usr/bin/env bash
# Single source of truth for the working-tree symlinks + submodules that wire
# external repos into crystal. Sourced by ensure-links.sh and setup-submodules.sh.
#
# Adding a new submodule/symlink = add a data line here. No logic changes.
#
# LINKS entries: "<link path, relative to repo root>|<symlink target, relative to the link's dir>"
# SUBMODULES:    submodule paths (relative to repo root) that setup initializes.

LINKS=(
  # crystal's pnpm workspace sees @repo/ai through this link
  "packages/ai|../.private/crystal-ai/packages/ai"
  # …and @repo/ai-mcp, which serves the render agent's tools over MCP to an
  # external coding-agent CLI (the ACP path)
  "packages/ai-mcp|../.private/crystal-ai/packages/ai-mcp"
  # pnpm creates package-local dependency links relative to the logical
  # packages/ai workspace path. Mirror the root node_modules into the physical
  # submodule path so those links resolve after traversing the workspace symlink.
  ".private/crystal-ai/node_modules|../../node_modules"
  # crystal-ai resolves @repo/{engine,workspace,shared,paint} back through the
  # superproject root (its committed @repo/* resolve via this back-link)
  ".private/crystal-ai/.private/crystal|../../.."

  # crystal's pnpm workspace sees the server through this link
  "apps/server|../.private/crystal-server/apps/server"
  # mirror root node_modules into the physical submodule path so pnpm's
  # package-local links resolve after traversing the workspace symlink
  ".private/crystal-server/node_modules|../../node_modules"
  # crystal-server resolves @repo/{api-contracts,shared} + @crystal/plugin-runtime
  # back through the superproject root
  ".private/crystal-server/.private/crystal|../../.."
)

SUBMODULES=(
  ".private/crystal-ai"
  ".private/crystal-server"
)
