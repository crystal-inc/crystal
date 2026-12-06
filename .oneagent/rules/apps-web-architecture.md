---
name: "web architecture"
description: "Architecture and API docs for web"
globs: "apps/web/**"
applyTo: "apps/web/**"
paths:
  - "apps/web/**"
---

# apps/web

The browser composition root for Crystal. It installs the browser `ClientHost` and renders the shared `@repo/product` `ProductApp`.

## Ownership

`apps/web/src/host/createWebHost.ts` owns browser navigation, browser file-save behavior, the WASM renderer choice, and browser viewport policy. Browser-only dependencies belong here. It does not import Tauri packages, and product code does not use runtime host detection to select a browser implementation.

The source alias `@` points to `packages/client/product/src`; application code is intentionally limited to endpoint composition and adapters.

## Platform modules

Web resolution is configured with the explicit web target and uses:

```text
feature.web.tsx → feature.tsx
```

Use a web suffix only when the browser needs a distinct implementation. Shared product code remains the default.

## Commands

From the repository root:

```bash
pnpm web:dev          # web and server
pnpm web:dev:only     # Vite only
pnpm web:test
pnpm --filter web test:watch
pnpm web:check-types
pnpm --filter web lint
pnpm --filter web build
pnpm --filter web test:e2e
```

`predev`, `prebuild`, `pretest`, and `precheck-types` ensure workspace links before resolving the graph.
