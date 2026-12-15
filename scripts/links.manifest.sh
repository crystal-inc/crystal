#!/usr/bin/env bash
# Single source of truth for the working-tree symlinks + submodules that wire
# workspace dependencies and canonical agent instructions into crystal.
# Sourced by ensure-links.sh and setup-submodules.sh.
#
# Adding a new submodule/symlink = add a data line here. No logic changes.
#
# LINKS entries: "<link path, relative to repo root>|<symlink target, relative to the link's dir>"
# SUBMODULES:    submodule paths (relative to repo root) that setup initializes.

LINKS=(
  # Codex reads the same canonical instructions as the other configured agents.
  "AGENTS.md|.oneagent/instructions.md"
  # crystal's pnpm workspace sees the server through this link
  "apps/server|../.private/crystal-server/apps/server"
  # mirror root node_modules into the physical submodule path so pnpm's
  # package-local links resolve after traversing the workspace symlink
  ".private/crystal-server/node_modules|../../node_modules"
  # crystal-server reaches crystal (its apps/mcp and packages/* links, prepare:wasm)
  # through this path: a plain symlink to the enclosing checkout, ignored there
  ".private/crystal-server/.private/crystal|../../.."
)

SUBMODULES=(
  ".private/crystal-server"
)
