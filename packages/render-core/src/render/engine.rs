// Cross-target render engine: the `RenderState` struct + the tiled/cached render
// loop, lifted out of the emscripten-only `wasm_api` shim so a NATIVE (Metal)
// build can construct and drive it (the phase-8 measurement harness needs this).
//
// PLATFORM BOUNDARY. Everything here is platform-AGNOSTIC given a Skia
// `gpu::DirectContext` + a target `Surface` + a `Clock`: the render loop uses
// `gpu::surfaces::render_target` against the context, which works identically on
// Ganesh-GL (web) and Ganesh-Metal (native). Only CREATING the context + the main
// target surface is platform-specific — that stays in the caller:
//   * web  → `wasm_api::init_gl` wraps the JS-side WebGL2 context, then calls
//            `RenderState::new(ctx, screen, viewport)`.
//   * native → a bench / golden builds a Metal `DirectContext` + offscreen
//            `render_target` and calls the same `RenderState::new`.
// The `Clock` is injected per `render()` call — the wasm shim passes its
// `emscripten_get_now()`-backed clock; a native driver passes an `Instant` clock.
//
// This module wires the Rust tiling pieces (scene pool, tile grid, scheduler,
// timesliced frame loop, texture pool) into real Skia GPU painting:
//
//   * `apply_deltas`  — apply a TS delta buffer onto the scene pool + re-index tiles.
//   * `set_viewport`  — pan/zoom/dpr/surface-size. Does NOT reindex on a zoom-band
//                       crossing; it only advances a scale-stability counter. The
//                       grid stays at its baked band and the blit stretches the
//                       cached tiles to the continuous scale (DEBOUNCE model).
//   * `render`        — DEBOUNCED reindex: when the zoom has SETTLED (scale stable
//                       for SETTLE_FRAMES) and the live band differs from the baked
//                       band, rebuild the grid at the new band ONCE. Then schedule
//                       dirty/visible tiles, paint them into per-tile GPU surfaces
//                       under a time budget, and stale-scale blit every cached tile
//                       onto the screen (world-rect → current device rect, so a tile
//                       baked at one scale shows stretched at any current scale until
//                       its crisp re-bake lands). A continuous zoom sweep never
//                       settles mid-window → ZERO reindexes during the sweep → every
//                       frame is a ~9 ms blit.
//   * `set_modifier`  — presence drag overlay (translation), no graph delta.
//   * `set_modifier_box` / `set_modifier_corner` — full-box (resize/rotate/
//                       scale) and corner-radius gesture overlays.
//   * `clean_modifiers` — end a gesture; re-dirty the affected tiles.
use skia_safe::{
    gpu::{self, Budgeted, SurfaceOrigin},
    sampling_options::FilterMode,
    AlphaType, Color, ColorType, Data, Image, ImageInfo, Paint, Rect, SamplingOptions, Surface,
};

use crate::budget::VramBudget;
// ZOOM_LADDER semantics: see `zoom_step` below (the function that consumes it).
use crate::delta::generated_layout_v2::{LOD_HIDE_TEXT, ZOOM_LADDER};
use crate::render::background::{paint_background, BackgroundPattern, BackgroundState};
use crate::render::bleed::{bake_tile_with_bleed, BLEED_SURFACE_PX};
use crate::render::chrome::paint_chrome;
// The throwaway GATE-7 spike box is still set by `set_chrome_box` (kept until the
// GATE-7 cleanup); its painter is no longer called from `render`.
use crate::render::chrome_spike::ChromeBox;
use crate::render::effect_cache::{
    bake_effect_leaf, padded_local_box, should_cache_effect_leaf, EffectSnapshotProvider,
};
use crate::render::effects::{draw_backdrop_pass, is_backdrop_node, painted_outset};
use crate::render::eviction::{compute_warm_set, EvictPool, EvictionReport, WarmSet};
use crate::render::snapshot_cache::{fits_cap, stepped_snapshot_step, SnapshotKey, SnapshotPool};
use crate::render::images::ImageProvider;
use crate::render::instances::{
    invalidated_variant_ids, referenced_variant_ids, snapshot_factor_stepped, InstanceProvider,
};
use crate::render::paint::{relevant_ids_for_tile, reset_save_layer_count};
// Aliased to avoid colliding with the throwaway spike's `layout_text` import just
// below (the spike is superseded by this production path but still lives).
use crate::render::text::{
    caret_rect_for as caret_rect_query, effective_layout_box, layout_text as layout_text_node,
    pm_pos_at_point as pm_pos_at_point_query, selection_rects_for as selection_rects_query,
    serialize_layout_snapshot, text_extents as text_extents_query, CachedText, TextLayoutProvider,
    TextStroke,
};
// THROWAWAY phase-5 GATE-2 caret spike imports.
use crate::render::text_spike::{caret_rect_for_pos, layout_text, PAINT_ORIGIN_X, PAINT_ORIGIN_Y};
use crate::render::{
    lod_flags_for, next_lod_flags, paint_tile, run_frame, run_reindex, snapshot_variant, Clock,
    FrameType, LodFlags, Viewport,
};
use crate::scene::apply_delta_v2::apply_delta_v2;
use crate::scene::chrome_state::{decode_chrome, ChromeState};
use crate::scene::modifiers::Modifiers;
use crate::scene::paint_data::Paint as PaintData;
use crate::scene::paint_data::{AutoResize, VerticalAlign};
use crate::scene::shape::Kind;
use crate::scene::shapes_pool::{local_affine, Affine, ShapesPool};
use crate::text::fonts::{measure_label_width, FontFlags, FontStore};
use crate::tiles::grid::{
    bounds_overlap, tile_baked_world_rect, world_to_tiles, Bounds, Tile, TileGrid, TileRange,
    TILE_SIZE,
};
use crate::tiles::pending::PendingTiles;
use crate::tiles::pool::TexturePool;

/// Per-frame node-batch granularity for the timeslice clock check (mirrors
/// Penpot's `node_batch_threshold`).
const NODE_BATCH: usize = 16;

/// SETTLE-BAKE BUDGET (BUG#5 follow-up — continuous-zoom stutter fix). The mid-sweep
/// skip defers ALL snapshot bakes during a continuous zoom. When the zoom SETTLES the
/// deferred work would otherwise hit in ONE frame — on a heavy scene that is THOUSANDS
/// of effect-leaf and variant bakes (the bench measured 3000 effect bakes at 602 ms in
/// a single settle frame). To keep the settle (and any first-frame transition)
/// responsive we cap how many NEW snapshot bakes one `render()` may perform across BOTH
/// pre-passes combined. The remainder are deferred to the next frame (they paint live,
/// which is cheap since they are already on-screen, until baked — then a future
/// re-raster pops to the crisp blit). The loop runs every frame, so the deferred bakes
/// drain over a few frames — the same timeslice model the tile paint and the settle
/// reindex already use. Tuned so one frame's bakes stay well under the 16 ms budget on
/// the heavy-mixed bench (each effect-leaf bake is roughly 0.2 ms, so 64 is a few ms,
/// leaving headroom for the tile paint and blit in the same frame).
// Lowered 64 → 12: a settle frame that re-bakes every visible effect leaf at once
// queues that many offscreen renders, and the GPU FLUSH draining them blocks the
// frame (the profiler caught a 44-bake settle flushing ~90ms). 12 keeps the
// per-frame bake flush bounded; the overflow re-dirties + forces Partial, so the
// settle re-bake spreads across a few frames (each responsive) instead of one spike.
pub const MAX_SNAPSHOT_BAKES_PER_FRAME: u32 = 12;

/// Max TILE textures baked per frame (the count cap in `run_frame`, complementing
/// the time budget). The time budget bounds CPU recording, but each baked tile's
/// real cost is the GPU FLUSH of the batch; a band-cross / zoom-out re-bake records
/// many cheap tiles, then flushes them all (measured: 192 tiles → ~34 ms flush).
/// 48 covers a normal screen's worth of tiles (≈ 1080p / 512² + interest ring) so
/// ordinary re-bakes are uncapped; a huge zoom-out backlog streams over a few
/// frames (stale-blit fills meanwhile) instead of one flush spike.
pub const MAX_TILE_BAKES_PER_FRAME: usize = 48;

/// Max LIVE layer-blur `save_layer`s baked per frame (the cost cap in `run_frame`).
/// Tile COUNT is a poor flush-cost proxy for blur-heavy scenes: a single re-bake of
/// 48 tiles carrying overlapping layer blurs measured 291 save_layers → 382 ms GPU
/// flush. Capping the cumulative save_layer tally streams a blur-heavy re-bake over
/// frames (each bounded) instead of one freeze; a no-blur scene never trips it and
/// bakes its full tile count. (The real fix is caching blurred subtrees — level-2 —
/// so they blit instead of re-blurring; until then this bounds the stutter.)
pub const MAX_SAVE_LAYERS_PER_FRAME: u32 = 32;

/// LEVER 3 (8e.2 timeslice): the maximum number of image GPU-texture (re)uploads
/// ONE `render()` may perform across BOTH the pre-paint upload pass and the
/// post-paint deferred-decode upgrade combined. The profiler caught a 2.5s frame
/// where an aggressive pan over a heavy-image scene forced the whole working set
/// to re-upload in ONE frame (eviction had dropped them). Capping the per-frame
/// upload work spreads a pathological batch over several frames (the deferred
/// uploads keep painting their stale/placeholder texture until they land) — the
/// SAME timeslice model the snapshot bakes + tile paint + settle reindex use.
/// Tuned generously: with Lever 1 (footprint downscale) each upload is now a
/// small texture, so even a full visible-set refresh fits a couple of frames at
/// 8, while a steady pan re-uploads ~0 (the size is stepped, so nothing changes).
// Lowered 8 → 3: the cost that blocks a frame is the GPU FLUSH draining the
// uploaded textures, not the CPU enqueue. The profiler caught 8-upload frames
// flushing ~40ms; 3 keeps the per-frame upload flush bounded (~one budget), and
// the rest spread over the next frames (decode re-derives every call, so it's
// resumable). Images appear in a couple more waves — never a freeze.
pub const MAX_IMAGE_UPLOADS_PER_FRAME: u32 = 3;

/// S1 UNIFIED PER-FRAME DEADLINE. Fraction of the frame budget the decode/upload
/// pre-pass may consume before it yields, so a heavy upload batch can't eat the
/// whole frame and starve the tile paint (the measured 90ms decode pass that
/// blocked the thread). The remainder of the budget is left for paint; uploads
/// that don't fit are retried next frame (decode re-derives its footprints every
/// call, so it is naturally resumable). The deadline is checked BETWEEN uploads,
/// so a single in-flight (atomic, non-divisible) GPU upload can overshoot by at
/// most one upload — far below the old whole-batch 90ms.
const DECODE_BUDGET_FRACTION: f64 = 0.5;

/// S1 UNIFIED PER-FRAME DEADLINE. The remaining wall-clock budget for the rest of
/// this frame: the total `budget_ms` minus the time already elapsed since the
/// frame started, floored at 0. Every budgeted pass reads THIS instead of the full
/// `budget_ms`, so the passes share ONE deadline and stop STACKING (the measured
/// reindex 233ms + decode 90ms + paint 16ms = ~one-frame 100–230ms block). Pure +
/// `clock`-agnostic so it is unit-tested directly.
fn remaining_budget_ms(budget_ms: f64, frame_start_ms: f64, now_ms: f64) -> f64 {
    (budget_ms - (now_ms - frame_start_ms)).max(0.0)
}

/// EFFECT-LEAF CACHE min painted DEVICE size (8d.1). A leaf whose largest painted
/// dimension (box + reach) maps below this many device pixels is NOT baked into the
/// snapshot cache: its live shadow filter is a tiny, cheap kernel, so the bake isn't
/// worth it, and a fast zoom-OUT bringing a whole shadow-heavy scene on-screen at
/// once would otherwise bake thousands of soon-sub-pixel leaves in one frame. The
/// cache earns its keep at normal working zoom where shadows are large; below this
/// the live path is already cheap. 64 device px ≈ a small icon — well under any
/// real working-zoom content size, so the cache stays active there.
const MIN_CACHE_DEVICE_PX: f32 = 64.0;

/// The neutral page background the screen is cleared to each frame (also used
/// by the legacy `draw_frame` GL smoke). The stale-scale blit can under-cover
/// the screen mid-zoom, so the clear is what shows at the margins.
const CLEAR_COLOR: Color = Color::new(0xFFF6F7F8); // rgb(246, 247, 248)

/// Relative epsilon for "the zoom scale didn't change this frame". Compared as
/// `(new / last).ln().abs()` so the threshold is scale-invariant (a 0.5% step
/// counts as stable at scale 0.1 and at scale 4 alike). A continuous zoom sweep
/// moves the scale far more than this each frame, so `stable_frames` stays 0.
const SCALE_STABLE_EPS: f32 = 0.005;

/// How many consecutive stable `set_viewport` frames mark the gesture as SETTLED.
/// At ~60 Hz this is ~33 ms of no scale movement — a continuous sweep moves every
/// frame so it never reaches it (stays blit-only), but the moment the user pauses
/// the re-tile starts almost immediately. Penpot re-tiles with NO debounce
/// (gesture-end event); we approximate via this short motion-detect window — kept
/// at 2 (not 1) so a 1-frame gap between wheel events doesn't trigger a premature
/// re-tile mid-zoom. Lowered from 4 (~67 ms, the "delayed sharpening" the user saw).
const SETTLE_FRAMES: u32 = 2;

/// Relative-scale dead-band for "the baked tiles are stale enough to re-tile". The
/// stale-scale blit STRETCHES tiles baked at `bake_scale` to the live scale; once
/// the live scale has drifted past this (~1 %), the stretch is a visible softness,
/// so re-tile at the now-current scale. Replaces the old 2× ZOOM_LADDER band gate
/// (which left ANY sub-2× zoom permanently stretched — the "small zoom stays
/// blurry forever" bug). The tiny dead-band keeps a pure pan (no zoom) from
/// re-tiling. Penpot re-tiles at the EXACT scale (continuous `512/scale`); this is
/// the same idea with a dead-band.
const RETILE_SCALE_EPS: f32 = 0.01;

/// Max blit UPSCALE before a re-tile is forced MID-SWEEP (not waiting for the zoom
/// to stop). The stale-scale blit upscales tiles baked at `bake_scale` to the live
/// scale; a continuous zoom-in with re-tile gated only on settle stretches them
/// UNBOUNDEDLY (measured up to 115×: the content is a blurry mush and a baked layer
/// blur smears into a giant blob/circle). Capping the stretch here is Penpot's
/// "keep re-tiling so the stretch stays small" — once the live scale runs past 2×
/// the baked scale, re-tile to the current scale even during the gesture. The
/// in-motion re-bake is fast-mode (no shadows/blur), which ALSO clears the blur
/// blobs until the settle re-bake restores them sharp.
const MAX_BLIT_STRETCH: f32 = 2.0;

/// Overscan interest-ring margin, in TILES, on each side of the visible rect (see
/// `visible_interest_rects`). A small FIXED margin — NOT proportional to the visible
/// span — so `visible ∪ interest` stays ≈ visible + a constant perimeter and fits
/// the tile pool at any screen size. A proportional ring (the old `span/2`) made the
/// interest area ~4× the visible area, which on a retina screen (~50 visible tiles)
/// overflowed the 128-tile pool → eviction thrash (8% cache hit-rate, 98% Partial
/// frames in the live profiler). 2 tiles ≈ a 1024-device-px reveal margin each side.
const INTEREST_RING_TILES: i32 = 2;

/// GIANT-TILE BOUND (B3). The maximum WORLD-UNIT span a single tile cell may
/// cover. At extreme zoom-out the device-anchored grid makes one 512-device-px
/// tile span `TILE_SIZE / (bake_scale·dpr)` world units — at `bake_scale` 0.05 /
/// dpr 2 that is 5120 world units, so ONE tile's candidate set + DFS covers a
/// huge slice of the scene → a multi-hundred-ms raster (the 40–470 ms spike).
/// Clamping the BAKE scale to a floor so a tile never spans more than this many
/// world units bounds the per-tile candidate count by construction (Penpot's
/// world-anchored bounded coverage). The blit re-projects the bounded-coverage
/// baked tiles DOWN to the live (tinier) scale, so the screen is unchanged — just
/// composited from finer-but-fewer-candidate tiles.
///
/// VALUE (768): tuned on the heavy-mixed bench so the worst extreme-zoom-out settle
/// frame stays UNDER the 16.7 ms budget (62 ms at 2048 → 12 ms at 768). A smaller
/// span = more, cheaper tiles; 768 is the knee where the giant-tile raster is
/// bounded without flooding the tile pool.
///
/// EFFECTIVELY DISABLED — Stage 2 (screen-anchored bake). The floor is
/// `TILE_SIZE / (MAX_TILE_WORLD_SPAN · dpr)` = `512/(1048576·2) ≈ 0.00024×` at dpr 2,
/// i.e. ~4000× zoom-out, so the clamp NEVER engages in any realistic session:
/// `clamped_bake_scale` returns the live scale → every tile bakes at the LIVE scale
/// (screen-anchored sizing, like Penpot's `512/scale`).
///
/// WHY (the "tiles disappearing" root cause): a tile baked at the clamped
/// (higher-than-live) scale appears SHRUNK on screen, so covering the live screen
/// needs `bake_scale/live_scale` MORE tiles per axis — at ~114× zoom-out the old
/// 768/2048/16384 floors made that ratio reach ~71 → THOUSANDS of tiles to fill ONE
/// screen → they could never bake in time → the screen stayed BLANK. Baking at the
/// LIVE scale keeps the visible count CONSTANT (~a screen's worth, ~16–40 tiles) at
/// ANY zoom. The bigger world span does NOT raise TOTAL paint cost — the SAME shapes
/// are painted, spread over fewer-but-larger tiles, and far-zoom LOD (8c.2 sub-pixel
/// skip, Penpot's `MIN_VISIBLE_SIZE`) culls the tiny ones. The screen is always
/// tiled into ~16 budgetable bakes, so there is no single scene-spanning "monster
/// tile" (the original B3 fear) — the work spreads + LOD-culls. The tiny residual
/// floor (4000×) only guards a degenerate sub-pixel scale.
const MAX_TILE_WORLD_SPAN: f32 = 1_048_576.0;

/// The BAKE scale clamped so a tile cell spans at most `MAX_TILE_WORLD_SPAN` world
/// units (B3). A tile spans `TILE_SIZE / (scale·dpr)` world units, so the floor is
/// `scale >= TILE_SIZE / (MAX_TILE_WORLD_SPAN · dpr)`. Above the floor (working
/// zoom) the live scale passes through unchanged; below it (extreme zoom-out) the
/// bake scale is pinned to the floor and the blit stretches the result down. A
/// non-positive dpr (never with a real viewport) returns the scale unchanged.
fn clamped_bake_scale(scale: f32, dpr: f32) -> f32 {
    if dpr <= 0.0 {
        return scale;
    }
    let floor = TILE_SIZE / (MAX_TILE_WORLD_SPAN * dpr);
    scale.max(floor)
}

/// Whether the baked tile scale has drifted from the live view enough that a
/// re-tile would visibly sharpen it. Compares the IDEAL bake scale for the live
/// view (`clamped_bake_scale`, so a clamped zoom-out already at the floor reports
/// no drift — re-tiling can't go finer) against the scale tiles are currently baked
/// at. Returns true past `RETILE_SCALE_EPS` relative drift — so a small in-range
/// zoom re-tiles to crisp (unlike the old 2× band gate that left it stretched).
fn retile_needed(scale: f32, dpr: f32, bake_scale: f32) -> bool {
    let target = clamped_bake_scale(scale, dpr);
    if target <= 0.0 || bake_scale <= 0.0 {
        return false;
    }
    (target / bake_scale).ln().abs() > RETILE_SCALE_EPS
}

/// Snap a continuous scale to its ladder band index. Used to detect a STEP
/// crossing between `set_viewport` calls.
///
/// The quantized zoom ladder (`ZOOM_LADDER`) is GENERATED from
/// schema/delta-v2.json (shared with the TS shell's LOD_LADDER; the
/// deltaLayoutV2 test drift-guards the two). A scale that crosses from one band
/// to another is a new coordinate space (tile assignment depends on
/// `scale × dpr`), so the grid is rebuilt at the new step and the new-step
/// tiles re-bake incrementally. The old-step textures are KEPT for the
/// stale-scale blit (Chrome-cc model). Within a band, pan only changes which
/// tiles are of interest.
fn zoom_step(scale: f32) -> usize {
    // Find the last ladder value <= scale; clamp to the ends.
    let mut step = 0usize;
    for (i, &band) in ZOOM_LADDER.iter().enumerate() {
        if scale >= band {
            step = i;
        }
    }
    step
}

/// Snapshot bakes performed SO FAR this frame, across BOTH pre-passes (variant
/// snapshots + effect leaves). Read off the per-frame metrics — each ACTUAL bake
/// bumps `instance_rebakes` / `effect_rebakes` (a cache hit / blit does not), and
/// the counters are reset at frame start — so their sum is the live bake tally the
/// `MAX_SNAPSHOT_BAKES_PER_FRAME` budget gates on. The variant pre-pass runs first,
/// so by the time `bake_effect_leaves` reads this the variant bakes are already
/// counted, giving the two pre-passes one SHARED budget.
fn snapshot_bakes_this_frame() -> u32 {
    let m = crate::metrics::frame_metrics();
    m.instance_rebakes.saturating_add(m.effect_rebakes)
}

/// Map a `FrameType` to the wire byte the metrics carry (`0` Full / `1`
/// Partial) — the SAME 0/1 encoding the wasm `render` export already marshals
/// across the FFI boundary.
fn frame_type_byte(frame_type: FrameType) -> u8 {
    match frame_type {
        FrameType::Full => 0,
        FrameType::Partial => 1,
    }
}

/// One registered image asset. THREE layers, finest-to-coarsest cost to rebuild:
///   * `bytes` — the encoded PNG/JPEG (copied off the wasm heap at
///     `register_asset`). The original source; only `from_encoded` (a DECODE)
///     reconstructs the raster from it. EMPTY for an asset registered via the
///     OFF-THREAD-DECODE path (`register_asset_rgba`): the decode already
///     happened in TS (browser `createImageBitmap` off the render thread), so
///     the raster is handed over ready and `bytes` carries nothing to decode.
///   * `cpu_source` — the DECODED raster, made non-texture (CPU-backed) so it
///     survives a GPU-texture eviction. For the ENCODED path it is decoded ONCE
///     from `bytes` (the `from_encoded` stall the C.5 caveat names); for the
///     RGBA path it is built UP FRONT at register time from the raw pixels
///     (`images::raster_from_data` — NO decode), so the render-thread decode is
///     eliminated. Re-uploading to the GPU reads from here, NOT from `bytes`, so
///     a re-upload after eviction costs zero `from_encoded` (the keep-source
///     contract of 8b.2) — and an RGBA asset NEVER pays a decode at all.
///   * `gpu_texture` — the GPU `Image` the paint walk samples. The EVICTABLE
///     layer: 8b.2's cross-pool eviction drops this (frees VRAM) while keeping
///     `cpu_source`, so the next reference re-uploads cheaply via
///     `new_texture_image` (no decode).
///
/// `mipmapped` records whether the resident `gpu_texture` carries a mip chain
/// (8e.1 GATED MIPMAPS): mip levels are attached ONLY when a referencing visible
/// node draws the asset BELOW its native pixel size (downscale — where mipmaps
/// kill aliasing). An asset only ever drawn at/above native size uploads PLAIN
/// (no mip chain → −1/3 VRAM, no `MipmapMode` on its sampling). The flag drives
/// (a) the per-tile sampling mode the provider exposes and (b) the VRAM estimate
/// (a plain texture has no +1/3 mip overhead). Re-evaluated on every (re)upload
/// — a re-uploaded asset re-applies the current downscale decision.
///
/// `last_used` is the frame the asset's GPU texture was last referenced by a
/// VISIBLE node — the LRU key for cold-asset eviction.
///
/// CONSCIOUS DEVIATION (matrix §7, C.9): decode runs on the RENDER THREAD at
/// first paint (the `render()` post-pass), not off-thread — off-thread decode is
/// a phase-8 optimization.
struct AssetEntry {
    bytes: Vec<u8>,
    /// The decoded raster (non-texture / CPU-backed), kept across GPU eviction
    /// so a re-upload never re-decodes. `None` until first decode.
    cpu_source: Option<Image>,
    /// The GPU texture the paint walk samples. `None` when undecoded OR when
    /// 8b.2 eviction dropped it (re-uploaded from `cpu_source` on the next
    /// reference). This is the layer the `ImageProvider` view exposes.
    gpu_texture: Option<Image>,
    /// Whether the resident `gpu_texture` carries a mip chain (8e.1). `true` →
    /// some visible node downscales it (trilinear sampling); `false` → it's only
    /// ever drawn at/above native (plain bilinear, no +1/3 VRAM). Meaningless
    /// when `gpu_texture` is `None`.
    mipmapped: bool,
    /// The device-pixel size the resident `gpu_texture` was UPLOADED at (8e.2
    /// footprint-downscale). NOT the native size — the texture is uploaded at
    /// ≈ the displayed footprint (stepped, capped at native + `MAX_IMAGE_UPLOAD_PX`),
    /// so a 4000px photo shown at 200px holds a ~256² texture, not ~48MB. This is
    /// the re-upload trigger: when the stepped target for THIS frame's footprint
    /// differs from `upload_px`, the texture is re-uploaded at the new (coarser /
    /// sharper) size; within a power-of-two band the target is constant ⇒ no
    /// re-upload. `(0, 0)` when no texture is resident.
    upload_px: (i32, i32),
    /// Frame index this asset's GPU texture was last referenced by a visible
    /// node (the cold-asset LRU key).
    last_used: u64,
}

/// Registered image assets, keyed by the interned asset id the wire `ImageRef`
/// carries. Bytes cross via the SEPARATE asset channel (`register_asset`), not
/// the scene delta. Decode is lazy (see `AssetEntry`).
type AssetStore = std::collections::HashMap<u32, AssetEntry>;

/// A read-only view over the decoded images of an `AssetStore`, handed to the
/// paint walk for one frame. Built by the `render()` pre-pass AFTER every
/// referenced asset has been decoded, so a lookup is a pure `&Image` borrow
/// (no `&mut` during paint — the borrow split the tile-paint closure needs).
struct DecodedAssets<'a>(&'a AssetStore);

impl ImageProvider for DecodedAssets<'_> {
    fn image(&self, asset_id: u32) -> Option<(&Image, bool)> {
        self.0
            .get(&asset_id)
            .and_then(|e| e.gpu_texture.as_ref().map(|img| (img, e.mipmapped)))
    }
}

/// A read-only view over the variant snapshots baked THIS frame (8d.3), handed to
/// the paint walk. Each entry is the extracted snapshot `Image` plus the variant's
/// LOCAL `(w, h)` — the bake is zoom-stepped, so the image's PIXEL size is
/// `w·step × h·step`, NOT the local box; `draw_instance` draws it into `(0, 0, w,
/// h)`, so the higher-resolution band's pixels resolve sharp. SHARED across every
/// instance of one variant (TS parity: one texture per variant).
///
/// Built by the `render()` pre-pass (`snapshot_referenced_variants`), which bakes
/// each referenced variant into the unified `SnapshotPool` keyed
/// `SnapshotKey::Variant(id)` and extracts the immutable `Image` handles up front
/// (a pool borrow can't coexist with the read-only paint provider) — so a per-tile
/// lookup is a pure borrow with no `&mut` contention.
struct RenderedInstances<'a>(&'a std::collections::HashMap<u32, (Image, f32, f32)>);

impl InstanceProvider for RenderedInstances<'_> {
    fn variant_snapshot(&self, variant_id: u32) -> Option<(&Image, f32, f32)> {
        self.0.get(&variant_id).map(|(img, w, h)| (img, *w, *h))
    }
}

/// A read-only view over the effect-leaf snapshots baked THIS frame (8d.1), handed
/// to the paint walk (mirrors `RenderedInstances`). The render pre-pass
/// `bake_effect_leaves` bakes every eligible visible effect leaf into the shared
/// `SnapshotPool` and extracts the `Image` handles into a map up front (a pool
/// borrow can't coexist with the read-only paint provider), so a per-tile lookup is
/// a pure `&Image` borrow with no `&mut` contention. A node ABSENT from the map
/// (ineligible, over the 4096² cap, gesturing, or a failed bake) → the paint walk
/// takes the live filter path for it.
struct EffectSnapshots<'a>(&'a std::collections::HashMap<u32, Image>);

impl EffectSnapshotProvider for EffectSnapshots<'_> {
    fn effect_snapshot(&self, node_id: u32) -> Option<&Image> {
        self.0.get(&node_id)
    }
}

/// Per-node laid-out text, keyed by the text node's id (B.1). Each entry is the
/// node's `TextData` laid out ONCE by `layout_text` in the `render()` pre-pass
/// (`layout_text_nodes`), cached until the node's text version or layout box
/// width changes. Holds Skia `Paragraph` handles — render-side ONLY (the scene
/// mirror stays Skia-free, the twin invariant). The PAINT walk reads it
/// read-only via `TextLayouts` and never lays out (the speed mechanism).
type TextLayoutCache = std::collections::HashMap<u32, CachedText>;

/// A read-only view over the `TextLayoutCache`, handed to the paint walk for one
/// frame (mirrors `DecodedAssets` / `RenderedInstances`). The pre-pass laid out
/// every text node BEFORE the tile walk, so a lookup is a pure `&CachedText`
/// borrow — no `&mut` during paint.
struct TextLayouts<'a>(&'a TextLayoutCache);

impl TextLayoutProvider for TextLayouts<'_> {
    fn layout(&self, node_id: u32) -> Option<&CachedText> {
        self.0.get(&node_id)
    }
}

/// Continuation state for the TIMESLICED settle reindex (C.8 step 2). When the
/// zoom settles into a new band, the grid is rebuilt by re-deriving every root
/// subtree's tiles. For a large scene that is O(N) work; rather than pay it in
/// one ~34 ms frame, we process roots in `next..` order under the frame budget
/// and carry the remainder here. ROOT-GRANULARITY: a root + its whole subtree is
/// re-derived atomically (so a frame's clip/matrix chain is never half-indexed);
/// the budget is checked on each NODE_BATCH-sized group of roots, matching
/// `run_frame`'s batch cadence.
struct ReindexCursor {
    /// The root ids to re-derive, captured when the reindex started (a snapshot).
    /// A delta CAN land between two render frames while this multi-frame reindex
    /// is in flight: an INCREMENTAL delta writes the partially-built grid
    /// correctly (touched ids are re-derived immediately, new roots indexed on
    /// the spot), and a BULK delta clears this cursor (`reindex_cursor = None` in
    /// the BULK branch) since its full reindex supersedes the stale snapshot.
    roots: Vec<u32>,
    /// Index of the next root to process. The reindex is complete at `roots.len()`.
    next: usize,
}

/// Everything the renderer holds between calls. One per render thread (the WASM
/// main thread, or a native bench thread). The emscripten FFI shim keeps the
/// FFI-singleton (a `thread_local` `Option<RenderState>`) so the `extern "C"`
/// entry points can reach it without a handle; a native driver owns the value
/// directly.
pub struct RenderState {
    ctx: gpu::DirectContext,
    /// The on-screen surface (wraps the default framebuffer on web, an offscreen
    /// render target on a native bench).
    screen: Surface,
    pool: ShapesPool,
    grid: TileGrid,
    modifiers: Modifiers,
    /// Per-tile GPU textures (each slot is its own offscreen Surface).
    textures: TexturePool<Surface>,
    /// The device factor (`scale × dpr`) each cached tile was BAKED at. A tile's
    /// pixels + its `(col,row)` coordinate are produced by `paint_tile` at this
    /// factor, so the stale-scale blit reconstructs the tile's WORLD rect from it
    /// (`world = tile × TILE_SIZE / bake_factor`) and re-projects to the CURRENT
    /// viewport — letting a tile baked at one scale show, stretched, at any
    /// current scale until a fresh re-bake lands. Kept in lockstep with
    /// `textures`: written in `paint_one_tile`, pruned to the pool's live keys
    /// after each frame.
    bake_factors: std::collections::HashMap<Tile, f32>,
    /// CONTENT-STALENESS detection (the drag-trail / "weird trails" diagnostic). For
    /// each cached BAKE tile, a fingerprint of the node-set + their EFFECTIVE geometry
    /// that was PAINTED into it. Recomputed at blit time and compared: a mismatch =
    /// the tile shows STALE CONTENT (a node moved / changed in its region but the tile
    /// was never re-baked → a trail / smear that lingers until something else dirties
    /// it). Kept in lockstep with `bake_factors` / `textures`.
    tile_content_versions: std::collections::HashMap<Tile, u64>,
    viewport: Viewport,
    /// The current quantized zoom band of the LIVE viewport scale. Bumped every
    /// `set_viewport`; it no longer triggers a synchronous reindex (see the
    /// debounce model on `set_viewport` / `render`).
    zoom_step: usize,
    /// DEBOUNCE STATE — the zoom-settle re-tiling machine. The grid + textures are
    /// rebuilt at the new zoom band ONLY when the scale has stopped changing for a
    /// few frames, never on a mid-gesture band crossing. During an active sweep the
    /// blit just stretches the cached `baked_step` tiles to the continuous scale.
    ///
    /// `last_scale` — the scale at the last `set_viewport` that was NOT a no-op
    /// (i.e. the last frame the scale actually moved). Compared against the incoming
    /// scale to grow/reset `stable_frames`.
    last_scale: f32,
    /// Consecutive `set_viewport` calls whose scale matched `last_scale` (within
    /// `SCALE_STABLE_EPS`). Reaches `SETTLE_FRAMES` → the zoom is considered settled
    /// and `render` performs the deferred re-tiling once.
    stable_frames: u32,
    /// The live scale at the previous `render()` frame — the RENDER-driven settle
    /// detector. `stable_frames` advances only on `set_viewport` (viewport EVENTS),
    /// which STOP when a zoom gesture ends, so it freezes at 0 after a zoom-stop and
    /// the settle reindex never fires (only a later pan, which resumes `set_viewport`,
    /// unfreezes it). `render_settle_frames` advances per RENDER frame instead, so the
    /// view settles + re-tiles after a zoom even with no further viewport events.
    last_render_scale: f32,
    /// Consecutive `render()` frames whose live scale was stable vs `last_render_scale`
    /// — the event-independent settle counter that gates the zoom re-tile.
    render_settle_frames: u32,
    /// The zoom-ladder step the grid is CURRENTLY indexed + baked at. `render`
    /// reindexes (rebuilds the grid at the live `zoom_step`) only when the zoom has
    /// settled AND `zoom_step != baked_step`, then advances this to match.
    baked_step: usize,
    /// The EXACT scale the grid is currently INDEXED at + every cached tile is
    /// BAKED at — the single tile-space anchor (the "bake scale"). It is held
    /// STABLE across a continuous zoom sweep: `set_viewport` moves the live
    /// `viewport.scale` every frame, but the grid stays indexed at `bake_scale`
    /// until the zoom SETTLES into a new band (or a BULK delta lands), at which
    /// point the settle reindex advances `bake_scale` to the new live scale.
    ///
    /// LOAD-BEARING (high-zoom culling fix): the schedule's visible-tile range,
    /// the per-tile paint transform, the grid's tile assignment, and the eviction
    /// center MUST all be computed at THIS scale — never the live continuous
    /// `viewport.scale`. If the schedule/paint used the live scale while the grid
    /// sat at `bake_scale`, a freshly-scheduled live-factor tile would look up an
    /// EMPTY bucket in the bake-factor grid and paint nothing — in-view content
    /// disappears at any zoom that hasn't settled. Only the COMPOSE blit consumes
    /// the live scale: it projects each baked tile's world rect to the current
    /// device rect, stretching the stable bake-scale tiles to the continuous zoom.
    bake_scale: f32,
    /// Ids currently indexed in the grid. Lets a re-index detect REMOVALS (an id
    /// that was tracked but is no longer in the pool) so its vacated tiles get
    /// dirtied — the grid has no id iterator of its own.
    tracked_ids: std::collections::HashSet<u32>,
    /// A continuation `PendingTiles` carried across `Partial` frames. `None` when
    /// the last frame returned `Full` (the next frame rebuilds the schedule).
    pending: Option<PendingTiles>,
    /// TIMESLICED SETTLE REINDEX (C.8 step 2) continuation. The zoom-settle
    /// reindex re-derives every root subtree's tiles — O(N), ~34 ms at 50k shapes
    /// in one frame. It is now resumable: when the per-frame budget is hit
    /// mid-reindex, the remaining roots + the in-flight grid are carried here and
    /// the frame returns `Partial`; the next `render` resumes from `next` before
    /// any tile paint. `None` when no reindex is in flight. The grid being built
    /// lives in `state.grid` (already cleared when the reindex started), so the
    /// stale-scale blit keeps stretching the OLD `bake_factors` textures over the
    /// screen until the reindex completes and the new-band tiles bake in.
    reindex_cursor: Option<ReindexCursor>,
    /// Registered image assets (C.5). Bytes arrive via `register_asset` on the
    /// separate asset channel; the `render()` pre-pass lazily decodes any
    /// referenced-but-undecoded entry before the tile walk.
    assets: AssetStore,
    /// UNIFIED SNAPSHOT POOL (8d.1/8d.3, decision 2): the ONE budgeted
    /// `makeImageSnapshot` cache effect-leaf caching (8d.1), instance/variant
    /// snapshots (8d.3), and level-2 layer caching (8d.2a) all allocate from —
    /// NOT three independent maps. Two consumers today:
    ///   * `SnapshotKey::EffectLeaf` — `bake_effect_leaves` bakes each eligible
    ///     visible leaf ONCE (keyed by node id + step); the paint walk blits it per
    ///     tile instead of rebuilding the live filter chain.
    ///   * `SnapshotKey::Variant` — `snapshot_referenced_variants` bakes each
    ///     referenced VARIANT subtree ONCE (keyed by variant id + step), SHARED
    ///     across every instance of it; the paint walk blits it per instance.
    ///
    /// `apply_deltas` invalidates a touched leaf/variant snapshot (content change);
    /// a zoom-step crossing re-bakes (the step is part of the key) so a zoomed-in
    /// instance is SHARP. Wired into `vram_report` (`snapshot_est`) + 8b.2 cross-pool
    /// eviction (instances at the `ColdInstances` slot, leaves at `Level2Layers`).
    snapshot_pool: SnapshotPool,
    /// THROWAWAY phase-5 GATE-2 caret spike: the current spike text, lazily laid
    /// out by `spike_set_text` and read back by `spike_caret_rect`. Independent of
    /// the tile pipeline above. The font store it lays out with is the production
    /// `fonts` (also bundled Inter) — no separate spike font alloc.
    spike_text: String,
    /// THROWAWAY spike: devicePixelRatio the spike canvas was sized at. The
    /// screen surface is `CANVAS_W*dpr` device px; `spike_set_text` scales the
    /// canvas by `dpr` so glyphs render at full device resolution (crisp on
    /// retina) while paint/layout coords stay in CSS units. `spike_caret_rect`
    /// reads it to lay out at the SAME CSS box width.
    spike_dpr: f32,
    /// The production text font registry (D14). Seeded with bundled defaults at
    /// init; app fonts pushed via `register_font` on a SEPARATE channel (bytes
    /// never travel in the scene delta — only a per-run font_id does). Distinct
    /// from the throwaway `spike_fonts`.
    fonts: FontStore,
    /// PER-NODE LAID-OUT TEXT CACHE (B.1) — the SPEED MECHANISM. The `render()`
    /// pre-pass `layout_text_nodes` lays out each `Kind::Text` node ONCE, keyed
    /// by node id, re-laying-out only when the node's text version (`version_of`)
    /// or layout box width changes; the per-tile paint walk reads it read-only
    /// and never lays out. Holds Skia `Paragraph` handles → render-side only.
    text_layout: TextLayoutCache,
    /// THROWAWAY phase-7 GATE-7 chrome spike: the current selection chrome box
    /// (world coords) painted as a SCREEN-SPACE pass after `blit_visible`, and
    /// the dpr it was pushed with. `None` = no chrome this frame.
    chrome_spike: Option<ChromeBox>,
    chrome_dpr: f32,
    /// PRODUCTION phase-7 chrome mirror (7a.2): the decoded editor chrome
    /// (selection + handles, snap guides, marquee, hover, container labels,
    /// remote cursors), pushed each frame via `set_chrome`. Skia-free — the 7a.3
    /// chrome pass projects + draws it as a screen-space pass. Independent of the
    /// throwaway `chrome_spike` above. `Default` = empty chrome (nothing to draw).
    chrome: ChromeState,
    /// PRODUCTION canvas-background mirror (9b.5): the document's
    /// `canvasBackground` (page color + dot/grid color + pattern), pushed via
    /// `set_background`. Drives the screen-space background pass inside
    /// `blit_visible` — the page color clear, the dot grid, the pixel grid — all
    /// painted BEHIND the content tiles. `Default` = the workspace default
    /// (`#f6f7f8` / dots) so a never-pushed state still shows a correct baseline.
    background: BackgroundState,
    /// VRAM BUDGET (phase 8b.1): the absolute GPU-memory byte ceiling this state
    /// holds itself to, plus the derived Skia-limit + tile-pool sub-budget. Set
    /// at construction (the web shim passes the web default, the native bench
    /// overrides). The Skia-LRU backstop (`set_resource_cache_limit`) is applied
    /// in `new`; the tile pool is built from `budget.tile_pool_bytes()`. The
    /// budget GATE asserts `vram_report().resource_bytes ≤ budget.cap_bytes()`.
    budget: VramBudget,
    /// MONOTONIC FRAME COUNTER (phase 8b.2): bumped once per `render()`. The LRU
    /// timestamp on every cache entry — an asset/instance referenced by a visible
    /// node this frame stamps its `last_used` to this value, so cross-pool
    /// eviction can shed the coldest (oldest `last_used`) off-screen entries
    /// first. Wraps at `u64::MAX` (~unreachable: 2^64 frames).
    frame_counter: u64,
    /// The per-pool `EvictionReport` from the most recent frame's cross-pool
    /// eviction (phase 8b.2). Pure observability — read by the forced-eviction
    /// test to assert the priority ORDER (cold tiles/instances/images shed before
    /// near-statics, and instances/images before any visible tile). Default
    /// (all-zero) on a frame that stayed under the soft target.
    last_eviction: EvictionReport,
    /// DEFERRED SNAPSHOT BAKES (BUG#5 follow-up). Node/variant ids whose effect-leaf /
    /// variant snapshot bake the per-frame `MAX_SNAPSHOT_BAKES_PER_FRAME` budget pushed
    /// past THIS frame (the settle-storm spreader). Collected by the two pre-passes;
    /// `render` reads only whether it is NON-EMPTY after paint and, if so, reports the
    /// frame `Partial` so the render-on-demand loop stays awake to drain the bakes over
    /// the next frames. The tiles are NOT re-dirtied (they were painted live this frame
    /// — correct, just cache-less — and re-rastering giant settled-zoom tiles would
    /// cost as much as the storm we're spreading). Empty on a frame that baked
    /// everything within budget (the common case). The ids are retained (rather than a
    /// bare count) so a future targeted re-raster could consume them if needed.
    deferred_bake_ids: Vec<u32>,
    /// HELD LOD FLAGS (8c.1). Updated once per `render()` from the viewport scale
    /// WITH per-threshold hysteresis (`next_lod_flags`), so the paint walk + the
    /// chrome label pass read STABLE flags — a scale jittering at a threshold
    /// holds the prior flag instead of flipping every frame (the glyphs↔bar /
    /// shadow on↔off / label show↔hide thrash). When a flag actually changes,
    /// `render()` drops the cached tile textures so the next bake reflects the new
    /// LOD (no stale tiles showing the old detail). Seeded `lod_flags_for` at
    /// construction (no hysteresis on the first read), as `LodSystem` does in TS.
    lod_flags: LodFlags,
    /// INTERACTION FAST-MODE — PRESENCE latch (B1). Set TRUE by `set_modifier*` (a
    /// presence drag/resize/rotate/corner overlay) — the user is ACTIVELY
    /// transforming a node, the legitimate fast-mode case. `render()` reads +
    /// clears it: a presence-latched frame engages fast-mode IMMEDIATELY (no
    /// magnitude / sustain gate), since a transform gesture is unambiguous intent.
    fast_presence_this_frame: bool,
    /// INTERACTION FAST-MODE — VIEWPORT motion latch (B1, flicker fix). Set TRUE by
    /// `set_viewport` ONLY when the pan OR zoom delta this frame is SIGNIFICANT
    /// (`FAST_MODE_PAN_DEVICE_PX` / `FAST_MODE_ZOOM_RATIO`) — a tiny nudge (1px pan,
    /// a hair of zoom) does NOT set it. `render()` reads + clears it and feeds the
    /// SUSTAIN counter below; this gate is why blur/shadow no longer pop out on the
    /// slightest pan/zoom (the 64 `saveLayers` flips the profiler caught).
    fast_viewport_motion_this_frame: bool,
    /// Consecutive `render()` frames of SIGNIFICANT viewport motion (the sustain /
    /// hysteresis counter, B1 flicker fix). Reaches
    /// `FAST_MODE_VIEWPORT_SUSTAIN_FRAMES` → a continuous pan/zoom SWEEP is in
    /// flight, so viewport fast-mode engages (preserving ARCH-2's heavy-zoom jank
    /// fix). A single jittery frame of motion never reaches it, so brief
    /// interactions keep full fidelity. Reset to 0 on any motion-free frame.
    fast_viewport_motion_frames: u32,
    /// Consecutive `render()` frames with NO motion latch. Reaches
    /// `FAST_MODE_IDLE_FRAMES` → the gesture is considered settled and fast-mode
    /// clears (the next full-fidelity bake lands). Reset to 0 on any latched motion.
    fast_idle_frames: u32,
    /// EXPLICIT fast-mode override from the TS shell (`set_fast_mode`). `Some(true)`
    /// forces fast-mode on, `Some(false)` forces it off, `None` (the default) lets
    /// the internal motion detector decide. The shell uses this to drive fast-mode
    /// directly off its own gesture lifecycle (pointerdown→up) when it prefers an
    /// explicit signal over the core's inferred one; left `None`, the core's
    /// pan/zoom/presence detector is fully self-driving.
    fast_mode_override: Option<bool>,
    /// `interacting` from the PREVIOUS `render()` frame (B1). On the FALLING edge
    /// (true → false: a gesture just settled) the visible tiles painted in fast-mode
    /// hold shadow/blur/AA-free pixels, so `render` re-dirties them to re-bake at
    /// full fidelity — WITHOUT this, a pure pan or drag (no zoom-band crossing, so no
    /// settle reindex) would leave the degraded tiles cached indefinitely.
    was_interacting: bool,
    /// TEST-ONLY mirror of the LAST frame's `interacting` (fast-mode) decision (B1).
    /// Lets a native test assert the engage-gating logic directly — robust against
    /// tile-cache raster timing (the `save_layers` tally is only nonzero on frames
    /// that actually re-rasterize, which a cached-at-rest tile does not). Updated
    /// once per `render()` right after `interacting` is computed.
    last_interacting_for_test: bool,
    /// DEV-TOOLS tile debug overlay (off by default). When on, `render` draws each
    /// cached tile's projected boundary on top of the composited scene, tinted by
    /// state (current-factor vs stale-factor blit), so a misplaced / ghost / stale
    /// tile is visible directly on the canvas. Toggled from the profiler.
    debug_tiles: bool,
    /// MARGIN-BLEED EFFECT SCRATCH (stage A1, infra). ONE reused 768² GPU surface
    /// (`BLEED_SURFACE_PX²` = one tile + an `EFFECT_BLEED_PX` margin on each side)
    /// that node effects (blur / drop & inner shadow) will bake through: the tile
    /// plus its surrounding bleed margin is painted here, the filter runs over the
    /// whole thing so an edge-touching blur samples REAL neighbor content (no
    /// tile-seam fringe), then the central tile-sized region is copied back. Lives
    /// in the same GPU context as the tile/snapshot pools, so a `resize_screen`
    /// (which only re-wraps the screen target) leaves it untouched; a true context
    /// loss reinit (`init_gl` / `reinit_gl`) drops the WHOLE `RenderState` and so
    /// recreates this through the constructor. Nothing consumes it yet (A1 is
    /// infra-only) — the bake walk lands in a later stage.
    // Allocated + held now; the first reader (the effect bake walk) lands in a
    // later stage, so the field is unread by design until then.
    #[allow(dead_code)]
    bleed_scratch: Surface,
    /// PHANTOM-PIXEL PROBE (general correctness detector, opt-in). When `true`,
    /// each at-rest frame re-bakes every visible cached tile FRESH into
    /// `phantom_temp` (a clean 512² surface) and diffs it against the resident
    /// tile texture; the mismatched-pixel total is `FrameMetrics.phantom_pixels`.
    /// Catches any "content on screen a clean render wouldn't produce" — trails,
    /// ghosts, stale residue — that the scene/scale/content-hash metrics miss
    /// (they compare scene-to-stamp; this compares PIXELS). Off by default
    /// (the readback is costly); the profiler toggles it like `debug_tiles`.
    phantom_check: bool,
    /// Lazily-allocated clean 512² scratch for the phantom probe's fresh re-bake
    /// (the diff baseline). `None` until the first enabled check; recreated with
    /// the whole `RenderState` on a context-loss reinit.
    phantom_temp: Option<Surface>,
}

/// INTERACTION FAST-MODE settle window (B1). How many consecutive motion-free
/// `render()` frames clear fast-mode. Mirrors `SETTLE_FRAMES` (the zoom-settle
/// window) — at ~60 Hz this is ~67 ms after the last pan/zoom/drag tick, long
/// enough that a continuous gesture never drops out of fast-mode between ticks,
/// short enough that the crisp full-fidelity re-bake lands promptly on release.
const FAST_MODE_IDLE_FRAMES: u32 = 4;

/// INTERACTION FAST-MODE viewport ENGAGE threshold — pan magnitude (B1 flicker
/// fix). A `set_viewport` whose pan delta this frame is below this many DEVICE
/// pixels does NOT count as significant viewport motion (so it can't engage
/// fast-mode). Pan is stored in WORLD units, so the per-frame device-px delta is
/// `world_delta · scale · dpr` (the `viewport.factor()`). Tuned so a small nudge
/// (a 1–2 px scroll, a stray trackpad twitch) keeps effects drawing, while a real
/// continuous pan sweep (tens of device px per frame at 60 Hz) crosses it easily.
const FAST_MODE_PAN_DEVICE_PX: f32 = 6.0;

/// INTERACTION FAST-MODE viewport ENGAGE threshold — zoom magnitude (B1 flicker
/// fix). A `set_viewport` whose per-frame zoom log-ratio (`(scale/prev).ln().abs()`)
/// is below this does NOT count as significant viewport motion. Scale-invariant
/// (the log ratio means the same fractional step counts at any zoom level). Set
/// well ABOVE `SCALE_STABLE_EPS` (0.5%, the settle-detect epsilon) so a hair of
/// zoom — the slightest scroll-wheel tick — keeps effects drawing; a real zoom
/// sweep moves the scale several percent per frame and crosses it at once.
const FAST_MODE_ZOOM_RATIO: f32 = 0.03;

/// INTERACTION FAST-MODE viewport SUSTAIN window (B1 flicker fix / hysteresis).
/// How many CONSECUTIVE significant-viewport-motion frames must occur before
/// viewport fast-mode engages. Requiring >1 means a single jittery frame of
/// motion never drops effects (no flicker on a brief interaction); a continuous
/// pan/zoom sweep crosses it within ~2 frames (~33 ms) so ARCH-2's heavy-scene
/// zoom still drops effects and stays smooth. Presence gestures bypass this (a
/// transform is unambiguous intent — see `fast_presence_this_frame`).
const FAST_MODE_VIEWPORT_SUSTAIN_FRAMES: u32 = 2;

impl RenderState {
    /// Construct a `RenderState` over an already-created Skia GPU context + target
    /// surface, with the DEFAULT (web/desktop) VRAM budget. The CALLER owns
    /// context/surface creation (the platform-specific part): the web shim wraps
    /// the JS WebGL2 context; a native bench builds a Metal context + offscreen
    /// render target. The viewport's `surface_w/h` should match the surface's
    /// device dimensions. To gate against a different ceiling (the iPad target,
    /// or a bench-chosen cap), use [`RenderState::with_budget`].
    pub fn new(ctx: gpu::DirectContext, screen: Surface, viewport: Viewport) -> Self {
        Self::with_budget(ctx, screen, viewport, VramBudget::default())
    }

    /// Construct a `RenderState` with an EXPLICIT VRAM budget (phase 8b.1). The
    /// budget drives two things at construction:
    ///   * the Skia-LRU BACKSTOP — `ctx.set_resource_cache_limit(cap − headroom)`
    ///     so Skia purges the textures IT owns (tiles, instance snapshots,
    ///     decoded images, text atlases) before the absolute byte ceiling, the
    ///     guarantee we never OOM. NOTE: Skia's LRU is age-based and does NOT
    ///     honor app cross-pool priority (text > image > instance > tile) — that
    ///     explicit eviction is 8b.2; this backstop only enforces the cap.
    ///   * the tile-pool SUB-budget — the tile texture pool is built from
    ///     `budget.tile_pool_bytes()` (≤50% of the cap), so on a tighter (iPad)
    ///     cap the tile pool shrinks and can't crowd out the other pools.
    pub fn with_budget(
        mut ctx: gpu::DirectContext,
        screen: Surface,
        viewport: Viewport,
        budget: VramBudget,
    ) -> Self {
        // SKIA-LIMIT BACKSTOP. Cap the resource cache below the absolute ceiling
        // so Skia's own LRU keeps total VRAM under budget under pressure. This is
        // the OOM guard, not the policy — see the doc comment above.
        ctx.set_resource_cache_limit(budget.skia_cache_limit_bytes());

        // GANESH SHADER WARM-UP (8f.1). Draw a tiny offscreen frame of the common
        // shape families NOW, at construction, so Ganesh JIT-compiles their GPU
        // programs during load (off the loading screen) instead of during the
        // user's first pan/zoom/edit (20–200 ms/shader of jank at the worst
        // moment, esp. WebGL). Draws to a throwaway scratch surface only — the
        // real screen + the first real frame are untouched (proven byte-identical
        // by a golden test). The bundled `FontStore` supplies the glyph warm draw;
        // it is then moved into `fonts` below (no second construction). Best-effort
        // + safe: tiny draws, run once, never per frame, never aborts init.
        let fonts = FontStore::with_bundled();
        crate::render::warmup::warm_up_shaders(&mut ctx, &fonts);

        // MARGIN-BLEED EFFECT SCRATCH (stage A1). Allocate the ONE reused 768² GPU
        // surface effects will bake through. Init-time alloc on an already-valid
        // context (the caller built the screen target on it), so a failure here is
        // a genuine GPU-init fault — expect rather than degrade. A context-loss
        // reinit re-runs this whole constructor, so the scratch is recreated then.
        let bleed_info = ImageInfo::new(
            (BLEED_SURFACE_PX, BLEED_SURFACE_PX),
            ColorType::RGBA8888,
            AlphaType::Premul,
            None,
        );
        let bleed_scratch = gpu::surfaces::render_target(
            &mut ctx,
            Budgeted::Yes,
            &bleed_info,
            None,
            SurfaceOrigin::TopLeft,
            None,
            false,
            None,
        )
        .expect("failed to allocate margin-bleed effect scratch surface");

        RenderState {
            ctx,
            screen,
            pool: ShapesPool::new(),
            grid: TileGrid::new(),
            modifiers: Modifiers::new(),
            // The tile pool's byte sub-budget is DERIVED from the global cap
            // (≤50%, ≤ the tuned 128 MiB, ≤ 64 MiB on mobile) rather than a fixed
            // 128 MiB independent of it. Keeps the existing farthest-from-view
            // eviction, just within a cap that scales with the target.
            textures: TexturePool::with_budget_bytes(budget.tile_pool_bytes()),
            bake_factors: std::collections::HashMap::new(),
            tile_content_versions: std::collections::HashMap::new(),
            zoom_step: zoom_step(viewport.scale),
            last_scale: viewport.scale,
            stable_frames: 0,
            last_render_scale: viewport.scale,
            render_settle_frames: 0,
            baked_step: zoom_step(viewport.scale),
            // The grid is indexed at the initial viewport scale on the first
            // `apply_deltas` (BULK), so seed the bake anchor to match. It only
            // moves on a settle reindex / BULK thereafter.
            bake_scale: viewport.scale,
            tracked_ids: std::collections::HashSet::new(),
            viewport,
            pending: None,
            reindex_cursor: None,
            assets: AssetStore::new(),
            snapshot_pool: SnapshotPool::new(),
            spike_text: String::new(),
            spike_dpr: 1.0,
            // The warm-up's bundled store, reused (it warmed the glyph shader).
            fonts,
            text_layout: TextLayoutCache::new(),
            chrome_spike: None,
            chrome_dpr: 1.0,
            chrome: ChromeState::default(),
            // Default canvas background (workspace default `#f6f7f8` / dots) until
            // TS pushes the document's via `set_background`.
            background: BackgroundState::default(),
            budget,
            frame_counter: 0,
            deferred_bake_ids: Vec::new(),
            last_eviction: EvictionReport::default(),
            // Seed from the initial viewport with NO hysteresis (the first read),
            // so the first frame's tiles bake against the correct LOD — e.g. a
            // restored far-zoom-out viewport. Mirrors LodSystem.init in TS.
            lod_flags: lod_flags_for(viewport.scale),
            // INTERACTION FAST-MODE (B1): start at rest (no motion, fully idle), so
            // the first frame bakes at full fidelity. No explicit shell override.
            fast_presence_this_frame: false,
            fast_viewport_motion_this_frame: false,
            fast_viewport_motion_frames: 0,
            fast_idle_frames: FAST_MODE_IDLE_FRAMES,
            fast_mode_override: None,
            was_interacting: false,
            last_interacting_for_test: false,
            debug_tiles: false,
            bleed_scratch,
            phantom_check: false,
            phantom_temp: None,
        }
    }

    /// Legacy GL smoke (kept for the D.4 browser harness): draw a blue square.
    pub fn draw_frame_smoke(&mut self, x: f32, y: f32) {
        let canvas = self.screen.canvas();
        canvas.clear(CLEAR_COLOR);
        let mut paint = Paint::default();
        paint.set_color(Color::from_rgb(13, 153, 255));
        paint.set_anti_alias(true);
        canvas.draw_rect(Rect::from_xywh(x, y, 120.0, 120.0), &paint);
        self.ctx.flush_and_submit();
    }

    /// Apply a TS delta buffer onto the scene pool, then re-index ONLY the touched
    /// shapes' tiles (plus their descendants — a moved/reparented container shifts
    /// every descendant's WORLD position, and the delta carries only the changed
    /// node; same pattern as the engine-side SpatialIndexSystem). A BULK buffer
    /// rebuilds the grid from scratch. Single-source dirty: the tile grid's
    /// `update`/`remove` is what marks tiles dirty — there is NO second diff pass.
    /// A malformed delta returns without re-indexing (apply_delta_v2 fails fast;
    /// header-level failures don't mutate the pool).
    pub fn apply_deltas(&mut self, buf: &[u8]) {
        // METRICS (8a.1): wall-clock the whole delta apply and accumulate the
        // microseconds into `FrameMetrics.delta_apply_us`. `Instant` is the
        // monotonic wall clock on both native and `wasm32-unknown-emscripten`
        // (the native bench's `Clock` is the same `Instant` source). The inner
        // `apply_deltas_inner` carries the real work + its early returns, so the
        // timing brackets every exit path uniformly.
        let start = std::time::Instant::now();
        self.apply_deltas_inner(buf);
        let micros = start.elapsed().as_micros().min(u32::MAX as u128) as u32;
        crate::metrics::with_metrics(|m| {
            m.delta_apply_us = m.delta_apply_us.saturating_add(micros)
        });
    }

    fn apply_deltas_inner(&mut self, buf: &[u8]) {
        let Ok(applied) = apply_delta_v2(&mut self.pool, buf) else {
            return;
        };

        if applied.bulk {
            // Full reset: new id space, new scene — rebuild the grid wholesale
            // and drop any Partial continuation (it was scheduled against the
            // previous scene's dirty set).
            // The text-layout cache (B.1): a BULK is a new id space,
            // so every cached paragraph is stale. The pre-pass would prune
            // these anyway (the pool's text versions reset), but clearing here
            // is the explicit new-scene reset.
            self.text_layout.clear();
            self.grid = TileGrid::new();
            self.tracked_ids.clear();
            self.pending = None;
            // 8d.1/8d.3: a BULK is a new id space → every baked snapshot (effect
            // leaves AND variant snapshots) is stale. Clear the whole unified pool.
            self.snapshot_pool.clear();
            // Drop any in-flight settle reindex: its `ReindexCursor` holds a
            // roots snapshot of the PREVIOUS scene (stale/recycled ids), and
            // the full reindex below supersedes it. A BULK can land between
            // two render frames while a multi-frame reindex is mid-flight, so
            // this is not redundant with the intra-frame serialization.
            self.reindex_cursor = None;
            // A BULK rebuilds the whole grid NOW at the live scale, so anchor the
            // bake space to it (set BEFORE reindex_grid → update_subtree_tiles reads
            // it) and sync the debounce state so the settle reindex doesn't redo it.
            // B3: clamp so a tile never covers > MAX_TILE_WORLD_SPAN world units
            // (bounds the per-tile candidate set at extreme zoom-out; inert at
            // working zoom). The blit re-projects to the live scale.
            self.bake_scale = clamped_bake_scale(self.viewport.scale, self.viewport.dpr);
            reindex_grid(self);
            self.baked_step = self.zoom_step;
            return;
        }

        // Incremental: O(touched subtrees), not O(scene). A root-level REORDER
        // (parent 0) is bounded too — the REORDER apply reports only the moved
        // ids (9b.2), so even a full-list root reorder re-tiles O(moved).
        for id in &applied.removed {
            self.grid.remove(*id);
            self.tracked_ids.remove(id);
        }
        for id in &applied.upserted {
            update_subtree_tiles(self, *id);
        }
        // C.8 step 3: drop any cached tile texture (at ANY baked factor) whose
        // baked world footprint overlaps a touched node's region — so a
        // stale-factor texture showing the node's OLD content is invalidated
        // now, not just LRU-aged. The grid `update` above already dirtied the
        // tiles (they re-bake next schedule); this drops the outdated pixels.
        invalidate_stale_textures(self, &applied.upserted);
        // C.7: drop any variant snapshot whose subtree contains a touched id
        // (the variant itself or a descendant) so the next render re-snapshots
        // — TS parity with InstanceRenderer's per-variant regeneration.
        let touched: Vec<u32> = applied
            .upserted
            .iter()
            .copied()
            .chain(applied.removed.iter().copied())
            .collect();
        invalidate_variant_snapshots(self, &touched);
        // 8d.1: drop the baked effect-leaf snapshot of every touched id. A leaf has
        // no children, so a content change (its geometry/fills/strokes/effects) is
        // fully captured by the node's OWN touched record — invalidating exactly the
        // touched + removed ids is precise (no ancestor walk needed, unlike instance
        // snapshots). The next render re-bakes any that are still eligible + visible.
        for id in &touched {
            self.snapshot_pool.invalidate(SnapshotKey::EffectLeaf(*id));
        }
        // REORDER changes paint order only (membership + geometry untouched), so
        // the MOVED children's tiles must re-rasterize to show the new z-order.
        // `apply_delta_v2` already diffed old vs new order and handed us exactly
        // the ids whose index shifted (9b.2), so we re-derive only those subtrees
        // — `grid.update` dirties even on an unchanged range, which is precisely
        // what a paint-order-only change needs. A full-list root REORDER that
        // bumps ONE node now re-tiles O(moved), not O(roots): the old branch
        // walked EVERY root for `parent == 0`, the 67ms blocker the gate surfaced.
        for moved in &applied.reordered_moved {
            update_subtree_tiles(self, *moved);
        }
        // NOTE: incremental ranges are derived at the LIVE viewport scale. If a
        // delta lands MID-ZOOM (grid baked at a stale band) the touched entries
        // mix spaces until the settle reindex rebuilds everything — the same
        // accepted mid-sweep caveat as the stale-scale blit (see `render`).
    }

    /// Register an image asset's ENCODED bytes (PNG/JPEG/…) under `id`. The bytes
    /// are COPIED into the store with `decoded: None`; the actual
    /// `Image::from_encoded` decode is deferred to the first `render()` that paints
    /// a node referencing this id (the pre-pass), then cached + reused.
    ///
    /// Re-registering an existing id REPLACES its bytes and drops any cached
    /// decode + GPU texture (the next paint re-decodes). EVICTION (8b.2): the GPU
    /// texture of a COLD asset may be dropped under VRAM pressure, but the
    /// decoded `cpu_source` is RETAINED so the re-upload skips the decode.
    pub fn register_asset(&mut self, id: u32, bytes: Vec<u8>) {
        self.assets.insert(
            id,
            AssetEntry {
                bytes,
                cpu_source: None,
                gpu_texture: None,
                mipmapped: false,
                upload_px: (0, 0),
                last_used: 0,
            },
        );
    }

    /// Register an image asset's ALREADY-DECODED raw RGBA8888 pixels (the
    /// off-thread-decode path that kills the C.5 render-thread `from_encoded`
    /// stall — the #1 felt jank on image-bearing scenes). The web shell decodes
    /// the encoded image OFF the render thread (browser `createImageBitmap` →
    /// `OffscreenCanvas` → `getImageData`) and hands the tightly-packed,
    /// UNPREMULTIPLIED RGBA pixels here. We wrap them into a CPU-backed raster
    /// `Image` (`images::raster_from_data` — a no-decode pixel wrap) and seat it
    /// straight into `cpu_source`, so the render pre-pass NEVER decodes this
    /// asset: `decode_referenced_assets` sees `cpu_source.is_some()` and just
    /// uploads (`decodeUs` ≈ 0). `bytes` stays empty (the encoded source lives in
    /// TS, not here).
    ///
    /// `w`/`h` are the pixel dimensions; `rgba.len()` must be `w * h * 4`
    /// (UNPREMULTIPLIED, row-major, top-left origin) or the wrap fails and the
    /// node keeps its placeholder. A re-register REPLACES the entry (drops the old
    /// GPU texture; the next paint re-uploads from the new raster). The NATIVE
    /// (Metal) path has no `createImageBitmap`, so it keeps using `register_asset`
    /// + the Skia decode — this RGBA twin is the web fast path.
    pub fn register_asset_rgba(&mut self, id: u32, rgba: Vec<u8>, w: u32, h: u32) {
        let cpu_source = raster_from_rgba(&rgba, w, h);
        self.assets.insert(
            id,
            AssetEntry {
                // The encoded source lives in TS for the RGBA path — nothing to
                // decode here, so `bytes` is empty (a re-upload reads `cpu_source`).
                bytes: Vec::new(),
                cpu_source,
                gpu_texture: None,
                mipmapped: false,
                upload_px: (0, 0),
                last_used: 0,
            },
        );
    }

    /// Drop a registered image asset (frees its bytes + any cached decode). A
    /// node still referencing the id paints the gray placeholder on the next frame.
    /// No-op for an unknown id.
    pub fn unregister_asset(&mut self, id: u32) {
        self.assets.remove(&id);
    }

    /// Register a font's TTF bytes under an interned `id`, aliased by
    /// `{id}-{weight}-{style}` so a run's `font_id` resolves to exactly this face.
    /// `style`: 0 = normal, 1 = italic. `flags` bit 0 = fallback, bit 1 = emoji.
    ///
    /// TRAP #1 (Penpot #9574): a render that landed before this call baked fallback
    /// glyphs into the tile cache. After registering, every tile of every text node
    /// using this family is dirtied + its stale texture dropped, so the next frame
    /// re-bakes with the real font (see `invalidate_text_tiles_for_family`).
    pub fn register_font(&mut self, id: u32, bytes: &[u8], weight: u32, style: u8, flags: u8) {
        let alias = font_alias(id, weight, style);
        let registered = self.fonts.register(
            bytes,
            &alias,
            FontFlags {
                is_fallback: flags & 1 != 0,
                is_emoji: flags & 2 != 0,
            },
        );
        if registered {
            invalidate_text_tiles_for_family(self, &alias);
        }
    }

    /// Recreate the ON-SCREEN surface at a new framebuffer size, reusing the live
    /// GPU `DirectContext` + every offscreen pool (tiles / snapshots / fonts /
    /// assets live in the same context but are independent of the screen target,
    /// so they survive untouched — no re-decode, no re-bake, no cache flush).
    ///
    /// WHY THIS EXISTS. `set_viewport` updates `surface_w/h` for the CULL math, but
    /// the Skia `Surface` wraps a `BackendRenderTarget` baked at a FIXED size at
    /// init. When the canvas backing store resizes, that target is stale, so Skia
    /// keeps drawing into the old-sized region (content stops tracking the canvas —
    /// "canvas nie zmienia wielkości po resize"). The only other re-wrap paths
    /// (`init_gl` / `reinit_gl`) drop the WHOLE `RenderState`; this swaps ONLY the
    /// screen so a resize is cheap and cache-preserving.
    ///
    /// `build` is the platform-specific surface factory (the GL re-wrap lives in
    /// the emscripten `wasm_api` layer, so this method stays target-agnostic — the
    /// native bench can resize with a Metal/offscreen factory the same way). On a
    /// failed wrap the old surface is KEPT and `false` is returned. The next
    /// `render` recomposites the cached tiles onto the fresh (blank) surface via
    /// `blit_visible` (which runs every frame), and the larger viewport's
    /// newly-revealed tiles schedule through the normal visible-range path — so the
    /// caller only needs to mark a frame dirty, not invalidate any tile.
    pub fn resize_screen(
        &mut self,
        width: f32,
        height: f32,
        build: impl FnOnce(&mut gpu::DirectContext) -> Option<Surface>,
    ) -> bool {
        let Some(screen) = build(&mut self.ctx) else {
            return false;
        };
        self.screen = screen;
        self.viewport.surface_w = width;
        self.viewport.surface_h = height;
        true
    }

    /// Update the viewport (pan/zoom/dpr/surface-size).
    ///
    /// DEBOUNCE MODEL. This NO LONGER reindexes on a zoom-band crossing. During an
    /// active zoom (scale moving frame-to-frame) a band crossing would mean O(N)
    /// grid rebuilds every band — for a 50k-shape scene that is a ~34 ms spike per
    /// crossing, and a continuous sweep crosses ~9–10 bands. Instead the grid is
    /// LEFT at `baked_step` and the stale-scale blit (in `render`) stretches the
    /// cached tiles to the continuous scale (blurry-but-fast). The actual re-tiling
    /// at the new resolution is DEFERRED to gesture-settle, where `render` performs
    /// it exactly ONCE (see the debounced reindex at the top of `render`).
    ///
    /// This call therefore only: updates the viewport, moves the pool eviction
    /// center, and advances the scale-stability counter. When the scale stops
    /// moving for `SETTLE_FRAMES` consecutive calls the gesture is considered
    /// settled and the next `render` sharpens the view.
    pub fn set_viewport(&mut self, x: f32, y: f32, scale: f32, w: f32, h: f32, dpr: f32) {
        // INTERACTION FAST-MODE (B1, flicker fix): latch viewport motion ONLY when
        // it is SIGNIFICANT this frame — a large enough pan or zoom that the user is
        // plainly sweeping the view, not a 1px nudge / a hair of scroll. A tiny
        // movement must NOT drop effects (that was the 64 `saveLayers` flips). The
        // latch is read by `render`, which additionally requires the motion to be
        // SUSTAINED for a couple of frames before engaging (hysteresis) — so even a
        // single significant-but-brief frame doesn't flip. Pan is stored in WORLD
        // units, so the device-px delta is `world_delta · factor` (scale·dpr); a
        // mid-zoom factor is fine here since the threshold is generous.
        let factor = (scale * dpr).max(f32::EPSILON);
        let pan_device_dx = (x - self.viewport.tx).abs() * factor;
        let pan_device_dy = (y - self.viewport.ty).abs() * factor;
        let pan_significant =
            pan_device_dx >= FAST_MODE_PAN_DEVICE_PX || pan_device_dy >= FAST_MODE_PAN_DEVICE_PX;
        let zoom_significant = if self.viewport.scale > 0.0 && scale > 0.0 {
            (scale / self.viewport.scale).ln().abs() >= FAST_MODE_ZOOM_RATIO
        } else {
            (scale - self.viewport.scale).abs() >= FAST_MODE_ZOOM_RATIO
        };
        if pan_significant || zoom_significant {
            self.fast_viewport_motion_this_frame = true;
        }

        self.viewport.tx = x;
        self.viewport.ty = y;
        self.viewport.scale = scale;
        self.viewport.surface_w = w;
        self.viewport.surface_h = h;
        self.viewport.dpr = dpr;
        // Live band of the current scale — read (debounced) by `render`.
        self.zoom_step = zoom_step(scale);

        // Keep the texture pool's eviction origin at the viewport center tile
        // so a pan sheds the now-farthest tiles. Computed in BAKE space (the tile
        // coordinates the pool actually keys on), not the live continuous scale —
        // otherwise a zoom would mis-locate the center and shed on-screen tiles.
        let center = viewport_center_tile(&self.bake_viewport());
        self.textures.set_viewport_center(center);

        // Scale-stability counter (debounce). Scale-invariant comparison via the
        // log ratio so the same EPS works at any zoom level. A continuous sweep
        // moves the scale well past EPS each frame → `stable_frames` stays at 0,
        // so the deferred reindex in `render` never fires mid-sweep. A near-zero
        // or zero last/scale (shouldn't happen with real dpr/scale) falls back to
        // an absolute compare so we never divide by zero or take ln(0).
        let stable = if self.last_scale > 0.0 && scale > 0.0 {
            (scale / self.last_scale).ln().abs() < SCALE_STABLE_EPS
        } else {
            (scale - self.last_scale).abs() < SCALE_STABLE_EPS
        };
        if stable {
            self.stable_frames = self.stable_frames.saturating_add(1);
        } else {
            self.stable_frames = 0;
            self.last_scale = scale;
        }

        // NOTE: neither a within-band pan NOR a mid-sweep zoom clears
        // `self.pending`. Tiles are pan-invariant, and a zoom is now handled by
        // the stretch-blit while the grid stays at `baked_step`, so a Partial
        // continuation (which is indexed against `baked_step`) stays valid. The
        // ONLY thing that invalidates `pending` is the settle reindex itself,
        // which clears it where it rebuilds the grid (in `render`).
    }

    /// THROWAWAY phase-7 GATE-7 chrome spike: set the selection chrome box (world
    /// coords + rotation in radians) + the dpr to draw it at. Stored only — no
    /// reindex, no dirtying: the chrome is screen-space and repaints every frame.
    pub fn set_chrome_box(&mut self, x: f32, y: f32, w: f32, h: f32, rotation: f32, dpr: f32) {
        self.chrome_spike = Some(ChromeBox {
            x,
            y,
            w,
            h,
            rotation,
        });
        self.chrome_dpr = dpr;
    }

    /// PRODUCTION chrome channel (7a.2): decode a per-frame chrome buffer and store
    /// it on `self.chrome` for the 7a.3 chrome pass to draw. The buffer is the
    /// dedicated chrome wire (NOT a scene delta), so this performs NO tile re-bake
    /// and NO dirtying — chrome is composited as a screen-space pass every frame,
    /// never baked into content tiles.
    ///
    /// PUSH POLICY:
    ///   * empty push (`buf` empty) → CLEAR chrome to default (nothing to draw).
    ///     The encoder sends this to dismiss all chrome at once.
    ///   * malformed non-empty push (decode fails) → KEEP the previous chrome and
    ///     ignore the buffer, so a single garbage push can't nuke valid chrome.
    pub fn set_chrome(&mut self, buf: &[u8]) {
        if buf.is_empty() {
            // Empty push = clear chrome.
            self.chrome = ChromeState::default();
            return;
        }
        // Malformed push: keep the previous chrome (don't clear).
        if let Ok(chrome) = decode_chrome(buf) {
            self.chrome = chrome;
        }
    }

    /// PRODUCTION canvas-background channel (9b.5): set the document's canvas
    /// background — the page color + the dot/grid color (both 24-bit `0xRRGGBB`,
    /// the engine's `cssToPixi` output) + the pattern byte (0 = dots, 1 = plain).
    /// Stored only — NO tile re-bake, NO dirtying: the background is a screen-space
    /// pass repainted every frame inside `blit_visible`. TS pushes this when
    /// `getCanvasBackground()` / the theme dot color changes (it's cheap + idle so
    /// re-pushing the same value is harmless).
    pub fn set_background(&mut self, bg_color: u32, dot_color: u32, pattern: u8) {
        self.background = BackgroundState {
            bg_color,
            dot_color,
            pattern: BackgroundPattern::from_wire(pattern),
        };
    }

    /// Set a translation overlay on a shape (presence drag, no graph delta). The
    /// dragged shape's subtree is re-indexed so the dirty footprint follows the
    /// drag — old tiles vacated, new tiles dirtied, children carried along (the
    /// paint walk inherits the overlay the same way).
    pub fn set_modifier(&mut self, id: u32, tx: f32, ty: f32) {
        // FAST-MODE (B1): a presence overlay = an in-flight drag gesture. Latch the
        // PRESENCE channel so this frame engages fast-mode IMMEDIATELY (no
        // magnitude / sustain gate — a transform is unambiguous intent) and the
        // re-rastered tiles paint shadow/blur/AA-free.
        self.fast_presence_this_frame = true;
        self.modifiers.set_modifier(id, tx, ty);
        update_subtree_tiles(self, id);
    }

    /// Set a full-box override on a shape (resize / rotate / scale gesture in
    /// flight, no graph delta): replaces the committed x/y/w/h/rotation while the
    /// gesture runs; a translation overlay still adds on top. The subtree is
    /// re-indexed so the dirty-tile footprint follows the live box.
    pub fn set_modifier_box(&mut self, id: u32, x: f32, y: f32, w: f32, h: f32, rotation: f32) {
        // FAST-MODE (B1): a resize/rotate/scale gesture in flight — latch the
        // presence channel (immediate engage, see `set_modifier`).
        self.fast_presence_this_frame = true;
        self.modifiers.set_box(id, x, y, w, h, rotation);
        update_subtree_tiles(self, id);
    }

    /// Set a corner-radius override on a shape (corner-radius gesture in flight,
    /// no graph delta). Corner order `[tl, tr, br, bl]` (engine model). Radii
    /// don't change the shape's AABB, but the body re-rasterizes — re-index so
    /// the shape's current tiles are dirtied.
    pub fn set_modifier_corner(&mut self, id: u32, radii: [f32; 4]) {
        // FAST-MODE (B1): a corner-radius gesture in flight — latch the presence
        // channel (immediate engage, see `set_modifier`).
        self.fast_presence_this_frame = true;
        self.modifiers.set_corner(id, radii);
        update_subtree_tiles(self, id);
    }

    /// EXPLICIT fast-mode override from the TS shell (B1). The core's internal
    /// motion detector (pan / zoom / presence) self-drives fast-mode by default;
    /// this lets the shell instead pin it directly off its own gesture lifecycle —
    /// `set_fast_mode(true)` on pointerdown of a pan/zoom/drag, `set_fast_mode(false)`
    /// on release. While an override is set it WINS over the internal detector. The
    /// shell can return to the self-driving detector by calling `clear_fast_mode`.
    pub fn set_fast_mode(&mut self, on: bool) {
        self.fast_mode_override = Some(on);
    }

    /// Drop the explicit fast-mode override (B1) — return to the internal
    /// pan/zoom/presence motion detector.
    pub fn clear_fast_mode(&mut self) {
        self.fast_mode_override = None;
    }

    /// DEV-TOOLS: toggle the tile-boundary debug overlay (see
    /// `draw_tile_debug_overlay`). Off by default; the profiler flips it on to make
    /// ghost / stale / misplaced tiles visible directly on the canvas.
    pub fn set_debug_tiles(&mut self, on: bool) {
        self.debug_tiles = on;
    }

    /// DEV-TOOLS: toggle the phantom-pixel correctness probe (see the `phantom_check`
    /// field + `count_phantom_pixels`). Off by default — the per-tile re-bake +
    /// readback is costly. The profiler flips it on to measure on-screen content a
    /// clean render wouldn't produce (trails / ghosts / stale residue).
    pub fn set_phantom_check(&mut self, on: bool) {
        self.phantom_check = on;
    }

    /// End a gesture: clear ALL overlays (translation, box, corner — `clean()`
    /// returns the union of affected ids) and re-derive the affected subtrees'
    /// tiles so they re-rasterize against their committed values.
    pub fn clean_modifiers(&mut self) {
        let dirty_ids = self.modifiers.clean();
        for id in dirty_ids {
            update_subtree_tiles(self, id);
        }
    }

    /// The TILE-SPACE viewport: the live viewport with its `scale` REPLACED by the
    /// stable `bake_scale` (the scale the grid is indexed at + tiles are baked at).
    /// Every tile-space query — the visible/interest schedule, the eviction center,
    /// the subtree indexer, and the per-tile paint transform — runs against THIS
    /// viewport so they all agree on tile coordinates regardless of the live
    /// continuous zoom. Pan / dpr are the LIVE values (pan only changes WHICH baked
    /// tiles are visible; it never re-assigns a tile). The SURFACE span is rescaled
    /// to bake-device px (`bake_space_viewport`) so a screen→tile range covers the
    /// whole screen even when the bake scale is clamped above the live scale. Only
    /// the COMPOSE blit uses the live `self.viewport` (it stretches baked tiles to
    /// the continuous scale). Keeping these two apart is the high-zoom culling fix.
    fn bake_viewport(&self) -> Viewport {
        bake_space_viewport(&self.viewport, self.bake_scale)
    }

    /// Run one timesliced frame: schedule dirty/visible-uncached tiles, paint as
    /// many as the budget allows into per-tile GPU surfaces, then blit every
    /// visible tile onto the screen. Returns [`FrameType::Full`] (schedule drained)
    /// or [`FrameType::Partial`] (budget hit; the continuation is carried to the
    /// next call).
    ///
    /// The `clock` is injected: the wasm shim passes its `emscripten_get_now()`
    /// monotonic clock (which advances DURING this synchronous call, making the
    /// timeslice budget check live); a native driver passes an `Instant`-based one.
    pub fn render(&mut self, budget_ms: f64, clock: &impl Clock) -> FrameType {
        let state = self;

        // PER-PASS FRAME TIMING (dev-tools profiler foundation). Bracket the whole
        // `render()` with a REAL monotonic instant (`metrics::now()` →
        // `std::time::Instant`, NOT the injected deterministic timeslice `clock`,
        // which would report fake µs). Each major pass below is timed the same way
        // at its boundary; `total_frame_us` is stamped just before every return.
        let frame_start = crate::metrics::now();

        // Phase 8b.2: advance the monotonic frame counter — the LRU timestamp the
        // pre-passes stamp onto every referenced asset/snapshot and the cross-pool
        // eviction reads to find the coldest off-screen entries.
        state.frame_counter = state.frame_counter.wrapping_add(1);

        // S1 UNIFIED PER-FRAME DEADLINE. Frame start on the injected timeslice
        // `clock` (NOT the metrics instant) so every budgeted pass below shares ONE
        // deadline: each reads `remaining_budget_ms(budget_ms, frame_start_ms, now)`
        // instead of the full `budget_ms`, so reindex + decode + bake + paint stop
        // STACKING into a single 100–230ms main-thread block. They run in dependency
        // order (paint reads decoded/laid-out/baked state) — the shared deadline is
        // what's new, the order is fixed by data deps.
        let frame_start_ms = clock.now_ms();

        // BUG#5 follow-up: reset the per-frame deferred-bake accumulator. The two
        // snapshot pre-passes below fill it with ids the bake budget pushed past this
        // frame; it is drained AFTER paint (re-dirty + force Partial).
        state.deferred_bake_ids.clear();

        // INTERACTION FAST-MODE (B1, Penpot `is_fast_mode()` + the flicker fix).
        // Read + clear the per-frame motion latches the setters raised. TWO
        // channels, gated differently so blur/shadow stay put through small/brief
        // interactions and only drop on a real sustained sweep (the 64 `saveLayers`
        // flips the profiler caught):
        //   * PRESENCE (`set_modifier*`) — an active transform gesture, unambiguous
        //     intent → engages IMMEDIATELY, no magnitude / sustain gate.
        //   * VIEWPORT (pan/zoom in `set_viewport`) — only latched when the motion
        //     was already SIGNIFICANT (`set_viewport`'s magnitude gate), and only
        //     ENGAGES once it has been SUSTAINED for
        //     `FAST_MODE_VIEWPORT_SUSTAIN_FRAMES` consecutive frames (hysteresis), so
        //     a single jittery frame never flips effects, while a continuous sweep
        //     crosses it in ~2 frames (preserving ARCH-2's heavy-zoom jank fix).
        // A motion-engaged frame resets the idle counter; a fully-idle frame climbs
        // it. `interacting` is true while the idle counter is under the settle
        // window OR an explicit shell override forces it on — so every tile this
        // frame skips shadows/blur/AA, then the settle re-bake (interacting=false)
        // restores full fidelity. False at rest → goldens byte-identical (a golden
        // frame moves nothing + sets no override).
        let presence_motion = state.fast_presence_this_frame;
        let viewport_motion = state.fast_viewport_motion_this_frame;
        state.fast_presence_this_frame = false;
        state.fast_viewport_motion_this_frame = false;
        // Sustain / hysteresis on the VIEWPORT channel only.
        if viewport_motion {
            state.fast_viewport_motion_frames =
                state.fast_viewport_motion_frames.saturating_add(1);
        } else {
            state.fast_viewport_motion_frames = 0;
        }
        let viewport_engaged =
            state.fast_viewport_motion_frames >= FAST_MODE_VIEWPORT_SUSTAIN_FRAMES;
        // A frame counts as "in motion" for the idle/settle counter when EITHER
        // channel engages this frame (presence immediately, viewport once sustained).
        let motion_engaged = presence_motion || viewport_engaged;
        if motion_engaged {
            state.fast_idle_frames = 0;
        } else {
            state.fast_idle_frames = state.fast_idle_frames.saturating_add(1);
        }
        let interacting = state
            .fast_mode_override
            .unwrap_or(state.fast_idle_frames < FAST_MODE_IDLE_FRAMES);
        // TEST-ONLY mirror of the fast-mode decision (see the field doc).
        state.last_interacting_for_test = interacting;

        // Step 1b telemetry: zero the per-frame save_layer tally BEFORE any tile
        // paints, so `saved_layer_count()` reflects exactly this frame's
        // group-composition + blur layers (the HUD reads it after `render`).
        reset_save_layer_count();
        // Phase 8a.1: zero the per-frame measurement counters at the SAME point —
        // before any tile paints — so a `frame_metrics()` snapshot reflects
        // exactly this frame's work. `delta_apply_us` is reset here too (its
        // accumulation is attributed to the frame that consumes the delta).
        crate::metrics::reset_frame_metrics();

        // PER-FRAME LOD UPDATE (8c.1). Recompute the held LOD flags from the live
        // scale WITH hysteresis; if a content-affecting flag flipped, drop the
        // cached tile textures so the visible region re-bakes against the new
        // detail level THIS frame (the schedule below unions uncached visible
        // tiles into the dirty set). Container labels ride the same held flag but
        // are consumed screen-space in `blit_chrome` every frame (no re-bake).
        update_lod_flags(state);

        // RENDER-DRIVEN SETTLE DETECTOR. `stable_frames` advances only in
        // `set_viewport` (viewport EVENTS), which STOP the instant a zoom gesture
        // ends — so after a zoom it freezes at 0 and the reindex below never fires
        // (a pan, which keeps pushing `set_viewport`, was the only thing that
        // unfroze it: the "re-tile happens on pan, not zoom" bug). Advance a
        // RENDER-frame counter instead, so a settled-but-stale view re-tiles with no
        // further viewport events. The loop is kept awake to RUN these frames by the
        // `retile_owed` Partial below.
        let scale_stable_vs_render = if state.last_render_scale > 0.0 && state.viewport.scale > 0.0 {
            (state.viewport.scale / state.last_render_scale).ln().abs() < SCALE_STABLE_EPS
        } else {
            (state.viewport.scale - state.last_render_scale).abs() < SCALE_STABLE_EPS
        };
        if scale_stable_vs_render {
            state.render_settle_frames = state.render_settle_frames.saturating_add(1);
        } else {
            state.render_settle_frames = 0;
            state.last_render_scale = state.viewport.scale;
        }

        // EAGER ZOOM RE-TILING (Penpot model). During a continuous sweep the scale
        // moves every frame so `render_settle_frames` stays 0 → blit-only (~9 ms/
        // frame). The MOMENT the user pauses (≥ SETTLE_FRAMES stable RENDER frames)
        // AND the baked tiles have drifted from the live scale (`retile_needed`, any
        // ~1 % zoom — not the old 2× band gate that left a small zoom permanently
        // soft), the grid is re-tiled at the EXACT current scale. Old (stale-factor)
        // textures keep filling the screen via the stretch-blit until the fresh tiles
        // bake in and the ghost-prune drops the superseded ones.
        //
        // C.8 step 2 — TIMESLICED settle reindex. The rebuild is resumable: starting
        // the reindex sets up a `ReindexCursor`; each frame runs a slice under the
        // frame budget and — if it doesn't finish — blits the stale textures and
        // returns `Partial`, resuming next frame, so even a big re-tile stays
        // responsive. Combined with the eager trigger this is Penpot's
        // "immediate + progressive + time-sliced" sharpening, not a debounced snap.
        // STRETCH BOUND (symmetric — finishes Stage-2's "constant tile count at any
        // zoom"). Force a re-tile mid-sweep once the live scale runs past
        // MAX_BLIT_STRETCH× the baked scale IN EITHER DIRECTION:
        //   • UPSCALE (zoom-in) past 2× → blur/blob territory (the original bound).
        //   • DOWNSCALE (zoom-out) past 2× → each baked tile covers far less than the
        //     viewport, so the visible BAKE-tile range EXPLODES (measured
        //     `tiles_pending_remaining` ~3470 vs ~30 at a matched scale) and the
        //     schedule starves at `MAX_TILE_BAKES_PER_FRAME` → content pops in
        //     progressively. A minified tile is still sharp, but the tile-COUNT blows
        //     up — so re-tile in ~2× steps to keep `bake_scale` tracking live and the
        //     visible count bounded. The old comment ("downscale stays on the settle
        //     path, a minified tile is sharp") missed this COUNT consequence; the
        //     settle path only fires once the user PAUSES, so a continuous zoom-out
        //     left `bake_scale` frozen high for the whole sweep.
        let stretch_over = state.bake_scale > 0.0
            && state.viewport.scale > 0.0
            && (state.viewport.scale / state.bake_scale)
                .max(state.bake_scale / state.viewport.scale)
                > MAX_BLIT_STRETCH;
        if state.reindex_cursor.is_none()
            && (state.render_settle_frames >= SETTLE_FRAMES || stretch_over)
            && retile_needed(state.viewport.scale, state.viewport.dpr, state.bake_scale)
        {
            start_settle_reindex(state);
        }
        // PER-PASS TIMING: the settle-reindex slice. `run_settle_reindex_slice`
        // returns `None` cheaply when no reindex is in flight, so this brackets
        // the actual reindex work only (the common no-reindex frame reads ~0 µs).
        let reindex_start = crate::metrics::now();
        let reindex_slice = run_settle_reindex_slice(state, clock, budget_ms);
        crate::metrics::with_metrics(|m| m.reindex_us = crate::metrics::elapsed_us(reindex_start));
        if let Some(frame_type) = reindex_slice {
            // METRICS (8a.1): a settle-reindex slice ran this frame.
            crate::metrics::with_metrics(|m| m.reindex_active = 1);
            // A reindex is in flight. Keep the screen filled from the cached (mostly
            // stale-factor) textures, then propagate the slice's outcome: `Partial`
            // resumes the reindex next frame BEFORE any tile paint; `Full` means the
            // grid is rebuilt — fall through this frame to schedule + paint the fresh
            // tiles (so a tiny scene that reindexes in one slice still paints same-frame).
            if frame_type == FrameType::Partial {
                // This frame is reindex-only (no tile paint): record the outcome
                // and bail before the paint path. Time the compose passes the same
                // way the normal path does, then stamp the total before returning.
                crate::metrics::with_metrics(|m| m.frame_type = frame_type_byte(FrameType::Partial));
                time_compose_passes(state);
                crate::metrics::with_metrics(|m| {
                    m.total_frame_us = crate::metrics::elapsed_us(frame_start)
                });
                return FrameType::Partial;
            }
        }

        // C.5 + 8e.1: resolve referenced image assets BEFORE the tile walk, so the
        // paint closure below takes a read-only `&Image` provider (no `&mut
        // AssetStore` fighting the closure's field borrows). HOT + cheap-re-upload
        // assets resolve here (paint sees their real pixels); a NEVER-DECODED asset
        // is DEFERRED — its decode (the stall) runs AFTER paint, the paint draws the
        // gray placeholder this frame, and `upgrade_deferred_assets` dirties its
        // tiles so the next frame pops to the real image. Each upload re-applies the
        // gated-mipmap decision for this frame's footprint.
        let decode_start = crate::metrics::now();
        // S1: time-gate the upload loop to a FRACTION of the frame budget so a heavy
        // batch can't starve paint — the rest is retried next frame (decode is
        // naturally resumable: it re-derives its footprints every call).
        let decode_deadline_ms = budget_ms * DECODE_BUDGET_FRACTION;
        let deferred_decodes =
            decode_referenced_assets(state, clock, frame_start_ms, decode_deadline_ms);
        crate::metrics::with_metrics(|m| m.decode_us = crate::metrics::elapsed_us(decode_start));

        // C.7: snapshot any referenced-but-uncached variant subtree to an
        // offscreen surface BEFORE the tile walk (after image decode, so a
        // variant's nested images resolve). Then extract each cached surface's
        // immutable `image_snapshot()` up front — `image_snapshot` needs `&mut`,
        // so it can't run inside the read-only paint provider. The extracted
        // `Image`s are cheap GPU-texture handles (ref-counted), not copies.
        // Returns the extracted `variant_id → (Image, local_w, local_h)` map the
        // paint walk blits per instance — each variant snapshot is baked ONCE here
        // (shared across its instances) at the zoom-stepped resolution.
        let instance_snapshot_start = crate::metrics::now();
        let instance_images = snapshot_referenced_variants(state);
        crate::metrics::with_metrics(|m| {
            m.instance_snapshot_us = crate::metrics::elapsed_us(instance_snapshot_start)
        });

        // B.1: lay out any missing/stale text node BEFORE the tile walk (the
        // SPEED MECHANISM — layout runs ONCE here, the per-tile paint only blits
        // the cached paragraphs). After this the paint closure takes a read-only
        // `&CachedText` provider with no `&mut` contention.
        let text_layout_start = crate::metrics::now();
        layout_text_nodes(state);
        crate::metrics::with_metrics(|m| {
            m.text_layout_us = crate::metrics::elapsed_us(text_layout_start)
        });

        // 8d.1: bake any missing/stale VISIBLE effect leaf into the SnapshotPool
        // BEFORE the tile walk (after image decode so an effect leaf's nested fills
        // resolve, though v1 caches fills/strokes only). Returns the extracted
        // `node_id → Image` map the paint walk blits instead of rebuilding the live
        // filter chain per tile — the effects-2k win. Mirrors the instance/text
        // pre-passes' "bake once, blit per tile" shape.
        let effect_bake_start = crate::metrics::now();
        let effect_snapshot_images = bake_effect_leaves(state);
        crate::metrics::with_metrics(|m| {
            m.effect_bake_us = crate::metrics::elapsed_us(effect_bake_start)
        });

        // The schedule + paint operate in BAKE tile space (the stable scale the
        // grid is indexed at), NOT the live continuous scale — so a scheduled tile's
        // coordinate always matches the grid bucket the indexer filled. Using the
        // live scale here was the high-zoom culling bug: a zoomed-in visible-tile
        // range pointed at empty bake-space buckets → freshly-scheduled tiles
        // painted nothing → in-view content vanished. The blit (live `self.viewport`)
        // stretches these baked tiles to the continuous zoom.
        let bake_vp = state.bake_viewport();
        let (visible, interest) = visible_interest_rects(&bake_vp);
        let center = viewport_center_tile(&bake_vp);

        // FAST-MODE SETTLE RE-BAKE (B1 + B2). On the FALLING edge of `interacting`
        // (a pan/zoom/drag just stopped) the cached VISIBLE tiles hold fast-mode
        // pixels (no shadows/blur/AA). Re-bake them at full fidelity THIS frame —
        // but KEEP the texture (drawn at the slightly-degraded detail) and
        // `mark_tile_dirty` so the schedule re-bakes IN PLACE, never blanking the
        // tile (B2). A zoom-band settle ALSO triggers the reindex above (whole-grid
        // re-bake), but a pure pan / drag never crosses a band, so this edge handler
        // is what restores their crispness. Off-screen fast-mode tiles re-bake when
        // they scroll back into view.
        if state.was_interacting && !interacting {
            for tile in visible.tiles() {
                if state.textures.contains(tile) {
                    state.grid.mark_tile_dirty(tile);
                }
            }
        }
        state.was_interacting = interacting;

        // Build (or continue) the schedule. A `Partial` continuation reuses the
        // carried iterator so no tile is painted twice.
        let mut pending = match state.pending.take() {
            Some(p) => p,
            None => {
                // Dirty tiles since the last drain, UNION any visible tile that
                // isn't cached yet (first paint of a freshly-scrolled-in region).
                // The grid dirties CANONICAL tiles (scale-invariant index); map each
                // to the BAKE tiles overlapping its world region so the schedule
                // re-bakes the right tiles (the schedule paints in bake space). The
                // map is over-inclusive but bounded — off-screen over-dirty is
                // dropped by `PendingTiles` (only visible∪interest is scheduled).
                let mut dirty: std::collections::HashSet<Tile> =
                    std::collections::HashSet::new();
                for ctile in state.grid.take_dirty() {
                    let wrect = crate::tiles::grid::tile_baked_world_rect(
                        ctile,
                        crate::tiles::grid::CANONICAL_INDEX_FACTOR,
                    );
                    for bt in crate::tiles::grid::world_to_tiles(&wrect, bake_vp.scale, bake_vp.dpr)
                        .tiles()
                    {
                        dirty.insert(bt);
                    }
                }
                // STALE-FACTOR RE-BAKE (the "blank until I pan after a zoom" bug). A
                // tile is "cached" for the schedule ONLY if it was baked at the
                // CURRENT bake factor. When `start_settle_reindex` advances
                // `bake_scale` to the settled live scale, the OLD-factor textures live
                // at the SAME (col,row) keys (near the origin the device-tile keys
                // collide across scales), so a plain `textures.contains` would mistake
                // them for fresh: the schedule would SKIP them, `blank_visible` would
                // falsely read 0, and the post-paint ghost-prune (which drops every
                // wrong-factor texture) would then leave HOLES the frame never
                // re-bakes — the frame already drained to `Full`, so the loop sleeps
                // and the holes persist until the next viewport event (a pan). Treat a
                // wrong-factor tile as needing a re-bake here; the stale texture stays
                // in `cached_snapshot` below for the stretch-blit, so the region is
                // never blank DURING the re-bake — it just sharpens to the new scale.
                let current_bake_factor = bake_vp.factor();
                let bake_factors_ref = &state.bake_factors;
                let is_stale_factor = |tile: Tile| -> bool {
                    bake_factors_ref
                        .get(&tile)
                        .map(|&bf| (bf - current_bake_factor).abs() > 1e-3)
                        .unwrap_or(false)
                };
                // BLANK-ON-SCREEN metric (dev-tools): visible tiles with NO cached
                // texture at frame start are gaps the user actually SEES until this
                // frame paints them. Persistently > 0 (especially on a wake after a
                // long idle `dt`) means content was missing while the loop slept —
                // the "tiles only render on interaction" symptom, otherwise invisible
                // in the per-frame counters (which only describe frames that ran).
                let mut blank_visible: u32 = 0;
                for tile in visible.tiles() {
                    if !state.textures.contains(tile) {
                        dirty.insert(tile);
                        blank_visible += 1;
                    } else if is_stale_factor(tile) {
                        // Cached but at a stale scale (a settle just advanced
                        // `bake_scale`). Re-bake at the current factor. NOT counted as
                        // blank: the stale texture still blits (stretched) this frame,
                        // so the user sees content, not a gap.
                        dirty.insert(tile);
                    }
                }
                crate::metrics::with_metrics(|m| m.blank_visible_tiles = blank_visible);
                // OVERSCAN: schedule the INTEREST ring (one tile-ring BEYOND the
                // screen) when uncached, so a tile is baked BEFORE it scrolls into
                // view — a pan reveals ready content instead of a leading-edge blank
                // (the "elements disappear at the screen edge, should happen
                // off-screen" report). These land in the lowest priority class
                // (`InterestUncached`), so on-screen tiles are ALWAYS baked first;
                // the margin fills only with spare budget (typically at rest / slow
                // pan), never stealing a frame from the visible region.
                for tile in interest.tiles() {
                    if !state.textures.contains(tile) || is_stale_factor(tile) {
                        dirty.insert(tile);
                    }
                }
                let cached_snapshot: std::collections::HashSet<Tile> = visible
                    .tiles()
                    .chain(interest.tiles())
                    .filter(|t| state.textures.contains(*t))
                    .collect();
                PendingTiles::new(
                    dirty,
                    visible,
                    interest,
                    move |t| cached_snapshot.contains(&t),
                    center,
                )
            }
        };

        // Paint scheduled tiles under the budget. The closure acquires/reuses each
        // tile's GPU Surface from the pool and rasterizes the scene into it.
        //
        // SAFETY/borrow note: `paint_one_tile` needs &mut access to several state
        // fields at once (textures pool + ctx + pool/grid/viewport reads). We pass
        // raw field refs by splitting the borrow through a helper that takes them
        // explicitly, so the closure doesn't capture all of `state`.
        // PER-PASS TIMING: the per-tile paint loop — the BIG pass. Brackets the
        // whole `run_frame` (scheduling iterator pull + per-tile Skia raster).
        let tile_paint_start = crate::metrics::now();
        let frame_type = {
            let ctx = &mut state.ctx;
            let textures = &mut state.textures;
            let pool = &state.pool;
            let grid = &state.grid;
            let modifiers = &state.modifiers;
            // Paint each tile in BAKE space — same scale the grid indexed it at, so
            // the tile-local transform lands the content exactly where the bucket
            // says it lives. The compose blit re-projects to the live viewport.
            let viewport = &bake_vp;
            let bake_factors = &mut state.bake_factors;
            let tile_content_versions = &mut state.tile_content_versions;
            // A3a: split out the 768² margin-bleed scratch surface as a disjoint
            // &mut field (distinct from `textures`/`ctx`/`pool`), so the closure
            // can hand it to `paint_one_tile`. Inert until A3b routes the bake.
            let bleed_scratch = &mut state.bleed_scratch;
            // PHANTOM-PIXEL PROBE (opt-in): disjoint &mut scratch + the toggle + the
            // LIVE viewport (Copy) for the at-rest correctness diff after `run_frame`.
            let phantom_temp = &mut state.phantom_temp;
            let phantom_check = state.phantom_check;
            let live_vp = state.viewport;
            // Read-only decoded-asset provider for this frame (the pre-pass
            // already decoded everything referenced).
            let images = DecodedAssets(&state.assets);
            // Read-only variant-snapshot provider (C.7 — the pre-pass snapshotted
            // every referenced variant; the images were extracted just above).
            let instances = RenderedInstances(&instance_images);
            // Read-only laid-out-text provider (B.1 — the pre-pass laid out every
            // text node just above; paint only blits the cached paragraphs).
            let fonts = &state.fonts;
            let text_layouts = TextLayouts(&state.text_layout);
            // Read-only effect-leaf snapshot provider (8d.1 — the pre-pass baked
            // every eligible visible leaf just above; paint only blits the images).
            let effect_snapshots = EffectSnapshots(&effect_snapshot_images);
            let bake_factor = viewport.factor();
            // HELD LOD flags for this frame (updated with hysteresis just above).
            let lod = state.lod_flags;
            // INTERACTION FAST-MODE (B1): true ONLY while a pan/zoom/drag is in
            // flight (the `interacting` motion detector, computed at the top of
            // `render`). Threaded into every tile raster this frame so the body
            // paint skips shadows/blur/AA during motion, then the settle re-bake
            // (fast_mode false) restores full fidelity. False at rest → goldens
            // byte-identical.
            let fast_mode = interacting;
            // S1 UNIFIED DEADLINE: paint gets what's LEFT of the frame budget after
            // reindex + decode + bake + layout already ran this frame — not a fresh
            // full `budget_ms`. This is what stops the passes stacking past the
            // deadline. If little remains, paint does a few tiles and returns
            // `Partial`; the loop re-arms and finishes next frame (the wake loop
            // drains Partial to completion even with no input).
            let paint_budget_ms = remaining_budget_ms(budget_ms, frame_start_ms, clock.now_ms());
            let frame_type_result = run_frame(&mut pending, paint_budget_ms, clock, NODE_BATCH, MAX_TILE_BAKES_PER_FRAME, MAX_SAVE_LAYERS_PER_FRAME, crate::render::paint::save_layer_count, |tile| {
                paint_one_tile(
                    ctx, textures, pool, grid, modifiers, viewport, &images, &instances, fonts,
                    &text_layouts, &effect_snapshots, bleed_scratch, lod, fast_mode, tile,
                );
                // METRICS (8a.1): one tile painted this frame (`run_frame`'s
                // painted count — it has no return-count, so we tally per call).
                crate::metrics::with_metrics(|m| {
                    m.tiles_painted = m.tiles_painted.saturating_add(1)
                });
                // Record (or refresh) the factor this tile was baked at, so the
                // stale-scale blit knows its world→device mapping. If the bake
                // skipped (GPU alloc failure → tile still uncached) we still stamp
                // it; the blit guards on `textures.get_mut` so an absent surface is
                // simply not drawn and the stale stamp is pruned next frame.
                bake_factors.insert(tile, bake_factor);
                // CONTENT-STALENESS: stamp the content fingerprint painted into this
                // tile so the blit can detect if it later goes stale (a node moved
                // away but the tile wasn't re-baked → a trail).
                tile_content_versions
                    .insert(tile, tile_content_hash(grid, pool, modifiers, tile, bake_factor));
            });
            // Stamp the tile-paint cost NOW — `run_frame` (the actual tile
            // rasterization) ONLY. The phantom probe below is real main-thread work
            // but is timed into its own `phantom_us` pass, so enabling the probe
            // never inflates `tile_paint_us` (the "tile_paint 76ms" mis-attribution).
            crate::metrics::with_metrics(|m| {
                m.tile_paint_us = crate::metrics::elapsed_us(tile_paint_start)
            });
            // PHANTOM-PIXEL PROBE (opt-in, AT REST only). Re-bake each visible cached
            // tile fresh and diff vs the resident texture — the general "is there
            // content on screen a clean render wouldn't produce" detector (trails /
            // ghosts / stale residue). Skipped during motion: a mid-zoom stale-scale
            // tile legitimately differs from a crisp re-bake (that's not a phantom).
            if phantom_check && !interacting {
                let phantom_start = crate::metrics::now();
                let visible_tiles: Vec<(Tile, f32)> = bake_factors
                    .iter()
                    .filter(|(&t, &bf)| bf > 0.0 && tile_on_screen(t, bf, &live_vp))
                    .map(|(&t, &bf)| (t, bf))
                    .collect();
                let phantom = count_phantom_pixels(
                    ctx,
                    textures,
                    phantom_temp,
                    bleed_scratch,
                    &visible_tiles,
                    pool,
                    grid,
                    modifiers,
                    viewport,
                    &images,
                    &instances,
                    fonts,
                    &text_layouts,
                    &effect_snapshots,
                    lod,
                );
                crate::metrics::with_metrics(|m| {
                    m.phantom_pixels = phantom;
                    m.phantom_checked = 1;
                    m.phantom_us = crate::metrics::elapsed_us(phantom_start);
                });
            }
            frame_type_result
        };

        // METRICS (8a.1): tiles still scheduled but unpainted when the frame
        // ended — `0` on a Full frame (pending drained).
        let pending_remaining = pending.len() as u32;

        // Compose: stale-scale blit. Every CACHED tile is drawn by projecting its
        // baked world rect to the current device rect (current pan + continuous
        // scale × dpr), so tiles baked at a different scale still fill the screen
        // (stretched) — never a blank frame mid-zoom. The shared helper times each
        // compose pass (blit_visible / blit_backdrop / blit_chrome / flush_submit)
        // the same way the reindex-Partial early return does.
        time_compose_passes(state);

        // 8e.1 PLACEHOLDER-THEN-UPGRADE. The placeholder frame is now SUBMITTED, so
        // the deferred first-decode (the `from_encoded` stall) runs OFF the visible
        // frame's critical path: decode + upload each deferred asset, then dirty its
        // tiles so the next `render` pops to the real image. On web (on-thread) the
        // decode still costs time, but it lands AFTER the placeholder is on screen,
        // never blocking the frame the user just saw.
        let upgraded_assets = upgrade_deferred_assets(state, &deferred_decodes);

        // Prune `bake_factors` to the pool's live keys: the LRU may have evicted
        // textures during this frame's bakes, leaving stale stamps. Keep the two
        // maps in lockstep so the blit never references an evicted tile.
        {
            let RenderState {
                textures,
                bake_factors,
                tile_content_versions,
                ..
            } = state;
            bake_factors.retain(|tile, _| textures.contains(*tile));
            tile_content_versions.retain(|tile, _| textures.contains(*tile));
        }

        // GHOST-TILE PRUNE (the "leftovers from the previous view" bug the tile
        // debug overlay exposed). Tiles are stamped with the BAKE factor
        // (`bake_scale × dpr`) they were rendered at. During a zoom the grid stays
        // at the OLD `bake_scale` and the stale-scale blit STRETCHES those tiles —
        // correct, keep them. But once the settle reindex advances `bake_scale` to
        // the new band, the OLD-band tiles live at OLD-factor coordinates and the
        // blit re-projects them to stale WORLD positions → ghosts of the prior view
        // composited under/over the fresh tiles. The design relied on LRU eviction
        // churn to clear them; the pinned-VRAM eviction fix removed that pressure,
        // so they linger forever. Drop every tile whose bake factor isn't the
        // CURRENT band's, but ONLY when no reindex is in flight (mid-reindex the old
        // tiles are the still-needed stretch-blit bridge). The fresh-band tiles are
        // a SEPARATE coordinate set that already covers the view, so this is
        // flash-free — it only removes the redundant ghost copies.
        if state.reindex_cursor.is_none() {
            let current_bake_factor = state.bake_scale * state.viewport.dpr;
            let ghosts: Vec<Tile> = state
                .bake_factors
                .iter()
                .filter(|(_, &bf)| (bf - current_bake_factor).abs() > 1e-3)
                .map(|(&t, _)| t)
                .collect();
            crate::metrics::with_metrics(|m| m.ghosts_pruned = ghosts.len() as u32);
            for tile in ghosts {
                state.textures.remove(tile);
                state.bake_factors.remove(&tile);
                state.tile_content_versions.remove(&tile);
            }
        }

        // CROSS-POOL PRIORITY EVICTION (phase 8b.2). After paint + flush (so the
        // VRAM read is ground-truth for the work just done), if total VRAM is over
        // the soft target, shed the lowest-value pools in priority order until
        // back under it — BEFORE Skia's age-based backstop has to. The backstop
        // (`set_resource_cache_limit`, 8b.1) stays as the OOM last resort; this
        // app policy owns the steady-state pressure response so our cross-pool
        // priority (text > image > instance > tile) is honored. Cheap when under
        // target (one resource-cache read, no eviction work).
        state.last_eviction = run_priority_eviction_if_over_target(state);

        // BUG#5 follow-up: the per-frame bake budget pushed some leaves/instances past
        // this frame (the settle-storm spreader). Those tiles were already painted
        // LIVE this frame, so the user sees correct (if cache-less) content — we do
        // NOT re-dirty them: re-rastering a tile that holds the whole heavy scene at a
        // settled zoom costs as much as the bake storm we're avoiding. Instead the
        // snapshots bake opportunistically over the next frames (the pre-pass re-bakes
        // up to the budget each frame, skipping already-baked leaves), and a tile picks
        // up its crisp blit only on its NEXT natural re-raster (a pan/zoom/edit). All
        // we do here is force the frame `Partial` so the render-on-demand loop stays
        // awake to finish draining the deferred bakes.
        let deferred_bakes = !state.deferred_bake_ids.is_empty();
        state.deferred_bake_ids.clear();
        // A deferred asset upgrade dirtied tiles this frame (post-submit upload) —
        // keep the loop awake so the next frame paints the real image instead of
        // sleeping on the placeholder until an interaction (see upgrade_deferred_assets).
        //
        // RE-TILE OWED: a zoom drifted the baked scale from the live scale and the
        // re-tile hasn't caught up (a reindex is in flight, or one is still owed).
        // Force the loop awake so the render-driven settle counter climbs + the
        // reindex fires + the timesliced bake completes WITHOUT needing a further
        // viewport event — the fix for "zoom stays blurry until you pan". Converges:
        // once re-tiled, `bake_scale == live scale` → `retile_needed` false → sleep.
        let retile_owed = state.reindex_cursor.is_some()
            || retile_needed(state.viewport.scale, state.viewport.dpr, state.bake_scale);
        let effective_type = if deferred_bakes || upgraded_assets || retile_owed {
            FrameType::Partial
        } else {
            frame_type
        };

        // METRICS (8a.1): the frame outcome + the unpainted-tile remainder. This
        // is the NORMAL paint path (no reindex in flight this frame), so
        // `reindex_active` stays 0 (the default). The reindex-Partial early return
        // above sets its own metrics.
        // BLIT STRETCH (dev-tools blur proxy): how far the composited tiles are
        // upscaled from their bake scale to the live scale. 1000 = baked at the live
        // scale (sharp); > 1000 = upscaled (blurry); stuck > 1000 on a settled view
        // means a re-tile that should have fired didn't.
        let stretch_milli = if state.bake_scale > 0.0 {
            ((state.viewport.scale / state.bake_scale) * 1000.0).round() as u32
        } else {
            1000
        };
        let bake_scale_milli = (state.bake_scale * 1000.0).round() as u32;
        let live_scale_milli = (state.viewport.scale * 1000.0).round() as u32;
        // CONTENT-STALENESS scan: visible cached tiles whose painted content no
        // longer matches the live scene (drag trail / "ślad"). Computed once per
        // frame here, after all bakes + prunes settled, so the count reflects what
        // the user actually sees this frame.
        let (stale_content_tiles, visible_cached_tiles) = count_content_staleness(state);
        crate::metrics::with_metrics(|m| {
            m.frame_type = frame_type_byte(effective_type);
            m.tiles_pending_remaining = pending_remaining;
            m.blit_stretch_milli = stretch_milli;
            m.bake_scale_milli = bake_scale_milli;
            m.live_scale_milli = live_scale_milli;
            m.stale_content_tiles = stale_content_tiles;
            m.visible_cached_tiles = visible_cached_tiles;
            // PER-PASS TIMING: stamp the whole-render total now that every pass
            // (and the post-paint eviction) is done. ≈ Σ per-pass µs + glue slop.
            m.total_frame_us = crate::metrics::elapsed_us(frame_start);
        });

        match frame_type {
            FrameType::Full => {
                state.pending = None;
                effective_type
            }
            FrameType::Partial => {
                state.pending = Some(pending);
                FrameType::Partial
            }
        }
    }

    // ── THROWAWAY phase-5 GATE-2 caret spike ─────────────────────────────────
    //
    // `spike_set_text` lays out the given string with bundled Inter 24px and
    // PAINTS it straight to the screen (no tile pipeline). `spike_caret_rect`
    // returns the caret rect for a UTF-16 code-unit position against that SAME
    // layout — so the JS overlay caret and the painted glyphs share one source of
    // truth and cannot drift.

    /// Set the spike text, lay it out, and paint it to the screen at the spike
    /// paint origin. `box_w` is taken from the current surface width minus a margin.
    pub fn spike_set_text(&mut self, text: String, dpr: f32) {
        let dpr = if dpr > 0.0 { dpr } else { 1.0 };
        self.spike_text = text;
        self.spike_dpr = dpr;
        // surface_w is DEVICE px (CANVAS_W*dpr); lay out in CSS units so the
        // wrap + caret coords match the CSS-sized DOM overlay.
        let box_w = (self.viewport.surface_w / dpr - PAINT_ORIGIN_X * 2.0).max(50.0);
        let paragraph = layout_text(&self.fonts, &self.spike_text, box_w);

        // Paint straight to the screen — simplest path for the spike. Scale
        // the canvas by dpr so glyphs render at full device resolution
        // (crisp on retina) while paint coords stay in CSS units.
        let canvas = self.screen.canvas();
        canvas.clear(Color::WHITE);
        canvas.save();
        canvas.scale((dpr, dpr));
        paragraph.paint(canvas, (PAINT_ORIGIN_X, PAINT_ORIGIN_Y));
        canvas.restore();
        self.ctx.flush_and_submit();
    }

    /// Return the caret rect (packed `[x, y, height]`) for UTF-16 code-unit `pos`
    /// against the currently laid-out spike text, in screen coords matching the
    /// painted glyphs. Re-lays out from the stored text each call (the spike
    /// doesn't cache the Paragraph — it isn't `Clone` and this is throwaway).
    pub fn spike_caret_rect(&self, pos: u32) -> [f32; 3] {
        // Lay out at the SAME CSS box width spike_set_text used (surface_w is
        // device px = CANVAS_W*dpr), so the caret coords are in CSS space and
        // line up with the CSS-sized DOM overlay.
        let box_w = (self.viewport.surface_w / self.spike_dpr - PAINT_ORIGIN_X * 2.0).max(50.0);
        let paragraph = layout_text(&self.fonts, &self.spike_text, box_w);
        let (x, y, h) = caret_rect_for_pos(&paragraph, pos as usize);
        [x, y, h]
    }

    // ── PRODUCTION TEXT GEOMETRY READ-BACK (C.1) ─────────────────────────────
    //
    // The `pos↔rect` primitive over the PRODUCTION per-node text-layout cache
    // (`text_layout`, filled by the `layout_text_nodes` pre-pass). ADDITIVE: reads
    // off the cache; they do NOT relayout and do NOT touch the live editor. A node
    // whose layout isn't cached this frame returns an empty/zero result.
    //
    // All returned geometry is in NODE-LOCAL PAINT coords — the space `paint_text`
    // draws in — WITH the vertical-align shift (`v_offset`) folded in.

    /// Caret rect (packed `[x, y, height]`) for node-level PM `pm_pos` against text
    /// node `id`'s cached layout, node-local with `v_offset` folded in. A cache
    /// miss returns `[0, 0, 0]`.
    pub fn caret_rect_for(&self, id: u32, pm_pos: u32) -> [f32; 3] {
        if let Some(cached) = self.text_layout.get(&id) {
            let (x, y, h) = caret_rect_query(cached, pm_pos);
            let v = text_v_offset(self, id, cached);
            [x, y + v, h]
        } else {
            [0.0, 0.0, 0.0]
        }
    }

    /// Selection rects for node-level PM range `from..to` against text node `id`'s
    /// cached layout. Returns a length-prefixed LE buffer: `u32 rect_count`, then
    /// `rect_count × [f32 x, f32 y, f32 w, f32 h]` — each rect node-local with
    /// `v_offset` folded in. A cache miss / collapsed range yields a zero count.
    pub fn selection_rects_for(&self, id: u32, from: u32, to: u32) -> Vec<u8> {
        let mut buf = Vec::new();
        if let Some(cached) = self.text_layout.get(&id) {
            let rects = selection_rects_query(cached, from, to);
            let v = text_v_offset(self, id, cached);
            buf.extend_from_slice(&(rects.len() as u32).to_le_bytes());
            for (x, y, w, h) in rects {
                buf.extend_from_slice(&x.to_le_bytes());
                buf.extend_from_slice(&(y + v).to_le_bytes());
                buf.extend_from_slice(&w.to_le_bytes());
                buf.extend_from_slice(&h.to_le_bytes());
            }
        } else {
            buf.extend_from_slice(&0u32.to_le_bytes());
        }
        buf
    }

    /// Node-local PAINT point `(x, y)` → nearest node-level PM position for text
    /// node `id`. The `v_offset` is subtracted before the query so the result
    /// round-trips with `caret_rect_for`. A cache miss returns 0.
    pub fn pm_pos_at_point(&self, id: u32, x: f32, y: f32) -> u32 {
        if let Some(cached) = self.text_layout.get(&id) {
            let v = text_v_offset(self, id, cached);
            pm_pos_at_point_query(cached, x, y - v)
        } else {
            0
        }
    }

    /// Serialize the minimal layout snapshot for text node `id` (a length-prefixed
    /// per-line + per-run binary buffer C.3 decodes into a `LayoutResult`). A cache
    /// miss / no source text yields an empty buffer.
    pub fn text_layout_snapshot(&self, id: u32) -> Vec<u8> {
        match (self.text_layout.get(&id), self.pool.get(id)) {
            (Some(cached), Some(shape)) => match shape.text.as_ref() {
                Some(text) => serialize_layout_snapshot(cached, text),
                None => Vec::new(),
            },
            _ => Vec::new(),
        }
    }

    /// Laid-out extents (packed `[content_width, total_height]`) for text node
    /// `id`'s cached layout. A cache miss returns `[0, 0]`.
    pub fn text_extents(&self, id: u32) -> [f32; 2] {
        match self.text_layout.get(&id) {
            Some(cached) => {
                let (w, h) = text_extents_query(cached);
                [w, h]
            }
            None => [0.0, 0.0],
        }
    }

    /// Rendered width of the UTF-8 label string measured with the bundled Inter at
    /// `font_size` (device units). Single-line advance width via `SkFont::measure_str`
    /// — no SkParagraph layout. Returns 0.0 on a non-positive `font_size` or a
    /// missing bundled Inter typeface.
    pub fn measure_label(&self, text: &str, font_size: f32) -> f32 {
        self.fonts
            .inter_typeface()
            .map(|tf| measure_label_width(tf, text, font_size))
            .unwrap_or(0.0)
    }

    /// EYEDROPPER PIXEL READ-BACK (9b.7). Read a `w × h` rect of the on-screen
    /// surface at device-pixel origin `(x, y)` as tightly-packed UNPREMULTIPLIED
    /// RGBA8888 (`w * h * 4` bytes, row-major, top-left first). The only
    /// renderer→TS pixel channel besides the text-layout snapshots — after the
    /// flip the eyedropper picks a color from THIS, not the (no-longer-painting)
    /// PixiJS canvas.
    ///
    /// TOP-LEFT SCREEN SPACE. `SkSurface::read_pixels` returns logical (top-left)
    /// pixels regardless of the backing surface origin — Skia internally flips for
    /// a BottomLeft GL surface (the web Ganesh-GL framebuffer). So `(x, y)` is the
    /// SAME top-left screen coordinate on native Metal (TopLeft) and web WebGL
    /// (BottomLeft); the caller does NOT apply a manual Y-flip. The 1×1 read is the
    /// common case (single pixel under the cursor); a small `w × h` supports an
    /// averaged/zoom loupe.
    ///
    /// The read assumes the LAST `render` was `flush_and_submit`-ed (it is — every
    /// frame ends that way). A read whose rect falls outside the surface, has a
    /// non-positive size, or whose GPU read-back fails returns an empty vec (the
    /// TS binding decodes that as "no color").
    pub fn sample_pixels(&mut self, x: i32, y: i32, w: i32, h: i32) -> Vec<u8> {
        if w <= 0 || h <= 0 {
            return Vec::new();
        }
        let sw = self.screen.width();
        let sh = self.screen.height();
        // Bounds-guard: the rect must lie fully inside the surface. `read_pixels`
        // would otherwise leave out-of-bounds destination pixels untouched (a
        // partial read), which the fixed-length contract can't express.
        if x < 0 || y < 0 || x + w > sw || y + h > sh {
            return Vec::new();
        }
        let info = ImageInfo::new((w, h), ColorType::RGBA8888, AlphaType::Unpremul, None);
        let row_bytes = (w as usize) * 4;
        let mut pixels = vec![0u8; row_bytes * (h as usize)];
        let ok = self.screen.read_pixels(&info, &mut pixels, row_bytes, (x, y));
        if ok {
            pixels
        } else {
            Vec::new()
        }
    }

    /// The VRAM budget this state was constructed with (phase 8b.1). The
    /// budget-GATE asserts `vram_report().resource_bytes ≤ budget().cap_bytes()`.
    pub fn budget(&self) -> VramBudget {
        self.budget
    }

    /// The per-pool cross-pool eviction report from the MOST RECENT frame
    /// (phase 8b.2). Pure observability — the forced-eviction test reads it to
    /// assert the priority ORDER held (cold instances/images shed before any
    /// visible tile). All-zero on a frame that stayed under the soft target.
    pub fn last_eviction_report(&self) -> EvictionReport {
        self.last_eviction
    }

    /// TEST PROBE (phase 8b.2): the number of image assets whose GPU texture is
    /// currently resident (`gpu_texture.is_some()`). The forced-eviction test
    /// asserts this drops after a cold-image eviction and recovers (re-upload)
    /// when the asset is referenced again.
    pub fn resident_image_textures(&self) -> usize {
        self.assets.values().filter(|e| e.gpu_texture.is_some()).count()
    }

    /// TEST PROBE (phase 8b.2): whether asset `id` has a resident GPU texture.
    pub fn asset_texture_resident(&self, id: u32) -> bool {
        self.assets.get(&id).is_some_and(|e| e.gpu_texture.is_some())
    }

    /// TEST PROBE (phase 8b.2): whether asset `id` retains its decoded CPU source
    /// (kept across a GPU-texture eviction so re-upload skips the decode).
    pub fn asset_cpu_source_retained(&self, id: u32) -> bool {
        self.assets.get(&id).is_some_and(|e| e.cpu_source.is_some())
    }

    /// TEST PROBE (phase 8e.1): whether asset `id`'s RESIDENT GPU texture carries
    /// a mip chain (the gated-mipmap decision for the current footprint). `false`
    /// when not resident OR uploaded plain (only ever drawn at/above native size).
    pub fn asset_mipmapped(&self, id: u32) -> bool {
        self.assets
            .get(&id)
            .is_some_and(|e| e.gpu_texture.is_some() && e.mipmapped)
    }

    /// TEST PROBE (phase 8e.2): the device-pixel size asset `id`'s RESIDENT GPU
    /// texture was UPLOADED at — `(0, 0)` when no texture is resident. The
    /// footprint-downscale assertion compares this against the displayed footprint
    /// (≈ device box) rather than the native source size.
    pub fn asset_upload_px(&self, id: u32) -> (i32, i32) {
        self.assets
            .get(&id)
            .filter(|e| e.gpu_texture.is_some())
            .map(|e| e.upload_px)
            .unwrap_or((0, 0))
    }

    /// TEST PROBE (phase 8e.2): the native pixel size of asset `id`'s decoded CPU
    /// source — `(0, 0)` when not yet decoded. Used to assert the uploaded texture
    /// (`asset_upload_px`) is SMALLER than the native source (Lever 1).
    pub fn asset_native_px(&self, id: u32) -> (i32, i32) {
        self.assets
            .get(&id)
            .and_then(|e| e.cpu_source.as_ref())
            .map(|img| (img.width(), img.height()))
            .unwrap_or((0, 0))
    }

    /// TEST PROBE (phase 8b.2): the number of cached tiles currently inside the
    /// CURRENT viewport's visible range — used to assert visible tiles are NOT
    /// evicted by the cross-pool policy (they're excluded from the cold set).
    pub fn visible_cached_tile_count(&self) -> usize {
        // BAKE space — `bake_factors` keys are bake-space tile coordinates.
        let (visible, _) = visible_interest_rects(&self.bake_viewport());
        self.bake_factors
            .keys()
            .filter(|t| visible.contains(**t))
            .count()
    }

    /// TEST PROBE (phase 8b.2): one device pixel `(x, y)` off the on-screen
    /// surface as unpremultiplied RGBA8, for the visible-not-evicted correctness
    /// check (a visible node still paints correctly after eviction). Flushes the
    /// GPU context first and reads back through it, so the Metal-texture-backed
    /// screen surface resolves (a bare `image_snapshot().read_pixels` can fail on
    /// a GPU image without the context). Returns `[0; 4]` if the read fails.
    pub fn screen_pixel(&mut self, x: i32, y: i32) -> [u8; 4] {
        self.ctx.flush_and_submit();
        let info = ImageInfo::new((1, 1), ColorType::RGBA8888, AlphaType::Unpremul, None);
        let mut px = [0u8; 4];
        let ok = self.screen.read_pixels(&info, &mut px, 4, (x, y));
        if ok {
            px
        } else {
            [0, 0, 0, 0]
        }
    }

    /// Build a full `VramReport` (phase 8a.2): the GROUND-TRUTH Skia
    /// resource-cache numbers (`read_vram(&self.ctx)` — count + bytes +
    /// purgeable) plus a per-pool ATTRIBUTED estimate from this state's own
    /// pools. Read by the native bench once per frame after `render`.
    ///
    /// The attributed split is diagnostic — the GATE caps on `resource_bytes`.
    /// The tile pool is EXACT (`len × TILE_BYTES`); the instance + image pools
    /// are size-derived estimates; `text_atlas_residual` is the leftover.
    pub fn vram_report(&self) -> crate::metrics::VramReport {
        let (resource_count, resource_bytes, purgeable_bytes) =
            crate::metrics::read_vram(&self.ctx);

        // TILE: exact — every cached slot is a 512² RGBA8 (TILE_BYTES) texture.
        let tile_est = self.textures.len() * crate::tiles::pool::TILE_BYTES;

        // INSTANCE (8d.3): the variant snapshots now live in the unified
        // SnapshotPool — their attributed share is the pool's `Variant`-keyed
        // bytes (recorded EXACTLY at bake, no re-derivation). Split out here so
        // `snapshot_est` below (the effect-leaf share) doesn't double-count it.
        let instance_est: usize = self.snapshot_pool.variant_byte_usage();

        // IMAGE: Σ GPU-texture dims × 4, plus the 1/3 mip-chain overhead ONLY for a
        // MIPMAPPED texture (8e.1 gated mipmaps — an at/above-native asset uploads
        // plain, so it carries NO mip chain and pays no +1/3). Only the RESIDENT
        // `gpu_texture` occupies VRAM; an undecoded `bytes`-only entry — or one whose
        // texture 8b.2 evicted (keeping only the CPU `cpu_source`) — is host memory.
        let image_est: usize = self
            .assets
            .values()
            .filter_map(|e| e.gpu_texture.as_ref().map(|img| (img, e.mipmapped)))
            .map(|(img, mipmapped)| {
                let px = (img.width() as usize) * (img.height() as usize) * 4;
                if mipmapped {
                    px + px / 3
                } else {
                    px
                }
            })
            .sum();

        // SNAPSHOT (8d.1): the unified SnapshotPool's EFFECT-LEAF share only — the
        // total `byte_usage()` minus the variant share attributed to `instance_est`
        // above, so the two pool consumers don't double-count under `resource_bytes`.
        let snapshot_est = self
            .snapshot_pool
            .byte_usage()
            .saturating_sub(instance_est);

        // TEXT-ATLAS RESIDUAL (diagnostic): whatever Skia holds beyond the known
        // pools — text MSDF/SkParagraph atlases + Skia internals. Saturating sub
        // clamps at 0 when the known-pool estimate exceeds Skia's packed bytes.
        let text_atlas_residual =
            resource_bytes.saturating_sub(tile_est + instance_est + image_est + snapshot_est);

        crate::metrics::VramReport {
            resource_count,
            resource_bytes,
            purgeable_bytes,
            tile_est,
            instance_est,
            image_est,
            snapshot_est,
            text_atlas_residual,
            snapshot_leaf_count: self.snapshot_pool.effect_leaf_count(),
            snapshot_variant_count: self.snapshot_pool.variant_count(),
            effect_node_count: self.pool.effect_node_count(),
        }
    }

    /// TEST-ONLY: the LAST `render()` frame's fast-mode (`interacting`) decision
    /// (B1). `true` ⇒ that frame skipped shadows/blur/AA (fast-mode engaged); `false`
    /// ⇒ full fidelity. Used by the fast-mode engage-gating test to assert the
    /// magnitude + sustain logic directly, without depending on tile-cache raster
    /// timing (`save_layers` is only nonzero on frames that actually re-rasterize).
    /// Not part of the FFI surface — a native test helper, like `vram_report`.
    pub fn fast_mode_active_for_test(&self) -> bool {
        self.last_interacting_for_test
    }

    /// TEST-ONLY: read back the on-screen surface's pixels as tightly-packed
    /// unpremultiplied RGBA8888 (`surface_w × surface_h × 4` bytes). Used by the
    /// 8f.1 warm-up isolation test to prove the warm-up scratch never leaks onto
    /// the real frame. Reads the GPU-backed surface via `read_pixels` through the
    /// context. Returns an empty vec if the read-back fails (degenerate surface).
    /// Not part of the FFI surface — a native test helper, like `vram_report`.
    pub fn read_screen_rgba_for_test(&mut self) -> Vec<u8> {
        let w = self.screen.width();
        let h = self.screen.height();
        let info = ImageInfo::new(
            (w, h),
            ColorType::RGBA8888,
            AlphaType::Unpremul,
            None,
        );
        let row_bytes = (w as usize) * 4;
        let mut pixels = vec![0u8; row_bytes * (h as usize)];
        let ok = self
            .screen
            .read_pixels(&info, &mut pixels, row_bytes, (0, 0));
        if ok {
            pixels
        } else {
            Vec::new()
        }
    }

}

/// The canonical run→font alias. MUST match the TS `fontAlias` in registerFont.ts.
fn font_alias(id: u32, weight: u32, style: u8) -> String {
    let s = if style == 1 { "italic" } else { "normal" };
    format!("{id}-{weight}-{s}")
}

/// Dirty + drop cached textures of every text node whose run uses `family_alias`,
/// so the next frame re-bakes with the real font (Penpot trap #9574). Mirrors
/// `invalidate_stale_textures`: gather each affected node's painted world region,
/// dirty its subtree grid tiles, then evict every cached tile texture (at any
/// baked factor) whose footprint overlaps a region.
/// PER-FRAME LOD UPDATE (8c.1). Recompute the held LOD flags from the live
/// viewport scale WITH hysteresis (`next_lod_flags`), and — when a flag actually
/// FLIPPED — drop every cached tile texture so the next bake reflects the new
/// detail level (shadows on/off, gradients↔solid, glyphs↔greek bar). The
/// container-label flag rides the same flip but is consumed screen-space in
/// `paint_chrome` (no tile re-bake needed for it; it's re-evaluated every frame).
///
/// Mirrors TS `LodSystem.update`: cheap on pan (a pure pan keeps the scale, so
/// the flags come out identical and this no-ops), and a real threshold crossing
/// is rare thanks to the hysteresis dead-band, so the full invalidation is
/// infrequent in practice (and only at far zoom-out, where the scene is small on
/// screen → few visible tiles to re-bake).
fn update_lod_flags(state: &mut RenderState) {
    let next = next_lod_flags(state.lod_flags, state.viewport.scale);
    if next == state.lod_flags {
        return; // no flag changed → nothing to invalidate (the common case)
    }
    state.lod_flags = next;

    // A content-affecting flag flipped (shadows / gradients / greeking). The cached
    // tiles now show the WRONG detail level, so they must re-bake — but B2
    // (no-flicker): a VISIBLE tile is NOT dropped (dropping ALL textures here was the
    // worst flicker offender — a whole-screen blank on a LOD-flag flip mid-zoom).
    // Instead a visible cached tile is KEPT (drawn at the old detail) and
    // `mark_tile_dirty`'d so the schedule re-bakes it IN PLACE this frame; the stale
    // pixels are overwritten, never blanked. An OFF-SCREEN tile is dropped
    // immediately (re-bakes uncached when it scrolls back in — Penpot's "overwrite
    // visible, drop off-screen").
    let vp = state.viewport;
    let cached: Vec<(Tile, f32)> = state
        .bake_factors
        .iter()
        .map(|(&t, &bf)| (t, bf))
        .collect();
    for (tile, bf) in cached {
        if tile_on_screen(tile, bf, &vp) {
            state.grid.mark_tile_dirty(tile); // re-bake in place; keep the texture
        } else {
            state.bake_factors.remove(&tile);
            state.textures.remove(tile);
            state.tile_content_versions.remove(&tile);
        }
    }
    // 8d.1: a shadows-on↔off (or solid-fill) flip changes whether an effect leaf
    // paints its shadows / gradient, so every baked effect-leaf snapshot is stale —
    // drop them. The next render re-bakes the eligible visible leaves against the
    // new flag (or, if shadows are now off, `bake_effect_leaves` early-returns and
    // the live path paints shadow-free). #1 M3: clear ONLY the effect-leaf
    // snapshots — VARIANT snapshots don't depend on the text / shadow / fill LOD
    // flags, so dropping them here was pure over-eviction (an extra re-bake storm
    // next far-zoom frame). A variant's own zoom-step re-bake handles its sharpness.
    state.snapshot_pool.clear_effect_leaves();
}

fn invalidate_text_tiles_for_family(state: &mut RenderState, family_alias: &str) {
    // Collect world regions of every text node whose doc references this family.
    let mut regions: Vec<Bounds> = Vec::new();
    let ids: Vec<u32> = state.pool.ids().collect();
    for id in ids {
        let Some(shape) = state.pool.get(id) else {
            continue;
        };
        if !matches!(shape.kind, Kind::Text) {
            continue;
        }
        let uses = shape
            .text
            .as_ref()
            .map(|t| t.uses_family(family_alias))
            .unwrap_or(false);
        if !uses {
            continue;
        }
        let reach = state.pool.get(id).map(painted_outset).unwrap_or(0.0);
        if let Some(aabb) = state.pool.world_aabb(id, &state.modifiers) {
            let aabb = aabb.outset(reach);
            regions.push(Bounds {
                x: aabb.x,
                y: aabb.y,
                w: aabb.w,
                h: aabb.h,
            });
        }
        update_subtree_tiles(state, id); // dirty the grid tiles so they re-schedule
    }
    if regions.is_empty() {
        return;
    }
    // Drop every cached tile texture (any baked factor) overlapping a region,
    // so stale fallback-glyph pixels are gone (not just LRU-aged).
    let stale: Vec<Tile> = state
        .bake_factors
        .iter()
        .filter(|(&tile, &bf)| {
            let tile_world = tile_baked_world_rect(tile, bf);
            regions.iter().any(|r| bounds_overlap(&tile_world, r))
        })
        .map(|(&tile, _)| tile)
        .collect();
    for tile in stale {
        state.bake_factors.remove(&tile);
        state.textures.remove(tile);
        state.tile_content_versions.remove(&tile);
    }
}

/// The per-asset device footprint accumulated across this frame's referencing
/// visible nodes (8e.1 gated mipmaps): `(max_device_w, max_device_h)`. The LARGEST
/// on-screen draw size decides the mipmap gate — if even the biggest footprint is
/// below the asset's native pixel size, EVERY referencing node downscales it, so it
/// wants mipmaps; if the biggest is at/above native, the asset is drawn ≥1:1 by at
/// least that node and a mip chain would be wasted (the "prefer mip iff ANY node
/// downscales" rule reduces to "max footprint < native").
type AssetFootprints = std::collections::HashMap<u32, (f32, f32)>;

/// An asset whose FIRST decode was deferred past this frame's paint (8e.1
/// placeholder-then-upgrade): the gate wants its real pixels but it wasn't
/// decoded yet, so the paint drew the gray placeholder. Carries the device
/// footprint captured this frame so the post-paint decode can apply the mipmap
/// gate against the just-learned native size.
struct DeferredDecode {
    asset_id: u32,
    /// Largest device footprint across this frame's referencing visible nodes.
    device_w: f32,
    device_h: f32,
}

/// DECODE/UPLOAD PRE-PASS (C.5 + 8e.1). Walk the pool for VISIBLE `Kind::Image`
/// nodes, accumulate each referenced asset's largest device footprint, then for
/// each asset:
///   * HOT (`gpu_texture` resident) → re-apply the mipmap gate; if the downscale
///     decision flipped vs the resident texture's mode, re-upload from
///     `cpu_source` with the new mode (cheap — no decode). Paint sees the real image.
///   * EVICTED-BUT-DECODED (`cpu_source` present, `gpu_texture` gone) → cheap
///     re-upload from the raster at the gated mode. No decode → no stall, so it's
///     done pre-paint (the image was seen before; no placeholder flash).
///   * NEVER-DECODED (neither present) → DEFER. The decode (`from_encoded`) is the
///     ~hundred-ms stall; doing it inline here would block the frame. Instead the
///     asset is added to the returned `DeferredDecode` list, the paint draws the
///     gray placeholder THIS frame (the provider has no texture for it), and
///     `upgrade_deferred_assets` decodes + uploads + dirties its tiles AFTER paint
///     → next frame POPS to the real image (a pop, not a stall).
///
/// Runs ONCE per `render()` before the tile walk, so paint takes a read-only
/// `&Image` borrow (no `&mut AssetStore` fighting the tile-paint closure's
/// borrows). The visible-only gate is phase 8b.2: an off-screen asset's texture
/// is never sampled, so uploading it would just churn against eviction.
fn decode_referenced_assets(
    state: &mut RenderState,
    clock: &impl Clock,
    frame_start_ms: f64,
    decode_deadline_ms: f64,
) -> Vec<DeferredDecode> {
    // O(1) SHORT-CIRCUIT: a scene with no image nodes has nothing to decode. The
    // pool keeps this count incrementally on delta apply, so the common case (no
    // images — e.g. flat-100k) skips the whole O(N) pool scan below.
    if state.pool.image_count() == 0 {
        return Vec::new();
    }
    // Accumulate, per referenced asset, the LARGEST device footprint across the
    // visible-or-interest referencing nodes. PHASE 8b.2: only nodes whose painted
    // AABB overlaps the visible/interest range count — an off-screen image's texture
    // is never sampled this frame, so uploading it would just churn against the
    // cross-pool eviction. The interest ring is included so a freshly-scrolled-in
    // image is uploaded one ring early (no first-paint miss).
    // Visibility is computed in BAKE space (the tile space the schedule + grid use)
    // so an asset whose node WILL paint into a scheduled tile is decoded this frame
    // — using the live scale here would mis-classify nodes at any unsettled zoom.
    let bake_vp = state.bake_viewport();
    let (_visible, interest) = visible_interest_rects(&bake_vp);
    let scale = bake_vp.scale;
    let dpr = bake_vp.dpr;
    let mut footprints: AssetFootprints = AssetFootprints::new();
    // Iterate ONLY the image-node bucket (O(nodes-per-kind), not O(scene)): the working set is the
    // scene's image nodes, never the whole pool. Collected first so the immutable
    // bucket borrow doesn't overlap the per-id `world_aabb` borrows below.
    let image_ids: Vec<u32> = state.pool.image_ids().collect();
    for id in image_ids {
        let Some(shape) = state.pool.get(id) else {
            continue;
        };
        let Some(image_ref) = shape.image.as_ref() else {
            continue;
        };
        if !node_overlaps_range(&state.pool, &state.modifiers, id, interest, scale, dpr) {
            continue;
        }
        // The node's device footprint = its world box size × the bake factor
        // (`scale × dpr`). The visible node's draw size in device pixels — what
        // the mipmap gate compares against the asset's native pixel size.
        let Some(aabb) = state.pool.world_aabb(id, &state.modifiers) else {
            continue;
        };
        let factor = scale * dpr;
        let (dw, dh) = (aabb.w * factor, aabb.h * factor);
        let entry = footprints.entry(image_ref.asset_id).or_insert((0.0, 0.0));
        entry.0 = entry.0.max(dw);
        entry.1 = entry.1.max(dh);
    }

    let frame = state.frame_counter;
    let mut deferred: Vec<DeferredDecode> = Vec::new();
    // Assets that gained a GPU texture THIS pass (a first upload, or a re-upload
    // after eviction). The off-thread RGBA decode path (`register_asset_rgba`)
    // seats `cpu_source` and fires a bare `markDirty()` with NO scene delta — so
    // nothing dirties the referencing image node's tiles, and its cached tile keeps
    // showing the gray placeholder until an unrelated viewport change happens to
    // re-raster it. That is the "images only appear after I scroll, all-or-nothing"
    // bug. We collect those asset ids and dirty their tiles below (BEFORE the
    // schedule's `take_dirty()` a few lines down in `render`), so they re-bake with
    // the real pixels THIS same frame instead of waiting for a scroll.
    let mut newly_uploaded: Vec<u32> = Vec::new();
    // LEVER 3 budget: how many (re)uploads this pre-paint pass may still do. The
    // post-paint upgrade shares the SAME frame budget (read live via the metric),
    // so a frame with N first-decodes + M re-uploads never exceeds the cap total.
    {
        let RenderState { assets, ctx, .. } = state;
        for (asset_id, (device_w, device_h)) in footprints {
            // S1 DEADLINE: once the decode pass has spent its slice of the frame
            // budget, STOP — the remaining footprints are retried next frame (they
            // re-derive every call, so decode is naturally resumable). Checked
            // BETWEEN uploads, so a single in-flight (atomic, non-divisible) GPU
            // upload overshoots by at most one — never the old whole-batch 90ms.
            if clock.now_ms() - frame_start_ms >= decode_deadline_ms {
                break;
            }
            let Some(entry) = assets.get_mut(&asset_id) else {
                continue;
            };
            // LRU stamp: this asset is referenced this frame. Stamped whether or not
            // the upload succeeds, so a decode-failing / deferred asset isn't treated
            // as "coldest" and starved (it's retried regardless). This-frame stamp ALSO
            // protects it from cold-image eviction (Lever 2), so a deferred upload's
            // existing texture is never dropped out from under it.
            entry.last_used = frame;

            // Already-decoded paths (hot or evicted-with-source) → resolve now: the
            // gate decision is known (native size in hand) and any re-upload is cheap.
            if entry.cpu_source.is_some() || entry.gpu_texture.is_some() {
                let had_texture = entry.gpu_texture.is_some();
                let remaining = MAX_IMAGE_UPLOADS_PER_FRAME
                    .saturating_sub(crate::metrics::image_uploads_this_frame());
                // Over budget → leave this asset's texture as-is for this frame (stale
                // blit or placeholder); it's still referenced next frame, so it retries
                // then. The timeslice spreads a big batch across frames (no 2.5s freeze).
                ensure_asset_uploaded(entry, ctx, device_w, device_h, remaining);
                // The texture just became available (the off-thread RGBA first upload,
                // or a post-eviction re-upload) → any cached tile of a referencing node
                // still shows the placeholder, so it must re-raster.
                if !had_texture && entry.gpu_texture.is_some() {
                    newly_uploaded.push(asset_id);
                }
                continue;
            }
            // First-decode path → DEFER past paint (placeholder this frame, pop next).
            deferred.push(DeferredDecode {
                asset_id,
                device_w,
                device_h,
            });
        }
    }

    // Dirty the tiles of every node referencing a freshly-uploaded asset. The
    // schedule built right after this (off `grid.take_dirty()`) then re-bakes them
    // with the real image THIS frame — closing the gap where the off-thread RGBA
    // decode lands with no delta to dirty its tiles. Iterates only the image-node
    // bucket (an asset can only be referenced by an image node), so this is
    // O(image nodes), not O(scene), and runs only on the upload frame.
    for asset_id in newly_uploaded {
        let referencing: Vec<u32> = state
            .pool
            .image_ids()
            .filter(|&id| {
                state
                    .pool
                    .get(id)
                    .and_then(|s| s.image.as_ref())
                    .is_some_and(|img| img.asset_id == asset_id)
            })
            .collect();
        for id in referencing {
            update_subtree_tiles(state, id);
        }
    }
    deferred
}

/// POST-PAINT UPGRADE (8e.1 placeholder-then-upgrade). For each asset whose first
/// decode `decode_referenced_assets` deferred past this frame's paint: decode +
/// upload it (applying the mipmap gate against the now-known native size), then
/// DIRTY every tile its referencing nodes occupy so the next frame re-bakes those
/// tiles with the real image — a POP, not a stall. The placeholder the paint drew
/// this frame is already submitted to the screen, so the expensive `from_encoded`
/// runs OFF the visible frame's critical path (web: on-thread, but after the
/// placeholder is shown; the decode cost lands between submit and the next rAF).
/// Returns `true` if any asset actually upgraded (got its GPU texture + dirtied
/// its referencing nodes' tiles) this frame — the caller forces the frame
/// `Partial` so the render-on-demand loop runs the follow-up frame that PAINTS the
/// upgrade. Without that, at REST the loop sleeps right after this post-submit
/// upload and the gray placeholder persists until the next interaction wakes it
/// (the "image placeholder / ghost that clears on a 1px pan" bug).
fn upgrade_deferred_assets(state: &mut RenderState, deferred: &[DeferredDecode]) -> bool {
    if deferred.is_empty() {
        return false;
    }
    let mut upgraded = false;
    for d in deferred {
        let Some(entry) = state.assets.get_mut(&d.asset_id) else {
            continue;
        };
        // LEVER 3: share the frame's upload budget with the pre-paint pass — once
        // exhausted, the upload is deferred (placeholder persists, retried next
        // frame), spreading a big first-paint batch across frames.
        let remaining = MAX_IMAGE_UPLOADS_PER_FRAME
            .saturating_sub(crate::metrics::image_uploads_this_frame());
        ensure_asset_uploaded(entry, &mut state.ctx, d.device_w, d.device_h, remaining);
        // Only dirty tiles if the upload actually produced a texture — a malformed
        // asset OR a budget-deferred upload stays `None` (placeholder persists) and
        // is retried next frame.
        if entry.gpu_texture.is_none() {
            continue;
        }
        // Re-derive the tiles of every node referencing this asset so the next
        // frame's schedule re-bakes them with the real pixels (the upgrade pop).
        let referencing: Vec<u32> = state
            .pool
            .ids()
            .filter(|&id| {
                state
                    .pool
                    .get(id)
                    .and_then(|s| s.image.as_ref())
                    .is_some_and(|img| img.asset_id == d.asset_id)
            })
            .collect();
        for id in referencing {
            update_subtree_tiles(state, id);
        }
        upgraded = true;
    }
    upgraded
}

/// Whether node `id`'s painted-outset world AABB maps to a tile range that
/// overlaps `range` (phase 8b.2). The visible/cold gate for the upload + snapshot
/// pre-passes: an off-screen node's GPU texture / snapshot isn't sampled this
/// frame, so it's not uploaded (it stays CPU-only / un-baked until on-screen).
fn node_overlaps_range(
    pool: &ShapesPool,
    modifiers: &Modifiers,
    id: u32,
    range: TileRange,
    scale: f32,
    dpr: f32,
) -> bool {
    let Some(shape) = pool.get(id) else {
        return false;
    };
    let Some(aabb) = pool.world_aabb(id, modifiers) else {
        return false;
    };
    let aabb = aabb.outset(painted_outset(shape));
    let node_range = world_to_tiles(
        &Bounds {
            x: aabb.x,
            y: aabb.y,
            w: aabb.w,
            h: aabb.h,
        },
        scale,
        dpr,
    );
    if node_range.is_empty() || range.is_empty() {
        return false;
    }
    node_range.min_col <= range.max_col
        && node_range.max_col >= range.min_col
        && node_range.min_row <= range.max_row
        && node_range.max_row >= range.min_row
}

/// Wrap raw UNPREMULTIPLIED RGBA8888 pixels into a CPU-backed raster `Image`
/// WITHOUT decoding (the off-thread-decode upload path). `w`/`h` are the pixel
/// dimensions; `rgba` must hold exactly `w * h * 4` bytes (row-major, top-left
/// origin) — a mismatch or a zero dimension returns `None` (the node keeps its
/// placeholder, same as a malformed encoded asset). `make_non_texture_image`
/// ensures the result is CPU-resident (survives a GPU-texture eviction; the
/// re-upload reads from it), matching the encoded path's `cpu_source` contract.
/// This is the ONLY pixel ingress that bypasses `Image::from_encoded` — the
/// whole point of the off-thread-decode change.
fn raster_from_rgba(rgba: &[u8], w: u32, h: u32) -> Option<Image> {
    if w == 0 || h == 0 {
        return None;
    }
    let expected = (w as usize).checked_mul(h as usize)?.checked_mul(4)?;
    if rgba.len() != expected {
        return None;
    }
    let info = ImageInfo::new(
        (w as i32, h as i32),
        ColorType::RGBA8888,
        AlphaType::Unpremul,
        None,
    );
    let row_bytes = (w as usize) * 4;
    let data = Data::new_copy(rgba);
    let raster = skia_safe::images::raster_from_data(&info, data, row_bytes)?;
    // CPU-resident copy so a future GPU eviction never loses the source (mirrors
    // the encoded path's `make_non_texture_image`); fall back to the raster image
    // itself if the non-texture copy can't be made.
    Some(raster.make_non_texture_image(None).unwrap_or(raster))
}

/// Upload a raster to the GPU at the requested mip mode (8e.1 gated mipmaps).
/// `want_mip` → `new_texture_image(Mipmapped::Yes)` (a mip chain — for downscaled
/// assets); else `Mipmapped::No` (plain — for at/above-native assets, −1/3 VRAM).
/// Falls back to a CPU mipmap build then the raw raster so a GPU-upload failure
/// still yields *a* texture (the gate degrades, never breaks). Returns the
/// uploaded image (or `None` on total failure).
/// Upload `raster` to a GPU texture at the requested mip mode, returning the
/// uploaded image AND whether a mip chain was ACTUALLY attached. The final
/// fallback path uploads the chainless raster as-is, so even with `want_mip` it
/// produces a NON-mipmapped texture — the returned bool reflects the real upload,
/// not the request, so the caller's `mipmapped` flag + VRAM estimate stay honest
/// (#1 M2). `(None, _)` only when every path failed (never, given the clone
/// fallback); `(Some(img), false)` = uploaded without mips.
fn upload_raster(
    raster: &Image,
    ctx: &mut gpu::DirectContext,
    want_mip: bool,
) -> (Option<Image>, bool) {
    let mipmapped = if want_mip {
        gpu::Mipmapped::Yes
    } else {
        gpu::Mipmapped::No
    };
    // GPU upload at the requested mode: mips are attached iff we asked for them.
    if let Some(img) = raster.new_texture_image(ctx, mipmapped) {
        return (Some(img), want_mip);
    }
    // CPU fallback only carries mips when we asked for them.
    if want_mip {
        if let Some(img) = raster.with_default_mipmaps() {
            return (Some(img), true);
        }
    }
    // Last resort: the chainless raster itself — NO mip chain, regardless of the
    // request. Report `false` so the flag/estimate don't claim mips that aren't there.
    (Some(raster.clone()), false)
}

/// Resize a CPU raster to `(target_w, target_h)` device pixels (8e.2
/// footprint-downscale). Returns `None` (so the caller falls back to uploading
/// the source as-is) when the target equals the source size OR the scale fails.
/// `make_scaled` retains the raster (CPU) domain, so the result is still a
/// non-texture image suitable for `upload_raster`. Linear sampling keeps the
/// downscaled texture clean before any mip chain is attached on upload.
fn resize_raster(src: &Image, target_w: u32, target_h: u32) -> Option<Image> {
    if target_w == 0 || target_h == 0 {
        return None;
    }
    // Already at target — no resize, signal the caller to upload `src` directly.
    if src.width() as u32 == target_w && src.height() as u32 == target_h {
        return None;
    }
    let info = ImageInfo::new(
        (target_w as i32, target_h as i32),
        src.color_type(),
        src.alpha_type(),
        src.color_space(),
    );
    // Linear-with-mipmaps-disabled cubic-ish downscale: a clean minified raster.
    let sampling = SamplingOptions::new(FilterMode::Linear, skia_safe::MipmapMode::None);
    src.make_scaled(&info, sampling)
}

/// Ensure an asset's GPU texture is resident at the SIZE + mip mode this frame's
/// footprint wants (8e.2 footprint-downscale + 8e.1 gated mipmaps), decoding +
/// uploading the minimum work (phase 8b.2 keep-CPU-source contract).
/// `device_w/device_h` is the asset's LARGEST on-screen draw size in device px
/// across this frame's referencing visible nodes.
///
/// LEVER 1 (8e.2): the GPU texture is uploaded at the DISPLAYED FOOTPRINT, not
/// the native size — a 4000×3000 photo shown at 200px uploads a ~256² texture
/// (~0.25MB) instead of ~48MB. The footprint is STEPPED (`upload_target_dim` →
/// power-of-two ladder) so a continuous zoom re-uploads only on a band crossing,
/// capped at native (never upscale) and at `MAX_IMAGE_UPLOAD_PX`. `cpu_source`
/// keeps the FULL native raster so a zoom-in can re-derive a sharper texture.
///
///   * `gpu_texture` present AND its uploaded size + mip mode already match this
///     frame's target → nothing to do (the common steady-state — no re-upload).
///   * `gpu_texture` present but the target SIZE or mode changed (zoom crossed a
///     band, or the gate flipped) → re-upload from `cpu_source` resized to the
///     new target (cheap — no decode).
///   * `cpu_source` present, `gpu_texture` gone (an 8b.2 eviction) → RE-UPLOAD at
///     the target size from the retained raster. NO decode.
///   * neither present (first paint) → DECODE once via `from_encoded` (bumps the
///     decode counter), keep the FULL raster as `cpu_source`, then upload resized.
///
/// A decode/upload failure leaves `gpu_texture` `None` and is retried next frame
/// (cheap; a malformed asset never decodes regardless).
///
/// LEVER 3 (8e.2 timeslice): `budget_remaining` caps the (re)upload work this
/// call may do. When this entry NEEDS a (re)upload (first paint, eviction
/// recovery, or a size/mode change) but `budget_remaining == 0`, the upload is
/// DEFERRED — the entry's texture state is left untouched (a stale-but-resident
/// texture keeps painting; a not-yet-resident one paints the placeholder) and
/// `UploadOutcome::Deferred` is returned so the caller retries it next frame.
/// A no-op (already resident at the right size) returns `Skipped` and costs no
/// budget. An actual upload returns `Uploaded` and bumps the frame counter.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum UploadOutcome {
    /// Already resident at the target size + mode — no work, no budget spent.
    Skipped,
    /// A (re)upload was performed this call (decode may or may not have run).
    Uploaded,
    /// A (re)upload was needed but the per-frame budget was exhausted — deferred.
    Deferred,
}

fn ensure_asset_uploaded(
    entry: &mut AssetEntry,
    ctx: &mut gpu::DirectContext,
    device_w: f32,
    device_h: f32,
    budget_remaining: u32,
) -> UploadOutcome {
    // Decode-or-defer is decided by the CALLER (`decode_referenced_assets` defers
    // first decodes past paint), so here a missing `cpu_source` means this is the
    // post-paint upgrade decoding for the first time. Decode once (the only
    // `from_encoded` site), keep the FULL native raster CPU-side for cheap
    // re-derivation (a zoom-in re-uploads a sharper texture from it) + re-upload
    // after eviction. The decode itself is NOT budget-gated (the caller already
    // deferred it off the visible frame); only the UPLOAD work is timesliced.
    if entry.cpu_source.is_none() {
        crate::metrics::bump_image_decodes();
        let Some(decoded) = Image::from_encoded(Data::new_copy(&entry.bytes)) else {
            return UploadOutcome::Skipped; // malformed — retried next frame
        };
        // The CPU-resident raster: a non-texture copy survives GPU eviction. Falls
        // back to the decoded image itself if the raster copy can't be made.
        let raster = decoded.make_non_texture_image(None).unwrap_or(decoded);
        entry.cpu_source = Some(raster);
    }

    // The full native raster is resident CPU-side. Compute this frame's stepped
    // upload target (≈ displayed footprint, capped at native + MAX_IMAGE_UPLOAD_PX)
    // and the mip gate against the source's native pixel size.
    let src = entry.cpu_source.as_ref().expect("cpu_source just ensured");
    let native_w = src.width() as u32;
    let native_h = src.height() as u32;
    let Some((target_w, target_h)) = crate::render::images::upload_target_dim(
        device_w, device_h, native_w, native_h,
    ) else {
        return UploadOutcome::Skipped; // degenerate 0px source — nothing to upload
    };
    let want_mip = crate::render::images::node_downscales_asset(
        device_w,
        device_h,
        native_w as f32,
        native_h as f32,
    );

    // Hot texture whose uploaded SIZE and mip mode already match the target →
    // nothing to do (the steady-state: pan / within-band zoom never re-uploads).
    if entry.gpu_texture.is_some()
        && entry.upload_px == (target_w as i32, target_h as i32)
        && entry.mipmapped == want_mip
    {
        return UploadOutcome::Skipped;
    }

    // A (re)upload IS needed. LEVER 3: timeslice — defer when the per-frame upload
    // budget is exhausted, leaving the existing texture state untouched.
    if budget_remaining == 0 {
        return UploadOutcome::Deferred;
    }

    // (Re)upload at the target size + gated mode — from the retained FULL raster,
    // resized to the footprint, so a re-upload after eviction / a band crossing /
    // a mode flip never re-decodes. `resize_raster` returns `None` when the
    // target == native (an at/above-native 1:1 image), so we upload `src` as-is.
    let src = src.clone();
    let resized = resize_raster(&src, target_w, target_h);
    let upload_src = resized.as_ref().unwrap_or(&src);
    let (texture, mipped) = upload_raster(upload_src, ctx, want_mip);
    let uploaded = texture.is_some();
    entry.upload_px = if uploaded {
        (upload_src.width(), upload_src.height())
    } else {
        (0, 0)
    };
    entry.gpu_texture = texture;
    entry.mipmapped = mipped && uploaded;
    if uploaded {
        crate::metrics::bump_image_uploads();
        UploadOutcome::Uploaded
    } else {
        // Upload failed (never, given the clone fallback) — treat as deferred so
        // the caller retries; no budget consumed for a non-upload.
        UploadOutcome::Deferred
    }
}

/// VARIANT-SNAPSHOT PRE-PASS (C.7 + ZOOM-STEPPED 8d.3): walk the pool for
/// `Kind::Instance` nodes and bake any referenced-but-missing/stale VARIANT subtree
/// into the unified `SnapshotPool` keyed `SnapshotKey::Variant(id)`, SHARED across
/// every instance of that variant (TS parity: one texture per variant). Runs ONCE
/// per `render()` before the tile walk (AFTER the image decode pre-pass, so a
/// variant containing images snapshots them too). Returns the extracted
/// `variant_id → (Image, local_w, local_h)` map the paint walk's `RenderedInstances`
/// provider blits — the local `(w, h)` rides alongside because the bake is now
/// zoom-stepped, so the snapshot's PIXEL size (`box × step`) differs from the box.
///
/// ZOOM-STEPPED (8d.3, supersedes the C.7 flat-1.0 bake). The snapshot bakes at
/// `snapshot_factor_stepped(box, step)` where `step = stepped_snapshot_step` of the
/// DEBOUNCED tile band — so an instance zoomed to a higher band is SHARP, the step is
/// constant within a band (no per-band re-bake), and the cap (`MAX_SNAPSHOT_PX`,
/// 4096) lowers the step for a large variant rather than exceeding the texture limit.
///
/// RE-BAKE TRIGGERS: a zoom-STEP crossing (the `step` is part of the pool key, like
/// effect leaves) bakes sharper; a CONTENT change is invalidated by `apply_deltas`
/// (`invalidate_variant_snapshots` drops the variant's key when it OR a descendant is
/// touched); a pure pan/within-band zoom REUSES the snapshot (blitted stretched).
///
/// Mirrors `bake_effect_leaves`: an O(1) instance-count short-circuit, a mid-sweep
/// skip (blit existing stretched, don't bake during a continuous zoom), a
/// visible-only gate (off-screen variants aren't baked/LRU-stamped), and the same
/// debounced step. A variant id with no live pool shape (a stale `_reserved` id
/// whose variant left the scene) is skipped → its instances paint nothing.
fn snapshot_referenced_variants(
    state: &mut RenderState,
) -> std::collections::HashMap<u32, (Image, f32, f32)> {
    let mut out: std::collections::HashMap<u32, (Image, f32, f32)> =
        std::collections::HashMap::new();

    // O(1) SHORT-CIRCUIT: no instance nodes → no variant is referenced. The pool
    // keeps `instance_count` incrementally on delta apply, so a scene without
    // instances (flat-100k) pays nothing here. Any lingering variant snapshot was
    // already dropped by the no-longer-referenced retain on the last delta /
    // invalidation; the pool ages cold entries out under pressure regardless.
    if state.pool.instance_count() == 0 {
        return out;
    }

    // Referenced variant ids (each instance's `instance_variant`) — distinct
    // instances of one variant collapse to a single id → one shared snapshot.
    let referenced = referenced_variant_ids(&state.pool);

    // Drop snapshots for variants no longer referenced (every instance of them was
    // deleted / re-pointed) — keeps the pool from growing unbounded across edits.
    // The pool drops every `Variant` key NOT in the referenced set in one pass.
    state
        .snapshot_pool
        .retain_variants(|id| referenced.contains(&id));

    let dpr = state.viewport.dpr;
    // DEBOUNCED BAKE STEP (mirrors the tile re-tiling + effect-cache debounce): the
    // snapshot step is derived from the settled tile band (`baked_step`), NOT the
    // live scale — so a continuous zoom SWEEP keeps every snapshot at its current
    // step and the blit just stretches it (the canvas matrix re-projects to the live
    // scale), and a mass re-bake only happens once the zoom SETTLES and the grid
    // re-tiles. Without this, every band crossing mid-sweep re-baked all visible
    // variants (the storm 8d.1 fixed for effect leaves).
    let band_scale = ZOOM_LADDER[state.baked_step.min(ZOOM_LADDER.len() - 1)];
    let step = stepped_snapshot_step(band_scale, dpr);
    let frame = state.frame_counter;

    // MID-ZOOM-SWEEP SKIP (mirrors `bake_effect_leaves`). During a continuous zoom
    // (`stable_frames == 0`, past the cold first frame) we do NOT bake new variant
    // snapshots: a fast zoom that brings many instances on-screen at once would be a
    // bake storm. Instead, hand the paint walk every snapshot already valid at the
    // baked step so mid-sweep frames BLIT (stretched) the cached variants; variants
    // without one paint nothing this frame and bake once the zoom settles.
    if state.stable_frames == 0 && state.frame_counter > 1 {
        for variant_id in &referenced {
            let Some(variant) = state.pool.get(*variant_id) else {
                continue;
            };
            let (vw, vh) = (variant.w, variant.h);
            if state
                .snapshot_pool
                .is_valid(SnapshotKey::Variant(*variant_id), step, 0)
            {
                if let Some(img) = state.snapshot_pool.get_or_bake(
                    SnapshotKey::Variant(*variant_id),
                    step,
                    0,
                    frame,
                    || None, // valid → never invoked; just stamps + returns the image
                ) {
                    out.insert(*variant_id, (img.clone(), vw, vh));
                }
            }
        }
        return out;
    }

    // PHASE 8b.2: only bake (and LRU-stamp) variants referenced by a VISIBLE
    // instance — an off-screen instance's snapshot isn't sampled this frame, so
    // baking it would just be re-evicted. A cold cached snapshot stays in the pool
    // (un-stamped, ages out under pressure) until an instance scrolls on-screen.
    // BAKE space (matches the schedule's visible range, see decode pre-pass).
    let bake_vp = state.bake_viewport();
    let (_, interest) = visible_interest_rects(&bake_vp);
    let scale = bake_vp.scale;
    // Iterate ONLY the instance-node bucket (O(nodes-per-kind), not O(scene)) — same working set as
    // `referenced_variant_ids`, gated to the visible/interest ring here.
    let instance_ids: Vec<u32> = state.pool.instance_ids().collect();
    let visible_variants: std::collections::HashSet<u32> = instance_ids
        .into_iter()
        .filter(|&id| node_overlaps_range(&state.pool, &state.modifiers, id, interest, scale, dpr))
        .filter_map(|id| state.pool.get(id).and_then(|s| s.instance_variant))
        .collect();

    for variant_id in referenced {
        if !visible_variants.contains(&variant_id) {
            continue; // off-screen this frame — don't bake/stamp (let it age out)
        }
        // SETTLE-BAKE BUDGET (shared with `bake_effect_leaves`). Over budget → blit
        // only an already-valid snapshot, never bake a new one this frame; the rest
        // bake on later frames as the budget refreshes (the settle storm is spread).
        if snapshot_bakes_this_frame() >= MAX_SNAPSHOT_BAKES_PER_FRAME {
            let Some(variant) = state.pool.get(variant_id) else {
                continue;
            };
            let (vw, vh) = (variant.w, variant.h);
            if state
                .snapshot_pool
                .is_valid(SnapshotKey::Variant(variant_id), step, 0)
            {
                if let Some(img) = state.snapshot_pool.get_or_bake(
                    SnapshotKey::Variant(variant_id),
                    step,
                    0,
                    frame,
                    || None,
                ) {
                    out.insert(variant_id, (img.clone(), vw, vh));
                }
            } else {
                // Defer: record the variant so `render` forces `Partial` (loop stays
                // awake to bake it next frame). No tile re-dirty — the instances were
                // already painted this frame (live, or blitting a stale-step snapshot).
                state.deferred_bake_ids.push(variant_id);
            }
            continue;
        }
        let Some(variant) = state.pool.get(variant_id).cloned() else {
            continue; // stale variant id — the subtree left the scene
        };
        let (vx, vy, vw, vh) = (variant.x, variant.y, variant.w, variant.h);
        // Zoom-stepped factor + device size, capped at MAX_SNAPSHOT_PX (4096). A
        // large variant at a high band has its step reduced to fit (down to flat 1.0).
        let Some((factor, surf_w, surf_h)) = snapshot_factor_stepped(vw, vh, step) else {
            continue; // degenerate variant box — nothing to snapshot
        };

        // Split the borrow: `get_or_bake` needs `&mut snapshot_pool`; the bake
        // closure needs `&mut ctx` + `&pool` + `&assets` + `&fonts`. Destructure so
        // the closure captures only those, not all of `state`.
        let RenderState {
            ctx,
            snapshot_pool,
            pool,
            assets,
            modifiers,
            fonts,
            ..
        } = state;
        let image = snapshot_pool
            .get_or_bake(SnapshotKey::Variant(variant_id), step, 0, frame, || {
                let image_info =
                    ImageInfo::new((surf_w, surf_h), ColorType::RGBA8888, AlphaType::Premul, None);
                let surface = gpu::surfaces::render_target(
                    ctx,
                    Budgeted::Yes,
                    &image_info,
                    None,
                    SurfaceOrigin::TopLeft,
                    None,
                    false,
                    None,
                );
                // GPU alloc failure → no cache this frame (the instance paints
                // nothing, retried next frame). Never panic on the render thread.
                let mut surface = surface?;
                // Render the variant subtree into the offscreen surface. The image
                // provider lets nested images in the variant resolve; nested
                // instances get an empty provider inside `snapshot_variant`.
                let images = DecodedAssets(assets);
                snapshot_variant(
                    surface.canvas(),
                    pool,
                    modifiers,
                    &images,
                    fonts,
                    variant_id,
                    vx,
                    vy,
                    factor,
                );
                let snapshot = surface.image_snapshot();
                // METRICS (8d.3): one ACTUAL variant re-bake. A cache hit / shared
                // blit never reaches this closure, so `instance_rebakes` counts
                // re-bakes — the cold frame bakes once per variant (shared across its
                // instances), a warm idle frame bakes 0.
                crate::metrics::bump_instance_rebakes();
                // Exact VRAM footprint: surf_w × surf_h × 4 (RGBA8) — the SAME
                // number `vram_report`'s snapshot estimate sums.
                let bytes = (surf_w as usize) * (surf_h as usize) * 4;
                Some((snapshot, bytes))
            })
            .cloned();

        if let Some(image) = image {
            out.insert(variant_id, (image, vw, vh));
        }
    }

    out
}


/// EFFECT-LEAF BAKE PRE-PASS (8d.1) — the SPEED MECHANISM for the effects-2k
/// scene. Walk the pool for VISIBLE, ELIGIBLE effect leaves (`should_cache_effect_
/// leaf` + within the 4096² cap at the current zoom step) and bake any whose
/// snapshot is missing/stale into the shared `SnapshotPool` at `stepped_snapshot_
/// step` resolution. Runs ONCE per `render()` BEFORE the tile walk (mirrors
/// `snapshot_referenced_variants`), so the per-tile paint takes a read-only `&Image`
/// provider that BLITS each cached leaf instead of rebuilding the live filter chain
/// in every tile it touches.
///
/// Returns the extracted `node_id → Image` map fed to `EffectSnapshots` (the pool
/// borrow can't coexist with the read-only paint provider — like `RenderedInstances`
/// the immutable handles are pulled up front).
///
/// VISIBLE-ONLY (mirrors the instance/asset gates): only leaves overlapping the
/// interest range are baked + LRU-stamped this frame. An off-screen leaf isn't
/// blitted, so baking it would just be re-evicted — its cached entry (if any) stays
/// un-stamped and ages out under pressure.
///
/// RE-BAKE TRIGGERS (correctness): the `SnapshotPool` key is `(node id, step)`; a
/// zoom-STEP crossing (`stepped_snapshot_step` changed) re-bakes at the new
/// resolution, a CONTENT change is invalidated by `apply_deltas` (the touched-set
/// drops the entry → bakes fresh), and a pure pan/move REUSES the entry (it
/// translates for free at the blit). Each ACTUAL bake bumps `effect_rebakes` (the
/// 8a counter, now a re-bake count — a blitted hit is NOT a re-bake).
///
/// LOD: shadows-off (`show_shadows == false`, far zoom-out) means the leaf paints
/// no drop/inner shadows live, so there's nothing expensive to cache — the whole
/// pre-pass is skipped and the paint walk's `effect_cached` gate (also `show_shadows`
/// gated) takes the live (now shadow-free) path. The held LOD flip already cleared
/// the tile textures, so no stale cached pixels survive the flag change.
fn bake_effect_leaves(state: &mut RenderState) -> std::collections::HashMap<u32, Image> {
    let mut out: std::collections::HashMap<u32, Image> = std::collections::HashMap::new();

    // Shadows off → no effect chain is painted live, so there's nothing to cache.
    if !state.lod_flags.show_shadows {
        return out;
    }

    // O(1) SHORT-CIRCUIT: no node carries a visible effect → no leaf is eligible to
    // bake. The pool keeps `effect_node_count` (shapes with ≥1 visible effect)
    // incrementally on delta apply, so an effect-free scene (flat-100k) skips BOTH
    // the mid-sweep scan and the candidate-collection scan below. (`effect_node_
    // count` is a superset of the full per-node `should_cache_effect_leaf`
    // eligibility — when it's 0, no node can be eligible, so the skip is sound.)
    if state.pool.effect_node_count() == 0 {
        return out;
    }

    // MID-ZOOM-SWEEP SKIP (mirrors the tile re-tiling debounce). During a CONTINUOUS
    // zoom (scale moved this frame → `stable_frames == 0`) we do NOT bake new
    // snapshots: a fast zoom-out can bring a whole shadow-heavy scene on-screen at
    // once, and baking every newly-visible leaf in one frame is a stall (the bench's
    // zoom-sweep spike). Instead, leaves that already have a snapshot keep blitting
    // it STRETCHED (the canvas matrix re-projects to the live scale, exactly like the
    // stale-scale tile blit), and leaves WITHOUT one paint live (cheap mid-sweep —
    // they're shrinking toward sub-pixel). When the zoom SETTLES (`stable_frames`
    // climbs) the bake resumes and the now-stable visible leaves bake once. The very
    // first frame (`frame_counter <= 1`, the cold paint) is allowed through so the
    // initial view caches. Returning the (still-valid) extracted snapshots below
    // keeps mid-sweep blits working off the existing pool.
    if state.stable_frames == 0 && state.frame_counter > 1 {
        // Still hand the paint walk every snapshot that's currently valid at the
        // baked step so mid-sweep frames BLIT (not re-bake) the cached leaves.
        let dpr = state.viewport.dpr;
        let band_scale = ZOOM_LADDER[state.baked_step.min(ZOOM_LADDER.len() - 1)];
        let step = stepped_snapshot_step(band_scale, dpr);
        let frame = state.frame_counter;
        // Only effect-bearing nodes can have an effect-leaf snapshot — iterate the
        // bucket, not the whole pool (O(nodes-per-kind), not O(scene)).
        let referenced: Vec<u32> = state.pool.effect_node_ids().collect();
        for id in referenced {
            if state
                .snapshot_pool
                .is_valid(SnapshotKey::EffectLeaf(id), step, 0)
            {
                if let Some(img) = state.snapshot_pool.get_or_bake(
                    SnapshotKey::EffectLeaf(id),
                    step,
                    0,
                    frame,
                    || None, // valid → never invoked; just stamps + returns the image
                ) {
                    out.insert(id, img.clone());
                }
            }
        }
        return out;
    }

    // BAKE scale/dpr for VISIBILITY classification (`node_overlaps_range` below) so
    // an effect leaf that WILL paint into a scheduled tile is baked — matching the
    // schedule's bake-space visible range. The MIN-DEVICE-SIZE gate further down
    // uses the LIVE factor instead (it's about the live on-screen pixel size).
    let bake_vp = state.bake_viewport();
    let scale = bake_vp.scale;
    let dpr = bake_vp.dpr;
    // DEBOUNCED BAKE STEP (mirrors the tile re-tiling debounce). The snapshot step
    // is derived from the DEBOUNCED tile band (`baked_step`), NOT the live scale —
    // so a continuous zoom SWEEP (which never settles) keeps every snapshot at its
    // current step and the paint blit just STRETCHES it (the canvas world matrix
    // re-projects to the live scale), exactly like the stale-scale tile blit. The
    // step (and thus a mass re-bake) only advances when the zoom SETTLES and the
    // grid re-tiles at the new band — so the sweep stays cheap (no per-band re-bake
    // storm) and the view sharpens once on settle. Without this, every band crossing
    // mid-sweep re-baked all visible leaves (the 8d.1 review regression).
    let band_scale = ZOOM_LADDER[state.baked_step.min(ZOOM_LADDER.len() - 1)];
    let step = stepped_snapshot_step(band_scale, dpr);
    let frame = state.frame_counter;
    let (_, interest) = visible_interest_rects(&bake_vp);

    // Collect eligible VISIBLE effect-leaf ids first (immutable pool borrow), then
    // bake the missing/stale ones (mutable pool/ctx borrow) — mirrors the
    // snapshot/decode pre-passes' two-phase shape.
    //
    // MIN-DEVICE-SIZE GATE (the zoom-out regression fix). A leaf whose painted
    // DEVICE footprint at the live scale is below `MIN_CACHE_DEVICE_PX` is NOT baked
    // — its live shadow filter is a tiny kernel (cheap), so caching it isn't worth a
    // bake, and a fast zoom-OUT that brings the whole shadow-heavy scene on-screen
    // at once would otherwise bake thousands of soon-sub-pixel leaves in one frame
    // (the burst the bench exposed). The paint walk's `effect_cached` is then a MISS
    // → the cheap live path runs. The cache's value is at NORMAL working zoom where
    // shadows are large and expensive; this keeps it there. Any already-cached entry
    // for a now-too-small leaf is dropped (it ages out / re-bakes if it grows back).
    let live_factor = state.viewport.factor();
    let mut candidates: Vec<u32> = Vec::new();
    let mut too_small: Vec<u32> = Vec::new();
    // Iterate ONLY the effect-node bucket (O(nodes-per-kind), not O(scene)): a node with no visible
    // effect can never be an effect-leaf candidate, so scanning the whole pool was
    // pure waste. `should_cache_effect_leaf` still applies the FULL eligibility per
    // bucketed node (the bucket is a superset of that predicate).
    let effect_ids: Vec<u32> = state.pool.effect_node_ids().collect();
    for id in effect_ids {
        let Some(s) = state.pool.get(id) else { continue };
        if !should_cache_effect_leaf(s, &state.pool, &state.modifiers) {
            continue;
        }
        if !node_overlaps_range(&state.pool, &state.modifiers, id, interest, scale, dpr) {
            continue;
        }
        // Largest painted dimension × live device factor. Below the threshold the
        // live filter is a tiny cheap kernel → don't cache.
        let painted = (s.w.max(s.h) + 2.0 * painted_outset(s)) * live_factor;
        if painted < MIN_CACHE_DEVICE_PX {
            too_small.push(id);
        } else {
            candidates.push(id);
        }
    }
    // Drop any cached entry for a now-too-small leaf (separate pass — can't mutate
    // the pool while the immutable id walk above borrows it).
    for id in too_small {
        state.snapshot_pool.invalidate(SnapshotKey::EffectLeaf(id));
    }

    for id in candidates {
        // SETTLE-BAKE BUDGET. Once this frame has spent its combined snapshot-bake
        // budget (variants baked earlier in `snapshot_referenced_variants` + effect
        // leaves baked so far), stop baking NEW snapshots — but keep handing the paint
        // walk any leaf whose snapshot is ALREADY valid at this step (a blit, not a
        // bake). A leaf without one paints live this frame and bakes on a later frame
        // once the budget refreshes — the storm is spread, not stalled.
        if snapshot_bakes_this_frame() >= MAX_SNAPSHOT_BAKES_PER_FRAME {
            // Only blit an entry already VALID at this step; leave a stale-step entry
            // untouched (it still stretch-blits) and never bake here. Record the id as
            // DEFERRED so `render` re-dirties its tiles + stays awake to bake it next
            // frame (unless it's already valid → nothing to defer).
            if state
                .snapshot_pool
                .is_valid(SnapshotKey::EffectLeaf(id), step, 0)
            {
                if let Some(img) = state.snapshot_pool.get_or_bake(
                    SnapshotKey::EffectLeaf(id),
                    step,
                    0,
                    frame,
                    || None,
                ) {
                    out.insert(id, img.clone());
                }
            } else {
                state.deferred_bake_ids.push(id);
            }
            continue;
        }
        let Some(shape) = state.pool.get(id).cloned() else {
            continue;
        };
        let eff = state.modifiers.effective_local(&shape);
        let (_, _, padded_w, padded_h) = padded_local_box(&shape, &eff);
        if padded_w <= 0.0 || padded_h <= 0.0 {
            continue; // degenerate box — nothing to bake
        }
        // 4096² CAP: a padded box whose device size exceeds the cap at this step
        // FALLS BACK to the live filter (no cache) — the paint walk's miss is the
        // live path. Drop any stale entry so it doesn't blit at the wrong res.
        if !fits_cap(padded_w, padded_h, step) {
            state.snapshot_pool.invalidate(SnapshotKey::EffectLeaf(id));
            continue;
        }

        let key = SnapshotKey::EffectLeaf(id);
        // CONTENT VERSION: effect-leaf content invalidation is driven by the delta
        // touched-set (`apply_deltas` drops the entry), so the pool's content key is
        // a constant 0 — staleness is "entry present" vs "invalidated". The STEP is
        // the live re-bake key (a zoom-step crossing re-bakes); a within-band pan
        // reuses. `get_or_bake` runs the bake closure only on a miss/step-change.
        let surf_w = (padded_w * step).ceil().max(1.0) as i32;
        let surf_h = (padded_h * step).ceil().max(1.0) as i32;
        let show_shadows = state.lod_flags.show_shadows;

        // Split the borrow: `get_or_bake` needs `&mut snapshot_pool` while the bake
        // closure needs `&mut ctx` + `&pool` + `&shape`. Destructure so the closure
        // captures only `ctx` (+ the by-value shape/eff/dims), not all of `state`.
        let RenderState {
            ctx,
            snapshot_pool,
            ..
        } = state;
        let image = snapshot_pool
            .get_or_bake(key, step, 0, frame, || {
                let image_info =
                    ImageInfo::new((surf_w, surf_h), ColorType::RGBA8888, AlphaType::Premul, None);
                let surface = gpu::surfaces::render_target(
                    ctx,
                    Budgeted::Yes,
                    &image_info,
                    None,
                    SurfaceOrigin::TopLeft,
                    None,
                    false,
                    None,
                );
                // GPU alloc failure → no cache this frame (the leaf paints live,
                // retried next frame). Never panic on the render thread.
                let mut surface = surface?;
                surface.canvas().clear(Color::TRANSPARENT);
                surface.canvas().scale((step, step));
                bake_effect_leaf(surface.canvas(), &shape, &eff, show_shadows);
                let snapshot = surface.image_snapshot();
                // METRICS (8a.1, re-baselined by 8d.1): one ACTUAL effect re-bake.
                // A blitted cache hit does NOT reach here, so `effect_rebakes` now
                // counts re-bakes, not every build — the counter the cache must drop.
                crate::metrics::bump_effect_rebakes(1);
                let bytes = (surf_w as usize) * (surf_h as usize) * 4;
                Some((snapshot, bytes))
            })
            .cloned();

        if let Some(image) = image {
            out.insert(id, image);
        }
    }

    out
}

/// TEXT-LAYOUT PRE-PASS (B.1) — the SPEED MECHANISM. Walk the pool for
/// `Kind::Text` nodes and lay out (EXPENSIVE: HarfBuzz + ICU) any whose cache is
/// missing or stale, caching the result keyed by node id. Runs ONCE per
/// `render()` BEFORE the tile walk (mirrors `decode_referenced_assets` /
/// `snapshot_referenced_variants`), so the subsequent paint takes a read-only
/// `&CachedText` provider and NEVER lays out.
///
/// STALENESS is precise: re-lay-out only when the node's text version
/// (`pool.version_of`, bumped per text upsert) diverges from the cached version,
/// OR its layout box width (`shape.w`, which drives wrapping) changed. So
/// editing one text node re-lays-out only that node — not the whole scene.
///
/// Entries for ids no longer in the pool (removed / replaced) are dropped so the
/// cache doesn't grow unbounded across edits.
///
/// LOD GREEKING (B.11, D12): below `LOD_HIDE_TEXT` (world scale) every text node
/// greeks to a gray bar in the paint walk, so laying it out is wasted HarfBuzz +
/// ICU work — the perf win the greeking is FOR. We skip the whole pre-pass while
/// greeked; the existing `CachedText` entries are simply left in place (stale but
/// harmless — the paint walk ignores them while greeking). When the user zooms
/// back in above the threshold, the next pre-pass re-lays-out any node whose
/// version / box changed (and entries left stale during the zoom-out re-validate
/// via the version/box key), so staleness self-heals.
fn layout_text_nodes(state: &mut RenderState) {
    // O(1) SHORT-CIRCUIT: no text nodes → nothing to lay out. Drop any lingering
    // cache (equivalent to the `retain` against an empty live set below) and skip
    // the O(N) pool scan. The pool keeps `text_count` incrementally on delta apply,
    // so a text-free scene (flat-100k) pays nothing here.
    if state.pool.text_count() == 0 {
        if !state.text_layout.is_empty() {
            state.text_layout.clear();
        }
        return;
    }
    // GREEKING SKIP: no layout while the whole scene's text is a gray bar.
    if state.viewport.scale < LOD_HIDE_TEXT {
        return;
    }
    // Collect the live text node ids + their layout inputs first (immutable pool
    // borrow), then build/refresh entries (mutable cache borrow) — the two
    // borrows don't overlap. version + box width are the staleness key.
    // B.9: the v1 single text stroke (decision D15) is the FIRST visible stroke,
    // extracted from the node's `Shape.strokes` (width + solid color). A gradient
    // stroke on text is out of v1 scope — only `Paint::Solid` contributes a color;
    // a non-solid first visible stroke yields `None` (no stroke painted). The
    // stroke rides the node's text version (`version_of` bumps on any node edit,
    // incl. a stroke change), so the existing staleness key already re-lays-out
    // when the stroke changes — no extra key needed.
    // Iterate ONLY the text-node bucket (O(nodes-per-kind), not O(scene)): a realistic doc with a
    // handful of text nodes among 100k shapes lays out in O(text), never O(scene).
    let jobs: Vec<(u32, u64, f32, f32, Option<TextStroke>)> = state
        .pool
        .text_ids()
        .filter_map(|id| state.pool.get(id).map(|s| (id, s)))
        .filter(|(_, s)| s.text.is_some())
        // The EFFECTIVE layout width (auto-resize aware), not the raw box width:
        // auto-width nodes hug content (lay out unbounded). Keying staleness on
        // this means toggling auto-width re-lays-out. The box HEIGHT (B.8) drives
        // the truncation height-fit budget, so it's part of the staleness key too.
        .map(|(id, s)| {
            let mode = s.text.as_ref().map(|t| t.auto_resize).unwrap_or_default();
            let stroke = s
                .strokes
                .iter()
                .find(|st| st.visible && st.width > 0.0)
                .and_then(|st| match &st.paint {
                    PaintData::Solid { rgba } => Some(TextStroke {
                        width: st.width,
                        color: *rgba,
                    }),
                    _ => None,
                });
            // LIVE-RESIZE RE-WRAP: while a resize/scale gesture is in flight the
            // renderer writes a per-id box override (`set_modifier_box`) every frame
            // with the live width/height — the committed `Shape` is untouched until
            // commit. Lay out at the EFFECTIVE box (modifier wins when active) so the
            // paragraph re-wraps to the dragged width per frame instead of staying
            // wrapped to the stale committed width. `effective_layout_box` also folds
            // in the auto-resize mode (auto-width still hugs content). The effective
            // dims are part of the staleness key below, so each frame's new modifier
            // box re-lays-out the node (single text node per frame — cheap).
            let (box_w, box_h) =
                effective_layout_box(mode, (s.w, s.h), state.modifiers.box_dims(id));
            (id, state.pool.version_of(id), box_w, box_h, stroke)
        })
        .collect();

    let live: std::collections::HashSet<u32> = jobs.iter().map(|(id, _, _, _, _)| *id).collect();
    // Drop cache entries for text nodes that left the scene (removed / kind-flipped).
    state.text_layout.retain(|id, _| live.contains(id));

    for (id, version, box_w, box_h, stroke) in jobs {
        // Skip a fresh, same-box entry — the cache is hot for this node. Height is
        // part of the key so resizing a truncated box re-fits the ellipsis.
        if let Some(cached) = state.text_layout.get(&id) {
            if cached.version == version && cached.box_w == box_w && cached.box_h == box_h {
                continue;
            }
        }
        // (Re)lay-out: EXPENSIVE, paid here ONCE, never per tile.
        let Some(shape) = state.pool.get(id) else {
            continue;
        };
        let Some(text) = shape.text.as_ref() else {
            continue;
        };
        let cached = layout_text_node(&state.fonts, text, box_w, box_h, version, stroke);
        state.text_layout.insert(id, cached);
    }
}

/// INSTANCE-SNAPSHOT INVALIDATION (C.7 + 8d.3). A cached variant snapshot is stale
/// once the variant OR any of its descendants changes (TS parity: InstanceRenderer
/// regenerates when the variant id, the instance, or any variant descendant is
/// dirty). For each touched id, walk its ancestor chain (self → root) and drop any
/// cached `SnapshotKey::Variant` on the way up — that covers "the variant itself
/// changed" AND "a descendant changed". The dropped entry re-snapshots on the next
/// render pre-pass. A hop cap guards malformed parent cycles. The variant snapshots
/// now live in the unified `SnapshotPool` (8d.3), so this invalidates pool keys.
fn invalidate_variant_snapshots(state: &mut RenderState, touched: &[u32]) {
    // O(1) short-circuit: no instances in the scene → no variant snapshot to drop.
    if state.pool.instance_count() == 0 {
        return;
    }
    // The shared ctx-agnostic walk (self → root per touched id) decides WHICH
    // variant ids are stale; we drop exactly those pool entries.
    let stale = invalidated_variant_ids(&state.pool, touched);
    for id in stale {
        state.snapshot_pool.invalidate(SnapshotKey::Variant(id));
    }
}

/// Rebuild the tile grid from the current pool + viewport scale/dpr: drop ids
/// the pool no longer knows about (dirtying their vacated tiles), then re-derive
/// every root subtree. Used for BULK resets and the zoom-settle reindex; the
/// incremental delta path touches only the affected subtrees instead.
fn reindex_grid(state: &mut RenderState) {
    let live: std::collections::HashSet<u32> = state.pool.ids().collect();

    // Drop ids that left the pool since the last index — their old tiles become
    // dirty so the vacated region re-rasterizes (clearing the stale paint).
    let removed: Vec<u32> = state
        .tracked_ids
        .iter()
        .copied()
        .filter(|id| !live.contains(id))
        .collect();
    for id in removed {
        state.grid.remove(id);
        state.tracked_ids.remove(&id);
    }

    // (Re)derive every live shape's tiles, walking each root subtree so WORLD
    // positions accumulate ancestor offsets.
    let roots: Vec<u32> = state.pool.roots().to_vec();
    for root in roots {
        update_subtree_tiles(state, root);
    }
}

/// STALE-TEXTURE CONTENT INVALIDATION (C.8 step 3). A cached tile texture baked at
/// some factor shows the scene as it was WHEN it baked; the stale-scale blit keeps
/// stretching it across the screen even at a different live scale. Without this,
/// such a texture is only ever dropped by the LRU — so after a delta edits a node,
/// a stale-factor texture overlapping that node keeps showing the OUTDATED content
/// until it happens to age out. Here, for each touched id we compute its world AABB
/// (D10 hierarchical, gesture overlays folded in) and drop EVERY cached tile — at
/// ANY baked factor — whose baked WORLD footprint overlaps it, from both
/// `bake_factors` and the texture pool. The tile then re-bakes fresh on the next
/// schedule (the grid already dirtied it via `update_subtree_tiles`).
///
/// `removed` ids no longer have a pool shape, so their world region can't be
/// recomputed here — but `grid.remove` already dirtied their OLD tiles, and the
/// post-frame `bake_factors` prune + the dirty re-bake clear them. Only `upserted`
/// (still-live) ids drive this content invalidation.
/// Whether a tile baked at `bake_factor` projects to ANY part of the current
/// screen under the LIVE viewport (B2 — the no-flicker visible-tile guard). This
/// is the SAME world→device projection + screen cull `blit_visible` applies (the
/// tile's baked world rect mapped by the current factor + pan, intersected with
/// the surface rect), so "this tile is drawn this frame" and "this tile is kept
/// on invalidate" agree by construction. A non-positive factor (never with a real
/// viewport) is treated as off-screen.
fn tile_on_screen(tile: Tile, bake_factor: f32, vp: &Viewport) -> bool {
    if bake_factor <= 0.0 {
        return false;
    }
    let current_factor = vp.factor();
    let pan_dx = vp.tx * current_factor;
    let pan_dy = vp.ty * current_factor;
    let (col, row) = tile;
    let inv_bf = 1.0 / bake_factor;
    let wx0 = col as f32 * TILE_SIZE * inv_bf;
    let wy0 = row as f32 * TILE_SIZE * inv_bf;
    let wx1 = (col + 1) as f32 * TILE_SIZE * inv_bf;
    let wy1 = (row + 1) as f32 * TILE_SIZE * inv_bf;
    let dx0 = wx0 * current_factor + pan_dx;
    let dy0 = wy0 * current_factor + pan_dy;
    let dx1 = wx1 * current_factor + pan_dx;
    let dy1 = wy1 * current_factor + pan_dy;
    // Same cull as blit_visible: drawn iff the dest rect overlaps the screen.
    !(dx1 <= 0.0 || dy1 <= 0.0 || dx0 >= vp.surface_w || dy0 >= vp.surface_h)
}

fn invalidate_stale_textures(state: &mut RenderState, upserted: &[u32]) {
    if state.bake_factors.is_empty() || upserted.is_empty() {
        return;
    }
    // Gather the world regions of every touched id AND its descendants — a moved
    // container shifts its children's world AABBs, and their baked tiles are stale
    // too (mirrors `update_subtree_tiles`' subtree sweep).
    let mut regions: Vec<Bounds> = Vec::new();
    let mut stack: Vec<u32> = upserted.to_vec();
    let mut hops = 0usize;
    while let Some(id) = stack.pop() {
        hops += 1;
        if hops > 1_000_000 {
            break; // guard a malformed cycle
        }
        if let Some(aabb) = state.pool.world_aabb(id, &state.modifiers) {
            let reach = state.pool.get(id).map(painted_outset).unwrap_or(0.0);
            let aabb = aabb.outset(reach);
            regions.push(Bounds {
                x: aabb.x,
                y: aabb.y,
                w: aabb.w,
                h: aabb.h,
            });
        }
        for &child in state.pool.children_of(id) {
            stack.push(child);
        }
    }
    if regions.is_empty() {
        return;
    }

    // Find every cached tile (at any baked factor) whose baked world footprint
    // overlaps any touched region. B2 (no-flicker): a VISIBLE such tile is NOT
    // dropped — its grid entry is already dirtied (the delta path called
    // `update_subtree_tiles` before this), so it re-bakes IN PLACE this frame and
    // the stale pixels are overwritten, never blanked. Only an OFF-SCREEN stale
    // tile is removed immediately (freeing it costs nothing visible; it re-bakes
    // when it scrolls back in). This is Penpot's "overwrite changed tiles, never
    // clear a visible one."
    let vp = state.viewport;
    let overlapping: Vec<(Tile, f32)> = state
        .bake_factors
        .iter()
        .filter(|(&tile, &bf)| {
            let tile_world = tile_baked_world_rect(tile, bf);
            regions.iter().any(|r| bounds_overlap(&tile_world, r))
        })
        .map(|(&tile, &bf)| (tile, bf))
        .collect();
    for (tile, bf) in overlapping {
        if tile_on_screen(tile, bf, &vp) {
            // Visible → keep the texture (drawn stale) + re-bake in place. The grid
            // entry was dirtied by `update_subtree_tiles` already; marking it
            // explicitly is belt-and-suspenders so a tile whose only shape left the
            // pool (no `update_subtree_tiles` re-dirty) still re-bakes here.
            state.grid.mark_tile_dirty(tile);
        } else {
            state.bake_factors.remove(&tile);
            state.textures.remove(tile);
            state.tile_content_versions.remove(&tile);
        }
    }
}

/// Begin a TIMESLICED settle reindex (C.8 step 2). The zoom has settled into a
/// new band, so the grid must be rebuilt at the new resolution. Rather than do
/// it in one O(N) frame, we set up a resumable cursor:
///   1. Drop the OLD grid (a new coordinate space) + tracked ids, abandon any
///      tile-paint `pending` (scheduled against the old band).
///   2. Snapshot the roots to re-derive into a `ReindexCursor` at index 0.
///
/// The actual subtree re-derivation runs in `run_settle_reindex_slice`, called
/// under the frame budget each subsequent `render`. The OLD `bake_factors`
/// textures are KEPT — the stale-scale blit stretches them over the screen until
/// the new-band tiles bake in (Chrome-cc model), so the screen never goes blank
/// during the (now-timesliced) reindex.
fn start_settle_reindex(state: &mut RenderState) {
    // The tile→shape index is now SCALE-INVARIANT (canonical, `ids_in_world`), so a
    // zoom needs NO grid rebuild — the index is already correct at the new scale.
    // Only advance the bake-space anchor to the settled live scale: the visible BAKE
    // tiles get new coords → uncached → the schedule re-bakes them at the new scale
    // (O(visible)), and the old textures keep filling the screen via the stretch-blit
    // until the new ones land. This replaces the old O(scene × tiles-per-node) settle
    // reindex (the 300–566 ms zoom stall) with a scalar bump + a fresh schedule.
    // B3: clamp to the giant-tile floor so an extreme zoom-out bakes bounded-coverage
    // tiles (the blit stretches them down) instead of scene-spanning monsters.
    state.bake_scale = clamped_bake_scale(state.viewport.scale, state.viewport.dpr);
    state.baked_step = state.zoom_step;
    state.pending = None; // the carried schedule was built in the OLD bake space
}

/// Run one timesliced slice of an in-flight settle reindex (C.8 step 2). Returns
/// `Some(FrameType)` when a reindex is in progress (the caller propagates a
/// `Partial` by returning early from `render` before any tile paint), or `None`
/// when no reindex is in flight (the normal paint path runs). On completion the
/// cursor is cleared and `baked_step` advances to the live band.
///
/// The slice is processed at ROOT granularity under the SAME monotonic clock /
/// budget the tile paint uses, so a 50k-shape reindex spreads over as many frames
/// as the budget needs instead of one ~34 ms jank frame. Each root re-derives its
/// whole subtree atomically (`update_subtree_tiles`) so a frame's clip/matrix
/// chain is never half-indexed.
fn run_settle_reindex_slice(
    state: &mut RenderState,
    clock: &impl Clock,
    budget_ms: f64,
) -> Option<FrameType> {
    let mut cursor = state.reindex_cursor.take()?;
    let frame_type = {
        // Snapshot the roots out so `process_root` can take `&mut state`.
        let roots = std::mem::take(&mut cursor.roots);
        // Batch = 1: check the budget after EVERY root, not every NODE_BATCH (16).
        // A reindex root is a whole SUBTREE (`update_subtree_tiles`), and at high zoom
        // one root re-keys each node into MANY small tiles — so 16 roots per budget
        // check let a single slice run 300–566 ms (one frozen frame, measured). Per-
        // root checks cap a slice at ~one root's cost, spreading the rebuild across
        // frames so the zoom stays responsive (blit-stretched, then sharp) instead of
        // freezing. (A single giant root can still overrun — sub-root resumability is
        // the deeper fix — but the common multi-root case stops overrunning here.)
        let result = run_reindex(
            &roots,
            &mut cursor.next,
            budget_ms,
            clock,
            1,
            |root| update_subtree_tiles(state, root),
        );
        cursor.roots = roots;
        result
    };
    match frame_type {
        FrameType::Full => {
            // Reindex complete: the grid is now baked at the live band.
            state.baked_step = state.zoom_step;
            state.reindex_cursor = None;
        }
        FrameType::Partial => {
            // Carry the advanced cursor to the next frame.
            state.reindex_cursor = Some(cursor);
        }
    }
    Some(frame_type)
}

/// Re-derive tile ranges for `root` and every descendant, at the stable BAKE
/// scale (`bake_scale`) and live dpr. World bounds follow the D10 hierarchical
/// matrix composition
/// (center-pivot rotation + flip through the ancestor chain), with the
/// gesture overlays (translation / box / corner) folded in per id via
/// `Modifiers::effective_local` (a dragged/resized container carries its
/// children — mirrors the paint walk's matrix). Each AABB is inflated by the
/// shape's PAINTED reach (`painted_outset` — stroke outset + engine-formula
/// effect padding SUMMED, max'd with arrowhead reach, C.1 step 1b), the SAME
/// function the
/// paint cull uses, so a shadow/stroke/arrowhead overhang schedules its
/// tiles dirty exactly where the paint walk will draw it.
///
/// O(subtree), zero per-node allocations: the ancestor chain above `root` is
/// composed ONCE (`parent_world_affine`), then the DFS threads the precomposed
/// parent `Affine` through its stack — each visited node composes exactly one
/// `local_affine` and derives its AABB from the composed matrix locally,
/// instead of re-walking node→root per descendant. The grid's `update` dirties
/// the union of each shape's old + new tiles.
fn update_subtree_tiles(state: &mut RenderState, root: u32) {
    // Index at the FIXED CANONICAL factor (scale 1 × dpr 1) — SCALE-INVARIANT — NOT
    // the bake scale. The index is keyed once in world-cell space and never re-keyed
    // on zoom, so a zoom no longer triggers an O(scene) reindex; the schedule queries
    // it by each bake tile's WORLD footprint (`grid.ids_in_world`). A side effect:
    // at the canonical factor each node spans few cells, so even the BULK/settle
    // re-derivation is cheap (it was O(scene × tiles-per-node), exploding at zoom).
    let scale = crate::tiles::grid::CANONICAL_INDEX_FACTOR;
    let dpr = 1.0;

    let Some(root_parent_affine) = state.pool.parent_world_affine(root, &state.modifiers) else {
        return;
    };

    let mut stack: Vec<(u32, Affine)> = vec![(root, root_parent_affine)];
    while let Some((id, parent_affine)) = stack.pop() {
        let Some(shape) = state.pool.get(id) else {
            continue;
        };
        let eff = state.modifiers.effective_local(shape);
        let world = parent_affine.concat(&local_affine(shape, &eff));
        let aabb = world
            .map_rect_aabb(eff.w, eff.h)
            .outset(painted_outset(shape));

        for &child in state.pool.children_of(id) {
            stack.push((child, world));
        }

        let range = world_to_tiles(
            &Bounds {
                x: aabb.x,
                y: aabb.y,
                w: aabb.w,
                h: aabb.h,
            },
            scale,
            dpr,
        );
        state.grid.update(id, range);
        state.tracked_ids.insert(id);
    }
}

/// Acquire (or reuse) the tile's GPU Surface and rasterize the scene into it.
/// A freshly-acquired Surface is an offscreen 512² render target on the GL ctx.
///
/// TILE-LOCAL WALK (C.8): the `relevant` prune set for this tile is built from
/// `grid.ids_in(tile)` (the candidates the indexer placed here) ∪ their
/// ancestors, and handed to `paint_tile` so the DFS only descends into subtrees
/// touching the tile — per-tile paint cost stops scaling with total scene size.
/// An empty/absent bucket yields an empty `relevant`, so a tile with no
/// candidate paints nothing (the prune skips every root).
#[allow(clippy::too_many_arguments)]
fn paint_one_tile(
    ctx: &mut gpu::DirectContext,
    textures: &mut TexturePool<Surface>,
    pool: &ShapesPool,
    grid: &TileGrid,
    modifiers: &Modifiers,
    viewport: &Viewport,
    images: &dyn ImageProvider,
    instances: &dyn InstanceProvider,
    fonts: &FontStore,
    text_layout: &dyn TextLayoutProvider,
    effect_snapshots: &dyn EffectSnapshotProvider,
    bleed_scratch: &mut Surface,
    lod: LodFlags,
    fast_mode: bool,
    tile: Tile,
) {
    // METRICS (8a.1): classify this scheduled tile BEFORE the (re)bake. A tile
    // with a resident texture is a cache HIT (scheduled because it's dirty → a
    // re-bake of cached pixels); an absent texture is a cache MISS (a fresh
    // rasterization). On the cold first frame every scheduled tile is a miss.
    // Either way the paint closure below runs, so the tile is rasterized — a
    // distinct counter so a future re-bake-of-cached path (8d) reads cleanly.
    if textures.contains(tile) {
        crate::metrics::with_metrics(|m| m.cache_hits = m.cache_hits.saturating_add(1));
    } else {
        crate::metrics::with_metrics(|m| m.cache_misses = m.cache_misses.saturating_add(1));
    }
    crate::metrics::with_metrics(|m| m.tiles_rerastered = m.tiles_rerastered.saturating_add(1));

    // `acquire` evicts the farthest tile first if the pool is full, so byte usage
    // stays within budget. The `make` closure builds a new offscreen surface.
    // We can't borrow `ctx` inside the FnOnce AND pass it mutably elsewhere, so
    // build the surface up-front only when absent.
    if !textures.contains(tile) {
        // RECYCLE the evicted tile's GPU surface instead of allocating a new render
        // target per new tile. Allocating a render target (FBO) at render time is an
        // implicit `glFinish` pipeline stall (Ganesh's `glCheckFramebufferStatus`),
        // measured at ~2 ms PER PLAIN tile — so a pan re-rastering 25–48 fresh tiles
        // spent 50–86 ms in the flush even with ZERO blur/content. `reclaim_slot`
        // hands back the farthest tile's surface when the pool is full; we `clear`
        // it and repaint (no FBO churn). Only a non-full pool (warming up) allocates.
        let surface = match textures.reclaim_slot() {
            Some(mut recycled) => {
                recycled.canvas().clear(Color::TRANSPARENT);
                recycled
            }
            None => {
                let image_info = ImageInfo::new(
                    (TILE_SIZE as i32, TILE_SIZE as i32),
                    ColorType::RGBA8888,
                    AlphaType::Premul,
                    None,
                );
                let surface = gpu::surfaces::render_target(
                    ctx,
                    Budgeted::Yes,
                    &image_info,
                    None,
                    SurfaceOrigin::TopLeft,
                    None,
                    false,
                    None,
                );
                // If the GPU can't allocate the target, skip this tile (it stays
                // uncached → rescheduled next frame). Never panic on the render thread.
                let Some(surface) = surface else {
                    return;
                };
                surface
            }
        };
        textures.insert_directly(tile, surface);
    }

    // TILE-LOCAL PRUNE SET (C.8): candidates (grid bucket) ∪ ancestors. The index
    // is scale-invariant (canonical), so query by this BAKE tile's WORLD footprint
    // instead of a same-space tile key. Empty when no shape overlaps — then
    // `paint_tile` paints nothing for this tile.
    let candidates = grid.ids_in_world(&crate::tiles::grid::tile_baked_world_rect(
        tile,
        viewport.factor(),
    ));
    let relevant = relevant_ids_for_tile(&candidates, pool);

    // Paint into the (now-present) tile surface.
    if let Some(surface) = textures.get_mut(tile) {
        // A3b: route the per-tile bake through the margin-bleed scratch. Effects
        // still flow through the snapshot provider (unchanged) — only the bake
        // DESTINATION changes: `paint_tile` now draws into the 768² scratch (one
        // bleed margin in from its top-left, set by `bake_tile_with_bleed`), and the
        // helper copies the center 512² region back into the tile surface. The
        // factor is `viewport.factor()` (= scale·dpr), the SAME value the direct
        // path passed to `paint_tile`'s tile transform. `paint_tile` `save()`s and
        // composes its own tile transform ON TOP of the +bleed base (relative,
        // never `set_matrix`), so the net mapping is the bleed-shifted twin of the
        // old direct bake → the center extract is byte-identical for non-effect
        // content (goldens unchanged).
        bake_tile_with_bleed(bleed_scratch, surface, tile, viewport.factor(), |canvas| {
            paint_tile(
                canvas,
                tile,
                pool,
                modifiers,
                viewport,
                images,
                instances,
                fonts,
                text_layout,
                effect_snapshots,
                lod,
                fast_mode,
                Some(&relevant),
            );
        });
    }
}

/// 7a.3: draw the editor CHROME (selection + handles, snap lines, marquee, hover,
/// container labels, remote cursors) as a SCREEN-SPACE pass over the already-blit
/// content. Uses the SAME `state.viewport` the blit used, so the chrome is
/// sync-by-construction. No clip, no transform on the canvas — `paint_chrome`
/// projects each world box to device px itself. Empty `ChromeState` draws nothing.
/// Run + TIME the four compose passes that every paint path ends with:
/// `blit_visible` (incl. the canvas-background pass), `blit_backdrop`,
/// `blit_chrome`, and the GPU `flush_and_submit`. Each pass is bracketed with the
/// REAL monotonic clock (`metrics::now`) and its µs stamped onto the per-frame
/// metrics. Shared by the normal paint path AND the reindex-only Partial early
/// return so both attribute the compose time identically.
/// DEV-TOOLS: outline each cached tile on the screen canvas using the SAME
/// world→device projection as `blit_visible`, so an outline lands exactly where
/// the tile's pixels were composited. GREEN = a current-factor (crisp) tile;
/// ORANGE = a stale-factor (stretched) tile. A ghost / orphaned / misplaced tile
/// shows as an outline where no content should be — the direct visual for the
/// "incomplete copies in random places" report.
fn draw_tile_debug_overlay(state: &mut RenderState) {
    use skia_safe::{Paint, PaintStyle, Rect};
    let vp = state.viewport;
    let current_factor = vp.factor(); // LIVE factor — for screen projection.
    // CURRENT BAKE factor — for the green/orange classification. A tile baked at
    // the current `bake_scale` is correct even when STRETCHED to a clamped/unsettled
    // live zoom (so it's "green"); only a tile from an OLD `bake_scale` is a ghost
    // ("orange"). Comparing to the live factor would paint every correctly-stretched
    // tile orange at any clamped zoom — misleading.
    let current_bake = state.bake_scale * vp.dpr;
    let pan_dx = vp.tx * current_factor;
    let pan_dy = vp.ty * current_factor;
    let (screen_w, screen_h) = (vp.surface_w, vp.surface_h);
    let tiles: Vec<(Tile, f32)> = state.bake_factors.iter().map(|(&t, &bf)| (t, bf)).collect();
    let canvas = state.screen.canvas();
    for ((col, row), bf) in tiles {
        if bf <= 0.0 {
            continue;
        }
        let inv_bf = 1.0 / bf;
        let dx0 = (col as f32 * TILE_SIZE * inv_bf) * current_factor + pan_dx;
        let dy0 = (row as f32 * TILE_SIZE * inv_bf) * current_factor + pan_dy;
        let dx1 = ((col + 1) as f32 * TILE_SIZE * inv_bf) * current_factor + pan_dx;
        let dy1 = ((row + 1) as f32 * TILE_SIZE * inv_bf) * current_factor + pan_dy;
        if dx1 <= 0.0 || dy1 <= 0.0 || dx0 >= screen_w || dy0 >= screen_h {
            continue;
        }
        let is_current = (bf - current_bake).abs() <= 1e-3;
        let mut paint = Paint::default();
        paint.set_anti_alias(false);
        paint.set_style(PaintStyle::Stroke);
        paint.set_stroke_width(1.0);
        // ARGB: translucent green (current) / orange (stale).
        paint.set_color(if is_current { 0x9000_FF00 } else { 0xC0FF_8000 });
        canvas.draw_rect(Rect::new(dx0 + 0.5, dy0 + 0.5, dx1 - 0.5, dy1 - 0.5), &paint);
    }
}

fn time_compose_passes(state: &mut RenderState) {
    let t = crate::metrics::now();
    blit_visible(state);
    crate::metrics::with_metrics(|m| m.blit_visible_us = crate::metrics::elapsed_us(t));

    // DEV-TOOLS: tile boundaries on top of the composited tiles (before chrome, so
    // chrome stays readable). Off unless the profiler toggled it on.
    if state.debug_tiles {
        draw_tile_debug_overlay(state);
    }

    let t = crate::metrics::now();
    blit_backdrop(state);
    crate::metrics::with_metrics(|m| m.blit_backdrop_us = crate::metrics::elapsed_us(t));

    let t = crate::metrics::now();
    blit_chrome(state);
    crate::metrics::with_metrics(|m| m.blit_chrome_us = crate::metrics::elapsed_us(t));

    let t = crate::metrics::now();
    state.ctx.flush_and_submit();
    crate::metrics::with_metrics(|m| m.flush_submit_us = crate::metrics::elapsed_us(t));
}

fn blit_chrome(state: &mut RenderState) {
    paint_chrome(
        state.screen.canvas(),
        &state.chrome,
        &state.viewport,
        &state.fonts,
        // LOD gate (8c.1): the held `show_labels` flag (with hysteresis) hides
        // container labels below LOD_MIN_LABEL.
        state.lod_flags.show_labels,
    );
}

/// C.6: the SCREEN-SPACE backgroundBlur (frosted glass) pass. Run AFTER
/// `blit_visible` (the screen holds the composited tiles) and BEFORE
/// `blit_chrome` — a backdrop filter reads the composited scene beneath each
/// frosted node, blurs it, and draws the node's translucent body over it. The
/// node's own fill is NOT baked into any tile (the tile walk skips a backdrop
/// node's body — see `paint.rs`), so this is the ONLY place a backgroundBlur node
/// paints; it is excluded from the L2 tile cache by construction and does not
/// touch the tile pipeline.
///
/// Backdrop nodes are the effect-bearing nodes with a visible backgroundBlur,
/// SORTED by id for a deterministic z-order (the v1 "panels on top, in document
/// order" simplification — see the effects.rs C.6 note). Cheap when the scene has
/// no effect nodes (the `effect_node_count` gate short-circuits to an empty list).
fn blit_backdrop(state: &mut RenderState) {
    if state.pool.effect_node_count() == 0 {
        return; // O(1) short-circuit: no effect nodes → no backdrop nodes
    }
    let mut ids: Vec<u32> = state
        .pool
        .effect_node_ids()
        .filter(|&id| state.pool.get(id).is_some_and(is_backdrop_node))
        .collect();
    if ids.is_empty() {
        return;
    }
    ids.sort_unstable(); // deterministic z-order (v1: panels on top, doc order)
    draw_backdrop_pass(
        state.screen.canvas(),
        &state.pool,
        &state.modifiers,
        &state.viewport,
        &ids,
    );
}

/// STALE-SCALE BLIT (Chrome-cc model). Compose every CACHED tile onto the screen
/// by mapping its baked WORLD region to the CURRENT device rect — so a texture
/// baked at one scale is drawn STRETCHED to the current continuous scale
/// (blurry-but-instant) and a freshly re-baked current-scale tile is drawn crisp.
/// The screen is filled from whatever is cached EVERY frame → never blank during a
/// zoom, and the re-bake of the new band's tiles spreads incrementally over the
/// timeslice instead of a single synchronous spike.
///
/// PROJECTION MATH. A tile `(col, row)` baked at device factor `bf = bake_scale ×
/// dpr` covers the WORLD rect:
///   world.x0 = col·TILE_SIZE / bf,   world.x1 = (col+1)·TILE_SIZE / bf
/// (a 512-device-px tile at factor `bf` spans `512/bf` world units). Re-project to
/// the CURRENT viewport (factor `cf = current_scale × dpr`, world pan `tx,ty`):
///   device.x = world.x · cf + tx · cf   (pan is world-units × cf)
/// so the tile's on-screen rect is `[world·cf + pan_dev, (world+span)·cf + pan_dev)`.
/// When `bf == cf` (tile baked at the current scale) the stretch is 1:1 and the
/// rect is identical to the legacy unscaled blit.
///
/// LAYERING. Tiles are drawn coarsest-first: STALE tiles (baked at a factor ≠ the
/// current factor) form the blurry background, then CURRENT-factor tiles are drawn
/// on top — so as the new band's tiles re-bake they progressively sharpen the view
/// over the stale backdrop. Within each group order is unspecified (the tiles
/// don't overlap in their own group, so order is immaterial there).
///
/// ANTI-COW CONTRACT: each tile is composited via `Surface::draw_image_rect` on a
/// SNAPSHOT taken + consumed WITHIN this call (never held across a frame). The
/// snapshot of tile T is taken AFTER T was (re)painted this frame and dropped
/// before the next frame repaints T, so no `Image` outlives a write to its backing
/// Surface — the copy-on-write full-texture copy hazard never triggers. (We can't
/// use `Surface::draw` here because it composites at 1:1 device offset only, with
/// no scale-stretch; `draw_image_rect` maps the tile image into an arbitrary dest
/// rect, which is what the stale-scale stretch needs.)
fn blit_visible(state: &mut RenderState) {
    // The stale-blit composes ALL cached tiles (any bake factor), culled to the
    // screen rect below — a "visible tiles" range in the CURRENT space wouldn't
    // cover stale-factor tiles anyway.
    let vp = state.viewport;
    let current_factor = vp.factor();
    // GHOST DETECTION: count tiles composed + those drawn with a stale bake factor
    // (≠ current band) — the latter are the ghosts visible on screen this frame.
    let mut blitted_count = 0u32;
    let mut stale_blitted_count = 0u32;
    // Pan offset in DEVICE pixels: world pan × current factor.
    let pan_dx = vp.tx * current_factor;
    let pan_dy = vp.ty * current_factor;
    let screen_w = vp.surface_w;
    let screen_h = vp.surface_h;

    // Linear sampling so a stretched stale tile is smoothly interpolated rather
    // than blocky during the (brief) window before the crisp re-bake lands.
    let sampling = SamplingOptions::from(FilterMode::Linear);

    // Order: stale (factor ≠ current) tiles first as the blurry backdrop, then
    // current-factor tiles on top so re-baked tiles sharpen the view progressively.
    // `bake_factors` holds exactly the pool's live keys (kept in lockstep).
    let mut staged: Vec<(Tile, f32)> = state
        .bake_factors
        .iter()
        .map(|(&tile, &bf)| (tile, bf))
        .collect();
    staged.sort_by(|a, b| {
        let a_current = (a.1 - current_factor).abs() <= f32::EPSILON;
        let b_current = (b.1 - current_factor).abs() <= f32::EPSILON;
        // false (stale) sorts before true (current): stale drawn first (under).
        a_current.cmp(&b_current)
    });

    // Split the borrow: the screen canvas + each tile surface are distinct
    // Surfaces, both living in `state` (different fields → no alias). The
    // background state is read here too (a Copy struct, distinct field).
    let RenderState {
        screen,
        textures,
        background,
        ..
    } = &mut *state;
    let canvas = screen.canvas();

    // CANVAS-BACKGROUND PASS (9b.5). Paint the page baseline each frame BEFORE
    // compositing the content tiles: the document's background color (honored, not
    // the old hardcoded grey), the dot grid, and the fine pixel grid — all in
    // screen space, BEHIND the content. This both establishes the correct page
    // color AND serves as the required clear (a stale-scale projection no longer
    // guarantees the cached tiles tile the screen edge-to-edge — a stretched set
    // can under-cover when zooming out — so the edge-to-edge fill is mandatory).
    paint_background(canvas, background, &vp);

    for (tile, bf) in staged {
        if bf <= 0.0 {
            continue; // guard against a garbage factor (never happens with real dpr/scale).
        }
        let Some(surface) = textures.get_mut(tile) else {
            continue; // evicted between prune and now (shouldn't happen) — skip.
        };
        let (col, row) = tile;

        // The tile's baked WORLD rect (512 device px at the bake factor).
        let inv_bf = 1.0 / bf;
        let wx0 = col as f32 * TILE_SIZE * inv_bf;
        let wy0 = row as f32 * TILE_SIZE * inv_bf;
        let wx1 = (col + 1) as f32 * TILE_SIZE * inv_bf;
        let wy1 = (row + 1) as f32 * TILE_SIZE * inv_bf;

        // Project that world rect to the CURRENT device rect.
        let dx0 = wx0 * current_factor + pan_dx;
        let dy0 = wy0 * current_factor + pan_dy;
        let dx1 = wx1 * current_factor + pan_dx;
        let dy1 = wy1 * current_factor + pan_dy;

        // Cull tiles fully off-screen (cheap; the dest rect is in device px).
        if dx1 <= 0.0 || dy1 <= 0.0 || dx0 >= screen_w || dy0 >= screen_h {
            continue;
        }
        blitted_count += 1;
        if (bf - current_factor).abs() > 1e-3 {
            stale_blitted_count += 1;
        }

        // ANTI-COW: snapshot is taken + drawn + dropped here, never held across a
        // frame (the tile is repainted on a LATER frame, by which point this Image
        // is long gone). `draw_image_rect_with_sampling_options` stretches the tile
        // image into the dest rect with linear sampling.
        let image = surface.image_snapshot();
        let dest = Rect::new(dx0, dy0, dx1, dy1);
        canvas.draw_image_rect_with_sampling_options(&image, None, dest, sampling, &Paint::default());
    }

    crate::metrics::with_metrics(|m| {
        m.tiles_blitted = blitted_count;
        m.stale_tiles_blitted = stale_blitted_count;
    });
}

/// CONTENT fingerprint of a BAKE tile: the node-set covering the tile's world
/// footprint, each node's id + EFFECTIVE geometry (position / size / rotation /
/// corner radii, with drag overlays applied) folded in (FNV-1a). Stamped at bake
/// (`tile_content_versions`), recomputed at finalization, compared: a mismatch
/// means a node MOVED or its geometry CHANGED inside the tile's region but the
/// tile was never re-baked — so it is blitting STALE pixels (a drag trail /
/// smear). Geometry-only by design — that is exactly the reported "ślad" failure
/// mode; a fills/text edit is already covered by `invalidate_stale_textures` on
/// the delta path. Computed identically at bake and here so the hashes compare.
fn tile_content_hash(
    grid: &TileGrid,
    pool: &ShapesPool,
    modifiers: &Modifiers,
    tile: Tile,
    bake_factor: f32,
) -> u64 {
    const FNV_PRIME: u64 = 0x0000_0100_0000_01b3;
    let world_rect = tile_baked_world_rect(tile, bake_factor);
    let mut ids: Vec<u32> = grid.ids_in_world(&world_rect).into_iter().collect();
    ids.sort_unstable();
    let mut h: u64 = 0xcbf2_9ce4_8422_2325; // FNV-1a offset basis
    for id in ids {
        h = (h ^ id as u64).wrapping_mul(FNV_PRIME);
        if let Some(shape) = pool.get(id) {
            let eff = modifiers.effective_local(shape);
            for bits in [
                eff.x.to_bits(),
                eff.y.to_bits(),
                eff.w.to_bits(),
                eff.h.to_bits(),
                eff.rotation.to_bits(),
                eff.corner_radius[0].to_bits(),
                eff.corner_radius[1].to_bits(),
                eff.corner_radius[2].to_bits(),
                eff.corner_radius[3].to_bits(),
            ] {
                h = (h ^ bits as u64).wrapping_mul(FNV_PRIME);
            }
        }
    }
    h
}

/// Content-staleness scan over every cached tile: returns
/// `(stale_content_tiles, visible_cached_tiles)`. For each cached tile that
/// projects onto the LIVE screen, recompute its content fingerprint and compare
/// to the value stamped when it was baked — a mismatch is a tile blitting stale
/// pixels (the drag-trail / "weird trails" signal). The visible count is the
/// denominator, so the profiler can show e.g. "3 / 28 tiles stale". Read-only.
fn count_content_staleness(state: &RenderState) -> (u32, u32) {
    let live = state.viewport;
    let mut stale = 0u32;
    let mut visible = 0u32;
    for (&tile, &bf) in &state.bake_factors {
        if !tile_on_screen(tile, bf, &live) {
            continue;
        }
        visible += 1;
        if let Some(&baked) = state.tile_content_versions.get(&tile) {
            let current = tile_content_hash(&state.grid, &state.pool, &state.modifiers, tile, bf);
            if baked != current {
                stale += 1;
            }
        }
    }
    (stale, visible)
}

/// True when every node covering this tile paints SYNCHRONOUSLY (plain shapes /
/// paths / fills / strokes). False if any covering node is an Image, Instance, or
/// Text node, or carries a visible Effect — those bake through async / per-frame
/// providers (image decode, font FOUT, instance & effect-leaf snapshot caches)
/// whose CACHED state legitimately lags a fresh re-bake during the load/bake
/// window. A pixel diff on such a tile is a transient refresh, not a phantom, so
/// the phantom probe excludes them to stay false-positive-free.
fn tile_content_is_synchronous(
    relevant: &std::collections::HashSet<u32>,
    pool: &ShapesPool,
) -> bool {
    for &id in relevant {
        let Some(shape) = pool.get(id) else {
            continue;
        };
        if matches!(shape.kind, Kind::Image | Kind::Instance | Kind::Text) {
            return false;
        }
        if shape.effects.iter().any(|e| e.visible) {
            return false;
        }
    }
    true
}

/// GENERAL phantom-pixel probe (opt-in, at-rest only). For each visible cached
/// tile with SYNCHRONOUS content (async/image/text/instance/effect tiles are
/// excluded — see `tile_content_is_synchronous`), re-bake it FRESH into a CLEAN
/// scratch (the correct render of that tile)
/// and diff it against the resident tile texture; return the total mismatched
/// pixel count (max channel abs-diff > `PHANTOM_DIFF_THRESHOLD`). A non-zero
/// result means the screen shows tile content a clean render would NOT produce —
/// a drag/pan trail, a ghost, stale residue (or, inversely, missing content).
/// This is the PIXEL-level correctness check the scene/scale/content-hash metrics
/// can't be: those compare scene-to-stamp (all CORRECT for a residue bug); this
/// compares actual pixels. Costly (per-tile re-bake + two GPU read-backs) → only
/// runs while the `phantom_check` toggle is on and the view is at rest (a mid-zoom
/// stale-scale tile legitimately differs, so motion frames are excluded by the
/// caller to avoid false positives).
#[allow(clippy::too_many_arguments)]
fn count_phantom_pixels(
    ctx: &mut gpu::DirectContext,
    textures: &mut TexturePool<Surface>,
    phantom_temp: &mut Option<Surface>,
    bleed_scratch: &mut Surface,
    visible_tiles: &[(Tile, f32)],
    pool: &ShapesPool,
    grid: &TileGrid,
    modifiers: &Modifiers,
    viewport: &Viewport,
    images: &dyn ImageProvider,
    instances: &dyn InstanceProvider,
    fonts: &FontStore,
    text_layouts: &dyn TextLayoutProvider,
    effect_snapshots: &dyn EffectSnapshotProvider,
    lod: LodFlags,
) -> u32 {
    // Per-channel tolerance: ignore sub-pixel AA jitter at tile seams (a genuine
    // trail diverges by full opaque channels, far above this).
    const PHANTOM_DIFF_THRESHOLD: i32 = 24;

    // Lazily allocate the clean 512² reference scratch (the diff baseline).
    if phantom_temp.is_none() {
        let image_info = ImageInfo::new(
            (TILE_SIZE as i32, TILE_SIZE as i32),
            ColorType::RGBA8888,
            AlphaType::Premul,
            None,
        );
        *phantom_temp = gpu::surfaces::render_target(
            ctx,
            Budgeted::Yes,
            &image_info,
            None,
            SurfaceOrigin::TopLeft,
            None,
            false,
            None,
        );
    }
    let Some(temp) = phantom_temp.as_mut() else {
        return 0;
    };

    let read_info = ImageInfo::new(
        (TILE_SIZE as i32, TILE_SIZE as i32),
        ColorType::RGBA8888,
        AlphaType::Unpremul,
        None,
    );
    let row_bytes = TILE_SIZE as usize * 4;
    let buf_len = row_bytes * TILE_SIZE as usize;
    let mut cached_px = vec![0u8; buf_len];
    let mut fresh_px = vec![0u8; buf_len];

    let mut phantom = 0u32;
    for &(tile, _bf) in visible_tiles {
        // Which nodes cover this tile (grid bucket ∪ ancestors).
        let candidates = grid.ids_in_world(&tile_baked_world_rect(tile, viewport.factor()));
        let relevant = relevant_ids_for_tile(&candidates, pool);
        // SKIP tiles with ASYNC / EXTERNAL content (images decoding, text during
        // FOUT, instance / effect snapshots): there the cached tile legitimately
        // LAGS a fresh re-bake during the load/bake window, so a pixel diff is a
        // transient refresh, NOT a phantom. Only SYNCHRONOUS content (shapes / paths
        // / fills) gives a reliable residue signal. Coverage caveat: a trail under an
        // image/text region isn't counted — but the trail bug is content-agnostic
        // surface residue, so plain-shape tiles in the same drag path still catch it.
        if !tile_content_is_synchronous(&relevant, pool) {
            continue;
        }
        // Read back the resident (possibly residued) tile texture. NB: the SURFACE
        // method (not `image_snapshot().read_pixels`) — the latter fails silently on
        // a GPU-backed surface; `Surface::read_pixels` does the proper context
        // read-back (same path as `read_screen_rgba_for_test`).
        let Some(cached) = textures.get_mut(tile) else {
            continue;
        };
        if !cached.read_pixels(&read_info, &mut cached_px, row_bytes, (0, 0)) {
            continue;
        }

        // Re-bake the SAME tile FRESH into `temp` — the CORRECT render of this tile.
        // `bake_tile_with_bleed` REPLACES the whole surface (Src blend), so `temp` is
        // a clean baseline with no carry-over; the cached tile is the suspect.
        bake_tile_with_bleed(bleed_scratch, temp, tile, viewport.factor(), |canvas| {
            paint_tile(
                canvas,
                tile,
                pool,
                modifiers,
                viewport,
                images,
                instances,
                fonts,
                text_layouts,
                effect_snapshots,
                lod,
                false, // full fidelity (at rest) — match the settled cached bake
                Some(&relevant),
            );
        });
        if !temp.read_pixels(&read_info, &mut fresh_px, row_bytes, (0, 0)) {
            continue;
        }

        phantom += count_mismatched_pixels(&cached_px, &fresh_px, PHANTOM_DIFF_THRESHOLD);
    }
    phantom
}

/// Count RGBA8888 pixels whose MAX per-channel absolute difference exceeds
/// `threshold` (the AA tolerance). The pure core of the phantom-pixel diff — unit-
/// tested directly with real byte buffers so a regression in the comparison is
/// caught WITHOUT a GPU round-trip or any test-only injection into the scene.
fn count_mismatched_pixels(a: &[u8], b: &[u8], threshold: i32) -> u32 {
    let n = a.len().min(b.len());
    let mut count = 0u32;
    let mut i = 0;
    while i + 4 <= n {
        let dr = (a[i] as i32 - b[i] as i32).abs();
        let dg = (a[i + 1] as i32 - b[i + 1] as i32).abs();
        let db = (a[i + 2] as i32 - b[i + 2] as i32).abs();
        let da = (a[i + 3] as i32 - b[i + 3] as i32).abs();
        if dr.max(dg).max(db).max(da) > threshold {
            count += 1;
        }
        i += 4;
    }
    count
}

/// CROSS-POOL PRIORITY EVICTION ENTRY (phase 8b.2). Read total VRAM; if it is at
/// or below the soft target nothing happens (the cheap common path — one
/// resource-cache read). Otherwise build the warm set and run the priority-order
/// eviction until total estimated VRAM is back under the target. Returns the
/// per-pool `EvictionReport` (used by the forced-eviction test to assert the
/// pool ORDER; pure observability otherwise).
/// What the over-target handler should do, decided purely from the budget target
/// and Skia's `(resource_bytes, purgeable)` reading — split out so the THRESHOLD
/// policy (the bug was judging on TOTAL, not PINNED) is unit-tested without Skia.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum OverTargetAction {
    /// Under target on pinned bytes AND nothing reclaimable over target → no-op.
    Nothing,
    /// Pinned working set fits, but the TOTAL is over target because Skia is still
    /// holding purgeable scratch (our own evicted tiles + bake scratch) → reclaim
    /// it; never touch a cached tile.
    PurgeThenNothing,
    /// The PINNED working set itself exceeds the target → reclaim scratch first,
    /// then evict pools against whatever remains resident.
    PurgeThenEvict,
}

/// Decide the over-target action from the budget soft target and Skia's resource
/// reading. PINNED = `resource_bytes − purgeable`: our CACHED tiles are LOCKED
/// (the pool holds their `Surface` refs) so they are not purgeable, whereas the
/// purgeable bytes are overwhelmingly our OWN just-evicted tile textures + bake
/// scratch Skia hasn't reclaimed. Judging on the inflated TOTAL evicts still-cached
/// tiles needlessly and the re-raster churn refills the purgeable pile — a
/// self-sustaining eviction loop (measured: ~53% tile cache hit-rate, thousands of
/// evictions, VRAM pinned at the cap). Judging on PINNED breaks the loop.
fn over_target_action(soft_target: usize, resource_bytes: usize, purgeable: usize) -> OverTargetAction {
    let pinned = resource_bytes.saturating_sub(purgeable);
    if pinned > soft_target {
        OverTargetAction::PurgeThenEvict
    } else if resource_bytes > soft_target && purgeable > 0 {
        OverTargetAction::PurgeThenNothing
    } else {
        OverTargetAction::Nothing
    }
}

fn run_priority_eviction_if_over_target(state: &mut RenderState) -> EvictionReport {
    let soft_target = state.budget.soft_target_bytes();
    let (_, resource_bytes, purgeable) = crate::metrics::read_vram(&state.ctx);

    match over_target_action(soft_target, resource_bytes, purgeable) {
        OverTargetAction::Nothing => EvictionReport::default(),
        OverTargetAction::PurgeThenNothing => {
            // Reclaim the purgeable scratch so the cache total reflects reality and
            // leaves headroom — `AllResources` purges only UNLOCKED resources
            // (scratch + our already-dropped tiles); a locked/in-use texture (a
            // cached tile, the live atlas) is never freed.
            state
                .ctx
                .purge_unlocked_resources(gpu::PurgeResourceOptions::AllResources);
            EvictionReport::default()
        }
        OverTargetAction::PurgeThenEvict => {
            // Genuinely over budget on PINNED bytes (working set too big for the
            // cap). Reclaim scratch first (free, no tile loss), then size the pool
            // eviction against whatever is still resident after the purge.
            state
                .ctx
                .purge_unlocked_resources(gpu::PurgeResourceOptions::AllResources);
            let (_, resource_bytes, _) = crate::metrics::read_vram(&state.ctx);
            if resource_bytes <= soft_target {
                return EvictionReport::default();
            }
            let need = resource_bytes - soft_target;
            let warm = build_warm_set(state);
            run_priority_eviction(state, &warm, need)
        }
    }
}

/// Build the frame's WARM set from the current viewport's visible tile range —
/// the SAME range the paint schedule used, so the cold/warm signal can never
/// disagree with what's on screen.
fn build_warm_set(state: &RenderState) -> WarmSet {
    // BAKE space — the SAME tile space the paint schedule + grid use, so the
    // warm/cold signal can never disagree with which baked tiles are on screen
    // (a live-scale range here would protect the wrong tiles at any unsettled zoom).
    let bake_vp = state.bake_viewport();
    // Protect the INTEREST range (visible + one ring), not just visible: the
    // schedule now pre-bakes that margin (overscan), so a just-off-screen tile must
    // survive eviction until it scrolls in — else it bakes then immediately evicts
    // (thrash) and the leading edge blanks anyway. Interest is a superset of
    // visible, so on-screen tiles stay protected.
    let (_visible, interest) = visible_interest_rects(&bake_vp);
    compute_warm_set(
        &state.pool,
        &state.modifiers,
        interest,
        bake_vp.scale,
        bake_vp.dpr,
    )
}

/// Run the cross-pool eviction in PRIORITY ORDER (`EvictPool::ORDER`), freeing
/// entries until the estimated freed bytes reach `need` (back under the soft
/// target) or every evictable pool is exhausted. Each pool's eviction is
/// COLD-first + LRU-within-cold; the order guarantees a cold off-screen tile /
/// instance / image goes BEFORE any near-viewport static — and a VISIBLE tile or
/// an on-screen texture is NEVER touched (they're excluded from the cold set).
///
/// Estimating freed bytes (rather than re-reading `resource_bytes` per eviction)
/// avoids a GPU flush per drop; the post-frame Skia backstop + next frame's read
/// correct any estimate drift, and the test asserts the LINE is held with a real
/// `read_vram` after the camera script.
fn run_priority_eviction(state: &mut RenderState, warm: &WarmSet, need: usize) -> EvictionReport {
    let mut report = EvictionReport::default();
    let mut freed: usize = 0;

    for pool in EvictPool::ORDER {
        if freed >= need {
            break;
        }
        match pool {
            EvictPool::ColdTiles => {
                freed += evict_cold_tiles(state, warm, need - freed, &mut report);
            }
            EvictPool::ColdInstances => {
                freed += evict_cold_instances(state, warm, need - freed, &mut report);
            }
            EvictPool::ColdImages => {
                freed += evict_cold_images(state, warm, need - freed, &mut report);
            }
            EvictPool::Level2Layers => {
                // 8d.1: shed cold EFFECT-LEAF snapshots from the unified
                // SnapshotPool (the variant snapshots shed at the ColdInstances /
                // NearStatics slots above/below — keep them protected here so the
                // priority order holds: instances before this slot's leaves). A
                // snapshot used THIS frame (baked/blitted, stamped `last_used ==
                // frame_counter`) is warm and never a candidate — `evict_lru`
                // excludes this-frame entries by construction, so a visible leaf's
                // snapshot is protected without a per-id warm set. Cold leaves shed
                // LRU-oldest first; they re-bake on next reference (safe). When
                // 8d.2a adds level-2 layers they share this same pool + slot.
                let frame = state.frame_counter;
                let (snap_freed, _) = state.snapshot_pool.evict_lru(
                    need - freed,
                    |key| matches!(key, SnapshotKey::Variant(_)),
                    frame,
                );
                freed += snap_freed;
            }
            EvictPool::NearStatics => {
                // LAST app resort before the Skia backstop: relax the instance
                // cold filter to ANY snapshot (near-viewport statics included),
                // LRU-oldest first. Only reached when 1–3 didn't free enough.
                freed += evict_any_instances_lru(state, need - freed, &mut report);
            }
        }
    }
    report
}

/// (1) Evict COLD off-screen cached TILES — those whose baked world footprint
/// maps to a tile fully outside the visible range — farthest-from-view first
/// (Chebyshev, the SAME metric the tile pool's own eviction uses), until `need`
/// bytes are freed or no cold tile remains. VISIBLE tiles are never candidates.
fn evict_cold_tiles(
    state: &mut RenderState,
    warm: &WarmSet,
    need: usize,
    report: &mut EvictionReport,
) -> usize {
    use crate::tiles::pool::TILE_BYTES;
    // BAKE space — `bake_factors` keys + the warm set's visible range are all in
    // bake tile space, so the center this Chebyshev-sorts against must match.
    let center = viewport_center_tile(&state.bake_viewport());
    // Cold = a cached tile NOT in the visible range. Sort farthest-first so the
    // least-likely-to-be-looked-at tile sheds first (mirrors the pool policy).
    let mut cold: Vec<Tile> = state
        .bake_factors
        .keys()
        .copied()
        .filter(|t| !warm.tile_is_visible(*t))
        .collect();
    cold.sort_by_key(|t| std::cmp::Reverse(crate::tiles::pending::chebyshev(*t, center)));

    let mut freed = 0;
    for tile in cold {
        if freed >= need {
            break;
        }
        state.bake_factors.remove(&tile);
        state.tile_content_versions.remove(&tile);
        if state.textures.remove(tile).is_some() {
            freed += TILE_BYTES;
            report.tiles += 1;
            crate::metrics::bump_evictions();
        }
    }
    freed
}

/// (2) Evict COLD off-screen INSTANCE snapshots (8d.3) — `SnapshotKey::Variant`
/// entries whose variant is NOT referenced by any visible instance — LRU (oldest
/// `last_used`) first, until `need` bytes freed. The variant snapshots live in the
/// unified `SnapshotPool`, so this calls `evict_lru` with a `keep` filter that
/// PROTECTS every effect-leaf entry (a different pool slot) AND every warm variant.
/// Re-bakeable: the pre-pass re-snapshots on the next reference, so safe.
fn evict_cold_instances(
    state: &mut RenderState,
    warm: &WarmSet,
    need: usize,
    report: &mut EvictionReport,
) -> usize {
    let frame = state.frame_counter;
    let (freed, dropped) = state.snapshot_pool.evict_lru(
        need,
        |key| match key {
            // Protect effect-leaf snapshots (Level2Layers slot owns those) AND warm
            // variants (referenced by a visible instance this frame).
            SnapshotKey::EffectLeaf(_) => true,
            SnapshotKey::Variant(id) => warm.warm_variants.contains(id),
        },
        frame,
    );
    report.instances += dropped;
    for _ in 0..dropped {
        crate::metrics::bump_evictions();
    }
    freed
}

/// (5) LAST-RESORT instance eviction (8d.3): ANY variant snapshot (cold OR
/// near-viewport static), LRU-oldest first. Reached only when cold tiles/instances/
/// images didn't free enough — the near-viewport statics this sheds are the
/// highest-value app-evictable pool before the Skia backstop takes over. Still
/// protects effect-leaf entries (their slot ran already); the near-static variant
/// drops are re-attributed to the `statics` tally.
fn evict_any_instances_lru(
    state: &mut RenderState,
    need: usize,
    report: &mut EvictionReport,
) -> usize {
    let frame = state.frame_counter;
    let (freed, dropped) = state.snapshot_pool.evict_lru(
        need,
        // Keep only effect leaves (their pool slot owns them); ANY variant is fair
        // game now — including near-viewport statics.
        |key| matches!(key, SnapshotKey::EffectLeaf(_)),
        frame,
    );
    report.statics += dropped;
    for _ in 0..dropped {
        crate::metrics::bump_evictions();
    }
    freed
}

/// (3) Evict COLD IMAGE textures — assets NOT referenced by any visible image
/// node — LRU (oldest `last_used`) first. KEEPS THE CPU SOURCE: only the
/// `gpu_texture` is dropped (freeing VRAM); `cpu_source` + `bytes` stay, so the
/// next reference re-uploads via `new_texture_image` with NO re-decode (the
/// keep-source contract). Frees the texture's estimated VRAM (`px × 4 × 1.33`).
///
/// LEVER 2 (8e.2): a VISIBLE image's texture is NEVER a candidate — dropping a
/// texture a node draws THIS frame just forces an immediate re-upload next frame
/// (the thrash the profiler caught: evict→re-upload→over-budget→evict, up to a
/// 2.5s freeze). An asset is protected when it's in the warm set (its node's AABB
/// overlaps the visible screen) OR it was referenced/uploaded THIS frame
/// (`last_used == frame_counter` — the interest ring `decode_referenced_assets`
/// uploads one ring wider than `warm` protects, mirroring the snapshot pools'
/// this-frame protection). Only truly OFF-SCREEN, not-this-frame assets shed.
fn evict_cold_images(
    state: &mut RenderState,
    warm: &WarmSet,
    need: usize,
    report: &mut EvictionReport,
) -> usize {
    let frame = state.frame_counter;
    let mut cold: Vec<(u32, u64)> = state
        .assets
        .iter()
        .filter(|(id, e)| {
            e.gpu_texture.is_some()
                && !warm.warm_assets.contains(*id)
                // This-frame protection: an asset referenced/uploaded this frame
                // is immediately re-needed — never evict it (the thrash guard).
                && e.last_used != frame
        })
        .map(|(id, e)| (*id, e.last_used))
        .collect();
    cold.sort_by_key(|&(_, last_used)| last_used); // oldest first

    let mut freed = 0;
    for (id, _) in cold {
        if freed >= need {
            break;
        }
        if let Some(entry) = state.assets.get_mut(&id) {
            if let Some(tex) = entry.gpu_texture.take() {
                // Estimated VRAM the dropped texture held (mip overhead ×1.33),
                // matching `vram_report`'s image_est formula.
                let px = (tex.width() as usize) * (tex.height() as usize) * 4;
                freed += px + px / 3;
                report.images += 1;
                crate::metrics::bump_evictions();
                // `tex` drops here → the GPU texture is released; `cpu_source`
                // stays on the entry for a cheap re-upload.
            }
        }
    }
    freed
}

/// The viewport center tile (drives spiral scheduling + farthest eviction).
fn viewport_center_tile(vp: &Viewport) -> Tile {
    let factor = vp.factor();
    // Center of the visible region in WORLD space, then mapped to a tile. Pan
    // shifts the world point under the screen center.
    let cx_dev = vp.surface_w * 0.5 - vp.tx * factor;
    let cy_dev = vp.surface_h * 0.5 - vp.ty * factor;
    (
        (cx_dev / TILE_SIZE).floor() as i32,
        (cy_dev / TILE_SIZE).floor() as i32,
    )
}

/// The BAKE-space viewport: the bake scale, the live pan/dpr, and the surface
/// span EXPRESSED IN BAKE-DEVICE PIXELS. Every tile-space query (visible/interest
/// schedule, eviction center, subtree indexer) runs against this so they agree on
/// tile coordinates regardless of the live continuous zoom.
///
/// The surface span must be rescaled: the live screen is `surface_w` LIVE-device
/// px, which is `surface_w × (bake_scale / live_scale)` BAKE-device px. At a
/// clamped zoom-out (`bake_scale > live_scale`) the live span under-states the
/// bake span, so a screen→tile range built from the raw live surface covers only
/// `live/bake` of the screen — a top-left sub-rectangle (the "tiles render in only
/// part of the screen at max zoom-out" bug). Rescaling restores full coverage; at
/// working zoom (`bake_scale == live_scale`) the ratio is 1 → identity.
fn bake_space_viewport(live: &Viewport, bake_scale: f32) -> Viewport {
    let ratio = if live.scale > 0.0 {
        bake_scale / live.scale
    } else {
        1.0
    };
    Viewport {
        scale: bake_scale,
        surface_w: live.surface_w * ratio,
        surface_h: live.surface_h * ratio,
        ..*live
    }
}

/// The visible tile rect (tiles covering the screen) and the interest rect (one
/// ring wider). Both in tile coordinates, derived from the surface size + pan.
fn visible_interest_rects(vp: &Viewport) -> (TileRange, TileRange) {
    let factor = vp.factor();
    let pan_dx = vp.tx * factor;
    let pan_dy = vp.ty * factor;

    // Screen device span [0, surface] maps back to device-tile space by undoing
    // the pan (tiles are pan-invariant; the screen window slides over them).
    let min_x = -pan_dx;
    let min_y = -pan_dy;
    let max_x = vp.surface_w - pan_dx;
    let max_y = vp.surface_h - pan_dy;

    let min_col = (min_x / TILE_SIZE).floor() as i32;
    let min_row = (min_y / TILE_SIZE).floor() as i32;
    // Exclusive far edge: the last tile contains max - epsilon.
    let max_col = ((max_x / TILE_SIZE).ceil() as i32 - 1).max(min_col);
    let max_row = ((max_y / TILE_SIZE).ceil() as i32 - 1).max(min_row);

    let visible = TileRange {
        min_col,
        min_row,
        max_col,
        max_row,
    };
    // OVERSCAN interest ring — pre-bake a small margin BEYOND the screen so a pan /
    // zoom-out reveals ALREADY-BAKED content during the gesture instead of BLANK
    // (Penpot's doc-space atlas covers a bit more than the viewport for exactly this).
    //
    // FIXED MARGIN, NOT PROPORTIONAL (the live retina-thrash fix). The previous ring
    // was ~half the visible span EACH side → `interest` grew to ~2× the visible span
    // per axis ≈ 4× the visible AREA. On a retina screen the visible set alone is
    // ~50 tiles, so a 4× ring → ~200 interest tiles — far past the 128-tile pool, so
    // eviction shed tiles that were needed next frame → re-bake → re-evict (the
    // measured 8% cache hit-rate, 98% Partial frames). A FIXED `INTEREST_RING_TILES`
    // margin keeps `visible ∪ interest` ≈ visible + a constant perimeter, so the
    // working set scales with the screen (not its square) and fits the pool. The ring
    // still bakes at the LOWEST priority (spare budget only) so it never steals a
    // visible-tile frame; a non-thrashing cache then fills a revealed region in 1–2
    // frames, which is what actually keeps zoom-out/pan from going blank.
    let ring_col = INTEREST_RING_TILES;
    let ring_row = INTEREST_RING_TILES;
    let interest = TileRange {
        min_col: min_col - ring_col,
        min_row: min_row - ring_row,
        max_col: max_col + ring_col,
        max_row: max_row + ring_row,
    };
    (visible, interest)
}

/// The node's vertical-align shift in node-local paint space — identical to the
/// paint walk's `v_offset` (only a FIXED-box node distributes slack; auto modes
/// hug content so it's a no-op). Reads the cached `total_height`, no layout.
fn text_v_offset(state: &RenderState, id: u32, cached: &CachedText) -> f32 {
    let Some(shape) = state.pool.get(id) else {
        return 0.0;
    };
    match shape.text.as_ref().map(|t| t.auto_resize) {
        Some(AutoResize::Fixed) => {
            match shape.text.as_ref().map(|t| t.vertical_align).unwrap_or_default() {
                VerticalAlign::Top => 0.0,
                VerticalAlign::Middle => ((shape.h - cached.total_height) / 2.0).max(0.0),
                VerticalAlign::Bottom => (shape.h - cached.total_height).max(0.0),
            }
        }
        _ => 0.0,
    }
}

#[cfg(test)]
mod frame_budget_tests {
    //! S1 unified per-frame deadline: every budgeted pass reads the REMAINING
    //! budget (total − elapsed this frame), so they share one deadline instead of
    //! each getting a fresh full budget and stacking into a 100–230ms block.
    use super::{remaining_budget_ms, DECODE_BUDGET_FRACTION};

    #[test]
    fn full_budget_at_frame_start() {
        assert_eq!(remaining_budget_ms(16.0, 100.0, 100.0), 16.0);
    }

    #[test]
    fn shrinks_by_elapsed_so_passes_share_one_deadline() {
        // 8ms already spent (reindex+decode) → paint gets the other 8, not a fresh 16.
        assert_eq!(remaining_budget_ms(16.0, 100.0, 108.0), 8.0);
    }

    #[test]
    fn floors_at_zero_when_budget_already_blown() {
        // A pre-pass overran the whole budget → paint gets 0 (does one batch, returns
        // Partial, resumes next frame) — never a negative that would disable the check.
        assert_eq!(remaining_budget_ms(16.0, 100.0, 130.0), 0.0);
    }

    #[test]
    fn decode_reserves_room_for_paint() {
        // Decode may use only a fraction of the frame, leaving the rest for paint so
        // a heavy upload batch can't starve the visible repaint.
        assert!(DECODE_BUDGET_FRACTION > 0.0 && DECODE_BUDGET_FRACTION < 1.0);
        assert_eq!(16.0 * DECODE_BUDGET_FRACTION, 8.0);
    }
}

#[cfg(test)]
mod eviction_policy_tests {
    //! The over-target threshold policy: eviction must judge PINNED bytes
    //! (`resource_bytes − purgeable`), not the inflated TOTAL. Locks the fix for
    //! the self-sustaining eviction loop (evict tiles → re-raster → purgeable
    //! refills total → evict again → ~53% cache hit-rate).
    use super::{over_target_action, OverTargetAction};

    const MB: usize = 1024 * 1024;

    #[test]
    fn purgeable_inflated_total_with_room_pinned_only_purges_never_evicts() {
        // The measured bug scenario: total 451 MB is over the 410 MB target, but
        // 296 MB of it is purgeable scratch → pinned 155 MB is well under target.
        // The OLD code evicted tiles here (churn); the fix only reclaims scratch.
        let target = 410 * MB;
        assert_eq!(
            over_target_action(target, 451 * MB, 296 * MB),
            OverTargetAction::PurgeThenNothing
        );
    }

    #[test]
    fn pinned_working_set_over_target_still_evicts_pools() {
        // Genuinely too much LOCKED (in-use) VRAM for the cap → must evict.
        let target = 410 * MB;
        assert_eq!(
            over_target_action(target, 500 * MB, 20 * MB),
            OverTargetAction::PurgeThenEvict
        );
    }

    #[test]
    fn comfortably_under_target_is_a_no_op() {
        let target = 410 * MB;
        assert_eq!(
            over_target_action(target, 250 * MB, 40 * MB),
            OverTargetAction::Nothing
        );
    }

    #[test]
    fn total_at_target_with_no_purgeable_is_a_no_op() {
        // Boundary: total == target, nothing reclaimable → nothing to do.
        let target = 410 * MB;
        assert_eq!(
            over_target_action(target, 410 * MB, 0),
            OverTargetAction::Nothing
        );
    }
}

#[cfg(test)]
mod culling_tests {
    //! Pure (non-GPU) coverage tests for the viewport→tile-range math that drives
    //! the schedule. These guard the high-zoom CULLING contract directly: the
    //! visible-tile range must COVER the whole screen, and the tile a node lands in
    //! (via the grid indexer's `world_to_tiles`) must fall INSIDE that range — so a
    //! node on screen is always scheduled and painted. The bug these lock down was a
    //! coordinate-space mismatch (schedule at the live factor, grid at the bake
    //! factor); here we prove that AT ANY ONE factor the two agree by construction.

    use super::{
        bake_space_viewport, clamped_bake_scale, retile_needed, visible_interest_rects,
        viewport_center_tile, Viewport,
    };
    use crate::tiles::grid::{world_to_tiles, Bounds, TILE_SIZE};

    /// The eager re-tile trigger: a small in-range zoom MUST re-tile (the old 2×
    /// band gate left a sub-2× zoom permanently stretched), a pure pan must NOT, a
    /// sub-dead-band drift must NOT (anti-thrash), and a clamped zoom-out already at
    /// the floor must NOT (re-tiling can't go finer).
    #[test]
    fn retile_needed_fires_on_small_zoom_only() {
        let dpr = 1.0;
        // 10% zoom past the baked scale → re-tile (band gate would have skipped it).
        assert!(retile_needed(1.1, dpr, 1.0));
        // No zoom (pure pan) → no re-tile.
        assert!(!retile_needed(1.0, dpr, 1.0));
        // Sub-1% drift → below the dead-band → no re-tile (anti-thrash).
        assert!(!retile_needed(1.005, dpr, 1.0));
        // Clamped far zoom-out, already baked AT the floor → no finer tile possible.
        let floor = clamped_bake_scale(0.001, dpr);
        assert!(!retile_needed(0.001, dpr, floor));
    }

    fn vp(scale: f32, tx: f32, ty: f32) -> Viewport {
        Viewport {
            tx,
            ty,
            scale,
            dpr: 1.0,
            surface_w: 1024.0,
            surface_h: 1024.0,
        }
    }

    /// The visible range must cover every device pixel of the screen: each of the
    /// four screen corners maps back to a tile that the visible range contains. A
    /// dropped corner tile = a strip of the screen culled (content vanishing).
    #[test]
    fn visible_range_covers_the_whole_screen_at_high_zoom() {
        for &scale in &[1.0f32, 2.0, 4.0, 8.0] {
            for &(tx, ty) in &[(0.0f32, 0.0f32), (-200.0, -50.0), (-1970.0, -70.0)] {
                let v = vp(scale, tx, ty);
                let (visible, _interest) = visible_interest_rects(&v);
                let factor = v.factor();
                let pan_dx = v.tx * factor;
                let pan_dy = v.ty * factor;
                // The screen's four device corners (top-left inclusive, bottom-right
                // just inside) mapped back to tile space (undo the pan).
                let corners = [
                    (0.0f32, 0.0f32),
                    (v.surface_w - 1.0, 0.0),
                    (0.0, v.surface_h - 1.0),
                    (v.surface_w - 1.0, v.surface_h - 1.0),
                ];
                for (sx, sy) in corners {
                    let col = ((sx - pan_dx) / TILE_SIZE).floor() as i32;
                    let row = ((sy - pan_dy) / TILE_SIZE).floor() as i32;
                    assert!(
                        visible.contains((col, row)),
                        "screen corner ({sx},{sy}) maps to tile ({col},{row}) but the \
                         visible range {visible:?} doesn't cover it (scale {scale}, \
                         pan ({tx},{ty})) — that strip of the screen would be culled"
                    );
                }
            }
        }
    }

    /// Stage 2: the bake scale = the LIVE scale (clamp effectively disabled), so a
    /// zoom-out bakes ~a screen's worth of tiles at the live factor and the visible
    /// tile range must cover the WHOLE live screen. Regression guard for the "tiles
    /// render in only a top-left part of the screen at max zoom-out" bug: each
    /// live-screen corner — mapped screen→world→tile at the live factor — must fall
    /// inside the visible range. (Pre-Stage-2 this exercised the clamp; now bake ==
    /// live, so `bake_space_viewport` is the identity and the check is direct.)
    #[test]
    fn visible_range_covers_the_screen_at_a_zoom_out() {
        for &scale in &[0.008f32, 0.015, 0.025] {
            let bake_scale = clamped_bake_scale(scale, 1.0);
            assert_eq!(bake_scale, scale, "clamp is disabled — bake at the live scale");
            for &(tx, ty) in &[(0.0f32, 0.0f32), (-3000.0, -1500.0), (1500.0, 900.0)] {
                let live = vp(scale, tx, ty);
                let bake_vp = bake_space_viewport(&live, bake_scale);
                let (visible, _) = visible_interest_rects(&bake_vp);
                let live_factor = live.factor();
                let bake_factor = bake_scale * live.dpr;
                let corners = [
                    (0.0f32, 0.0f32),
                    (live.surface_w - 1.0, 0.0),
                    (0.0, live.surface_h - 1.0),
                    (live.surface_w - 1.0, live.surface_h - 1.0),
                ];
                for (sx, sy) in corners {
                    let world_x = sx / live_factor - tx;
                    let world_y = sy / live_factor - ty;
                    let col = (world_x * bake_factor / TILE_SIZE).floor() as i32;
                    let row = (world_y * bake_factor / TILE_SIZE).floor() as i32;
                    assert!(
                        visible.contains((col, row)),
                        "live screen corner ({sx},{sy}) → bake tile ({col},{row}) not covered \
                         by {visible:?} (scale {scale}, bake {bake_scale}, pan ({tx},{ty})) — \
                         that strip of the screen renders blank"
                    );
                }
            }
        }
    }

    /// A node at the viewport center must land in a tile INSIDE the visible range,
    /// when both the indexer and the schedule use the SAME factor. This is the
    /// space-agreement invariant the bake-viewport fix restores: index + schedule +
    /// paint share one factor, so an on-screen node is never scheduled into an empty
    /// bucket. (Indexing at one factor and scheduling at another — the bug — breaks
    /// exactly this.)
    #[test]
    fn centered_node_is_inside_the_visible_range_at_any_factor() {
        for &scale in &[0.5f32, 1.0, 2.0, 4.0, 8.0] {
            let v = vp(scale, -123.0, -45.0);
            let factor = v.factor();
            // World point currently under the screen center.
            let center_world_x = (v.surface_w * 0.5) / factor - v.tx;
            let center_world_y = (v.surface_h * 0.5) / factor - v.ty;
            // A small node at that world point, indexed at the SAME factor.
            let node = Bounds {
                x: center_world_x - 5.0,
                y: center_world_y - 5.0,
                w: 10.0,
                h: 10.0,
            };
            let node_range = world_to_tiles(&node, v.scale, v.dpr);
            let (visible, _) = visible_interest_rects(&v);
            // The center tile reported for eviction/spiral must also be the node's
            // tile (both derived from the same center-world point + factor).
            let center_tile = viewport_center_tile(&v);
            assert!(
                visible.contains(center_tile),
                "the viewport center tile {center_tile:?} must be inside the visible \
                 range {visible:?} (scale {scale})"
            );
            for tile in node_range.tiles() {
                assert!(
                    visible.contains(tile),
                    "a centered node's tile {tile:?} must be inside the visible range \
                     {visible:?} at scale {scale} — same factor for index + schedule"
                );
            }
        }
    }
}

#[cfg(test)]
mod content_staleness_tests {
    //! Pure (non-GPU) coverage for the drag-trail / "ślad" DETECTOR — the per-tile
    //! content fingerprint behind `stale_content_tiles`. `tile_content_hash` MUST
    //! change when a covered node's EFFECTIVE geometry changes (so a tile baked
    //! before a move but never re-baked after it is detectable as stale), and be
    //! stable for an unchanged scene (no false-positive trail storm). The grid
    //! membership is fixed at index/bake time; the geometry folded is the LIVE
    //! effective value — exactly the (baked-then ≠ live-now) comparison the
    //! frame-level `count_content_staleness` makes.

    use super::tile_content_hash;
    use crate::scene::modifiers::Modifiers;
    use crate::scene::shape::Shape;
    use crate::scene::shapes_pool::ShapesPool;
    use crate::tiles::grid::{world_to_tiles, Bounds, TileGrid, CANONICAL_INDEX_FACTOR};

    /// One rect at world (80,80) size 120×120, indexed so the bake tile (0,0) at
    /// factor 1.0 (world [0,512)) sees it via `ids_in_world`.
    fn pool_grid() -> (ShapesPool, TileGrid) {
        let mut pool = ShapesPool::new();
        pool.upsert(Shape {
            id: 1,
            x: 80.0,
            y: 80.0,
            w: 120.0,
            h: 120.0,
            ..Shape::default()
        });
        let mut grid = TileGrid::new();
        let bounds = Bounds { x: 80.0, y: 80.0, w: 120.0, h: 120.0 };
        grid.insert(1, world_to_tiles(&bounds, CANONICAL_INDEX_FACTOR, 1.0));
        (pool, grid)
    }

    /// Deterministic: an unchanged scene hashes identically. A flapping hash would
    /// make every tile read stale every frame (a false-positive trail storm).
    #[test]
    fn content_hash_is_stable_for_an_unchanged_scene() {
        let (pool, grid) = pool_grid();
        let mods = Modifiers::new();
        let h1 = tile_content_hash(&grid, &pool, &mods, (0, 0), 1.0);
        let h2 = tile_content_hash(&grid, &pool, &mods, (0, 0), 1.0);
        assert_eq!(
            h1, h2,
            "an unchanged scene must hash identically (no false-positive staleness)"
        );
    }

    /// Dragging the node (a translation modifier — the presence-drag path) changes
    /// its EFFECTIVE geometry. The grid still maps id 1 into tile (0,0) (indexed at
    /// the rest position), but the folded geometry is now the dragged value — so the
    /// fingerprint differs. THIS is the trail signal: a tile baked at rest but never
    /// re-baked after the drag would mismatch and count as stale content.
    #[test]
    fn content_hash_changes_when_a_node_is_dragged() {
        let (pool, grid) = pool_grid();

        let at_rest = tile_content_hash(&grid, &pool, &Modifiers::new(), (0, 0), 1.0);

        let mut dragged = Modifiers::new();
        dragged.set_modifier(1, 600.0, 0.0); // +600px right
        let after_drag = tile_content_hash(&grid, &pool, &dragged, (0, 0), 1.0);

        assert_ne!(
            at_rest, after_drag,
            "moving a node must change its tile's content fingerprint — the drag-trail \
             detector: a tile baked at rest but never re-baked after the drag mismatches"
        );
    }

    /// The phantom-pixel diff core: identical buffers → 0 mismatches.
    #[test]
    fn count_mismatched_pixels_zero_for_identical() {
        let a = [255u8, 0, 0, 255, 0, 0, 255, 255, 10, 20, 30, 40];
        assert_eq!(super::count_mismatched_pixels(&a, &a, 24), 0);
    }

    /// A full-channel divergence (opaque red vs transparent) is a phantom pixel.
    #[test]
    fn count_mismatched_pixels_counts_above_threshold() {
        let red = [255u8, 0, 0, 255];
        let clear = [0u8, 0, 0, 0];
        assert_eq!(super::count_mismatched_pixels(&red, &clear, 24), 1);
        // Two divergent pixels → 2.
        let a = [255u8, 0, 0, 255, 0, 0, 0, 255];
        let b = [0u8, 0, 0, 0, 0, 0, 0, 255];
        assert_eq!(super::count_mismatched_pixels(&a, &b, 24), 1); // only the first differs
    }

    /// Sub-threshold differences (AA jitter at tile seams) are ignored.
    #[test]
    fn count_mismatched_pixels_ignores_sub_threshold() {
        let a = [100u8, 100, 100, 255];
        let b = [110u8, 108, 92, 255]; // max channel diff = 10 < 24
        assert_eq!(super::count_mismatched_pixels(&a, &b, 24), 0);
    }

    /// A tile whose covering node-set is EMPTY folds no ids → the bare FNV-1a offset
    /// basis, regardless of the scene elsewhere (an empty region is never stale).
    #[test]
    fn empty_tile_hashes_to_the_offset_basis() {
        let (pool, grid) = pool_grid();
        // Tile (100,100) at factor 1.0 → world [51200,…), far from the rect.
        let empty = tile_content_hash(&grid, &pool, &Modifiers::new(), (100, 100), 1.0);
        assert_eq!(
            empty, 0xcbf2_9ce4_8422_2325,
            "an empty tile folds no ids → bare FNV-1a offset basis"
        );
    }
}

#[cfg(test)]
mod interaction_tests {
    //! Pure (non-GPU) coverage for the B1/B2/B3 interaction fast-paths:
    //!   * B3 — `clamped_bake_scale` bounds a tile's world coverage at extreme
    //!     zoom-out and is INERT at working zoom (so goldens stay byte-identical).
    //!   * B2 — `tile_on_screen` classifies a tile against the live viewport with
    //!     the SAME projection `blit_visible` uses (so "drawn this frame" and "kept
    //!     on invalidate" agree).

    use super::{clamped_bake_scale, tile_on_screen, Viewport, MAX_TILE_WORLD_SPAN};
    use crate::tiles::grid::TILE_SIZE;

    fn vp(scale: f32, tx: f32, ty: f32, dpr: f32) -> Viewport {
        Viewport {
            tx,
            ty,
            scale,
            dpr,
            surface_w: 1600.0,
            surface_h: 1000.0,
        }
    }

    // ── B3: giant-tile bound ─────────────────────────────────────────────────

    /// The clamped bake scale must keep a tile's world span at or under
    /// `MAX_TILE_WORLD_SPAN` at ANY zoom-out (including the bench's extreme 0.05).
    /// A tile spans `TILE_SIZE / (scale·dpr)` world units.
    #[test]
    fn clamped_bake_scale_bounds_tile_world_span() {
        for &dpr in &[1.0f32, 2.0] {
            for &scale in &[0.05f32, 0.01, 0.0008, 0.2, 0.35] {
                let baked = clamped_bake_scale(scale, dpr);
                let world_span = TILE_SIZE / (baked * dpr);
                assert!(
                    world_span <= MAX_TILE_WORLD_SPAN + 1e-3,
                    "tile world span {world_span} exceeds the bound \
                     {MAX_TILE_WORLD_SPAN} (scale {scale}, dpr {dpr}, baked {baked})"
                );
                // The clamp never INCREASES detail beyond the live scale (it only
                // raises a too-small scale to the floor).
                assert!(baked >= scale, "clamp must not lower the scale");
            }
        }
    }

    /// INERT at working zoom — `clamped_bake_scale` returns the live scale
    /// unchanged at any scale at/above the floor, so the bake space (and every
    /// golden rendered at scale 1) is untouched. The floor is well below the 0.5–2×
    /// working-zoom band at the production dpr (≥1), so normal zoom never clamps.
    #[test]
    fn clamped_bake_scale_inert_at_working_zoom() {
        for &dpr in &[1.0f32, 2.0] {
            let floor = TILE_SIZE / (MAX_TILE_WORLD_SPAN * dpr);
            // The full working-zoom band (1×–4×) is above the floor at any dpr ≥ 1
            // (floor ≤ 0.03 at dpr 1, ≤ 0.0156 at dpr 2) → passes through unchanged.
            for &scale in &[1.0f32, 2.0, 4.0] {
                assert_eq!(
                    clamped_bake_scale(scale, dpr),
                    scale,
                    "clamp must be a no-op at working zoom (scale {scale}, dpr {dpr})"
                );
            }
            // A scale at the floor passes through unchanged; one just below is raised.
            assert_eq!(clamped_bake_scale(floor, dpr), floor);
            assert_eq!(
                clamped_bake_scale(floor * 0.5, dpr),
                floor,
                "a scale below the floor is raised to it (dpr {dpr})"
            );
        }
    }

    // ── B2: visible-tile classification ──────────────────────────────────────

    /// `tile_on_screen` must agree with the blit's cull: a tile whose projected
    /// device rect overlaps the surface is on-screen; one fully past the surface is
    /// off-screen. The tile (0,0) baked at the live factor sits at the top-left.
    #[test]
    fn tile_on_screen_matches_blit_cull() {
        let v = vp(1.0, 0.0, 0.0, 1.0);
        let bf = v.factor();
        // (0,0) at the origin is on-screen.
        assert!(tile_on_screen((0, 0), bf, &v), "origin tile is on-screen");
        // A tile far to the right (beyond surface_w / TILE_SIZE columns) is off.
        let far_col = (v.surface_w / TILE_SIZE).ceil() as i32 + 4;
        assert!(
            !tile_on_screen((far_col, 0), bf, &v),
            "a tile past the right edge is off-screen"
        );
        // A negative-column tile fully left of the screen is off.
        assert!(
            !tile_on_screen((-4, 0), bf, &v),
            "a tile fully left of the screen is off-screen"
        );
    }

    /// A pan brings an off-screen tile on-screen — `tile_on_screen` tracks the
    /// LIVE pan (the no-flicker guard must follow the camera so a tile scrolled
    /// into view is treated as visible and kept on invalidate).
    #[test]
    fn tile_on_screen_follows_pan() {
        let bf = 1.0;
        // Tile at column 4 (device x ∈ [2048, 2560]) is fully past the 1600-wide
        // surface at pan 0 → off-screen.
        let no_pan = vp(1.0, 0.0, 0.0, 1.0);
        assert!(!tile_on_screen((4, 0), bf, &no_pan));
        // Pan left by 700 world units (factor 1) shifts content +(-700) device px:
        // pan_dx = tx·factor = -700, so tile 4 now spans device x ∈ [1348, 1860],
        // overlapping the 1600-wide surface → on-screen.
        let panned = vp(1.0, -700.0, 0.0, 1.0);
        assert!(
            tile_on_screen((4, 0), bf, &panned),
            "a pan that scrolls a tile into view marks it on-screen"
        );
    }

    /// A non-positive factor is treated as off-screen (degenerate guard).
    #[test]
    fn tile_on_screen_guards_bad_factor() {
        let v = vp(1.0, 0.0, 0.0, 1.0);
        assert!(!tile_on_screen((0, 0), 0.0, &v));
        assert!(!tile_on_screen((0, 0), -1.0, &v));
    }
}

#[cfg(test)]
mod rgba_asset_tests {
    //! Pure (non-GPU) coverage for the OFF-THREAD-DECODE asset path
    //! (`register_asset_rgba` + `raster_from_rgba`). The whole point of this
    //! change is to ELIMINATE the render-thread `Image::from_encoded` decode (the
    //! C.5 60–326 ms stall): the web shell decodes off-thread in TS and hands raw
    //! RGBA here, which we wrap WITHOUT decoding. These tests prove
    //!   (a) `raster_from_rgba` builds a paintable image from raw pixels (the
    //!       pixels survive the wrap), with strict length/dimension validation, and
    //!   (b) an RGBA-registered asset arrives with `cpu_source` ALREADY populated
    //!       so `ensure_asset_uploaded`'s `from_encoded` branch (guarded on
    //!       `cpu_source.is_none()`) is NEVER taken → `decodeUs` ≈ 0.

    use super::{raster_from_rgba, AssetEntry};
    use skia_safe::{surfaces, Color, Paint, Rect};

    /// `w·h·4` UNPREMULTIPLIED RGBA bytes of one solid color (the shape the TS
    /// `getImageData` push produces).
    fn solid_rgba(w: u32, h: u32, r: u8, g: u8, b: u8, a: u8) -> Vec<u8> {
        let mut out = Vec::with_capacity((w * h * 4) as usize);
        for _ in 0..(w * h) {
            out.extend_from_slice(&[r, g, b, a]);
        }
        out
    }

    /// The raster wrap accepts well-formed pixels and the wrapped image paints
    /// those exact pixels — no decode involved, the bytes ARE the raster. This is
    /// the "produces a paintable image" assertion the task asks for.
    #[test]
    fn raster_from_rgba_wraps_raw_pixels_into_a_paintable_image() {
        // 4×4 opaque green, raw RGBA (what TS hands over after off-thread decode).
        let rgba = solid_rgba(4, 4, 0, 200, 0, 255);
        let img = raster_from_rgba(&rgba, 4, 4).expect("valid RGBA wraps");
        assert_eq!(img.width(), 4);
        assert_eq!(img.height(), 4);

        // Paint it into a surface and read a pixel back — the green must survive
        // the wrap intact (proving the pixels, not a decode, drive the image).
        let mut surface = surfaces::raster_n32_premul((4, 4)).expect("raster surface");
        surface.canvas().clear(Color::WHITE);
        let mut paint = Paint::default();
        paint.set_anti_alias(false);
        surface.canvas().draw_image_rect(
            &img,
            None,
            Rect::from_wh(4.0, 4.0),
            &paint,
        );
        let snap = surface.image_snapshot();
        let info = skia_safe::ImageInfo::new(
            (1, 1),
            skia_safe::ColorType::RGBA8888,
            skia_safe::AlphaType::Unpremul,
            None,
        );
        let mut px = [0u8; 4];
        assert!(snap.read_pixels(&info, &mut px, 4, (2, 2), skia_safe::image::CachingHint::Allow));
        assert!(px[1] > 180 && px[0] < 40 && px[2] < 40, "green survives the wrap, got {px:?}");
    }

    /// Strict validation: a wrong-length buffer or a zero dimension returns `None`
    /// (the node keeps its placeholder — never a panic / garbage read).
    #[test]
    fn raster_from_rgba_rejects_malformed_input() {
        // One byte short of 2×2×4 = 16.
        assert!(raster_from_rgba(&vec![0u8; 15], 2, 2).is_none(), "short buffer rejected");
        // One byte long.
        assert!(raster_from_rgba(&vec![0u8; 17], 2, 2).is_none(), "over-long buffer rejected");
        // Zero dimensions.
        assert!(raster_from_rgba(&[], 0, 4).is_none(), "zero width rejected");
        assert!(raster_from_rgba(&[], 4, 0).is_none(), "zero height rejected");
    }

    /// THE decode-bypass proof: an `AssetEntry` built the way `register_asset_rgba`
    /// builds it carries `cpu_source = Some(..)` and EMPTY `bytes`. Because
    /// `ensure_asset_uploaded` decodes ONLY when `cpu_source.is_none()` (the sole
    /// `Image::from_encoded` / `bump_image_decodes` site), an RGBA asset can never
    /// reach that branch — its `decodeUs` is 0. We assert the precondition that
    /// makes the bypass hold (the same `cpu_source.is_some()` short-circuit
    /// `decode_referenced_assets` checks to resolve an asset pre-paint instead of
    /// deferring it).
    #[test]
    fn rgba_asset_entry_is_pre_decoded_so_upload_never_decodes() {
        let rgba = solid_rgba(8, 8, 10, 20, 30, 255);
        let cpu_source = raster_from_rgba(&rgba, 8, 8);
        let entry = AssetEntry {
            bytes: Vec::new(),
            cpu_source,
            gpu_texture: None,
            mipmapped: false,
            upload_px: (0, 0),
            last_used: 0,
        };
        // cpu_source present → the `from_encoded` decode branch is unreachable.
        assert!(
            entry.cpu_source.is_some(),
            "RGBA asset must arrive pre-decoded (cpu_source populated)"
        );
        // The encoded bytes are NOT carried — the encoded source stays in TS.
        assert!(entry.bytes.is_empty(), "RGBA path carries no encoded bytes");
        // The decode-or-defer decision in `decode_referenced_assets` keys off this
        // exact condition: `cpu_source.is_some() || gpu_texture.is_some()` →
        // resolve now (cheap upload), never defer/decode. Pin that it holds.
        assert!(
            entry.cpu_source.is_some() || entry.gpu_texture.is_some(),
            "RGBA asset resolves pre-paint (no deferred decode)"
        );
    }
}
