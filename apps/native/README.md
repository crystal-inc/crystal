# apps/native

The independent Tauri v2 composition root for Glaze on macOS and iPadOS. It
installs a typed `ClientHost`, renders the shared `@repo/product`, and owns every
Tauri JavaScript and Rust integration. The browser composition root is a
separate application in `apps/web`.

## Runtime architecture

```text
packages/client/product
  shared profiles, workspaces, editor, settings, onboarding, navigation
                 │ ClientHost contract
                 ▼
apps/native/src
  Tauri files, webview history, viewport policy, native renderer transport
                 │ invoke from @tauri-apps/api/core
                 ▼
apps/native/src-tauri
  render commands, plugin services, Apple layer integration
                 │
                 ▼
@repo/render-core RenderHost
  Skia / Ganesh / Metal → CAMetalLayer
```

The native entry installs its host before React renders. Target identity comes
from the explicit Vite mode and matching TypeScript module suffix order; it is
never inferred from globals or environment variables.

## Source layout

```text
apps/native/
├── src/                         Tauri composition root and host adapters
├── __tests__/host/              native host and IPC transport tests
├── vite.config.ts               explicit tauri-<os> mode mapping
├── tsconfig.{macos,ios}.json    deterministic target resolution
├── dist/                        independent native frontend output
└── src-tauri/                   standalone Rust/Tauri application
```

The Rust workspace is pinned to Rust 1.96.0. It owns the render command
adapters, filesystem-backed plugin catalog, permissioned network broker, and
Apple-specific Metal layer integration. macOS uses AppKit and the bundled XPC
plugin host; iPadOS uses UIKit.

## Development and builds

From the repository root:

```bash
pnpm native:dev
pnpm native:ios
pnpm native:build:macos
pnpm native:build:ios
```

Or run endpoint tasks directly:

```bash
pnpm --filter native dev:macos
pnpm --filter native dev:native
pnpm --filter native dev:ios
pnpm --filter native dev:ios:tauri
```

Tauri loads `apps/native/dist` in production and the Vite server at
`http://127.0.0.1:5174` in development.

## Verification

```bash
pnpm --filter native test:macos
pnpm --filter native check-types:macos
pnpm --filter native build:macos
pnpm --filter native test:ios
pnpm --filter native check-types:ios
pnpm --filter native build:ios
cd apps/native/src-tauri
cargo test
cargo clippy --all-targets -- -D warnings
```

Native rendering, webview transparency, touch behavior, display-density
changes, prolonged GPU use, and physical-device memory pressure still require
interactive checks on the target platform.

## House rules

- Keep shared product behavior in `packages/client/product`.
- Keep all Tauri JavaScript imports and dependencies in this application.
- Inject `invoke` into the renderer transport from this composition root.
- Keep Core Animation access on the main thread and Metal drawing on the render
  thread.
- Keep plugin authority behind explicit commands and permission checks.
