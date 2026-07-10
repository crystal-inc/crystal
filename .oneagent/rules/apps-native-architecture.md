---
name: "native architecture"
description: "Architecture and API docs for native"
globs: "apps/native/**"
applyTo: "apps/native/**"
---

# apps/native

Native **macOS + iOS** shell for the glaze editor: a Tauri v2 app that loads
`apps/web` in a transparent webview over a `CAMetalLayer` painted by render-core's
Metal `RenderHost`. The Rust crate is deliberately thin — window setup, layer
injection, one `RenderHost`, and one Tauri command per render-core protocol row.
The web app is host-agnostic (since Phase 2): it auto-selects the
`render-core-native` backend when it detects Tauri (`isTauri()`) and drives it
through the exact same `CanvasStateProvider` shell it uses on the web, so caches,
chrome, gestures, text editing, and undo all ride along unchanged.

Both Apple targets share ONE Metal path — `host.rs` (the render thread + Skia
context) and `commands.rs` (the 19-command surface) are platform-agnostic; only
`layer.rs`'s view injection differs (AppKit `NSView` on macOS, UIKit `UIView` on
iOS) and `set_layer_frame`'s y handling (macOS bottom-left flip vs iOS top-left
straight-through). iOS is proven on the iPad **simulator** (Phase 4A); real-iPad
is a human exit gate (see Deferred below).

## Running (dev)

The dev server is run **separately** — `tauri.conf.json`'s `beforeDevCommand` is
intentionally empty so the Vite server and the native shell start independently:

```bash
pnpm web:dev:only     # terminal 1 — Vite on http://127.0.0.1:5173
pnpm native:dev       # terminal 2 — cargo tauri dev (first build compiles skia)
```

The first `native:dev` build compiles render-core + Skia (Metal prebuilt), so it
is slow; subsequent builds are incremental. The app opens on the workspace
picker (`/`); pick or create a workspace to reach the editor, where the native
render backend takes over the canvas.

Requires the pinned toolchain (Rust 1.96.0) and `tauri-cli` 2.11.4.

## Running (iOS simulator)

The `gen/apple` Xcode project is generated ONCE and committed. If it is ever
deleted, regenerate it with:

```bash
cd apps/native/src-tauri && cargo tauri ios init   # one-time scaffold
```

(Requires Xcode + the `aarch64-apple-ios-sim` Rust target; the bundle
identifier is `com.glaze.editor` — the iOS init rejects `native` as a reserved
keyword, so the previous `com.glaze.native` was renamed.)

Then, with Vite already running (`pnpm web:dev:only`), boot a simulator and run:

```bash
xcrun simctl list devices available | grep -i ipad     # pick an iPad
cargo tauri ios dev 'iPad Pro 11-inch (M5)'            # from src-tauri
```

The simulator shares the host loopback, so it reaches the dev server at the
`devUrl` (`http://127.0.0.1:5173`) with no extra wiring. The first iOS build
compiles + links render-core/Skia for the simulator target and is slow;
subsequent builds are incremental.

**Simulator caveats.** Duplicate-named simulators (two "iPad Pro 11-inch (M5)"
etc. across installed runtimes) make `cargo tauri ios dev '<name>'` target an
arbitrary matching UUID. Boot the exact device you want FIRST
(`xcrun simctl boot <uuid>`) so it's the only booted match, then pass that
name. Screenshot the running app with
`xcrun simctl io booted screenshot /tmp/shot.png`.

## Building (production macOS `.app`)

Production bundles the built `apps/web` dist into the webview and serves it over
the custom scheme `tauri://localhost` — there is NO dev server. Two steps:

```bash
pnpm --filter web build                 # fresh dist → apps/web/dist (frontendDist)
cd apps/native/src-tauri
cargo tauri build --debug               # debug binary + bundled frontend (keeps logs)
cargo tauri build                       # optimized release
```

The `.app` lands under `src-tauri/target/{debug,release}/bundle/macos/glaze.app`.
Rebuild the web dist first whenever the frontend changed — the bundler copies
whatever is in `apps/web/dist` at build time.

**Unsigned / local only.** Distribution (Developer-ID signing, notarization,
TestFlight) is out of scope here. `bundle.macOS.signingIdentity` is set to `"-"`
so the bundler ad-hoc-signs the `.app` — enough for a local launch on the build
machine (avoids Gatekeeper "damaged" refusals for an unsigned custom-scheme app);
it is NOT a distributable signature. Notarization is skipped (a warning about
missing `APPLE_ID`/`APPLE_API_KEY` env vars is expected and benign).

**Debug-bundle trick for logs.** `cargo tauri build --debug` produces a bundled
`.app` whose Rust stdout stays attached, so you can launch the binary directly
and read the boot line:

```bash
target/debug/bundle/macos/glaze.app/Contents/MacOS/glaze-native
# → [glaze-native] setup complete: render host spawned
```

The release `.app` runs the same bundled frontend but detaches stdout.

### `tauri://` asset-serving constraint

Under the custom scheme, the webview origin is `tauri://localhost` (not
`http(s)://`). Browser-native URL resolution (fetch/XHR/axios, `new Worker(new
URL(..., import.meta.url))`) resolves a root-relative URL against this origin
CORRECTLY — `/fonts/x.json` → `tauri://localhost/fonts/x.json` (authority
preserved). The one exception is **PixiJS's own `path.toAbsolute`**, whose
`isUrl` check only recognizes `http(s):`, so it drops the authority and mangles
a root-relative asset URL (`tauri://fonts/...`). Any asset handed to a PixiJS
loader (`Assets.load`, `Texture.from`) must therefore be pre-absolutized via
`new URL(url, document.baseURI).href` — see the MSDF atlas page loader in
`packages/renderer/src/shapes/text/msdf/loadStaticMsdfAtlas.ts` for the pattern.
Assets fetched with axios/fetch (the MSDF `.json`, the TTF `?url`, the
msdfgen/harfbuzz WASM) need no change — native resolution already handles them.

## Architecture

```
apps/web (React shell, host-agnostic)
   └── tauriRenderCoreHost.ts  ─ invoke(...) ─▶  Tauri IPC
                                                    │
apps/native/src-tauri/                              ▼
   ├── src/lib.rs        — Builder: managed AppState, setup (layer + host spawn),
   │                        invoke_handler with all 18 render-core protocol
   │                        commands + set_canvas_rect
   ├── src/layer.rs      — CAMetalLayer creation + view injection at sublayer
   │                        index 0 (macOS NSView / iOS UIView), per-OS CSS→
   │                        CoreAnimation frame y handling; main thread only
   ├── src/host.rs       — spawns the render-core RenderHost over a LayerTarget
   │                        (builder runs on the render thread; !Send target)
   └── src/commands.rs   — one #[tauri::command] per render-core protocol row,
                            LE u32 header parsing (pure, unit-tested)
                                                    │
                                                    ▼
                          render-core RenderHost (Metal, render thread)
                              paints the CAMetalLayer behind the webview
```

The transparent webview composites ABOVE the Metal layer, so the editor's UI
chrome (panels, toolbar) paints normally while the canvas "hole" shows the
render-core scene through it. Transparency chain: on macOS, window
`transparent: true` + `macOSPrivateApi: true` + the `macos-private-api` cargo
feature; on iOS the window option doesn't reach the WKWebView, so `layer.rs`'s
`make_webview_transparent` walks two levels of subviews clearing `setOpaque` +
`setBackgroundColor` after injecting the sublayer.

### Command surface (`commands.rs`)

Every row of the COMMAND PROTOCOL table in `tauriRenderCoreHost.ts` maps to one
command that forwards into the `RenderHost`. Two v1 design notes:

- **Blocking commands run off the main thread.** The request/reply commands
  (`apply_deltas`, `resize_surface`, `read_frame_metrics`, `text_extents`,
  `text_layout_snapshot`, `sample_pixels`) block until the render thread answers
  — up to ~a frame of render-until-`Full`. They are `async` and run their
  blocking body on Tauri's blocking pool via `spawn_blocking` (the host handle is
  an `Arc<Mutex<Option<RenderHost>>>` so it clones into the closure). Commands
  remain serialised behind the host mutex — one in-flight render command at a
  time — which is acceptable for v1. Fire-and-forget commands (channel `send`
  only, non-blocking) stay synchronous.

- **`set_canvas_rect` vs `resize_surface` are split and idempotent.** The TS side
  fires both on layout change with no ordering guarantee. `set_canvas_rect` owns
  ONLY the CoreAnimation layer FRAME (CSS-space points, plus the macOS y-flip);
  `resize_surface` owns ONLY the drawable + screen-surface rebuild (device px).
  Keeping the concerns separate makes the pair order-independent.

- **Malformed registrations are benign no-ops, not rejections.** A short-buffer
  `register_font` / `register_asset` / `register_asset_rgba` warns and returns
  `Ok(())` instead of `Err`. The TS host latches the WHOLE native path dead on
  ANY rejection of a void call, so a single malformed registration must not drop
  the entire session to WASM — a missing glyph/image is the smaller failure.

## Integration proof (how Phase 3's automated gate was verified)

With the macOS session locked (no screenshots), the evidence is process stderr.
In debug builds each command logs the first time it is invoked
(`[cmd] first <name>` — a tiny static registry in `commands.rs`), and setup logs
`[glaze-native] setup complete: render host spawned`. Running `web:dev:only` +
`native:dev` and pointing the webview at an editor route produced a clean stream
— `set_canvas_rect`, `set_viewport`, `set_background`, `apply_deltas`,
`set_chrome`, `register_font`, `read_frame_metrics`, and the init toggles — with
NO `host dead` and NO panics. A steady `apply_deltas` flow with no dead-latch =
the native backend was selected, the host is alive, and there was no descent to
WASM. (The default `/` route is the workspace picker, which does not mount the
canvas engine; the command stream flows once inside an editor route.)

## This app is outside the workspaces

`apps/native` is a Rust app OUTSIDE the pnpm and cargo workspaces (its own empty
`[workspace]`), toolchain pinned to 1.96.0. render-core is consumed as a path
dependency with the `metal` feature. It carries no `package.json` — the pnpm
scripts (`native:dev`) live in the root `package.json`.

## iOS simulator proof (Phase 4A automated gate)

The iOS port is proven on the iPad simulator, same evidence model as macOS
Phase-3 (process stderr, not screenshots for the render path). Running
`cargo tauri ios dev 'iPad Pro 11-inch (M5)'` against a booted iPad built +
linked render-core/Skia for `aarch64-apple-ios-sim`, deployed the app
(`com.glaze.editor`), and produced on the device syslog:

```
[glaze-native] setup complete: render host spawned
```

That line is the iOS-path proof: `install_canvas_layer` reached the UIView,
injected the Metal sublayer, and `spawn_render_host` built the Metal context on
the simulator GPU — the same `host.rs` / `commands.rs` the macOS path uses.
A booted-simulator screenshot shows the web editor's Workspaces picker rendering
in the webview. The default `/` route is the picker, which does not mount the
canvas engine, so (as on macOS) the per-command `[cmd] first …` stream and the
transparent canvas hole only appear once inside an editor route — that is the
user-verifiable step below.

## iPad polish (Phase 4B)

Phase 4B hardens the iPad experience — all SIMULATOR-verified (no physical iPad
exists; a recorded decision). Three pieces:

- **WKWebView scroll hygiene** (`layer.rs` → `harden_webview_scroll`): the
  WKWebView owns a private `UIScrollView`; a canvas app must never scroll,
  rubber-band, or pinch-zoom the PAGE. On layer install we downcast the webview's
  internal scroll view and set `bounces = false`, `scrollEnabled = false`,
  `minimum/maximumZoomScale = 1`, `bouncesZoom = false`. Belt-and-braces on the
  web side: `overscroll-behavior: none` on `html, body` (apps/web `index.css`).
- **Viewport + safe areas** (apps/web): the viewport meta gains
  `viewport-fit=cover, maximum-scale=1, user-scalable=no` (blocks double-tap /
  pinch PAGE zoom on iOS; a no-op on desktop). `--safe-top/-bottom/-left/-right`
  CSS tokens (`env(safe-area-inset-*)`, 0px off-iOS) are applied ONLY to the
  edge-anchored floating chrome — the bottom toolbar clears the home indicator,
  and the left rail / glass tray / workspace pill clear the top status-bar band
  and the home indicator. Nothing else is restyled; desktop is unchanged.
- **Lifecycle** (`lib.rs`): no explicit pause hook — the `RenderHost` loop is
  render-on-demand and parks when idle, so a backgrounded app (WKWebView JS
  suspended → no commands) stops issuing frames on its own. See the `run()` doc
  comment for the accepted in-flight-present caveat and the render-core follow-up
  sketch (a pause `AtomicBool`), deferred out of this shell.

### iPad simulator verification checklist (human-only)

Run inside an EDITOR route (the `/` picker doesn't mount the canvas). Boot the
exact device first, then `cargo tauri ios dev 'iPad Pro 11-inch (M5)'`:

- [ ] **Touch pan / zoom / drag** — one-finger drag pans the scene, pinch zooms
      the SCENE (not the page), dragging a node / marquee works with a finger.
- [ ] **No page scroll/bounce** — flick anywhere: the PAGE never scrolls or
      rubber-bands, double-tap never zooms the page.
- [ ] **On-screen keyboard + IME** — double-tap a text node: the software
      keyboard appears, typing + IME composition land in the text, the caret
      tracks. Confirm the keyboard doesn't leave chrome stranded under it.
- [ ] **Rotation** — `Cmd+←` / `Cmd+→` in the Simulator: chrome re-anchors, the
      canvas rect tracks, safe-area insets flip with the orientation.
- [ ] **Backgrounding** — press Home (or `Cmd+Shift+H`): the app survives, and
      returning to foreground resumes rendering without a crash.
- [ ] **Safe areas** — no chrome sits under the home indicator or the top
      status-bar band; the bottom toolbar and left cluster clear both edges.

## Deferred to the user (human-only)

The automated proof confirms the native backend spawns and the webview renders.
The following are human-run exit gates and cannot be automated headlessly:

**macOS (Phase-3):**

- **Visual parity judgment (spec G2)** — does the natively-rendered scene look
  right next to the web/WASM reference.
- **4-axis parity gate** — correctness, performance, memory, and interaction feel
  compared against the web backend on the same document.
- **Soak** — extended session for leaks / GPU pressure / drift.
- **Resize feel** — dragging the window: does the Metal layer track the canvas
  smoothly (the `set_canvas_rect` / `resize_surface` pair under live layout).
- **DPR behavior** — moving the window between displays of different density (the
  `wireCanvasRect` `matchMedia` dpr watcher re-fires `set_canvas_rect`, but the
  visual crispness across the transition is a human judgment).

**iOS (Phase-4A follow-ups):**

- **Editor-entry command stream** — navigate the simulator into an editor route
  and confirm the `[cmd] first set_canvas_rect / set_viewport / apply_deltas …`
  stream flows with no `host dead` (not scriptable — the picker is `/`).
- **Canvas-hole transparency inside the editor** — verify the injected layer
  shows through (no WHITE hole). `make_webview_transparent` clears two subview
  levels; if a white hole appears, go deeper into the WKWebView subtree.
- **Real-iPad entry gate (G1–G4)** — the render-off-thread + protocol-RTT gates
  re-run on physical hardware (the simulator uses the host GPU/loopback).
- **Touch interaction polish** — pointer/gesture feel with touch instead of a
  mouse (drag, marquee, transform handles at finger size).
- **On-screen keyboard** — text editing with the software keyboard (focus,
  viewport insets, the PM overlay under the keyboard).
- **Safe areas** — Phase 4B anchors the chrome off `env(safe-area-inset-*)`;
  the remaining human judgment is the canvas RECT vs the insets (the render
  layer still fills the full viewport under the chrome by design).
- **Memory pressure** — iOS jetsam limits under a large document (VRAM cap +
  tile-cache eviction on a memory-constrained device).
