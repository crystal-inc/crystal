//! Exercise diagnostic output at the real render boundary, including disabled recording.
use super::*;
use crate::diagnostics::{self, functions};
use crate::render::{FrameType, InstantClock};

fn render_fixture(enabled: bool) -> (Vec<u8>, diagnostics::TextDiagnosticsSnapshot) {
    diagnostics::set_enabled(false);
    let (ctx, screen) = crate::platform::metal::offscreen_pair(640, 480).expect("Metal required");
    let mut state = RenderState::new(
        ctx,
        screen,
        Viewport {
            surface_w: 640.,
            surface_h: 480.,
            ..Default::default()
        },
    );
    crate::testing::configure_test_background(&mut state);
    // A committed scene: the bench scenes under `tests/fixtures/scenes/` are
    // gitignored and absent until generated.
    let bytes = include_bytes!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/tests/fixtures/v2-mixed-kinds.bin"
    ));
    assert_eq!(state.apply_deltas(bytes), 0);
    diagnostics::reset();
    diagnostics::set_enabled(enabled);
    let clock = InstantClock::new();
    let mut settled = false;
    for _ in 0..200 {
        if state.render(1000., &clock) == FrameType::Full {
            settled = true;
            break;
        }
    }
    let measured = diagnostics::snapshot();
    diagnostics::set_enabled(false);
    assert!(settled, "fixture must finish");
    (state.read_screen_rgba_for_test(), measured)
}

#[test]
fn tile_pipeline_recording_attributes_work_without_changing_pixels() {
    let (without, disabled) = render_fixture(false);
    assert_eq!(disabled, diagnostics::TextDiagnosticsSnapshot::default());
    assert!(
        without.chunks_exact(4).any(|pixel| pixel != &without[..4]),
        "the fixture must paint something to compare"
    );
    let (with, enabled) = render_fixture(true);
    assert_eq!(
        with, without,
        "recording must not change final raster output"
    );
    let flush = enabled.longest_tile_flush;
    assert!(flush.start_mach_ticks > 0);
    assert!(flush.elapsed_mach_ticks > 0);
    assert!(flush.batch_ordinal > 0);
    assert!((1..=4).contains(&flush.tiles));
    let submit = enabled.compose_submit;
    assert!(submit.start_mach_ticks >= flush.start_mach_ticks + flush.elapsed_mach_ticks);
    assert!(submit.elapsed_mach_ticks > 0);
    assert!(submit.thread_cpu_us.is_some());
    let enabled = enabled.functions;
    assert_eq!(enabled.dropped_scopes, 0);
    for name in [
        "tile_phase",
        "tile_batch",
        "tile_work",
        "tile_surface_acquire",
        "surface_allocate",
        "tile_raster",
        "tile_fingerprint",
        "tile_flush",
        "compose",
        "compose_visible",
        "compose_chrome",
        "compose_submit",
        "tile_schedule",
        "tile_eviction",
    ] {
        let index = functions::NAMES
            .iter()
            .position(|&n| n == name)
            .expect("documented scope exists");
        let measured = enabled.functions[index];
        assert!(
            measured.calls > 0,
            "{name} must be reached by the actual renderer"
        );
        assert!(measured.self_ns <= measured.inclusive_ns, "{name}");
        assert!(measured.max_ns <= measured.inclusive_ns, "{name}");
    }
    let measured = |f: functions::Function| enabled.functions[f as usize];
    assert_eq!(
        measured(functions::Function::TileFlush).calls,
        measured(functions::Function::TileWork).calls
    );
    // TileWork is one scheduled batch; TilePaint is entered for each ordinary
    // tile inside that batch. A batch can contain multiple tiles, and a shared
    // metatile paint may use a different inner scope entirely.
    assert!(
        measured(functions::Function::TilePhase).inclusive_ns
            >= measured(functions::Function::TileBatch).inclusive_ns
    );
    assert!(
        measured(functions::Function::TileWork).inclusive_ns
            >= measured(functions::Function::TileFlush).inclusive_ns
                + measured(functions::Function::TilePaint).inclusive_ns
    );
}
