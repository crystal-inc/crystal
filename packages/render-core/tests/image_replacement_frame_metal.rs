//! Shared image replacement must refresh every cached user, including users
//! whose own shape and tile geometry did not change.
#![cfg(all(target_os = "macos", feature = "metal"))]

use render_core::delta::generated_layout_v2::{
    BLEND_NORMAL, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION, HEADER_FLAG_BULK,
    IMAGE_FIT_FILL, KIND_FRAME, KIND_IMAGE, KIND_INSTANCE, OFFSET_BLENDMODE, OFFSET_FLAGS,
    OFFSET_H, OFFSET_ID, OFFSET_KIND, OFFSET_OPACITY, OFFSET_PARENT, OFFSET_SECTIONMASK, OFFSET_W,
    OFFSET_X, OFFSET_Y, OFFSET__RESERVED, OP_UPSERT, SECTION_BIT_IMAGE, UPSERT_CORE_SIZE,
};
use render_core::metrics::frame_metrics;
use render_core::render::{FrameType, InstantClock, RenderState, Viewport};
use skia_safe::{surfaces, Color, EncodedImageFormat, Paint, Rect};

const WIDTH: i32 = 1024;
const HEIGHT: i32 = 512;

fn make_state() -> RenderState {
    let (ctx, screen) = render_core::platform::metal::offscreen_pair(WIDTH, HEIGHT)
        .expect("real Metal device required for replacement regression");
    let mut state = RenderState::new(
        ctx,
        screen,
        Viewport {
            surface_w: WIDTH as f32,
            surface_h: HEIGHT as f32,
            ..Viewport::default()
        },
    );
    render_core::testing::configure_test_background(&mut state);
    state.set_fast_mode(false);
    state
}

fn patterned_png() -> Vec<u8> {
    let mut surface = surfaces::raster_n32_premul((512, 512)).expect("raster");
    for y in 0..74 {
        for x in 0..74 {
            let mut paint = Paint::default();
            paint.set_color(Color::from_rgb(
                ((x * 37 + y * 17) % 256) as u8,
                ((x * 13 + y * 41) % 256) as u8,
                if (x + y) % 2 == 0 { 230 } else { 20 },
            ));
            surface.canvas().draw_rect(
                Rect::from_xywh((x * 7) as f32, (y * 7) as f32, 7.0, 7.0),
                &paint,
            );
        }
    }
    surface
        .image_snapshot()
        .encode(None, EncodedImageFormat::PNG, None)
        .expect("encoded fixture")
        .as_bytes()
        .to_vec()
}

fn image_record(id: u32, x: f32, size: f32) -> Vec<u8> {
    image_record_for_asset(id, x, size, 1)
}

fn image_record_for_asset(id: u32, x: f32, size: f32, asset: u32) -> Vec<u8> {
    let mut core = vec![0u8; UPSERT_CORE_SIZE];
    core[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&id.to_le_bytes());
    core[OFFSET_KIND] = KIND_IMAGE;
    core[OFFSET_FLAGS] = CORE_FLAG_VISIBLE;
    core[OFFSET_BLENDMODE] = BLEND_NORMAL;
    core[OFFSET_X..OFFSET_X + 4].copy_from_slice(&x.to_le_bytes());
    core[OFFSET_Y..OFFSET_Y + 4].copy_from_slice(&20.0f32.to_le_bytes());
    core[OFFSET_W..OFFSET_W + 4].copy_from_slice(&size.to_le_bytes());
    core[OFFSET_H..OFFSET_H + 4].copy_from_slice(&size.to_le_bytes());
    core[OFFSET_OPACITY..OFFSET_OPACITY + 4].copy_from_slice(&1.0f32.to_le_bytes());
    core[OFFSET_SECTIONMASK..OFFSET_SECTIONMASK + 2]
        .copy_from_slice(&SECTION_BIT_IMAGE.to_le_bytes());
    let mut record = vec![OP_UPSERT, 0, 0, 0];
    record.extend_from_slice(&((core.len() + 8) as u32).to_le_bytes());
    record.extend_from_slice(&core);
    record.extend_from_slice(&asset.to_le_bytes());
    record.extend_from_slice(&[IMAGE_FIT_FILL, 0, 0, 0]);
    record
}

fn delta(bulk: bool, records: &[Vec<u8>]) -> Vec<u8> {
    let mut bytes = Vec::new();
    bytes.extend_from_slice(&DELTA_MAGIC_BYTES);
    bytes.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    bytes.extend_from_slice(&(records.len() as u32).to_le_bytes());
    bytes.extend_from_slice(&(if bulk { HEADER_FLAG_BULK } else { 0 }).to_le_bytes());
    for record in records {
        bytes.extend_from_slice(record);
    }
    bytes
}

fn settle(state: &mut RenderState) -> u32 {
    let mut snapshot_bakes = 0;
    let mut quiet = 0;
    for _ in 0..80 {
        let kind = state.render(1000.0, &InstantClock::new());
        let m = frame_metrics();
        snapshot_bakes += m.instance_rebakes;
        if kind == FrameType::Full && m.tiles_pending_remaining == 0 && m.blank_visible_tiles == 0 {
            quiet += 1;
        } else {
            quiet = 0;
        }
        if quiet == 4 {
            return snapshot_bakes;
        }
    }
    panic!("image scene did not settle");
}

/// The frame that takes the image work the previous frame queued: a resample
/// for a new footprint is prepared off the render thread, so the frame after
/// the change queues it and the next one, once it finished, uploads it.
fn render_prepared(state: &mut RenderState) -> FrameType {
    state.render(1000.0, &InstantClock::new());
    render_core::testing::await_image_preparation(state);
    state.render(1000.0, &InstantClock::new())
}

fn changed_pixels(a: &[u8], b: &[u8]) -> usize {
    assert_eq!(a.len(), b.len());
    a.chunks_exact(4)
        .zip(b.chunks_exact(4))
        .filter(|(a, b)| a != b)
        .count()
}

/// How the shared texture reacts to the second user's new size.
#[derive(PartialEq)]
enum Replacement {
    /// The texture is re-uploaded at the new size.
    Resized,
    /// The resident texture still serves the smaller footprint and is kept.
    Kept,
    /// It is kept, then VRAM pressure resamples it down to the new size.
    ShrunkUnderPressure,
}

fn assert_shared_image_replacement(initial_other: f32, updated_other: f32, expected: Replacement) {
    let mut state = make_state();
    state.register_asset(1, patterned_png());
    assert_eq!(
        state.apply_deltas(&delta(
            true,
            &[
                image_record(10, 20.0, 93.0),
                image_record(20, 600.0, initial_other)
            ]
        )),
        0
    );
    settle(&mut state);
    let before = state.sample_pixels(20, 20, 93, 93);
    let old_upload = state.asset_upload_px(1);
    let old_mip = state.asset_mipmapped(1);

    // Only the second tile changes. The first tile must follow the replacement
    // of their shared source even though its shape is untouched.
    assert_eq!(
        state.apply_deltas(&delta(false, &[image_record(20, 600.0, updated_other)])),
        0
    );
    settle(&mut state);
    if expected == Replacement::ShrunkUnderPressure {
        assert_eq!(state.shrink_oversized_images_for_test(), 1);
        settle(&mut state);
    }
    let cached = state.sample_pixels(20, 20, 93, 93);
    let new_upload = state.asset_upload_px(1);
    let new_mip = state.asset_mipmapped(1);

    // A fresh scene at exactly the same camera keeps the registered source and
    // replacement texture, but discards every stale tile/snapshot.
    assert_eq!(
        state.apply_deltas(&delta(
            true,
            &[
                image_record(10, 20.0, 93.0),
                image_record(20, 600.0, updated_other)
            ]
        )),
        0
    );
    settle(&mut state);
    let fresh = state.sample_pixels(20, 20, 93, 93);
    assert_eq!(
        (old_mip, new_mip),
        (true, true),
        "size replacement is isolated from mip-mode changes"
    );
    if expected == Replacement::Kept {
        assert_eq!(
            old_upload, new_upload,
            "a smaller footprint is drawn from the resident texture, not re-uploaded"
        );
    } else {
        assert_ne!(
            old_upload, new_upload,
            "the shared resident texture must actually change size"
        );
        assert!(
            changed_pixels(&before, &fresh) > 0,
            "the fixture must distinguish the two sampled textures"
        );
    }
    assert_eq!(
        changed_pixels(&cached, &fresh),
        0,
        "an unchanged cached user must match a fresh render after its shared texture changes"
    );
    assert_eq!(state.render(1000.0, &InstantClock::new()), FrameType::Full);
    assert_eq!(
        frame_metrics().image_uploads,
        0,
        "an unchanged representation needs no upload"
    );
    assert_eq!(
        frame_metrics().tiles_painted,
        0,
        "an unchanged representation must not re-dirty users"
    );
}

#[test]
fn increasing_shared_image_resolution_refreshes_unchanged_cached_users() {
    assert_shared_image_replacement(80.0, 300.0, Replacement::Resized);
}

#[test]
fn decreasing_shared_image_footprint_keeps_the_resident_texture() {
    assert_shared_image_replacement(300.0, 80.0, Replacement::Kept);
}

#[test]
fn shrinking_an_oversized_shared_texture_refreshes_unchanged_cached_users() {
    assert_shared_image_replacement(300.0, 80.0, Replacement::ShrunkUnderPressure);
}

#[test]
fn partial_drag_loads_an_offscreen_selected_image_that_enters_the_viewport() {
    let mut live = make_state();
    let mut reference = make_state();
    let source = patterned_png();
    live.register_asset(1, source.clone());
    reference.register_asset(1, source);
    let live_scene = delta(
        true,
        &[
            image_record(10, 1_600.0, 93.0),
            image_record(20, 2_000.0, 93.0),
        ],
    );
    let reference_scene = delta(
        true,
        &[
            image_record(10, 100.0, 93.0),
            image_record(20, 2_000.0, 93.0),
        ],
    );
    assert_eq!(live.apply_deltas(&live_scene), 0);
    assert_eq!(reference.apply_deltas(&reference_scene), 0);
    settle(&mut live);
    settle(&mut reference);

    assert!(live.set_modifier_group(&[10], -1_500.0, 0.0));
    settle(&mut live);
    assert_eq!(
        live.read_screen_rgba_for_test(),
        reference.read_screen_rgba_for_test(),
        "direct gesture paint and resource admission must use the same selected subtrees",
    );
}

#[test]
fn a_deferred_resident_image_replacement_keeps_the_frame_partial() {
    let mut state = make_state();
    let count = render_core::render::MAX_IMAGE_UPLOADS_PER_FRAME + 1;
    let source = patterned_png();
    let mut initial = Vec::new();
    let mut resized = Vec::new();
    for asset in 1..=count {
        state.register_asset(asset, source.clone());
        initial.push(image_record_for_asset(
            100 + asset,
            20.0 + (asset - 1) as f32 * 100.0,
            60.0,
            asset,
        ));
        initial.push(image_record_for_asset(200 + asset, 600.0, 60.0, asset));
        resized.push(image_record_for_asset(200 + asset, 600.0, 300.0, asset));
    }
    assert_eq!(state.apply_deltas(&delta(true, &initial)), 0);
    settle(&mut state);
    let old: Vec<_> = (1..=count).map(|id| state.asset_upload_px(id)).collect();
    assert!(old.iter().all(|&size| size == old[0] && size != (0, 0)));
    assert_eq!(state.apply_deltas(&delta(false, &resized)), 0);
    let kind = render_prepared(&mut state);
    let replacements: Vec<_> = (1..=count).map(|id| state.asset_upload_px(id)).collect();
    assert!(
        replacements.iter().zip(&old).any(|(new, old)| new != old),
        "some replacement must have completed"
    );
    assert!(
        replacements.iter().zip(&old).any(|(new, old)| new == old),
        "the upload budget must leave a resident replacement owed"
    );
    assert_eq!(
        kind,
        FrameType::Partial,
        "a resident old texture is coverage, not completion of a deferred replacement"
    );
    settle(&mut state);
    assert!((1..=count).all(|id| state.asset_upload_px(id) != old[(id - 1) as usize]));
}

fn assert_incremental_resource_plan(interrupt: bool) {
    let mut state = make_state();
    state.register_asset(1, patterned_png());
    // Early roots occupy the other tile; the last root is the cached user whose
    // dependency must remain known while a new resource plan walks earlier roots.
    let mut initial: Vec<_> = (1..=3000).map(|id| image_record(id, 600.0, 80.0)).collect();
    initial.push(image_record(9000, 20.0, 93.0));
    assert_eq!(state.apply_deltas(&delta(true, &initial)), 0);
    settle(&mut state);
    // Seed correct pixels after the source is resident, independently of the
    // separate cold-discovery lifecycle tested below.
    assert_eq!(state.apply_deltas(&delta(true, &initial)), 0);
    settle(&mut state);
    let before = state.sample_pixels(20, 20, 93, 93);
    assert_eq!(
        state.apply_deltas(&delta(false, &[image_record(1, 600.0, 300.0)])),
        0
    );
    let final_size = if interrupt {
        // The frame after the change is still owed work (the resample is
        // prepared off the render thread); the next one uploads the
        // replacement, and only then does a new change replace the plan.
        assert_eq!(state.render(1000.0, &InstantClock::new()), FrameType::Partial);
        render_core::testing::await_image_preparation(&mut state);
        state.render(1000.0, &InstantClock::new());
        assert_eq!(state.asset_upload_px(1), (512, 512));
        assert_eq!(
            state.apply_deltas(&delta(false, &[image_record(1, 600.0, 200.0)])),
            0
        );
        200.0
    } else {
        300.0
    };
    settle(&mut state);
    let cached = state.sample_pixels(20, 20, 93, 93);
    initial[0] = image_record(1, 600.0, final_size);
    assert_eq!(state.apply_deltas(&delta(true, &initial)), 0);
    settle(&mut state);
    let fresh = state.sample_pixels(20, 20, 93, 93);
    assert!(changed_pixels(&before, &fresh) > 0);
    assert_eq!(changed_pixels(&cached, &fresh), 0, "resource-plan rebuilding must preserve existing cached users until their current dependencies are known");
}

#[test]
fn an_image_user_discovered_after_upload_receives_the_resident_image() {
    let mut state = make_state();
    state.register_asset(1, patterned_png());
    let mut scene: Vec<_> = (1..=3000).map(|id| image_record(id, 600.0, 80.0)).collect();
    scene.push(image_record(9000, 20.0, 93.0));
    assert_eq!(state.apply_deltas(&delta(true, &scene)), 0);
    settle(&mut state);
    let cold = state.sample_pixels(20, 20, 93, 93);
    assert_eq!(state.apply_deltas(&delta(true, &scene)), 0);
    settle(&mut state);
    let fresh = state.sample_pixels(20, 20, 93, 93);
    assert!(
        fresh.chunks_exact(4).any(|pixel| pixel != &fresh[..4]),
        "the actual image must contain a pattern"
    );
    assert_eq!(changed_pixels(&cold, &fresh), 0, "a late-discovered cached user must receive uploads that completed before its dependency was discovered");
}

fn container_record(id: u32, parent: u32, kind: u8, x: f32, y: f32, variant: u32) -> Vec<u8> {
    let mut record = image_record(id, x, 120.0);
    record.truncate(8 + UPSERT_CORE_SIZE);
    record[4..8].copy_from_slice(&(UPSERT_CORE_SIZE as u32).to_le_bytes());
    let core = &mut record[8..];
    core[OFFSET_PARENT..OFFSET_PARENT + 4].copy_from_slice(&parent.to_le_bytes());
    core[OFFSET_KIND] = kind;
    core[OFFSET_Y..OFFSET_Y + 4].copy_from_slice(&y.to_le_bytes());
    core[OFFSET_SECTIONMASK..OFFSET_SECTIONMASK + 2].copy_from_slice(&0u16.to_le_bytes());
    core[OFFSET__RESERVED..OFFSET__RESERVED + 4].copy_from_slice(&variant.to_le_bytes());
    record
}

#[test]
fn image_replacement_refreshes_cached_outer_component_snapshots() {
    let mut state = make_state();
    state.register_asset(1, patterned_png());
    let mut child = image_record(10, 0.0, 93.0);
    child[8 + OFFSET_PARENT..8 + OFFSET_PARENT + 4].copy_from_slice(&2000u32.to_le_bytes());
    let mut scene = vec![
        container_record(1000, 0, KIND_FRAME, 6000.0, 6000.0, 0),
        container_record(2000, 0, KIND_FRAME, 7000.0, 7000.0, 0),
        container_record(1002, 1000, KIND_INSTANCE, 0.0, 0.0, 2000),
        child,
        image_record(20, 650.0, 80.0),
    ];
    for id in 100..103 {
        scene.push(container_record(
            id,
            0,
            KIND_INSTANCE,
            20.0 + (id - 100) as f32 * 160.0,
            20.0,
            1000,
        ));
    }
    assert_eq!(state.apply_deltas(&delta(true, &scene)), 0);
    assert!(
        settle(&mut state) > 0,
        "the outer component must actually produce a cached snapshot"
    );
    let before = state.sample_pixels(20, 40, 93, 93);
    assert_eq!(
        state.apply_deltas(&delta(false, &[image_record(20, 650.0, 300.0)])),
        0
    );
    settle(&mut state);
    let cached = state.sample_pixels(20, 40, 93, 93);
    scene[4] = image_record(20, 650.0, 300.0);
    assert_eq!(state.apply_deltas(&delta(true, &scene)), 0);
    settle(&mut state);
    let fresh = state.sample_pixels(20, 40, 93, 93);
    assert!(changed_pixels(&before, &fresh) > 0);
    assert_eq!(
        changed_pixels(&cached, &fresh),
        0,
        "the shared resource owner must invalidate nested outer snapshots too"
    );
}

#[test]
fn image_replacement_keeps_cached_users_during_an_incremental_resource_plan() {
    assert_incremental_resource_plan(false);
}

#[test]
fn image_replacement_keeps_cached_users_when_a_resource_plan_is_interrupted() {
    assert_incremental_resource_plan(true);
}

#[test]
fn completed_resource_plan_retires_the_previous_user_of_an_image() {
    let mut state = make_state();
    let source = patterned_png();
    state.register_asset(1, source.clone());
    state.register_asset(2, source);
    assert_eq!(
        state.apply_deltas(&delta(
            true,
            &[image_record(10, 20.0, 93.0), image_record(20, 600.0, 80.0)]
        )),
        0
    );
    settle(&mut state);
    assert_eq!(
        state.apply_deltas(&delta(false, &[image_record_for_asset(10, 20.0, 93.0, 2)])),
        0
    );
    settle(&mut state);
    let before = state.sample_pixels(20, 20, 93, 93);
    assert_eq!(
        state.apply_deltas(&delta(false, &[image_record(20, 600.0, 300.0)])),
        0
    );
    assert_eq!(render_prepared(&mut state), FrameType::Full);
    assert_eq!(state.asset_upload_px(1), (512, 512));
    assert_eq!(state.sample_pixels(20, 20, 93, 93), before);
    assert_eq!(
        frame_metrics().tiles_painted,
        1,
        "replacement must not re-dirty the retired user's separate tile"
    );
}
