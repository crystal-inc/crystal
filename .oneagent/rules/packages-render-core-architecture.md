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

> Status: **full drawing surface** (toolchain spikes ✅ GO, delta boundary ✅, tiling spike
> ✅ gate PASS, drawing parity ✅ gate PASS — the SSIM corpus gate runs with an EMPTY
> known-divergence baseline). The crate holds the delta reader + scene mirror, the tile
> grid / scheduler / texture pool / timesliced frame loop, and every drawing domain:
> every node kind, solid + gradient paints, multi-fill ordering, stroke alignments +
> dashing, bezier paths with even-odd holes, drop / inner shadows + layer blur baked
> INTO tiles (bake-together — no per-element effect snapshot pool), rounded / squircle
> frame clipping, group-opacity flatten, image assets (fit / mask / mipmaps), instance
> snapshots, and **text** (glyph runs from the TS layout over the wire; layout / lists /
> textcase / decoration paint + snapshot/extents read-backs in `render/text/`). The
> tile-local paint walk, the scale-invariant tile index (a settled zoom is a `bake_scale`
> bump, not a grid reindex), and stale-texture content invalidation landed in C.8;
> per-frame budgets with progress guarantees (tile bakes, text layouts, decode) landed
> with the audit blocks. The **native driver** landed too: `platform::metal` (the sole
> Metal creation path) + a `native_api::RenderHost` running the same `RenderState` on a
> dedicated render thread behind a channel that mirrors the wasm exports 1:1 — the
> off-thread Metal render the D0c spike voted GO.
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

## Design rules (carry to every new target)

The spec's load-bearing decisions — apply them when adding a target (Tauri / iOS / RN) or a feature:

- **Platform code lives only in `Surface`/context creation.** A new target adds a `Surface`, never a renderer; `#[cfg(emscripten)]` must not leak past `wasm_api.rs`.
- **Inject time / IO / randomness — never read ambient.** `Clock` is injected (`emscripten_get_now` vs `Instant`); a monotonic clock is a documented caller obligation. Image decode and fonts cross the same way.
- **Capabilities cross as injected traits with `Empty*` defaults** (`ImageProvider` / `InstanceProvider` / `TextLayoutProvider`). The paint walk stays pure — it never reaches a concrete store.
- **Bytes travel on their own channel, not in the scene delta** (`register_font` / `register_asset`). GPU pools are ephemeral → re-push fonts + assets on context loss.
- **One source of truth; pin unavoidable cross-language twins with an equivalence test.** `geometry::silhouette` (one outline builder), `painted_outset_per_side` (one painted reach — per-side `[l,t,r,b]`, scalar `painted_outset` = its max); `paint::local_matrix ≡ shapes_pool::local_affine` is held by `transform_equivalence.rs`.
- **Chrome in device-px screen-space, content in world-units.** Handles/strokes scale `×dpr`, never `×scale`; unit conversions (deg→rad) happen at one wire boundary.
- **Budget every unbounded pass + keep a continuation cursor.** One shared per-frame deadline, per-frame caps, `Full`/`Partial` resume. The only per-platform perf knob is the VRAM cap (`budget.rs`).
- **O(changed), not O(scene).** Per-kind id buckets; a scale-invariant tile index so zoom never reindexes the scene.
- **Risky changes ship behind a measurable gate + kill-switch + automatic fallback** (SSIM parity harness, flip-gate, one-way `fallbackToPixi`).
- **De-risk the load-bearing assumption with a throwaway spike + explicit GO/NO-GO before building on it** (e.g. "render off the input thread"). Spikes are marked throwaway — never reused.
- **Document accepted limitations as explicitly as solutions** (see Known v1 limitations below).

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
│                        full on BULK), stale-scale blit, debounced re-tiling (a settled
│                        zoom is a bake_scale bump, not a reindex).
├── platform/         — per-platform context/surface creation (the ONLY platform code)
│   └── metal.rs      — MetalContext/make_context, offscreen_surface/offscreen_pair,
│                        wrap_drawable/present_drawable, SendLayer + LayerTarget
│                        (on-screen: nextDrawable → swap_screen → present) (feature "metal")
├── native_api/       — native twin of wasm_api: RenderHost owns RenderState on a render
│   │                    thread; channel Msgs mirror the wasm exports 1:1 (void =
│   │                    fire-and-forget, value-returning = request-reply; same metrics
│   │                    layout via the shared pack_frame_metrics). Render-on-demand loop
│   │                    (idle = park on recv, zero frames); dead thread = HostDead.
│   ├── mod.rs        — RenderHost (spawn/builder, export twins, shutdown+Drop join) + run loop
│   └── frame_target.rs — FrameTarget seam: OffscreenTarget (flush) vs LayerTarget (swap+present)
├── delta/            — generated_layout_v2.rs (codegen from schema/delta-v2.json — do not edit)
├── scene/            — shape.rs, shapes_pool.rs (flat mirror + by_parent + world_xy),
│                        apply_delta_v2.rs (validating reader → AppliedDelta touched/removed ids),
│                        paint_data.rs (decoded fills/strokes/effects/points/paths/images),
│                        modifiers.rs (drag translation overlays), dump.rs (canonical v2 dump)
├── tiles/            — grid.rs (bidirectional tile↔shape + dirty), pending.rs (spiral +
│                        4 priority classes), pool.rs (byte-budget LRU, farthest-first evict)
├── render/           — frame.rs (timesliced run_frame, injectable Clock), bleed.rs
│   │                    (blur-only bleed scratch: bucket ladder {0, 64, 128}px — geometric
│   │                    shadows need no margin and paint direct-to-tile),
│   ├── paint/         — walk.rs (paint_tile: tile-local DFS over `ids_in(tile) ∪
│   │                    ancestors`, world transforms, rotation, clip, modifiers),
│   │                    entry.rs, cull.rs (incl. gradient near-dot flatten), fills.rs,
│   │                    group.rs (opacity/blend isolate), slice.rs, telemetry.rs
│   ├── effects/       — drop_shadow.rs / inner_shadow.rs / blur.rs (filter chains),
│   │                    backdrop.rs (screen-space backgroundBlur pass), reach.rs
│   │                    (painted_outset_per_side — per-side painted reach)
│   ├── text/          — glyph-run paint from the wire layout + lists/textcase/decoration,
│   │                    snapshot.rs + readback.rs (layout snapshot / extents read-backs)
│   ├── engine/        — compose.rs (tile schedule + bleed dispatch + backdrop blit),
│   │                    frame.rs (retained-prev drain), tiles.rs / tile_space.rs,
│   │                    text_nodes.rs (budgeted layouts), snapshot_variants.rs (variant
│   │                    promotion, K=3 scene-wide), staleness.rs (content epochs),
│   │                    assets.rs / fonts.rs / evict.rs / metrics.rs / providers.rs
│   ├── images.rs      — asset fit/mask/mipmaps via ImageProvider
│   ├── instances.rs   — variant snapshot draw via InstanceProvider
│   └── chrome.rs      — device-px screen-space chrome (selection plan, container labels)
└── testing.rs        — pub helpers: assert_image_close, golden_update_requested,
                         draw_reference_frame (shared by the metal example + golden test)
examples/metal_window.rs — native Metal window, driven by RenderHost on-screen (feature "metal")
tests/                — golden_metal.rs (offscreen Metal golden), fixtures_roundtrip.rs
                         (cross-language fixtures from @repo/renderer's generator test),
                         render_host_metal.rs (native-driver guard: lifecycle, export-parity
                         smoke, error-code contract, dead-host)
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

## Native driver (`native_api` + `platform::metal`)

On web the render runs on the main thread (the D0c verdict); native Metal runs it OFF the
input thread. `native_api::RenderHost` owns the same `RenderState` on a dedicated
`render-core` thread and callers talk to it over `mpsc`. **Spawn/builder model:**
`RenderHost::spawn(build, config)` runs the `build` closure (the only `Send + 'static`
thing that crosses) ON the render thread, because `DirectContext` / `Surface` / the
`FrameTarget` are `!Send` — the closure hands back a `BuiltTarget`, and a `sync_channel`
rendezvous blocks the caller until the thread reports build success (`SpawnError` on
failure). The export twins split by return: void exports (`set_viewport`,
`register_font`, `set_modifier`, …) are fire-and-forget `send`; value-returning ones
(`apply_deltas`, `resize_surface`, `sample_pixels`, the text read-backs, `read_frame_metrics`)
are blocking request-reply over a one-shot `sync_channel(1)`. A read-back that arrives
while the scene is dirty renders-until-`Full` FIRST, so `apply_deltas` then `sample_pixels`
reads the fresh frame with no `wait_idle` API. The loop is render-on-demand: it parks on
`recv` when clean (zero idle frames) and paints one frame per turn while dirty.

**`FrameTarget`** is the only per-frame platform seam — `begin_frame` before
`RenderState::render`, `end_frame` after. `OffscreenTarget` renders into the persistent
screen surface and just flushes (tests + bench); `LayerTarget` (`platform::metal`) pulls a
fresh `CAMetalLayer` drawable each `begin_frame`, wraps it, `swap_screen`s it in as the
screen surface, and presents it in `end_frame` — each frame in its own `autoreleasepool`.
`swap_screen` is a same-size surface swap (Metal drawable rotation, no invalidation). The
`SendLayer` newtype crosses the main→render boundary (the layer is created main-thread but
only DRAWN render-thread).

**Liveness:** any channel error (thread panicked / receiver dropped) surfaces as
`Err(HostDead)` from every method — there is no `-9` "no state" path inside a LIVE host
(that wasm code only fired before `init_gl`; here the state is built before the handle
exists). `shutdown(&mut self)` is idempotent (a second call is a no-op) and `Drop` joins
the thread, so a dropped host never leaks it. The shell maps `HostDead` to the
wasm-fallback path.

**Parity guard:** `tests/render_host_metal.rs` pins the twin contract — host lifecycle,
an export-parity smoke over the mirrored surface, the error-code contract (`-5` / `-1` /
`-2` + BULK recovery), and dead-host behavior. The 308-byte frame-metrics layout is
single-sourced through the shared `pack_frame_metrics` (wasm_api delegates to it), so the
native `read_frame_metrics` can't drift from the wasm export.

## Commands

```bash
cargo test                                  # native raster smoke + unit tests
cargo test --features metal                 # + Metal goldens + the native-driver guard (render_host_metal)
cargo check                                 # type/borrow check (mapped to `check-types`)
cargo clippy -- -D warnings                 # lint
bash scripts/build-wasm.sh                  # emscripten WASM build → dist/ (needs active emsdk)
pnpm --filter @repo/render-core <script>    # via turbo/pnpm (test / check-types / lint / build:wasm)
```

Requires the pinned toolchain (Rust + Emscripten); setup + version pins live in
`docs/renderer-v2-toolchain.md`. Native + wasm builds use skia-safe **prebuilt** Skia
binaries (no from-source build).

## Known v1 limitations (accepted for v1; revisit later)

- **Nested instances aren't recursed.** A settled zoom re-bakes each referenced variant
  at the settled `bake_scale` (the same anchor tiles bake at, floored at 1×, capped at
  `MAX_SNAPSHOT_RESOLUTION` 4× and the 4096² texture cap), so a settled instance is
  exactly as sharp as the tiles around it — mid-sweep frames blit the previous snapshot
  stretched (transient softness, same as tiles). Variants referenced by fewer than
  `VARIANT_SNAPSHOT_MIN_INSTANCES` (3, counted scene-wide so the decision is
  camera-independent) skip snapshotting and paint inline. An instance whose variant
  itself contains instances is not recursively expanded.
- **The encoded image-decode fallback decodes on the render thread.** The web path
  decodes assets OFF the render thread (`createImageBitmap` → `register_asset_rgba`, raw
  RGBA — `decodeUs` ≈ 0 in the core). Only the encoded `register_asset` fallback (an
  older handle / a test stub / the native Metal example, which has no `createImageBitmap`)
  still decodes in the `render()` pre-pass at first paint. Texture eviction is the LRU
  pool's byte-budget policy — there is no separate asset-cache eviction.
- **A backdrop node isn't clipped by a clipping ancestor.** The backdrop pass
  (`render/effects/backdrop.rs` + `blit_backdrop` in `engine/compose.rs`) paints
  `backgroundBlur` as a separate screen-space pass over the flat backdrop-node bucket
  (design: `docs/renderer-v2-backdrop-pass-design.md`) and cascades ancestor `visible`,
  but not ancestor `clip_content` — a backdrop node inside a clipping ancestor frame is
  not clipped by it yet.
- **Container `Normal` isolate-without-blend is unreachable.** A container with an
  explicit `Normal` blend should isolate its subtree into a plain layer (no blend), but
  the wire maps a "normal" container to `pass-through` (`coreBlendMode`), so the paint
  walk never sees `Normal` on a container — the force-normal-isolation case is correct in
  the dispatch but currently unreachable. Surfacing it needs a wire model change (a
  separate "isolate" flag); deferred.

## Dependencies

`skia-safe` (Skia / Ganesh; features `gl` + `metal`/`textlayout` behind the `metal`
feature). Consumed by `@repo/renderer` (the TS shell) as a built artifact, not imported
as TS.
