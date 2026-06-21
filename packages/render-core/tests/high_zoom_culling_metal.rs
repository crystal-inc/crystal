//! High-zoom tile-culling + scroll-perf regression test (flip blocker fix).
//!
//! Reproduces the two symptoms the live render-core editor showed when zooming in
//! CLOSE on the canvas, and proves both are fixed:
//!
//!   (1) DISAPPEARING ELEMENTS — at a high live zoom that hasn't SETTLED into the
//!       new band yet, an in-viewport node must still PAINT. The bug was a
//!       coordinate-space mismatch: the schedule + per-tile paint ran at the LIVE
//!       continuous scale while the grid stayed indexed at the stable BAKE scale,
//!       so a freshly-scheduled live-factor tile looked up an EMPTY bake-space grid
//!       bucket and painted nothing. The fix routes the schedule, the grid lookup,
//!       and the per-tile paint all through the stable bake scale (`bake_viewport`),
//!       and the compose blit stretches those baked tiles to the live zoom — so a
//!       visible node always paints, at any unsettled zoom.
//!
//!   (2) SCROLL STAYS O(VISIBLE) — the SAME mismatch made every scroll/zoom frame
//!       schedule a full screen of brand-new live-factor tiles that each allocated a
//!       GPU surface, painted nothing (empty bucket), and were never usefully cached
//!       (next frame's live factor differed). That per-frame GPU-surface churn was
//!       the visible FPS drop. With the fix, an unsettled zoom frame at a steady
//!       scale re-rasterizes ZERO tiles (blit-only) — `tiles_rerastered` is bounded,
//!       NOT O(scene)/O(screen) per frame.
//!
//! Skipped (logged, not failed) on a headless box with no system-default Metal
//! device, exactly like the other native render tests.

#![cfg(all(target_os = "macos", feature = "metal"))]

use std::time::Instant;

use objc2::rc::Retained;
use objc2_metal::{MTLCreateSystemDefaultDevice, MTLDevice};

use skia_safe::{
    gpu::{self, mtl, Budgeted, SurfaceOrigin},
    AlphaType, ColorType, ImageInfo,
};

use render_core::budget::VramBudget;
use render_core::delta::generated_layout_v2::{
    BLEND_NORMAL, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION, HEADER_FLAG_BULK,
    KIND_RECT, OFFSET_BLENDMODE, OFFSET_FLAGS, OFFSET_H, OFFSET_ID, OFFSET_KIND, OFFSET_OPACITY,
    OFFSET_PARENT, OFFSET_SECTIONMASK, OFFSET_W, OFFSET_X, OFFSET_Y, OP_UPSERT, PAINT_SOLID,
    SECTION_BIT_FILLS, UPSERT_CORE_SIZE,
};
use render_core::metrics::frame_metrics;
use render_core::render::{Clock, RenderState, Viewport};

const SURFACE: i32 = 1024;

struct InstantClock {
    start: Instant,
}
impl Clock for InstantClock {
    fn now_ms(&self) -> f64 {
        self.start.elapsed().as_secs_f64() * 1000.0
    }
}

#[allow(clippy::too_many_arguments)]
fn core_bytes(id: u32, parent: u32, kind: u8, x: f32, y: f32, w: f32, h: f32, mask: u16) -> Vec<u8> {
    let mut core = vec![0u8; UPSERT_CORE_SIZE];
    core[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&id.to_le_bytes());
    core[OFFSET_PARENT..OFFSET_PARENT + 4].copy_from_slice(&parent.to_le_bytes());
    core[OFFSET_KIND] = kind;
    core[OFFSET_FLAGS] = CORE_FLAG_VISIBLE;
    core[OFFSET_BLENDMODE] = BLEND_NORMAL;
    core[OFFSET_X..OFFSET_X + 4].copy_from_slice(&x.to_le_bytes());
    core[OFFSET_Y..OFFSET_Y + 4].copy_from_slice(&y.to_le_bytes());
    core[OFFSET_W..OFFSET_W + 4].copy_from_slice(&w.to_le_bytes());
    core[OFFSET_H..OFFSET_H + 4].copy_from_slice(&h.to_le_bytes());
    core[OFFSET_OPACITY..OFFSET_OPACITY + 4].copy_from_slice(&1.0f32.to_le_bytes());
    core[OFFSET_SECTIONMASK..OFFSET_SECTIONMASK + 2].copy_from_slice(&mask.to_le_bytes());
    core
}

fn fills_section(rgba: u32) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&1u16.to_le_bytes()); // count
    b.push(1); // visible
    b.push(BLEND_NORMAL);
    b.extend_from_slice(&[0u8; 2]); // pad
    b.extend_from_slice(&1.0f32.to_le_bytes()); // opacity
    b.push(PAINT_SOLID);
    b.extend_from_slice(&rgba.to_le_bytes());
    b
}

fn write_upsert(buf: &mut Vec<u8>, core: &[u8], sections: &[u8]) {
    buf.push(OP_UPSERT);
    buf.extend_from_slice(&[0u8; 3]); // pad
    buf.extend_from_slice(&((UPSERT_CORE_SIZE + sections.len()) as u32).to_le_bytes());
    buf.extend_from_slice(core);
    buf.extend_from_slice(sections);
}

fn bulk_header(count: u32) -> Vec<u8> {
    let mut buf = Vec::new();
    buf.extend_from_slice(&DELTA_MAGIC_BYTES);
    buf.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    buf.extend_from_slice(&count.to_le_bytes());
    buf.extend_from_slice(&HEADER_FLAG_BULK.to_le_bytes());
    buf
}

/// An INCREMENTAL (non-bulk) header — the dirty-pull edit path. Used by the B2
/// no-blank test to land a content change on an already-cached visible node
/// mid-gesture.
fn incremental_header(count: u32) -> Vec<u8> {
    let mut buf = Vec::new();
    buf.extend_from_slice(&DELTA_MAGIC_BYTES);
    buf.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    buf.extend_from_slice(&count.to_le_bytes());
    buf.extend_from_slice(&0u16.to_le_bytes()); // flags: NOT bulk
    buf
}

const RED: u32 = 0xFF0000FF;
const BLUE: u32 = 0x0000FFFF;
const GREEN: u32 = 0x00FF00FF;

/// Two rects: a BLUE one at world (10, 10) 40×40 near the origin (warmed into the
/// cache at scale 1 / pan 0), and a RED one FAR away at world (2000, 100) 40×40.
/// At warmup (scale 1, pan 0) the far rect maps to device x≈2000 — far OFF the 1024
/// screen — so its tile is NEVER baked. The culling test then zooms in AND pans so
/// the far rect scrolls into view: its tile must paint FRESH (no pre-cached tile to
/// stale-blit), which is the exact disappearing-elements scenario.
fn two_rect_scene() -> Vec<u8> {
    let mask = SECTION_BIT_FILLS;
    let mut buf = bulk_header(2);
    write_upsert(
        &mut buf,
        &core_bytes(1, 0, KIND_RECT, 10.0, 10.0, 40.0, 40.0, mask),
        &fills_section(BLUE),
    );
    write_upsert(
        &mut buf,
        &core_bytes(2, 0, KIND_RECT, 2000.0, 100.0, 40.0, 40.0, mask),
        &fills_section(RED),
    );
    buf
}

fn pixel_at(buf: &[u8], x: i32, y: i32) -> (u8, u8, u8, u8) {
    let i = ((y as usize) * (SURFACE as usize) + (x as usize)) * 4;
    (buf[i], buf[i + 1], buf[i + 2], buf[i + 3])
}

fn make_metal() -> Option<(gpu::DirectContext, skia_safe::Surface)> {
    let device = MTLCreateSystemDefaultDevice()?;
    let command_queue = device.newCommandQueue()?;
    let backend = unsafe {
        mtl::BackendContext::new(
            Retained::as_ptr(&device) as mtl::Handle,
            Retained::as_ptr(&command_queue) as mtl::Handle,
        )
    };
    let mut ctx = gpu::direct_contexts::make_metal(&backend, None)?;
    let image_info = ImageInfo::new((SURFACE, SURFACE), ColorType::RGBA8888, AlphaType::Premul, None);
    let surface = gpu::surfaces::render_target(
        &mut ctx,
        Budgeted::Yes,
        &image_info,
        None,
        SurfaceOrigin::TopLeft,
        None,
        false,
        None,
    )?;
    Some((ctx, surface))
}

fn fresh_state() -> Option<RenderState> {
    let (ctx, screen) = make_metal()?;
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: SURFACE as f32,
        surface_h: SURFACE as f32,
        ..Viewport::default()
    };
    Some(RenderState::with_budget(ctx, screen, viewport, VramBudget::desktop()))
}

/// A LARGE (`px`×`px`) surface — to drive a `visible ∪ interest` working set big
/// enough to exceed the 128-tile pool (the live retina-thrash regime the profiler
/// caught), which the default 1024² surface (~2×2 visible) is too small to hit.
fn make_metal_sized(px: i32) -> Option<(gpu::DirectContext, skia_safe::Surface)> {
    let device = MTLCreateSystemDefaultDevice()?;
    let command_queue = device.newCommandQueue()?;
    let backend = unsafe {
        mtl::BackendContext::new(
            Retained::as_ptr(&device) as mtl::Handle,
            Retained::as_ptr(&command_queue) as mtl::Handle,
        )
    };
    let mut ctx = gpu::direct_contexts::make_metal(&backend, None)?;
    let image_info = ImageInfo::new((px, px), ColorType::RGBA8888, AlphaType::Premul, None);
    let surface = gpu::surfaces::render_target(
        &mut ctx, Budgeted::Yes, &image_info, None, SurfaceOrigin::TopLeft, None, false, None,
    )?;
    Some((ctx, surface))
}

fn fresh_state_sized(px: i32) -> Option<RenderState> {
    let (ctx, screen) = make_metal_sized(px)?;
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: px as f32,
        surface_h: px as f32,
        ..Viewport::default()
    };
    Some(RenderState::with_budget(ctx, screen, viewport, VramBudget::desktop()))
}

/// One render at the CURRENT viewport (the caller sets it). Generous budget so a
/// schedulable frame drains to `Full` — but a zoom that hasn't settled never
/// triggers a reindex, so this is the steady-state per-frame cost.
fn render(state: &mut RenderState) {
    let clock = InstantClock { start: Instant::now() };
    state.render(1000.0, &clock);
}

/// (1) DISAPPEARING ELEMENTS — an in-view node must paint at a high, NOT-yet-settled
/// zoom. Before the fix the zoomed-in frame painted blank (live-factor schedule vs
/// bake-factor grid); the screen center of the rect must now be RED.
#[test]
fn in_view_node_paints_at_high_unsettled_zoom() {
    let Some(mut state) = fresh_state() else {
        eprintln!("high_zoom_culling: no system-default Metal device — skipping");
        return;
    };
    state.apply_deltas(&two_rect_scene());

    // Warm the cache at scale 1 / pan 0 — only the origin region is on screen, so the
    // FAR rect's tile is NEVER baked (no stale tile can mask it later).
    state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    render(&mut state);
    render(&mut state);

    // ZOOM IN to scale 4 AND pan so the FAR rect (world 2000,100) scrolls into view.
    // The scale jumps (sweep), so the gesture is NOT settled (`stable_frames` resets)
    // and the grid stays baked at scale 1. Pan chosen so the far rect's world center
    // (2020, 120) lands near device (200, 200):
    //   device = world·factor + pan·factor  ⇒  tx = 200/4 − 2020 = −1970, ty = 200/4 − 120 = −70.
    state.set_viewport(-1970.0, -70.0, 4.0, SURFACE as f32, SURFACE as f32, 1.0);
    render(&mut state);

    // The far rect scrolled into view at high zoom with NO pre-cached tile — it MUST
    // paint fresh (the disappearing-elements case). Before the fix the live-factor
    // schedule looked up an empty bake-space bucket → blank.
    let buf = state.read_screen_rgba_for_test();
    assert!(!buf.is_empty(), "degenerate surface read-back");
    let (r, g, b, _) = pixel_at(&buf, 200, 200);
    assert!(
        r > 200 && g < 60 && b < 60,
        "a node scrolled into view at a high unsettled zoom must PAINT (disappearing-\
         elements bug): expected RED near device (200,200), got rgba=({r},{g},{b}). \
         A near-background pixel means the freshly-scheduled tile looked up an empty \
         bake-space grid bucket and painted nothing."
    );
}

/// A LARGE scene: a grid of small rects across world x,y ∈ [0, ~6000] (≈400 nodes),
/// most of them OFF-SCREEN for any given viewport. Used by the perf test to prove a
/// zoom sweep's per-frame re-raster stays bounded by the VISIBLE tile count, NOT the
/// total scene size — if a sweep frame did O(scene) work it would re-raster far more.
fn large_grid_scene() -> Vec<u8> {
    let mask = SECTION_BIT_FILLS;
    let cols: u32 = 20;
    let rows: u32 = 20;
    let mut buf = bulk_header(cols * rows);
    for r in 0..rows {
        for c in 0..cols {
            let id = 1 + r * cols + c;
            let x = (c as f32) * 300.0;
            let y = (r as f32) * 300.0;
            write_upsert(
                &mut buf,
                &core_bytes(id, 0, KIND_RECT, x, y, 80.0, 80.0, mask),
                &fills_section(if (r + c) % 2 == 0 { RED } else { BLUE }),
            );
        }
    }
    buf
}

/// (2) SCROLL STAYS O(VISIBLE), NOT O(SCENE) — a CONTINUOUS zoom sweep must never
/// trigger a full settle reindex (the O(N) rebuild fires once, AFTER the gesture
/// stops) and every sweep frame's re-raster must stay BOUNDED by the visible tile
/// count, independent of the (large) scene size. Before the fix the schedule ran at
/// the LIVE factor while the grid sat at the BAKE factor, so a sweep churned fresh
/// live-factor tiles every frame (the FPS drop). The screen has only a handful of
/// visible tiles, so a bounded re-raster proves the per-frame cost is O(visible).
#[test]
fn continuous_zoom_sweep_is_bounded_and_never_reindexes() {
    let Some(mut state) = fresh_state() else {
        eprintln!("high_zoom_culling perf: no system-default Metal device — skipping");
        return;
    };
    state.apply_deltas(&large_grid_scene());

    // Warm at scale 1, panned off the origin (tx = −200) so the warmed bake tiles
    // sit where the sweep below will look. The non-zero pan is what makes the LIVE
    // vs BAKE visible-tile ranges diverge as the zoom climbs (`pan_dx = tx · factor`
    // grows with the live factor), the exact case that churned re-raster.
    const PAN_X: f32 = -200.0;
    state.set_viewport(PAN_X, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    render(&mut state);
    render(&mut state);

    // The screen is ~2 tiles per axis PLUS the OVERSCAN interest ring (~half the
    // visible span each side → the cached region is ~2× the screen, so a zoom-out
    // reveals pre-baked content not blank). So the re-raster set is a bounded viewport
    // NEIGHBOURHOOD whose size is a SMALL CONSTANT (and hard-capped by the per-frame
    // bake cap of 48), NOT the scene's 400 nodes — that's what proves the sweep cost
    // is O(visible) not O(scene). (A churn regression would climb toward the node
    // count.) Generous at 56 to cover the overscan ring + the bake cap.
    const VISIBLE_TILE_BOUND: u32 = 56;

    // Drive a CONTINUOUS zoom-in sweep: the scale moves every frame, so the gesture
    // never settles (`stable_frames` stays low) and no reindex should fire.
    let mut scale = 1.0_f32;
    for _ in 0..8 {
        scale *= 1.3; // a real zoom step — never "stable", never settles
        state.set_viewport(PAN_X, 0.0, scale, SURFACE as f32, SURFACE as f32, 1.0);
        render(&mut state);
        let m = frame_metrics();
        assert_eq!(
            m.reindex_active, 0,
            "a continuous zoom sweep must NOT trigger a settle reindex mid-gesture \
             (O(scene) spike); reindex_active was {} at scale {scale}",
            m.reindex_active
        );
        assert!(
            m.tiles_rerastered <= VISIBLE_TILE_BOUND,
            "a sweep frame's re-raster must stay O(visible) ({VISIBLE_TILE_BOUND} tile \
             bound), NOT O(scene): got {} re-rastered tiles at scale {scale} over a \
             400-node scene. A large count means the schedule is churning the whole \
             screen of fresh live-factor tiles every frame.",
            m.tiles_rerastered
        );
    }
}

/// A single big rect filling the origin region — warmed into the cache so the B2
/// no-blank test has a VISIBLE cached tile to (try to) invalidate mid-gesture.
fn one_big_rect_scene() -> Vec<u8> {
    let mask = SECTION_BIT_FILLS;
    let mut buf = bulk_header(1);
    write_upsert(
        &mut buf,
        &core_bytes(1, 0, KIND_RECT, 0.0, 0.0, 600.0, 600.0, mask),
        &fills_section(RED),
    );
    buf
}

/// An INCREMENTAL recolor of node 1 to BLUE (same box) — the content edit the B2
/// test lands on the visible cached tile while a zoom is in flight.
fn recolor_node1_blue() -> Vec<u8> {
    let mask = SECTION_BIT_FILLS;
    let mut buf = incremental_header(1);
    write_upsert(
        &mut buf,
        &core_bytes(1, 0, KIND_RECT, 0.0, 0.0, 600.0, 600.0, mask),
        &fills_section(BLUE),
    );
    buf
}

/// ZOOM-SETTLE-WITHOUT-PAN (the live "after I zoom the tiles are blank until I
/// pan" report). The render-driven settle must bake the freshly-visible tiles
/// driven ONLY by the keep-awake drain frames (the TS loop's `corePartialPending`
/// re-arm) — i.e. with NO further `set_viewport` event after the zoom ends. A pan
/// pushes a fresh `set_viewport`, which is why panning "fixes" it; this test
/// proves the bake does NOT depend on that event.
///
/// Repro shape: warm at scale 1 looking at the origin, then ONE zoom-OUT
/// `set_viewport` (the last gesture event) that reveals a screen full of
/// never-baked tiles, then drive bare `render()` calls (the drain) and assert the
/// blank-visible count converges to 0 with no further viewport event.
#[test]
fn zoom_out_settles_and_bakes_without_a_pan() {
    let Some(mut state) = fresh_state() else {
        eprintln!("zoom-settle: no system-default Metal device — skipping");
        return;
    };
    // A HUGE green rect covering world [0, 8000]² — so at ANY zoom-out the whole
    // screen is over it. After the settle every screen pixel must read GREEN; a
    // background pixel means the baked tile didn't BLIT to that spot (a projection
    // bug, distinct from a bake miss which `blank_visible_tiles` would catch).
    let mask = SECTION_BIT_FILLS;
    let mut scene = bulk_header(1);
    write_upsert(
        &mut scene,
        &core_bytes(1, 0, KIND_RECT, 0.0, 0.0, 8000.0, 8000.0, mask),
        &fills_section(GREEN),
    );
    state.apply_deltas(&scene);

    // Warm at scale 1 / pan 0 — only the origin neighbourhood is cached.
    state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    render(&mut state);
    render(&mut state);

    // ZOOM OUT to 0.15× (the LAST gesture event). The visible world span jumps from
    // ~1024 to ~6800 units → a screen full of tiles that were never baked at this
    // scale. This is the frame right after the user stops the wheel.
    state.set_viewport(0.0, 0.0, 0.15, SURFACE as f32, SURFACE as f32, 1.0);
    render(&mut state);

    // DRAIN: bare render() calls, NO further set_viewport — exactly what the TS loop
    // does while `corePartialPending` (the zoom frame returns Partial → the loop
    // re-arms) keeps it awake. The render-driven settle counter climbs here, fires
    // `start_settle_reindex` (bake_scale → live 0.15), and the schedule re-bakes
    // every visible tile at the new factor (the stale-factor re-bake fix — the
    // warmup tiles keyed at the same (col,row) but baked at 1.0 are no longer
    // mistaken for fresh). Generous frame count so the settle + bake fully drain.
    for _ in 0..10 {
        render(&mut state);
    }

    // The settle must have advanced the bake scale to the live scale (stretch 1.0):
    // a stuck stretch ≠ 1000 means the re-tile never fired without a pan.
    let stretch = frame_metrics().blit_stretch_milli;
    assert_eq!(
        stretch, 1000,
        "after the zoom-OUT settle the tiles must be baked at the LIVE scale \
         (stretch_milli 1000); got {stretch}. A stale stretch means the settle \
         re-tile never fired from the drain frames alone — the 'blank until I pan' bug."
    );

    // BLIT CHECK: the baked tiles must actually DISPLAY across the whole screen.
    // Sample a 5×5 grid of screen points — every one is over the 8000² rect at this
    // zoom, so every one must read GREEN (high G, low R/B). A background-like pixel
    // means the tile baked (blank_visible == 0) but blitted to the wrong place — the
    // "blank until I pan" symptom would then be a projection bug, not a bake miss.
    let buf = state.read_screen_rgba_for_test();
    assert!(!buf.is_empty(), "degenerate surface read-back");
    let mut background_pixels = 0;
    for gy in 0..5 {
        for gx in 0..5 {
            let px = 100 + gx * 200;
            let py = 100 + gy * 200;
            let (r, g, b, _) = pixel_at(&buf, px, py);
            if !(g > 150 && r < 120 && b < 120) {
                background_pixels += 1;
                eprintln!("non-green at ({px},{py}): rgba=({r},{g},{b})");
            }
        }
    }
    assert_eq!(
        background_pixels, 0,
        "after the zoom-OUT settle every on-screen pixel over the 8000² rect must \
         read GREEN — {background_pixels}/25 sampled points were background-like. \
         The tiles BAKED (blank_visible == 0) but did not BLIT to those screen \
         positions: a stale-bake-scale projection bug, the real 'blank until I pan'."
    );
}

/// TILE-CACHE THRASH (the live retina-jank the profiler caught: 8% cache hit-rate,
/// 11k evictions, 98% Partial frames). Root cause: the `visible ∪ interest` working
/// set exceeds the 128-tile pool, so eviction sheds tiles that are needed again next
/// frame → re-bake → re-evict. A FULLY-WARMED, STATIC view must reach a steady state
/// where NOTHING re-rasters — a static frame that still re-bakes + evicts means the
/// working set doesn't fit the pool (thrash). Driven on a large (retina-class)
/// surface so `visible ∪ interest` is big enough to hit the regime the default 1024²
/// surface can't.
#[test]
fn warmed_static_view_does_not_thrash_the_tile_cache() {
    // 4096² → ~8×8 visible tiles; the OLD overscan ring (~half-span each side) blows
    // `interest` to ~16×16 ≈ 256 tiles (also overflowing the OLD 128-tile pool, and
    // exactly at the new 256 pool — so the ring fix is what gives headroom). The fix
    // (fixed +2 ring → ~12×12 ≈ 144 tiles, AND 256-tile pool) keeps the working set
    // inside the pool with room to spare.
    let Some(mut state) = fresh_state_sized(4096) else {
        eprintln!("thrash: no system-default Metal device — skipping");
        return;
    };
    let mask = SECTION_BIT_FILLS;
    let mut scene = bulk_header(1);
    write_upsert(
        &mut scene,
        &core_bytes(1, 0, KIND_RECT, 0.0, 0.0, 8000.0, 8000.0, mask),
        &fills_section(GREEN),
    );
    state.apply_deltas(&scene);

    // WARM: a static viewport, driven long enough for the whole working set to bake
    // in (the per-frame bake cap is 48, so a ~120-tile set needs a few frames). If
    // the set fits the pool this converges to "nothing left to bake"; if it doesn't,
    // it churns forever.
    state.set_viewport(0.0, 0.0, 1.0, 3072.0, 3072.0, 1.0);
    for _ in 0..40 {
        render(&mut state);
    }

    // STEADY STATE: 4 more STATIC frames (no viewport change, no edit). A
    // non-thrashing cache re-bakes NOTHING here — the view is fully cached. Sum the
    // re-rasters + evictions across them; both must be ~0. A churning cache keeps
    // re-baking the slice of the working set that doesn't fit (≈ cap-per-frame).
    let mut rerastered = 0u32;
    let mut evictions = 0u32;
    for _ in 0..4 {
        render(&mut state);
        let m = frame_metrics();
        rerastered += m.tiles_rerastered;
        evictions += m.evictions;
    }

    assert_eq!(
        (rerastered, evictions),
        (0, 0),
        "a fully-warmed STATIC view must reach steady state with zero re-raster + \
         zero eviction; got {rerastered} re-rasters + {evictions} evictions across 4 \
         static frames. Non-zero means the visible∪interest working set does not fit \
         the tile pool → it re-bakes + evicts the overflow every frame (the live 8%- \
         hit-rate thrash)."
    );
}

/// B2 (NO-FLICKER) — a content edit (or LOD flip) on a VISIBLE node DURING a zoom
/// must NEVER blank the region. `invalidate_stale_textures` used to drop the
/// touched node's cached tile unconditionally; if the re-bake didn't land the same
/// frame the region flashed the page background. The fix KEEPS the on-screen tile
/// (drawn stale) and re-bakes it in place. Here: warm a red rect, start zooming
/// (fast-mode), land a recolor-to-blue delta the very same frame, and assert the
/// rect's screen pixel reads a SHAPE color (red OR blue) — NEVER the page
/// background — across the edit's re-bake window.
#[test]
fn visible_node_edit_during_zoom_never_blanks() {
    let Some(mut state) = fresh_state() else {
        eprintln!("b2 no-blank: no system-default Metal device — skipping");
        return;
    };
    state.apply_deltas(&one_big_rect_scene());

    // Warm at scale 1 / pan 0 — the rect fills the origin region, its tiles cached.
    state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    render(&mut state);
    render(&mut state);

    // Sanity: the region is RED before the edit.
    let buf0 = state.read_screen_rgba_for_test();
    let (r0, _g0, _b0, _) = pixel_at(&buf0, 100, 100);
    assert!(r0 > 200, "warmup: region should be red (got r={r0})");

    // Drive a few continuous-zoom frames (fast-mode active) and, on each, land a
    // recolor delta on the VISIBLE node BEFORE the render. The page background is
    // ~(246,247,248) (near-white, all channels high + equal); a SHAPE pixel is red
    // (high R, low G/B) or blue (low R, high B). Across EVERY frame the region must
    // read a shape color — never the background.
    let mut scale = 1.0_f32;
    for frame in 0..6 {
        scale *= 1.15; // continuous zoom-in → fast-mode stays on, never settles
        // Alternate the edit so a fresh delta lands while zooming (drives the
        // invalidate_stale_textures path on a visible cached tile every other frame).
        if frame % 2 == 0 {
            state.apply_deltas(&recolor_node1_blue());
        } else {
            // recolor back to red (same box) — another visible-tile invalidation
            let mask = SECTION_BIT_FILLS;
            let mut b = incremental_header(1);
            write_upsert(
                &mut b,
                &core_bytes(1, 0, KIND_RECT, 0.0, 0.0, 600.0, 600.0, mask),
                &fills_section(RED),
            );
            state.apply_deltas(&b);
        }
        state.set_viewport(0.0, 0.0, scale, SURFACE as f32, SURFACE as f32, 1.0);
        render(&mut state);

        let buf = state.read_screen_rgba_for_test();
        // Probe the region near the screen origin (the rect covers it at every zoom
        // step here — it starts 600 world units and only grows on screen as we zoom).
        let (r, g, b, _) = pixel_at(&buf, 60, 60);
        // The page background is near-white with all three channels high AND close
        // together. A shape pixel is saturated (red: R≫G,B or blue: B≫R,G). Assert
        // we are NOT on a background-like pixel.
        let background_like = r > 200 && g > 200 && b > 200;
        assert!(
            !background_like,
            "B2 no-blank: a visible node edited during a zoom flashed the page \
             background at frame {frame} (rgba=({r},{g},{b})). The touched tile was \
             dropped without an immediate replacement instead of being re-baked in \
             place."
        );
    }
}
