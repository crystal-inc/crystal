---
name: "native architecture"
description: "Architecture and API docs for native"
globs: "apps/native/**"
applyTo: "apps/native/**"
---

# apps/native

The Tauri v2 host for the Glaze editor on macOS and iPadOS. It loads the `apps/web` application in a transparent webview, places a `CAMetalLayer` behind it, and runs render-core on a dedicated native render thread.

The pnpm package is a thin command wrapper. `src-tauri/` is a standalone Cargo workspace pinned to Rust 1.96.0 so its Metal, Skia, Tauri, and native plugin toolchains remain isolated from other Rust workspaces.

## Runtime architecture

```text
apps/web
  ├─ React UI in transparent WKWebView
  ├─ CanvasStateProvider / PresenceProvider
  └─ tauriRenderCoreHost.ts
                 │ Tauri invoke
                 ▼
apps/native/src-tauri
  ├─ render command adapters
  ├─ plugin artifact commands
  ├─ plugin network broker
  └─ macOS plugin sandbox adapter
                 │
                 ▼
@repo/render-core RenderHost
  └─ Skia / Ganesh / Metal → CAMetalLayer
```

The webview paints application chrome above the Metal layer. The canvas mount remains transparent so the native scene is visible through it. macOS injects the layer through AppKit; iPadOS uses UIKit and also disables page scrolling, bounce, and page zoom on the underlying `UIScrollView`.

The TypeScript application selects `render-core-native` whenever `isTauri()` is true. The native host implements the same `RenderCoreHost` protocol as the browser WASM host: deltas, chrome, viewport/background state, font and asset registration, text readbacks, frame metrics, sampling, and exports.

## Source layout

```text
apps/native/
├── package.json                  pnpm `dev:native` wrapper
└── src-tauri/
    ├── Cargo.toml                standalone Rust workspace and feature wiring
    ├── tauri.conf.json           web dist/dev URL, window, bundle, XPC resource
    ├── build.rs
    ├── capabilities/             Tauri capability declarations
    ├── gen/apple/                committed iOS Xcode project
    └── src/
        ├── lib.rs                Tauri composition root and command registration
        ├── commands.rs           render-core protocol adapters
        ├── platform/
        │   ├── apple/            shared Metal layer and RenderHost setup
        │   └── macos/            macOS plugin sandbox adapter
        ├── plugin_artifact_store/ filesystem-backed installed-plugin catalog
        └── plugin_network/       permissioned native HTTP broker
```

## Render command boundary

`commands.rs` forwards the TypeScript host protocol to the managed `RenderHost`.

- Fire-and-forget state updates stay synchronous.
- Calls that wait for render-thread data use Tauri's blocking pool, then serialize access through the host handle.
- `set_canvas_rect` changes only the Core Animation layer frame in CSS-space points.
- `resize_surface` changes the drawable and Skia surface in device pixels.
- Font and asset registration validates binary headers before forwarding bytes.

Apple targets share the render host and command code. Coordinate conversion for the Core Animation frame is platform-specific: macOS uses a bottom-left origin; iPadOS uses a top-left origin.

## Plugin capabilities

The reusable execution and policy mechanisms live in `packages/plugins`:

- `@glaze/plugin-runtime` defines artifacts, lifecycle, permissions, RPC, storage, and network contracts;
- `glaze-plugin-runtime-native` provides the QuickJS guest, native network broker, and macOS XPC host.

The filesystem artifact store intentionally lives in this app. It binds the package-level `PluginArtifactStore` contract to Tauri's application-data directory, owns the app's persisted catalog/activation format, and exposes app-specific Tauri commands. Moving it into the runtime package would couple the reusable sandbox engine to one host application's paths and persistence lifecycle.

At startup, `FileSystemPluginArtifactStore` opens `<app-data>/plugins` and is managed as Tauri state. The command surface lists, reads, activates, updates grants for, and removes validated installations.

On macOS, plugin main code executes in the bundled `GlazePluginHost.xpc`. The service is App-Sandboxed, authenticated per connection, signature-pinned, and receives no direct filesystem or network entitlement. Network access crosses the native broker, which applies the plugin's declared policy before making a request. iPadOS enables the broker but does not bundle the macOS XPC service.

## Development

From the repository root:

```bash
pnpm native:dev
```

The root task starts the web development server and `cargo tauri dev` together. To run them separately:

```bash
pnpm web:dev:only                 # terminal 1
pnpm --filter native dev:native  # terminal 2
```

The first build compiles render-core, Skia bindings, Tauri, and the native plugin runtime. Subsequent builds use Cargo's incremental cache.

## iPadOS simulator

The generated Xcode project is committed under `src-tauri/gen/apple`. Recreate it only if the generated project is deliberately removed:

```bash
cd apps/native/src-tauri
cargo tauri ios init
```

With Vite running, choose an available simulator and start the app:

```bash
xcrun simctl list devices available
cd apps/native/src-tauri
cargo tauri ios dev 'iPad Pro 11-inch (M5)'
```

If multiple runtimes contain simulators with the same name, boot the intended UUID first with `xcrun simctl boot <uuid>`.

The viewport uses safe-area CSS tokens from `apps/web`; the native layer still fills the complete canvas rect. Test touch pan/zoom/drag, text input and IME, rotation, safe areas, background/foreground transitions, and the absence of webview page scrolling on a simulator or device.

## Production macOS build

The production app bundles `apps/web/dist` and serves it through Tauri's application scheme; no Vite server is present.

```bash
pnpm --filter web build
cd apps/native/src-tauri
cargo tauri build --debug  # local bundle with debug logging
cargo tauri build          # optimized local bundle
```

Bundles are written under `src-tauri/target/{debug,release}/bundle/macos/glaze.app`. Build the web app again before bundling whenever frontend output changes.

`tauri.conf.json` currently uses ad-hoc macOS signing (`signingIdentity: "-"`). This supports local bundles only; Developer ID distribution, notarization, and store delivery require release signing configuration.

The macOS bundle includes `XPCServices/GlazePluginHost.xpc`. Its reusable packaging and security contract are documented in [`packages/plugins/plugin-runtime-native/macos`](../../packages/plugins/plugin-runtime-native/macos/README.md).

## Verification

From `apps/native/src-tauri`:

```bash
cargo test
cargo clippy --all-targets -- -D warnings
```

For Metal/render-host changes, also exercise the renderer package and web type boundary from the repository root:

```bash
pnpm --filter @repo/renderer test
pnpm --filter web check-types
```

Native rendering, webview transparency, touch behavior, display-density changes, prolonged GPU use, and physical-device memory pressure still require interactive checks on the target platform.

## House rules

- Keep document, interaction, and editor behavior in shared TypeScript packages; the native crate adapts platform capabilities.
- Keep render protocol rows aligned with `tauriRenderCoreHost.ts` and render-core's `RenderHost` surface.
- Keep Core Animation view/layer access on the main thread and Skia/Metal drawing on the render thread.
- Keep plugin authority behind explicit Tauri commands and permission checks.
- Persist installed artifacts below the Tauri application-data root; never accept caller-selected catalog paths.
- Do not grant the XPC service broad entitlements to avoid adding a host capability.
