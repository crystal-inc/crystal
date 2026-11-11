//! Live programs: a program fill that reads the clock or the pointer, or
//! carries a state pass, changes without any edit. While such a node is on
//! screen and large enough to see, the renderer keeps asking for frames and
//! repaints the node's visible tiles every logical frame; off screen, too
//! small, or static, the loop sleeps.
#![cfg(all(target_os = "macos", feature = "metal"))]

use render_core::delta::generated_layout_v2::{
    BLEND_NORMAL, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION, HEADER_FLAG_BULK,
    KIND_FRAME, KIND_RECT, OFFSET_BLENDMODE, OFFSET_FLAGS, OFFSET_H, OFFSET_ID, OFFSET_KIND,
    OFFSET_OPACITY, OFFSET_PARENT, OFFSET_SECTIONMASK, OFFSET_SKEW, OFFSET_W, OFFSET_X, OFFSET_Y,
    OP_UPSERT, PAINT_PROGRAM, SECTION_BIT_FILLS, UPSERT_CORE_SIZE,
};
use render_core::metrics::frame_metrics;
use render_core::render::programs::REGISTER_PROGRAM_OK;
use render_core::render::{FrameType, InstantClock, RenderState, Viewport};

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
}

fn node(id: u32, rect: (f32, f32, f32, f32), program: u32) -> Node {
    Node {
        id,
        parent: 0,
        kind: KIND_RECT,
        rect,
        skew: 0.0,
        program: Some(program),
    }
}

fn record(n: &Node) -> Vec<u8> {
    let mut sections = Vec::new();
    if let Some(wire_id) = n.program {
        sections.extend_from_slice(&1u16.to_le_bytes());
        sections.extend_from_slice(&[1, BLEND_NORMAL, 0, 0]);
        sections.extend_from_slice(&1.0f32.to_le_bytes());
        sections.push(PAINT_PROGRAM);
        sections.extend_from_slice(&wire_id.to_le_bytes());
        sections.extend_from_slice(&0u16.to_le_bytes());
        sections.extend_from_slice(&0u16.to_le_bytes());
    }
    let (x, y, w, h) = n.rect;
    let mut core = vec![0u8; UPSERT_CORE_SIZE];
    core[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&n.id.to_le_bytes());
    core[OFFSET_PARENT..OFFSET_PARENT + 4].copy_from_slice(&n.parent.to_le_bytes());
    core[OFFSET_KIND] = n.kind;
    core[OFFSET_FLAGS] = CORE_FLAG_VISIBLE;
    core[OFFSET_BLENDMODE] = BLEND_NORMAL;
    core[OFFSET_X..OFFSET_X + 4].copy_from_slice(&x.to_le_bytes());
    core[OFFSET_Y..OFFSET_Y + 4].copy_from_slice(&y.to_le_bytes());
    core[OFFSET_W..OFFSET_W + 4].copy_from_slice(&w.to_le_bytes());
    core[OFFSET_H..OFFSET_H + 4].copy_from_slice(&h.to_le_bytes());
    core[OFFSET_SKEW..OFFSET_SKEW + 4].copy_from_slice(&n.skew.to_le_bytes());
    core[OFFSET_OPACITY..OFFSET_OPACITY + 4].copy_from_slice(&1.0f32.to_le_bytes());
    let mask = if n.program.is_some() {
        SECTION_BIT_FILLS
    } else {
        0
    };
    core[OFFSET_SECTIONMASK..OFFSET_SECTIONMASK + 2].copy_from_slice(&mask.to_le_bytes());
    let mut record = vec![OP_UPSERT, 0, 0, 0];
    record.extend_from_slice(&((core.len() + sections.len()) as u32).to_le_bytes());
    record.extend_from_slice(&core);
    record.extend_from_slice(&sections);
    record
}

fn bulk(nodes: &[Node]) -> Vec<u8> {
    let mut bytes = Vec::new();
    bytes.extend_from_slice(&DELTA_MAGIC_BYTES);
    bytes.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    bytes.extend_from_slice(&(nodes.len() as u32).to_le_bytes());
    bytes.extend_from_slice(&HEADER_FLAG_BULK.to_le_bytes());
    for n in nodes {
        bytes.extend_from_slice(&record(n));
    }
    bytes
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

#[test]
fn visible_live_node_repaints_with_advancing_time() {
    let mut state = scene(&[node(1, (100.0, 100.0, 200.0, 200.0), LIVE)]);
    run(&mut state, 3);
    let first = state.sample_pixels(200, 200, 1, 1)[0];
    let mut changed = false;
    for _ in 0..10 {
        std::thread::sleep(std::time::Duration::from_millis(37));
        run(&mut state, 1);
        if state.sample_pixels(200, 200, 1, 1)[0] != first {
            changed = true;
            break;
        }
    }
    assert!(changed, "the time-reading fill changes without an edit");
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
                id: 1,
                parent: 0,
                kind: KIND_FRAME,
                rect: (100.0, 100.0, 300.0, 300.0),
                skew,
                program: None,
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
