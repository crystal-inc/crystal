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

> Status: **phases 0–3 complete** (toolchain spikes ✅ GO, delta boundary ✅, tiling spike
> ✅ gate PASS). The crate holds the delta reader + scene mirror, the tile grid /
> scheduler / texture pool / timesliced frame loop, solid rect+frame painting with world
> transforms + clipping, and the emscripten API driving the `/spike-tiling` page. Full
> drawing parity, text, and effects come in phases 4–5.
> Design: `docs/superpowers/specs/2026-06-09-skia-renderer-architecture-design.md`.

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
├── lib.rs            — library entry (raster_smoke + the modules below)
├── main.rs           — empty bin; declares the emscripten wasm_api module (so its
│                        #[no_mangle] exports are not stripped from the .wasm)
├── wasm_api.rs       — #[cfg(emscripten)] WASM API exported to JS: init_gl, apply_deltas,
│                        set_viewport, render(now, budget) → 0 Full / 1 Partial / -1 uninit,
│                        set_modifier, clean_modifiers (+ legacy draw_frame smoke).
│                        Holds RenderState: grid reindex (incremental per touched subtree;
│                        full on BULK / zoom-settle), stale-scale blit, debounced re-tiling.
├── delta/            — generated_layout_v2.rs (codegen from schema/delta-v2.json — do not edit)
├── scene/            — shape.rs, shapes_pool.rs (flat mirror + by_parent + world_xy),
│                        apply_delta_v2.rs (validating reader → AppliedDelta touched/removed ids),
│                        paint_data.rs (decoded fills/strokes/effects/points/paths/images),
│                        modifiers.rs (drag translation overlays), dump.rs (canonical v2 dump)
├── tiles/            — grid.rs (bidirectional tile↔shape + dirty), pending.rs (spiral +
│                        4 priority classes), pool.rs (byte-budget LRU, farthest-first evict)
├── render/           — frame.rs (timesliced run_frame, injectable Clock), paint.rs
│                        (paint_tile: world-accumulated transforms, rotation, clip, modifiers)
└── testing.rs        — pub helpers: assert_image_close, golden_update_requested,
                         draw_reference_frame (shared by the metal example + golden test)
examples/metal_window.rs — native Metal window (feature "metal")
tests/                — golden_metal.rs (offscreen Metal golden), fixtures_roundtrip.rs
                         (cross-language fixtures from @repo/renderer's generator test)
golden/               — committed golden PNGs (regenerate with UPDATE_GOLDEN=1)
schema/delta-v2.json  — single source of truth for the delta layout (pnpm gen:delta)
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

## Known v1 limitations (accepted for the spike; revisit in phase 4)

- `paint_tile` walks the WHOLE pool per tile (AABB-culled) instead of `ids_in(tile)` —
  cross-tile parent clips + world accumulation need the ancestor chain. TODO(phase4).
- Tile ranges for incremental deltas are derived at the LIVE viewport scale; a delta
  landing MID-ZOOM mixes spaces until the settle reindex (same caveat as the stale blit).
- The zoom-settle reindex is one un-timesliced O(N) frame (~34 ms at 50k shapes), paid
  once at gesture end. Stale-factor textures are never content-invalidated by deltas;
  they age out via LRU.

## Dependencies

`skia-safe` (Skia / Ganesh; features `gl` + `metal`/`textlayout` behind the `metal`
feature). Consumed by `@repo/renderer` (the TS shell) as a built artifact, not imported
as TS.
