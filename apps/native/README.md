# apps/native

Native macOS shell for the glaze editor: a Tauri v2 app that loads `apps/web` in
a transparent webview over a `CAMetalLayer` painted by render-core's Metal
`RenderHost`. The Rust crate is thin — window setup, layer injection, one
`RenderHost`, and one Tauri command per render-core protocol row.

## Running (dev)

The dev server is run **separately** — `tauri.conf.json`'s `beforeDevCommand` is
intentionally empty so the Vite server and the native shell start independently:

```bash
pnpm web:dev:only     # terminal 1 — Vite on http://localhost:5173
pnpm native:dev       # terminal 2 — cargo tauri dev (first build compiles skia)
```

The first `native:dev` build compiles render-core + Skia (Metal prebuilt), so it
is slow; subsequent builds are incremental.

## Architecture

- `src/lib.rs` — Tauri `Builder`: managed state, `setup` (layer injection + host
  spawn), and the command `invoke_handler`.
- `src/layer.rs` — `CAMetalLayer` creation + `NSView` injection at sublayer index
  0 (macOS), plus the CSS→CoreAnimation frame flip. Main thread only.
- `src/host.rs` — spawns the render-core `RenderHost` over a `LayerTarget`.
- `src/commands.rs` — one `#[tauri::command]` per render-core protocol row.

This app is **outside** the pnpm and cargo workspaces (its own empty
`[workspace]`), toolchain pinned to 1.96.0.

## Deferred to the user

The Phase-3 exit gate (4-axis visual parity + soak, resize feel) is a human-run
review — not automated here.
