---
name: "server architecture"
description: "Architecture and API docs for server"
globs: "apps/server/**"
applyTo: "apps/server/**"
---

# server

glaze's backend (Fastify + TypeScript), part of the pnpm/Turborepo monorepo. This is the project's first server. Full design: `docs/superpowers/specs/2026-05-29-backend-platform-architecture-design.md`.

## Architecture (read this before adding code)

**Modular monolith — feature-based (vertical slices) + hexagonal (ports & adapters).** Fastify is the _delivery layer only_; business logic never imports it. Dependencies are wired with awilix at a composition root and resolved per-request via `@fastify/awilix`.

**Dependency rule** (enforced by `@repo/eslint-config/server` → `eslint-plugin-boundaries`; a violation fails lint):

```
domain  ←  application  ←  adapters  ←  main          (arrows = "may import")
                 ▲                ▲
               shared ───────────┘        platform ← adapters/main
```

- **`domain/`** — pure types, business rules, and **port interfaces**. May import only its own `domain` + `shared`. No framework, no infra, no other feature.
- **`application/`** — use-cases that orchestrate ports. Imports its own `domain` (+ `shared`).
- **`adapters/`** — `inbound/` (HTTP/oRPC, WS, worker → call use-cases) and `outbound/` (implement ports against Playwright/S3/DB/…). May import application + domain + platform + shared.
- **`platform/`** — framework/infra glue (Fastify, queue, db, object-storage). Imported only by adapters/main.
- **`shared/`** — cross-cutting (config, DI, observability, errors, events). Imports only `shared`.
- **`main/`** — the only place that knows all features + concrete adapters; builds the DI container and starts process entrypoints.

A feature **never** imports another feature's internals — cross-feature goes through shared contracts (`@repo/api-contracts`), the event bus, or DI-registered ports.

## Folder structure

```
src/
  main/                      # composition + process entrypoints (knows all features)
    compose.ts               # build awilix container, register feature modules
    router.ts                # assemble the NAMESPACED root oRPC router from feature routers
    api.ts                   # HTTP entrypoint (Fastify)        [realtime.ts / worker.ts / dev.ts to come]
  platform/                  # framework/infra glue (imported only by adapters/main)
    http/                    # Fastify factory + CORS + oRPC mount + error mapping
    realtime/ queue/ database/ object-storage/   # infra-glue slots: WS transport, job queue, db, object storage
  shared/                    # cross-cutting
    config/ di/ observability/ errors/ events/
  contracts/                 # oRPC + zod contracts for SERVER-PRIVATE features — the ones whose
                             # shape must not be published (see Contracts in Conventions)
    frontier-run/            # frontierRunContract + the payload schemas it speaks
  features/                  # one folder per vertical slice; each is hexagonal
    capture/                 # ✅ reference implementation — copy its shape for new features
      domain/{*.types.ts, *.errors.ts, ports/*.port.ts}
      application/*.usecase.ts
      adapters/{inbound/*.http.ts, outbound/*.adapter.ts}
      <name>.module.ts       # awilix registrations: port → adapter
    auth/ realtime/ documents/       # vertical slices, same hexagonal shape as capture (roles → Feature map below)
    ai/ assets/ exports/ comments/ billing/   # vertical slices, same hexagonal shape as capture (roles → Feature map below)
```

### How a feature is built (the chosen strategy)

Each feature is a hexagonal vertical slice with the same four parts — build a new one by copying `capture`'s shape:

- **`domain/`** — pure `*.types.ts`, `*.errors.ts`, and `ports/*.port.ts` interfaces. The ports ARE the contract the rest of the slice talks to; nothing here imports a framework, infra, or another feature.
- **`application/*.usecase.ts`** — use-cases that orchestrate the ports. Plain logic, no Fastify, no SDKs.
- **`adapters/`** — `inbound/` translates a transport (HTTP/oRPC, WS, worker) into a use-case call; `outbound/` implements a port against real infra (Playwright, S3, a DB, a provider API).
- **`<name>.module.ts`** — awilix `port → adapter` wiring, registered in `main/compose.ts`.

**Keep heavy infra behind the ports.** A port signature never names a vendor type, so a concrete adapter can drop in (or be swapped for tests / a different vendor) without touching `domain` or `application`:

- CRDT payloads cross a port as `Uint8Array` (`BinaryUpdate`), never raw Yjs types — Yjs is an adapter detail, so the document core can later be swapped for a server-authoritative model without rewriting consumers.
- Stripe / S3 / provider SDKs are imported ONLY inside their outbound adapter.
- Secrets are read through `SecretsProvider`, never `process.env` directly (see the BFF pattern below).

**Cross-feature seams go through ports, never source imports.** `realtime ↔ documents`, `exports ↔ documents`, billing entitlements — each meets via a DI-injected port (or a shared `@repo/api-contracts` contract / the event bus). A feature never reaches into another feature's internals.

**To bring a feature online:** register its `register<Name>Module` in `compose.ts`, add its router to the NAMESPACED root in `main/router.ts` (`{ capture: …, ai: buildAiRouter() }` → served at `/rpc/ai/*`; WS via a `platform/realtime/` transport), and author its request/response contract — in `@repo/api-contracts` if the public product calls the endpoint, otherwise in `src/contracts/<feature>/` (see **Contracts** under Conventions). Namespacing by feature is what lets the web app talk to the whole backend through ONE typed client off the full `apiContract` (`client.capture.…`, `client.ai.…`). Today `capture` is the live feature; the rest are scaffolded to exactly this shape, so wiring one up is registration, not redesign.

## Conventions

- **New feature:** mirror `features/capture/` — `domain` (types + ports), `application` (use-cases), `adapters/{inbound,outbound}`, a `<name>.module.ts` binding ports→adapters, registered in `main/compose.ts`. See **How a feature is built** above for the per-layer rules.
- **Tests:** ALL tests live in the package-root `__tests__/` (sibling to `src/`), with subfolders **mirroring the source tree** — the repo-wide convention (engine/web/workspace). Tests are the ONE thing not organized feature-by-feature in-place. Fixtures live alongside (`__tests__/.../fixtures/`). Test-first (TDD); `*.types.test.ts` are typecheck-only.
- **DI:** register dependencies in `<feature>.module.ts` (`port → adapter`), composed in `main/compose.ts`. Use-cases/services/adapters go in the container; pure helpers are imported directly. Per-request scope (auth context, request logger, trace id) flows via `@fastify/awilix` `req.diScope`.
- **Contracts:** request/response APIs are oRPC + zod (zero codegen on the TS path; `openapi.json` exported for non-TS consumers). **Two homes, chosen by consumer:** a contract the PUBLIC product calls goes in `@repo/api-contracts` so the web client is typed off it; a SERVER-PRIVATE contract goes in `src/contracts/<feature>/` — that package ships with the public repo, and a contract's procedures and payload schemas describe the feature's design (`src/contracts/frontier-run/` is the current example; publishing it would leak the frontier program's artifact kinds, outcome reasons and cost model). When unsure, start in `src/contracts/` — promoting it later is mechanical, un-publishing is not. A private contract's inbound adapter calls `implement(<feature>Contract)` directly instead of `implement(apiContract.<feature>)`. Either way the live transport is the oRPC RPC protocol at `/rpc/*` and feature routers are assembled NAMESPACED in `main/router.ts` (`{ capture: …, frontierRun: … }` → `/rpc/capture/*`, `/rpc/frontierRun/*`) — oRPC derives the wire path from the router KEY, not from where the contract lives.
- **CORS:** the web app is a different origin than the API, so `createServer` registers `@fastify/cors` with the env-driven `CORS_ORIGINS` (the web dev server in dev, the deployed web origin(s) in prod). Browser oRPC `fetch` calls fail without it.
- **Errors:** throw an `AppError` subclass (stable `code` + `httpStatus`); inbound adapters map it to `ORPCError` via the shared `withOrpcErrorMapping` (unary) / `withStreamErrorMapping` (SSE) wrappers in `platform/http/orpcError.ts` — ONE error boundary every router calls, so a new feature can't drift to a different shape. Domain never throws framework errors.
- **Config:** the environment is validated at boot via `@t3-oss/env-core` (`shared/config/env.ts`) — a server-only `createEnv` (no client vars, so secrets can't leak to a client bundle), `emptyStringAsUndefined`, fail-fast: a missing/invalid var throws `ConfigError` so the process never starts half-configured. The flat validated env is hand-mapped into a structured `AppConfig` (`capture` / `secrets` slices); `parseConfig(raw)` is the testable seam, `loadConfig()` the production entry. Same env tool as `apps/web` — one approach across the monorepo.
- **Security:** any feature that fetches a user-supplied URL/headless-renders MUST go through the capture SSRF model (structural `assertSafeUrl` + DNS `resolveAndAssertPublicHost` + per-request interception). Provider secrets are read server-side from validated config only — see **Secrets & the BFF proxy pattern** below.

### Secrets & the BFF proxy pattern

Every secret/API key lives in **server config only**, read through the `SecretsProvider` seam (`shared/secrets/`). The client **never** holds a key — no `VITE_`/frontend exposure, ever.

- **`SecretsProvider`** (`shared/secrets/secrets.port.ts`): a source-agnostic accessor — `get(name)` → `string | undefined`, `require(name)` → `string` (throws `ConfigError` naming the missing secret). Consumers reference `SecretName` symbols, never raw `process.env`. Registered in `main/compose.ts` as `secretsProvider`.
- **Source is swappable:** env-backed today (`createEnvSecretsProvider`, mapping validated `AppConfig`); a secrets-manager adapter (Vault / AWS-SM) drops in for prod by registering a different `SecretsProvider` — **consumers don't change**.
- **To USE a secret (BFF proxy):** build (or extend) a feature whose **outbound adapter** reads the key via `SecretsProvider`, exposed behind an **inbound endpoint** the client calls. The client receives the RESULT, never the key. Validate/sanitize input, require auth before proxying, and keep secrets out of logs and responses.
- **Reference (first consumer):** the `ai` feature — its outbound adapter will `require('ANTHROPIC_API_KEY' / 'OPENAI_API_KEY' / 'GOOGLE_API_KEY' / 'MOONSHOT_API_KEY', all OPTIONAL)` through `SecretsProvider` and hold them server-side behind `/rpc/ai/*`; the client receives only the completion, never the key. (`capture` needs NO secret — it renders with a LOCAL headless Chromium, see the Feature map.)
- **Logging:** structured pino — one root logger with per-request + per-module children, redaction, and live level control. See **Logging** below.

## Feature map (target)

| Feature                               | Role                                                                                                                                                                                                           |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `capture` ✅                          | render a URL/HTML in a LOCAL headless browser (Playwright/Chromium, self-hosted — no managed service/key) → normalized `WebImportLayerTree` (SSRF-hardened). A standalone capability — any consumer can use it |
| `documents`                           | document lifecycle, persistence, snapshots, versioning, validation                                                                                                                                             |
| `realtime`                            | rooms, presence, connection auth, broadcast, reconnect (neutral transport)                                                                                                                                     |
| `ai`                                  | secure provider proxy + assistant                                                                                                                                                                              |
| `assets`                              | image/file storage                                                                                                                                                                                             |
| `plugin-network`                      | hosted plugin HTTP broker with digest-bound tokens, DNS/IP validation, nonce replay protection, and a server-authoritative grant port; implemented but intentionally not registered or mounted yet             |
| `exports` `auth` `comments` `billing` | later                                                                                                                                                                                                          |

**Document-layer decomposition (target, realized incrementally):** `document-model` (neutral types/commands) ← `document-runtime` (port: applyCommand/applyUpdate/snapshot) ← `document-yjs` (Yjs adapter) + `document-protocol` (persisted/sync formats, versions, migrations). Yjs is the document core _behind ports_, so it can later be swapped for a custom server-authoritative model without rewriting consumers.

## Logging

Structured pino, built for scale. The shape:

- **One root logger per process** (`shared/observability/logger.ts` → `createRootLogger({ service, config })`). Everything is a child of it, so config lives in one place: level, `base: { service, env }` (each entrypoint — `api` / future `realtime` / `worker` — sets its own `service`), `redact` of credential-shaped fields, the `err` serializer. Prod writes NDJSON to stdout (async SonicBoom; the platform ships it to the aggregator); dev routes through `pino-pretty`. It is a vanilla pino instance, so `@opentelemetry/instrumentation-pino` can add `trace_id` / `span_id` later with no code change.
- **Fastify shares that instance** (`loggerInstance`, `platform/http/server.ts`) and spawns a per-request child carrying `reqId`; the `onRequest` hook registers it into the request DI scope as `logger`, so any scoped resolution logs with request context.
- **Per-module children** (`shared/observability/loggerRegistry.ts`). A feature wraps its request `logger` with `loggerRegistry.child(logger, '<module>')` so its lines carry `module` (+ `reqId`) at the module's level — see `capture.module.ts`. `forModule(name)` gives a long-lived module child for non-request work.
- **Levels.** `LOG_LEVEL` (env) is the global default every module inherits — an OPTIONAL override; unset, it's derived from `NODE_ENV` (`debug` dev/test, `info` prod), and an explicit value wins everywhere (incl. prod, for incident debugging without a redeploy). Per-module baselines are code — `MODULE_LOG_LEVELS` (`shared/observability/moduleLogLevels.ts`), empty by default. Live tuning without a redeploy: **SIGUSR2** cycles the global level (`info → debug → trace`); per-module-at-runtime is `LoggerRegistry.setLevel(level, module)`, the seam a future authed admin endpoint calls.
- **Shutdown.** SIGTERM / SIGINT drain Fastify, then flush the async log buffer before exit (`main/lifecycle.ts`) — a rolling deploy doesn't lose the last lines.
- **Rules.** Structured calls (`logger.info({ field }, 'msg')` — object first), never string concatenation. No `console.*` in features.

## Scripts

The package is named `server` (an app, unscoped like `web` / `native` — not `@repo/*`), so run a package script directly with `pnpm --filter server <script>`, or use the root shortcut.

| Direct (`pnpm --filter server …`) | Root shortcut                                 | What                                         |
| --------------------------------- | --------------------------------------------- | -------------------------------------------- |
| `dev`                             | `pnpm server:dev`                             | run the server with `tsx watch`              |
| `build` / `start`                 | `pnpm server:build` / `pnpm server:start`     | compile with `tsc` / run the compiled output |
| `test` / `test:watch`             | `pnpm server:test` / `pnpm server:test:watch` | Vitest (single run / watch)                  |
| `lint`                            | `pnpm server:lint`                            | ESLint (fails on any warning)                |
| `check-types`                     | `pnpm server:check-types`                     | `tsc --noEmit`                               |
| `export:openapi`                  | `pnpm server:export:openapi`                  | emit `openapi.json` from the oRPC contracts  |

`pnpm web:dev` starts the server **alongside** the web app (both run in parallel). To run the app without the backend, use `pnpm web:dev:only`.
