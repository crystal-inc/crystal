//! Public modifier inputs invalidate cached component consumers at shared batch boundaries.
#![cfg(all(test, target_os = "macos", feature = "metal"))]
use super::*;
use crate::render::{
    test_fixtures::{single_text, FakeClock},
    FrameType, InstantClock, Viewport,
};
use crate::scene::shape::{Kind, PropValue, Shape};
use crate::scene::shapes_pool::{ShapeSource, ROOT_PARENT};
use crate::text::doc::TextData;

fn text_data(content: &str) -> TextData {
    single_text(content, 0, "inter-400-normal", 16., 0x000000ff)
}

fn fixture() -> RenderState {
    let (ctx, surface) = crate::platform::metal::offscreen_pair(128, 128)
        .expect("source-definition modifier replay requires real Metal");
    let mut state = RenderState::new(ctx, surface, Viewport::default());
    state.set_background(0x00ffffff, 0, 1); // Plain white: ink cannot be background dots.
    state.set_viewport(0.0, 0.0, 1.0, 128.0, 128.0, 1.0);
    state.set_fast_mode(false); // Avoid quality falling-edge dirties masking stale instances.
    assert!(state.fonts.uses_family("inter-400-normal"));
    state.pool.upsert(Shape {
        id: 10,
        parent: ROOT_PARENT,
        kind: Kind::Frame,
        x: 10_000_000.0,
        w: 120.0,
        h: 40.0,
        ..Default::default()
    });
    state.pool.upsert(Shape {
        id: 11,
        parent: 10,
        kind: Kind::Text,
        w: 120.0,
        h: 30.0,
        text: Some(text_data("Base")),
        component_prop_refs: Some([None, Some(7), None]),
        ..Default::default()
    });
    for index in 0..64 {
        state.pool.upsert(Shape {
            id: 20 + index,
            parent: ROOT_PARENT,
            kind: Kind::Instance,
            instance_variant: Some(10),
            component_props: Some(vec![(7, PropValue::Text("X".into()))]),
            x: index as f32,
            w: 120.0,
            h: 40.0,
            ..Default::default()
        });
    }
    tiles::reindex_grid(&mut state);
    state
}

fn settle(state: &mut RenderState, phase: &str) {
    let mut quiet = 0;
    for _ in 0..128 {
        // Time stands still: on a busy computer a snapshot could miss its share of
        // the frame, and an instance drawn without one differs in its edges.
        let outcome = state.render(1000.0, &FakeClock::new(0.0));
        let m = crate::metrics::frame_metrics();
        assert!(
            !state.resource_needs.failed,
            "resource plan failed in {phase}"
        );
        if outcome == FrameType::Full
            && state.resource_needs.complete
            && m.tiles_painted == 0
            && m.text_nodes_laid_out == 0
            && m.instance_rebakes == 0
        {
            quiet += 1;
            if quiet == 24 {
                return;
            }
        } else {
            quiet = 0;
        }
    }
    panic!("{phase} did not reach 24 quiet Full frames within 128 frames");
}

fn read(state: &mut RenderState, label: &str) -> Vec<u8> {
    let pixels = state.sample_pixels(0, 0, 128, 128);
    assert_eq!(pixels.len(), 128 * 128 * 4);
    let ink = pixels
        .chunks_exact(4)
        .filter(|p| p[3] >= 128 && p[..3].iter().any(|c| *c < 240))
        .count();
    assert!(
        ink >= 16,
        "{label} must contain real visible text on plain white"
    );
    pixels
}
fn differences(a: &[u8], b: &[u8]) -> usize {
    a.chunks_exact(4)
        .zip(b.chunks_exact(4))
        .filter(|(a, b)| a != b)
        .count()
}

#[test]
fn source_definition_translation_matches_fresh_instances() {
    let mut state = fixture();
    settle(&mut state, "initial");
    let initial = read(&mut state, "initial");
    let scene_revision = state.pool.scene_revision();
    assert!(state.set_modifier(11, 16.0, 0.0));
    assert_eq!(
        state.pool.scene_revision(),
        scene_revision,
        "modifier replay must not mutate committed scene"
    );
    settle(&mut state, "warm-translated");
    let warm = read(&mut state, "warm-translated");
    drop(state);

    let mut fresh = fixture();
    assert!(fresh.set_modifier(11, 16.0, 0.0));
    settle(&mut fresh, "fresh-translated");
    let reference = read(&mut fresh, "fresh-translated");
    let changed = differences(&initial, &reference);
    let mismatch = differences(&warm, &reference);
    assert!(
        changed > 16,
        "fresh reference must visibly exercise source translation"
    );
    assert_eq!(
        mismatch, 0,
        "settled cached instances must equal a fresh renderer with the same source modifier"
    );
}

fn pixels(state: &mut RenderState) -> Vec<u8> {
    state.sample_pixels(0, 0, 128, 128)
}

#[test]
fn clean_source_translation_matches_unmodified_fresh() {
    let mut state = fixture();
    assert!(state.set_modifier(11, 16.0, 0.0));
    settle(&mut state, "translated-before-clean");
    let translated = pixels(&mut state);
    assert!(state.clean_modifiers());
    settle(&mut state, "after-clean");
    let actual = pixels(&mut state);
    let mut fresh = fixture();
    settle(&mut fresh, "clean-reference");
    let reference = pixels(&mut fresh);
    assert!(differences(&translated, &reference) > 16);
    assert_eq!(differences(&actual, &reference), 0);
    assert!(!state.clean_modifiers());
}

#[test]
fn source_box_position_matches_fresh_without_changing_layout_dimensions() {
    let mut state = fixture();
    settle(&mut state, "box-initial");
    let before = pixels(&mut state);
    assert!(state.set_modifier_box(11, 16.0, 0.0, 120.0, 30.0, 0.0, 0.0, false));
    settle(&mut state, "box-warm");
    let actual = pixels(&mut state);
    let mut fresh = fixture();
    assert!(fresh.set_modifier_box(11, 16.0, 0.0, 120.0, 30.0, 0.0, 0.0, false));
    settle(&mut fresh, "box-fresh");
    let reference = pixels(&mut fresh);
    assert!(differences(&before, &reference) > 16);
    assert_eq!(differences(&actual, &reference), 0);
}

fn rectangle_fixture(children: u32) -> RenderState {
    use crate::scene::paint_data::{BlendMode, Fill, Paint};
    let mut state = fixture();
    state.pool.remove(11);
    for id in 100..100 + children {
        state.pool.upsert(Shape {
            id,
            parent: 10,
            kind: Kind::Rect,
            x: 0.0,
            y: 0.0,
            w: 32.0,
            h: 32.0,
            fills: vec![Fill {
                visible: true,
                opacity: 1.0,
                blend_mode: BlendMode::Normal,
                paint: Paint::Solid { rgba: 0x2040a0ff },
            }],
            ..Default::default()
        });
    }
    tiles::reindex_grid(&mut state);
    state
}

#[test]
fn source_corner_matches_fresh_visible_rounded_rectangle() {
    let mut state = rectangle_fixture(1);
    settle(&mut state, "corner-initial");
    let before = pixels(&mut state);
    assert!(state.set_modifier_corner(100, [12.0; 4]));
    settle(&mut state, "corner-warm");
    let actual = pixels(&mut state);
    let mut fresh = rectangle_fixture(1);
    assert!(fresh.set_modifier_corner(100, [12.0; 4]));
    settle(&mut fresh, "corner-fresh");
    let reference = pixels(&mut fresh);
    assert!(
        differences(&before, &reference) > 16,
        "radii must visibly alter painted fill"
    );
    assert_eq!(differences(&actual, &reference), 0);
}

#[test]
fn ordinary_instance_translation_keeps_source_snapshot_and_immediate_geometry() {
    let mut state = fixture();
    settle(&mut state, "instance-initial");
    assert!(state.snapshot_pool.variant_count() > 0);
    let before_pixels = pixels(&mut state);
    let before_geometry = state.node_export_geometry(83, 1.0, false).unwrap();
    let counters = state.variant_invalidation_counts_for_test;
    assert!(state.set_modifier(83, 16.0, 0.0));
    let after_geometry = state.node_export_geometry(83, 1.0, false).unwrap();
    assert_eq!(after_geometry.0, before_geometry.0 + 16);
    assert_eq!(
        (after_geometry.1, after_geometry.2, after_geometry.3),
        (before_geometry.1, before_geometry.2, before_geometry.3)
    );
    settle(&mut state, "instance-warm");
    assert_eq!(
        state.variant_invalidation_counts_for_test, counters,
        "moving a root instance must not invalidate its referenced definition"
    );
    let actual = pixels(&mut state);
    let mut fresh = fixture();
    assert!(fresh.set_modifier(83, 16.0, 0.0));
    settle(&mut fresh, "instance-fresh");
    let reference = pixels(&mut fresh);
    assert!(differences(&before_pixels, &reference) > 16);
    assert_eq!(differences(&actual, &reference), 0);
}

#[test]
fn many_modified_children_share_one_actual_consumer_fanout() {
    let mut state = rectangle_fixture(32);
    settle(&mut state, "batch-initial");
    let before = state.variant_invalidation_counts_for_test;
    for id in 100..132 {
        assert!(state.set_modifier(id, 16.0, 0.0));
        assert!(!state.set_modifier(id, 16.0, 0.0));
    }
    assert_eq!(
        state.variant_invalidation_counts_for_test, before,
        "setters must not fan out to all instances per child"
    );
    assert_eq!(state.pending_modifier_ids.len(), 32);
    settle(&mut state, "batch-warm");
    let after = state.variant_invalidation_counts_for_test;
    assert_eq!(
        (after.0 - before.0, after.1 - before.1),
        (1, 64),
        "count actual shared-owner calls: one variant, 64 consumers, not32x64"
    );
    assert!(state.pending_modifier_ids.is_empty());
    assert_eq!(state.render(1000.0, &InstantClock::new()), FrameType::Full);
    assert_eq!(state.variant_invalidation_counts_for_test, after);
    let actual = pixels(&mut state);
    let mut fresh = rectangle_fixture(32);
    for id in 100..132 {
        assert!(fresh.set_modifier(id, 16.0, 0.0));
    }
    settle(&mut fresh, "batch-fresh");
    assert_eq!(differences(&actual, &pixels(&mut fresh)), 0);
}

fn records(records: &[Vec<u8>]) -> Vec<u8> {
    use crate::delta::generated_layout_v2::*;
    let mut out = DELTA_MAGIC_BYTES.to_vec();
    out.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    out.extend_from_slice(&(records.len() as u32).to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    for record in records {
        out.extend_from_slice(record);
    }
    out
}
fn remove_record(id: u32) -> Vec<u8> {
    use crate::delta::generated_layout_v2::OP_REMOVE;
    let mut out = vec![OP_REMOVE, 0, 0, 0];
    out.extend_from_slice(&4u32.to_le_bytes());
    out.extend_from_slice(&id.to_le_bytes());
    out
}
fn core_record(id: u32, parent: u32, kind: u8, x: f32, w: f32, h: f32, variant: u32) -> Vec<u8> {
    use crate::delta::generated_layout_v2::*;
    let mut core = vec![0; UPSERT_CORE_SIZE];
    for (offset, value) in [
        (OFFSET_ID, id),
        (OFFSET_PARENT, parent),
        (OFFSET__RESERVED, variant),
    ] {
        core[offset..offset + 4].copy_from_slice(&value.to_le_bytes());
    }
    core[OFFSET_KIND] = kind;
    core[OFFSET_FLAGS] = CORE_FLAG_VISIBLE;
    core[OFFSET_BLENDMODE] = BLEND_NORMAL;
    for (offset, value) in [
        (OFFSET_X, x),
        (OFFSET_W, w),
        (OFFSET_H, h),
        (OFFSET_OPACITY, 1.0f32),
    ] {
        core[offset..offset + 4].copy_from_slice(&value.to_le_bytes());
    }
    let mut out = vec![OP_UPSERT, 0, 0, 0];
    out.extend_from_slice(&(UPSERT_CORE_SIZE as u32).to_le_bytes());
    out.extend(core);
    out
}

#[test]
fn dormant_variant_modifier_is_invalidated_before_reattachment() {
    use crate::delta::generated_layout_v2::KIND_INSTANCE;
    let mut state = rectangle_fixture(1);
    settle(&mut state, "dormant-initial");
    assert!(state.snapshot_pool.variant_count() > 0);
    assert!(state.variant_facts.contains_key(&10));
    let detach = records(&(20..84).map(remove_record).collect::<Vec<_>>());
    assert_eq!(state.apply_deltas(&detach), 0);
    assert!(!state.pool.is_variant_key(10));
    assert!(
        state.snapshot_pool.variant_count() > 0,
        "cached dormant snapshot must survive detach with no frame"
    );
    assert!(state.set_modifier(100, 16.0, 0.0));
    let before = state.variant_invalidation_counts_for_test;
    let reattach = records(
        &(20..84)
            .map(|id| {
                core_record(
                    id,
                    ROOT_PARENT,
                    KIND_INSTANCE,
                    (id - 20) as f32,
                    120.0,
                    40.0,
                    10,
                )
            })
            .collect::<Vec<_>>(),
    );
    assert_eq!(state.apply_deltas(&reattach), 0);
    assert!(
        state.variant_invalidation_counts_for_test.0 > before.0,
        "old dormant root must be closed before reattachment changes variant-key status"
    );
    assert!(state.pending_modifier_ids.is_empty());
    settle(&mut state, "dormant-warm");
    let actual = pixels(&mut state);
    let mut fresh = rectangle_fixture(1);
    assert_eq!(fresh.apply_deltas(&detach), 0);
    assert!(fresh.set_modifier(100, 16.0, 0.0));
    assert_eq!(fresh.apply_deltas(&reattach), 0);
    settle(&mut fresh, "dormant-fresh");
    assert_eq!(differences(&actual, &pixels(&mut fresh)), 0);
}

#[test]
fn modifier_then_reparent_resolves_old_ancestry_before_delta() {
    use crate::delta::generated_layout_v2::KIND_RECT;
    let mut state = rectangle_fixture(1);
    state.pool.upsert(Shape {
        id: 200,
        parent: ROOT_PARENT,
        kind: Kind::Frame,
        x: 20_000_000.0,
        w: 120.0,
        h: 40.0,
        ..Default::default()
    });
    state.pool.upsert(Shape {
        id: 201,
        parent: ROOT_PARENT,
        kind: Kind::Instance,
        instance_variant: Some(200),
        y: 60.0,
        w: 120.0,
        h: 40.0,
        ..Default::default()
    });
    tiles::reindex_grid(&mut state);
    settle(&mut state, "reparent-initial");
    assert!(state.set_modifier(100, 16.0, 0.0));
    let change = records(&[core_record(100, 200, KIND_RECT, 0.0, 32.0, 32.0, 0)]);
    assert_eq!(state.apply_deltas(&change), 0);
    assert!(state.pending_modifier_ids.is_empty());
    settle(&mut state, "reparent-warm");
    let actual = pixels(&mut state);
    let mut fresh = rectangle_fixture(1);
    fresh.pool.upsert(Shape {
        id: 200,
        parent: ROOT_PARENT,
        kind: Kind::Frame,
        x: 20_000_000.0,
        w: 120.0,
        h: 40.0,
        ..Default::default()
    });
    fresh.pool.upsert(Shape {
        id: 201,
        parent: ROOT_PARENT,
        kind: Kind::Instance,
        instance_variant: Some(200),
        y: 60.0,
        w: 120.0,
        h: 40.0,
        ..Default::default()
    });
    tiles::reindex_grid(&mut fresh);
    assert!(fresh.set_modifier(100, 16.0, 0.0));
    assert_eq!(fresh.apply_deltas(&change), 0);
    settle(&mut fresh, "reparent-fresh");
    assert_eq!(differences(&actual, &pixels(&mut fresh)), 0);
}

#[test]
fn modifier_then_delete_and_bulk_discard_pending_old_scene_work() {
    for bulk in [false, true] {
        let mut state = rectangle_fixture(2);
        settle(&mut state, "replace-initial");
        assert!(state.set_modifier(100, 16.0, 0.0));
        let change = if bulk {
            crate::testing::tiny_scene_delta_v2().0
        } else {
            records(&[remove_record(100)])
        };
        assert_eq!(state.apply_deltas(&change), 0);
        assert!(state.pending_modifier_ids.is_empty());
        settle(&mut state, "replace-warm");
        let actual = pixels(&mut state);
        let mut fresh = rectangle_fixture(2);
        assert!(fresh.set_modifier(100, 16.0, 0.0));
        assert_eq!(fresh.apply_deltas(&change), 0);
        settle(&mut fresh, "replace-fresh");
        assert_eq!(differences(&actual, &pixels(&mut fresh)), 0);
    }
}

fn nested_fixture() -> RenderState {
    let mut state = rectangle_fixture(1);
    state.pool.upsert(Shape {
        id: 300,
        parent: ROOT_PARENT,
        kind: Kind::Frame,
        x: 20_000_000.0,
        w: 120.0,
        h: 40.0,
        ..Default::default()
    });
    state.pool.upsert(Shape {
        id: 301,
        parent: 300,
        kind: Kind::Instance,
        instance_variant: Some(10),
        w: 120.0,
        h: 40.0,
        ..Default::default()
    });
    for id in 20..84 {
        let mut instance = state.pool.get(id).unwrap().clone();
        instance.instance_variant = Some(300);
        state.pool.upsert(instance);
    }
    tiles::reindex_grid(&mut state);
    state
}
#[test]
fn nested_source_modifier_closes_each_reverse_variant_once() {
    let mut state = nested_fixture();
    settle(&mut state, "nested-initial");
    let before_pixels = pixels(&mut state);
    let before = state.variant_invalidation_counts_for_test;
    assert!(state.set_modifier(100, 16.0, 0.0));
    settle(&mut state, "nested-warm");
    let after = state.variant_invalidation_counts_for_test;
    assert_eq!((after.0 - before.0, after.1 - before.1), (2, 65));
    let actual = pixels(&mut state);
    let mut fresh = nested_fixture();
    assert!(fresh.set_modifier(100, 16.0, 0.0));
    settle(&mut fresh, "nested-fresh");
    let reference = pixels(&mut fresh);
    assert!(differences(&before_pixels, &reference) > 16);
    assert_eq!(differences(&actual, &reference), 0);
}

fn export_bytes(state: &mut RenderState, id: u32) -> Vec<u8> {
    for _ in 0..128 {
        state.export_step(1000.0, &InstantClock::new());
        if let Some(outcome) = state.take_export_outcome(id) {
            return match outcome {
                ExportOutcome::Completed(artifact) => artifact.bytes,
                other => panic!("required export did not complete: {other:?}"),
            };
        }
    }
    panic!("accepted export did not terminate within128 steps");
}
#[test]
fn accepted_export_pins_modifier_before_live_batch_is_drained() {
    let request = NodeExportRequest {
        node_id: 20,
        scale: 1.0,
        format: 0,
        quality: 100,
        contents_only: false,
        time_s: 0.0,
    };
    let mut state = rectangle_fixture(1);
    settle(&mut state, "export-initial");
    assert!(state.set_modifier(100, 16.0, 0.0));
    let pending = state.pending_modifier_ids.clone();
    let id = state.begin_node_export(request);
    assert!(matches!(
        state.export_status(id),
        ExportStatus::Queued | ExportStatus::Active
    ));
    assert_eq!(
        state.pending_modifier_ids, pending,
        "acceptance must not force a live render"
    );
    assert!(state.clean_modifiers());
    settle(&mut state, "export-live-clean");
    let actual = export_bytes(&mut state, id);
    let mut fresh = rectangle_fixture(1);
    assert!(fresh.set_modifier(100, 16.0, 0.0));
    let reference_id = fresh.begin_node_export(request);
    let reference = export_bytes(&mut fresh, reference_id);
    assert!(!actual.is_empty());
    assert_eq!(actual, reference);
    let clean_id = state.begin_node_export(request);
    assert_ne!(
        actual,
        export_bytes(&mut state, clean_id),
        "pinned source translation must be visible in export"
    );
}

fn detach_all(state: &mut RenderState) {
    assert_eq!(
        state.apply_deltas(&records(&(20..84).map(remove_record).collect::<Vec<_>>())),
        0
    );
    assert!(!state.pool.is_variant_key(10));
    assert!(
        state.variant_facts.is_empty(),
        "actual removal must clear facts for this lifecycle"
    );
    assert!(
        state.snapshot_pool.variant_count() > 0,
        "a dormant snapshot must remain before the tested input"
    );
}
fn reattach_all(state: &mut RenderState) {
    use crate::delta::generated_layout_v2::KIND_INSTANCE;
    assert_eq!(
        state.apply_deltas(&records(
            &(20..84)
                .map(|id| core_record(
                    id,
                    ROOT_PARENT,
                    KIND_INSTANCE,
                    (id - 20) as f32,
                    120.0,
                    40.0,
                    10
                ))
                .collect::<Vec<_>>()
        )),
        0
    );
}

#[test]
fn authored_source_edit_invalidates_snapshot_after_removal_clears_facts() {
    use crate::delta::generated_layout_v2::KIND_RECT;
    let mut state = rectangle_fixture(1);
    settle(&mut state, "authored-dormant-initial");
    let initial = pixels(&mut state);
    detach_all(&mut state);
    let change = records(&[core_record(100, 10, KIND_RECT, 16.0, 32.0, 32.0, 0)]);
    assert_eq!(state.apply_deltas(&change), 0);
    assert_eq!(
        state.snapshot_pool.variant_count(),
        0,
        "authored input must invalidate real retained pixels"
    );
    reattach_all(&mut state);
    settle(&mut state, "authored-dormant-warm");
    let actual = pixels(&mut state);
    let mut fresh = rectangle_fixture(1);
    assert_eq!(fresh.apply_deltas(&change), 0);
    settle(&mut fresh, "authored-dormant-fresh");
    let reference = pixels(&mut fresh);
    assert!(differences(&initial, &reference) > 16);
    assert_eq!(differences(&actual, &reference), 0);
}

fn registered_font_fixture(replacement: bool) -> RenderState {
    let mut state = fixture();
    let mut source = state.pool.get(11).unwrap().clone();
    let text = source.text.as_mut().unwrap();
    for paragraph in &mut text.paragraphs {
        for span in &mut paragraph.spans {
            span.font_id = 1;
            span.font_alias = "1-400-normal".into();
        }
    }
    // Keep source caption stable across detach/reinsert even without old instance props.
    source.component_prop_refs = None;
    state.pool.upsert(source);
    assert!(
        !state.fonts.uses_family("1-400-normal"),
        "fixture begins with actual bundled fallback, not this logical family"
    );
    if replacement {
        replace_font(&mut state);
    }
    tiles::reindex_grid(&mut state);
    state
}
fn replace_font(state: &mut RenderState) {
    state.register_font(
        1,
        1,
        include_bytes!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../testing/e2e/fixtures/fonts/lobster-latin-400-normal.ttf"
        )),
        400,
        0,
        0,
    );
}
#[test]
fn first_font_arrival_invalidates_snapshot_after_removal_clears_facts() {
    let mut state = registered_font_fixture(false);
    settle(&mut state, "font-dormant-initial");
    let initial = read(&mut state, "font-initial");
    detach_all(&mut state);
    replace_font(&mut state);
    assert_eq!(
        state.snapshot_pool.variant_count(),
        0,
        "font replacement must reach retained snapshot owner"
    );
    reattach_all(&mut state);
    settle(&mut state, "font-dormant-warm");
    let actual = read(&mut state, "font-warm");
    let mut fresh = registered_font_fixture(true);
    settle(&mut fresh, "font-dormant-fresh");
    let reference = read(&mut fresh, "font-fresh");
    assert!(
        differences(&initial, &reference) > 16,
        "first registration of the logical family must visibly change glyphs"
    );
    assert_eq!(differences(&actual, &reference), 0);
}

fn image_fixture(blue: bool) -> RenderState {
    use crate::scene::paint_data::{ImageRef, Paint};
    let mut state = rectangle_fixture(1);
    let mut source = state.pool.get(100).unwrap().clone();
    source.fills[0].paint = Paint::Image {
        image: ImageRef {
            asset_id: 77,
            ..Default::default()
        },
    };
    state.pool.upsert(source);
    state.register_asset_rgba(
        77,
        if blue {
            vec![0, 0, 255, 255]
        } else {
            vec![255, 0, 0, 255]
        },
        1,
        1,
    );
    tiles::reindex_grid(&mut state);
    state
}
#[test]
fn resource_replacement_while_detached_converges_to_fresh_pixels() {
    let mut state = image_fixture(false);
    settle(&mut state, "resource-dormant-initial");
    assert!(state.asset_texture_resident(77));
    let initial = pixels(&mut state);
    detach_all(&mut state);
    state.register_asset_rgba(77, vec![0, 0, 255, 255], 1, 1);
    // Deleted observed consumers cannot name their former variant; reupload on
    // reattachment may be the later authoritative invalidation. Require pixels,
    // not an unproven assertion that this registration alone closes ownership.
    reattach_all(&mut state);
    settle(&mut state, "resource-dormant-warm");
    let actual = pixels(&mut state);
    let mut fresh = image_fixture(true);
    settle(&mut fresh, "resource-dormant-fresh");
    let reference = pixels(&mut fresh);
    assert!(differences(&initial, &reference) > 16);
    assert_eq!(differences(&actual, &reference), 0);
}

// Append to render/engine/modifier_invalidation_tests.rs. The existing module
// already owns a macOS+Metal test boundary and imports super::* / Shape / Kind.
// No production test accessor or native frame alias is required.
fn repeat_drag_fixture() -> RenderState {
    let (ctx, surface) = crate::platform::metal::offscreen_pair(512, 512)
        .expect("consecutive native drag regression requires real Metal");
    let mut state = RenderState::new(ctx, surface, Viewport::default());
    state.set_background(0x00ffffff, 0, 1);
    state.set_viewport(0., 0., 1., 512., 512., 1.);
    for id in 1u32..=16 {
        state.pool.upsert(Shape {
            id,
            parent: ROOT_PARENT,
            kind: Kind::Rect,
            x: 20. + ((id - 1) % 4) as f32 * 130.,
            y: 20. + ((id - 1) / 4) as f32 * 130.,
            w: 15.,
            h: 10.,
            visible: true,
            opacity: 1.,
            fills: vec![crate::scene::paint_data::Fill {
                visible: true,
                opacity: 1.,
                blend_mode: crate::scene::paint_data::BlendMode::Normal,
                paint: crate::scene::paint_data::Paint::Solid { rgba: 0xf02030ff },
            }],
            ..Default::default()
        });
    }
    tiles::reindex_grid(&mut state);
    state
}

fn drag_frame(state: &mut RenderState) -> FrameType {
    // Compare rested GPU pixels across identical input frames. Each frame
    // advances the scene clock and consumes a deterministic work budget.
    let clock = FakeClock::starting_at(state.frame_counter as f64 * 16., 0.01);
    let outcome = state.render(16., &clock);
    state.ctx.flush_submit_and_sync_cpu().expect("Skia flush");
    outcome
}

fn drag_rest(state: &mut RenderState) {
    for _ in 0..300 {
        if drag_frame(state) == FrameType::Full && !state.fast_mode_active_for_test() {
            let first = state.read_screen_rgba_for_test();
            for _ in 0..8 {
                assert_eq!(drag_frame(state), FrameType::Full);
                assert_eq!(state.read_screen_rgba_for_test(), first, "idle pixels");
            }
            return;
        }
    }
    panic!("drag did not reach a rested Full endpoint within 300 frames");
}

fn move_document_nodes(state: &mut RenderState, ids: &[u32], translation: (f32, f32)) {
    use crate::delta::generated_layout_v2 as layout;
    let mut bytes = layout::DELTA_MAGIC_BYTES.to_vec();
    bytes.extend_from_slice(&layout::DELTA_V2_VERSION.to_le_bytes());
    bytes.extend_from_slice(&(ids.len() as u32).to_le_bytes());
    bytes.extend_from_slice(&0u16.to_le_bytes());
    for id in ids {
        let shape = state.pool.get(*id).unwrap();
        bytes.push(layout::OP_POSITION);
        bytes.extend_from_slice(&[0; 3]);
        bytes.extend_from_slice(&(layout::POSITION_RECORD_SIZE as u32).to_le_bytes());
        bytes.extend_from_slice(&id.to_le_bytes());
        bytes.extend_from_slice(&(shape.x + translation.0).to_le_bytes());
        bytes.extend_from_slice(&(shape.y + translation.1).to_le_bytes());
    }
    assert_eq!(state.apply_deltas(&bytes), 0);
}

fn repeat_drag_position(state: &mut RenderState, ids: &[u32], translation: (f32, f32)) {
    move_document_nodes(state, ids, translation);
    assert!(state.clean_modifiers());
}

#[test]
fn document_writes_during_a_drag_and_reveal_keep_committed_tiles() {
    use crate::scene::chrome_state::ChromeSceneReveal;

    let mut actual = repeat_drag_fixture();
    let mut reference = repeat_drag_fixture();
    drag_rest(&mut actual);
    drag_rest(&mut reference);
    for (index, dx) in [8., 16., 24., 32., 40.].into_iter().enumerate() {
        if index == 0 {
            assert!(actual.set_modifier_group(&[1], dx, 0.));
        } else {
            assert!(actual.update_modifier_group(dx, 0.));
        }
        // The first write can arrive before the group's first paint. Later
        // pointer-only frames must not start re-baking the moving rectangle.
        if index % 2 == 0 {
            for state in [&mut actual, &mut reference] {
                move_document_nodes(state, &[2], (4., 0.));
            }
        }
        move_document_nodes(&mut reference, &[1], (8., 0.));
        let opacity = (index + 1) as f32 / 6.;
        for state in [&mut actual, &mut reference] {
            state.chrome.scene_reveals = vec![ChromeSceneReveal {
                id: 2,
                clip: 1.,
                opacity,
            }];
        }
        drag_frame(&mut actual);
        assert!(actual.direct_modifier_paint);
        assert_eq!(crate::metrics::frame_metrics().tiles_rerastered, 0);
        drag_frame(&mut reference);
        assert_eq!(
            actual.read_screen_rgba_for_test(),
            reference.read_screen_rgba_for_test()
        );
    }
    // Commit the last drag pose then clean. The selected and separately
    // edited rectangles must land in their authored positions immediately.
    repeat_drag_position(&mut actual, &[1], (40., 0.));
    for state in [&mut actual, &mut reference] {
        assert!(state.set_chrome(&[]));
        drag_frame(state);
    }
    assert_eq!(
        actual.read_screen_rgba_for_test(),
        reference.read_screen_rgba_for_test()
    );
    drag_rest(&mut actual);
    drag_rest(&mut reference);
    assert_eq!(
        actual.read_screen_rgba_for_test(),
        reference.read_screen_rgba_for_test()
    );
}

#[test]
fn introducing_a_remote_variant_use_during_drag_updates_its_pixels() {
    use crate::delta::generated_layout_v2::{KIND_FRAME, KIND_INSTANCE};

    let mut state = repeat_drag_fixture();
    let mut source = state.pool.get(1).unwrap().clone();
    source.parent = 17;
    state.pool.upsert(source);
    let variant = core_record(17, ROOT_PARENT, KIND_FRAME, 0., 64., 64., 0);
    assert_eq!(state.apply_deltas(&records(&[variant])), 0);
    tiles::reindex_grid(&mut state);
    drag_rest(&mut state);
    assert!(state.set_modifier_group(&[1], 10., 0.));
    drag_frame(&mut state);
    assert!(state.direct_modifier_paint);
    let instances: Vec<_> = (25..29)
        .map(|id| {
            core_record(
                id,
                ROOT_PARENT,
                KIND_INSTANCE,
                120. + (id - 25) as f32 * 90.,
                64.,
                64.,
                17,
            )
        })
        .collect();
    assert_eq!(state.apply_deltas(&records(&instances)), 0);
    drag_frame(&mut state);
    assert!(state.modifier_tiles_live && !state.direct_modifier_paint);
    for id in 25..29 {
        let x = state.pool.get(id).unwrap().x as i32;
        let pixel = state.sample_pixels(x + 42, 25, 1, 1);
        assert_eq!(pixel, vec![0xf0, 0x20, 0x30, 0xff], "instance {id}");
    }
}

// Independent renderer owns rested canonical A. Select the expected drawing
// representation without repeating the admission logic under review. No source
// data/textures are borrowed from the candidate and no AA setting is overridden.
fn repeat_drag_reference(state: &mut RenderState, direct: bool, translation: (f32, f32)) {
    state.pending_modifier_ids.clear();
    state.modifier_group_changed = false;
    state.modifier_tiles_live = false;
    state.direct_modifier_paint = direct;
    state.compositor_translation = (!direct).then_some(translation);
    state.compositor_uses_group = !direct;
    if !direct {
        state.direct_paint_plan = None;
    }
}

fn repeat_drag_check_model(actual: &RenderState, reference: &RenderState) {
    let mut ids: Vec<_> = actual.pool.ids().collect();
    ids.sort_unstable();
    let mut other: Vec<_> = reference.pool.ids().collect();
    other.sort_unstable();
    assert_eq!(ids, other);
    for id in ids {
        assert_eq!(
            actual.pool.get(id),
            reference.pool.get(id),
            "canonical {id}"
        );
        assert_eq!(
            actual.grid.tiles_of(id),
            reference.grid.tiles_of(id),
            "grid {id}"
        );
    }
}

fn repeat_drag_check_motion(
    state: &RenderState,
    ids: &[u32],
    direct: bool,
    translation: (f32, f32),
) {
    assert!(
        !state.modifier_tiles_live,
        "a canonical cleanup is not a live overlay"
    );
    assert_eq!(state.direct_modifier_paint, direct);
    assert_eq!(
        state.compositor_translation,
        (!direct).then_some(translation)
    );
    assert_eq!(state.modifiers.translation_group_value(), Some(translation));
    for id in ids {
        let shape = state.pool.get(*id).unwrap();
        let effective = state.modifiers.effective_local(shape);
        assert_eq!(effective.x.to_bits(), (shape.x + translation.0).to_bits());
        assert_eq!(effective.y.to_bits(), (shape.y + translation.1).to_bits());
    }
}

#[test]
fn consecutive_translation_groups_preserve_ready_tiles_and_unsettled_motion() {
    for (settled_a, a_subset, changed_membership) in [
        (false, false, false),
        (true, false, false),
        (false, true, false),
        (false, false, true),
    ] {
        let mut actual = repeat_drag_fixture();
        let mut reference = repeat_drag_fixture();
        drag_rest(&mut actual);
        drag_rest(&mut reference);
        assert_eq!(
            actual.read_screen_rgba_for_test(),
            reference.read_screen_rgba_for_test()
        );
        let mut ids = actual.pool.roots().to_vec();
        ids.sort_unstable();
        assert_eq!(ids.len(), 16);
        if a_subset {
            ids.pop();
        }
        assert!(actual.set_modifier_group(&ids, 19., 13.));
        assert!(reference.set_modifier_group(&ids, 19., 13.));
        drag_frame(&mut actual);
        drag_frame(&mut reference);
        repeat_drag_position(&mut actual, &ids, (19., 13.));
        repeat_drag_position(&mut reference, &ids, (19., 13.));
        let old_cleanup = actual.pending_modifier_ids.clone();
        let old_grid = actual.grid.membership_revision();
        assert!(!actual.set_modifier_group(&[], 0., 0.));
        assert_eq!(actual.pending_modifier_ids, old_cleanup);
        assert_eq!(actual.grid.membership_revision(), old_grid);
        drag_rest(&mut reference);
        if settled_a {
            drag_rest(&mut actual);
            assert!(!actual.modifier_tiles_live);
        }
        if changed_membership {
            ids.pop();
        }
        let direct = !settled_a || a_subset || changed_membership;
        assert!(actual.set_modifier_group(&ids, -11., 7.));
        assert!(reference.set_modifier_group(&ids, -11., 7.));
        for (index, translation) in [(-11f32, 7f32), (-23., 11.), (9., -7.)]
            .into_iter()
            .enumerate()
        {
            if index != 0 {
                assert!(actual.update_modifier_group(translation.0, translation.1));
                assert!(reference.update_modifier_group(translation.0, translation.1));
            }
            actual.prepare_pending_modifiers_for_frame();
            repeat_drag_reference(&mut reference, direct, translation);
            repeat_drag_check_model(&actual, &reference);
            repeat_drag_check_motion(&actual, &ids, direct, translation);
            let revision = actual.modifiers.revision();
            let grid = actual.grid.membership_revision();
            assert!(!actual.set_modifier_group(&ids, translation.0, translation.1));
            assert!(!actual.update_modifier_group(translation.0, translation.1));
            assert_eq!(actual.modifiers.revision(), revision);
            assert_eq!(actual.grid.membership_revision(), grid);
            drag_frame(&mut actual);
            drag_frame(&mut reference);
            assert_eq!(actual.read_screen_rgba_for_test(), reference.read_screen_rgba_for_test(),
                "second gesture pixels: settled={settled_a}, subset={a_subset}, changed={changed_membership}, step={index}");
        }
        repeat_drag_position(&mut actual, &ids, (9., -7.));
        repeat_drag_position(&mut reference, &ids, (9., -7.));
        drag_rest(&mut actual);
        drag_rest(&mut reference);
        repeat_drag_check_model(&actual, &reference);
        assert_eq!(
            actual.read_screen_rgba_for_test(),
            reference.read_screen_rgba_for_test(),
            "final canonical pixels"
        );
    }
}

// A resource becoming ready during composited motion must not move the tile grid.
fn late_compositor_fixture(font: bool) -> RenderState {
    use crate::scene::paint_data::{BlendMode, Fill, ImageRef, Paint};
    let (ctx, surface) = crate::platform::metal::offscreen_pair(1200, 512)
        .expect("late compositor resource control requires real Metal");
    let mut state = RenderState::new(ctx, surface, Viewport::default());
    state.set_background(0x00ffffff, 0, 1);
    state.set_viewport(0., 0., 1., 1200., 512., 1.);
    let mut resource = Shape {
        id: 1,
        parent: ROOT_PARENT,
        kind: if font { Kind::Text } else { Kind::Rect },
        x: 24.,
        y: 24.,
        w: if font { 180. } else { 80. },
        h: 60.,
        visible: true,
        opacity: 1.,
        ..Default::default()
    };
    if font {
        let mut text = text_data("AV late faces");
        for paragraph in &mut text.paragraphs {
            for span in &mut paragraph.spans {
                span.font_id = 77;
                span.font_alias = "77-400-normal".into();
                span.font_size = 24.;
            }
        }
        resource.text = Some(text);
    } else {
        resource.fills = vec![Fill {
            visible: true,
            opacity: 1.,
            blend_mode: BlendMode::Normal,
            paint: Paint::Image {
                image: ImageRef {
                    asset_id: 77,
                    ..Default::default()
                },
            },
        }];
        state.register_asset_rgba(77, vec![220, 20, 80, 255], 1, 1);
    }
    state.pool.upsert(resource);
    state.pool.upsert(Shape {
        id: 2,
        parent: ROOT_PARENT,
        kind: Kind::Rect,
        x: 400.,
        y: 220.,
        w: 40.,
        h: 30.,
        visible: true,
        opacity: 1.,
        fills: vec![Fill {
            visible: true,
            opacity: 1.,
            blend_mode: BlendMode::Normal,
            paint: Paint::Solid { rgba: 0x3050e0ff },
        }],
        ..Default::default()
    });
    tiles::reindex_grid(&mut state);
    state
}

fn late_compositor_register(state: &mut RenderState, font: bool) {
    if font {
        state.register_font(
            77,
            501,
            include_bytes!(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/../../testing/e2e/fixtures/fonts/lobster-latin-400-normal.ttf"
            )),
            400,
            0,
            0,
        );
        assert!(state.fonts.uses_family("77-400-normal"));
    } else {
        state.register_asset_rgba(77, vec![20, 220, 60, 255], 1, 1);
    }
}

fn late_compositor_control(font: bool, scalar_update: bool) {
    let mut actual = late_compositor_fixture(font);
    let mut reference = late_compositor_fixture(font);
    drag_rest(&mut actual);
    late_compositor_register(&mut reference, font);
    drag_rest(&mut reference);
    let mut roots = actual.pool.roots().to_vec();
    roots.sort_unstable();
    assert_eq!(roots, vec![1, 2]);
    if !font {
        assert!(
            actual.resource_needs.users.get(&1).unwrap().contains(&77),
            "positive known asset user"
        );
    } else {
        assert!(
            !actual.fonts.uses_family("77-400-normal"),
            "actual must begin with fallback face"
        );
        assert!(
            actual.text_layout.contains_key(&1),
            "actual must own warmed fallback layout"
        );
    }
    assert!(actual.set_modifier_group(&[1, 2], 520., 0.));
    assert!(reference.set_modifier_group(&[1, 2], 520., 0.));
    actual.prepare_pending_modifiers_for_frame();
    reference.prepare_pending_modifiers_for_frame();
    assert_eq!(actual.compositor_translation, Some((520., 0.)));
    assert_eq!(reference.compositor_translation, Some((520., 0.)));
    drag_frame(&mut actual);
    drag_frame(&mut reference);
    assert_ne!(
        actual.read_screen_rgba_for_test(),
        reference.read_screen_rgba_for_test(),
        "positive resource witness: replacement font/image must change visible output"
    );
    let mut source_shapes: Vec<_> = actual
        .pool
        .ids()
        .map(|id| (id, actual.pool.get(id).unwrap().clone()))
        .collect();
    source_shapes.sort_unstable_by_key(|(id, _)| *id);
    late_compositor_register(&mut actual, font);
    let mut arrived_shapes: Vec<_> = actual
        .pool
        .ids()
        .map(|id| (id, actual.pool.get(id).unwrap().clone()))
        .collect();
    arrived_shapes.sort_unstable_by_key(|(id, _)| *id);
    assert_eq!(
        arrived_shapes, source_shapes,
        "resource channel must not rewrite authored shapes"
    );
    let grid_after_arrival = actual.grid.tiles_of(1) == reference.grid.tiles_of(1);
    let translation = if scalar_update {
        (560., 0.)
    } else {
        (520., 0.)
    };
    if scalar_update {
        assert!(actual.update_modifier_group(translation.0, translation.1));
        assert!(reference.update_modifier_group(translation.0, translation.1));
    }
    actual.prepare_pending_modifiers_for_frame();
    reference.prepare_pending_modifiers_for_frame();
    let grid_before_paint = actual.grid.tiles_of(1) == reference.grid.tiles_of(1);
    drag_frame(&mut actual);
    drag_frame(&mut reference);
    drag_rest(&mut actual);
    drag_rest(&mut reference);
    let completed_pixels_equal =
        actual.read_screen_rgba_for_test() == reference.read_screen_rgba_for_test();
    let completed_grid_equal = actual.grid.tiles_of(1) == reference.grid.tiles_of(1);
    assert!(actual.clean_modifiers());
    assert!(reference.clean_modifiers());
    drag_rest(&mut actual);
    drag_rest(&mut reference);
    let final_pixels_equal =
        actual.read_screen_rgba_for_test() == reference.read_screen_rgba_for_test();
    let final_grid_equal = actual.grid.tiles_of(1) == reference.grid.tiles_of(1);
    for id in [1, 2] {
        assert_eq!(
            actual.pool.get(id),
            reference.pool.get(id),
            "canonical shape unchanged {id}"
        );
    }
    assert!(
        grid_after_arrival && grid_before_paint && completed_grid_equal && final_grid_equal,
        "canonical resource grid must not adopt compositor translation"
    );
    assert!(
        completed_pixels_equal && final_pixels_equal,
        "completed resource pixels at identical canonical/group pose must be exact"
    );
}

#[test]
fn late_resource_arrival_compositor_image_without_update() {
    late_compositor_control(false, false);
}
#[test]
fn late_resource_arrival_compositor_image_with_scalar_update() {
    late_compositor_control(false, true);
}
#[test]
fn late_resource_arrival_compositor_font_without_update() {
    late_compositor_control(true, false);
}
#[test]
fn late_resource_arrival_compositor_font_with_scalar_update() {
    late_compositor_control(true, true);
}

fn box_preview_fixture(scale: f32, changed: Option<bool>) -> RenderState {
    use crate::scene::paint_data::{BlendMode, Fill, Paint};
    let (ctx, surface) = crate::platform::metal::offscreen_pair(256, 256)
        .expect("live box preview requires real Metal");
    let mut state = RenderState::new(ctx, surface, Viewport::default());
    state.set_background(0x00ffffff, 0, 1);
    state.set_viewport(0., 0., scale, 256., 256., 1.);
    state.set_fast_mode(false);
    for (id, parent, x, y, w, h, color) in [
        (1, ROOT_PARENT, 20., 20., 120., 100., 0xe04040ff),
        (2, 1, 20., 20., 70., 40., 0x3050e0ff),
        (3, 2, 10., 5., 20., 15., 0x30e050ff),
    ] {
        state.pool.upsert(Shape {
            id,
            parent,
            kind: Kind::Frame,
            x: x / scale,
            y: y / scale,
            w: if id == 1 && changed == Some(false) {
                200. / scale
            } else {
                w / scale
            },
            h: h / scale,
            rotation: if id == 2 && changed == Some(true) {
                37.
            } else {
                0.
            },
            fills: vec![Fill {
                visible: true,
                opacity: 1.,
                blend_mode: BlendMode::Normal,
                paint: Paint::Solid { rgba: color },
            }],
            ..Default::default()
        });
    }
    tiles::reindex_grid(&mut state);
    state
}

#[test]
fn live_box_gestures_match_committed_pixels_at_every_bake_scale() {
    for scale in [0.125, 0.5, 1., 2.] {
        for rotate_child in [false, true] {
            let mut actual = box_preview_fixture(scale, None);
            drag_rest(&mut actual);
            let initial = actual.read_screen_rgba_for_test();
            let id = if rotate_child { 2 } else { 1 };
            let shape = actual.pool.get(id).unwrap().clone();
            assert!(actual.set_modifier_box(
                id,
                shape.x,
                shape.y,
                if rotate_child { shape.w } else { 200. / scale },
                shape.h,
                if rotate_child { 37. } else { 0. },
                0.,
                false
            ));
            drag_frame(&mut actual);
            let first_preview = actual.read_screen_rgba_for_test();
            drag_rest(&mut actual);
            let settled_preview = actual.read_screen_rgba_for_test();
            let mut reference = box_preview_fixture(scale, Some(rotate_child));
            drag_rest(&mut reference);
            let expected = reference.read_screen_rgba_for_test();
            assert!(
                differences(&initial, &expected) > 16,
                "positive witness scale={scale}, rotate_child={rotate_child}"
            );
            assert_eq!(
                differences(&settled_preview, &expected),
                0,
                "settled preview scale={scale}, rotate_child={rotate_child}"
            );
            assert_eq!(
                differences(&first_preview, &expected),
                0,
                "first preview scale={scale}, rotate_child={rotate_child}"
            );
        }
    }
}
