# @repo/server

glaze's backend (Fastify + TypeScript), part of the pnpm/Turborepo monorepo. This is the project's first server. Full design: `docs/superpowers/specs/2026-05-29-backend-platform-architecture-design.md`.

## Architecture (read this before adding code)

**Modular monolith — feature-based (vertical slices) + hexagonal (ports & adapters).** Fastify is the *delivery layer only*; business logic never imports it. Dependencies are wired with awilix at a composition root and resolved per-request via `@fastify/awilix`.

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
    api.ts                   # HTTP entrypoint (Fastify)        [realtime.ts / worker.ts / dev.ts to come]
  platform/                  # framework/infra glue (imported only by adapters/main)
    http/                    # Fastify factory + oRPC mount + error mapping
    realtime/ queue/ database/ object-storage/   # scaffolded slots for upcoming infra
  shared/                    # cross-cutting
    config/ di/ observability/ errors/ events/
  features/                  # one folder per vertical slice; each is hexagonal
    capture/                 # ✅ reference implementation — copy its shape for new features
      domain/{*.types.ts, *.errors.ts, ports/*.port.ts}
      application/*.usecase.ts
      adapters/{inbound/*.http.ts, outbound/*.adapter.ts}
      <name>.module.ts       # awilix registrations: port → adapter
    auth/ realtime/ documents/       # ✅ scaffolded skeletons — ports + types + inert stubs (NOT wired)
    ai/ assets/ exports/ comments/ billing/   # ✅ scaffolded skeletons — ports + types + inert stubs (NOT wired)
    web-import/                      # placeholder — orchestrates capture→convert→insert (client half is in apps/web)
```

> Every feature except `capture` is an **INERT SKELETON**: the full hexagonal shape (domain `ports/*.port.ts` + `*.types.ts` + `*.errors.ts`, application `*.usecase.ts` stubs, adapter stubs, `<name>.module.ts` wiring ports→adapters), with every method throwing `'<name>: not implemented'` and **NONE registered in `main/compose.ts`** — the server boots on `capture` alone. Flip one on: call its `register<Name>Module` in `compose.ts`, mount its router/WS in `api.ts` (+ `platform/realtime/` for WS), and author its contract in `@repo/api-contracts`. The skeletons keep heavy infra OUT of the ports — Yjs/binary CRDT payloads are `Uint8Array` (`BinaryUpdate`), Stripe/S3/provider SDKs live only in adapter doc-comments, and secrets flow through `SecretsProvider` — so a real adapter drops in behind the existing port without touching domain/application. Cross-feature seams (realtime↔documents, exports↔documents, billing entitlements) meet only via DI-injected ports, never source imports.

## Conventions

- **New feature:** mirror `features/capture/` — `domain` (types + ports), `application` (use-cases), `adapters/{inbound,outbound}`, a `<name>.module.ts` binding ports→adapters, registered in `main/compose.ts`. The hexagonal skeleton is pre-scaffolded for `web-import` / `documents` / `realtime`.
- **Tests:** ALL tests live in the package-root `__tests__/` (sibling to `src/`), with subfolders **mirroring the source tree** — the repo-wide convention (engine/web/workspace). Tests are the ONE thing not organized feature-by-feature in-place. Fixtures live alongside (`__tests__/.../fixtures/`). Test-first (TDD); `*.types.test.ts` are typecheck-only.
- **DI:** register dependencies in `<feature>.module.ts` (`port → adapter`), composed in `main/compose.ts`. Use-cases/services/adapters go in the container; pure helpers are imported directly. Per-request scope (auth context, request logger, trace id) flows via `@fastify/awilix` `req.diScope`.
- **Contracts:** request/response APIs are oRPC + zod in `@repo/api-contracts` (zero codegen on the TS path; `openapi.json` exported for non-TS consumers). The live transport is the oRPC RPC protocol at `/rpc/*`.
- **Errors:** throw an `AppError` subclass (stable `code` + `httpStatus`); inbound adapters map it to `ORPCError` via the shared `withOrpcErrorMapping` (unary) / `withStreamErrorMapping` (SSE) wrappers in `platform/http/orpcError.ts` — ONE error boundary every router calls, so a new feature can't drift to a different shape. Domain never throws framework errors.
- **Config:** the environment is validated at boot via `@t3-oss/env-core` (`shared/config/env.ts`) — a server-only `createEnv` (no client vars, so secrets can't leak to a client bundle), `emptyStringAsUndefined`, fail-fast: a missing/invalid var throws `ConfigError` so the process never starts half-configured. The flat validated env is hand-mapped into a structured `AppConfig` (`capture` / `secrets` slices); `parseConfig(raw)` is the testable seam, `loadConfig()` the production entry. Same env tool as `apps/web` — one approach across the monorepo.
- **Security:** any feature that fetches a user-supplied URL/headless-renders MUST go through the capture SSRF model (structural `assertSafeUrl` + DNS `resolveAndAssertPublicHost` + per-request interception). Provider secrets are read server-side from validated config only — see **Secrets & the BFF proxy pattern** below.

### Secrets & the BFF proxy pattern

Every secret/API key lives in **server config only**, read through the `SecretsProvider` seam (`shared/secrets/`). The client **never** holds a key — no `VITE_`/frontend exposure, ever.

- **`SecretsProvider`** (`shared/secrets/secrets.port.ts`): a source-agnostic accessor — `get(name)` → `string | undefined`, `require(name)` → `string` (throws `ConfigError` naming the missing secret). Consumers reference `SecretName` symbols, never raw `process.env`. Registered in `main/compose.ts` as `secretsProvider`.
- **Source is swappable:** env-backed today (`createEnvSecretsProvider`, mapping validated `AppConfig`); a secrets-manager adapter (Vault / AWS-SM) drops in for prod by registering a different `SecretsProvider` — **consumers don't change**.
- **To USE a secret (BFF proxy):** build (or extend) a feature whose **outbound adapter** reads the key via `SecretsProvider`, exposed behind an **inbound endpoint** the client calls. The client receives the RESULT, never the key. Validate/sanitize input, require auth before proxying, and keep secrets out of logs and responses.
- **Reference:** `capture` is the exemplar — it resolves its Browserbase creds via `SecretsProvider` (`require('BROWSERBASE_API_KEY' / 'BROWSERBASE_PROJECT_ID')`, never `config.capture` directly) and holds them server-side behind `/rpc/renderWebLayers`; the client never sees them. The `ai` feature (provider tokens — `ANTHROPIC`/`OPENAI`/`GOOGLE`/`MOONSHOT`, all OPTIONAL config) will follow the same shape when built.
- **Logging:** structured pino via DI (`req.log` per request). No `console.*` in features.

## Feature map (target)

| Feature | Role |
|---|---|
| `capture` ✅ | render a URL/HTML in a managed headless browser → normalized `WebImportLayerTree` (SSRF-hardened) |
| `web-import` | orchestrate capture → convert → insert (the product flow on top of `capture`) |
| `documents` | document lifecycle, persistence, snapshots, versioning, validation |
| `realtime` | rooms, presence, connection auth, broadcast, reconnect (neutral transport) |
| `ai` | secure provider proxy + assistant |
| `assets` | image/file storage |
| `exports` `auth` `comments` `billing` | later |

**Document-layer decomposition (target, realized incrementally):** `document-model` (neutral types/commands) ← `document-runtime` (port: applyCommand/applyUpdate/snapshot) ← `document-yjs` (Yjs adapter) + `document-protocol` (persisted/sync formats, versions, migrations). Yjs is the document core *behind ports*, so it can later be swapped for a custom server-authoritative model without rewriting consumers.

## Scripts (run via `pnpm --filter @repo/server <script>`)

- `dev` — run the server with `tsx watch`
- `build` / `start` — compile with `tsc` / run the compiled output
- `test` — Vitest
- `lint` — ESLint (fails on any warning)
- `check-types` — `tsc --noEmit`
- `export:openapi` — emit `openapi.json` from the oRPC contracts
