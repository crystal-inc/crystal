//! Effect-leaf snapshot cache integration test (phase 8d.1). Drives a real
//! `RenderState` over an offscreen Metal surface with a hand-built effects scene
//! and asserts the cache's behavior END-TO-END (the unit tests cover the pool +
//! bake/blit in isolation; this proves the wiring through `render`):
//!
//!   (a) COLD FRAME BAKES — the first render of a shadowed-leaf scene bakes each
//!       eligible leaf once: `effect_rebakes == leaf_count` and `snapshot_est > 0`.
//!   (b) WARM IDLE IS A HIT — a second identical render re-bakes NOTHING
//!       (`effect_rebakes == 0`): every leaf is a cache hit, blitted not rebuilt.
//!       This is the effects-2k win (re-bakes drop to ~0 after the warm frame).
//!   (c) CONTAINER NOT CACHED — a shadowed FRAME contributes no snapshot (caching
//!       a container would freeze its live child into the texture).
//!   (d) OVER-4096² FALLS BACK — a leaf whose padded box exceeds the cap at the
//!       current step is NOT cached (it paints live).
//!   (e) CONTENT CHANGE RE-BAKES — an incremental delta touching a cached leaf
//!       drops its snapshot, so the next render re-bakes exactly it.
//!   (f) GPU PIXEL EQUALITY — the cached bake→blit path (through the real
//!       `gpu::surfaces::render_target` + `image_snapshot` GPU round-trip) is
//!       pixel-equal (tight tolerance) to the SAME leaf painted through the LIVE
//!       effect filter chain. Proves the GPU blit (premultiply, sampling) matches
//!       the live filter — the round-trip the raster unit tests can't see.
//!
//! Skipped (logged, not failed) on a headless box with no system-default Metal
//! device, exactly like the golden/bench/eviction native tests.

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
    BLEND_NORMAL, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION, EFFECT_DROP_SHADOW,
    HEADER_FLAG_BULK, KIND_FRAME, KIND_RECT, OFFSET_BLENDMODE, OFFSET_FLAGS, OFFSET_H, OFFSET_ID,
    OFFSET_KIND, OFFSET_OPACITY, OFFSET_PARENT, OFFSET_SECTIONMASK, OFFSET_W, OFFSET_X, OFFSET_Y,
    OP_UPSERT, PAINT_SOLID, SECTION_BIT_EFFECTS, SECTION_BIT_FILLS, UPSERT_CORE_SIZE,
};
use render_core::metrics::frame_metrics;
use render_core::render::{Clock, RenderState, Viewport, MAX_SNAPSHOT_BAKES_PER_FRAME};

/// Offscreen surface size (device px). Large enough to hold all the test leaves at
/// the origin so they're all visible (the bake gate is visible-only).
const SURFACE: i32 = 1024;

struct InstantClock {
    start: Instant,
}
impl Clock for InstantClock {
    fn now_ms(&self) -> f64 {
        self.start.elapsed().as_secs_f64() * 1000.0
    }
}

/// The 64-byte CORE block for one node.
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

/// One FILL item with a solid paint (8 B header + 5 B paint), count-prefixed.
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

/// One EFFECT item (24 B), count-prefixed: a visible drop shadow.
fn effects_section(rgba: u32, offset: (f32, f32), radius: f32, spread: f32) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&1u16.to_le_bytes()); // count
    b.push(EFFECT_DROP_SHADOW);
    b.push(1); // visible
    b.extend_from_slice(&[0u8; 2]); // pad
    b.extend_from_slice(&rgba.to_le_bytes());
    b.extend_from_slice(&offset.0.to_le_bytes());
    b.extend_from_slice(&offset.1.to_le_bytes());
    b.extend_from_slice(&radius.to_le_bytes());
    b.extend_from_slice(&spread.to_le_bytes());
    b
}

/// Append one UPSERT record (tag + CORE + sections) to `buf`.
fn write_upsert(buf: &mut Vec<u8>, core: &[u8], sections: &[u8]) {
    buf.push(OP_UPSERT);
    buf.extend_from_slice(&[0u8; 3]); // pad
    buf.extend_from_slice(&((UPSERT_CORE_SIZE + sections.len()) as u32).to_le_bytes());
    buf.extend_from_slice(core);
    buf.extend_from_slice(sections);
}

/// Start a BULK delta header for `count` records.
fn bulk_header(count: u32) -> Vec<u8> {
    let mut buf = Vec::new();
    buf.extend_from_slice(&DELTA_MAGIC_BYTES);
    buf.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    buf.extend_from_slice(&count.to_le_bytes());
    buf.extend_from_slice(&HEADER_FLAG_BULK.to_le_bytes());
    buf
}

const SHADOW: u32 = 0x000000FF;
const RED: u32 = 0xFF0000FF;
const BLUE: u32 = 0x0000FFFF;

/// The scene: 3 shadowed RECT leaves (cacheable) + 1 shadowed FRAME (container,
/// never cached) + 1 OVERSIZED shadowed rect (over the 4096² cap at step 1, falls
/// back to live). All at the origin so they're visible in the 1024² viewport.
fn effects_scene() -> Vec<u8> {
    let fills_and_effects = |fill: u32| {
        let mut s = fills_section(fill);
        s.extend_from_slice(&effects_section(SHADOW, (0.0, 4.0), 8.0, 0.0));
        s
    };
    let mask = SECTION_BIT_FILLS | SECTION_BIT_EFFECTS;

    let mut buf = bulk_header(5);
    // 3 cacheable shadowed rect leaves.
    write_upsert(&mut buf, &core_bytes(1, 0, KIND_RECT, 20.0, 20.0, 100.0, 100.0, mask), &fills_and_effects(RED));
    write_upsert(&mut buf, &core_bytes(2, 0, KIND_RECT, 200.0, 20.0, 100.0, 100.0, mask), &fills_and_effects(BLUE));
    write_upsert(&mut buf, &core_bytes(3, 0, KIND_RECT, 20.0, 200.0, 120.0, 80.0, mask), &fills_and_effects(RED));
    // A shadowed FRAME — a container, never cached.
    write_upsert(&mut buf, &core_bytes(4, 0, KIND_FRAME, 400.0, 20.0, 100.0, 100.0, mask), &fills_and_effects(BLUE));
    // An OVERSIZED shadowed rect: 5000×100 → padded ≈ 5016 > 4096 at step 1 → falls
    // back to the live filter (not cached).
    write_upsert(&mut buf, &core_bytes(5, 0, KIND_RECT, 20.0, 400.0, 5000.0, 100.0, mask), &fills_and_effects(RED));
    buf
}

/// An INCREMENTAL delta that re-upserts leaf 1 with a different fill (a content
/// change) — drops its cached snapshot so the next render re-bakes it.
fn touch_leaf_1() -> Vec<u8> {
    let mut buf = Vec::new();
    buf.extend_from_slice(&DELTA_MAGIC_BYTES);
    buf.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    buf.extend_from_slice(&1u32.to_le_bytes()); // 1 record
    buf.extend_from_slice(&0u16.to_le_bytes()); // NOT bulk (incremental)
    let mut sections = fills_section(BLUE); // changed fill
    sections.extend_from_slice(&effects_section(SHADOW, (0.0, 4.0), 8.0, 0.0));
    let mask = SECTION_BIT_FILLS | SECTION_BIT_EFFECTS;
    write_upsert(
        &mut buf,
        &core_bytes(1, 0, KIND_RECT, 20.0, 20.0, 100.0, 100.0, mask),
        &sections,
    );
    buf
}

/// A BULK scene of two RECT leaves with FILLS ONLY — no effects. The pool's
/// `effect_node_count` stays 0, so `bake_effect_leaves` must short-circuit
/// (zero re-bakes) without scanning the pool.
fn no_effect_scene() -> Vec<u8> {
    let mask = SECTION_BIT_FILLS;
    let mut buf = bulk_header(2);
    write_upsert(&mut buf, &core_bytes(1, 0, KIND_RECT, 20.0, 20.0, 100.0, 100.0, mask), &fills_section(RED));
    write_upsert(&mut buf, &core_bytes(2, 0, KIND_RECT, 200.0, 20.0, 100.0, 100.0, mask), &fills_section(BLUE));
    buf
}

/// An INCREMENTAL delta that ADDS a third shadowed RECT leaf to the no-effect
/// scene — flips `effect_node_count` from 0 to 1, so the next render's
/// short-circuit must NO LONGER fire and the new leaf bakes.
fn add_shadowed_leaf() -> Vec<u8> {
    let mut buf = Vec::new();
    buf.extend_from_slice(&DELTA_MAGIC_BYTES);
    buf.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    buf.extend_from_slice(&1u32.to_le_bytes()); // 1 record
    buf.extend_from_slice(&0u16.to_le_bytes()); // incremental
    let mut sections = fills_section(RED);
    sections.extend_from_slice(&effects_section(SHADOW, (0.0, 4.0), 8.0, 0.0));
    let mask = SECTION_BIT_FILLS | SECTION_BIT_EFFECTS;
    write_upsert(&mut buf, &core_bytes(3, 0, KIND_RECT, 20.0, 200.0, 100.0, 100.0, mask), &sections);
    buf
}

/// A single cacheable shadowed RECT leaf at (200,200) 160×120 — one node, so a
/// full-screen read-back is JUST this leaf + its shadow over the clear color. Used
/// by the GPU pixel-equality test (cached blit vs live filter).
fn single_leaf_scene() -> Vec<u8> {
    let mut s = fills_section(RED);
    s.extend_from_slice(&effects_section(SHADOW, (8.0, 8.0), 12.0, 0.0));
    let mask = SECTION_BIT_FILLS | SECTION_BIT_EFFECTS;
    let mut buf = bulk_header(1);
    write_upsert(&mut buf, &core_bytes(1, 0, KIND_RECT, 200.0, 200.0, 160.0, 120.0, mask), &s);
    buf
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

fn render_once(state: &mut RenderState) {
    // Keep the viewport fixed (no zoom) so the snapshot step never crosses — a
    // re-bake then means content change only, isolating the cache-hit assertion.
    state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    let clock = InstantClock { start: Instant::now() };
    state.render(1000.0, &clock); // generous budget so the frame is Full
}

/// Channel-by-channel image closeness over two raw unpremultiplied RGBA8888
/// buffers (the `read_screen_rgba_for_test` shape) — the SAME comparison
/// `render_core::testing::assert_image_close` runs, but on the already-decoded GPU
/// read-back rather than on PNG bytes (both screens are real GPU surfaces; this
/// skips the redundant PNG encode/decode round-trip). Fails if more than `max_frac`
/// of all RGBA channels differ by more than `tol` (absolute 0..=255).
fn assert_rgba_close(actual: &[u8], expected: &[u8], tol: u8, max_frac: f64) {
    assert_eq!(actual.len(), expected.len(), "rgba buffers differ in length");
    assert!(!actual.is_empty(), "empty rgba read-back (degenerate surface)");
    let diff = actual
        .iter()
        .zip(expected.iter())
        .filter(|(a, e)| a.abs_diff(**e) > tol)
        .count();
    let frac = diff as f64 / actual.len() as f64;
    assert!(
        frac <= max_frac,
        "cached blit vs live filter differ: {frac:.5} of channels exceed tol {tol} (max {max_frac:.5})"
    );
}

#[test]
fn effect_leaf_cache_hits_after_the_warm_frame() {
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("effect_leaf_cache: no system-default Metal device — skipping");
        return;
    };
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: SURFACE as f32,
        surface_h: SURFACE as f32,
        ..Viewport::default()
    };
    // Roomy cap so the snapshots are never evicted — this test isolates the
    // hit/bake behavior, not eviction.
    let mut state = RenderState::with_budget(ctx, screen, viewport, VramBudget::desktop());
    state.apply_deltas(&effects_scene());

    // (a) COLD FRAME: bakes the 4 cacheable shapes — the 3 rect leaves (1,2,3) plus
    // the CHILDLESS frame (4), which now caches as a whole-shape effect snapshot
    // (Stage 3a: a childless container has no live descendants to freeze, so its
    // effect bakes once instead of per-tile). The oversized rect (5) is over the cap.
    render_once(&mut state);
    let cold = frame_metrics();
    assert_eq!(
        cold.effect_rebakes, 4,
        "cold frame bakes the 4 cacheable shapes (3 rect leaves + childless frame; oversized excluded), got {}",
        cold.effect_rebakes
    );
    let snap_after_cold = state.vram_report().snapshot_est;
    assert!(snap_after_cold > 0, "cached snapshots occupy VRAM after the cold frame");

    // (b) WARM IDLE: identical render → every cacheable leaf is a HIT, nothing
    // re-bakes (the effects-2k win — re-bakes drop to 0 after the warm frame).
    render_once(&mut state);
    let warm = frame_metrics();
    assert_eq!(
        warm.effect_rebakes, 0,
        "warm idle frame re-bakes nothing — every leaf is a cache hit, got {}",
        warm.effect_rebakes
    );
    // The cached snapshots are still resident (no churn).
    assert_eq!(
        state.vram_report().snapshot_est,
        snap_after_cold,
        "warm frame holds the same cached snapshots (no re-bake churn)"
    );

    // (e) CONTENT CHANGE: touch leaf 1 → its snapshot is invalidated → the next
    // render re-bakes EXACTLY it (the other two stay hits).
    state.apply_deltas(&touch_leaf_1());
    render_once(&mut state);
    let after_touch = frame_metrics();
    assert_eq!(
        after_touch.effect_rebakes, 1,
        "a content change re-bakes exactly the touched leaf, got {}",
        after_touch.effect_rebakes
    );

    // And the frame after the touch is fully warm again.
    render_once(&mut state);
    assert_eq!(
        frame_metrics().effect_rebakes,
        0,
        "the frame after the content-change re-bake is a full cache hit again"
    );
}

#[test]
fn effect_prepass_short_circuits_without_effect_nodes_then_fires_when_one_appears() {
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("effect_prepass_short_circuit: no system-default Metal device — skipping");
        return;
    };
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: SURFACE as f32,
        surface_h: SURFACE as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::with_budget(ctx, screen, viewport, VramBudget::desktop());

    // (a) NO-EFFECT SCENE: the per-kind short-circuit fires — `effect_node_count`
    // is 0, so `bake_effect_leaves` returns before scanning the pool. Zero re-bakes,
    // no snapshots in VRAM.
    state.apply_deltas(&no_effect_scene());
    render_once(&mut state);
    assert_eq!(
        frame_metrics().effect_rebakes,
        0,
        "an effect-free scene bakes nothing (the pre-pass short-circuits)"
    );
    assert_eq!(
        state.vram_report().snapshot_est,
        0,
        "no effect snapshots are baked for an effect-free scene"
    );

    // (b) ADD A SHADOWED LEAF: the short-circuit must NO LONGER fire — the kind is
    // now present, so the pre-pass runs and bakes exactly the new leaf. This proves
    // the count gate doesn't permanently disable the pre-pass.
    state.apply_deltas(&add_shadowed_leaf());
    render_once(&mut state);
    assert_eq!(
        frame_metrics().effect_rebakes,
        1,
        "once an effect node appears the pre-pass fires and bakes it (no false skip)"
    );
    assert!(
        state.vram_report().snapshot_est > 0,
        "the newly-baked snapshot occupies VRAM"
    );
}

#[test]
fn cached_effect_leaf_blit_is_pixel_equal_to_the_live_filter() {
    // GPU PIXEL EQUALITY (8d.1, #1 I1). Two render states paint the SAME single
    // shadowed leaf at the SAME viewport, one via the CACHED bake→blit path (through
    // the real `gpu::surfaces::render_target` + `image_snapshot` round-trip) and one
    // via the LIVE effect filter chain. A zero-translation gesture overlay on the
    // leaf makes `should_cache_effect_leaf` return false (an active gesture falls
    // back to live), so the LIVE state paints the filter directly WITHOUT moving the
    // node a single pixel — the geometry is byte-identical, only the path differs.
    // The two GPU read-backs must be pixel-equal at a tight tolerance, proving the
    // cached blit's premultiply + sampling reproduce the live filter.
    let Some((ctx_c, screen_c)) = make_metal() else {
        eprintln!("cached_effect_leaf_pixel_equality: no system-default Metal device — skipping");
        return;
    };
    let Some((ctx_l, screen_l)) = make_metal() else {
        eprintln!("cached_effect_leaf_pixel_equality: no system-default Metal device — skipping");
        return;
    };

    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: SURFACE as f32,
        surface_h: SURFACE as f32,
        ..Viewport::default()
    };

    // CACHED state: render the leaf normally — the pre-pass bakes its snapshot and
    // the paint walk blits it. A roomy cap so it's never evicted.
    let mut cached = RenderState::with_budget(ctx_c, screen_c, viewport, VramBudget::desktop());
    cached.apply_deltas(&single_leaf_scene());
    render_once(&mut cached);
    // Sanity: the cached path actually baked (so we're truly comparing a blit).
    assert!(
        cached.vram_report().snapshot_est > 0,
        "the cached render baked the effect-leaf snapshot (so the screen shows a blit)"
    );
    let cached_px = cached.read_screen_rgba_for_test();

    // LIVE state: a zero-translation overlay on the leaf forces the live filter path
    // (active gesture → not cacheable), leaving its position untouched.
    let mut live = RenderState::with_budget(ctx_l, screen_l, viewport, VramBudget::desktop());
    live.apply_deltas(&single_leaf_scene());
    live.set_modifier(1, 0.0, 0.0);
    render_once(&mut live);
    // Sanity: the live path baked NOTHING (the leaf was painted through the filter).
    assert_eq!(
        live.vram_report().snapshot_est,
        0,
        "the gesturing leaf took the LIVE filter path (no snapshot baked)"
    );
    let live_px = live.read_screen_rgba_for_test();

    // Tight tolerance: the blit and the live filter rasterize the SAME pixels; a few
    // channels at the soft shadow's anti-aliased edge may differ by ≤2 (GPU
    // resampling), so allow a small fraction past tol 2.
    assert_rgba_close(&cached_px, &live_px, 2, 0.01);
}

/// A BULK scene of `count` small shadowed RECT leaves packed in a dense grid so a
/// large fraction is VISIBLE at once at any working zoom — the heavy-effects field
/// that, on a zoom SETTLE, used to re-bake EVERY visible leaf in one frame (the
/// 600 ms continuous-zoom stutter BUG#5 follow-up targets). `count` is chosen well
/// above `MAX_SNAPSHOT_BAKES_PER_FRAME` so the per-frame bake budget MUST kick in.
fn many_shadowed_leaves(count: u32) -> Vec<u8> {
    let mut fills_and_effects = |fill: u32| {
        let mut s = fills_section(fill);
        s.extend_from_slice(&effects_section(SHADOW, (0.0, 4.0), 8.0, 0.0));
        s
    };
    let mask = SECTION_BIT_FILLS | SECTION_BIT_EFFECTS;
    let cols = 16u32;
    let pitch = 40.0f32; // tight: 16×~10 grid fits the 1024² viewport at scale ~1
    let mut buf = bulk_header(count);
    for i in 0..count {
        let x = (i % cols) as f32 * pitch;
        let y = (i / cols) as f32 * pitch;
        let fill = if i % 2 == 0 { RED } else { BLUE };
        write_upsert(
            &mut buf,
            &core_bytes(i + 1, 0, KIND_RECT, x, y, 30.0, 30.0, mask),
            &fills_and_effects(fill),
        );
    }
    buf
}

/// Drive one frame at an explicit viewport, returning the per-frame metrics. The
/// budget is the REAL 16 ms frame budget (not the generous 1000 ms `render_once`),
/// so the bake budget + paint timeslice are both live.
fn render_at(state: &mut RenderState, scale: f32) -> render_core::metrics::FrameMetrics {
    state.set_viewport(0.0, 0.0, scale, SURFACE as f32, SURFACE as f32, 1.0);
    let clock = InstantClock { start: Instant::now() };
    state.render(16.0, &clock);
    frame_metrics()
}

#[test]
fn settle_bake_storm_is_capped_per_frame_and_drains_over_frames() {
    // BUG#5 follow-up (continuous-zoom stutter). A heavy shadow field, zoomed
    // continuously then settled, must NEVER bake more than MAX_SNAPSHOT_BAKES_PER_FRAME
    // effect-leaf snapshots in a single frame — the deferred bakes spread across
    // subsequent frames instead of stalling one (the 600 ms storm). And the cache
    // MUST still fully populate: after enough settled frames every visible leaf is
    // baked (re-bakes drop to 0), proving the budget defers rather than drops work.
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("settle_bake_storm_cap: no system-default Metal device — skipping");
        return;
    };
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: SURFACE as f32,
        surface_h: SURFACE as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::with_budget(ctx, screen, viewport, VramBudget::desktop());

    // ~150 shadowed leaves — well over the 64/frame budget, so a single-frame bake of
    // all of them would be the storm. All visible in the 1024² viewport at scale ~1.
    const LEAVES: u32 = 150;
    state.apply_deltas(&many_shadowed_leaves(LEAVES));

    // Warm cold idle at scale 1 (the first frame is allowed to bake — it caps at the
    // budget too). Then a CONTINUOUS zoom sweep (scale moving each frame → the
    // mid-sweep skip defers ALL bakes), then a SETTLE (scale held → the deferred
    // bakes resume, capped per frame). We assert the cap across EVERY frame.
    let mut max_bakes_one_frame = 0u32;

    // Cold + a short zoom-in sweep: every frame's bakes must stay within budget.
    for f in 0..6 {
        // Cold frame at 1.0, then move the scale a little each frame (a sweep).
        let scale = 1.0 * 1.12f32.powi(f);
        let m = render_at(&mut state, scale);
        max_bakes_one_frame = max_bakes_one_frame.max(m.effect_rebakes);
    }

    // SETTLE: hold the scale stable for many frames so the deferred bakes drain. Each
    // frame stays within budget; by the end the cache is fully populated (0 re-bakes).
    let settle_scale = 1.0 * 1.12f32.powi(5);
    let mut last_rebakes = u32::MAX;
    for _ in 0..40 {
        let m = render_at(&mut state, settle_scale);
        max_bakes_one_frame = max_bakes_one_frame.max(m.effect_rebakes);
        last_rebakes = m.effect_rebakes;
    }

    assert!(
        max_bakes_one_frame <= MAX_SNAPSHOT_BAKES_PER_FRAME,
        "no single frame may exceed the per-frame bake budget: peak {max_bakes_one_frame} > cap {MAX_SNAPSHOT_BAKES_PER_FRAME}"
    );
    assert!(
        max_bakes_one_frame > 0,
        "the scene IS effect-heavy — some frame must have baked (sanity)"
    );
    assert_eq!(
        last_rebakes, 0,
        "after the settle drains, the cache is fully populated — a warm frame re-bakes nothing (deferred, not dropped)"
    );
}

/// PER-PASS FRAME TIMING (dev-tools profiler foundation). The cold frame on the
/// effects scene BAKES effect leaves, so `effect_bake_us` must be nonzero; a
/// subsequent pure-PAN frame (no zoom, nothing new scheduled, every leaf cached)
/// re-bakes nothing, so its `effect_bake_us` is ~0 — but the screen is still
/// recomposed, so `blit_visible_us` is nonzero. And `total_frame_us` must be ≈ the
/// sum of the per-pass µs (within a slop for the unattributed glue between passes,
/// plus the post-paint eviction not folded into any pass). The timings come from
/// the REAL monotonic clock (`metrics::now`), NOT the injected `InstantClock`.
#[test]
fn per_pass_timing_attributes_work_to_the_right_pass() {
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("per_pass_timing: no system-default Metal device — skipping");
        return;
    };
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: SURFACE as f32,
        surface_h: SURFACE as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::with_budget(ctx, screen, viewport, VramBudget::desktop());
    state.apply_deltas(&effects_scene());

    // (a) COLD FRAME: bakes the 3 cacheable effect leaves → effect_bake_us > 0.
    render_once(&mut state);
    let cold = frame_metrics();
    assert!(
        cold.effect_bake_us > 0,
        "a cold frame that bakes effect leaves must register nonzero effect_bake_us, got {}",
        cold.effect_bake_us
    );
    assert!(
        cold.total_frame_us > 0,
        "the whole render() must register nonzero total_frame_us, got {}",
        cold.total_frame_us
    );

    // (b) PURE PAN: pan the viewport (no zoom — bake space unchanged, every leaf
    // cached). The pre-pass re-bakes nothing → effect_bake_us ~0, but the screen
    // is recomposed every frame → blit_visible_us > 0.
    state.set_viewport(50.0, 50.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    let clock = InstantClock { start: Instant::now() };
    state.render(1000.0, &clock);
    let pan = frame_metrics();
    assert_eq!(
        pan.effect_rebakes, 0,
        "sanity: the pan frame must not re-bake any effect leaf (all cached)"
    );
    // The pre-pass still SCANS the pool on a warm frame (the cache-hit path costs a
    // few µs), so this isn't strictly 0 — but with no actual bake it must be a small
    // fraction of the cold frame's bake time, proving the bake work was attributed
    // to the cold frame, not leaked into the warm one.
    assert!(
        pan.effect_bake_us < cold.effect_bake_us,
        "a pan frame that bakes no effect leaf must spend far less in the effect-bake pass than the cold frame (cold {} µs, pan {} µs)",
        cold.effect_bake_us,
        pan.effect_bake_us
    );
    assert!(
        pan.blit_visible_us > 0,
        "every frame recomposes the screen → blit_visible_us must be nonzero, got {}",
        pan.blit_visible_us
    );

    // (c) TOTAL ≈ Σ passes. The sum of the timed passes must be within the total
    // (a pass can never out-measure the whole) and the total must not wildly
    // exceed the sum (the unattributed glue + eviction is small). We assert the
    // sum is a healthy fraction of the total — never more than the total (clamped
    // by construction) and at least half of it (the passes ARE the frame's work).
    let sum = cold.reindex_us
        + cold.decode_us
        + cold.instance_snapshot_us
        + cold.text_layout_us
        + cold.effect_bake_us
        + cold.tile_paint_us
        + cold.blit_visible_us
        + cold.blit_backdrop_us
        + cold.blit_chrome_us
        + cold.flush_submit_us;
    assert!(
        sum <= cold.total_frame_us,
        "Σ per-pass µs ({sum}) must not exceed the total ({}) — a pass can't out-time the whole frame",
        cold.total_frame_us
    );
    // The passes account for the bulk of the frame; allow generous slop for the
    // glue + post-paint eviction (and timer granularity on a fast frame).
    assert!(
        sum * 2 >= cold.total_frame_us,
        "Σ per-pass µs ({sum}) should account for the bulk of the total ({}) — too much unattributed time",
        cold.total_frame_us
    );
}
