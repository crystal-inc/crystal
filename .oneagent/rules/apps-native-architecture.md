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

`pnpm native:dev` derives a persistent macOS development profile from the
current Git worktree. The checked-in `com.crystal.design` identity remains the
release identity; each dev worktree receives
`com.crystal.design.dev.w<digest>` so its IndexedDB, localStorage, and Tauri
application data cannot overlap another worktree or the normal Crystal profile.
Native E2E builds reuse that exact worktree profile, while their WebView remains
incognito. The single `native` lifecycle script selects `dev`, `e2e`, or
`release`; use the package commands instead of invoking Cargo/Tauri directly.

### Previewing a native worktree

Before launching or selecting a desktop preview, identify the worktree's
running app and frontend server:

```bash
ps -axo pid,ppid,command | rg 'cargo-tauri|/Crystal$|vite'
lsof -nP -iTCP -sTCP:LISTEN
lsof -a -p PID -d cwd # replace PID with the Crystal process ID
```

Match the Crystal process's working directory and its Tauri `devUrl` to the
intended worktree and listening frontend port. A shared `CARGO_TARGET_DIR` can
put the executable under another worktree, so its binary path alone is not
proof of which source tree is running. The `cargo-tauri` command contains this
worktree's exact `com.crystal.design.dev.w<digest>` identifier; select that
bundle ID (or its exact app path) in desktop automation, rather than the
display name `Crystal`. Check the app inventory before binding to it: macOS
automation can launch an app when asked for a name, path, or bundle ID. Reuse
the matching running app; if it is absent from the inventory, investigate
before asking automation to open it. If a stale duplicate needs to be closed,
stop only that identified process; leave other active worktrees running.

When attaching the desktop app to an already-running Vite server, run
`pnpm --filter native prepare:wasm` first. Starting only the native process
does not run Vite's `predev:macos` hook, so its WASM asset can otherwise remain
stale.

Endpoint commands:

```bash
pnpm --filter native dev:macos
pnpm --filter native dev:ios
pnpm --filter native dev:native
pnpm --filter native build:e2e:native
pnpm --filter native build:native
pnpm --filter native dev:ios:tauri
pnpm --filter native build:macos
pnpm --filter native build:ios
pnpm --filter native test:macos
pnpm --filter native test:ios
pnpm --filter native check-types:macos
pnpm --filter native check-types:ios
```

The E2E variant is a release-profile Tauri build with explicit test-only
features and permissions. The release variant uses the canonical product
identity and contains none of that instrumentation. The lifecycle copies the
finished bundles outside the worktree before signing them, under
`$TMPDIR/crystal-release-app-bundles/<digest>/Crystal.app` for release and
`$TMPDIR/crystal-e2e-app-bundles/<digest>/Crystal.app` for E2E. This keeps macOS
file-provider metadata from invalidating a signature after the build finishes.
