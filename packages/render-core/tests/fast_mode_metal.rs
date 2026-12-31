//! INTERACTION FAST-MODE engage-gating test (B1 flicker fix). Drives a real
//! `RenderState` over an offscreen Metal surface with a blur-leaf scene and asserts
//! that fast-mode (which drops shadows/blur/AA) engages ONLY on SIGNIFICANT,
//! SUSTAINED viewport motion: NOT on a tiny nudge or a single-frame jitter. This
//! is the fix for the profiler-confirmed flicker where blur popped ON/OFF 64 times
//! over a 31s session because ANY pan/zoom delta engaged fast-mode.
//!
//! PRIMARY SIGNAL: `RenderState::fast_mode_active_for_test()`, the last frame's
//! fast-mode decision. It tests the engage-gating logic directly, robust against
//! tile-cache raster timing (the `save_layers` tally is only nonzero on frames that
//! actually RE-RASTERIZE, which a cached-at-rest tile does not, so it can't be the
//! per-frame rest signal). SECONDARY SIGNAL: `frame_metrics().save_layers`, the
//! per-frame `saveLayer` tally the profiler tracked, asserted on the motion frames
//! that DO re-raster, confirming the effect passes run / are skipped accordingly.
//!
//! Cases:
//!   (a) SMALL per-frame viewport delta (below the engage threshold) does NOT
//!       engage fast-mode: effects keep drawing.
//!   (b) BRIEF (1-frame) significant motion does NOT flip: the sustain/hysteresis
//!       window holds full fidelity until the motion persists.
//!   (c) LARGE / SUSTAINED viewport pan + zoom DO engage fast-mode (the ARCH-2
//!       heavy-zoom behavior preserved), and a SETTLE restores full fidelity.
//!   (d) A PRESENCE gesture (`set_modifier`) engages fast-mode IMMEDIATELY (the
//!       legitimate active-transform case: no magnitude / sustain gate).
//!
//! Skipped (logged, not failed) on a headless box with no system-default Metal
//! device, exactly like the golden/bench/eviction native tests.

#![cfg(all(target_os = "macos", feature = "metal"))]

use render_core::budget::VramBudget;
use render_core::delta::generated_layout_v2::{
    EFFECT_BLUR, KIND_RECT, SECTION_BIT_EFFECTS, SECTION_BIT_FILLS,
};
use render_core::metrics::frame_metrics;
use render_core::platform::metal::offscreen_pair;
use render_core::render::InstantClock;
use render_core::render::{RenderState, Viewport};
use render_core::testing::delta::{bulk_header, core_bytes, solid_fills, write_upsert};

const SURFACE: i32 = 1024;
const RED: u32 = 0xFF0000FF;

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

/// A single RECT leaf carrying a LAYER BLUR: the effects payload that drops out
/// under fast-mode. Modest size so the whole leaf is visible in the 1024² viewport.
fn blur_leaf() -> Vec<u8> {
    let mut s = solid_fills(RED);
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

/// Drive one frame at an explicit viewport (real 16ms budget so the timeslice is
/// live), returning `(fast_mode_active, save_layers)` for THIS frame.
fn render_at(state: &mut RenderState, x: f32, y: f32, scale: f32) -> (bool, u32) {
    state.set_viewport(x, y, scale, SURFACE as f32, SURFACE as f32, 1.0);
    let clock = InstantClock::new();
    state.render(16.0, &clock);
    (
        state.fast_mode_active_for_test(),
        frame_metrics().save_layers,
    )
}

fn fresh_state() -> Option<RenderState> {
    let (ctx, screen) = offscreen_pair(SURFACE, SURFACE)?;
    let viewport = Viewport {
        scale: 1.0,
        dpr: 1.0,
        surface_w: SURFACE as f32,
        surface_h: SURFACE as f32,
        ..Viewport::default()
    };
    // Roomy cap so nothing is evicted. This test isolates fast-mode gating.
    let mut state = RenderState::with_budget(ctx, screen, viewport, VramBudget::desktop());
    render_core::testing::configure_test_background(&mut state);
    state.apply_deltas(&blur_leaf());
    Some(state)
}

/// Settle the state to a steady rest (a few idle frames) and assert fast-mode is
/// OFF: the baseline every case starts from.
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
        eprintln!("fast_mode small-delta: no system-default Metal device, skipping");
        return;
    };
    settle_at_rest(&mut state);

    // SMALL per-frame pan: 2 world px at scale·dpr 1 = 2 device px, well under the
    // 6-device-px engage threshold. NONE of these frames may engage fast-mode.
    for f in 0..8 {
        let (fast, _) = render_at(&mut state, f as f32 * 2.0, 0.0, 1.0);
        assert!(
            !fast,
            "a small per-frame pan ({} world px) must NOT engage fast-mode: effects keep drawing, got fast on frame {f}",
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
        eprintln!("fast_mode brief-motion: no system-default Metal device, skipping");
        return;
    };
    settle_at_rest(&mut state);

    // ONE big pan frame (200 device px: well over threshold) then immediately back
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
        eprintln!("fast_mode large-pan: no system-default Metal device, skipping");
        return;
    };
    settle_at_rest(&mut state);

    // A SUSTAINED continuous pan sweep: a large delta EVERY frame (a real drag-pan).
    // After the sustain window (2 frames) fast-mode must engage. On a frame where a
    // tile re-rasterizes during fast-mode, the blur is skipped → save_layers == 0
    // (the effect-skip we want); the ARCH-2 heavy-zoom behavior.
    let mut engaged = false;
    for f in 1..=8 {
        // 120 device px / frame: far over the 6-px threshold, every frame.
        let (fast, _) = render_at(&mut state, f as f32 * 120.0, 0.0, 1.0);
        if fast {
            engaged = true;
        }
    }
    assert!(
        engaged,
        "a sustained continuous pan sweep MUST engage fast-mode: the ARCH-2 jank fix"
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
        "after the sweep settles, full-fidelity effects return (fast-mode clears): the settle re-bake"
    );
}

#[test]
fn large_sustained_zoom_engages_fast_mode() {
    let Some(mut state) = fresh_state() else {
        eprintln!("fast_mode large-zoom: no system-default Metal device, skipping");
        return;
    };
    settle_at_rest(&mut state);

    // A continuous zoom sweep: ~12%/frame (well over the 3% engage ratio), sustained.
    // ARCH-2's heavy-scene continuous zoom: fast-mode must engage so it stays smooth.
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
        "a sustained continuous zoom sweep MUST engage fast-mode: ARCH-2's heavy-zoom jank fix preserved"
    );
}

#[test]
fn fast_mode_skips_blur_when_a_tile_rerasters_under_motion() {
    // The secondary signal (`save_layers`) wired through the real paint path: while
    // fast-mode is engaged AND a tile actually re-rasterizes (motion dirties tiles),
    // the layer blur's `save_layer` is SKIPPED → save_layers == 0. At rest (full
    // fidelity), the very first cold raster of the leaf pushes the blur save_layer.
    let Some(mut state) = fresh_state() else {
        eprintln!("fast_mode blur-skip: no system-default Metal device, skipping");
        return;
    };

    // COLD frame at rest, full fidelity. The layer blur is now BAKED INTO the
    // effect-leaf snapshot (the per-tile-blur fix), not pushed as a live
    // `save_layer` per tile, so the cold frame BAKES the leaf (effect_rebakes > 0)
    // and the live `save_layers` blur counter stays 0 (the blur is in the bake).
    let (fast0, _saved0) = render_at(&mut state, 0.0, 0.0, 1.0);
    assert!(
        !fast0,
        "the cold rest frame is full fidelity (fast-mode off)"
    );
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
        // (the body re-rastered with full fidelity), i.e. fast-mode genuinely skips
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
    // fired: the view stayed blurry (stretch climbing) until a later PAN resumed
    // `set_viewport`. The render-driven settle (`render_settle_frames`) + the
    // `retile_owed` keep-awake must re-tile after a zoom with NO further events.
    let Some(mut state) = fresh_state() else {
        eprintln!("zoom re-tile: no system-default Metal device, skipping");
        return;
    };
    settle_at_rest(&mut state); // settled, baked at scale 1.0

    // The LAST event of a wheel-zoom: jump to 2× and then send NOTHING more.
    state.set_viewport(0.0, 0.0, 2.0, SURFACE as f32, SURFACE as f32, 1.0);
    let clock = InstantClock::new();

    // Drive frames with NO further set_viewport: the loop is kept awake by
    // `retile_owed`, the render-driven settle counter climbs, and the re-tile must
    // advance the bake scale to the live 2× (canonical index → re-tile is just a
    // `bake_scale` bump + a fresh schedule, no O(scene) reindex).
    for _ in 0..12 {
        state.render(16.0, &clock);
    }
    // The result is sharp: the blit stretch returned to ~1.0 (baked at the live 2×
    // scale), not stuck at ~2.0 (the old frozen-stable_frames blur), proving the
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
    // re-tile mid-sweep once the live scale runs past MAX_BLIT_STRETCH (2×), even
    // though the view is still "in motion" (render_settle_frames == 0).
    let Some(mut state) = fresh_state() else {
        eprintln!("fast-zoom stretch bound: no system-default Metal device, skipping");
        return;
    };
    settle_at_rest(&mut state); // baked at scale 1.0

    // Jump to 3× (> 2×): the FIRST render is in-motion (settle counter resets), so
    // ONLY the stretch bound can trigger the re-tile here.
    state.set_viewport(0.0, 0.0, 3.0, SURFACE as f32, SURFACE as f32, 1.0);
    let clock = InstantClock::new();
    state.render(16.0, &clock);
    // The stretch bound re-tiled THIS frame: the bake scale advanced to ~3×, so the
    // blit stretch dropped from 3× back to ~1.0, not stuck stretched until the zoom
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
        eprintln!("fast_mode presence: no system-default Metal device, skipping");
        return;
    };
    settle_at_rest(&mut state);

    // A presence drag overlay = an active transform gesture. It must engage
    // fast-mode IMMEDIATELY (no magnitude / sustain gate): the legitimate case.
    assert!(state.set_modifier_group(&[1], 5.0, 5.0));
    let clock = InstantClock::new();
    state.render(16.0, &clock);
    assert!(
        state.fast_mode_active_for_test(),
        "a presence transform gesture engages fast-mode IMMEDIATELY (on the first gesture frame)"
    );
}

#[test]
fn first_full_frame_after_motion_has_restored_fidelity() {
    let Some(mut state) = fresh_state() else {
        eprintln!("fast-mode completion: no Metal device, skipping");
        return;
    };
    settle_at_rest(&mut state);
    assert!(state.set_modifier_group(&[1], 5.0, 5.0));
    let clock = InstantClock::new();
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
        eprintln!("fast-mode pixels: no Metal device, skipping");
        return;
    };
    let mut scene = bulk_header(1);
    write_upsert(
        &mut scene,
        &core_bytes(
            1,
            0,
            KIND_RECT,
            200.3,
            200.3,
            160.4,
            120.4,
            SECTION_BIT_FILLS | SECTION_BIT_EFFECTS,
        ),
        &[solid_fills(RED), vec![0, 0]].concat(),
    );
    state.apply_deltas(&scene);
    settle_at_rest(&mut state);
    state.set_modifier(1, 5.0, 5.0);
    let clock = InstantClock::new();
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

/// Tiles painted during a fast pan have their edges aliased. One painted ahead of the
/// view must not keep them when a slow pan, too slow to count as motion, shows it.
#[test]
fn a_slow_pan_shows_no_edge_left_aliased_by_the_fast_one_before_it() {
    let bars = || {
        let mut state = fresh_state()?;
        let mut scene = bulk_header(80);
        for id in 1..=80 {
            let (x, y) = (50.0 * id as f32 + 0.3, 20.7);
            write_upsert(
                &mut scene,
                &core_bytes(id, 0, KIND_RECT, x, y, 42.6, 400.5, SECTION_BIT_FILLS),
                &solid_fills(RED),
            );
        }
        assert_eq!(state.apply_deltas(&scene), 0);
        Some(state)
    };
    let (Some(mut panned), Some(mut fresh)) = (bars(), bars()) else {
        eprintln!("fast-mode pixels: no Metal device, skipping");
        return;
    };
    let clock = InstantClock::new();
    let view = |state: &mut RenderState, x: f32| {
        state.set_viewport(x, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
        state.render(1000.0, &clock);
        frame_metrics().tiles_painted
    };
    view(&mut panned, 0.0);
    let while_moving: u32 = (1..=10)
        .map(|step| view(&mut panned, -100.0 * step as f32))
        .sum();
    assert!(
        while_moving > 0,
        "the fast pan paints tiles ahead of the view"
    );
    for _ in 0..24 {
        view(&mut panned, -1000.0);
    }
    for step in 1..=250 {
        view(&mut panned, -1000.0 - 4.0 * step as f32);
    }
    let still = |state: &mut RenderState| {
        for _ in 0..24 {
            view(state, -2000.0);
        }
        state.read_screen_rgba_for_test()
    };
    assert!(still(&mut panned) == still(&mut fresh));
}

#[test]
fn explicit_fast_mode_override_does_not_keep_the_host_awake_forever() {
    let Some(mut state) = fresh_state() else {
        eprintln!("fast-mode override completion: no Metal device, skipping");
        return;
    };
    settle_at_rest(&mut state);
    state.set_fast_mode(true);
    let clock = InstantClock::new();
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

// Explicit CLEAN owns only presence's quality lifetime. These owner-level
// controls intentionally drive RenderState::render, including modifier flush,
// instead of testing a detached counter model.
fn terminal_quality_frame(
    state: &mut RenderState,
    x: f32,
    y: f32,
    scale: f32,
) -> render_core::render::FrameType {
    state.set_viewport(x, y, scale, SURFACE as f32, SURFACE as f32, 1.0);
    let clock = InstantClock::new();
    state.render(1000.0, &clock)
}

#[test]
fn explicit_clean_restores_full_quality_in_its_first_render_including_live_flush() {
    let Some(mut state) = fresh_state() else {
        return;
    };
    settle_at_rest(&mut state);
    assert!(state.set_modifier_box(1, 223.3, 211.7, 170.4, 133.6, 12.0, 0.0, false));
    terminal_quality_frame(&mut state, 0.0, 0.0, 1.0);
    assert!(state.fast_mode_active_for_test());
    assert!(state.clean_modifiers());
    // Cleanup leaves pending committed reindex work. The pre-frame flush must
    // not turn this ended presence gesture back on.
    terminal_quality_frame(&mut state, 0.0, 0.0, 1.0);
    assert!(!state.fast_mode_active_for_test());
}

#[test]
fn explicit_clean_before_first_preview_is_terminal_and_repeated_clean_is_noop() {
    let Some(mut state) = fresh_state() else {
        return;
    };
    settle_at_rest(&mut state);
    assert!(
        !state.clean_modifiers(),
        "empty CLEAN at rest is still a no-op"
    );
    assert!(state.set_modifier_group(&[1], 5.0, 5.0));
    assert!(state.clean_modifiers());
    assert!(
        !state.clean_modifiers(),
        "second CLEAN retains the terminal event"
    );
    terminal_quality_frame(&mut state, 0.0, 0.0, 1.0);
    assert!(!state.fast_mode_active_for_test());
    assert!(!state.clean_modifiers());
}

#[test]
fn successful_new_presence_after_clean_cancels_terminal_even_before_a_render() {
    let Some(mut state) = fresh_state() else {
        return;
    };
    settle_at_rest(&mut state);
    assert!(state.set_modifier_group(&[1], 5.0, 5.0));
    assert!(state.clean_modifiers());
    assert!(state.set_modifier_group(&[1], 9.0, 7.0));
    terminal_quality_frame(&mut state, 0.0, 0.0, 1.0);
    assert!(state.fast_mode_active_for_test());
    assert!(state.clean_modifiers());
    assert!(state.set_modifier_box(1, 221.0, 213.0, 170.0, 130.0, 0.0, 0.0, false));
    terminal_quality_frame(&mut state, 0.0, 0.0, 1.0);
    assert!(state.fast_mode_active_for_test());
}

#[test]
fn rejected_or_empty_presence_write_after_clean_does_not_cancel_terminal() {
    let Some(mut state) = fresh_state() else {
        return;
    };
    settle_at_rest(&mut state);
    assert!(state.set_modifier_group(&[1], 5.0, 5.0));
    terminal_quality_frame(&mut state, 0.0, 0.0, 1.0);
    assert!(state.clean_modifiers());
    assert!(!state.set_modifier_group(&[], 9.0, 7.0));
    assert!(!state.update_modifier_group(9.0, 7.0));
    terminal_quality_frame(&mut state, 0.0, 0.0, 1.0);
    assert!(!state.fast_mode_active_for_test());
}

#[test]
fn silent_presence_without_clean_keeps_the_four_frame_idle_window() {
    let Some(mut state) = fresh_state() else {
        return;
    };
    settle_at_rest(&mut state);
    assert!(state.set_modifier_group(&[1], 5.0, 5.0));
    terminal_quality_frame(&mut state, 0.0, 0.0, 1.0);
    assert!(state.fast_mode_active_for_test());
    for idle_frame in 1..=4 {
        terminal_quality_frame(&mut state, 0.0, 0.0, 1.0);
        assert_eq!(state.fast_mode_active_for_test(), idle_frame < 4);
    }
}

#[test]
fn clean_during_sustained_pan_preserves_viewport_idle_window() {
    let Some(mut state) = fresh_state() else {
        return;
    };
    settle_at_rest(&mut state);
    terminal_quality_frame(&mut state, 40.0, 0.0, 1.0);
    assert!(
        !state.fast_mode_active_for_test(),
        "first viewport tick is below sustain"
    );
    assert!(state.set_modifier_group(&[1], 5.0, 5.0));
    terminal_quality_frame(&mut state, 80.0, 0.0, 1.0);
    assert!(state.fast_mode_active_for_test());
    assert!(state.clean_modifiers());
    // CLEAN must not reset the viewport sustain counter or pending motion latch.
    terminal_quality_frame(&mut state, 120.0, 0.0, 1.0);
    assert!(state.fast_mode_active_for_test());
    for idle_frame in 1..=4 {
        terminal_quality_frame(&mut state, 120.0, 0.0, 1.0);
        assert_eq!(state.fast_mode_active_for_test(), idle_frame < 4);
    }
}

#[test]
fn clean_preserves_both_explicit_override_values_and_clear_uses_ended_presence() {
    let Some(mut state) = fresh_state() else {
        return;
    };
    settle_at_rest(&mut state);
    for forced in [true, false] {
        state.set_fast_mode(forced);
        assert!(state.set_modifier_group(&[1], 5.0, 5.0));
        terminal_quality_frame(&mut state, 0.0, 0.0, 1.0);
        assert_eq!(state.fast_mode_active_for_test(), forced);
        assert!(state.clean_modifiers());
        terminal_quality_frame(&mut state, 0.0, 0.0, 1.0);
        assert_eq!(state.fast_mode_active_for_test(), forced);
        assert!(!state.clean_modifiers());
        state.clear_fast_mode();
        terminal_quality_frame(&mut state, 0.0, 0.0, 1.0);
        assert!(!state.fast_mode_active_for_test());
    }
}

#[test]
fn clean_does_not_shorten_zoom_retile_or_its_viewport_quality_window() {
    let Some(mut state) = fresh_state() else {
        return;
    };
    let Some(mut reference) = fresh_state() else {
        return;
    };
    settle_at_rest(&mut state);
    settle_at_rest(&mut reference);
    terminal_quality_frame(&mut state, 0.0, 0.0, 1.5);
    assert!(state.set_modifier_group(&[1], 5.0, 5.0));
    terminal_quality_frame(&mut state, 0.0, 0.0, 3.0);
    assert!(state.fast_mode_active_for_test());
    assert!(state.clean_modifiers());
    terminal_quality_frame(&mut state, 0.0, 0.0, 3.0);
    assert!(
        state.fast_mode_active_for_test(),
        "viewport idle frame 1 remains fast"
    );
    for _ in 0..12 {
        terminal_quality_frame(&mut state, 0.0, 0.0, 3.0);
        terminal_quality_frame(&mut reference, 0.0, 0.0, 3.0);
    }
    assert!(!state.fast_mode_active_for_test());
    assert_eq!(frame_metrics().bake_scale_milli, 3000);
    assert_eq!(
        state.read_screen_rgba_for_test(),
        reference.read_screen_rgba_for_test()
    );
}

#[test]
fn canonical_delta_then_clean_paints_full_quality_once_and_matches_fresh_pixels() {
    let Some(mut state) = fresh_state() else {
        return;
    };
    let Some(mut reference) = fresh_state() else {
        return;
    };
    settle_at_rest(&mut state);
    assert!(state.set_modifier_group(&[1], 5.0, 5.0));
    terminal_quality_frame(&mut state, 0.0, 0.0, 1.0);
    let mut committed = bulk_header(1);
    write_upsert(
        &mut committed,
        &core_bytes(
            1,
            0,
            KIND_RECT,
            205.3,
            205.7,
            160.4,
            120.4,
            SECTION_BIT_FILLS | SECTION_BIT_EFFECTS,
        ),
        &[solid_fills(RED), vec![0, 0]].concat(),
    );
    state.apply_deltas(&committed);
    reference.apply_deltas(&committed);
    assert!(state.clean_modifiers());
    let outcome = terminal_quality_frame(&mut state, 0.0, 0.0, 1.0);
    assert!(
        !state.fast_mode_active_for_test(),
        "release renders full AA immediately"
    );
    assert_eq!(outcome, render_core::render::FrameType::Partial);
    let release_pixels = state.read_screen_rgba_for_test();
    let mut completed = false;
    for _ in 0..8 {
        let outcome = terminal_quality_frame(&mut state, 0.0, 0.0, 1.0);
        assert!(
            release_pixels == state.read_screen_rgba_for_test(),
            "tile catchup must preserve the first full-quality release image"
        );
        if completed {
            assert_eq!(
                frame_metrics().tiles_rerastered,
                0,
                "no later presence falling-edge bake"
            );
        }
        completed |= outcome == render_core::render::FrameType::Full;
    }
    assert!(completed, "the release tile schedule must converge");
    assert_eq!(release_pixels, state.read_screen_rgba_for_test());
    for _ in 0..8 {
        terminal_quality_frame(&mut reference, 0.0, 0.0, 1.0);
    }
    assert_eq!(release_pixels, reference.read_screen_rgba_for_test());
}

#[test]
fn repeated_empty_clean_after_committed_cleanup_flush_keeps_noop_wake_semantics() {
    let Some(mut state) = fresh_state() else {
        return;
    };
    settle_at_rest(&mut state);
    assert!(state.set_modifier_box(1, 220.0, 213.0, 170.0, 130.0, 0.0, 0.0, false));
    terminal_quality_frame(&mut state, 0.0, 0.0, 1.0);
    assert!(state.clean_modifiers());
    // A delta resolves the cleanup reindex before render and internally raises
    // the ordinary presence latch. The second CLEAN remains an idempotent no-op.
    state.apply_deltas(&blur_leaf());
    assert!(!state.clean_modifiers());
    terminal_quality_frame(&mut state, 0.0, 0.0, 1.0);
    assert!(!state.fast_mode_active_for_test());
}

#[test]
fn new_per_node_translation_and_corner_after_clean_cancel_terminal() {
    let Some(mut state) = fresh_state() else {
        return;
    };
    // Two roots make the per-node translation a live-raster fallback, retaining
    // its existing flush-based engage behavior rather than changing the
    // compositor-only full-root translation policy.
    let mut scene = bulk_header(2);
    for (id, x) in [(1, 200.0), (2, 420.0)] {
        write_upsert(
            &mut scene,
            &core_bytes(id, 0, KIND_RECT, x, 200.0, 160.0, 120.0, SECTION_BIT_FILLS),
            &solid_fills(RED),
        );
    }
    state.apply_deltas(&scene);
    settle_at_rest(&mut state);
    assert!(state.set_modifier_group(&[1, 2], 5.0, 5.0));
    assert!(state.clean_modifiers());
    assert!(state.set_modifier(1, 11.0, 7.0));
    terminal_quality_frame(&mut state, 0.0, 0.0, 1.0);
    assert!(
        state.fast_mode_active_for_test(),
        "accepted per-node flush restarts presence"
    );
    assert!(state.clean_modifiers());
    assert!(state.set_modifier_corner(1, [3.0, 4.0, 5.0, 6.0]));
    terminal_quality_frame(&mut state, 0.0, 0.0, 1.0);
    assert!(
        state.fast_mode_active_for_test(),
        "accepted corner write restarts presence"
    );
}

#[test]
fn settling_a_pan_over_full_quality_tiles_does_not_rasterize_them_again() {
    let Some((ctx, screen)) = offscreen_pair(SURFACE, SURFACE) else {
        return;
    };
    let mut state = RenderState::new(
        ctx,
        screen,
        Viewport {
            scale: 1.0,
            dpr: 1.0,
            surface_w: SURFACE as f32,
            surface_h: SURFACE as f32,
            ..Viewport::default()
        },
    );
    render_core::testing::configure_test_background(&mut state);
    assert_eq!(
        state.apply_deltas(&render_core::testing::grid_scene_delta_v2(20, 10)),
        0
    );
    for _ in 0..8 {
        render_at(&mut state, 32., 0., 1.);
    }
    let initial = state.read_screen_rgba_for_test();
    for x in [64., 96., 64., 32.] {
        render_at(&mut state, x, 0., 1.);
        assert_eq!(frame_metrics().tiles_painted, 0, "warm pan");
    }
    assert!(state.fast_mode_active_for_test());
    for _ in 0..6 {
        render_at(&mut state, 32., 0., 1.);
        assert_eq!(frame_metrics().tiles_painted, 0, "settle");
    }
    assert!(!state.fast_mode_active_for_test());
    assert!(state.read_screen_rgba_for_test() == initial);
}

#[test]
fn settling_a_pan_with_new_fast_pixels_matches_a_fresh_frame() {
    use render_core::render::FrameType;
    let Some(mut moving) = fresh_state() else {
        return;
    };
    let Some(mut reference) = fresh_state() else {
        return;
    };
    let mut scene = bulk_header(70);
    for id in 1..=70 {
        write_upsert(
            &mut scene,
            &core_bytes(
                id,
                0,
                KIND_RECT,
                50. * id as f32 + 0.3,
                120.7,
                42.6,
                90.5,
                SECTION_BIT_FILLS,
            ),
            &solid_fills(RED),
        );
    }
    let clock = InstantClock::new();
    let drain = |state: &mut RenderState| {
        for _ in 0..30 {
            if state.render(1000., &clock) == FrameType::Full {
                return;
            }
        }
        panic!("pan did not settle");
    };
    assert_eq!(moving.apply_deltas(&scene), 0);
    drain(&mut moving);
    let mut fast_paints = 0;
    for step in 1..=9 {
        moving.set_viewport(
            -200.25 * step as f32,
            0.,
            1.,
            SURFACE as f32,
            SURFACE as f32,
            1.,
        );
        moving.render(1000., &clock);
        if moving.fast_mode_active_for_test() {
            fast_paints += frame_metrics().tiles_painted;
        }
    }
    assert!(fast_paints > 0);
    drain(&mut moving);
    reference.set_viewport(-200.25 * 9., 0., 1., SURFACE as f32, SURFACE as f32, 1.);
    assert_eq!(reference.apply_deltas(&scene), 0);
    drain(&mut reference);
    assert!(moving.read_screen_rgba_for_test() == reference.read_screen_rgba_for_test());
}
