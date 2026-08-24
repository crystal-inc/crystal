---
name: "native architecture"
description: "Architecture and API docs for native"
globs: "apps/native/**"
applyTo: "apps/native/**"
---

# apps/native

The independent Tauri composition root for Crystal on macOS and iOS. It installs the native `ClientHost` before rendering the shared `@repo/product` `ProductApp`.

## Ownership

`src/host/createNativeHost.ts` owns Tauri navigation/history, native file saves, native renderer transport, and viewport policy. All `@tauri-apps/*` JavaScript dependencies and imports belong to this application, never to the shared product or web app.

`src-tauri/` is the native Rust application. It owns Tauri commands, native renderer integration, plugin services, and Apple-specific integration. It is built and run by the Tauri CLI; it is not a shared package.

Workspace previews are the exception that proves where the rule stops. The ownership rule covers the renderer that draws ON SCREEN; the preview renderer deliberately allocates its own detached canvas, so it never touches that surface. This application therefore bakes previews through the same WebGL/WASM offscreen renderer as the browser — its build already prepares that artifact (`prepare:wasm`).

The cost is a second renderer resident alongside Metal while previews are being baked. The fix for that is to bake the OPEN document through the `RenderHost` this application already drives — `Msg::ExportRegion` exists for exactly that — not to leave the application without previews.

## Resolver and native targets

The Tauri resolver uses `.tauri` before the shared implementation for both macOS and iOS:

```text
feature.tauri.tsx → feature.tsx
```

The JavaScript frontend has one Vite config and one application TypeScript config. macOS and iOS use the same Tauri frontend; the Tauri CLI and Rust target select the operating system. JavaScript never DERIVES an OS identity — no platform environment variable, no build flag, and no `navigator` / user-agent detector. iPadOS reports itself as a Mac in desktop mode, so anything derived here would hand an iPad every decision meant for macOS.

Because the two Apple platforms share this frontend, `.tauri` resolution cannot separate them, and a few capabilities genuinely differ between them — iOS reclaims a background socket, so the canvas-sync `localBridge` cannot live there. Those are decided by ASKING the shell: `readHostPlatform()` invokes the Rust `host_platform` command, whose compile-time `cfg` is the only authority. The answer is used at the composition root, where the host is built, so a capability iOS cannot support is simply absent from its `ClientHost` rather than checked again at each use site.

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
