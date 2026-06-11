---
name: "@repo/render-core architecture"
description: "Architecture and API docs for @repo/render-core"
globs: "packages/render-core/**"
applyTo: "packages/render-core/**"
---

# @repo/render-core

Rust render core for **renderer-v2** — Skia (via `skia-safe` / Ganesh) compiled to
**WASM** (web, through Emscripten + WebGL) and **native** (Metal). It is the read-only
drawing engine behind the existing `@repo/renderer` TS shell; the shell owns the
`CanvasStateProvider` boundary, render-core never sees Zustand, React, or the document
layer.

> Status: **scaffold + toolchain spikes** (plan phases 0–3). Today this crate proves the
> Skia/Rust/WASM+native toolchain end-to-end (a raster smoke test + a WebGL "draw a rect"
> smoke API) and hosts the delta boundary + tiling work as it lands. The full drawing
> parity, text, and effects come in later phases. Design: `docs/superpowers/specs/2026-06-09-skia-renderer-architecture-design.md`.

## Architecture (the rules that govern this crate)

- **Read-only over the scene.** render-core NEVER mutates the scene graph. The TS source
  of truth (`@repo/engine`) lives in TS; this crate receives a one-directional stream of
  **binary deltas** (a compact, fixed-layout buffer), rebuilds an in-memory **mirror**,
  and draws. All writes (interactions, gestures, hit-test, commit) stay in TS.
- **Flat scene mirror, not retained per-node objects.** The mirror is a pool of flat
  `Shape` structs (`Vec<Shape>` + `id -> idx`), parent-link + a `byParent` index (matching
  the engine's model — no denormalized child list). No display-object-per-node.
- **Immediate paint into cached tiles.** Walk the mirror, paint dirty tiles, cache the tile
  texture. The retained layer is the **tile cache**, not thousands of persistent objects.
  Tiling + LRU cache + culling is the perf strategy (the project's core hypothesis).
- **Platform-agnostic core.** One identical `SkCanvas` code path on every target. Only the
  `Surface` trait (context + native surface creation) differs per platform — and macOS/iPad
  share Metal. Web = Ganesh/WebGL via `wasm32-unknown-emscripten`; native = Ganesh/Metal.
- **Read-backs are the only renderer→TS channel** (text layout snapshot, text extents,
  label width, variant bounds) — on-demand, never per-frame; everything else is TS→render
  deltas.

## Layout

```
src/
├── lib.rs           — native library entry (raster_smoke today; mirror/tiling/paint land here)
├── main.rs          — empty bin; declares the emscripten wasm_api module (so its
│                       #[no_mangle] exports are not stripped from the .wasm)
└── wasm_api.rs      — #[cfg(emscripten)] WASM API exported to JS (init_gl / draw_frame
                        smoke today; apply_deltas / set_viewport / render / set_modifier next)
scripts/build-wasm.sh — emscripten build → dist/render_core.{js,wasm} (+ gzip size for the G5 gate)
```

The WebGL context is created and registered **JS-side** (`Module.GL.registerContext`);
Rust only wraps the already-current context into a Ganesh `Surface`.

## Boundary (delta schema)

TS serializes scene dirty-pull + presence into a compact binary buffer; render-core applies
it to the mirror. The buffer layout is generated from a single JSON schema (TS writer ↔ Rust
reader) so the two sides can't drift — see the delta codegen in `@repo/renderer`'s
`render-core/` folder and this crate's `src/delta/`. Versioned with a magic + version byte;
mismatch fails fast.

## Commands

```bash
cargo test                                  # native raster smoke + unit tests
cargo check                                 # type/borrow check (mapped to `check-types`)
cargo clippy -- -D warnings                 # lint
bash scripts/build-wasm.sh                  # emscripten WASM build → dist/ (needs active emsdk)
pnpm --filter @repo/render-core <script>    # via turbo/pnpm (test / check-types / lint / build:wasm)
```

Requires the pinned toolchain (Rust + Emscripten); setup + version pins live in
`docs/renderer-v2-toolchain.md`. Native + wasm builds use skia-safe **prebuilt** Skia
binaries (no from-source build).

## Dependencies

`skia-safe` (Skia / Ganesh; features `gl`, later `metal` / `textlayout`). Consumed by
`@repo/renderer` (the TS shell) as a built artifact, not imported as TS.
