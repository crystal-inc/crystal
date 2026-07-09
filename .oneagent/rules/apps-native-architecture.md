---
name: "native architecture"
description: "Architecture and API docs for native"
globs: "apps/native/**"
applyTo: "apps/native/**"
---

# apps/native

Native macOS shell for the glaze editor: a Tauri v2 app that loads `apps/web` in
a transparent webview over a `CAMetalLayer` painted by render-core's Metal
`RenderHost`. The Rust crate is deliberately thin — window setup, layer
injection, one `RenderHost`, and one Tauri command per render-core protocol row.
The web app is host-agnostic (since Phase 2): it auto-selects the
`render-core-native` backend when it detects Tauri (`isTauri()`) and drives it
through the exact same `CanvasStateProvider` shell it uses on the web, so caches,
chrome, gestures, text editing, and undo all ride along unchanged.

## Running (dev)

The dev server is run **separately** — `tauri.conf.json`'s `beforeDevCommand` is
intentionally empty so the Vite server and the native shell start independently:

```bash
pnpm web:dev:only     # terminal 1 — Vite on http://localhost:5173
pnpm native:dev       # terminal 2 — cargo tauri dev (first build compiles skia)
```

The first `native:dev` build compiles render-core + Skia (Metal prebuilt), so it
is slow; subsequent builds are incremental. The app opens on the workspace
picker (`/`); pick or create a workspace to reach the editor, where the native
render backend takes over the canvas.

Requires the pinned toolchain (Rust 1.96.0) and `tauri-cli` 2.11.4.

## Architecture

```
apps/web (React shell, host-agnostic)
   └── tauriRenderCoreHost.ts  ─ invoke(...) ─▶  Tauri IPC
                                                    │
apps/native/src-tauri/                              ▼
   ├── src/lib.rs        — Builder: managed AppState, setup (layer + host spawn),
   │                        invoke_handler with all 19 commands
   ├── src/layer.rs      — CAMetalLayer creation + NSView injection at sublayer
   │                        index 0 (macOS), CSS→CoreAnimation frame FLIP; main
   │                        thread only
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
render-core scene through it. Transparency chain: window `transparent: true` +
`macOSPrivateApi: true` + the `macos-private-api` cargo feature.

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

## Deferred to the user (human-only)

The automated proof above confirms the native backend is selected, alive, and
receiving the full command stream. The following are the human-run Phase-3 exit
gate and cannot be automated headlessly (and definitely not under a locked
screen):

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
