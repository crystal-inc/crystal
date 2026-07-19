# Glaze

Glaze is a pnpm/Turborepo monorepo for a design product with profiles, workspaces, onboarding, settings, navigation, and an editor. It has independent web, native Tauri, and server applications.

## Client architecture

```text
apps/web ──────── browser-only ClientHost ────────┐
                                                   │
packages/client/product ─ shared product + contracts
                                                   │
apps/native ───── Tauri-only ClientHost ──────────┘
       └─ src-tauri/ Rust commands and Apple integration
```

`packages/client/product` contains the shared product, including profiles, workspaces, editor, settings, onboarding, navigation, product state, and shared features. `packages/client/ui-kit` contains reusable presentation primitives. Each endpoint is an independent composition root: it installs a `ClientHost` before rendering `ProductApp`.

`ClientHost` is the platform-neutral boundary for navigation, file saves, renderer transport, and viewport policy. `apps/web` supplies browser adapters; `apps/native` supplies Tauri adapters. This keeps Tauri JavaScript dependencies and imports in `apps/native`, while product code stays free of runtime platform detection such as `isTauri` or `__TAURI__`.

Platform-specific behavior can live beside its shared implementation. Resolver precedence is explicit:

| Target | Resolution order |
| --- | --- |
| web | `.web` → shared |
| Tauri macOS | `.tauri.macos` → `.macos` → `.tauri` → `.native` → shared |
| Tauri iOS | `.tauri.ios` → `.ios` → `.tauri` → `.native` → shared |

The suffix applies to client-side packages, not just the product package. The target is chosen by an explicit Vite CLI mode, never by a platform environment variable or runtime guess. See the [architecture decision](docs/plans/2026-07-19-client-platform-architecture-design.md).

## Applications

| Application | Responsibility |
| --- | --- |
| [apps/web](apps/web/README.md) | Browser composition root and browser-only host adapters. |
| [apps/native](apps/native/README.md) | Tauri composition root for macOS, iOS, and future Tauri targets. |
| [apps/server](apps/server/README.md) | Independently deployed Fastify/oRPC server. |

## Development

```bash
corepack enable
pnpm setup:submodules --bootstrap

pnpm web:dev
pnpm native:dev
pnpm native:ios
pnpm server:dev

pnpm build
pnpm test
pnpm check-types
pnpm lint
```

Focused endpoint commands are available through their own manifests; for example `pnpm --filter native build:macos` and `pnpm --filter web test`.

## Key packages

| Package | Responsibility |
| --- | --- |
| [@repo/product](packages/client/product) | Shared client product and host contracts. |
| [@repo/ui-kit](packages/client/ui-kit/README.md) | Shared visual primitives. |
| [@repo/engine](packages/engine/README.md) | Scene-graph and domain operations. |
| [@repo/workspace](packages/workspace/README.md) | Workspace document, persistence, and undo. |
| [@repo/renderer](packages/renderer/README.md) | Canvas interactions and render-core orchestration. |
| [@repo/render-core](packages/render-core/README.md) | Rust/Skia render core. |

## Rules

- Applications compose packages; packages do not import an application.
- Platform-only dependencies belong to their endpoint application.
- Use `ClientHost` for equivalent capabilities; use a suffix for genuinely different platform behavior or presentation.
- Keep Rust specific to the Tauri app under `apps/native/src-tauri`.
