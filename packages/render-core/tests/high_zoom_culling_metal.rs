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

/// Read a pixel from a read-back of a `width`×`width` surface (the default
/// `pixel_at` hardcodes the 1024² `SURFACE`; the large-surface settle repro uses 4096²).
fn pixel_at_sized(buf: &[u8], width: i32, x: i32, y: i32) -> (u8, u8, u8, u8) {
    let i = ((y as usize) * (width as usize) + (x as usize)) * 4;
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
    let mut state = RenderState::with_budget(ctx, screen, viewport, VramBudget::desktop());
    render_core::testing::configure_test_background(&mut state);
    Some(state)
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
    let mut state = RenderState::with_budget(ctx, screen, viewport, VramBudget::desktop());
    render_core::testing::configure_test_background(&mut state);
    Some(state)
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

/// CONTINUOUS ZOOM-OUT must keep `bake_scale` tracking the live scale (symmetric
/// stretch bound). The original bound was ASYMMETRIC — it forced a mid-sweep
/// re-tile only on zoom-IN (`live/bake > 2`), so a continuous zoom-OUT left
/// `bake_scale` FROZEN high (the settle path only fires once the user PAUSES).
/// The baked tiles then cover a tiny slice of the shrinking viewport, the visible
/// BAKE-tile range explodes (`tiles_pending_remaining` ~3470 vs ~30 on the bench),
/// the schedule starves at the per-frame bake cap, and content pops in
/// progressively. With the symmetric bound the bake scale re-tiles DOWN in ~2×
/// steps so `live/bake` (the blit stretch) never collapses toward 0.
#[test]
fn continuous_zoom_out_sweep_keeps_bake_scale_tracking_live() {
    let Some(mut state) = fresh_state() else {
        eprintln!("high_zoom_culling perf: no system-default Metal device — skipping");
        return;
    };
    state.apply_deltas(&large_grid_scene());

    // Warm zoomed-IN at 4× so the bake scale starts HIGH; the sweep below then drives
    // the live scale far BELOW it.
    let mut scale = 4.0_f32;
    state.set_viewport(0.0, 0.0, scale, SURFACE as f32, SURFACE as f32, 1.0);
    render(&mut state);
    render(&mut state);

    // `blit_stretch_milli` = live/bake × 1000. A FROZEN bake scale makes this COLLAPSE
    // toward 0 as live drops (bake 4 / live ~0.09 → ~22). The symmetric bound caps
    // bake/live at MAX_BLIT_STRETCH (2×), so even mid-step (a 1.3× step overshoots
    // bake/live to ~2.2 before the re-tile fires) it never falls below ~455. 300 sits
    // comfortably below the healthy floor and FAR above the frozen-bake value.
    const STRETCH_FLOOR: u32 = 300;

    for _ in 0..9 {
        scale /= 1.3; // continuous zoom-OUT, never settles
        state.set_viewport(0.0, 0.0, scale, SURFACE as f32, SURFACE as f32, 1.0);
        render(&mut state);
        let m = frame_metrics();
        assert!(
            m.blit_stretch_milli >= STRETCH_FLOOR,
            "a continuous zoom-OUT sweep must keep bake_scale tracking live \
             (blit_stretch_milli ≥ {STRETCH_FLOOR}); got {} at scale {scale}. A small \
             value means bake_scale froze high while live dropped — the asymmetric \
             stretch bound the symmetric fix closes.",
            m.blit_stretch_milli
        );
    }
}

/// DRAG TRAIL — moving a node via the MODIFIER (presence drag, no graph delta) must
/// re-bake the tiles it VACATED so its old position clears (no smear/trail). The
/// modifier path (`set_modifier` → `update_subtree_tiles`) dirties old∪new tiles;
/// the schedule must then re-bake the vacated tiles to the BACKGROUND, not leave the
/// stale node pixels behind. A red trail at the old spot = the vacated tile was never
/// re-baked after the modifier moved the node.
#[test]
fn dragging_a_node_clears_its_vacated_tiles_no_trail() {
    let Some(mut state) = fresh_state() else {
        eprintln!("drag-trail: no system-default Metal device — skipping");
        return;
    };
    let mask = SECTION_BIT_FILLS;
    let mut scene = bulk_header(2);
    // GREEN background over the whole viewport, RED rect on the LEFT.
    write_upsert(
        &mut scene,
        &core_bytes(1, 0, KIND_RECT, 0.0, 0.0, 2000.0, 2000.0, mask),
        &fills_section(GREEN),
    );
    write_upsert(
        &mut scene,
        &core_bytes(2, 0, KIND_RECT, 80.0, 80.0, 120.0, 120.0, mask),
        &fills_section(RED),
    );
    state.apply_deltas(&scene);

    state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    render(&mut state);
    render(&mut state);

    // Precondition: the rect is RED at its centre (140, 140).
    let before = state.read_screen_rgba_for_test();
    let (r, _g, _b, _) = pixel_at(&before, 140, 140);
    assert!(r > 200, "precondition: rect must be RED at (140,140) before the drag; got r={r}");

    // DRAG the rect +600px right via the modifier (the presence path). Drain a few
    // frames so the vacated + new tiles fully re-bake (the drag latches fast-mode and
    // may return Partial).
    state.set_modifier(2, 600.0, 0.0);
    for _ in 0..8 {
        render(&mut state);
    }

    let after = state.read_screen_rgba_for_test();
    // (a) NO TRAIL: the spot the rect VACATED (140, 140) must re-bake to GREEN.
    let (vr, vg, vb, _) = pixel_at(&after, 140, 140);
    assert!(
        vg > 200 && vr < 80,
        "drag trail: the tile the rect VACATED at (140,140) must re-bake to GREEN \
         (no red trail); got ({vr},{vg},{vb}). A red pixel = the vacated tile was \
         never re-baked after the modifier moved the node.",
    );
    // (b) MOVED: the rect must now paint RED at its new position (740, 140).
    let (nr, _ng, _nb, _) = pixel_at(&after, 740, 140);
    assert!(nr > 200, "the rect must paint RED at its new position (740,140); got r={nr}");

    // (c) METRIC — NO FALSE POSITIVE: the content-staleness detector must read ZERO
    // on this clean drag. The vacated tile re-baked (asserted in (a)), so no on-screen
    // tile is blitting stale pixels. A non-zero `stale_content_tiles` here would be the
    // profiler crying "trail" when the pixels prove there is none — the guard that the
    // detector doesn't fire on a correctly-rebaked frame. The denominator must be > 0
    // (the view HAS cached tiles), else the scan never looked at anything.
    let m = frame_metrics();
    assert_eq!(
        m.stale_content_tiles, 0,
        "a clean drag (vacated tile re-baked to GREEN) must report 0 stale-content \
         tiles; got {} of {} visible cached — false-positive trail signal",
        m.stale_content_tiles, m.visible_cached_tiles,
    );
    assert!(
        m.visible_cached_tiles > 0,
        "the view has cached tiles on screen, so the staleness denominator must be > 0; \
         got {}",
        m.visible_cached_tiles,
    );
}

/// THE FIX (`bake_tile_with_bleed` Src-blend) — a drag on a TRANSPARENT-canvas
/// scene must NO LONGER trail. Before the fix, the vacated tile re-baked a
/// transparent center source-over the cached RED, so the red residue survived; the
/// Src blend now REPLACES the whole tile each bake, so the vacated region clears.
/// The scene is a RED rect on a transparent canvas (the live repro shape — a full
/// opaque bg would mask the bug, as the `dragging_a_node…` test above does). The
/// phantom probe is the cross-check: 0 on the static view AND 0 after the drag.
#[test]
fn clean_drag_leaves_no_trail_after_fix() {
    let Some(mut state) = fresh_state() else {
        eprintln!("phantom-probe: no system-default Metal device — skipping");
        return;
    };
    let mut scene = bulk_header(1);
    write_upsert(
        &mut scene,
        &core_bytes(1, 0, KIND_RECT, 80.0, 80.0, 200.0, 200.0, SECTION_BIT_FILLS),
        &fills_section(RED),
    );
    state.apply_deltas(&scene);
    state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    render(&mut state);
    render(&mut state);

    // Enable the probe; a CLEAN static view must report 0 phantom pixels (the probe
    // RAN — `phantom_checked == 1` — and found nothing → no false positive).
    state.set_phantom_check(true);
    render(&mut state);
    let clean = frame_metrics();
    assert_eq!(clean.phantom_checked, 1, "the probe must RUN on an at-rest frame");
    assert_eq!(
        clean.phantom_pixels, 0,
        "a clean static view must report 0 phantom pixels; got {}",
        clean.phantom_pixels
    );

    // Drag the rect far; with the fix the vacated tile re-bakes CLEAN (Src replace).
    state.set_modifier(1, 600.0, 0.0);
    for _ in 0..8 {
        render(&mut state);
    }
    let after = state.read_screen_rgba_for_test();
    // (a) NO TRAIL: the vacated centre (180,180) must NOT be the old RED residue.
    let (vr, vg, vb, _) = pixel_at(&after, 180, 180);
    assert!(
        !(vr > 200 && vg < 80 && vb < 80),
        "the fix must clear the vacated tile — (180,180) still shows RED residue \
         ({vr},{vg},{vb}); a trail survived"
    );
    // (b) the rect MOVED: RED at its new position (180+600=780, 180).
    let (nr, _ng, _nb, _) = pixel_at(&after, 780, 180);
    assert!(nr > 200, "the rect must paint RED at its new position (780,180); got r={nr}");
    // (c) the probe agrees: 0 phantom pixels after the (now-clean) drag.
    let trailed = frame_metrics();
    assert_eq!(
        trailed.phantom_pixels, 0,
        "after the fix a clean drag leaves NO phantom pixels; got {}",
        trailed.phantom_pixels
    );
}

/// PROFILER ATTRIBUTION: the phantom probe's cost must land in its OWN pass
/// (`phantom_us`), NOT in `tile_paint_us`. The probe re-bakes every visible tile +
/// reads each back — real main-thread work — but it runs AFTER the tile-paint timer
/// is stamped, so folding it into `tile_paint_us` made enabling the probe read as
/// scene-paint cost (the "tile_paint 76ms" confusion). On a SETTLED frame (nothing
/// scheduled → `run_frame` paints 0 tiles) with the probe on, `tile_paint_us` must
/// be ~0 and the probe's cost must show up in `phantom_us`.
#[test]
fn phantom_probe_cost_is_attributed_to_phantom_not_tile_paint() {
    let Some(mut state) = fresh_state() else {
        eprintln!("phantom-attribution: no system-default Metal device — skipping");
        return;
    };
    let mask = SECTION_BIT_FILLS;
    let mut scene = bulk_header(3);
    write_upsert(&mut scene, &core_bytes(1, 0, KIND_RECT, 100.0, 100.0, 180.0, 180.0, mask), &fills_section(RED));
    write_upsert(&mut scene, &core_bytes(2, 0, KIND_RECT, 540.0, 200.0, 180.0, 180.0, mask), &fills_section(BLUE));
    write_upsert(&mut scene, &core_bytes(3, 0, KIND_RECT, 300.0, 560.0, 180.0, 180.0, mask), &fills_section(GREEN));
    state.apply_deltas(&scene);
    state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    render(&mut state);
    render(&mut state);

    // Enable the probe; settle so `run_frame` schedules nothing (paints 0 tiles).
    state.set_phantom_check(true);
    render(&mut state);
    render(&mut state);

    let m = frame_metrics();
    assert_eq!(m.phantom_checked, 1, "the probe must run on the settled frame");
    assert!(
        m.phantom_us > 0,
        "the probe's cost must be recorded in phantom_us; got {}",
        m.phantom_us
    );
    assert!(
        m.phantom_us > m.tile_paint_us,
        "on a settled frame the probe (re-bake all + read-back) dominates and must NOT be folded \
         into tile_paint; got tile_paint={} phantom={}",
        m.tile_paint_us, m.phantom_us
    );
}

/// PAINT BREAKDOWN — the per-frame attribution that explains a tile-paint spike.
/// A deterministic scene (3 solid rects, each inside tile (0,0) so each is painted
/// exactly once) must populate the breakdown: rect=3, solid_fills=3, and every other
/// kind/op counter 0 (no gradients / strokes / text / images / shadows). Drives the
/// instrumentation at every draw site.
#[test]
fn paint_breakdown_counts_kinds_and_ops() {
    let Some(mut state) = fresh_state() else {
        eprintln!("paint-breakdown: no system-default Metal device — skipping");
        return;
    };
    let mask = SECTION_BIT_FILLS;
    let mut scene = bulk_header(3);
    write_upsert(&mut scene, &core_bytes(1, 0, KIND_RECT, 20.0, 20.0, 40.0, 40.0, mask), &fills_section(RED));
    write_upsert(&mut scene, &core_bytes(2, 0, KIND_RECT, 120.0, 120.0, 40.0, 40.0, mask), &fills_section(BLUE));
    write_upsert(&mut scene, &core_bytes(3, 0, KIND_RECT, 250.0, 250.0, 40.0, 40.0, mask), &fills_section(GREEN));
    state.apply_deltas(&scene);
    // 512² viewport → only tile (0,0) is visible; all three rects live inside it.
    state.set_viewport(0.0, 0.0, 1.0, 512.0, 512.0, 1.0);
    // ONE render bakes tile (0,0) (cold) → the breakdown reflects that bake. A second
    // render would re-use the cached tile (paints nothing → breakdown 0).
    render(&mut state);

    let p = frame_metrics().paint;
    assert_eq!(p.rect, 3, "3 rects painted into tile (0,0); got {}", p.rect);
    assert_eq!(p.solid_fills, 3, "3 solid fills drawn; got {}", p.solid_fills);
    assert_eq!(p.gradient_fills, 0, "no gradients; got {}", p.gradient_fills);
    assert_eq!(p.strokes, 0, "no strokes; got {}", p.strokes);
    assert_eq!(p.text, 0, "no text nodes; got {}", p.text);
    assert_eq!(p.glyph_runs, 0, "no glyph runs; got {}", p.glyph_runs);
    assert_eq!(p.ellipse, 0, "no ellipses; got {}", p.ellipse);
    assert_eq!(p.image, 0, "no images; got {}", p.image);
    assert_eq!(p.instance, 0, "no instances; got {}", p.instance);
    assert_eq!(p.drop_shadows, 0, "no drop shadows; got {}", p.drop_shadows);
}

/// MOTION LEAVES NO SMUDGE — the general "moving things never leaves a trail"
/// regression. Drives a multi-rect scene through a SEQUENCE of real motions (node
/// drag, node resize, viewport pan, a second drag, then commit) and after each one
/// SETTLES and asserts the phantom-pixel probe reads ZERO. The probe is the general
/// oracle — it re-bakes every visible synchronous tile and diffs it against the
/// resident texture — so this guards the WHOLE class of trail bugs across motion
/// types, not just the single `bake_tile_with_bleed` drag the fix targeted. A
/// future regression that re-introduces residue on ANY re-bake-in-place path fails
/// here. (Zoom is excluded: a mid-zoom stale-scale tile legitimately differs from a
/// crisp re-bake during the settle window — zoom correctness is covered by the
/// dedicated `continuous_zoom_*` tests above.)
#[test]
fn motion_leaves_no_phantom_smudge() {
    let Some(mut state) = fresh_state() else {
        eprintln!("motion-smudge: no system-default Metal device — skipping");
        return;
    };
    // Three rects spread across the viewport so a motion crosses several tiles.
    let mask = SECTION_BIT_FILLS;
    let mut scene = bulk_header(3);
    write_upsert(&mut scene, &core_bytes(1, 0, KIND_RECT, 100.0, 100.0, 180.0, 180.0, mask), &fills_section(RED));
    write_upsert(&mut scene, &core_bytes(2, 0, KIND_RECT, 540.0, 200.0, 180.0, 180.0, mask), &fills_section(BLUE));
    write_upsert(&mut scene, &core_bytes(3, 0, KIND_RECT, 300.0, 560.0, 180.0, 180.0, mask), &fills_section(GREEN));
    state.apply_deltas(&scene);
    state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    render(&mut state);
    render(&mut state);
    state.set_phantom_check(true);

    // Settle to rest (so the probe runs) and assert NO phantom content.
    let settle_assert = |state: &mut RenderState, label: &str| {
        for _ in 0..8 {
            render(state);
        }
        let m = frame_metrics();
        assert_eq!(m.phantom_checked, 1, "{label}: the phantom probe must run at rest");
        assert_eq!(
            m.phantom_pixels, 0,
            "{label}: motion left a smudge — {} phantom px (a tile shows content a clean \
             render wouldn't produce)",
            m.phantom_pixels
        );
    };

    settle_assert(&mut state, "static baseline");

    // (1) DRAG node 1 far across the viewport.
    state.set_modifier(1, 520.0, 360.0);
    settle_assert(&mut state, "after node drag");

    // (2) RESIZE node 2 (grow then the box shrinks elsewhere → vacated region must clear).
    state.set_modifier_box(2, 540.0, 200.0, 60.0, 60.0, 0.0, 0.0, false);
    settle_assert(&mut state, "after node resize");

    // (3) PAN the viewport (newly-visible tiles bake fresh; existing re-project).
    state.set_viewport(-360.0, -240.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    settle_assert(&mut state, "after pan");

    // (4) A SECOND drag (node 3) at the panned viewport.
    state.set_modifier(3, -260.0, -380.0);
    settle_assert(&mut state, "after second drag");

    // (5) COMMIT all gestures (overlays cleared → nodes snap to committed values,
    // every affected subtree re-bakes) — still no residue.
    state.clean_modifiers();
    settle_assert(&mut state, "after commit");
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

/// PAGE-SWITCH GHOST (#4). A BULK delta (page switch / document load) resets the
/// grid, tracked ids, pending schedule, snapshot pool, and text-layout cache — but
/// used NOT to reset the tile TEXTURE pool or `bake_factors`. So after switching pages
/// at the same zoom + dpr, the old page's cached tiles (same `(col,row)`, same bake
/// factor → the factor-only ghost-prune can't drop them) still blit under/over the new
/// page — worst case, switching to an EMPTY page shows the entire previous page. The
/// fix clears the texture pool on BULK (the remove-cached-tiles discipline).
#[test]
fn bulk_reset_does_not_ghost_the_previous_scene() {
    let Some(mut state) = fresh_state() else {
        eprintln!("bulk-ghost: no system-default Metal device — skipping");
        return;
    };
    // Page A: a RED rect filling the origin region; warm it into the tile cache.
    let mut a = bulk_header(1);
    write_upsert(
        &mut a,
        &core_bytes(1, 0, KIND_RECT, 0.0, 0.0, 400.0, 400.0, SECTION_BIT_FILLS),
        &fills_section(RED),
    );
    state.apply_deltas(&a);
    state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    render(&mut state);
    render(&mut state);
    let (ra, _, _, _) = pixel_at(&state.read_screen_rgba_for_test(), 100, 100);
    assert!(ra > 200, "precondition: page A is RED at (100,100); got r={ra}");

    // PAGE SWITCH (BULK reset): page B is EMPTY, at the SAME zoom + dpr (so the old
    // tiles share the current bake factor — the factor-only ghost-prune won't drop them).
    state.apply_deltas(&bulk_header(0));
    render(&mut state);
    render(&mut state);

    // The region where A's RED was must NOT ghost — page B is empty there.
    let (r, g, b, _) = pixel_at(&state.read_screen_rgba_for_test(), 100, 100);
    assert!(
        !(r > 200 && g < 80 && b < 80),
        "page-switch ghost: page A's RED ({r},{g},{b}) survived into the EMPTY page B at \
         (100,100). The BULK reset cleared the grid/index but not the tile TEXTURE pool, \
         so the old page's cached tile (same coord + bake factor) still blits."
    );
}

/// RETINA SETTLE FLASH (#7) — the ACCEPTANCE test for the coverage-aware retain fix.
///
/// On a surface with MORE visible tiles than the per-frame bake cap
/// (`MAX_TILE_BAKES_PER_FRAME = 48`), a zoom-settle advances `bake_scale` and the
/// visible tiles re-bake over several frames. The pool keys tiles by `(col,row)` ONLY
/// (the bake factor lives in a separate map), so re-baking a tile at the new factor
/// OVERWRITES it in place — the old-factor tile that was bridging a world region is
/// gone before the new-factor tile covering that region is baked; with >48 visible
/// tiles the farthest ones lag, so the corners USED TO flash blank for ~1 frame.
///
/// The fix (`start_settle_retile` → `retained_prev`): before the `bake_scale` bump,
/// snapshot the outgoing on-screen tiles (Skia COW, zero FBO allocs). `blit_visible`
/// draws them UNDER the fresh tiles (stretched by the same projection), and a
/// per-frame coverage-drain drops each once a current-factor tile covers its region.
/// So the corners keep showing the retained (stretched) tile through the settle —
/// never blank — then sharpen as the new-factor tiles land. One generation deep,
/// bounded, empty at rest (goldens unaffected). This is Chromium `cc`'s coverage
/// model without a `(col,row,factor)` re-key.
#[test]
fn retina_zoom_settle_never_flashes_edge_tiles() {
    // 4096² @ scale 1 dpr 1 → 8×8 = 64 visible tiles > the 48 bake cap, so a settle
    // re-bake spans >1 frame (the regime the flash needs; the 1024² surface can't).
    let Some(mut state) = fresh_state_sized(4096) else {
        eprintln!("retina-settle-flash: no system-default Metal device — skipping");
        return;
    };
    // A huge GREEN rect covering the whole viewport at any zoom — EVERY visible tile
    // has content, so a non-green screen pixel is unambiguously a coverage gap.
    let mask = SECTION_BIT_FILLS;
    let mut scene = bulk_header(1);
    write_upsert(
        &mut scene,
        &core_bytes(1, 0, KIND_RECT, 0.0, 0.0, 16000.0, 16000.0, mask),
        &fills_section(GREEN),
    );
    state.apply_deltas(&scene);

    // Warm fully at scale 1 — all 64 visible tiles baked at factor 1.
    state.set_viewport(0.0, 0.0, 1.0, 4096.0, 4096.0, 1.0);
    for _ in 0..20 {
        render(&mut state);
    }

    // ZOOM to scale 2 (a different ladder band → the settle advances `bake_scale`).
    // ONE viewport event, then drain. `blank_visible_tiles` can't see this (it is
    // recomputed only on a schedule REBUILD, but the settle carries `pending` across
    // the Partial frames), so the gap is a SCREEN-pixel event, sampled here.
    state.set_viewport(0.0, 0.0, 2.0, 4096.0, 4096.0, 1.0);

    let is_green = |px: (u8, u8, u8, u8)| px.1 > 150 && px.0 < 120 && px.2 < 120;
    let probes = [(40, 40), (4050, 40), (40, 4050), (4050, 4050), (2048, 2048)];
    let mut flash_frames = 0;
    for _ in 0..12 {
        render(&mut state);
        let buf = state.read_screen_rgba_for_test();
        if buf.is_empty() {
            continue;
        }
        let bg = probes
            .iter()
            .filter(|&&(x, y)| !is_green(pixel_at_sized(&buf, 4096, x, y)))
            .count();
        if bg > 0 {
            flash_frames += 1;
        }
    }
    assert_eq!(
        flash_frames, 0,
        "retina settle flash: {flash_frames} settle frame(s) showed a non-GREEN corner \
         over the full-viewport GREEN rect. A new-factor re-bake OVERWRITES the (col,row) \
         bridge tile and moves its world coverage; the >48 cap leaves the farthest tiles \
         un-baked → the corner blanks for a frame (needs tile-factor coexistence / #28)."
    );
}

/// BACK-TO-BACK SETTLES — a zoom that settles again before the previous settle
/// finished re-baking (a mouse wheel lands a notch every ~50 ms, and each notch
/// settles) must keep showing what the OLDER generations covered. Keeping only the
/// newest retained generation threw that coverage away: the second settle replaced
/// a fully baked under-layer with the few tiles the first re-bake had reached, and
/// the rest of the screen showed the page background.
#[test]
fn back_to_back_zoom_settles_never_blank_the_screen() {
    let Some(mut state) = fresh_state_sized(4096) else {
        eprintln!("back-to-back-settles: no system-default Metal device — skipping");
        return;
    };
    let mask = SECTION_BIT_FILLS;
    let mut scene = bulk_header(1);
    write_upsert(
        &mut scene,
        &core_bytes(1, 0, KIND_RECT, 0.0, 0.0, 16000.0, 16000.0, mask),
        &fills_section(GREEN),
    );
    state.apply_deltas(&scene);
    state.set_viewport(0.0, 0.0, 1.0, 4096.0, 4096.0, 1.0);
    for _ in 0..20 {
        render(&mut state);
    }

    // A starved frame paints at most one batch, so no settle can finish its
    // re-bake before the next one starts.
    let starved = |state: &mut RenderState| {
        let clock = InstantClock {
            start: Instant::now(),
        };
        state.render(0.0, &clock);
    };
    let is_green = |px: (u8, u8, u8, u8)| px.1 > 150 && px.0 < 120 && px.2 < 120;
    let probes = [
        (40, 40),
        (4050, 40),
        (40, 4050),
        (4050, 4050),
        (2048, 2048),
        (1000, 3000),
    ];
    let mut blank_frames = 0;
    for scale in [1.25_f32, 1.6, 2.0, 2.5] {
        state.set_viewport(0.0, 0.0, scale, 4096.0, 4096.0, 1.0);
        for _ in 0..4 {
            starved(&mut state);
            let buf = state.read_screen_rgba_for_test();
            if buf.is_empty() {
                continue;
            }
            if probes
                .iter()
                .any(|&(x, y)| !is_green(pixel_at_sized(&buf, 4096, x, y)))
            {
                blank_frames += 1;
            }
            assert_eq!(
                frame_metrics().blank_visible_tiles,
                0,
                "a visible tile was reported blank at scale {scale} while the retained \
                 generations still cover it"
            );
        }
    }
    assert_eq!(
        blank_frames, 0,
        "{blank_frames} frame(s) showed the page background through back-to-back zoom \
         settles: an older retained generation was discarded while it was still the \
         only thing covering part of the screen"
    );
}
