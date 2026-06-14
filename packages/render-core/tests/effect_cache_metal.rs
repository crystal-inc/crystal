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
use render_core::render::{Clock, RenderState, Viewport};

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

    // (a) COLD FRAME: bakes the 3 cacheable rect leaves (1,2,3). The frame (4) is a
    // container (not cached), the oversized rect (5) is over the cap (not cached).
    render_once(&mut state);
    let cold = frame_metrics();
    assert_eq!(
        cold.effect_rebakes, 3,
        "cold frame bakes exactly the 3 cacheable leaves (frame + oversized excluded), got {}",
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
