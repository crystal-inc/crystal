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
    BLEND_NORMAL, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION, EFFECT_BLUR,
    EFFECT_DROP_SHADOW, EFFECT_INNER_SHADOW, HEADER_FLAG_BULK, KIND_FRAME, KIND_RECT,
    OFFSET_BLENDMODE, OFFSET_FLAGS, OFFSET_H, OFFSET_ID, OFFSET_KIND, OFFSET_OPACITY,
    OFFSET_PARENT, OFFSET_SECTIONMASK, OFFSET_W, OFFSET_X, OFFSET_Y, OP_UPSERT, PAINT_SOLID,
    SECTION_BIT_EFFECTS, SECTION_BIT_FILLS, UPSERT_CORE_SIZE,
};
use render_core::metrics::frame_metrics;
use render_core::render::{Clock, FrameType, RenderState, Viewport, MAX_TILE_BAKES_PER_FRAME};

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

/// The schema-generated CORE block for one node.
#[allow(clippy::too_many_arguments)]
fn core_bytes(
    id: u32,
    parent: u32,
    kind: u8,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    mask: u16,
) -> Vec<u8> {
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
    effects_section_kind(EFFECT_DROP_SHADOW, rgba, offset, radius, spread)
}

/// One EFFECT item (24 B) of an arbitrary `kind`, count-prefixed.
fn effects_section_kind(
    kind: u8,
    rgba: u32,
    offset: (f32, f32),
    radius: f32,
    spread: f32,
) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&1u16.to_le_bytes()); // count
    b.push(kind);
    b.push(1); // visible
    b.push(BLEND_NORMAL); // blendMode @2 (the wire writer maps absent → Normal; 0 = PassThrough is an illegal fill/stroke/effect blend)
    b.push(0); // _pad @3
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
    write_upsert(
        &mut buf,
        &core_bytes(1, 0, KIND_RECT, 20.0, 20.0, 100.0, 100.0, mask),
        &fills_and_effects(RED),
    );
    write_upsert(
        &mut buf,
        &core_bytes(2, 0, KIND_RECT, 200.0, 20.0, 100.0, 100.0, mask),
        &fills_and_effects(BLUE),
    );
    write_upsert(
        &mut buf,
        &core_bytes(3, 0, KIND_RECT, 20.0, 200.0, 120.0, 80.0, mask),
        &fills_and_effects(RED),
    );
    // A shadowed FRAME — a container, never cached.
    write_upsert(
        &mut buf,
        &core_bytes(4, 0, KIND_FRAME, 400.0, 20.0, 100.0, 100.0, mask),
        &fills_and_effects(BLUE),
    );
    // An OVERSIZED shadowed rect: 5000×100 → padded ≈ 5016 > 4096 at step 1 → falls
    // back to the live filter (not cached).
    write_upsert(
        &mut buf,
        &core_bytes(5, 0, KIND_RECT, 20.0, 400.0, 5000.0, 100.0, mask),
        &fills_and_effects(RED),
    );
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
    let image_info = ImageInfo::new(
        (SURFACE, SURFACE),
        ColorType::RGBA8888,
        AlphaType::Premul,
        None,
    );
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
    let clock = InstantClock {
        start: Instant::now(),
    };
    state.render(1000.0, &clock); // generous budget so the frame is Full
}

#[test]
fn warm_idle_frame_rebuilds_no_effect_chains() {
    // BAKE-TOGETHER (audit BLOK 4 / P4): effects paint INTO tiles, so the tile
    // cache holds the FINAL pixels. The cold frame builds the live filter chains
    // (effect_rebakes > 0, once per touched tile); a warm IDLE frame re-rasters
    // nothing and therefore rebuilds NO chains — the static-view-is-free
    // guarantee the per-leaf snapshot cache used to provide, now held by the
    // tile cache alone.
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("warm_idle_no_chains: no system-default Metal device — skipping");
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
    render_core::testing::configure_test_background(&mut state);
    state.apply_deltas(&effects_scene());

    // Cold frames: drain to Full — the shadowed leaves' chains are built here.
    let mut cold_chains = 0u32;
    for _ in 0..8 {
        render_once(&mut state);
        cold_chains += frame_metrics().effect_rebakes;
    }
    assert!(
        cold_chains > 0,
        "the cold bake of a shadowed scene must build effect chains, got 0"
    );

    // Warm idle: nothing changed → no tile re-rasters → no chain rebuilds.
    for _ in 0..3 {
        render_once(&mut state);
        let m = frame_metrics();
        assert_eq!(
            m.effect_rebakes, 0,
            "a warm idle frame must rebuild no effect chains (tile cache holds the final pixels)"
        );
        assert_eq!(
            m.tiles_rerastered, 0,
            "a warm idle frame re-rasters no tiles"
        );
    }

    // An edit that touches a shadowed leaf re-bakes ONLY its tiles — the chains
    // come back for exactly that work, proving the counter tracks re-filter volume.
    state.apply_deltas(&touch_leaf_1());
    let mut edit_chains = 0u32;
    for _ in 0..4 {
        render_once(&mut state);
        edit_chains += frame_metrics().effect_rebakes;
    }
    assert!(
        edit_chains > 0,
        "an edit touching a shadowed leaf must rebuild its chains in the re-baked tiles"
    );
}

#[test]
fn resizing_an_instance_keeps_its_variant_shadow_across_tiles() {
    use render_core::delta::generated_layout_v2::{KIND_INSTANCE, OFFSET__RESERVED};
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("instance resize shadow: no system-default Metal device — skipping");
        return;
    };
    let mut state = RenderState::new(ctx, screen, Viewport::default());
    render_core::testing::configure_test_background(&mut state);
    let scene = |width| {
        let mut delta = bulk_header(2);
        let mut appearance = fills_section(RED);
        appearance.extend(effects_section(0x00ff00ff, (270., 0.), 0., 0.));
        let mask = SECTION_BIT_FILLS | SECTION_BIT_EFFECTS;
        let variant = core_bytes(1, 0, KIND_FRAME, 2000., 0., 300., 100., mask);
        write_upsert(&mut delta, &variant, &appearance);
        let mut instance = core_bytes(2, 0, KIND_INSTANCE, 0., 0., width, 100., 0);
        instance[OFFSET__RESERVED..OFFSET__RESERVED + 4].copy_from_slice(&1u32.to_le_bytes());
        write_upsert(&mut delta, &instance, &[]);
        delta
    };
    let shadow_pixel = |state: &mut RenderState| {
        for _ in 0..8 {
            render_once(state);
        }
        state.sample_pixels(544, 30, 1, 1)
    };

    assert_eq!(state.apply_deltas(&scene(800.)), 0);
    assert_eq!(shadow_pixel(&mut state), [0, 255, 0, 255]);
    state.set_modifier_box(2, 0., 0., 300., 100., 0., 0., false);
    assert_eq!(shadow_pixel(&mut state), [0, 255, 0, 255]);
    state.clean_modifiers();
    assert_eq!(shadow_pixel(&mut state), [0, 255, 0, 255]);
    assert_eq!(state.apply_deltas(&scene(300.)), 0);
    assert_eq!(shadow_pixel(&mut state), [0, 255, 0, 255]);
}

#[test]
fn far_reaching_shadow_tail_paints_past_the_tile_boundary() {
    // P3 (per-side painted reach). A drop shadow's Gaussian WRITES out to 3σ =
    // 1.5·radius past the silhouette (σ = radius/2, see `shadow_sigma`) — but the
    // shared reach used by the tile-indexing + cull twins historically inflated by
    // `radius` only (engine-formula parity). A node whose box+radius ends BEFORE a
    // tile boundary while its true 3σ tail crosses it was never indexed into the
    // next tile → the walk pruned it there → the faint outer tail was CLIPPED dead
    // at the tile edge. Geometry chosen to straddle exactly that gap:
    //   box bottom 300, radius 200 → old reach bottom = 500 < 512 (tile row 0 only)
    //                                true write reach  = 600 ≥ 512 (row 1 needed!)
    // The box is 400 wide so the 2D coverage at the probe isn't slashed by the
    // finite lateral extent (halfwidth 200 = 2σ → lateral factor ~0.95).
    // The probe pixel sits in tile row 1 at 2.15σ below the silhouette (~1.6%
    // coverage → alpha ≈ 4/255) — nonzero ONLY when row 1 is indexed + culled in.
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("far_shadow_tail: no system-default Metal device — skipping");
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
    render_core::testing::configure_test_background(&mut state);

    // BLACK shadow: the composed screen is opaque over the LIGHT canvas
    // background, so the probe reads RGB darkening vs a reference background
    // pixel (the alpha channel is 255 everywhere post-compose).
    let mut buf = bulk_header(1);
    let mut sections = fills_section(RED);
    sections.extend_from_slice(&effects_section(SHADOW, (0.0, 0.0), 200.0, 0.0));
    let mask = SECTION_BIT_FILLS | SECTION_BIT_EFFECTS;
    write_upsert(
        &mut buf,
        &core_bytes(1, 0, KIND_RECT, 312.0, 200.0, 400.0, 100.0, mask),
        &sections,
    );
    state.apply_deltas(&buf);

    // Drain to Full so every scheduled tile (row 0 AND row 1) is baked + blitted.
    for _ in 0..8 {
        render_once(&mut state);
    }

    let px = state.read_screen_rgba_for_test();
    let red = |x: i32, y: i32| px[(y as usize * SURFACE as usize + x as usize) * 4] as i32;
    // Reference background far from the node and its shadow.
    let bg = red(60, 950);
    // Sanity: the near shadow field (row 0, 0.4σ below the silhouette → ~34%
    // black coverage) is clearly darker than the background.
    assert!(
        red(512, 340) < bg - 30,
        "sanity: the near shadow field below the box must be clearly visible (near {} vs bg {bg})",
        red(512, 340)
    );
    // THE GAP BAND: 2.15σ below the silhouette (vertical Φ(−2.15) ≈ 1.6% ×
    // ~0.95 lateral for the 400-wide box ≈ 1.5% coverage ≈ −3..−4 RGB),
    // INSIDE tile row 1 (y > 512).
    let tail = red(512, 515);
    assert!(
        tail <= bg - 2,
        "the shadow's outer tail must cross the tile boundary (RGB at (512,515) = {tail}, bg {bg}); \
         no darkening means the reach under-covered the 3σ write extent and the \
         tile-index/cull twins clipped the tail at the tile edge"
    );
}

#[test]
fn wide_layer_blur_does_not_seam_at_the_tile_boundary() {
    // P1 (adaptive bleed). A LAYER blur is the one effect that samples the
    // scratch's RENDERED pixels (its save_layer wraps the painted subtree), so
    // the bleed margin bounds how far past the tile edge sampled content can
    // come from. With a fixed 128px margin, a blur whose write extent
    // (1.5·radius) exceeds it MISSES contributions from content sitting in the
    // 128..reach band beyond the edge — the two tiles sharing a boundary then
    // disagree about the same world pixels (one saw the feature, one didn't) =
    // a visible SEAM.
    //
    // Scene: a blurred (radius 80 → 3σ reach 120 → bucket 128) white container
    // spanning the x=512 tile boundary, with a BLACK stripe at x 582..622 —
    // 70..110 past the boundary: INSIDE the 128px margin, but historically
    // NEVER PAINTED into tile (0,0)'s scratch because the per-node cull used
    // the EXACT tile rect (margin-band content was pruned at the tile edge).
    // Tile (0,0)'s boundary pixels then missed the stripe's darkening
    // (~9/255) that tile (1,0) has → a step exactly at x = 512. The adaptive
    // path culls by the PADDED rect, so the stripe is sampled on both sides.
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("wide_layer_blur_seam: no system-default Metal device — skipping");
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
    render_core::testing::configure_test_background(&mut state);

    let mut buf = bulk_header(2);
    let mask = SECTION_BIT_FILLS | SECTION_BIT_EFFECTS;
    // Node 1: the blurred WHITE rect spanning the boundary (x 200..900).
    let mut blurred = fills_section(0xFFFFFFFF);
    blurred.extend_from_slice(&effects_section_kind(EFFECT_BLUR, 0, (0.0, 0.0), 80.0, 0.0));
    write_upsert(
        &mut buf,
        &core_bytes(1, 0, KIND_RECT, 200.0, 100.0, 700.0, 300.0, mask),
        &blurred,
    );
    // Node 2: a BLACK stripe as a CHILD of the blurred container (the blur's
    // save_layer wraps the whole subtree, so the stripe IS sampled by it) at
    // world x 582..622 — in the margin band past the x=512 boundary (local to
    // the container at 200,100: x 382).
    let stripe = fills_section(0x000000FF);
    write_upsert(
        &mut buf,
        &core_bytes(2, 1, KIND_RECT, 382.0, 50.0, 40.0, 200.0, SECTION_BIT_FILLS),
        &stripe,
    );
    state.apply_deltas(&buf);

    for _ in 0..8 {
        render_once(&mut state);
    }

    let px = state.read_screen_rgba_for_test();
    let red = |x: i32, y: i32| px[(y as usize * SURFACE as usize + x as usize) * 4] as i32;
    // The stripe's blurred falloff makes a NATURAL horizontal gradient here, so
    // a raw left-vs-right comparison would flag the slope itself. The seam
    // signature is a DISCONTINUITY: the step ACROSS the boundary must not
    // exceed the same-width step measured fully INSIDE the left tile (the
    // local slope) by more than rounding.
    let y = 250;
    let step_across = (red(516, y) - red(508, y)).abs();
    let slope_inside = (red(508, y) - red(500, y)).abs();
    let bg = red(60, 950);
    assert!(
        step_across <= slope_inside + 2,
        "layer-blur seam at the tile boundary: step across {step_across} vs local slope \
         {slope_inside} (bg {bg}) — the tile's bleed margin under-covered the blur's \
         3σ sampling reach"
    );
}

/// A BULK scene of `count` small shadowed RECT leaves packed in a dense grid so a
/// large fraction is VISIBLE at once at any working zoom — the heavy-effects field
/// that, on a zoom SETTLE, used to re-bake EVERY visible leaf in one frame (the
/// 600 ms continuous-zoom stutter BUG#5 follow-up targets). Dense enough that the
/// settle re-raster covers more tiles than one frame's tile-bake budget allows.
fn many_shadowed_leaves(count: u32) -> Vec<u8> {
    let fills_and_effects = |fill: u32| {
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

#[derive(Clone, Copy)]
enum EffectProbe {
    Plain,
    DropShadow,
    InnerShadow,
    LayerBlur,
}

fn effect_probe_scene(count: u32, probe: EffectProbe) -> Vec<u8> {
    let mut buf = bulk_header(count);
    let columns = 45u32;
    for i in 0..count {
        let x = (i % columns) as f32 * 40.0;
        let y = (i / columns) as f32 * 40.0;
        let mut sections = fills_section(if i % 2 == 0 { RED } else { BLUE });
        match probe {
            EffectProbe::Plain => {}
            EffectProbe::DropShadow => sections.extend_from_slice(&effects_section_kind(
                EFFECT_DROP_SHADOW,
                0x00000066,
                (0.0, 4.0),
                8.0,
                0.0,
            )),
            EffectProbe::InnerShadow => sections.extend_from_slice(&effects_section_kind(
                EFFECT_INNER_SHADOW,
                0x00000080,
                (0.0, 2.0),
                6.0,
                0.0,
            )),
            EffectProbe::LayerBlur => sections.extend_from_slice(&effects_section_kind(
                EFFECT_BLUR,
                0,
                (0.0, 0.0),
                8.0,
                0.0,
            )),
        }
        let mask = if matches!(probe, EffectProbe::Plain) {
            SECTION_BIT_FILLS
        } else {
            SECTION_BIT_FILLS | SECTION_BIT_EFFECTS
        };
        write_upsert(
            &mut buf,
            &core_bytes(i + 1, 0, KIND_RECT, x, y, 30.0, 30.0, mask),
            &sections,
        );
    }
    buf
}

/// Drive one frame at an explicit viewport, returning the per-frame metrics. The
/// budget is the REAL 16 ms frame budget (not the generous 1000 ms `render_once`),
/// so the bake budget + paint timeslice are both live.
fn render_at(state: &mut RenderState, scale: f32) -> render_core::metrics::FrameMetrics {
    state.set_viewport(0.0, 0.0, scale, SURFACE as f32, SURFACE as f32, 1.0);
    let clock = InstantClock {
        start: Instant::now(),
    };
    state.render(16.0, &clock);
    frame_metrics()
}

#[test]
fn settle_bake_storm_is_capped_per_frame_and_drains_over_frames() {
    // BUG#5 follow-up (continuous-zoom stutter), re-anchored on bake-together
    // (audit BLOK 4 / P4): effects paint INTO tiles, so the storm bound is the
    // per-frame TILE bake cap — a heavy shadow field, zoomed continuously then
    // settled, must never re-raster more than MAX_TILE_BAKES_PER_FRAME tiles in
    // one frame (the deferred tiles spread across Partial frames instead of
    // stalling one). And the cache MUST still fully populate: after enough
    // settled frames every visible tile is baked (re-rasters AND effect-chain
    // builds drop to 0), proving the budget defers rather than drops work.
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
    render_core::testing::configure_test_background(&mut state);

    // ~150 shadowed leaves — well over the 64/frame budget, so a single-frame bake of
    // all of them would be the storm. All visible in the 1024² viewport at scale ~1.
    const LEAVES: u32 = 150;
    state.apply_deltas(&many_shadowed_leaves(LEAVES));

    // Warm cold idle at scale 1 (the first frame is allowed to bake — it caps at the
    // budget too). Then a CONTINUOUS zoom sweep (scale moving each frame → the
    // mid-sweep skip defers ALL bakes), then a SETTLE (scale held → the deferred
    // bakes resume, capped per frame). We assert the cap across EVERY frame.
    let mut max_tiles_one_frame = 0u32;
    let mut any_chains = 0u32;

    // Cold + a short zoom-in sweep: every frame's tile bakes must stay within budget.
    for f in 0..6 {
        // Cold frame at 1.0, then move the scale a little each frame (a sweep).
        let scale = 1.0 * 1.12f32.powi(f);
        let m = render_at(&mut state, scale);
        max_tiles_one_frame = max_tiles_one_frame.max(m.tiles_rerastered);
        any_chains += m.effect_rebakes;
    }

    // SETTLE: hold the scale stable for many frames so the deferred tiles drain. Each
    // frame stays within budget; by the end the cache is fully populated (0 re-rasters).
    let settle_scale = 1.0 * 1.12f32.powi(5);
    let mut last_tiles = u32::MAX;
    let mut last_chains = u32::MAX;
    for _ in 0..40 {
        let m = render_at(&mut state, settle_scale);
        max_tiles_one_frame = max_tiles_one_frame.max(m.tiles_rerastered);
        last_tiles = m.tiles_rerastered;
        last_chains = m.effect_rebakes;
    }

    assert!(
        max_tiles_one_frame <= MAX_TILE_BAKES_PER_FRAME as u32,
        "no single frame may exceed the per-frame tile-bake budget: peak {max_tiles_one_frame} > cap {MAX_TILE_BAKES_PER_FRAME}"
    );
    assert!(
        any_chains > 0,
        "the scene IS effect-heavy — some frame must have built effect chains (sanity)"
    );
    assert_eq!(
        last_tiles, 0,
        "after the settle drains, the tile cache is fully populated — a warm frame re-rasters nothing (deferred, not dropped)"
    );
    assert_eq!(
        last_chains, 0,
        "no tile re-raster ⇒ no effect-chain rebuild — the static view pays zero filter work"
    );
}

/// PER-PASS FRAME TIMING (dev-tools profiler foundation). The cold frame on the
/// effects scene rasterizes tiles, so `tile_paint_us` must be nonzero; every
/// frame recomposes the screen, so `blit_visible_us` is nonzero. And
/// `total_frame_us` must be ≈ the sum of the per-pass µs (within a slop for the
/// unattributed glue between passes, plus the post-paint eviction not folded
/// into any pass). The timings come from the REAL monotonic clock
/// (`metrics::now`), NOT the injected `InstantClock`.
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
    render_core::testing::configure_test_background(&mut state);
    state.apply_deltas(&effects_scene());

    // (a) COLD FRAME: rasterizes the scene's tiles → tile_paint_us > 0.
    render_once(&mut state);
    let cold = frame_metrics();
    assert!(
        cold.tile_paint_us > 0,
        "a cold frame that rasterizes tiles must register nonzero tile_paint_us, got {}",
        cold.tile_paint_us
    );
    assert!(
        cold.total_frame_us > 0,
        "the whole render() must register nonzero total_frame_us, got {}",
        cold.total_frame_us
    );

    // (b) PURE PAN: pan the viewport (no zoom — bake space unchanged; only the
    // freshly-revealed edge tiles re-raster). The screen is recomposed every
    // frame → blit_visible_us > 0.
    state.set_viewport(50.0, 50.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    let clock = InstantClock {
        start: Instant::now(),
    };
    state.render(1000.0, &clock);
    let pan = frame_metrics();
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
        + cold.tile_paint_us
        + cold.blit_visible_us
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

/// BLOK 3.3: the per-frame content-staleness scan memoizes tile fingerprints
/// per CONTENT EPOCH. A rendered frame with NO content change (same epoch —
/// pure re-render / pan) must recompute ZERO hashes for already-visible tiles;
/// a delta repaints and records fresh hashes; unchanged memo inputs are reused.
#[test]
fn content_staleness_scan_memoizes_within_an_epoch() {
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("staleness_memo: no system-default Metal device — skipping");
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
    render_core::testing::configure_test_background(&mut state);
    state.apply_deltas(&effects_scene());

    // Cold: painting records the hash; finalization must reuse it.
    render_once(&mut state);
    assert!(render_core::metrics::frame_metrics().tiles_painted > 0);
    assert_eq!(
        state.content_hash_recomputes_for_test(),
        0,
        "the first scan reuses freshly baked fingerprints"
    );
    for _ in 0..3 {
        render_once(&mut state);
    }

    // Same epoch, same view: the memo must serve every tile (zero recomputes).
    render_once(&mut state);
    assert_eq!(
        state.content_hash_recomputes_for_test(),
        0,
        "a no-content-change frame must not re-hash any tile"
    );

    // A delta bumps the epoch → the next scan re-hashes.
    state.apply_deltas(&touch_leaf_1());
    render_once(&mut state);
    assert!(
        render_core::metrics::frame_metrics().tiles_painted > 0,
        "a content change must repaint affected tiles and record fresh hashes"
    );
    assert_eq!(render_core::metrics::frame_metrics().stale_content_tiles, 0);
}

/// BLOK-4 precondition (Penpot's `EFFECT_BLEED_PX` model): a layer blur whose
/// 3σ write extent EXCEEDS the largest bleed bucket (128 px) must not SEAM at
/// a tile boundary — instead its effective σ is CAPPED to margin/3, trading a
/// slightly tighter (but CONTINUOUS) blur for the discontinuity. Same seam
/// metric as `wide_layer_blur_does_not_seam_at_the_tile_boundary`, with a
/// radius far past the clamp: radius 200 → σ 100 → 3σ reach 300 ≫ 128.
#[test]
fn giant_sigma_blur_is_capped_to_the_margin_instead_of_seaming() {
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("giant_sigma_cap: no system-default Metal device — skipping");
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
    render_core::testing::configure_test_background(&mut state);

    let mut buf = bulk_header(2);
    let mask = SECTION_BIT_FILLS | SECTION_BIT_EFFECTS;
    // The blurred WHITE container spans the x=512 tile boundary; the BLACK
    // stripe child sits at world x 700..740 — 188..228 PAST the boundary,
    // fully inside the 128..300 band the 128px margin MISSES: tile (1,0)
    // samples it, tile (0,0)'s scratch cuts at 512+128=640 and does not. At
    // σ=100 its gaussian contribution at the boundary is ~6/255 — above the
    // rounding threshold, so an uncapped σ shows a step exactly at x=512.
    let mut blurred = fills_section(0xFFFFFFFF);
    blurred.extend_from_slice(&effects_section_kind(
        EFFECT_BLUR,
        0,
        (0.0, 0.0),
        200.0,
        0.0,
    ));
    write_upsert(
        &mut buf,
        &core_bytes(1, 0, KIND_RECT, 200.0, 100.0, 700.0, 300.0, mask),
        &blurred,
    );
    let stripe = fills_section(0x000000FF);
    write_upsert(
        &mut buf,
        &core_bytes(2, 1, KIND_RECT, 500.0, 50.0, 40.0, 200.0, SECTION_BIT_FILLS),
        &stripe,
    );
    state.apply_deltas(&buf);

    for _ in 0..8 {
        render_once(&mut state);
    }

    let px = state.read_screen_rgba_for_test();
    let red = |x: i32, y: i32| px[(y as usize * SURFACE as usize + x as usize) * 4] as i32;
    let y = 250;
    let step_across = (red(516, y) - red(508, y)).abs();
    let slope_inside = (red(508, y) - red(500, y)).abs();
    assert!(
        step_across <= slope_inside + 2,
        "giant-σ layer blur seams at the tile boundary: step across {step_across} vs local \
         slope {slope_inside} — σ must be capped to margin/3 on the scratch path so the \
         sampled reach never exceeds the bleed margin"
    );
}

/// SETTLED HIGH-ZOOM CORRECTNESS (backlog 17). No prior gate covered scale > 2
/// (corpus max zoom-1x, mid-gesture sweep ≤ 2.0) — this pins it at the source:
/// after a zoom sweep past the stretch-cap re-tile (1.0 → 2.1, dpr 2) and a
/// full settle, a rect's interior is its fill color, the grid gap stays
/// background, and a second settled read is identical (deterministic).
/// HISTORY: the first version went red on its OWN math twice — `Viewport.tx`
/// is WORLD-space pan ((world+tx)·factor), not the TS shell's CSS convention
/// (the shell converts via pushCamera's x/scale), and `set_background` takes
/// 0xRRGGBB (no alpha byte). The renderer was correct both times.
#[test]
fn settled_frame_after_a_zoom_sweep_past_the_retile_is_correct_and_stable() {
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("settled_high_zoom: no system-default Metal device — skipping");
        return;
    };
    // dpr 2 — the browser environment the probe reproduced in (factor = 2·s).
    let dpr = 2.0f32;
    let viewport = Viewport {
        scale: 1.0,
        dpr,
        surface_w: SURFACE as f32,
        surface_h: SURFACE as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::with_budget(ctx, screen, viewport, VramBudget::desktop());
    render_core::testing::configure_test_background(&mut state);
    state.set_background(0x1E1E1E, 0x444444, 0);

    // effects-2k-like: a 3×3 grid of GREEN shadowed rects (pitch 140, size 100).
    let mut buf = bulk_header(9);
    let mask = SECTION_BIT_FILLS | SECTION_BIT_EFFECTS;
    for i in 0..9u32 {
        let mut sec = fills_section(0x00FF00FF);
        sec.extend_from_slice(&effects_section_kind(
            EFFECT_DROP_SHADOW,
            0x00000066,
            (0.0, 4.0),
            8.0,
            0.0,
        ));
        write_upsert(
            &mut buf,
            &core_bytes(
                i + 1,
                0,
                KIND_RECT,
                ((i % 3) * 140) as f32,
                ((i / 3) * 140) as f32,
                100.0,
                100.0,
                mask,
            ),
            &sec,
        );
    }
    state.apply_deltas(&buf);

    let clock = InstantClock {
        start: Instant::now(),
    };
    // Settle at 1.0 (the probe's starting state).
    for _ in 0..6 {
        state.set_viewport(40.0, 40.0, 1.0, SURFACE as f32, SURFACE as f32, dpr);
        state.render(1000.0, &clock);
    }
    // LIVE zoom sweep 1.0 → 2.1 (fast-mode + the mid-sweep stretch-cap re-tile
    // engage exactly like the user gesture the probe replayed).
    let mut s = 1.0f32;
    while s < 2.1 {
        s += 0.11;
        state.set_viewport(40.0, 40.0, s.min(2.1), SURFACE as f32, SURFACE as f32, dpr);
        state.render(1000.0, &clock);
    }
    // STOP + full settle at 2.1 (repeat frames until the pipeline is quiet).
    for _ in 0..10 {
        state.set_viewport(40.0, 40.0, 2.1, SURFACE as f32, SURFACE as f32, dpr);
        state.render(1000.0, &clock);
    }

    // Screen positions — RUST convention: `Viewport.tx` is WORLD-space pan,
    // screen_device = (world + tx) · factor (see viewport.rs). The first
    // version of this test mixed in the TS shell's CSS convention
    // (world·s + tx) and went red on its own math, not on the renderer.
    let s = 2.1f32;
    let at = |wx: f32, wy: f32| -> (i32, i32) {
        (
            ((wx + 40.0) * s * dpr) as i32,
            ((wy + 40.0) * s * dpr) as i32,
        )
    };
    let read = |state: &mut RenderState, wx: f32, wy: f32| -> (u8, u8, u8) {
        let (x, y) = at(wx, wy);
        let p = state.sample_pixels(x, y, 1, 1);
        (p[0], p[1], p[2])
    };

    // DIAG: horizontal green-run scan at world y=50 (device row) — actual edges
    // vs expected (rect0 world 0..100 → device 80..500; rect1 140..240 → 668..1088).
    {
        let (_, y_dev) = at(50.0, 50.0);
        let mut runs: Vec<(i32, i32)> = Vec::new();
        let mut start: Option<i32> = None;
        for x in 0..1024i32 {
            let p = state.sample_pixels(x, y_dev, 1, 1);
            if p.len() < 3 {
                continue;
            }
            let is_green = p[1] > 150 && p[0] < 100;
            match (is_green, start) {
                (true, None) => start = Some(x),
                (false, Some(s0)) => {
                    runs.push((s0, x));
                    start = None;
                }
                _ => {}
            }
        }
        if let Some(s0) = start {
            runs.push((s0, 1024));
        }
        eprintln!("DIAG green runs at y_dev={y_dev}: {runs:?} (expected [168..588], [756..1176])");
    }
    let control = read(&mut state, 50.0, 50.0);
    let gap = read(&mut state, 120.0, 50.0);
    assert!(
        control.1 > 150 && control.0 < 100,
        "settled 2.1× rect interior must be its green fill, got {control:?} — \
         the shared tile cache painted wrong content after the zoom sweep"
    );
    let gap_delta =
        (gap.0 as i32 - 0x1E).abs() + (gap.1 as i32 - 0x1E).abs() + (gap.2 as i32 - 0x1E).abs();
    assert!(
        gap_delta < 60,
        "settled 2.1× grid gap must stay near the page background, got {gap:?} — \
         effect/content bled far past its painted reach"
    );

    // DETERMINISM: a second settled read must be identical.
    state.render(1000.0, &clock);
    let control2 = read(&mut state, 50.0, 50.0);
    let gap2 = read(&mut state, 120.0, 50.0);
    assert_eq!(
        (control, gap),
        (control2, gap2),
        "two reads of the SAME settled state disagree — nondeterministic settled frame"
    );
}

/// MID-SWEEP TRANSIENT SHADOW BOUND (backlog 17 — the reported ms-flicker:
/// "drop shadow briefly ENLARGES while zooming"). During a live sweep the
/// screen mixes fast-mode re-baked tiles (no shadows — a DIP is expected and
/// allowed) with stale-stretched and retained-generation blits. What must
/// NEVER happen is the shadow reading LARGER than its painted reach: per
/// frame, the measured extent below the rect (same column scan as the settled
/// test) must stay ≤ offset + 3σ + margin, at EVERY step of the sweep.
#[test]
fn mid_sweep_shadow_extent_never_exceeds_the_painted_reach() {
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("mid_sweep_shadow: no system-default Metal device — skipping");
        return;
    };
    let dpr = 2.0f32;
    let viewport = Viewport {
        scale: 1.0,
        dpr,
        surface_w: SURFACE as f32,
        surface_h: SURFACE as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::with_budget(ctx, screen, viewport, VramBudget::desktop());
    render_core::testing::configure_test_background(&mut state);
    state.set_background(0x1E1E1E, 0x444444, 0);

    let mut buf = bulk_header(9);
    let mask = SECTION_BIT_FILLS | SECTION_BIT_EFFECTS;
    for i in 0..9u32 {
        let mut sec = fills_section(0x00FF00FF);
        sec.extend_from_slice(&effects_section_kind(
            EFFECT_DROP_SHADOW,
            0x000000AA,
            (0.0, 4.0),
            8.0,
            0.0,
        ));
        write_upsert(
            &mut buf,
            &core_bytes(
                i + 1,
                0,
                KIND_RECT,
                ((i % 3) * 140) as f32,
                ((i / 3) * 140) as f32,
                100.0,
                100.0,
                mask,
            ),
            &sec,
        );
    }
    state.apply_deltas(&buf);

    let clock = InstantClock {
        start: Instant::now(),
    };
    for _ in 0..6 {
        state.set_viewport(40.0, 40.0, 1.0, SURFACE as f32, SURFACE as f32, dpr);
        state.render(1000.0, &clock);
    }

    // Sweep up past the stretch cap and back down — measuring EVERY frame.
    let mut steps: Vec<f32> = Vec::new();
    let mut s = 1.0f32;
    while s < 2.1 {
        s += 0.11;
        steps.push(s.min(2.1));
    }
    let mut down = s;
    while down > 0.8 {
        down -= 0.11;
        steps.push(down.max(0.8));
    }

    // Expected painted reach below the bottom edge: offset 4 + 3σ (σ = r/2 = 4)
    // = 16 world px, plus a generous AA/threshold margin.
    const MAX_EXTENT_WORLD: f32 = 22.0;
    let mut worst: (f32, f32) = (0.0, 0.0); // (scale, extent)
    for &sv in &steps {
        state.set_viewport(40.0, 40.0, sv, SURFACE as f32, SURFACE as f32, dpr);
        state.render(1000.0, &clock);
        // Column scan below rect 1's bottom edge (world x=50, y=100..135).
        let x_dev = ((50.0 + 40.0) * sv * dpr) as i32;
        let bottom_dev = ((100.0 + 40.0) * sv * dpr) as i32;
        let max_scan = (35.0 * sv * dpr) as i32;
        let mut last = -1i32;
        for d in 2..max_scan {
            let p = state.sample_pixels(x_dev, bottom_dev + d, 1, 1);
            if p.len() < 3 {
                continue;
            }
            let delta = (p[0] as i32 - 0x1E).abs()
                + (p[1] as i32 - 0x1E).abs()
                + (p[2] as i32 - 0x1E).abs();
            if delta > 120 {
                break; // next row's rect body
            }
            if delta > 12 {
                last = d;
            }
        }
        let extent_world = if last > 0 {
            last as f32 / (sv * dpr)
        } else {
            0.0
        };
        if extent_world > worst.1 {
            worst = (sv, extent_world);
        }
    }
    assert!(
        worst.1 <= MAX_EXTENT_WORLD,
        "mid-sweep shadow extent exceeded its painted reach: {:.1} world px at scale {:.2} \
         (allowed ≤ {MAX_EXTENT_WORLD}) — the reported transient shadow-enlargement flicker",
        worst.1,
        worst.0
    );
}

/// MID-SWEEP TRANSIENT BOUND UNDER TIMESLICING (backlog 17, part 2). The
/// full-budget variant above renders every sweep frame to Full — but the
/// browser runs ~12 ms budgets, so mid-sweep frames are PARTIAL mixes of
/// fast-mode re-bakes, stale-stretched blits, and the retained generation.
/// Scene: a dense shadowed-leaf field (real bake load, forces Partial) with
/// the probe rect in a CLEAR POCKET so the column scan reads only ITS shadow.
/// Same invariant: measured extent below the probe rect must never exceed the
/// painted reach, on ANY partial frame of the sweep.
#[test]
fn mid_sweep_shadow_extent_stays_bounded_under_partial_frames() {
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("mid_sweep_partial: no system-default Metal device — skipping");
        return;
    };
    let dpr = 2.0f32;
    let viewport = Viewport {
        scale: 1.0,
        dpr,
        surface_w: SURFACE as f32,
        surface_h: SURFACE as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::with_budget(ctx, screen, viewport, VramBudget::desktop());
    render_core::testing::configure_test_background(&mut state);
    state.set_background(0x1E1E1E, 0x444444, 0);

    // Dense field: 480 small shadowed leaves (16 cols × 30 rows, pitch 40) —
    // covers world 0..640 × 0..1200. Then CARVE a clear pocket by placing the
    // GREEN probe rect far right of the field (world x 800..900) with nothing
    // below or beside it for 100+ world px.
    let mut buf = many_shadowed_leaves(480);
    // Rebuild the header count to 481 and append the probe rect.
    let probe_id = 481u32;
    {
        // many_shadowed_leaves wrote its own count header — patch it.
        let count_off = DELTA_MAGIC_BYTES.len() + 2;
        buf[count_off..count_off + 4].copy_from_slice(&481u32.to_le_bytes());
    }
    let mask = SECTION_BIT_FILLS | SECTION_BIT_EFFECTS;
    let mut sec = fills_section(0x00FF00FF);
    sec.extend_from_slice(&effects_section_kind(
        EFFECT_DROP_SHADOW,
        0x000000AA,
        (0.0, 4.0),
        8.0,
        0.0,
    ));
    write_upsert(
        &mut buf,
        &core_bytes(probe_id, 0, KIND_RECT, 800.0, 100.0, 100.0, 100.0, mask),
        &sec,
    );
    state.apply_deltas(&buf);

    let clock = InstantClock {
        start: Instant::now(),
    };
    // Settle at 1.0 with a REAL budget (drain over several frames).
    for _ in 0..30 {
        state.set_viewport(-500.0, 40.0, 1.0, SURFACE as f32, SURFACE as f32, dpr);
        state.render(12.0, &clock);
    }

    // Sweep with the REAL 12 ms budget — partial frames galore.
    let mut steps: Vec<f32> = Vec::new();
    let mut s = 1.0f32;
    while s < 2.1 {
        s += 0.11;
        steps.push(s.min(2.1));
    }
    let mut down = s;
    while down > 0.8 {
        down -= 0.11;
        steps.push(down.max(0.8));
    }

    const MAX_EXTENT_WORLD: f32 = 22.0;
    let mut worst: (f32, f32) = (0.0, 0.0);
    let mut partial_frames = 0u32;
    for &sv in &steps {
        // Keep the probe rect's center on screen: pan so world 850 → CSS ~300.
        let tx = 300.0 / sv - 850.0;
        state.set_viewport(tx, 40.0, sv, SURFACE as f32, SURFACE as f32, dpr);
        if matches!(state.render(2.0, &clock), FrameType::Partial) {
            partial_frames += 1;
        }
        let x_dev = ((850.0 + tx) * sv * dpr) as i32;
        let bottom_dev = ((200.0 + 40.0) * sv * dpr) as i32;
        let max_scan = (60.0 * sv * dpr) as i32;
        let mut last = -1i32;
        for d in 2..max_scan {
            let p = state.sample_pixels(x_dev, bottom_dev + d, 1, 1);
            if p.len() < 3 {
                continue;
            }
            let delta = (p[0] as i32 - 0x1E).abs()
                + (p[1] as i32 - 0x1E).abs()
                + (p[2] as i32 - 0x1E).abs();
            if delta > 12 {
                last = d;
            }
        }
        let extent_world = if last > 0 {
            last as f32 / (sv * dpr)
        } else {
            0.0
        };
        if extent_world > worst.1 {
            worst = (sv, extent_world);
        }
    }
    // The sweep must actually exercise TIMESLICED frames, or the bound is
    // asserted against a vacuous (always-Full) run.
    assert!(
        partial_frames >= 3,
        "the sweep never went Partial ({partial_frames} frames) — tighten the budget or \
         densify the scene so the invariant is tested against real timesliced mixes"
    );
    assert!(
        worst.1 <= MAX_EXTENT_WORLD,
        "PARTIAL-frame sweep: shadow extent exceeded its painted reach: {:.1} world px at \
         scale {:.2} (allowed ≤ {MAX_EXTENT_WORLD}) — the reported transient enlargement",
        worst.1,
        worst.0
    );
}

/// ZOOM-END DOUBLE-COMPOSITE (backlog 17 — the user's "shadow enlarges for a
/// split second WHEN I STOP zooming"). On the settle re-tile frame the compose
/// draws the RETAINED generation (the outgoing band snapshot) AND the live
/// STALE-factor tiles of that same generation — identical content, drawn
/// twice. Opaque bodies hide it (top draw wins), but SEMI-TRANSPARENT effect
/// pixels (shadow tails, blur halos, AA edges) composite twice and DARKEN —
/// a one-frame "shadow got bigger/stronger" flash at zoom end. This pins the
/// deep-shadow pixel on the first post-re-tile frame against the settled
/// value: they must match within rounding.
#[test]
fn zoom_end_retile_frame_does_not_double_composite_the_shadow() {
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("zoom_end_double: no system-default Metal device — skipping");
        return;
    };
    let dpr = 2.0f32;
    let viewport = Viewport {
        scale: 1.0,
        dpr,
        surface_w: SURFACE as f32,
        surface_h: SURFACE as f32,
        ..Viewport::default()
    };
    let mut state = RenderState::with_budget(ctx, screen, viewport, VramBudget::desktop());
    render_core::testing::configure_test_background(&mut state);
    state.set_background(0x1E1E1E, 0x444444, 0);

    // DENSE field (the browser repro ran on effects-2k): 480 shadowed leaves —
    // the post-stop drain spans MULTIPLE frames, so an edge tile keeps showing
    // the retained+stale sandwich for a while (the spiral re-bakes center
    // first). Probe the deep shadow of the leaf at world (200, 80) — near the
    // edge of the s=1.9 visible rect.
    state.apply_deltas(&many_shadowed_leaves(480));

    let clock = InstantClock {
        start: Instant::now(),
    };
    let probe = |state: &mut RenderState, s: f32| -> (u8, u8, u8) {
        // Leaf id 38 at world (200, 80), 30×30 → bottom edge 110; deep shadow
        // ~5 world below at (215, 115).
        let x = ((215.0 + 40.0) * s * dpr) as i32;
        let y = ((115.0 + 40.0) * s * dpr) as i32;
        let p = state.sample_pixels(x, y, 1, 1);
        (p[0], p[1], p[2])
    };

    // Ground truth: fully settled at 1.9.
    for _ in 0..10 {
        state.set_viewport(40.0, 40.0, 1.9, SURFACE as f32, SURFACE as f32, dpr);
        state.render(1000.0, &clock);
    }
    let settled = probe(&mut state, 1.9);

    // Restart from a settle at 0.6, live-sweep up to 1.9 (12 ms budgets), and
    // capture the FIRST frame after the settle re-tile fires at rest.
    for _ in 0..10 {
        state.set_viewport(40.0, 40.0, 0.6, SURFACE as f32, SURFACE as f32, dpr);
        state.render(1000.0, &clock);
    }
    let mut s = 0.6f32;
    while s < 1.9 {
        s += 0.09;
        state.set_viewport(40.0, 40.0, s.min(1.9), SURFACE as f32, SURFACE as f32, dpr);
        state.render(12.0, &clock);
    }
    // Zoom STOPS: render single frames at the final scale and probe EVERY one
    // until the drain completes — no post-re-tile frame may double-darken.
    let mut worst_delta = 0i32;
    for _ in 0..12 {
        state.set_viewport(40.0, 40.0, 1.9, SURFACE as f32, SURFACE as f32, dpr);
        state.render(12.0, &clock);
        let now = probe(&mut state, 1.9);
        let delta = (settled.0 as i32 - now.0 as i32)
            .max(settled.1 as i32 - now.1 as i32)
            .max(settled.2 as i32 - now.2 as i32);
        worst_delta = worst_delta.max(delta);
    }
    assert!(
        worst_delta <= 6,
        "a post-zoom-end frame DARKENED the deep-shadow pixel by {worst_delta}/255 vs the \
         settled value {settled:?} — the retained generation and the stale-factor tiles \
         composited the same semi-transparent shadow twice (the reported zoom-end flash)"
    );
}

/// DIAGNOSTIC (run manually: `-- --ignored effect_cost_split`): attribute the
/// per-tile bake cost between plain fills / drop shadows / layer blurs on the
/// SAME dense grid — the number that ranks the optimization candidates.
#[test]
#[ignore = "diagnostic timing split, run manually"]
fn effect_cost_split() {
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("effect_cost_split: no Metal device — skipping");
        return;
    };
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: SURFACE as f32,
        surface_h: SURFACE as f32,
        ..Viewport::default()
    };
    let build = |kind: u8| -> Vec<u8> {
        // 16×30 grid of 30×30 leaves, pitch 40 (the many_shadowed_leaves shape),
        // effect per `kind`: 0 = none, 1 = drop shadow, 2 = layer blur.
        let count = 480u32;
        let mut buf = bulk_header(count);
        for i in 0..count {
            let x = (i % 16) as f32 * 40.0;
            let y = (i / 16) as f32 * 40.0;
            let mask = if kind == 0 {
                SECTION_BIT_FILLS
            } else {
                SECTION_BIT_FILLS | SECTION_BIT_EFFECTS
            };
            let mut sec = fills_section(if i % 2 == 0 { RED } else { BLUE });
            if kind == 1 {
                sec.extend_from_slice(&effects_section_kind(
                    EFFECT_DROP_SHADOW,
                    0x00000066,
                    (0.0, 4.0),
                    8.0,
                    0.0,
                ));
            } else if kind == 6 {
                sec.extend_from_slice(&effects_section_kind(
                    EFFECT_INNER_SHADOW,
                    0x00000080,
                    (0.0, 2.0),
                    6.0,
                    0.0,
                ));
            } else if kind >= 2 {
                let radius = match kind {
                    3 => 4.0,
                    2 => 8.0,
                    4 => 16.0,
                    _ => 32.0,
                };
                sec.extend_from_slice(&effects_section_kind(
                    EFFECT_BLUR,
                    0,
                    (0.0, 0.0),
                    radius,
                    0.0,
                ));
            }
            write_upsert(
                &mut buf,
                &core_bytes(i + 1, 0, KIND_RECT, x, y, 30.0, 30.0, mask),
                &sec,
            );
        }
        buf
    };
    for (name, kind) in [
        ("plain", 0u8),
        ("dropShadow", 1u8),
        ("innerShadow", 6u8),
        ("layerBlur-r4", 3u8),
        ("layerBlur-r8", 2u8),
        ("layerBlur-r16", 4u8),
        ("layerBlur-r32", 5u8),
    ] {
        let Some((ctx2, screen2)) = make_metal() else {
            return;
        };
        let mut state = RenderState::with_budget(ctx2, screen2, viewport, VramBudget::desktop());
        render_core::testing::configure_test_background(&mut state);
        state.set_background(0x1E1E1E, 0x444444, 0);
        state.apply_deltas(&build(kind));
        let clock = InstantClock {
            start: Instant::now(),
        };
        // Warm settle.
        for _ in 0..6 {
            state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
            state.render(1000.0, &clock);
        }
        // COLD repaint ×5: re-apply the bulk (drops tiles) and time the settled repaint.
        let mut total_us = 0u128;
        let total_tiles = 0u32;
        for _ in 0..5 {
            state.apply_deltas(&build(kind));
            let t0 = Instant::now();
            for _ in 0..4 {
                state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
                state.render(1000.0, &clock);
            }
            total_us += t0.elapsed().as_micros();
        }
        eprintln!("COST {name}: {total_us} µs total repaint ×5");
        let _ = total_tiles;
        drop(state);
    }
    drop((ctx, screen));
}

/// Diagnostic for the other expensive path: zoom crosses a bake-scale band and
/// has to replace visible tiles. It reports live sweep frames separately from
/// the post-gesture drain so an algorithm that merely defers work cannot look
/// faster by moving the same stall to mouse-up.
#[test]
#[ignore = "diagnostic effect zoom timing, run manually"]
fn effect_zoom_cost_split() {
    #[derive(Default)]
    struct Phase {
        wall_ms: Vec<f64>,
        tile_ms: Vec<f64>,
        flush_ms: Vec<f64>,
        rerastered: u32,
        effect_rebakes: u32,
        save_layers: u32,
        paint_walk_nodes: u32,
        pending_peak: u32,
        blank_peak: u32,
    }

    fn record(state: &mut RenderState, clock: &InstantClock, scale: f32, phase: &mut Phase) {
        state.set_viewport(0.0, 0.0, scale, SURFACE as f32, SURFACE as f32, 2.0);
        let started = Instant::now();
        state.render(16.0, clock);
        phase
            .wall_ms
            .push(started.elapsed().as_secs_f64() * 1_000.0);
        let metrics = frame_metrics();
        phase.tile_ms.push(metrics.tile_paint_us as f64 / 1_000.0);
        phase
            .flush_ms
            .push(metrics.flush_submit_us as f64 / 1_000.0);
        phase.rerastered += metrics.tiles_rerastered;
        phase.effect_rebakes += metrics.effect_rebakes;
        phase.save_layers += metrics.save_layers;
        phase.paint_walk_nodes += metrics.paint_walk_nodes;
        phase.pending_peak = phase.pending_peak.max(metrics.tiles_pending_remaining);
        phase.blank_peak = phase.blank_peak.max(metrics.blank_visible_tiles);
    }

    fn percentile(values: &[f64], q: f64) -> f64 {
        let mut sorted = values.to_vec();
        sorted.sort_by(f64::total_cmp);
        sorted[((sorted.len() - 1) as f64 * q).round() as usize]
    }

    fn report(effect: &str, phase_name: &str, phase: &Phase) {
        let total = phase.wall_ms.iter().sum::<f64>();
        let over_budget = phase.wall_ms.iter().filter(|value| **value > 16.7).count();
        eprintln!(
            "ZOOM {effect} {phase_name}: frames={} wall p50={:.3}ms p95={:.3}ms max={:.3}ms total={:.3}ms over16.7={} tile_p95={:.3}ms flush_p95={:.3}ms rerastered={} effect_rebakes={} save_layers={} paint_walk_nodes={} pending_peak={} blank_peak={}",
            phase.wall_ms.len(),
            percentile(&phase.wall_ms, 0.50),
            percentile(&phase.wall_ms, 0.95),
            percentile(&phase.wall_ms, 1.0),
            total,
            over_budget,
            percentile(&phase.tile_ms, 0.95),
            percentile(&phase.flush_ms, 0.95),
            phase.rerastered,
            phase.effect_rebakes,
            phase.save_layers,
            phase.paint_walk_nodes,
            phase.pending_peak,
            phase.blank_peak,
        );
    }

    const NODES: u32 = 2_000;
    for (name, probe) in [
        ("plain", EffectProbe::Plain),
        ("drop-shadow", EffectProbe::DropShadow),
        ("inner-shadow", EffectProbe::InnerShadow),
        ("layer-blur", EffectProbe::LayerBlur),
    ] {
        let Some((ctx, screen)) = make_metal() else {
            eprintln!("effect_zoom_cost_split: no Metal device — skipping");
            return;
        };
        let viewport = Viewport {
            scale: 1.0,
            dpr: 2.0,
            surface_w: SURFACE as f32,
            surface_h: SURFACE as f32,
            ..Viewport::default()
        };
        let mut state = RenderState::with_budget(ctx, screen, viewport, VramBudget::desktop());
        render_core::testing::configure_test_background(&mut state);
        state.apply_deltas(&effect_probe_scene(NODES, probe));
        let clock = InstantClock {
            start: Instant::now(),
        };

        // Start from a fully populated 1× generation.
        for _ in 0..20 {
            state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 2.0);
            state.render(1_000.0, &clock);
        }

        let mut zoom_in = Phase::default();
        for step in 1..=20 {
            record(
                &mut state,
                &clock,
                1.0 + 1.1 * step as f32 / 20.0,
                &mut zoom_in,
            );
        }
        report(name, "in-motion", &zoom_in);

        let mut zoom_in_settle = Phase::default();
        for _ in 0..80 {
            record(&mut state, &clock, 2.1, &mut zoom_in_settle);
            let metrics = frame_metrics();
            if zoom_in_settle.wall_ms.len() >= 2
                && metrics.tiles_pending_remaining == 0
                && metrics.reindex_active == 0
                && metrics.tiles_rerastered == 0
            {
                break;
            }
        }
        report(name, "in-settle", &zoom_in_settle);

        let mut zoom_out = Phase::default();
        for step in 1..=20 {
            record(
                &mut state,
                &clock,
                2.1 - 1.6 * step as f32 / 20.0,
                &mut zoom_out,
            );
        }
        report(name, "out-motion", &zoom_out);

        let mut zoom_out_settle = Phase::default();
        for _ in 0..80 {
            record(&mut state, &clock, 0.5, &mut zoom_out_settle);
            let metrics = frame_metrics();
            if zoom_out_settle.wall_ms.len() >= 2
                && metrics.tiles_pending_remaining == 0
                && metrics.reindex_active == 0
                && metrics.tiles_rerastered == 0
            {
                break;
            }
        }
        report(name, "out-settle", &zoom_out_settle);
    }
}

/// LEAF-SOLID BLUR FUSION correctness (backlog 19). A solid-fill leaf's layer
/// blur now rides the fill paint as a MASK blur (exact by linearity:
/// blur(c·α) = c·blur(α)) instead of a per-shape save_layer. Pin the gaussian
/// properties of the fused result: the interior far from edges is EXACTLY the
/// fill color, the original edge midpoint sits at ~half coverage, and the
/// falloff is symmetric around the edge.
#[test]
fn fused_leaf_blur_matches_gaussian_properties() {
    let Some((ctx, screen)) = make_metal() else {
        eprintln!("fused_blur: no system-default Metal device — skipping");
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
    render_core::testing::configure_test_background(&mut state);
    state.set_background(0x000000, 0x444444, 0);

    // One GREEN solid leaf, layer blur radius 16 (σ 8) — the fused route.
    let mut buf = bulk_header(1);
    let mask = SECTION_BIT_FILLS | SECTION_BIT_EFFECTS;
    let mut sec = fills_section(0x00FF00FF);
    sec.extend_from_slice(&effects_section_kind(EFFECT_BLUR, 0, (0.0, 0.0), 16.0, 0.0));
    write_upsert(
        &mut buf,
        &core_bytes(1, 0, KIND_RECT, 100.0, 100.0, 100.0, 100.0, mask),
        &sec,
    );
    state.apply_deltas(&buf);

    let clock = InstantClock {
        start: Instant::now(),
    };
    for _ in 0..6 {
        state.set_viewport(0.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
        state.render(1000.0, &clock);
    }
    let px = |state: &mut RenderState, x: i32, y: i32| -> (i32, i32, i32) {
        let p = state.sample_pixels(x, y, 1, 1);
        (p[0] as i32, p[1] as i32, p[2] as i32)
    };

    // Interior (center, 50px from every edge ≫ 3σ=24): the untouched fill.
    let center = px(&mut state, 150, 150);
    assert!(
        center.1 >= 253 && center.0 <= 2,
        "blurred solid interior must stay the exact fill color, got {center:?}"
    );
    // The original left edge (x=100) at mid-height: ~half coverage of green
    // over black → g ≈ 128 (generous band for the analytic profile).
    let edge = px(&mut state, 100, 150);
    assert!(
        (90..=165).contains(&edge.1),
        "edge midpoint must sit near half coverage, got {edge:?}"
    );
    // Symmetric falloff: g(edge−d) + g(edge+d) ≈ full coverage for d inside 3σ.
    for d in [4i32, 8, 12] {
        let outside = px(&mut state, 100 - d, 150).1;
        let inside = px(&mut state, 100 + d, 150).1;
        let sum = outside + inside;
        assert!(
            (220..=290).contains(&sum),
            "gaussian symmetry broken at d={d}: outside {outside} + inside {inside} = {sum}"
        );
    }
}

/// A rounded inset crosses a tile boundary. Settled tile composition must
/// reproduce the direct contour shader at each bake scale and device ratio.
#[test]
fn rounded_inner_shadow_tiles_match_direct_paint_across_zoom() {
    use render_core::delta::generated_layout_v2::OFFSET_CORNERRADIUS;
    use render_core::render::effects::draw_inner_shadows;
    use render_core::scene::modifiers::EffectiveLocal;
    use render_core::scene::paint_data::{BlendMode, Effect, EffectKind};
    use render_core::scene::shape::Shape;
    use skia_safe::{Color, Paint, RRect, Rect};

    for (scale, dpr) in [
        (0.5_f32, 1.0_f32),
        (1.0, 1.0),
        (2.0, 1.0),
        (0.5, 2.0),
        (1.0, 2.0),
    ] {
        let Some((ctx, screen)) = make_metal() else {
            return;
        };
        let viewport = Viewport {
            scale,
            dpr,
            surface_w: SURFACE as f32,
            surface_h: SURFACE as f32,
            ..Viewport::default()
        };
        let mut state = RenderState::with_budget(ctx, screen, viewport, VramBudget::desktop());
        state.set_background(0x000000, 0x000000, 1);
        let mut delta = bulk_header(1);
        let mut core = core_bytes(
            1,
            0,
            KIND_RECT,
            480.0,
            120.0,
            140.0,
            110.0,
            SECTION_BIT_FILLS | SECTION_BIT_EFFECTS,
        );
        for corner in 0..4 {
            core[OFFSET_CORNERRADIUS + corner * 4..OFFSET_CORNERRADIUS + (corner + 1) * 4]
                .copy_from_slice(&12.5_f32.to_le_bytes());
        }
        let mut sections = fills_section(0xDADFF2FF);
        sections.extend_from_slice(&effects_section_kind(
            EFFECT_INNER_SHADOW,
            0x1A284BA0,
            (3.5, -2.25),
            28.0,
            0.0,
        ));
        write_upsert(&mut delta, &core, &sections);
        state.apply_deltas(&delta);
        let clock = InstantClock {
            start: Instant::now(),
        };
        for _ in 0..12 {
            state.set_viewport(-440.0, -80.0, scale, SURFACE as f32, SURFACE as f32, dpr);
            state.render(1000.0, &clock);
        }
        assert_eq!(frame_metrics().tiles_pending_remaining, 0);
        let shape = Shape {
            w: 140.0,
            h: 110.0,
            corner_radius: [12.5; 4],
            effects: vec![Effect {
                program: None,
                kind: EffectKind::InnerShadow,
                visible: true,
                blend_mode: BlendMode::Normal,
                rgba: 0x1A284BA0,
                offset: (3.5, -2.25),
                radius: 28.0,
                spread: 0.0,
            }],
            ..Shape::default()
        };
        let (mut reference_ctx, mut reference) = make_metal().unwrap();
        let canvas = reference.canvas();
        canvas.clear(Color::BLACK);
        canvas.scale((scale * dpr, scale * dpr));
        canvas.translate((40.0, 40.0));
        let mut fill = Paint::default();
        fill.set_anti_alias(true);
        fill.set_color(Color::from_rgb(218, 223, 242));
        canvas.draw_rrect(
            RRect::new_rect_xy(Rect::from_wh(140.0, 110.0), 12.5, 12.5),
            &fill,
        );
        draw_inner_shadows(canvas, &shape, &EffectiveLocal::from_shape(&shape), 1.0);
        reference_ctx.flush_and_submit();
        let info = ImageInfo::new(
            (SURFACE, SURFACE),
            ColorType::RGBA8888,
            AlphaType::Premul,
            None,
        );
        let mut expected = vec![0; SURFACE as usize * SURFACE as usize * 4];
        assert!(reference.read_pixels(&info, &mut expected, SURFACE as usize * 4, (0, 0)));
        let actual = state.sample_pixels(0, 0, SURFACE, SURFACE);
        assert_eq!(
            actual.len(),
            expected.len(),
            "GPU readback must cover the full image"
        );
        let max = expected
            .iter()
            .zip(&actual)
            .map(|(a, b)| a.abs_diff(*b))
            .max()
            .unwrap();
        if max > 2 {
            let (index, _) = expected
                .iter()
                .zip(&actual)
                .enumerate()
                .max_by_key(|(_, (a, b))| a.abs_diff(**b))
                .unwrap();
            eprintln!(
                "worst pixel x={} y={} expected={:?} actual={:?}",
                index / 4 % SURFACE as usize,
                index / 4 / SURFACE as usize,
                &expected[index / 4 * 4..index / 4 * 4 + 4],
                &actual[index / 4 * 4..index / 4 * 4 + 4]
            );
        }
        assert!(
            max <= 2,
            "scale={scale} dpr={dpr}: tile/direct channel difference {max}"
        );
    }
}
