pub mod animations;
// The render loop: the timesliced frame scheduler that turns a stream of
// scheduled tiles (D.2's `PendingTiles`) into per-frame work bounded by a time
// budget. The actual tile painting is injected as a callback: D.5 plugs in the
// real Skia raster.

pub mod arrows;
// PRODUCTION canvas-background pass (9b.5): page background color + dot grid,
// painted in screen space BEHIND the content tile blit; the fine pixel grid is a
// separate OVER-content overlay (`paint_pixel_grid_overlay`).
pub mod background;
// Margin-bleed scratch geometry (stage A1, infra): the per-side bleed margin +
// the reused 768² scratch-surface dimension that node effects will bake through.
pub mod bleed;
// Custom SkSL blenders for blend modes Skia has no native `SkBlendMode` for
// (linear burn: the darkening twin of `Plus`/LINEAR_DODGE). Isolated parity
// spike (Task 4.9a); not yet wired into `skia_blend`.
pub mod blend;
// PRODUCTION phase-7 screen-space chrome pass (7a.3): selection + handles, snap
// lines, marquee, hover, container labels, remote cursors from `ChromeState`.
pub mod chrome;
pub(crate) mod coverage;
// Effect-leaf caching (phase 8d.1): the first consumer of the unified
// `SnapshotPool`. Bakes a LEAF node's shape+effects once into a snapshot and blits
// it per tile instead of rebuilding the live filter chain every tile.
pub mod effects;
// Cross-pool priority VRAM eviction (phase 8b.2): the app-driven policy that
// holds total GPU memory under the soft target by shedding the lowest-value
// pools first, BEFORE Skia's age-based LRU backstop has to fire.
pub mod eviction;
// Cross-target render engine: the `RenderState` struct + the tiled/cached render
// loop. Constructed by the emscripten shim (web) AND a native bench (Metal) over
// an already-created `DirectContext` + target `Surface` + injected `Clock`.
pub mod engine;
mod frame;
pub mod geometry;
pub mod images;
pub mod instances;
pub mod lod;
pub(crate) mod overlay;
pub mod paint;
pub(crate) mod paint_extent;
pub mod paints;
pub(crate) mod subtree_paint_bounds;
// Idle pipeline warm-up: a private probe scene rendered on its own context
// while the canvas is idle, so first-use GPU pipeline compiles happen there.
pub mod pipeline_warmup;
pub(crate) mod primitives;
// Agent-written SkSL programs (fills and effects): compile cache, knob uniforms,
// per-node ping-pong state, diagnostics. Owned by `RenderState::programs`.
pub mod programs;
// Unified snapshot pool (phase 8d.1): the ONE budgeted `makeImageSnapshot` cache
// effect-leaf / level-2 / instance snapshots allocate from (decision 2). Its first
// consumer is effect-leaf caching in the paint walk.
pub mod snapshot_cache;
pub mod strokes;
#[cfg(test)]
pub(crate) mod test_fixtures;
pub mod text;
// The node-local skia `Matrix` (D10) shared by the paint walk + backdrop pass; the
// twin of `scene/shapes_pool::local_affine` (pinned by the world-AABB parity test).
pub mod transform;
// The camera state (pan/zoom/dpr/surface) the paint + compose steps read: a
// cross-cutting render-layer type, hoisted out of the paint walk.
pub mod viewport;
// Ganesh shader warm-up (phase 8f.1): draw a tiny offscreen frame of the common
// shape families at engine init so their GPU programs JIT-compile during load,
// not during the user's first gesture (the worst jank moment, esp. WebGL).
pub mod warmup;

pub use background::{
    paint_background, paint_pixel_grid_overlay, BackgroundPattern, BackgroundState,
};
pub use chrome::paint_chrome;
pub use engine::{
    ExportOutcome, ExportRequestId, ExportStatus, NodeExportRequest, RasterExportStatus,
    RegionExportRequest, RenderState, ScreenStill, MAX_IMAGE_UPLOADS_PER_FRAME,
    MAX_IMAGE_UPLOAD_BYTES_PER_FRAME, MAX_SNAPSHOT_BAKES_PER_FRAME, MAX_TEXT_LAYOUTS_PER_FRAME,
    MAX_TILE_BAKES_PER_FRAME,
};
pub use eviction::{EvictPool, EvictionReport, WarmSet};
pub use frame::{run_frame, run_frame_admitted, run_reindex, Clock, FrameType, InstantClock};
pub use images::{draw_image, EmptyImageProvider, ImageProvider};
pub use instances::{draw_instance, snapshot_factor, EmptyInstanceProvider, InstanceProvider};
pub use lod::{lod_flags_for, next_lod_flags, path_simplify_threshold, LodFlags};
pub use paint::{paint_tile, snapshot_variant, OverrideContext};
pub use paints::{apply_user_blend, skia_blend, skia_paint};
pub use strokes::{draw_shape_strokes, draw_shape_strokes_dashed, DashPattern};
pub use text::{layout_text, paint_text, CachedText, EmptyTextLayoutProvider, TextLayoutProvider};
pub use viewport::Viewport;
