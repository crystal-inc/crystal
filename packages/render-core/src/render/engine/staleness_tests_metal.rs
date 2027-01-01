use super::*;
use crate::render::{FrameType, InstantClock};
use crate::scene::paint_data::{BlendMode, Fill, Paint};
use crate::scene::shape::Shape;
use crate::scene::shapes_pool::ROOT_PARENT;

fn fixture() -> RenderState {
    let (ctx, screen) =
        crate::platform::metal::offscreen_pair(1024, 768).expect("real Metal required");
    let mut state = RenderState::new(
        ctx,
        screen,
        Viewport {
            scale: 1.,
            dpr: 1.,
            surface_w: 1024.,
            surface_h: 768.,
            ..Default::default()
        },
    );
    crate::testing::configure_test_background(&mut state);
    for (id, x) in [(1, 80.), (2, 600.)] {
        state.pool.upsert(Shape {
            id,
            parent: ROOT_PARENT,
            x,
            y: 80.,
            w: 80.,
            h: 80.,
            fills: vec![Fill {
                visible: true,
                opacity: 1.,
                blend_mode: BlendMode::Normal,
                paint: Paint::Solid { rgba: 0x3366ffff },
            }],
            ..Default::default()
        });
    }
    super::super::tiles::reindex_grid(&mut state);
    state
}

fn settle(state: &mut RenderState) {
    let clock = InstantClock::default();
    let mut quiet = 0;
    for _ in 0..100 {
        let frame = state.render(1000., &clock);
        if frame == FrameType::Full {
            quiet += 1;
        } else {
            quiet = 0;
        }
        if quiet == 8 {
            return;
        }
    }
    panic!("small fixture failed to settle");
}

#[test]
fn empty_tile_keeps_coverage_without_a_surface_and_accepts_a_later_edit() {
    let mut state = fixture();
    settle(&mut state);
    let tile = (0, 1);
    let background = state.sample_pixels(100, 615, 1, 1);
    assert!(state.textures.contains(tile));
    assert!(
        state.textures.get(tile).is_none(),
        "a proven-empty tile retained a GPU surface"
    );
    let mut moved = state.pool.get(1).unwrap().clone();
    moved.y = 595.;
    state.pool.upsert(moved.clone());
    super::super::tiles::update_subtree_tiles(&mut state, 1);
    settle(&mut state);
    assert_eq!(
        state.sample_pixels(100, 615, 1, 1),
        [0x33, 0x66, 0xff, 0xff]
    );
    assert!(state.textures.get(tile).is_some());
    moved.y = 80.;
    state.pool.upsert(moved);
    super::super::tiles::update_subtree_tiles(&mut state, 1);
    settle(&mut state);
    assert_eq!(state.sample_pixels(100, 615, 1, 1), background);
    assert!(state.textures.contains(tile));
    assert!(state.textures.get(tile).is_none());
}

#[test]
fn public_zoom_rebake_cannot_report_stale_content_for_unchanged_scene() {
    let mut state = fixture();
    settle(&mut state);
    let epoch = state.content_epoch;
    let old_factor = state.bake_factors[&(0, 0)];
    let old_hash = state.tile_content_versions[&(0, 0)];
    assert_eq!(count_content_staleness(&mut state).0, 0);
    assert!(state.set_viewport(0., 0., 0.5, 1024., 768., 1.));
    settle(&mut state);
    assert_eq!(state.content_epoch, epoch, "zoom does not edit content");
    assert_ne!(state.bake_factors[&(0, 0)], old_factor);
    assert_ne!(
        state.tile_content_versions[&(0, 0)],
        old_hash,
        "same tile key now covers a larger world region"
    );
    let (stale, _visible) = count_content_staleness(&mut state);
    assert_eq!(
        stale, 0,
        "all visible tiles were freshly painted after zoom"
    );
}

#[test]
fn membership_change_invalidates_the_hash_without_authored_content_edit() {
    let mut state = fixture();
    settle(&mut state);
    let epoch = state.content_epoch;
    let membership = state.grid.membership_revision();
    assert_eq!(count_content_staleness(&mut state).0, 0);
    // Exercise the existing grid owner directly. Deferred glyph bounds can
    // change this dependency without an authored content edit.
    state.grid.insert(
        2,
        crate::tiles::grid::TileRange {
            min_col: 0,
            min_row: 0,
            max_col: 2,
            max_row: 1,
        },
    );
    assert_ne!(state.grid.membership_revision(), membership);
    assert_eq!(state.content_epoch, epoch);
    // A correctly reported hash must now describe the grid used by paint,
    // independently of whether the renderer has performed that repaint yet.
    let fresh = tile_content_hash(
        &state.grid,
        &state.pool,
        &state.modifiers,
        (0, 0),
        state.bake_factors[&(0, 0)],
    );
    assert_ne!(fresh, state.tile_content_versions[&(0, 0)]);
    let (stale, _visible) = count_content_staleness(&mut state);
    assert!(
        stale > 0,
        "changed candidate membership must invalidate the diagnostic memo"
    );
}

#[test]
fn newly_baked_content_is_reused_by_the_diagnostic_scan() {
    let mut state = fixture();
    state.render(1000., &InstantClock::default());
    assert!(crate::metrics::frame_metrics().tiles_painted > 0);
    assert_eq!(
        state.content_hash_recomputes_last, 0,
        "painting already computed each freshly valid hash"
    );
}

#[test]
fn unpainted_modifier_change_invalidates_the_memo_before_repaint() {
    let mut state = fixture();
    settle(&mut state);
    let membership = state.grid.membership_revision();
    assert!(state.set_modifier(1, 10., 0.));
    assert_eq!(state.grid.membership_revision(), membership);
    assert!(
        count_content_staleness(&mut state).0 > 0,
        "changed effective geometry must invalidate an otherwise identical grid/factor memo"
    );
    assert!(state.content_hash_recomputes_last > 0);
    settle(&mut state);
    assert_eq!(count_content_staleness(&mut state).0, 0);
}

#[test]
fn compositor_translation_fingerprints_the_committed_tile_contents() {
    let mut state = fixture();
    settle(&mut state);
    assert!(state.set_modifier_group(&[1, 2], 10., 0.));
    state.render(1000., &InstantClock::default());
    assert!(state.compositor_translation.is_some());
    assert_eq!(
        count_content_staleness(&mut state).0,
        0,
        "moving committed tile images must not fingerprint the overlay into their contents"
    );
}

#[test]
fn implicit_texture_pool_eviction_drops_diagnostic_metadata() {
    let mut state = fixture();
    let clock = crate::render::test_fixtures::FakeClock::new(0.);
    state.set_resource_budget(crate::budget::VramBudget::with_cap_bytes(8 << 20));
    state.render(16., &clock);
    // Pan a full pool by one column to force a slot to change hands.
    assert!(state.set_viewport(-512., 0., 1., 1024., 768., 1.));
    state.render(16., &clock);
    assert!(crate::metrics::frame_metrics().evictions > 0);
    assert_eq!(state.textures.len(), 4);
    assert!(
        state
            .content_hash_cache
            .entries
            .keys()
            .all(|tile| state.textures.contains(*tile)),
        "diagnostic metadata must follow implicitly reclaimed texture slots"
    );
}

#[test]
fn bulk_scene_replacement_drops_all_previous_diagnostic_metadata() {
    let mut state = fixture();
    settle(&mut state);
    assert!(!state.content_hash_cache.entries.is_empty());
    let (bulk, _) = crate::testing::tiny_scene_delta_v2();
    assert_eq!(state.apply_deltas(&bulk), 0);
    assert!(state.textures.is_empty());
    assert!(state.content_hash_cache.entries.is_empty());
    settle(&mut state);
    assert_eq!(count_content_staleness(&mut state).0, 0);
}

#[test]
fn reopening_after_idle_disposal_reproduces_the_retained_scene() {
    let mut state = fixture();
    let bulk = crate::testing::grid_scene_delta_v2(21, 16);
    assert_eq!(state.apply_deltas(&bulk), 0);
    settle(&mut state);
    let retained = state.sample_pixels(0, 0, 1024, 768);
    assert_eq!(retained.len(), 1024 * 768 * 4);
    assert!(retained
        .chunks_exact(4)
        .any(|p| p == [0x33, 0x66, 0xcc, 0xff]));
    assert!(state.retire_closed_scene());
    state.clear_derived_resources();
    while state.trim_cache_step(0) {}
    assert!(state.pool.get(1).is_none());
    assert_eq!(state.apply_deltas(&bulk), 0);
    settle(&mut state);
    assert!(retained == state.sample_pixels(0, 0, 1024, 768));
}

/// Also when the canvas holds no more than an ordinary one may: a movement that
/// needed less memory must not keep more of it than one that needed a lot.
#[test]
fn a_rest_gives_back_scratch_of_any_size() {
    use skia_safe::gpu::{surfaces, Budgeted, SurfaceOrigin};
    let mut state = fixture();
    settle(&mut state);
    let info = skia_safe::ImageInfo::new_n32_premul((1024, 1024), None);
    let mut scratch: Vec<_> = (0..40)
        .map(|_| {
            let origin = SurfaceOrigin::TopLeft;
            let ctx = &mut state.ctx;
            surfaces::render_target(ctx, Budgeted::Yes, &info, None, origin, None, false, None)
                .unwrap()
        })
        .collect();
    // Skia makes the texture of a surface once something is drawn.
    for surface in &mut scratch {
        surface.canvas().clear(skia_safe::Color::RED);
    }
    state.ctx.flush_submit_and_sync_cpu().unwrap();
    drop(scratch);
    let held = |state: &RenderState| state.ctx.resource_cache_usage().resource_bytes;
    let before = held(&state);
    assert!(before < crate::budget::VramBudget::desktop().skia_cache_limit_bytes());
    assert!(state.may_have_excess_scratch());
    while state.trim_idle_cache_step() {}
    assert!(held(&state) + (100 << 20) < before);
    assert!(!state.may_have_excess_scratch());
}
