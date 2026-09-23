//! INTERACTION FAST-MODE engage-gating test (B1 flicker fix). Drives a real
//! `RenderState` over an offscreen Metal surface with a blur-leaf scene and asserts
//! that fast-mode (which drops shadows/blur/AA) engages ONLY on SIGNIFICANT,
//! SUSTAINED viewport motion — NOT on a tiny nudge or a single-frame jitter. This
//! is the fix for the profiler-confirmed flicker where blur popped ON/OFF 64 times
//! over a 31s session because ANY pan/zoom delta engaged fast-mode.
//!
//! PRIMARY SIGNAL: `RenderState::fast_mode_active_for_test()` — the last frame's
//! fast-mode decision. It tests the engage-gating logic directly, robust against
//! tile-cache raster timing (the `save_layers` tally is only nonzero on frames that
//! actually RE-RASTERIZE, which a cached-at-rest tile does not — so it can't be the
//! per-frame rest signal). SECONDARY SIGNAL: `frame_metrics().save_layers` — the
//! per-frame `saveLayer` tally the profiler tracked — asserted on the motion frames
//! that DO re-raster, confirming the effect passes run / are skipped accordingly.
//!
//! Cases:
//!   (a) SMALL per-frame viewport delta (below the engage threshold) does NOT
//!       engage fast-mode — effects keep drawing.
//!   (b) BRIEF (1-frame) significant motion does NOT flip — the sustain/hysteresis
//!       window holds full fidelity until the motion persists.
//!   (c) LARGE / SUSTAINED viewport pan + zoom DO engage fast-mode (the ARCH-2
//!       heavy-zoom behavior preserved), and a SETTLE restores full fidelity.
//!   (d) A PRESENCE gesture (`set_modifier`) engages fast-mode IMMEDIATELY (the
//!       legitimate active-transform case — no magnitude / sustain gate).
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
    HEADER_FLAG_BULK, KIND_RECT, OFFSET_BLENDMODE, OFFSET_FLAGS, OFFSET_H, OFFSET_ID, OFFSET_KIND,
    OFFSET_OPACITY, OFFSET_PARENT, OFFSET_SECTIONMASK, OFFSET_W, OFFSET_X, OFFSET_Y, OP_UPSERT,
    PAINT_SOLID, SECTION_BIT_EFFECTS, SECTION_BIT_FILLS, UPSERT_CORE_SIZE,
};
use render_core::metrics::frame_metrics;
use render_core::render::{Clock, RenderState, Viewport};

const SURFACE: i32 = 1024;
const RED: u32 = 0xFF0000FF;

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
    b.extend_from_slice(&1u16.to_le_bytes());
    b.push(1);
    b.push(BLEND_NORMAL);
    b.extend_from_slice(&[0u8; 2]);
    b.extend_from_slice(&1.0f32.to_le_bytes());
    b.push(PAINT_SOLID);
    b.extend_from_slice(&rgba.to_le_bytes());
    b
}

/// One LAYER-BLUR effect (24 B), count-prefixed. A layer blur pushes a `save_layer`
/// (`push_layer_blurs`) on the LIVE paint path → `save_layers > 0` when a tile
/// rasterizes, and is SKIPPED under fast-mode → `save_layers == 0`. Blur uses only
/// `radius`; color/offset/spread are zeroed (the writer's blur convention).
fn blur_effect_section(radius: f32) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&1u16.to_le_bytes());
    b.push(EFFECT_BLUR);
    b.push(1);
    b.extend_from_slice(&[0u8; 2]);
    b.extend_from_slice(&0u32.to_le_bytes()); // rgba (unused for blur)
    b.extend_from_slice(&0.0f32.to_le_bytes()); // offset.x
    b.extend_from_slice(&0.0f32.to_le_bytes()); // offset.y
    b.extend_from_slice(&radius.to_le_bytes());
    b.extend_from_slice(&0.0f32.to_le_bytes()); // spread
    b
}

fn write_upsert(buf: &mut Vec<u8>, core: &[u8], sections: &[u8]) {
    buf.push(OP_UPSERT);
    buf.extend_from_slice(&[0u8; 3]);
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

/// A single RECT leaf carrying a LAYER BLUR — the effects payload that drops out
/// under fast-mode. Modest size so the whole leaf is visible in the 1024² viewport.
fn blur_leaf() -> Vec<u8> {
    let mut s = fills_section(RED);
    s.extend_from_slice(&blur_effect_section(12.0));
    let mask = SECTION_BIT_FILLS | SECTION_BIT_EFFECTS;
    let mut buf = bulk_header(1);
    write_upsert(
        &mut buf,
        &core_bytes(1, 0, KIND_RECT, 200.0, 200.0, 160.0, 120.0, mask),
        &s,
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

/// Drive one frame at an explicit viewport (real 16ms budget so the timeslice is
/// live), returning `(fast_mode_active, save_layers)` for THIS frame.
fn render_at(state: &mut RenderState, x: f32, y: f32, scale: f32) -> (bool, u32) {
    state.set_viewport(x, y, scale, SURFACE as f32, SURFACE as f32, 1.0);
    let clock = InstantClock { start: Instant::now() };
    state.render(16.0, &clock);
    (state.fast_mode_active_for_test(), frame_metrics().save_layers)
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
    // Roomy cap so nothing is evicted — this test isolates fast-mode gating.
    let mut state = RenderState::with_budget(ctx, screen, viewport, VramBudget::desktop());
    render_core::testing::configure_test_background(&mut state);
    state.apply_deltas(&blur_leaf());
    Some(state)
}

/// Settle the state to a steady rest (a few idle frames) and assert fast-mode is
/// OFF — the baseline every case starts from.
fn settle_at_rest(state: &mut RenderState) {
    for _ in 0..6 {
        render_at(state, 0.0, 0.0, 1.0);
    }
    assert!(
        !state.fast_mode_active_for_test(),
        "sanity: fast-mode is OFF at rest (the baseline)"
    );
}

#[test]
fn small_viewport_delta_keeps_effects_drawing() {
    let Some(mut state) = fresh_state() else {
        eprintln!("fast_mode small-delta: no system-default Metal device — skipping");
        return;
    };
    settle_at_rest(&mut state);

    // SMALL per-frame pan: 2 world px at scale·dpr 1 = 2 device px, well under the
    // 6-device-px engage threshold. NONE of these frames may engage fast-mode.
    for f in 0..8 {
        let (fast, _) = render_at(&mut state, f as f32 * 2.0, 0.0, 1.0);
        assert!(
            !fast,
            "a small per-frame pan ({} world px) must NOT engage fast-mode — effects keep drawing, got fast on frame {f}",
            (f + 1) * 2
        );
    }

    // SMALL per-frame zoom: ~1% per frame, below the 3% engage ratio.
    let mut scale = 1.0f32;
    for f in 0..8 {
        scale *= 1.01;
        let (fast, _) = render_at(&mut state, 0.0, 0.0, scale);
        assert!(
            !fast,
            "a small per-frame zoom (~1%/frame) must NOT engage fast-mode, got fast on frame {f}"
        );
    }
}

#[test]
fn brief_one_frame_motion_does_not_flip() {
    let Some(mut state) = fresh_state() else {
        eprintln!("fast_mode brief-motion: no system-default Metal device — skipping");
        return;
    };
    settle_at_rest(&mut state);

    // ONE big pan frame (200 device px — well over threshold) then immediately back
    // to no motion. The sustain/hysteresis window requires 2 consecutive
    // significant-motion frames, so a single jittery frame must NOT engage.
    let (fast, _) = render_at(&mut state, 200.0, 0.0, 1.0);
    assert!(
        !fast,
        "a single significant-but-brief motion frame must NOT engage fast-mode (hysteresis)"
    );
}

#[test]
fn large_sustained_pan_engages_fast_mode_then_settles() {
    let Some(mut state) = fresh_state() else {
        eprintln!("fast_mode large-pan: no system-default Metal device — skipping");
        return;
    };
    settle_at_rest(&mut state);

    // A SUSTAINED continuous pan sweep: a large delta EVERY frame (a real drag-pan).
    // After the sustain window (2 frames) fast-mode must engage. On a frame where a
    // tile re-rasterizes during fast-mode, the blur is skipped → save_layers == 0
    // (the effect-skip we want); the ARCH-2 heavy-zoom behavior.
    let mut engaged = false;
    for f in 1..=8 {
        // 120 device px / frame — far over the 6-px threshold, every frame.
        let (fast, _) = render_at(&mut state, f as f32 * 120.0, 0.0, 1.0);
        if fast {
            engaged = true;
        }
    }
    assert!(
        engaged,
        "a sustained continuous pan sweep MUST engage fast-mode — the ARCH-2 jank fix"
    );
    // It stays engaged through continued motion (no flicker back on).
    let (fast, _) = render_at(&mut state, 9.0 * 120.0, 0.0, 1.0);
    assert!(
        fast,
        "fast-mode stays engaged through continued sustained motion (no flicker back to full fidelity)"
    );

    // SETTLE: stop moving. After the idle/settle window, full fidelity returns.
    let mut restored = false;
    for _ in 0..8 {
        let (fast, _) = render_at(&mut state, 9.0 * 120.0, 0.0, 1.0);
        if !fast {
            restored = true;
        }
    }
    assert!(
        restored,
        "after the sweep settles, full-fidelity effects return (fast-mode clears) — the settle re-bake"
    );
}

#[test]
fn large_sustained_zoom_engages_fast_mode() {
    let Some(mut state) = fresh_state() else {
        eprintln!("fast_mode large-zoom: no system-default Metal device — skipping");
        return;
    };
    settle_at_rest(&mut state);

    // A continuous zoom sweep: ~12%/frame (well over the 3% engage ratio), sustained.
    // ARCH-2's heavy-scene continuous zoom — fast-mode must engage so it stays smooth.
    let mut scale = 1.0f32;
    let mut engaged = false;
    for _ in 0..8 {
        scale *= 1.12;
        let (fast, _) = render_at(&mut state, 0.0, 0.0, scale);
        if fast {
            engaged = true;
        }
    }
    assert!(
        engaged,
        "a sustained continuous zoom sweep MUST engage fast-mode — ARCH-2's heavy-zoom jank fix preserved"
    );
}

#[test]
fn fast_mode_skips_blur_when_a_tile_rerasters_under_motion() {
    // The secondary signal (`save_layers`) wired through the real paint path: while
    // fast-mode is engaged AND a tile actually re-rasterizes (motion dirties tiles),
    // the layer blur's `save_layer` is SKIPPED → save_layers == 0. At rest (full
    // fidelity), the very first cold raster of the leaf pushes the blur save_layer.
    let Some(mut state) = fresh_state() else {
        eprintln!("fast_mode blur-skip: no system-default Metal device — skipping");
        return;
    };

    // COLD frame at rest, full fidelity. The layer blur is now BAKED INTO the
    // effect-leaf snapshot (the per-tile-blur fix), not pushed as a live
    // `save_layer` per tile — so the cold frame BAKES the leaf (effect_rebakes > 0)
    // and the live `save_layers` blur counter stays 0 (the blur is in the bake).
    let (fast0, _saved0) = render_at(&mut state, 0.0, 0.0, 1.0);
    assert!(!fast0, "the cold rest frame is full fidelity (fast-mode off)");
    assert!(
        frame_metrics().effect_rebakes > 0,
        "the cold full-fidelity frame bakes the blur leaf's snapshot (blur baked in, not a live save_layer)"
    );

    settle_at_rest(&mut state);

    // SUSTAINED pan: drives fast-mode on AND keeps re-dirtying the leaf's tiles, so a
    // re-raster lands DURING fast-mode and the blur is skipped (save_layers == 0).
    let mut saw_engaged_skip = false;
    for f in 1..=12 {
        let (fast, saved) = render_at(&mut state, f as f32 * 120.0, 0.0, 1.0);
        if fast && saved == 0 {
            saw_engaged_skip = true;
        }
        // INVARIANT: a frame that pushed a blur save_layer was NEVER in fast-mode
        // (the body re-rastered with full fidelity) — i.e. fast-mode genuinely skips
        // the blur whenever it engages.
        if saved > 0 {
            assert!(
                !fast,
                "a frame that pushed the blur save_layer must NOT have been in fast-mode (frame {f}, save_layers {saved})"
            );
        }
    }
    assert!(
        saw_engaged_skip,
        "at least one fast-mode frame must have re-rasterized the blur leaf with the blur SKIPPED (save_layers==0)"
    );
}

#[test]
fn zoom_re_tiles_without_further_viewport_events() {
    // REGRESSION: the settle reindex used to be gated on `stable_frames`, which
    // advances ONLY in `set_viewport` (viewport events). A wheel-zoom ends by simply
    // not sending more events, so `stable_frames` froze at 0 and the re-tile NEVER
    // fired — the view stayed blurry (stretch climbing) until a later PAN resumed
    // `set_viewport`. The render-driven settle (`render_settle_frames`) + the
    // `retile_owed` keep-awake must re-tile after a zoom with NO further events.
    let Some(mut state) = fresh_state() else {
        eprintln!("zoom re-tile: no system-default Metal device — skipping");
        return;
    };
    settle_at_rest(&mut state); // settled, baked at scale 1.0

    // The LAST event of a wheel-zoom: jump to 2× and then send NOTHING more.
    state.set_viewport(0.0, 0.0, 2.0, SURFACE as f32, SURFACE as f32, 1.0);
    let clock = InstantClock { start: Instant::now() };

    // Drive frames with NO further set_viewport — the loop is kept awake by
    // `retile_owed`, the render-driven settle counter climbs, and the re-tile must
    // advance the bake scale to the live 2× (canonical index → re-tile is just a
    // `bake_scale` bump + a fresh schedule, no O(scene) reindex).
    for _ in 0..12 {
        state.render(16.0, &clock);
    }
    // The result is sharp: the blit stretch returned to ~1.0 (baked at the live 2×
    // scale), not stuck at ~2.0 (the old frozen-stable_frames blur) — proving the
    // view re-tiled with no further viewport events.
    let stretch = frame_metrics().blit_stretch_milli;
    assert!(
        stretch < 1150,
        "after a zoom + settle frames (no events) the view re-tiled to the live scale \
         (stretch ~1.0), got {stretch} (1000 = sharp, 2000 = 2× blurry)"
    );
}

#[test]
fn fast_zoom_re_tiles_mid_sweep_before_settling() {
    // A big continuous zoom must NOT stretch unboundedly. The settle gate alone
    // never fires during a sweep (the scale moves every frame), so the view used to
    // stretch to 100×+ (blur mush + blur blobs). The STRETCH BOUND must force a
    // re-tile mid-sweep once the live scale runs past MAX_BLIT_STRETCH (2×) — even
    // though the view is still "in motion" (render_settle_frames == 0).
    let Some(mut state) = fresh_state() else {
        eprintln!("fast-zoom stretch bound: no system-default Metal device — skipping");
        return;
    };
    settle_at_rest(&mut state); // baked at scale 1.0

    // Jump to 3× (> 2×) — the FIRST render is in-motion (settle counter resets), so
    // ONLY the stretch bound can trigger the re-tile here.
    state.set_viewport(0.0, 0.0, 3.0, SURFACE as f32, SURFACE as f32, 1.0);
    let clock = InstantClock { start: Instant::now() };
    state.render(16.0, &clock);
    // The stretch bound re-tiled THIS frame: the bake scale advanced to ~3×, so the
    // blit stretch dropped from 3× back to ~1.0 — not stuck stretched until the zoom
    // stops. (Canonical index → the re-tile is a `bake_scale` bump, no reindex flag.)
    let stretch = frame_metrics().blit_stretch_milli;
    assert!(
        stretch < 1150,
        "a zoom past 2× MUST re-tile mid-sweep (stretch bound) → stretch drops to ~1.0, \
         got {stretch} (3000 = stuck stretched 3×)"
    );
}

#[test]
fn presence_gesture_engages_fast_mode_immediately() {
    let Some(mut state) = fresh_state() else {
        eprintln!("fast_mode presence: no system-default Metal device — skipping");
        return;
    };
    settle_at_rest(&mut state);

    // A presence drag overlay = an active transform gesture. It must engage
    // fast-mode IMMEDIATELY (no magnitude / sustain gate) — the legitimate case.
    state.set_modifier(1, 5.0, 5.0);
    let clock = InstantClock { start: Instant::now() };
    state.render(16.0, &clock);
    assert!(
        state.fast_mode_active_for_test(),
        "a presence transform gesture engages fast-mode IMMEDIATELY (on the first gesture frame)"
    );
}

#[test]
fn first_full_frame_after_motion_has_restored_fidelity() {
    let Some(mut state) = fresh_state() else {
        eprintln!("fast-mode completion: no Metal device — skipping");
        return;
    };
    settle_at_rest(&mut state);
    state.set_modifier(1, 5.0, 5.0);
    let clock = InstantClock {
        start: Instant::now(),
    };
    state.render(1000.0, &clock);
    assert!(state.fast_mode_active_for_test());
    state.clean_modifiers();

    // Match the actual on-demand host: it stops at the FIRST Full, rather
    // than unconditionally driving extra idle frames as the gating tests do.
    for frame in 0..20 {
        let outcome = state.render(1000.0, &clock);
        if outcome == render_core::render::FrameType::Full {
            assert!(
                !state.fast_mode_active_for_test(),
                "Full on idle frame {frame} would let the host sleep before fidelity restoration"
            );
            return;
        }
    }
    panic!("motion must converge to a full-quality Full frame");
}

#[test]
fn first_full_pixels_do_not_change_with_extra_idle_frames() {
    let Some(mut state) = fresh_state() else {
        eprintln!("fast-mode pixels: no Metal device — skipping");
        return;
    };
    let mut scene = bulk_header(1);
    write_upsert(
        &mut scene,
        &core_bytes(
            1, 0, KIND_RECT, 200.3, 200.3, 160.4, 120.4,
            SECTION_BIT_FILLS | SECTION_BIT_EFFECTS,
        ),
        &[fills_section(RED), vec![0, 0]].concat(),
    );
    state.apply_deltas(&scene);
    settle_at_rest(&mut state);
    state.set_modifier(1, 5.0, 5.0);
    let clock = InstantClock {
        start: Instant::now(),
    };
    state.render(1000.0, &clock);
    state.clean_modifiers();
    let mut completed = false;
    for _ in 0..20 {
        if state.render(1000.0, &clock) == render_core::render::FrameType::Full {
            completed = true;
            break;
        }
    }
    assert!(completed);
    let first_full = state.read_screen_rgba_for_test();
    for _ in 0..8 {
        state.render(1000.0, &clock);
    }
    let settled = state.read_screen_rgba_for_test();
    let changed = first_full
        .chunks_exact(4)
        .zip(settled.chunks_exact(4))
        .filter(|(a, b)| a != b)
        .count();
    assert_eq!(
        changed, 0,
        "Full must not leave cached pixels waiting for an unscheduled fidelity restoration"
    );
}

#[test]
fn explicit_fast_mode_override_does_not_keep_the_host_awake_forever() {
    let Some(mut state) = fresh_state() else {
        eprintln!("fast-mode override completion: no Metal device — skipping");
        return;
    };
    settle_at_rest(&mut state);
    state.set_fast_mode(true);
    let clock = InstantClock {
        start: Instant::now(),
    };
    let mut completed = false;
    for _ in 0..20 {
        if state.render(1000.0, &clock) == render_core::render::FrameType::Full {
            completed = true;
            break;
        }
    }
    assert!(
        completed,
        "a caller-owned override must not schedule endless idle frames"
    );
    assert!(state.fast_mode_active_for_test());
}
