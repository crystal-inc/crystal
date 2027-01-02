//! THE LOAD-BEARING GUARANTEE of the budgeted export: a stepped export is
//! BYTE-IDENTICAL to a single-step one. Everything else about the job (the
//! phase split, the walk chunking, the text batch, the per-slice paint) is an
//! implementation detail that is only allowed to exist because it cannot move a
//! single byte of the encoded output.
//!
//! Run: cargo test --features metal --test export_resumable_metal -- --nocapture
//! Skipped (logged, not failed) on a box with no system-default Metal device,
//! like the other native tests here.

#![cfg(all(target_os = "macos", feature = "metal"))]

use render_core::metrics::frame_metrics;
use render_core::render::engine::{ExportOutcome, RegionExportRequest, RenderState};
use render_core::render::{FrameType, InstantClock, Viewport};

const REQUEST: RegionExportRequest = RegionExportRequest {
    viewport_x: 480.0,
    viewport_y: 300.0,
    scale: 0.25,
    width: 960.0,
    height: 600.0,
    dpr: 1.0,
    background_rgb: 0x00fa_fafa,
};

fn load_scene(name: &str) -> Vec<u8> {
    use render_core::testing::export_fixture::{scene, Flavor};
    scene(match name {
        "amber" => Flavor::Amber,
        "blue" => Flavor::Blue,
        "offset" => Flavor::Offset,
        _ => panic!("unknown bounded export fixture: {name}"),
    })
}

fn unpainted_state(scene: &str) -> Option<RenderState> {
    let (ctx, screen) = render_core::platform::metal::offscreen_pair(1600, 1000)?;
    let mut state = RenderState::new(
        ctx,
        screen,
        Viewport {
            surface_w: 1600.0,
            surface_h: 1000.0,
            ..Viewport::default()
        },
    );
    state.set_background(0x00fa_fafa, 0x00e0_e0e0, 0);
    use render_core::testing::export_fixture::{FONT_BYTES, FONT_ID};
    state.register_font(FONT_ID, FONT_ID, FONT_BYTES, 400, 0, 0);
    let bytes = load_scene(scene);
    assert_eq!(state.apply_deltas(&bytes), 0);
    Some(state)
}

fn state_with(scene: &str) -> Option<RenderState> {
    let mut state = unpainted_state(scene)?;
    let clock = InstantClock::default();
    for _ in 0..8 {
        state.render(16.0, &clock);
    }
    Some(state)
}

fn drive(state: &mut RenderState, id: u32, budget_ms: f64) -> (Vec<u8>, u32) {
    let clock = InstantClock::default();
    let mut steps = 0u32;
    loop {
        let frame = state.export_step(budget_ms, &clock);
        steps += 1;
        assert!(steps < 100_000, "export never completed");
        if frame == FrameType::Full {
            let bytes = match state.take_export_outcome(id) {
                Some(ExportOutcome::Completed(artifact)) => artifact.bytes,
                Some(ExportOutcome::Rejected) => panic!("request {id} was rejected"),
                Some(ExportOutcome::Cancelled) => panic!("request {id} was cancelled"),
                Some(ExportOutcome::Failed) => panic!("request {id} failed"),
                Some(ExportOutcome::ResourceLimit) => {
                    panic!("request {id} exceeded the scene resource limit")
                }
                Some(ExportOutcome::ResourceBytes | ExportOutcome::FileTooLarge) => {
                    panic!("request {id} exceeded the byte resource limit")
                }
                Some(ExportOutcome::SceneCycle) => {
                    panic!("request {id} encountered a scene cycle")
                }
                None => panic!("request {id} had no terminal outcome"),
            };
            return (bytes, steps);
        }
    }
}

#[test]
fn stepped_export_preserves_bytes_and_leaves_the_last_frame_metrics_unchanged() {
    for scene in ["amber", "blue", "offset"] {
        let Some(mut whole) = state_with(scene) else {
            eprintln!("[skip] no Metal device: {scene}");
            continue;
        };
        let whole_id = whole.begin_region_export(REQUEST);
        let (single, single_steps) = drive(&mut whole, whole_id, f64::INFINITY);
        // An unbounded budget spends nothing on budget yields, and stops exactly
        // once, at the encode boundary, which exists to hand the host a
        // scheduling point before the codec runs (it cannot be divided, so it
        // must not start on a step that already spent its time). Two steps, and
        // the second is only that terminal work.
        assert_eq!(
            single_steps, 2,
            "{scene}: an unbounded budget must yield at the encode boundary and nowhere else",
        );
        assert!(!single.is_empty(), "{scene}: produced no bytes");

        // The first Blue frame visits text. A settled frame can skip the
        // scan entirely, leaving no counters for the export to corrupt.
        let (mut stepped, framed) = if scene == "blue" {
            let mut state = unpainted_state(scene).expect("second state");
            state.render(16.0, &InstantClock::default());
            let framed = frame_metrics();
            assert!(
                framed.text_nodes_scanned > 0,
                "the frame must have scanned text, or the counters carry nothing to corrupt"
            );
            (state, Some(framed))
        } else {
            (state_with(scene).expect("second state"), None)
        };
        let stepped_id = stepped.begin_region_export(REQUEST);
        let (chunked, steps) = drive(&mut stepped, stepped_id, 2.0);

        assert!(
            steps > single_steps,
            "{scene}: a 2ms budget must force a yield the unbounded one does not",
        );
        assert_eq!(single, chunked, "{scene}: stepping changed the output");

        if let Some(framed) = framed {
            let after = frame_metrics();
            assert_eq!(
                after.text_nodes_scanned, framed.text_nodes_scanned,
                "the export changed the last frame's text scan count"
            );
            assert_eq!(
                after.text_nodes_laid_out, framed.text_nodes_laid_out,
                "the export laid text out onto the last frame's tally",
            );
            assert!(
                after.text_nodes_laid_out <= after.text_nodes_scanned,
                "laid_out ({}) exceeded scanned ({}): the counters no longer describe a frame",
                after.text_nodes_laid_out,
                after.text_nodes_scanned,
            );
            assert_interleaved_export_preserves_bytes(&single);
        }
    }
}

/// Warm the live paragraphs before testing their invalidation.
fn warm_the_export_region(state: &mut RenderState) {
    let clock = InstantClock::default();
    state.set_viewport(
        REQUEST.viewport_x,
        REQUEST.viewport_y,
        REQUEST.scale,
        1600.0,
        1000.0,
        1.0,
    );
    for _ in 0..40 {
        state.render(16.0, &clock);
    }
}

/// A pinned export must keep its original pixels while a real scene replacement
/// discards the live text cache and interleaved renders refill it with different
/// content under the same IDs. Panning alone cannot guarantee eviction now that
/// valid offscreen paragraphs are retained.
fn assert_interleaved_export_preserves_bytes(expected: &[u8]) {
    // Use the independent uninterrupted Blue export as the reference. The
    // interleaved state has its own warmed live paragraphs before replacement.
    let mut stepped = state_with("blue").expect("second state");
    warm_the_export_region(&mut stepped);
    let clock = InstantClock::default();
    assert!(
        !stepped.text_layout_snapshot(1).is_empty(),
        "live text must be warm"
    );
    let stepped_id = stepped.begin_region_export(REQUEST);

    let mut steps = 0u32;
    let mut panned = 0.0f32;
    let chunked = loop {
        let frame = stepped.export_step(0.0, &clock);
        steps += 1;
        assert!(steps < 100_000, "export never completed");
        if frame == FrameType::Full {
            break match stepped.take_export_outcome(stepped_id) {
                Some(ExportOutcome::Completed(artifact)) => artifact.bytes,
                other => panic!("unexpected outcome {other:?}"),
            };
        }
        if steps == 1 {
            assert_eq!(stepped.apply_deltas(&load_scene("amber")), 0);
            assert!(
                stepped.text_layout_snapshot(1).is_empty(),
                "bulk replacement must discard the old live paragraphs"
            );
        }
        // The old export stays pinned while the editor renders both a disjoint
        // view and the changed scene. Neither missing nor newly laid-out live
        // paragraphs may replace the export's original Blue text.
        panned += 1200.0;
        stepped.set_viewport(-panned, -panned, 1.0, 1600.0, 1000.0, 1.0);
        stepped.render(16.0, &clock);
        stepped.set_viewport(
            REQUEST.viewport_x,
            REQUEST.viewport_y,
            REQUEST.scale,
            1600.0,
            1000.0,
            1.0,
        );
        stepped.render(16.0, &clock);
    };

    assert!(
        steps > 2,
        "work must yield before the mandatory encode boundary"
    );
    assert_eq!(
        expected,
        chunked.as_slice(),
        "a render between steps changed the output",
    );
    let changed_id = stepped.begin_region_export(REQUEST);
    let (changed, _) = drive(&mut stepped, changed_id, f64::INFINITY);
    assert_ne!(
        expected,
        changed.as_slice(),
        "the new live scene must have distinguishable pixels",
    );
}

/// A budget with NOTHING TO SPEND must still make progress. `NaN` leaves
/// `remaining_budget_ms` at zero (`f64::max` discards the NaN), so a step that
/// checked the clock BEFORE advancing would return `Partial` having done no work,
/// and would do so forever. `drive`'s 100_000-step ceiling is what catches that;
/// this trips it on the pre-fix code and completes on the current one.
#[test]
fn an_export_converges_on_a_budget_with_nothing_to_spend() {
    let Some(mut state) = state_with("amber") else {
        eprintln!("[skip] no Metal device");
        return;
    };
    let request_id = state.begin_region_export(REQUEST);
    let (bytes, steps) = drive(&mut state, request_id, f64::NAN);
    assert!(
        steps > 1,
        "an unspendable budget must still yield between steps"
    );
    assert!(!bytes.is_empty(), "and must still finish");
}

/// "Empty bytes = no export" is the contract every host decodes, and a REJECTED
/// request must honour it EVEN WHILE AN EARLIER EXPORT IS STILL IN FLIGHT, on
/// its own turn, after that export has been answered with its own bytes.
///
/// Both halves are how a caller is protected. Answering the rejection early would
/// hand the running export's bytes to the caller whose request was rejected, and
/// it would write them to a file; not answering it at all would park that caller
/// on a turn that never comes.
#[test]
fn a_rejected_request_yields_no_bytes_after_the_in_flight_export_it_queued_behind() {
    let Some(mut state) = state_with("amber") else {
        eprintln!("[skip] no Metal device");
        return;
    };
    let clock = InstantClock::default();

    // Start an export and leave it IN FLIGHT. A zero budget still advances once
    // (every step makes progress before it checks the clock, so a caller handing out
    // no budget cannot spin forever) and then yields, mid-Prepare.
    let running_id = state.begin_region_export(REQUEST);
    assert_eq!(state.export_step(0.0, &clock), FrameType::Partial);

    // A non-positive camera scale is rejected before anything is allocated.
    let rejected_id = state.begin_region_export(RegionExportRequest {
        scale: 0.0,
        ..REQUEST
    });
    assert!(
        state.take_export_outcome(rejected_id).is_none(),
        "a queued request has no early outcome"
    );

    let (running, _) = drive(&mut state, running_id, f64::INFINITY);
    assert!(
        !running.is_empty(),
        "the running export must still produce its bytes",
    );
    assert_eq!(
        state.export_step(f64::INFINITY, &clock),
        FrameType::Full,
        "no job means the very first step reports Full"
    );
    assert!(
        matches!(
            state.take_export_outcome(rejected_id),
            Some(ExportOutcome::Rejected)
        ),
        "the rejected request must return its typed rejection, not another request's bytes"
    );
}

/// A QUEUED REQUEST STARTS CLEAN. The job ahead of it is answered from its own
/// continuation and leaves NOTHING behind, so the request behind it paints the
/// same image it would have painted alone. This is what says so in behaviour,
/// driven through the region (preview) starter.
///
/// The oracle is BYTES, because every way one job could leak into the next is a
/// way the image changes: a reused surface is the wrong size, a leaked
/// `painted_roots` skips the roots the first job already drew, a leaked `cleared`
/// skips the clear, a leaked `roots` paints the wrong document. Equality with a
/// state that only ever saw the one request covers all of them at once, and the
/// `assert_ne!` below is what makes that equality mean something: the two
/// requests must be tellable apart before "its own bytes" is a claim at all.
///
/// QUEUEING AT ONE POINT WOULD NOT DO. A second request arriving during `Prepare`
/// is the benign case: the first job's continuation there is a half-drained walk
/// over the SAME scene, so inheriting it would finish the same walk and produce
/// the same bytes, and the test would pass on code that shared everything. Only a
/// hand-off once the job has painted (or encoded) makes a leak visible. So the
/// sweep spans the first job's whole life, and it counts that life first rather
/// than guessing at it: an unspendable budget makes each step exactly one unit of
/// work, so `total` is that job's unit count and the five points are spread across
/// it.
#[test]
fn a_queued_request_inherits_nothing_from_the_export_ahead_of_it() {
    // The bounded scene crosses all work units while remaining cheap enough
    // to repeat at every phase boundary.
    const SCENE: &str = "amber";
    // The queued request. A different output HEIGHT, so its surface, its device
    // size and every byte it encodes differ from the one ahead of it.
    const TALLER: RegionExportRequest = RegionExportRequest {
        height: 400.0,
        ..REQUEST
    };

    let Some(mut reference) = state_with(SCENE) else {
        eprintln!("[skip] no Metal device");
        return;
    };
    let reference_id = reference.begin_region_export(TALLER);
    let (expected_queued, _) = drive(&mut reference, reference_id, f64::INFINITY);
    assert!(
        !expected_queued.is_empty(),
        "the reference export produced no bytes"
    );

    let mut first_alone = state_with(SCENE).expect("a state for the first request");
    let first_alone_id = first_alone.begin_region_export(REQUEST);
    let (expected_first, _) = drive(&mut first_alone, first_alone_id, f64::INFINITY);
    assert_ne!(
        expected_first, expected_queued,
        "the two requests must produce different bytes, or comparing them proves nothing",
    );

    let mut calibration = state_with(SCENE).expect("a state to count the first job's units");
    let calibration_id = calibration.begin_region_export(REQUEST);
    let (_, total) = drive(&mut calibration, calibration_id, 0.0);
    assert!(
        total > 8,
        "the first job must have enough units to queue across, got {total}"
    );

    for point in [1, total / 4, total / 2, 3 * total / 4, total - 1] {
        let mut state = state_with(SCENE).expect("a state per hand-off point");
        let clock = InstantClock::default();
        let first_id = state.begin_region_export(REQUEST);
        for step in 1..=point {
            assert_eq!(
                state.export_step(0.0, &clock),
                FrameType::Partial,
                "the first job finished early at step {step} of {total}",
            );
        }

        let queued_id = state.begin_region_export(TALLER);
        let (first, _) = drive(&mut state, first_id, f64::INFINITY);
        assert_eq!(
            first, expected_first,
            "a request arriving after {point} of the first job's {total} units disturbed it",
        );
        let (queued, _) = drive(&mut state, queued_id, f64::INFINITY);
        assert_eq!(
            queued, expected_queued,
            "handing off after {point} of the first job's {total} units let it leak into the next",
        );
    }
}

/// An accepted export retains its inputs while images, fonts or the scene
/// change between budgeted steps. Check every mutation on a distinct request.
#[test]
fn resource_and_scene_mutations_do_not_cancel_accepted_exports() {
    // The exported scene contains text, so the three image slots remain
    // unreferenced and independent. Keep registration against a new slot and
    // removal against an absent one, as in the cold fixtures.
    const PIXEL: [u8; 4] = [255, 0, 0, 255];
    let Some(mut state) = state_with("blue") else {
        eprintln!("[skip] no Metal device");
        return;
    };
    let clock = InstantClock::default();

    for (label, mutate) in [
        (
            "register_asset",
            &(|state: &mut RenderState| state.register_asset(1, vec![0u8; 8]))
                as &dyn Fn(&mut RenderState),
        ),
        ("register_asset_rgba", &|state: &mut RenderState| {
            state.register_asset_rgba(2, PIXEL.to_vec(), 1, 1)
        }),
        ("unregister_asset", &|state: &mut RenderState| {
            state.unregister_asset(3)
        }),
        ("register_font", &|state: &mut RenderState| {
            // Real Inter bytes exercise the face-decoded branch; putting the
            // face in the store must leave the accepted export's text intact.
            let inter = include_bytes!("../src/text/text_fonts/Inter-Regular.ttf");
            state.register_font(4242, 4242, inter, 400, 0, 0);
        }),
        ("apply_deltas", &|state: &mut RenderState| {
            // Replace the live scene only after the final Blue request is
            // underway. The accepted request still owns the original scene.
            let amber = load_scene("amber");
            assert_eq!(state.apply_deltas(&amber), 0);
        }),
    ] {
        let request_id = state.begin_region_export(REQUEST);
        assert_eq!(
            state.export_step(1.0, &clock),
            FrameType::Partial,
            "{label}: the job must still be in flight before the mutation",
        );

        mutate(&mut state);

        let (bytes, _) = drive(&mut state, request_id, f64::INFINITY);
        assert!(!bytes.is_empty(), "{label}: accepted export was cancelled");
    }
}

/// Generated benchmark scenes are intentionally outside accepted-job tests.
/// When present, their real payload must still receive the typed byte rejection.
#[test]
fn oversized_generated_text_fixtures_have_a_typed_rejection() {
    for name in ["text-5k", "real-file"] {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/scenes")
            .join(format!("{name}.delta.bin"));
        let bytes = match std::fs::read(&path) {
            Ok(bytes) => bytes,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                eprintln!("[skip] optional oversized fixture missing: {name}");
                continue;
            }
            Err(error) => panic!("cannot read {}: {error}", path.display()),
        };
        let (ctx, screen) = render_core::platform::metal::offscreen_pair(1600, 1000)
            .expect("Metal device required for oversized export admission coverage");
        let mut state = RenderState::new(ctx, screen, Viewport::default());
        assert_eq!(state.apply_deltas(&bytes), 0, "{name}: fixture applies");
        let id = state.begin_region_export(REQUEST);
        let clock = InstantClock::default();
        let mut done = false;
        for _ in 0..100_000 {
            if state.export_step(8.0, &clock) == FrameType::Full {
                done = true;
                break;
            }
        }
        assert!(done, "{name}: admission did not terminate");
        assert!(
            matches!(
                state.take_export_outcome(id),
                Some(ExportOutcome::ResourceBytes)
            ),
            "{name}: oversized real text payload must have a typed byte rejection",
        );
    }
}
