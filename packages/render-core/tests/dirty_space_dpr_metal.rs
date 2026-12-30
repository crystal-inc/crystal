//! A pan at either display scale exposes the same four device tiles, far
//! enough from the origin to catch a mix of world and raster coordinates.
#![cfg(all(target_os = "macos", feature = "metal"))]

use render_core::budget::VramBudget;
use render_core::delta::generated_layout_v2::{KIND_ELLIPSE, SECTION_BIT_FILLS};
use render_core::metrics::frame_metrics;
use render_core::platform::metal::offscreen_pair;
use render_core::render::{InstantClock, RenderState, Viewport};
use render_core::testing::delta::{bulk_header, core_bytes, solid_fills, write_upsert};

fn check_visible_edges(dpr: f32) {
    let pan = -4096.0 / dpr;
    let xy = 4200.0 / dpr;
    let mut scene = bulk_header(1);
    write_upsert(
        &mut scene,
        &core_bytes(1, 0, KIND_ELLIPSE, xy, xy, 200., 200., SECTION_BIT_FILLS),
        &solid_fills(0xff0000ff),
    );
    let make = || {
        let (ctx, screen) = offscreen_pair(1024, 1024)?;
        let viewport = Viewport {
            tx: pan,
            ty: pan,
            scale: 1.,
            dpr,
            surface_w: 1024.,
            surface_h: 1024.,
        };
        let mut state = RenderState::with_budget(ctx, screen, viewport, VramBudget::desktop());
        render_core::testing::configure_test_background(&mut state);
        assert_eq!(state.apply_deltas(&scene), 0);
        Some(state)
    };
    let (Some(mut moving), Some(mut reference)) = (make(), make()) else {
        return;
    };
    let clock = InstantClock::new();
    moving.set_fast_mode(true);
    for _ in 0..8 {
        moving.render(1000., &clock);
        reference.render(1000., &clock);
    }
    let sharp = reference.read_screen_rgba_for_test();
    assert_eq!(sharp.len(), 1024 * 1024 * 4);
    assert_eq!(moving.visible_cached_tile_count(), 4);
    assert!(
        moving.read_screen_rgba_for_test() != sharp,
        "edges must start aliased"
    );

    moving.set_fast_mode(false);
    let mut repainted = 0;
    for _ in 0..10 {
        moving.render(1000., &clock);
        repainted += frame_metrics().tiles_rerastered;
    }
    assert!(repainted > 0);
    assert!(
        moving.read_screen_rgba_for_test() == sharp,
        "settled edges must match a fresh draw"
    );
}

#[test]
fn fast_mode_settle_rebakes_visible_tiles_at_dpr_1() {
    check_visible_edges(1.);
}

#[test]
fn fast_mode_settle_rebakes_visible_tiles_at_dpr_2() {
    check_visible_edges(2.);
}
