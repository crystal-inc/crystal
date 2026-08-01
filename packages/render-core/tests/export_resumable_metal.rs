//! THE LOAD-BEARING GUARANTEE of the budgeted export: a stepped export is
//! BYTE-IDENTICAL to a single-step one. Everything else about the job — the
//! phase split, the walk chunking, the text batch, the per-slice paint — is an
//! implementation detail that is only allowed to exist because it cannot move a
//! single byte of the encoded output.
//!
//! Run: cargo test --features metal --test export_resumable_metal -- --nocapture
//! Skipped (logged, not failed) on a box with no system-default Metal device,
//! like the other native tests here.

#![cfg(all(target_os = "macos", feature = "metal"))]

use render_core::render::engine::{RegionExportRequest, RenderState};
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

fn load_scene(scene: &str) -> Option<Vec<u8>> {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/scenes")
        .join(format!("{scene}.delta.bin"));
    std::fs::read(&path).ok()
}

fn state_with(scene: &str) -> Option<RenderState> {
    let (ctx, screen) = render_core::platform::metal::offscreen_pair(1600, 1000)?;
    let mut state = RenderState::new(
        ctx,
        screen,
        Viewport { surface_w: 1600.0, surface_h: 1000.0, ..Viewport::default() },
    );
    state.set_background(0x00fa_fafa, 0x00e0_e0e0, 0);
    let bytes = load_scene(scene)?;
    assert_eq!(state.apply_deltas(&bytes), 0);
    let clock = InstantClock::default();
    for _ in 0..8 {
        state.render(16.0, &clock);
    }
    Some(state)
}

fn drive(state: &mut RenderState, budget_ms: f64) -> (Vec<u8>, u32) {
    let clock = InstantClock::default();
    let mut steps = 0u32;
    loop {
        let frame = state.export_step(budget_ms, &clock);
        steps += 1;
        assert!(steps < 100_000, "export never completed");
        if frame == FrameType::Full {
            return (state.take_export_bytes(), steps);
        }
    }
}

#[test]
fn a_stepped_export_is_byte_identical_to_a_single_step_one() {
    for scene in ["mixed-1k", "text-5k", "real-file"] {
        let Some(mut whole) = state_with(scene) else {
            eprintln!("[skip] no Metal device or missing fixture: {scene}");
            continue;
        };
        whole.export_region(REQUEST);
        let (single, single_steps) = drive(&mut whole, f64::INFINITY);
        assert_eq!(single_steps, 1, "{scene}: an unbounded budget must not yield");
        assert!(!single.is_empty(), "{scene}: produced no bytes");

        let mut stepped = state_with(scene).expect("second state");
        stepped.export_region(REQUEST);
        let (chunked, steps) = drive(&mut stepped, 2.0);

        assert!(steps > 1, "{scene}: a 2ms budget must force at least one yield");
        assert_eq!(single, chunked, "{scene}: stepping changed the output");
    }
}

/// "Empty bytes = no export" is the contract every host decodes, and a REJECTED
/// request must honour it EVEN WHILE AN EARLIER EXPORT IS STILL IN FLIGHT.
/// Otherwise the caller whose request was rejected drives the loop, is handed the
/// other export's bytes, and writes them to a file.
#[test]
fn a_rejected_request_yields_no_bytes_even_over_an_in_flight_export() {
    let Some(mut state) = state_with("mixed-1k") else {
        eprintln!("[skip] no Metal device or missing fixture");
        return;
    };
    let clock = InstantClock::default();

    // Start an export and leave it IN FLIGHT. A zero budget still advances once —
    // every step makes progress before it checks the clock, so a caller handing out
    // no budget cannot spin forever — and then yields, mid-Prepare.
    state.export_region(REQUEST);
    assert_eq!(state.export_step(0.0, &clock), FrameType::Partial);

    // A non-positive camera scale is rejected before anything is allocated.
    state.export_region(RegionExportRequest { scale: 0.0, ..REQUEST });

    let (rejected, steps) = drive(&mut state, f64::INFINITY);
    assert_eq!(steps, 1, "no job means the very first step reports Full");
    assert!(rejected.is_empty(), "a rejected request must yield no bytes");
}

#[test]
fn a_delta_arriving_mid_export_cancels_it() {
    let Some(mut state) = state_with("text-5k") else {
        eprintln!("[skip] no Metal device or missing fixture");
        return;
    };
    let clock = InstantClock::default();
    state.export_region(REQUEST);
    assert_eq!(state.export_step(1.0, &clock), FrameType::Partial);

    // The job captured `roots` and, for a node export, a surface sized from
    // bounds. Resuming across a scene change would paint a hybrid of two
    // documents, which is exactly what byte-identity forbids.
    let bytes = load_scene("mixed-1k").expect("fixture");
    state.apply_deltas(&bytes);

    assert_eq!(state.export_step(f64::INFINITY, &clock), FrameType::Full);
    assert!(state.take_export_bytes().is_empty(), "a cancelled export yields no bytes");
}
