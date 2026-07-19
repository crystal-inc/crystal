# Client Platform Architecture

Status: accepted
Date: 2026-07-19

## Shape

Glaze is one product with profiles, workspaces, onboarding, settings, navigation, and an editor. It has separate deployable applications:

```text
apps/
  web/                       browser endpoint
  native/                    Tauri endpoint
    src-tauri/               Tauri/Rust application
  server/                    remote Fastify/oRPC endpoint

packages/
  client/
    product/                 shared product
    ui-kit/                  shared presentation primitives
  server/
  plugins/
  tooling/
  engine/
  workspace/
  paint/
  renderer/
  render-core/
  shared/
  ai/
```

`client`, `server`, `plugins`, and `tooling` are organizational directories, not packages. They do not own a `package.json`.

## Composition boundary

`packages/client/product` owns the shareable client product: profiles, workspaces, editor, settings, onboarding, product navigation, feature composition, and product state. `packages/client/ui-kit` owns reusable visual primitives rather than product flows.

Each client application is an independent composition root. It installs a `ClientHost` before rendering `ProductApp`:

```text
ProductApp
  └─ ClientHost
       ├─ navigation
       ├─ files
       ├─ renderer
       └─ configureViewport
```

`apps/web` supplies browser navigation, file-save, WASM renderer, and viewport adapters. `apps/native` supplies Tauri navigation/history, native file-save, native renderer transport, and viewport adapters. A host contract is preferred when the product meaning is shared; a host module is preferred when the behavior or presentation itself differs.

## Dependency ownership

Endpoint-only dependencies belong to the endpoint:

- Tauri JavaScript packages and imports are owned by `apps/native`.
- Browser-only integrations are owned by `apps/web`.
- Server-only integrations are owned by `apps/server` or a server package.
- Shared client packages contain only dependencies valid for every consuming client.

Shared code never uses `isTauri`, `__TAURI__`, or similar runtime guards to hide an invalid import. Dependency isolation is a build-graph property, not a branch condition. Tauri-specific Rust remains in `apps/native/src-tauri`.

## Host modules

Platform variation is available throughout client-side packages. The resolver selects implementations deterministically:

| Selected host | Resolution order |
| --- | --- |
| web | `.web` → shared |
| Tauri macOS | `.tauri` → shared |
| Tauri iOS | `.tauri` → shared |

For example, a navigation module may provide:

```text
navigation.tsx
navigation.web.tsx
navigation.tauri.tsx
```

The application composition root selects the host: `apps/web` has the fixed web target and `apps/native` has the fixed Tauri target. The resolver does not depend on a platform environment variable or runtime detection. The native JavaScript frontend is shared by macOS and iOS; the Tauri CLI and Rust compilation target select the operating system. Other filenames are ordinary source files.

## Endpoint commands

```bash
pnpm web:dev
pnpm web:dev:only
pnpm native:dev
pnpm native:ios
pnpm native:build:macos
pnpm native:build:ios
pnpm server:dev
```

The native package exposes the concrete `dev:macos`, `dev:ios`, `build:macos`, `build:ios`, `test:macos`, `test:ios`, `check-types:macos`, and `check-types:ios` commands. Its development tasks prepare render-core WASM before Vite or Tauri starts.

## Boundary rules

- Applications compose packages; packages do not import application state.
- Product code is shared by default; `.web` and `.tauri` are host-specific overrides.
- Endpoint hosts own native/browser effects and platform-only dependencies.
- Native menus, window behavior, deep links, history binding, gestures, and platform presentation may differ without forking the product.
- Profiles, workspace selection, settings, and onboarding can remain shared or use a host-specific module.
