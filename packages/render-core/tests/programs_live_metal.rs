//! Live programs: a program fill that reads the clock or the pointer, or
//! carries a state pass, changes without any edit. While such a node is on
//! screen and large enough to see, the renderer keeps asking for frames and
//! repaints the node's visible tiles every logical frame; off screen, too
//! small, or static, the loop sleeps.
#![cfg(all(target_os = "macos", feature = "metal"))]

use render_core::delta::generated_layout_v2::{
    BLEND_NORMAL, EFFECT_BLUR, KIND_FRAME, KIND_INSTANCE, KIND_RECT, OFFSET_SKEW, PAINT_PROGRAM,
    SECTION_BIT_EFFECTS, SECTION_BIT_FILLS,
};
use render_core::metrics::frame_metrics;
use render_core::render::programs::REGISTER_PROGRAM_OK;
use render_core::render::{Clock, FrameType, InstantClock, RenderState, Viewport};
use render_core::testing::delta::{delta, upsert_record, CoreSpec};

const SIZE: i32 = 1024;
const LIVE: u32 = 1;
const STATIC: u32 = 2;
const STATEFUL: u32 = 3;

/// Red follows the clock; nothing else changes it.
const TIME_FILL: &str = "half4 main(float2 p) { return half4(fract(time * 3.0), 0, 0, 1); }";
const GREEN_FILL: &str = "half4 main(float2 p) { return half4(0, 1, 0, 1); }";
const STATE_MAIN: &str = "half4 main(float2 p) { return state.eval(p * bufSize / size); }";
const STATE_PASS: &str = "half4 main(float2 p) { return half4(0, 0, 1, 1); }";

fn make_state() -> RenderState {
    let (ctx, screen) = render_core::platform::metal::offscreen_pair(SIZE, SIZE)
        .expect("real Metal device required");
    let mut state = RenderState::new(
        ctx,
        screen,
        Viewport {
            surface_w: SIZE as f32,
            surface_h: SIZE as f32,
            ..Viewport::default()
        },
    );
    render_core::testing::configure_test_background(&mut state);
    state.set_fast_mode(false);
    state
}

struct Node {
    id: u32,
    parent: u32,
    kind: u8,
    rect: (f32, f32, f32, f32),
    skew: f32,
    program: Option<u32>,
    blur_radius: Option<f32>,
    /// The variant an instance renders (`KIND_INSTANCE` only).
    variant: u32,
}

fn node(id: u32, rect: (f32, f32, f32, f32), program: u32) -> Node {
    Node {
        id,
        parent: 0,
        kind: KIND_RECT,
        rect,
        skew: 0.0,
        program: Some(program),
        blur_radius: None,
        variant: 0,
    }
}

/// A frame with no fills (a variant root or a plain container).
fn frame(id: u32, rect: (f32, f32, f32, f32)) -> Node {
    Node {
        id,
        parent: 0,
        kind: KIND_FRAME,
        rect,
        skew: 0.0,
        program: None,
        blur_radius: None,
        variant: 0,
    }
}

/// An instance of `variant`.
fn instance(id: u32, rect: (f32, f32, f32, f32), variant: u32) -> Node {
    Node {
        kind: KIND_INSTANCE,
        variant,
        ..frame(id, rect)
    }
}

fn record(n: &Node) -> Vec<u8> {
    let mut sections = Vec::new();
    let mut mask = 0u16;
    if let Some(wire_id) = n.program {
        mask |= SECTION_BIT_FILLS;
        sections.extend_from_slice(&1u16.to_le_bytes());
        sections.extend_from_slice(&[1, BLEND_NORMAL, 0, 0]);
        sections.extend_from_slice(&1.0f32.to_le_bytes());
        sections.push(PAINT_PROGRAM);
        sections.extend_from_slice(&wire_id.to_le_bytes());
        sections.extend_from_slice(&0u16.to_le_bytes());
        sections.extend_from_slice(&0u16.to_le_bytes());
    }
    if let Some(radius) = n.blur_radius {
        mask |= SECTION_BIT_EFFECTS;
        sections.extend_from_slice(&1u16.to_le_bytes());
        sections.extend_from_slice(&[EFFECT_BLUR, 1, BLEND_NORMAL, 0]);
        sections.extend_from_slice(&0u32.to_le_bytes());
        for value in [0.0, 0.0, radius, 0.0] {
            sections.extend_from_slice(&value.to_le_bytes());
        }
    }
    let (x, y, w, h) = n.rect;
    let mut core = CoreSpec {
        reserved: n.variant,
        ..CoreSpec::boxed(n.id, n.parent, n.kind, x, y, w, h, mask)
    }
    .bytes();
    core[OFFSET_SKEW..OFFSET_SKEW + 4].copy_from_slice(&n.skew.to_le_bytes());
    upsert_record(&core, &sections)
}

fn bulk(nodes: &[Node]) -> Vec<u8> {
    delta(true, &nodes.iter().map(record).collect::<Vec<_>>())
}

fn definition(wire_id: u32, source: &str, pass: Option<&str>) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&wire_id.to_le_bytes());
    b.extend_from_slice(&[0, u8::from(pass.is_some()), 0, 0]);
    b.extend_from_slice(&0.0f32.to_le_bytes());
    b.extend_from_slice(&(source.len() as u32).to_le_bytes());
    b.extend_from_slice(source.as_bytes());
    b.extend_from_slice(&0u16.to_le_bytes());
    if let Some(pass) = pass {
        b.extend_from_slice(&(pass.len() as u32).to_le_bytes());
        b.extend_from_slice(pass.as_bytes());
        b.extend_from_slice(&0.5f32.to_le_bytes());
    }
    b
}

fn register_all(state: &mut RenderState) {
    for (id, source, pass) in [
        (LIVE, TIME_FILL, None),
        (STATIC, GREEN_FILL, None),
        (STATEFUL, STATE_MAIN, Some(STATE_PASS)),
    ] {
        assert_eq!(
            state.register_program(&definition(id, source, pass)),
            REGISTER_PROGRAM_OK
        );
    }
}

/// Render `frames` frames; the last frame's outcome.
fn run(state: &mut RenderState, frames: usize) -> FrameType {
    let mut kind = FrameType::Full;
    for _ in 0..frames {
        kind = state.render(1000.0, &InstantClock::new());
    }
    kind
}

fn scene(nodes: &[Node]) -> RenderState {
    let mut state = make_state();
    register_all(&mut state);
    assert_eq!(state.apply_deltas(&bulk(nodes)), 0);
    state
}

#[test]
fn visible_live_node_keeps_needs_animation_frame_true() {
    let mut state = scene(&[node(1, (100.0, 100.0, 200.0, 200.0), LIVE)]);
    for _ in 0..6 {
        assert_eq!(run(&mut state, 1), FrameType::Full);
        assert!(state.needs_animation_frame(0.0));
    }
    // Every logical frame repaints the node's tiles (and only those).
    run(&mut state, 1);
    let painted = frame_metrics().tiles_painted;
    assert!(painted >= 1, "a live frame repaints the node's tile");
    assert!(painted <= 1, "only the tile the node covers: {painted}");
}

/// A clock the test moves by hand, shared by every render.
struct TestClock(std::cell::Cell<f64>);

impl TestClock {
    fn new() -> Self {
        Self(std::cell::Cell::new(10_000.0))
    }

    fn advance_ms(&self, ms: f64) {
        self.0.set(self.0.get() + ms);
    }
}

impl Clock for TestClock {
    fn now_ms(&self) -> f64 {
        self.0.get()
    }
}

/// One logical frame at the clock's current time, drained to `Full`.
fn frame_at(state: &mut RenderState, clock: &TestClock) {
    for _ in 0..20 {
        if state.render(1000.0, clock) == FrameType::Full {
            return;
        }
    }
    panic!("frame did not finish");
}

fn red_at(state: &mut RenderState, x: i32, y: i32) -> u8 {
    state.sample_pixels(x, y, 1, 1)[0]
}

fn assert_shader_animates_during_camera_move(camera: impl Fn(u8) -> (f32, f32)) {
    let mut state = scene(&[
        node(1, (100.0, 100.0, 200.0, 200.0), LIVE),
        node(2, (600.0, 600.0, 100.0, 100.0), STATIC),
    ]);
    state.clear_fast_mode();
    let clock = TestClock::new();
    frame_at(&mut state, &clock);
    for tick in 1..=5 {
        let (x, scale) = camera(tick);
        assert!(state.set_viewport(x, 0.0, scale, SIZE as f32, SIZE as f32, 1.0));
        clock.advance_ms(50.0);
        let frame = state.render(1000.0, &clock);
        // Read this submitted image during the gesture; draining to Full would
        // simulate a stopped camera and miss the freeze.
        let red = red_at(&mut state, 200, 200);
        let expected = (f32::from(tick) * 0.15 * 255.0).round() as u8;
        assert!(
            red.abs_diff(expected) <= 1,
            "tick {tick}: red {red}, expected {expected}"
        );
        if tick >= 3 {
            assert_eq!(frame, FrameType::Partial, "camera settle still outstanding");
            assert_eq!(
                frame_metrics().tiles_painted,
                1,
                "only the live tile repaints"
            );
        }
    }
}

#[test]
fn time_advances_while_a_pan_keeps_fidelity_restoration_pending() {
    assert_shader_animates_during_camera_move(|tick| (-10.0 * f32::from(tick), 1.0));
}

#[test]
fn time_advances_while_a_zoom_keeps_retiling_pending() {
    assert_shader_animates_during_camera_move(|tick| (0.0, 1.0 + 0.03 * f32::from(tick)));
}

#[test]
fn injected_time_drives_live_pixels_and_pause_holds_the_first_frame() {
    let mut state = scene(&[node(1, (100.0, 100.0, 200.0, 200.0), LIVE)]);
    let clock = TestClock::new();
    clock.advance_ms(200.0);
    frame_at(&mut state, &clock);
    assert!(
        red_at(&mut state, 200, 200) <= 1,
        "time 0 at the first frame"
    );
    clock.advance_ms(200.0);
    frame_at(&mut state, &clock);
    let red = red_at(&mut state, 200, 200);
    assert!(red.abs_diff(153) <= 1, "time 0.2 s → red {red}");

    state.set_programs_paused(true);
    frame_at(&mut state, &clock);
    assert!(red_at(&mut state, 200, 200) <= 1, "paused: drawn at time 0");
    assert!(
        !state.needs_animation_frame(0.0),
        "paused: no frame asked for"
    );
    clock.advance_ms(500.0);
    frame_at(&mut state, &clock);
    assert!(red_at(&mut state, 200, 200) <= 1, "paused: time stays at 0");

    // Resuming starts the clock over and animates again.
    state.set_programs_paused(false);
    frame_at(&mut state, &clock);
    assert!(state.needs_animation_frame(0.0), "resumed: animating");
    clock.advance_ms(200.0);
    frame_at(&mut state, &clock);
    let red = red_at(&mut state, 200, 200);
    assert!(red.abs_diff(153) <= 1, "resumed at time 0.2 s → red {red}");
}

/// A variant (off screen at 5000,5000) whose child rect paints the time
/// program, and `count` instances of it on screen.
fn instanced_scene(count: u32, instance_origin: f32) -> RenderState {
    let mut nodes = vec![
        frame(10, (5000.0, 5000.0, 100.0, 100.0)),
        Node {
            parent: 10,
            ..node(11, (0.0, 0.0, 100.0, 100.0), LIVE)
        },
    ];
    for i in 0..count {
        let at = instance_origin + 150.0 * i as f32;
        nodes.push(instance(20 + i, (at, at, 100.0, 100.0), 10));
    }
    scene(&nodes)
}

fn assert_instance_animates(mut state: RenderState, x: i32, y: i32) {
    let clock = TestClock::new();
    frame_at(&mut state, &clock);
    frame_at(&mut state, &clock);
    assert!(
        state.needs_animation_frame(0.0),
        "a visible live instance asks for frames"
    );
    let first = red_at(&mut state, x, y);
    clock.advance_ms(200.0);
    frame_at(&mut state, &clock);
    let second = red_at(&mut state, x, y);
    assert_ne!(first, second, "the program inside the instance animates");
}

#[test]
fn a_visible_snapshot_instance_with_a_time_program_animates() {
    // Three instances: the variant is promoted to a cached snapshot.
    assert_instance_animates(instanced_scene(3, 100.0), 150, 150);
}

#[test]
fn a_visible_inline_instance_with_a_time_program_animates() {
    // One instance: painted inline through its own lens.
    assert_instance_animates(instanced_scene(1, 100.0), 150, 150);
}

#[test]
fn an_off_screen_instance_with_a_time_program_asks_for_no_frames() {
    let mut state = instanced_scene(3, 3000.0);
    let clock = TestClock::new();
    frame_at(&mut state, &clock);
    frame_at(&mut state, &clock);
    assert!(!state.needs_animation_frame(0.0));
    assert_eq!(frame_metrics().program_live_visible, 0);
}

#[test]
fn an_instance_with_a_live_program_keeps_animating_while_dragged() {
    // Three instances (snapshot path); dragging one paints it directly.
    let mut state = instanced_scene(3, 100.0);
    let clock = TestClock::new();
    frame_at(&mut state, &clock);
    assert!(state.set_modifier_group(&[20], 20.0, 0.0));
    frame_at(&mut state, &clock);
    clock.advance_ms(50.0);
    assert!(state.update_modifier_group(30.0, 0.0));
    frame_at(&mut state, &clock);
    let first = red_at(&mut state, 160, 150);
    clock.advance_ms(200.0);
    frame_at(&mut state, &clock);
    let second = red_at(&mut state, 160, 150);
    assert_ne!(first, second, "the dragged instance animates while held");
}

#[test]
fn a_live_node_keeps_animating_during_a_resize_preview() {
    let mut state = scene(&[node(1, (100.0, 100.0, 200.0, 200.0), LIVE)]);
    let clock = TestClock::new();
    frame_at(&mut state, &clock);
    assert!(state.set_modifier_box(1, 100.0, 100.0, 260.0, 200.0, 0.0, 0.0, false));
    frame_at(&mut state, &clock);
    let first = red_at(&mut state, 200, 200);
    clock.advance_ms(200.0);
    frame_at(&mut state, &clock);
    let second = red_at(&mut state, 200, 200);
    assert_ne!(first, second, "the previewed node animates while held");
}

#[test]
fn a_live_node_keeps_animating_during_a_translation_gesture() {
    // A second, static root keeps the drag from being a compositor-only
    // translation of the whole page: the dragged node is painted directly.
    let mut state = scene(&[
        node(1, (100.0, 100.0, 200.0, 200.0), LIVE),
        node(2, (600.0, 600.0, 100.0, 100.0), STATIC),
    ]);
    let clock = TestClock::new();
    frame_at(&mut state, &clock);
    assert!(state.set_modifier_group(&[1], 20.0, 0.0));
    frame_at(&mut state, &clock);
    clock.advance_ms(50.0);
    assert!(state.update_modifier_group(30.0, 0.0));
    frame_at(&mut state, &clock);
    let first = red_at(&mut state, 220, 200);
    clock.advance_ms(200.0);
    frame_at(&mut state, &clock);
    let second = red_at(&mut state, 220, 200);
    assert_ne!(first, second, "the dragged node animates while held");

    // Released: the scene presentation that bridges the release to fresh
    // tiles must not freeze it either.
    assert!(state.clean_modifiers());
    frame_at(&mut state, &clock);
    let mut seen = vec![red_at(&mut state, 220, 200)];
    for _ in 0..3 {
        clock.advance_ms(110.0);
        frame_at(&mut state, &clock);
        seen.push(red_at(&mut state, 220, 200));
    }
    seen.dedup();
    assert_eq!(seen.len(), 4, "it animates after release: {seen:?}");
    assert!(state.needs_animation_frame(0.0));
}

#[test]
fn off_screen_live_node_does_not_request_frames() {
    let mut state = scene(&[node(1, (5000.0, 5000.0, 200.0, 200.0), LIVE)]);
    run(&mut state, 4);
    assert_eq!(run(&mut state, 1), FrameType::Full);
    assert!(!state.needs_animation_frame(0.0));
    assert_eq!(
        frame_metrics().tiles_painted,
        0,
        "nothing off screen repaints"
    );
}

#[test]
fn live_node_below_48_device_px_does_not_request_frames() {
    // 40 px on its short side at zoom 1.
    let mut small = scene(&[node(1, (100.0, 100.0, 200.0, 40.0), LIVE)]);
    run(&mut small, 4);
    assert!(!small.needs_animation_frame(0.0), "40 px");

    // 100 px, but the viewport shows it at 0.4× (40 device px).
    let mut zoomed = scene(&[node(1, (100.0, 100.0, 100.0, 100.0), LIVE)]);
    assert!(zoomed.set_viewport(0.0, 0.0, 0.4, SIZE as f32, SIZE as f32, 1.0));
    run(&mut zoomed, 4);
    assert!(!zoomed.needs_animation_frame(0.0), "zoomed out");

    // 100 px, inside a parent sheared by 80°: the world matrix shrinks its area
    // to cos 80° (≈ 42 device px on a side).
    let sheared = |skew: f32| {
        [
            Node {
                skew,
                ..frame(1, (100.0, 100.0, 300.0, 300.0))
            },
            Node {
                parent: 1,
                ..node(2, (50.0, 50.0, 100.0, 100.0), LIVE)
            },
        ]
    };
    let mut under_shear = scene(&sheared(80.0));
    run(&mut under_shear, 4);
    assert!(!under_shear.needs_animation_frame(0.0), "sheared ancestor");

    // The control: the same node at full size is live.
    let mut upright = scene(&sheared(0.0));
    run(&mut upright, 4);
    assert!(upright.needs_animation_frame(0.0), "upright ancestor");
}

#[test]
fn program_live_visible_metric_counts_only_visible_live_nodes() {
    let mut state = scene(&[
        node(1, (100.0, 100.0, 200.0, 200.0), LIVE),
        node(2, (5000.0, 100.0, 200.0, 200.0), LIVE),
        node(3, (400.0, 100.0, 200.0, 200.0), STATIC),
        node(4, (100.0, 400.0, 200.0, 200.0), STATEFUL),
        node(5, (400.0, 400.0, 20.0, 20.0), LIVE),
    ]);
    run(&mut state, 3);
    assert_eq!(frame_metrics().program_live_visible, 2, "time + state pass");
}

#[test]
fn static_program_never_requests_frames() {
    let mut state = scene(&[node(1, (100.0, 100.0, 200.0, 200.0), STATIC)]);
    run(&mut state, 4);
    assert_eq!(run(&mut state, 1), FrameType::Full);
    assert!(!state.needs_animation_frame(0.0));
    let m = frame_metrics();
    assert_eq!(
        m.tiles_painted, 0,
        "a settled static program paints nothing"
    );
    assert_eq!(m.program_live_visible, 0);
}

/// A frame that uses `LIVE`-like program 9 at `speed`.
fn speed_record(speed: f32) -> Vec<u8> {
    let mut sections = 1u16.to_le_bytes().to_vec();
    sections.extend_from_slice(&[1, BLEND_NORMAL, 0, 0]);
    sections.extend_from_slice(&1.0f32.to_le_bytes());
    sections.push(PAINT_PROGRAM);
    sections.extend_from_slice(&9u32.to_le_bytes());
    sections.extend_from_slice(&1u16.to_le_bytes());
    sections.extend_from_slice(&0u16.to_le_bytes());
    sections.extend_from_slice(&speed.to_le_bytes());
    let core = CoreSpec::boxed(
        1,
        0,
        KIND_RECT,
        100.0,
        100.0,
        200.0,
        200.0,
        SECTION_BIT_FILLS,
    )
    .bytes();
    upsert_record(&core, &sections)
}

#[test]
fn a_speed_of_zero_costs_no_frames_and_an_edit_starts_and_stops_it() {
    const SOURCE: &str = "uniform float speed; half4 main(float2 p) { return half4(fract(.2 + time * speed), 0, 0, 1); }";
    let mut state = make_state();
    let mut def = Vec::new();
    def.extend_from_slice(&9u32.to_le_bytes());
    def.extend_from_slice(&[0, 0, 1, 0]);
    def.extend_from_slice(&0.0f32.to_le_bytes());
    def.extend_from_slice(&(SOURCE.len() as u32).to_le_bytes());
    def.extend_from_slice(SOURCE.as_bytes());
    def.extend_from_slice(&1u16.to_le_bytes());
    def.extend_from_slice(&5u16.to_le_bytes());
    def.extend_from_slice(b"speed");
    def.push(1);
    // One set holds it still: its only input.
    def.extend_from_slice(&1u16.to_le_bytes());
    assert_eq!(state.register_program(&def), REGISTER_PROGRAM_OK);
    assert_eq!(state.apply_deltas(&delta(true, &[speed_record(0.0)])), 0);
    let clock = TestClock::new();
    let still = |state: &mut RenderState| {
        for _ in 0..4 {
            clock.advance_ms(100.0);
            frame_at(state, &clock);
        }
        let painted = frame_metrics().tiles_painted;
        (painted, state.needs_animation_frame(0.0))
    };
    assert_eq!(still(&mut state), (0, false));
    let first = red_at(&mut state, 200, 200);
    assert!((50..=52).contains(&first), "its first frame: {first}");

    assert_eq!(state.apply_deltas(&delta(false, &[speed_record(1.0)])), 0);
    let (painted, awake) = still(&mut state);
    assert!(painted > 0 && awake, "the speed starts it");
    assert_ne!(red_at(&mut state, 200, 200), first);

    assert_eq!(state.apply_deltas(&delta(false, &[speed_record(0.0)])), 0);
    assert_eq!(still(&mut state), (0, false));
    assert_eq!(red_at(&mut state, 200, 200), first, "back at its start");
}

#[test]
fn program_compiles_metric_reports_compiles_since_the_previous_frame() {
    let mut state = make_state();
    run(&mut state, 1);
    register_all(&mut state);
    run(&mut state, 1);
    assert_eq!(
        frame_metrics().program_compiles,
        4,
        "three mains and a pass"
    );
    run(&mut state, 1);
    assert_eq!(frame_metrics().program_compiles, 0);
}

#[test]
fn a_nested_promoted_variant_inside_an_off_screen_outer_source_animates() {
    // Inner variant 30 (off screen) paints the time program; it has three
    // instances, so its group is promoted to a cached snapshot. One of them
    // (40) is on screen but only 20 px tall (below the live threshold, so it
    // does not itself invalidate the snapshot) and is what gets the group
    // baked. Another (12) sits inside the OUTER variant 10's source, off
    // screen. A single visible outer instance (20) draws variant 10 inline and
    // reaches the inner snapshot through 12: that snapshot must follow `time`.
    let state = scene(&[
        frame(30, (6000.0, 6000.0, 100.0, 100.0)),
        Node {
            parent: 30,
            ..node(31, (0.0, 0.0, 100.0, 100.0), LIVE)
        },
        frame(10, (5000.0, 5000.0, 100.0, 100.0)),
        Node {
            parent: 10,
            ..instance(12, (0.0, 0.0, 100.0, 100.0), 30)
        },
        instance(40, (600.0, 100.0, 100.0, 20.0), 30),
        instance(41, (3200.0, 3000.0, 100.0, 100.0), 30),
        instance(20, (100.0, 100.0, 100.0, 100.0), 10),
    ]);
    assert_instance_animates(state, 150, 150);
}

#[test]
fn a_nested_promoted_variant_behind_a_large_outer_source_animates() {
    // As above, but the outer variant's source holds over 10 000 other nodes
    // beside the nested instance: reaching the inner snapshot must not depend
    // on how much else the outer variant contains.
    let mut nodes = vec![
        frame(30, (6000.0, 6000.0, 100.0, 100.0)),
        Node {
            parent: 30,
            ..node(31, (0.0, 0.0, 100.0, 100.0), LIVE)
        },
        frame(10, (5000.0, 5000.0, 100.0, 100.0)),
        Node {
            parent: 10,
            ..instance(12, (0.0, 0.0, 100.0, 100.0), 30)
        },
    ];
    for i in 0..10_100u32 {
        nodes.push(Node {
            parent: 10,
            program: None,
            ..frame(1_000 + i, (200.0, 200.0, 1.0, 1.0))
        });
    }
    nodes.push(instance(40, (600.0, 100.0, 100.0, 20.0), 30));
    nodes.push(instance(41, (3200.0, 3000.0, 100.0, 100.0), 30));
    nodes.push(instance(20, (100.0, 100.0, 100.0, 100.0), 10));
    assert_instance_animates(scene(&nodes), 150, 150);
}

// ── The pointer ─────────────────────────────────────────────────────────────

const POINTER_X: u32 = 4;
const PRESSED: u32 = 5;
const PREV_X: u32 = 6;

/// Red is the pointer's x across the node's box (0 outside it, or absent).
const POINTER_X_FILL: &str =
    "half4 main(float2 p) { return half4(pointerInside * pointer.x / size.x, 0, 0, 1); }";
const PRESSED_FILL: &str = "half4 main(float2 p) { return half4(pointerPressed, 0, 0, 1); }";
/// Red is the PREVIOUS frame's pointer x across the box, clamped to it.
const PREV_X_FILL: &str =
    "half4 main(float2 p) { return half4(clamp(prevPointer.x / size.x, 0, 1), 0, 0, 1); }";

const POINTER_PRESENT: u32 = 1;
const POINTER_PRESSED: u32 = 2;

fn pointer_scene(nodes: &[Node]) -> RenderState {
    let mut state = make_state();
    register_all(&mut state);
    for (id, source) in [
        (POINTER_X, POINTER_X_FILL),
        (PRESSED, PRESSED_FILL),
        (PREV_X, PREV_X_FILL),
    ] {
        assert_eq!(
            state.register_program(&definition(id, source, None)),
            REGISTER_PROGRAM_OK
        );
    }
    assert_eq!(state.apply_deltas(&bulk(nodes)), 0);
    state
}

/// Frames until the loop sleeps; how many it took.
fn settle(state: &mut RenderState, clock: &TestClock) -> usize {
    for n in 1..=10 {
        frame_at(state, clock);
        if !state.needs_animation_frame(0.0) {
            return n;
        }
    }
    panic!("the loop never slept");
}

#[test]
fn pointer_flags_and_local_coordinates_drive_pixels_and_wakeups() {
    let mut state = pointer_scene(&[node(1, (100.0, 100.0, 200.0, 200.0), POINTER_X)]);
    let clock = TestClock::new();
    settle(&mut state, &clock);
    assert!(!state.needs_animation_frame(0.0));
    let m = frame_metrics();
    assert_eq!(m.program_live_visible, 0, "the pointer does not animate it");
    assert_eq!(m.program_pointer_live_visible, 1);
    assert_eq!(state.program_pointer_live_visible(), 1);
    // The same pointer again is no change.
    state.set_program_pointer(0.0, 0.0, 0);
    assert!(!state.needs_animation_frame(0.0));

    assert!(red_at(&mut state, 200, 200) <= 1, "no pointer yet");

    // World x 150 is local x 50 of a 200-wide box: red 0.25.
    state.set_program_pointer(150.0, 200.0, POINTER_PRESENT);
    assert!(state.needs_animation_frame(0.0), "a pointer move wakes it");
    frame_at(&mut state, &clock);
    let red = red_at(&mut state, 200, 200);
    assert!(red.abs_diff(64) <= 1, "local x 50 / 200 → red {red}");

    // Leaving publishes absent: the program sees no pointer.
    state.set_program_pointer(150.0, 200.0, 0);
    settle(&mut state, &clock);
    assert!(red_at(&mut state, 200, 200) <= 1, "absent pointer");

    assert_eq!(
        state.apply_deltas(&bulk(&[node(1, (100.0, 100.0, 200.0, 200.0), PRESSED)])),
        0
    );
    settle(&mut state, &clock);
    state.set_program_pointer(150.0, 150.0, POINTER_PRESENT | POINTER_PRESSED);
    settle(&mut state, &clock);
    assert!(red_at(&mut state, 200, 200) >= 254, "pressed");
    state.set_program_pointer(150.0, 150.0, POINTER_PRESENT);
    settle(&mut state, &clock);
    assert!(red_at(&mut state, 200, 200) <= 1, "released");
}

#[test]
fn prev_pointer_is_the_pointer_at_the_previous_logical_frame_and_settles() {
    let mut state = pointer_scene(&[node(1, (100.0, 100.0, 200.0, 200.0), PREV_X)]);
    let clock = TestClock::new();
    state.set_program_pointer(150.0, 150.0, POINTER_PRESENT);
    settle(&mut state, &clock);
    // The move frame saw the old (absent) pointer as prev; one more frame
    // brings prev up to the pointer, and then the loop sleeps.
    state.set_program_pointer(200.0, 150.0, POINTER_PRESENT);
    frame_at(&mut state, &clock);
    let moving = red_at(&mut state, 200, 200);
    assert!(moving.abs_diff(64) <= 1, "prev = local 50 → red {moving}");
    assert!(state.needs_animation_frame(0.0), "prev still trails");
    frame_at(&mut state, &clock);
    let held = red_at(&mut state, 200, 200);
    assert!(held.abs_diff(128) <= 1, "prev = local 100 → red {held}");
    assert!(!state.needs_animation_frame(0.0), "settled");
}

#[test]
fn pointer_moves_without_visible_pointer_programs_ask_for_no_frames() {
    // A pointer program off screen, a time program on screen does not count,
    // and a static one: none of them reads a pointer on screen.
    let mut state = pointer_scene(&[
        node(1, (5000.0, 100.0, 200.0, 200.0), POINTER_X),
        node(2, (100.0, 100.0, 200.0, 200.0), STATIC),
    ]);
    let clock = TestClock::new();
    settle(&mut state, &clock);
    assert_eq!(state.program_pointer_live_visible(), 0);
    state.set_program_pointer(150.0, 150.0, POINTER_PRESENT);
    assert!(!state.needs_animation_frame(0.0));
    frame_at(&mut state, &clock);
    assert_eq!(frame_metrics().tiles_painted, 0, "nothing repaints");
}

#[test]
fn a_pointer_move_repaints_only_the_pointer_programs_tiles() {
    let mut state = pointer_scene(&[
        node(1, (100.0, 100.0, 200.0, 200.0), POINTER_X),
        node(2, (600.0, 600.0, 200.0, 200.0), STATIC),
    ]);
    let clock = TestClock::new();
    settle(&mut state, &clock);
    state.set_program_pointer(150.0, 150.0, POINTER_PRESENT);
    frame_at(&mut state, &clock);
    let painted = frame_metrics().tiles_painted;
    assert_eq!(painted, 1, "only the pointer program's tile: {painted}");
}

// ── The native host ─────────────────────────────────────────────────────────

/// Counts the frames the native render loop presents.
struct CountingTarget(std::sync::mpsc::Sender<()>);

impl render_core::native_api::FrameTarget for CountingTarget {
    fn begin_frame(&mut self, _: &mut skia_safe::gpu::DirectContext, _: &mut RenderState) -> bool {
        true
    }

    fn end_frame(
        &mut self,
        ctx: &mut skia_safe::gpu::DirectContext,
    ) -> render_core::native_api::FramePresentOutcome {
        ctx.flush_and_submit().expect("Skia flush");
        let _ = self.0.send(());
        render_core::native_api::FramePresentOutcome::Presented
    }
}

/// Frames presented until the loop has been quiet for a while.
fn frames_until_quiet(frames: &std::sync::mpsc::Receiver<()>) -> usize {
    let mut n = 0;
    while frames
        .recv_timeout(std::time::Duration::from_millis(400))
        .is_ok()
    {
        n += 1;
        assert!(n < 50, "the loop never slept");
    }
    n
}

/// One v1 frame commit holding a single `SET_PROGRAM_POINTER` record.
fn pointer_frame(x: f32, y: f32, flags: u32) -> Vec<u8> {
    let mut body = Vec::new();
    body.extend_from_slice(&x.to_le_bytes());
    body.extend_from_slice(&y.to_le_bytes());
    body.extend_from_slice(&flags.to_le_bytes());
    let mut out = Vec::new();
    out.extend_from_slice(&render_core::native_api::FRAME_MAGIC.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes());
    out.push(11); // TAG_SET_PROGRAM_POINTER
    out.extend_from_slice(&[0, 0, 0]);
    out.extend_from_slice(&(body.len() as u32).to_le_bytes());
    out.extend_from_slice(&body);
    out
}

fn reply_says_pointer_live(reply: &[u8]) -> bool {
    render_core::native_api::decode_frame_commit_reply(reply)
        .expect("a well-formed reply")
        .program_pointer_live
}

#[test]
fn a_native_pointer_commit_renders_one_catch_up_frame_and_then_sleeps() {
    let (sender, frames) = std::sync::mpsc::channel();
    let Ok(host) = render_core::native_api::RenderHost::spawn(
        move || {
            let mut built = render_core::native_api::OffscreenTarget::build_metal(SIZE, SIZE)?;
            built.target = Box::new(CountingTarget(sender));
            Some(built)
        },
        render_core::native_api::HostConfig {
            viewport: Viewport {
                surface_w: SIZE as f32,
                surface_h: SIZE as f32,
                ..Viewport::default()
            },
            budget: None,
            frame_budget_ms: 1000.0,
            render_drive: render_core::native_api::RenderDrivePolicy::Autonomous,
        },
    ) else {
        eprintln!("no Metal device; skipping");
        return;
    };
    assert_eq!(
        host.register_program(definition(POINTER_X, POINTER_X_FILL, None))
            .unwrap(),
        REGISTER_PROGRAM_OK
    );
    assert_eq!(
        host.apply_deltas(bulk(&[node(1, (100.0, 100.0, 200.0, 200.0), POINTER_X)]))
            .unwrap(),
        0
    );
    host.set_background(0xffffff, 0, 0).unwrap();
    frames_until_quiet(&frames);

    // The pointer program was on screen at the last render: the reply says so.
    let reply = host
        .frame_commit_presented(pointer_frame(150.0, 150.0, 1))
        .unwrap();
    assert!(reply_says_pointer_live(&reply));
    // The move frame, then prevPointer catching up, then sleep.
    assert_eq!(frames_until_quiet(&frames), 2);

    // The same pointer again: nothing to draw.
    let reply = host
        .frame_commit_presented(pointer_frame(150.0, 150.0, 1))
        .unwrap();
    assert!(reply_says_pointer_live(&reply));
    assert_eq!(frames_until_quiet(&frames), 0);
    host.shutdown();
}

/// One v1 frame commit holding a scene delta, then a pointer record.
fn delta_frame(delta: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(&render_core::native_api::FRAME_MAGIC.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes());
    out.push(1); // TAG_APPLY_DELTAS
    out.extend_from_slice(&[0, 0, 0]);
    out.extend_from_slice(&(delta.len() as u32).to_le_bytes());
    out.extend_from_slice(delta);
    out
}

#[test]
fn a_frame_applied_before_the_render_that_reflects_a_visibility_change_never_reports_asleep() {
    // Explicit drive: frames render only when the test asks, so V (brings a
    // pointer program on screen) and C (a pointer move) both apply before the
    // render that would count the program.
    let Ok(host) = render_core::native_api::RenderHost::spawn(
        move || render_core::native_api::OffscreenTarget::build_metal(SIZE, SIZE),
        render_core::native_api::HostConfig {
            viewport: Viewport {
                surface_w: SIZE as f32,
                surface_h: SIZE as f32,
                ..Viewport::default()
            },
            budget: None,
            frame_budget_ms: 1000.0,
            render_drive: render_core::native_api::RenderDrivePolicy::Explicit,
        },
    ) else {
        eprintln!("no Metal device; skipping");
        return;
    };
    assert_eq!(
        host.register_program(definition(POINTER_X, POINTER_X_FILL, None))
            .unwrap(),
        REGISTER_PROGRAM_OK
    );
    host.set_background(0xffffff, 0, 0).unwrap();
    assert_eq!(host.apply_deltas(bulk(&[])).unwrap(), 0);
    host.wait_until_full(10, 5000.0).unwrap();

    let v = host
        .frame_commit_presented(delta_frame(&bulk(&[node(
            1,
            (100.0, 100.0, 200.0, 200.0),
            POINTER_X,
        )])))
        .unwrap();
    let c = host
        .frame_commit_presented(pointer_frame(150.0, 150.0, 1))
        .unwrap();
    assert!(reply_says_pointer_live(&v), "V changed what is visible");
    assert!(
        reply_says_pointer_live(&c),
        "C applied before the render that counts V's program: still unknown"
    );
    host.wait_until_full(10, 5000.0).unwrap();
    // After that render the program is counted; pure pointer moves still wake.
    let d = host
        .frame_commit_presented(pointer_frame(160.0, 150.0, 1))
        .unwrap();
    assert!(reply_says_pointer_live(&d));
    host.shutdown();
}

#[test]
fn the_reply_settles_to_asleep_once_a_render_reflects_the_program_leaving() {
    let mut state = pointer_scene(&[node(1, (100.0, 100.0, 200.0, 200.0), POINTER_X)]);
    let clock = TestClock::new();
    assert!(state.program_pointer_maybe_live(), "nothing rendered yet");
    settle(&mut state, &clock);
    assert!(state.program_pointer_maybe_live());
    // Pan the program off screen: unknown until a render counts it.
    state.set_viewport(-4000.0, 0.0, 1.0, SIZE as f32, SIZE as f32, 1.0);
    state.note_program_visibility_change();
    assert!(state.program_pointer_maybe_live());
    settle(&mut state, &clock);
    assert!(!state.program_pointer_maybe_live());
}

// ── Visibility changes inside a logical frame ──────────────────────────────

/// A settled scene with `nodes` plus a large static backdrop, then a pan that
/// leaves a logical frame OPEN after a `Partial` render.
fn open_partial_frame(nodes: &[Node], clock: &TestClock) -> RenderState {
    let mut all = vec![node(90, (-4000.0, -4000.0, 12000.0, 12000.0), STATIC)];
    for n in nodes {
        all.push(Node { ..*n });
    }
    let mut state = pointer_scene(&all);
    settle(&mut state, clock);
    // A pan reveals tiles that do not fit a zero budget: the frame stays open.
    state.set_viewport(-1500.0, -1500.0, 1.0, SIZE as f32, SIZE as f32, 1.0);
    assert_eq!(
        state.render(0.0, clock),
        FrameType::Partial,
        "frame left open"
    );
    state
}

/// Finish the open logical frame without opening another.
fn finish_frame(state: &mut RenderState, clock: &TestClock) {
    for _ in 0..50 {
        if state.render(1000.0, clock) == FrameType::Full {
            return;
        }
    }
    panic!("frame did not finish");
}

#[test]
fn a_visibility_change_mid_frame_settles_to_asleep_without_a_visible_pointer_program() {
    let clock = TestClock::new();
    let mut state = open_partial_frame(
        &[node(1, (9000.0, 9000.0, 200.0, 200.0), POINTER_X)],
        &clock,
    );
    // V: the pointer program moves, still off screen.
    assert_eq!(
        state.apply_deltas(&bulk(&[
            node(90, (-4000.0, -4000.0, 12000.0, 12000.0), STATIC),
            node(1, (9500.0, 9000.0, 200.0, 200.0), POINTER_X),
        ])),
        0
    );
    assert!(state.program_pointer_maybe_live(), "unknown until counted");
    finish_frame(&mut state, &clock);
    assert!(
        !state.program_pointer_maybe_live(),
        "the frame's completion counts what V changed"
    );
    assert!(!state.needs_animation_frame(0.0));
}

#[test]
fn a_pointer_program_brought_on_screen_mid_frame_is_counted_and_follows_the_pointer() {
    let clock = TestClock::new();
    let mut state = open_partial_frame(&[], &clock);
    // V: a pointer program appears where the panned view shows it.
    assert_eq!(
        state.apply_deltas(&bulk(&[
            node(90, (-4000.0, -4000.0, 12000.0, 12000.0), STATIC),
            node(1, (1600.0, 1600.0, 200.0, 200.0), POINTER_X),
        ])),
        0
    );
    finish_frame(&mut state, &clock);
    assert_eq!(
        state.program_pointer_live_visible(),
        1,
        "counted at completion"
    );
    // World x 1650 is local x 50 of the 200-wide box; it sits at device
    // (1650 - 1500, …) under the pan.
    state.set_program_pointer(1650.0, 1650.0, POINTER_PRESENT);
    assert!(state.needs_animation_frame(0.0), "a pointer move wakes it");
    frame_at(&mut state, &clock);
    let red = red_at(&mut state, 200, 200);
    assert!(
        red.abs_diff(64) <= 1,
        "repainted at the new pointer: red {red}"
    );
}

#[test]
fn an_animating_program_brought_on_screen_mid_frame_keeps_the_loop_awake() {
    let clock = TestClock::new();
    let mut state = open_partial_frame(&[], &clock);
    assert_eq!(
        state.apply_deltas(&bulk(&[
            node(90, (-4000.0, -4000.0, 12000.0, 12000.0), STATIC),
            node(1, (1600.0, 1600.0, 200.0, 200.0), LIVE),
        ])),
        0
    );
    finish_frame(&mut state, &clock);
    assert!(
        state.needs_animation_frame(0.0),
        "the time program animates"
    );
}

// ---- state buffers: budgeted and evictable ----

/// Red grows by a quarter on every step after the first, which is black.
const COUNTER: u32 = 4;
const COUNTER_PASS: &str = "half4 main(float2 p) {\n\
  half r = firstFrame > 0.5 ? 0 : min(prev.eval(p).r + 0.25, 1);\n\
  return half4(r, 0, 0, 1);\n\
}";

#[test]
fn direct_drag_steps_visible_and_arriving_states_when_gpu_overscan_is_refused() {
    let mut blur = node(3, (800.0, 700.0, 100.0, 100.0), STATIC);
    blur.blur_radius = Some(16.0);
    let mut state = scene(&[
        node(1, (460.0, 100.0, 120.0, 120.0), COUNTER),
        node(2, (5000.0, 300.0, 120.0, 120.0), COUNTER),
        blur,
    ]);
    assert_eq!(
        state.register_program(&definition(COUNTER, STATE_MAIN, Some(COUNTER_PASS))),
        REGISTER_PROGRAM_OK
    );
    let clock = TestClock::new();
    frame_at(&mut state, &clock);
    assert_eq!(state.programs().state_count(), 1);
    assert_eq!(state.sample_pixels(520, 150, 1, 1), [0, 0, 0, 255]);

    // The padded viewport alone exceeds 4 MiB. Actual admission must refuse
    // it under a 2 MiB cap, independent of purgeable GPU resources.
    state.claim_resource_budget(1).unwrap();
    state.apply_resource_budget(1, 1, 2 << 20).unwrap();
    for tick in 0..2 {
        state.set_modifier_group(&[2], -4800.0 + tick as f32, 0.0);
        clock.advance_ms(16.0);
        let previous = state.programs().state_step_count();
        state.render(1000.0, &clock);
        assert_eq!(
            frame_metrics().tiles_painted,
            0,
            "canonical raster is deferred"
        );
        assert_eq!(state.programs().state_step_count() - previous, 2);
        // The warm counter straddles two cells. Both see one new generation.
        for x in [480, 540] {
            assert!(red_at(&mut state, x, 150).abs_diff(64 * (tick + 1)) <= 1);
        }
        let arriving = state.sample_pixels(250, 350, 1, 1);
        assert!(arriving[0].abs_diff(64 * tick) <= 1);
        assert_eq!(&arriving[1..], &[0, 0, 255]);
    }
}

fn incremental(nodes: &[Node]) -> Vec<u8> {
    let mut bytes = bulk(nodes);
    bytes[10..12].copy_from_slice(&0u16.to_le_bytes());
    bytes
}

#[test]
fn program_state_bytes_appear_in_the_vram_report() {
    let mut state = scene(&[node(1, (100.0, 100.0, 200.0, 200.0), STATEFUL)]);
    run(&mut state, 3);
    assert_eq!(state.programs().state_count(), 1);
    // 200 × 200 at the pass's 0.5 resolution: two 100 × 100 RGBA buffers.
    assert_eq!(state.programs().state_bytes(), 2 * 4 * 100 * 100);
    assert_eq!(state.vram_report().program_state_est, 2 * 4 * 100 * 100);
}

/// Four stateful counters on one 512-px tile; the pass runs at full
/// resolution, so each 240-unit node holds 460 KB of state.
fn counter_scene(nodes: &[Node]) -> RenderState {
    const SIDE: i32 = 512;
    let (ctx, screen) = render_core::platform::metal::offscreen_pair(SIDE, SIDE)
        .expect("real Metal device required");
    let mut state = RenderState::new(
        ctx,
        screen,
        Viewport {
            surface_w: SIDE as f32,
            surface_h: SIDE as f32,
            ..Viewport::default()
        },
    );
    render_core::testing::configure_test_background(&mut state);
    state.set_fast_mode(false);
    let mut counter = definition(COUNTER, STATE_MAIN, Some(COUNTER_PASS));
    let len = counter.len();
    counter[len - 4..].copy_from_slice(&1.0f32.to_le_bytes());
    assert_eq!(state.register_program(&counter), REGISTER_PROGRAM_OK);
    assert_eq!(state.apply_deltas(&bulk(nodes)), 0);
    state
}

#[test]
fn off_screen_states_are_freed_by_the_eviction_pass_and_restart_on_return() {
    let counters = |x0: f32| -> Vec<Node> {
        (0..4)
            .map(|i| {
                let (col, row) = ((i % 2) as f32, (i / 2) as f32);
                node(
                    10 + i,
                    (x0 + col * 250.0, 10.0 + row * 250.0, 240.0, 240.0),
                    COUNTER,
                )
            })
            .collect()
    };
    let mut state = counter_scene(&counters(10.0));
    let clock = TestClock::new();
    let frames = |state: &mut RenderState, n: usize| {
        for _ in 0..n {
            clock.advance_ms(16.0);
            frame_at(state, &clock);
        }
    };
    frames(&mut state, 5);
    assert_eq!(state.programs().state_bytes(), 4 * 2 * 4 * 240 * 240);
    assert_eq!(
        state.sample_pixels(130, 130, 1, 1),
        vec![255, 0, 0, 255],
        "the counter ran"
    );

    // A 2 MiB budget: every frame is over its soft target.
    state.claim_resource_budget(1).expect("owner");
    state.apply_resource_budget(1, 1, 2 << 20).expect("budget");
    frames(&mut state, 3);
    assert_eq!(
        state.programs().state_count(),
        4,
        "states drawn every frame are kept"
    );

    assert_eq!(state.apply_deltas(&incremental(&counters(5000.0))), 0);
    frames(&mut state, 4);
    assert_eq!(
        state.programs().state_count(),
        0,
        "off-screen states are freed"
    );

    let roomy = state.budget().cap_bytes().max(512 << 20);
    state.apply_resource_budget(1, 2, roomy).expect("budget");
    assert_eq!(state.apply_deltas(&incremental(&counters(10.0))), 0);
    frames(&mut state, 1);
    assert_eq!(state.programs().state_count(), 4);
    assert_eq!(
        state.sample_pixels(130, 130, 1, 1),
        vec![0, 0, 0, 255],
        "a freed state starts again"
    );
}

#[test]
fn native_clock_resumes_after_resize_while_older_drawables_remain_held() {
    use render_core::native_api::{
        FramePresentOutcome, FrameTarget, HostConfig, OffscreenTarget, PresentedFrameCallback,
        RenderDrivePolicy, RenderHost,
    };
    use skia_safe::gpu::DirectContext;
    use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
    use std::time::Duration;

    struct DelayedDisplay(Sender<PresentedFrameCallback>);

    impl FrameTarget for DelayedDisplay {
        fn observes_display(&self) -> bool {
            true
        }

        fn begin_frame(&mut self, _: &mut DirectContext, _: &mut RenderState) -> bool {
            true
        }

        fn end_frame(&mut self, _: &mut DirectContext) -> FramePresentOutcome {
            panic!("autonomous display submissions must observe their drawable");
        }

        fn end_frame_observed(
            &mut self,
            ctx: &mut DirectContext,
            callback: PresentedFrameCallback,
        ) -> FramePresentOutcome {
            ctx.flush_and_submit().expect("Skia flush");
            std::thread::sleep(Duration::from_millis(2));
            self.0.send(callback).unwrap();
            FramePresentOutcome::Presented
        }
    }

    let (send, submitted) = channel();
    let host = RenderHost::spawn(
        move || {
            let mut target = OffscreenTarget::build_metal(128, 96)?;
            target.target = Box::new(DelayedDisplay(send));
            Some(target)
        },
        HostConfig {
            viewport: Viewport {
                surface_w: 128.,
                surface_h: 96.,
                ..Viewport::default()
            },
            budget: None,
            frame_budget_ms: 100.,
            render_drive: RenderDrivePolicy::Autonomous,
        },
    )
    .expect("real Metal device required");
    host.register_program(definition(LIVE, TIME_FILL, None))
        .unwrap();
    host.apply_deltas(bulk(&[node(1, (12., 12., 60., 60.), LIVE)]))
        .unwrap();
    host.set_background(0, 0, 0).unwrap();

    let next_frame = || submitted.recv_timeout(Duration::from_secs(2)).unwrap();
    // Finish startup and establish that autonomous clock pixels keep rendering.
    for _ in 0..12 {
        next_frame()(1.);
    }
    let first_clock = next_frame();
    let clock_frame = next_frame();
    let assert_no_submission = || {
        assert!(matches!(
            submitted.recv_timeout(Duration::from_millis(50)),
            Err(RecvTimeoutError::Timeout)
        ));
    };
    assert_no_submission();
    assert_eq!(host.resize_surface(130, 96).unwrap(), 0);
    let mut moved_frames = vec![next_frame()];
    // Retiling after a camera change can require additional partial frames.
    // Hold them all, as well as the previous pose, until preparation settles.
    let deadline = std::time::Instant::now() + Duration::from_secs(3);
    loop {
        match submitted.recv_timeout(Duration::from_millis(50)) {
            Ok(frame) => {
                moved_frames.push(frame);
                assert!(
                    std::time::Instant::now() < deadline,
                    "resize preparation must converge"
                );
            }
            Err(RecvTimeoutError::Timeout) => break,
            Err(RecvTimeoutError::Disconnected) => panic!("unexpected host teardown"),
        }
    }
    // The layer may retain an earlier drawable after a resize or visibility
    // change. Once the latest pose displays, the live shader must resume.
    moved_frames.pop().unwrap()(3.);
    let resumed_clock = next_frame();
    let second_clock = next_frame();
    assert_no_submission();
    host.set_viewport(64., 0., 1., 130., 96., 1.).unwrap();
    assert_eq!(host.sample_pixels(96, 32, 1, 1).unwrap().len(), 4);
    let viewport_frame = next_frame();

    // Resource teardown and host shutdown do not depend on a display callback.
    host.set_resource_active(false).unwrap();
    host.shutdown();
    drop(first_clock);
    drop(clock_frame);
    drop(moved_frames);
    drop(resumed_clock);
    drop(second_clock);
    drop(viewport_frame);
}

#[test]
fn a_window_nobody_sees_draws_no_animation_and_returns_at_the_current_moment() {
    use render_core::native_api::{
        FramePresentOutcome, FrameTarget, HostConfig, OffscreenTarget, PresentedFrameCallback,
        RenderDrivePolicy, RenderHost,
    };
    use skia_safe::gpu::DirectContext;
    use std::sync::mpsc::{channel, Sender};
    use std::time::Duration;

    /// Counts frames and drops each unshown, as macOS does for a hidden window.
    struct HiddenDisplay(Sender<()>);
    impl FrameTarget for HiddenDisplay {
        fn observes_display(&self) -> bool {
            true
        }
        fn begin_frame(&mut self, _: &mut DirectContext, _: &mut RenderState) -> bool {
            true
        }
        fn end_frame(&mut self, _: &mut DirectContext) -> FramePresentOutcome {
            panic!("autonomous display submissions must observe their drawable");
        }
        fn end_frame_observed(
            &mut self,
            ctx: &mut DirectContext,
            _unshown: PresentedFrameCallback,
        ) -> FramePresentOutcome {
            ctx.flush_and_submit().expect("Skia flush");
            let _ = self.0.send(());
            FramePresentOutcome::Presented
        }
    }

    let (send, frames) = channel();
    let host = RenderHost::spawn(
        move || {
            let mut built = OffscreenTarget::build_metal(128, 96)?;
            built.target = Box::new(HiddenDisplay(send));
            Some(built)
        },
        HostConfig {
            viewport: Viewport {
                surface_w: 128.,
                surface_h: 96.,
                ..Viewport::default()
            },
            budget: None,
            frame_budget_ms: 100.,
            render_drive: RenderDrivePolicy::Autonomous,
        },
    )
    .expect("real Metal device required");
    // Red gains a twentieth of its range every second.
    let ramp = "half4 main(float2 p) { return half4(time / 20.0, 0, 0, 1); }";
    host.register_program(definition(LIVE, ramp, None)).unwrap();
    host.apply_deltas(bulk(&[node(1, (12., 12., 60., 60.), LIVE)]))
        .unwrap();
    host.set_background(0, 0, 0).unwrap();
    for _ in 0..12 {
        frames.recv_timeout(Duration::from_secs(2)).unwrap();
    }

    // A read is answered after everything sent before it.
    let red = || i32::from(host.sample_pixels(40, 40, 1, 1).unwrap()[0]);
    host.set_window_seen(false).unwrap();
    let left_at = red();
    while frames.try_recv().is_ok() {}
    std::thread::sleep(Duration::from_millis(1_000));
    assert_eq!(frames_until_quiet(&frames), 0, "nobody sees these");
    assert!(!host.export_node(1, 1., 0, 1, false).unwrap().is_empty());
    // Told again, as when a display wakes while the app is still hidden.
    host.set_window_seen(false).unwrap();
    assert_eq!(frames_until_quiet(&frames), 0, "still nobody sees these");
    // An edit is drawn, once, so the scene is complete on return.
    host.apply_deltas(incremental(&[node(1, (12., 12., 70., 70.), LIVE)]))
        .unwrap();
    let edited = frames_until_quiet(&frames);
    assert!((1..=3).contains(&edited), "{edited} frames for one edit");

    std::thread::sleep(Duration::from_millis(1_000));
    let before = red();
    host.set_window_seen(true).unwrap();
    frames.recv_timeout(Duration::from_secs(2)).unwrap();
    let now = red();
    // More than two seconds since the window was left, one since the edit.
    assert!(now - left_at >= 25, "{left_at} -> {now}: time stood still");
    assert!(now - before >= 12, "{before} -> {now}: an old picture");
    // And it moves again by itself.
    for _ in 0..12 {
        frames.recv_timeout(Duration::from_secs(2)).unwrap();
    }
    host.shutdown();
}
