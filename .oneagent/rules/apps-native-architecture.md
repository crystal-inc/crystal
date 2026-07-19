---
name: "native architecture"
description: "Architecture and API docs for native"
globs: "apps/native/**"
applyTo: "apps/native/**"
---

# apps/native

The independent Tauri composition root for Glaze on macOS and iOS. It installs the native `ClientHost` before rendering the shared `@repo/product` `ProductApp`.

## Ownership

`src/host/createNativeHost.ts` owns Tauri navigation/history, native file saves, native renderer transport, and viewport policy. All `@tauri-apps/*` JavaScript dependencies and imports belong to this application, never to the shared product or web app.

`src-tauri/` is the native Rust application. It owns Tauri commands, native renderer integration, plugin services, and Apple-specific integration. It is built and run by the Tauri CLI; it is not a shared package.

## Resolver and build modes

The Tauri resolver uses `.tauri` before the shared implementation for both macOS and iOS:

```text
feature.tauri.tsx → feature.tsx
```

The explicit CLI build modes are:

```text
tauri-macos
tauri-ios
```

There is no platform environment variable and no runtime detection. For the same product capability, keep the product shared and inject the platform adapter through `ClientHost`.

## Commands

From the repository root:

```bash
pnpm native:dev
pnpm native:ios
pnpm native:build:macos
pnpm native:build:ios
```

Endpoint commands:

```bash
pnpm --filter native dev:macos
pnpm --filter native dev:ios
pnpm --filter native dev:native
pnpm --filter native dev:ios:tauri
pnpm --filter native build:macos
pnpm --filter native build:ios
pnpm --filter native test:macos
pnpm --filter native test:ios
pnpm --filter native check-types:macos
pnpm --filter native check-types:ios
```
