//! Bounded Base export ownership regression and explicit actual-fixture control.
use super::{job::ExportPhase, ExportOutcome, NodeExportRequest, RegionExportRequest};
use crate::render::{FrameType, InstantClock, RenderState, Viewport};
use crate::testing::export_fixture::{self, Flavor, FONT_BYTES, FONT_ID, TEXT_COUNT};
use skia_safe::{image::CachingHint, AlphaType, ColorType, Data, Image, ImageInfo};

const REQUEST: RegionExportRequest = RegionExportRequest {
    viewport_x: 480.,
    viewport_y: 300.,
    scale: 0.25,
    width: 960.,
    height: 600.,
    dpr: 1.,
    background_rgb: 0x00fa_fafa,
};

fn state(bytes: &[u8]) -> RenderState {
    let (ctx, screen) = crate::platform::metal::offscreen_pair(960, 600)
        .expect("bounded Base export regression requires actual Metal");
    let mut state = RenderState::new(ctx, screen, Viewport::default());
    state.register_font(FONT_ID, FONT_ID, FONT_BYTES, 400, 0, 0);
    assert_eq!(state.apply_deltas(bytes), 0, "fixture applies");
    state
}

struct PreparedText {
    base: [usize; 4],
    auxiliary: [usize; 4],
    font_ids: Vec<u32>,
    registered_font_retained: bool,
    resources_snapshotted: bool,
}

struct Run {
    outcome: ExportOutcome,
    boundary: Option<PreparedText>,
    auxiliary_calls: (usize, usize),
    total_layout_calls: Option<u64>,
}

fn drive(state: &mut RenderState, id: u32) -> Run {
    use crate::render::engine::text_overrides::{
        export_override_job_touches_for_test, reset_export_override_job_touches_for_test,
    };
    reset_export_override_job_touches_for_test();
    #[cfg(debug_assertions)]
    crate::diagnostics::set_enabled(true);
    #[cfg(debug_assertions)]
    crate::diagnostics::reset();
    #[cfg(debug_assertions)]
    let _pass = crate::diagnostics::PassGuard::begin(crate::diagnostics::Pass::Base);
    let clock = InstantClock::default();
    let mut boundary = None;
    let mut steps = 0;
    loop {
        assert!(steps < 10_000, "export did not converge");
        let frame = state.export_step(0.0, &clock);
        steps += 1;
        if let Some((active, job)) = state.export_queue.active() {
            assert_eq!(active, id);
            if job.phase == ExportPhase::EncodeBoundary {
                assert!(boundary.is_none(), "encode boundary visited once");
                let mut font_ids = job.font_family_ids.clone();
                font_ids.sort_unstable();
                boundary = Some(PreparedText {
                    base: [
                        job.pending_text_keys.len(),
                        job.pending_text.len(),
                        job.laid_out_text,
                        job.subtree_text.len(),
                    ],
                    auxiliary: [
                        job.effective_override_text_keys.len(),
                        job.effective_override_text.len(),
                        job.effective_override_laid_out,
                        job.override_text.len(),
                    ],
                    font_ids,
                    registered_font_retained: job.fonts.uses_family("1-400-normal"),
                    resources_snapshotted: job.resources_snapshotted,
                });
            }
        }
        if frame == FrameType::Full {
            break;
        }
    }
    #[cfg(debug_assertions)]
    let total_layout_calls = Some(crate::diagnostics::snapshot().base.layouts);
    #[cfg(not(debug_assertions))]
    let total_layout_calls = None;
    #[cfg(debug_assertions)]
    crate::diagnostics::set_enabled(false);
    Run {
        outcome: state.take_export_outcome(id).expect("terminal outcome"),
        boundary,
        auxiliary_calls: export_override_job_touches_for_test(),
        total_layout_calls,
    }
}

fn run_region(bytes: &[u8]) -> Run {
    let mut state = state(bytes);
    let id = state.begin_region_export(REQUEST);
    drive(&mut state, id)
}

fn completed(run: &Run) -> &[u8] {
    match &run.outcome {
        ExportOutcome::Completed(bytes) => {
            assert!(!bytes.is_empty());
            bytes
        }
        other => panic!("accepted export must complete: {other:?}"),
    }
}

fn pixels(bytes: &[u8]) -> Vec<u8> {
    let image = Image::from_encoded(Data::new_copy(bytes)).expect("decode encoded export");
    let (w, h) = (image.width(), image.height());
    let info = ImageInfo::new((w, h), ColorType::RGBA8888, AlphaType::Unpremul, None);
    let mut rgba = vec![0; (w * h * 4) as usize];
    assert!(image.read_pixels(
        &info,
        &mut rgba,
        (w * 4) as usize,
        (0, 0),
        CachingHint::Allow
    ));
    rgba
}

#[test]
fn bounded_base_never_reserves_or_lays_out_its_paragraphs_twice() {
    let run = run_region(&export_fixture::scene(Flavor::Blue));
    completed(&run);
    let b = run.boundary.as_ref().expect("inspect job before encoding");
    assert_eq!(
        b.base, [TEXT_COUNT as usize; 4],
        "base reservation and layout ownership"
    );
    assert_eq!(b.auxiliary, [0; 4], "no duplicate auxiliary work");
    assert_eq!(
        run.auxiliary_calls,
        (0, 0),
        "no duplicate clone or layout call"
    );
    if let Some(calls) = run.total_layout_calls {
        assert_eq!(calls, TEXT_COUNT as u64);
    }
    assert_eq!(b.font_ids, [FONT_ID]);
    assert!(b.registered_font_retained);
    assert!(b.resources_snapshotted);
}

fn mixed_fixture() -> Vec<u8> {
    std::fs::read(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/scenes/mixed-1k.delta.bin"),
    )
    .expect("generate/restore the actual mixed-1k.delta.bin fixture before this explicit control")
}

#[test]
#[ignore = "explicit actual Mixed1k admission regression; requires generated fixture"]
fn actual_mixed1k_base_text_fits_the_unchanged_export_budget() {
    completed(&run_region(&mixed_fixture()));
}

fn modified_occurrence(component: bool, flat: bool) -> RenderState {
    use crate::delta::generated_layout_v2::SECTION_BIT_TEXT;
    use crate::scene::shape::{InstanceNodeOverride, InstanceOverrides, Kind, PropValue, Shape};
    use crate::scene::shapes_pool::ROOT_PARENT;
    let mut state = state(&export_fixture::scene(Flavor::Blue));
    let mut text = state.pool.get(1).unwrap().clone();
    text.id = 11;
    text.parent = if flat { 20 } else { 10 };
    text.x = 0.;
    text.y = 0.;
    text.w = 180.;
    text.h = 80.;
    let mut effective = text.text.clone().unwrap();
    effective.paragraphs[0].spans[0].text = "Changed words wrap into several visible lines.".into();
    effective.paragraphs[0].spans[0].font_size = 12.;
    if flat {
        text.text = Some(effective.clone());
        text.w = 35.;
    }
    if component && !flat {
        text.component_prop_refs = Some([None, Some(7), None]);
    }
    state.pool.upsert(text);
    state.pool.upsert(Shape {
        id: 10,
        parent: ROOT_PARENT,
        kind: Kind::Frame,
        x: 10000.,
        w: 180.,
        h: 80.,
        ..Shape::default()
    });
    let mut root = Shape {
        id: 20,
        parent: ROOT_PARENT,
        kind: if flat { Kind::Frame } else { Kind::Instance },
        w: 180.,
        h: 80.,
        ..Shape::default()
    };
    if !flat {
        root.instance_variant = Some(10);
        if component {
            root.component_props = Some(vec![(
                7,
                PropValue::Text(effective.paragraphs[0].spans[0].text.clone()),
            )]);
        } else {
            root.instance_overrides = Some(InstanceOverrides {
                hash: 101,
                records: vec![InstanceNodeOverride {
                    source_id: 11,
                    section_mask: SECTION_BIT_TEXT,
                    text: Some(effective),
                    ..InstanceNodeOverride::default()
                }],
            });
        }
    }
    state.pool.upsert(root);
    if !flat {
        assert!(state.set_modifier_box(11, 0., 0., 35., 80., 0., 0., false));
    }
    state
}

fn export_modified(component: bool, flat: bool) -> Run {
    let mut state = modified_occurrence(component, flat);
    let id = state.begin_node_export(NodeExportRequest {
        node_id: 20,
        scale: 1.,
        format: 0,
        quality: 100,
        contents_only: true,
        time_s: 0.0,
    });
    drive(&mut state, id)
}

#[test]
fn captured_modifier_occurrence_text_matches_flattened_prepared_geometry() {
    for component in [false, true] {
        let reference = export_modified(component, true);
        let actual = export_modified(component, false);
        let expected = completed(&reference);
        assert!(
            pixels(expected).chunks_exact(4).any(|p| p[3] > 0),
            "reference must contain painted glyphs"
        );
        assert_eq!(
            completed(&actual),
            expected,
            "component={component}: occurrence must use captured modifier width"
        );
        assert_eq!(
            actual.boundary.as_ref().unwrap().auxiliary[1],
            1,
            "normalized/component layouts remain distinct"
        );
    }
}
