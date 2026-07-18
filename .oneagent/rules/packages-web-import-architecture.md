---
name: "@repo/web-import architecture"
description: "Architecture and API docs for @repo/web-import"
globs: "packages/web-import/**"
applyTo: "packages/web-import/**"
---

# @repo/web-import

Framework-neutral conversion of captured web layer trees into engine-native nodes.

## Responsibilities

- Convert `WebImportLayerTree` payloads from `@repo/api-contracts` into flat,
  parent-before-child `BaseNode` arrays.
- Preserve supported transforms, paint, effects, editable text, images, and SVG
  vector subtrees while reporting fidelity warnings.
- Report the native node IDs materialized for each source layer path, including
  one-to-many SVG expansion.
- Keep traversal and native ID allocation deterministic through injected host
  capabilities.

## Boundaries

This package may depend on `@repo/api-contracts`, `@repo/engine`, and
`@repo/paint`. It must not import React, Zustand, renderer packages, app aliases,
AI packages, network clients, or app-specific font and ID services.

The host supplies native node IDs and font-family resolution through
`ConvertWebLayersOptions`. `apps/web` owns the adapter that connects those ports
to its ID generator and available-font resolver. Source-layer conversion errors
remain partial-fidelity warnings, while host capability failures reject the
conversion as `WebImportHostError` at every tree depth.

## Public API

Import conversion APIs from `@repo/web-import`. The package root is the only
supported public entry point.

## Verification

Run `pnpm --filter @repo/web-import test` and
`pnpm --filter @repo/web-import check-types`.
