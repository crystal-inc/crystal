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

Workspace previews are a renderer capability, so they follow the same ownership rule. Baking a card means rendering a SECOND document offscreen, and this application drives a single Metal `RenderHost` that owns the live scene mirror — it has no offscreen host to bake into yet, so it reports the capability absent rather than loading a browser renderer inside the webview. Previews generated elsewhere still load and display. Render-core already exposes `Msg::ExportRegion`, so filling the gap is a native offscreen host plus a Tauri command, not a protocol change.

## Resolver and native targets

The Tauri resolver uses `.tauri` before the shared implementation for both macOS and iOS:

```text
feature.tauri.tsx → feature.tsx
```

The JavaScript frontend has one Vite config and one application TypeScript config. macOS and iOS use the same Tauri frontend; the Tauri CLI and Rust target select the operating system. JavaScript does not carry an OS identity, platform environment variable, or runtime detector.

For the same product capability, keep the product shared and inject the platform adapter through `ClientHost`. If host behavior or presentation differs, use `.web` and `.tauri`. OS-specific native integration belongs under `src-tauri/`.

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
