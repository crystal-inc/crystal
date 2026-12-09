#![cfg(all(target_os = "macos", feature = "metal"))]

use render_core::budget::VramBudget;
use render_core::delta::generated_layout_v2::{
    BLEND_NORMAL, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION, HEADER_FLAG_BULK,
    KIND_FRAME, KIND_RECT, OFFSET_BLENDMODE, OFFSET_FLAGS, OFFSET_H, OFFSET_ID, OFFSET_KIND,
    OFFSET_OPACITY, OFFSET_PARENT, OFFSET_SECTIONMASK, OFFSET_W, OFFSET_X, OFFSET_Y,
    OFFSET__RESERVED, OP_UPSERT, PAINT_SOLID, SECTION_BIT_FILLS, UPSERT_CORE_SIZE,
};
use render_core::metrics::frame_metrics;
use render_core::render::{InstantClock, RenderState, Viewport};

const SURFACE: i32 = 512;

fn rect_core(id: u32, x: f32, y: f32, color: u32) -> Vec<u8> {
    rect_core_under(id, 0, x, y, color)
}

fn rect_core_under(id: u32, parent: u32, x: f32, y: f32, color: u32) -> Vec<u8> {
    let mut core = vec![0u8; UPSERT_CORE_SIZE];
    core[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&id.to_le_bytes());
    core[OFFSET_PARENT..OFFSET_PARENT + 4].copy_from_slice(&parent.to_le_bytes());
    core[OFFSET_KIND] = KIND_RECT;
    core[OFFSET_FLAGS] = CORE_FLAG_VISIBLE;
    core[OFFSET_BLENDMODE] = BLEND_NORMAL;
    core[OFFSET_X..OFFSET_X + 4].copy_from_slice(&x.to_le_bytes());
    core[OFFSET_Y..OFFSET_Y + 4].copy_from_slice(&y.to_le_bytes());
    core[OFFSET_W..OFFSET_W + 4].copy_from_slice(&96.0f32.to_le_bytes());
    core[OFFSET_H..OFFSET_H + 4].copy_from_slice(&72.0f32.to_le_bytes());
    core[OFFSET_OPACITY..OFFSET_OPACITY + 4].copy_from_slice(&1.0f32.to_le_bytes());
    core[OFFSET_SECTIONMASK..OFFSET_SECTIONMASK + 2]
        .copy_from_slice(&SECTION_BIT_FILLS.to_le_bytes());
    core[OFFSET__RESERVED..OFFSET__RESERVED + 4].copy_from_slice(&0u32.to_le_bytes());

    let mut fills = Vec::new();
    fills.extend_from_slice(&1u16.to_le_bytes());
    fills.push(1);
    fills.push(BLEND_NORMAL);
    fills.extend_from_slice(&[0u8; 2]);
    fills.extend_from_slice(&1.0f32.to_le_bytes());
    fills.push(PAINT_SOLID);
    fills.extend_from_slice(&color.to_le_bytes());

    let mut record = Vec::new();
    record.push(OP_UPSERT);
    record.extend_from_slice(&[0u8; 3]);
    record.extend_from_slice(&((core.len() + fills.len()) as u32).to_le_bytes());
    record.extend_from_slice(&core);
    record.extend_from_slice(&fills);
    record
}

fn frame_core(id: u32, x: f32) -> Vec<u8> {
    let mut core = vec![0u8; UPSERT_CORE_SIZE];
    core[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&id.to_le_bytes());
    core[OFFSET_KIND] = KIND_FRAME;
    core[OFFSET_FLAGS] = CORE_FLAG_VISIBLE;
    core[OFFSET_BLENDMODE] = BLEND_NORMAL;
    core[OFFSET_X..OFFSET_X + 4].copy_from_slice(&x.to_le_bytes());
    core[OFFSET_Y..OFFSET_Y + 4].copy_from_slice(&20.0f32.to_le_bytes());
    core[OFFSET_W..OFFSET_W + 4].copy_from_slice(&180.0f32.to_le_bytes());
    core[OFFSET_H..OFFSET_H + 4].copy_from_slice(&180.0f32.to_le_bytes());
    core[OFFSET_OPACITY..OFFSET_OPACITY + 4].copy_from_slice(&1.0f32.to_le_bytes());
    let mut record = vec![OP_UPSERT, 0, 0, 0];
    record.extend_from_slice(&(core.len() as u32).to_le_bytes());
    record.extend_from_slice(&core);
    record
}

fn bulk<const N: usize>(records: [Vec<u8>; N]) -> Vec<u8> {
    let mut bytes = Vec::new();
    bytes.extend_from_slice(&DELTA_MAGIC_BYTES);
    bytes.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    bytes.extend_from_slice(&(records.len() as u32).to_le_bytes());
    bytes.extend_from_slice(&HEADER_FLAG_BULK.to_le_bytes());
    for record in records {
        bytes.extend_from_slice(&record);
    }
    bytes
}

fn scene_positions(first_x: f32, second_x: f32) -> Vec<u8> {
    let records = [
        rect_core(1, first_x, 64.0, 0xE05252FF),
        rect_core(2, second_x, 176.0, 0x356FD6FF),
    ];
    bulk(records)
}

fn scene_offsets(first: f32, second: f32) -> Vec<u8> {
    scene_positions(48.0 + first, 208.0 + second)
}

fn scene(offset: f32) -> Vec<u8> {
    scene_offsets(offset, offset)
}

fn interleaved_scene(selected_offset: f32) -> Vec<u8> {
    let records = [
        rect_core(1, 48.0 + selected_offset, 96.0, 0xE05252C0),
        rect_core(2, 96.0, 96.0, 0x356FD6FF),
        rect_core(3, 144.0 + selected_offset, 96.0, 0x36B36AC0),
    ];
    bulk(records)
}

fn nested_children_scene(selected_offset: f32) -> Vec<u8> {
    let records = [
        frame_core(10, 20.0),
        rect_core_under(1, 10, 20.0 + selected_offset, 40.0, 0xE05252FF),
        frame_core(20, 260.0),
        rect_core_under(2, 20, 20.0 + selected_offset, 40.0, 0x36B36AFF),
    ];
    bulk(records)
}

fn make_state() -> Option<RenderState> {
    let (ctx, screen) = render_core::platform::metal::offscreen_pair(SURFACE, SURFACE)?;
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

#[test]
fn partial_translation_keeps_the_correct_live_raster_fallback() {
    let Some(mut live) = make_state() else {
        return;
    };
    let Some(mut reference) = make_state() else {
        return;
    };
    let clock = InstantClock::default();
    live.apply_deltas(&scene(0.0));
    reference.apply_deltas(&scene_offsets(64.0, 0.0));
    settle(&mut live, &clock);
    settle(&mut reference, &clock);

    assert!(live.set_modifier(1, 64.0, 0.0));
    live.render(100_000.0, &clock);
    assert_eq!(
        live.read_screen_rgba_for_test(),
        reference.read_screen_rgba_for_test()
    );
    assert!(frame_metrics().tiles_rerastered > 0);
}

#[test]
fn partial_group_preserves_interleaved_authored_paint_order() {
    let Some(mut live) = make_state() else {
        return;
    };
    let Some(mut reference) = make_state() else {
        return;
    };
    let clock = InstantClock::default();
    live.apply_deltas(&interleaved_scene(0.0));
    reference.apply_deltas(&interleaved_scene(40.0));
    settle(&mut live, &clock);
    settle(&mut reference, &clock);

    assert!(live.set_modifier_group(&[1, 3], 40.0, 0.0));
    live.render(100_000.0, &clock);
    assert_eq!(
        live.read_screen_rgba_for_test(),
        reference.read_screen_rgba_for_test(),
        "selected roots on both sides of an unselected root must keep authored z-order",
    );
    let metrics = frame_metrics();
    assert_eq!(metrics.tiles_rerastered, 0);
    assert!(metrics.paint_walk_nodes > 0);
}

#[test]
fn direct_plan_reuses_only_scalar_updates_and_rebuilds_for_structural_inputs() {
    let Some(mut state) = make_state() else {
        return;
    };
    let clock = InstantClock::default();
    state.apply_deltas(&scene(0.0));
    settle(&mut state, &clock);

    assert!(state.set_modifier_group(&[1], 8.0, 0.0));
    state.render(100_000.0, &clock);
    assert_eq!(frame_metrics().direct_plan_builds, 1);

    assert!(state.update_modifier_group(16.0, 0.0));
    state.render(100_000.0, &clock);
    assert_eq!(
        frame_metrics().direct_plan_builds,
        0,
        "translation scalars must reuse the one-entry structural plan"
    );

    assert!(state.set_modifier_group(&[1], 20.0, 0.0));
    state.render(100_000.0, &clock);
    assert_eq!(
        frame_metrics().direct_plan_builds,
        0,
        "re-sending identical membership must retain the structural plan"
    );

    state.set_viewport(-8.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    state.render(100_000.0, &clock);
    assert_eq!(
        frame_metrics().direct_plan_builds,
        1,
        "a viewport dependency change must replace the cached plan"
    );

    assert!(state.set_modifier_group(&[2], 16.0, 0.0));
    state.render(100_000.0, &clock);
    assert_eq!(
        frame_metrics().direct_plan_builds,
        1,
        "selection membership replacement must replace the cached plan"
    );
    assert!(state.clean_modifiers());
}

#[test]
fn direct_drag_defers_invisible_tile_work_and_release_resumes_it() {
    for (second_x, expects_raster) in [(208., false), (1_232., true)] {
        let mut state = make_state().expect("requires Metal");
        let clock = InstantClock::default();
        assert_eq!(state.apply_deltas(&scene_positions(48., second_x)), 0);
        settle(&mut state, &clock);

        // Pan to an uncached tile, then start a strict-subset drag. The
        // destination is empty in one scene and contains the blue rect in the other.
        state.set_viewport(-1_024.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
        assert!(state.set_modifier_group(&[1], 8.0, 0.0));
        state.render(100_000.0, &clock);
        let dragging = frame_metrics();
        assert_eq!(dragging.tiles_rerastered, 0);
        assert_eq!(dragging.tiles_painted, 0);
        assert!(dragging.tiles_pending_remaining > 0);

        assert!(state.clean_modifiers());
        assert_eq!(
            state.render(100_000.0, &clock),
            render_core::render::FrameType::Partial
        );
        let released = frame_metrics();
        assert_eq!(
            released.tiles_painted, 0,
            "present the release before baking"
        );
        assert!(released.tiles_pending_remaining > 0);
        let pixel = state.screen_pixel(230, 190);
        assert_eq!(pixel == [0x35, 0x6f, 0xd6, 255], expects_raster);

        state.render(100_000.0, &clock);
        let resumed = frame_metrics();
        assert!(
            resumed.tiles_painted > 0,
            "the deferred schedule must resume"
        );
        assert!(resumed.tiles_pending_remaining < released.tiles_pending_remaining);
        assert_eq!(resumed.tiles_rerastered > 0, expects_raster);
        assert_eq!(state.screen_pixel(230, 190), pixel);
        settle(&mut state, &clock);
        assert_eq!(frame_metrics().tiles_pending_remaining, 0);
    }
}

#[test]
fn dragging_an_indexed_frame_brings_its_overflowing_child_into_view() {
    let mut live = make_state().expect("requires Metal");
    let mut committed = make_state().expect("requires Metal");
    let clock = InstantClock::default();
    let document = |x| {
        bulk([
            frame_core(10, x),
            rect_core_under(1, 10, 3000., 40., 0xE05252FF),
            rect_core(2, 300., 360., 0x356FD6FF),
        ])
    };
    assert_eq!(live.apply_deltas(&document(20.)), 0);
    assert_eq!(committed.apply_deltas(&document(-2980.)), 0);
    settle(&mut live, &clock);
    settle(&mut committed, &clock);
    let pixel = |state: &mut RenderState| state.sample_pixels(50, 75, 1, 1);
    assert_ne!(pixel(&mut live), pixel(&mut committed));
    assert!(live.set_modifier_group(&[10], -3000., 0.));
    live.render(16., &clock);
    assert_eq!(
        pixel(&mut live),
        pixel(&mut committed),
        "child missing during drag"
    );
    assert!(live.read_screen_rgba_for_test() == committed.read_screen_rgba_for_test());
}

#[test]
fn partial_group_can_translate_selected_children_under_different_parents() {
    let Some(mut live) = make_state() else {
        return;
    };
    let Some(mut reference) = make_state() else {
        return;
    };
    let clock = InstantClock::default();
    live.apply_deltas(&nested_children_scene(0.0));
    reference.apply_deltas(&nested_children_scene(40.0));
    settle(&mut live, &clock);
    settle(&mut reference, &clock);

    assert!(live.set_modifier_group(&[1, 2], 40.0, 0.0));
    live.render(100_000.0, &clock);
    assert_eq!(
        live.read_screen_rgba_for_test(),
        reference.read_screen_rgba_for_test(),
        "independently selected children must retain both parent transform scopes",
    );
}

#[test]
fn commit_then_clean_in_one_frame_cannot_double_apply_the_translation() {
    let Some(mut live) = make_state() else {
        return;
    };
    let Some(mut reference) = make_state() else {
        return;
    };
    let clock = InstantClock::default();
    live.apply_deltas(&scene(0.0));
    reference.apply_deltas(&scene(64.0));
    settle(&mut live, &clock);
    settle(&mut reference, &clock);

    assert!(live.set_modifier_group(&[1, 2], 64.0, 0.0));
    live.render(100_000.0, &clock);
    assert_eq!(
        live.read_screen_rgba_for_test(),
        reference.read_screen_rgba_for_test()
    );

    // Native frame commits apply the graph delta and clean record atomically in
    // this order. The final raster must use the committed boxes exactly once.
    live.apply_deltas(&scene(64.0));
    assert!(live.clean_modifiers());
    live.render(100_000.0, &clock);
    assert_eq!(
        live.read_screen_rgba_for_test(),
        reference.read_screen_rgba_for_test()
    );
}

fn settle(state: &mut RenderState, clock: &InstantClock) {
    for _ in 0..4 {
        state.render(100_000.0, clock);
    }
}

#[test]
fn shared_root_translation_reuses_pixels_until_commit() {
    let Some(mut live) = make_state() else {
        eprintln!("translation compositor: no Metal device — skipping");
        return;
    };
    let Some(mut committed_reference) = make_state() else {
        return;
    };
    let clock = InstantClock::default();

    // Keep the translated source window inside the same already-warmed tile
    // range. A separate test below covers crossing into an uncached range.
    live.set_viewport(-128.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);
    committed_reference.set_viewport(-128.0, 0.0, 1.0, SURFACE as f32, SURFACE as f32, 1.0);

    live.apply_deltas(&scene(0.0));
    committed_reference.apply_deltas(&scene(64.0));
    settle(&mut live, &clock);
    settle(&mut committed_reference, &clock);
    let original = live.read_screen_rgba_for_test();
    let expected = committed_reference.read_screen_rgba_for_test();

    assert!(live.set_modifier_group(&[1, 2], 64.0, 0.0));
    live.render(100_000.0, &clock);
    let first = frame_metrics();
    assert_eq!(live.read_screen_rgba_for_test(), expected);
    assert_eq!(
        first.tiles_rerastered, 0,
        "translation must compose warm pixels"
    );
    assert_eq!(
        first.paint_walk_nodes, 0,
        "translation must not walk scene paint"
    );

    assert!(live.update_modifier_group(80.0, 0.0));
    live.render(100_000.0, &clock);
    let steady = frame_metrics();
    println!(
        "translation_compositor_work first_tiles_rerastered={} first_paint_walk_nodes={} steady_tiles_rerastered={} steady_paint_walk_nodes={}",
        first.tiles_rerastered,
        first.paint_walk_nodes,
        steady.tiles_rerastered,
        steady.paint_walk_nodes,
    );
    assert_eq!(steady.tiles_rerastered, 0);
    assert_eq!(steady.paint_walk_nodes, 0);

    assert!(live.clean_modifiers());
    live.render(100_000.0, &clock);
    assert_eq!(live.read_screen_rgba_for_test(), original);
    assert!(!live.clean_modifiers(), "cleanup must be idempotent");
}

#[test]
fn shared_translation_schedules_committed_tiles_that_move_into_view() {
    let Some(mut live) = make_state() else {
        return;
    };
    let Some(mut committed_reference) = make_state() else {
        return;
    };
    let clock = InstantClock::default();

    // Both source shapes start beyond the ordinary visible + overscan range, so
    // their committed tiles are deliberately absent from the warm cache.
    live.apply_deltas(&scene_positions(1_600.0, 1_800.0));
    committed_reference.apply_deltas(&scene_positions(100.0, 300.0));
    settle(&mut live, &clock);
    settle(&mut committed_reference, &clock);
    assert_ne!(
        live.read_screen_rgba_for_test(),
        committed_reference.read_screen_rgba_for_test(),
        "the fixture must prove that only the committed reference starts in view",
    );

    assert!(live.set_modifier_group(&[1, 2], -1_500.0, 0.0));
    live.render(100_000.0, &clock);

    assert_eq!(
        live.read_screen_rgba_for_test(),
        committed_reference.read_screen_rgba_for_test(),
        "composition must request the committed source tiles behind the translated viewport",
    );
}

#[test]
fn compositor_group_can_fall_back_to_mixed_translations_without_stale_members() {
    let Some(mut live) = make_state() else {
        return;
    };
    let Some(mut reference) = make_state() else {
        return;
    };
    let clock = InstantClock::default();

    live.apply_deltas(&scene_positions(48.0, 320.0));
    reference.apply_deltas(&scene_positions(144.0, 384.0));
    settle(&mut live, &clock);
    settle(&mut reference, &clock);

    assert!(live.set_modifier_group(&[1, 2], 64.0, 0.0));
    live.render(100_000.0, &clock);

    // A lower-level caller may add an exceptional per-node translation without
    // first cleaning the group. This intentionally leaves a heterogeneous live
    // overlay: id 1 uses 96, id 2 keeps the group's 64. Falling back from
    // composition must materialize both nodes in the tile cache.
    assert!(live.set_modifier(1, 96.0, 0.0));
    live.render(100_000.0, &clock);
    assert_eq!(
        live.read_screen_rgba_for_test(),
        reference.read_screen_rgba_for_test()
    );
    assert!(frame_metrics().tiles_rerastered > 0);
}

#[test]
fn replacing_a_direct_group_removes_pixels_from_old_members() {
    let Some(mut live) = make_state() else {
        return;
    };
    let Some(mut reference) = make_state() else {
        return;
    };
    let clock = InstantClock::default();

    live.apply_deltas(&scene_positions(48.0, 320.0));
    reference.apply_deltas(&scene_positions(48.0, 384.0));
    settle(&mut live, &clock);
    settle(&mut reference, &clock);

    // A one-root group is partial, so it takes the coherent direct-viewport path.
    assert!(live.set_modifier_group(&[1], 64.0, 0.0));
    live.render(100_000.0, &clock);
    let first = frame_metrics();
    assert_eq!(first.tiles_rerastered, 0);
    assert!(first.paint_walk_nodes > 0);

    // Replacing membership must restore id 1 and translate id 2 even when the
    // caller uses the lower-level API directly without an intervening clean.
    assert!(live.set_modifier_group(&[2], 64.0, 0.0));
    live.render(100_000.0, &clock);
    assert_eq!(
        live.read_screen_rgba_for_test(),
        reference.read_screen_rgba_for_test()
    );
}
