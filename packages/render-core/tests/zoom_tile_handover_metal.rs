//! While a zoom re-bakes, the screen mixes tiles of several bake scales. Every
//! frame of that hand-over must show each effect once and at its settled size:
//! a shadow drawn by two tiles at a time, or baked at a width that depends on
//! the zoom, visibly grows and shrinks back as the tiles are replaced.

#![cfg(all(target_os = "macos", feature = "metal"))]

use std::cell::Cell;

use render_core::delta::generated_layout_v2::{
    BLEND_NORMAL, EFFECT_DROP_SHADOW, KIND_RECT, SECTION_BIT_EFFECTS, SECTION_BIT_FILLS,
};
use render_core::metrics::frame_metrics;
use render_core::platform::metal::offscreen_pair;
use render_core::render::{Clock, RenderState, Viewport};
use render_core::testing::delta::{bulk_header, core_bytes, solid_fills, write_upsert};

const WIDTH: f32 = 1600.0;
const HEIGHT: f32 = 1200.0;
const DPR: f32 = 2.0;
/// How far a frame may exceed the settled shadow.
const TOLERANCE: f64 = 0.01;

/// Each read costs `step`, so a frame bakes only the tiles its budget allows.
struct CostlyClock {
    now: Cell<f64>,
    step: Cell<f64>,
}

impl Clock for CostlyClock {
    fn now_ms(&self) -> f64 {
        let now = self.now.get();
        self.now.set(now + self.step.get());
        now
    }
}

impl CostlyClock {
    fn at(now: f64) -> Self {
        Self {
            now: Cell::new(now),
            step: Cell::new(0.0),
        }
    }

    fn pass(&self, ms: f64) {
        self.now.set(self.now.get() + ms);
    }
}

/// White cards with a soft translucent shadow, spread over several tiles.
fn shadowed_cards(radius: f32) -> Vec<u8> {
    const COLUMNS: u32 = 8;
    const ROWS: u32 = 6;
    let mut effect = vec![1, 0, EFFECT_DROP_SHADOW, 1, BLEND_NORMAL, 0];
    effect.extend_from_slice(&0x0000_0060_u32.to_le_bytes());
    for value in [0.0, radius * 0.4, radius, 0.0] {
        effect.extend_from_slice(&f32::to_le_bytes(value));
    }
    let mut delta = bulk_header(COLUMNS * ROWS);
    for i in 0..COLUMNS * ROWS {
        let (column, row) = ((i % COLUMNS) as f32, (i / COLUMNS) as f32);
        let mut sections = solid_fills(0xFFFF_FFFF);
        sections.extend_from_slice(&effect);
        let card = core_bytes(
            i + 1,
            0,
            KIND_RECT,
            60.0 + column * 220.0,
            60.0 + row * 200.0,
            120.0,
            100.0,
            SECTION_BIT_FILLS | SECTION_BIT_EFFECTS,
        );
        write_upsert(&mut delta, &card, &sections);
    }
    delta
}

fn state(scene: &[u8]) -> Option<RenderState> {
    let (context, screen) = offscreen_pair(WIDTH as i32, HEIGHT as i32)?;
    let mut state = RenderState::new(context, screen, Viewport::default());
    render_core::testing::configure_test_background(&mut state);
    state.apply_deltas(scene);
    Some(state)
}

/// Zoom around one document point, as a pinch does.
fn look(state: &mut RenderState, scale: f32) {
    let x = WIDTH / DPR / 2.0 / scale - 500.0;
    let y = HEIGHT / DPR / 2.0 / scale - 400.0;
    state.set_viewport(x, y, scale, WIDTH, HEIGHT, DPR);
}

/// How much paint darkens the page. A gap still waiting for its tile lowers it.
fn darkness(state: &mut RenderState) -> f64 {
    let pixels = state.read_screen_rgba_for_test();
    pixels.chunks_exact(4).map(|p| 255.0 - p[1] as f64).sum()
}

fn settled_darkness(scene: &[u8], scale: f32) -> f64 {
    let mut state = state(scene).unwrap();
    let clock = CostlyClock::at(0.0);
    for _ in 0..12 {
        look(&mut state, scale);
        state.render(1000.0, &clock);
    }
    darkness(&mut state)
}

/// Every frame from the settled view at `from` to the settled view at `to`.
fn assert_steady_shadows(radius: f32, from: f32, to: f32) {
    let scene = shadowed_cards(radius);
    let Some(mut state) = state(&scene) else {
        eprintln!("zoom_tile_handover: no system-default Metal device, skipping");
        return;
    };
    state.set_settle_quiet_ms(120.0);
    let clock = CostlyClock::at(1000.0);
    for _ in 0..40 {
        look(&mut state, from);
        state.render(1000.0, &clock);
        clock.pass(16.0);
    }

    let mut mixed_frames = 0;
    let mut check = |state: &mut RenderState, scale: f32, settled: f64| {
        look(state, scale);
        clock.step.set(1.0);
        state.render(16.0, &clock);
        clock.step.set(0.0);
        clock.pass(8.0);
        let metrics = frame_metrics();
        mixed_frames += u32::from(metrics.retained_tiles > 0 || metrics.stale_tiles_blitted > 0);
        let ratio = darkness(state) / settled;
        assert!(
            ratio <= 1.0 + TOLERANCE,
            "radius {radius}, zoom {scale}: {:.1}% more shadow than the settled frame",
            (ratio - 1.0) * 100.0
        );
        ratio
    };
    for step in 1..=4 {
        let scale = from * (to / from).powf(step as f32 / 4.0);
        let settled = settled_darkness(&scene, scale);
        check(&mut state, scale, settled);
    }
    clock.pass(121.0);
    let settled = settled_darkness(&scene, to);
    let last = (0..10).map(|_| check(&mut state, to, settled)).last();
    assert!((last.unwrap() - 1.0).abs() < 1e-3, "the zoom settles");
    assert!(
        mixed_frames > 2,
        "the tiles must be replaced over several frames"
    );
}

#[test]
fn a_zoom_out_draws_each_shadow_once() {
    assert_steady_shadows(60.0, 2.4, 0.8);
}

#[test]
fn a_deep_zoom_in_keeps_the_shadow_size() {
    assert_steady_shadows(24.0, 2.0, 8.0);
}

#[test]
fn a_large_shadow_keeps_its_size() {
    assert_steady_shadows(80.0, 0.8, 2.4);
}
