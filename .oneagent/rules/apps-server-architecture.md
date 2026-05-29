---
name: "@repo/server architecture"
description: "Architecture and API docs for @repo/server"
globs: "apps/server/**"
applyTo: "apps/server/**"
---

# @repo/server

glaze's backend (Fastify + TypeScript) — part of the pnpm/Turborepo monorepo. This is the project's first server.

**Architecture:** hexagonal, feature-based. Business logic lives in `src/features/<name>/{domain,application,adapters}`; Fastify is the HTTP delivery layer only; dependencies are wired with awilix at a composition root (`src/main`). Request/response contracts are oRPC (`@repo/api-contracts`). The web-capture feature renders URLs in a managed headless browser behind the `browser-capture` port. Full design: `docs/superpowers/specs/2026-05-29-backend-platform-architecture-design.md`.

## Scripts (run via `pnpm --filter @repo/server <script>`)

- `dev` — run the server with `tsx watch`
- `build` / `start` — compile with `tsc` / run the compiled output
- `test` — Vitest
- `lint` — ESLint (fails on any warning)
- `check-types` — `tsc --noEmit`
- `build:extractor` — bundle the in-page capture extractor
- `export:openapi` — emit `openapi.json` from the oRPC contracts
