//! Program fills draw in the tile paint walk: in their fill's stack slot,
//! through the node's silhouette, with their knobs as uniforms. Anything that
//! keeps a program from drawing — no definition yet, a compile failure, a knob
//! count that does not match the definition — draws nothing for that fill and
//! leaves the other fills painting. A stateful fill steps once per frame
//! however many tiles draw it.
#![cfg(all(target_os = "macos", feature = "metal"))]

use render_core::delta::generated_layout_v2::{
    BLEND_NORMAL, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION, HEADER_FLAG_BULK,
    KIND_RECT, OFFSET_BLENDMODE, OFFSET_FLAGS, OFFSET_H, OFFSET_ID, OFFSET_KIND, OFFSET_OPACITY,
    OFFSET_SECTIONMASK, OFFSET_W, OFFSET_X, OFFSET_Y, OP_REMOVE, OP_UPSERT, PAINT_PROGRAM,
    PAINT_SOLID, SECTION_BIT_FILLS, UPSERT_CORE_SIZE,
};
use render_core::metrics::frame_metrics;
use render_core::render::programs::{REGISTER_PROGRAM_OK, REGISTER_PROGRAM_REFUSED};
use render_core::render::{FrameType, InstantClock, RenderState, Viewport};

/// Four 512-px tiles in a square.
const SIZE: i32 = 1024;
const RED: u32 = 0xFF0000FF;
const BLUE: u32 = 0x0000FFFF;
const PROGRAM: u32 = 9;

const GREEN_FILL: &str = "half4 main(float2 p) { return half4(0, 1, 0, 1); }";
const KNOB_FILL: &str = "uniform half4 color; half4 main(float2 p) { return color; }";

fn make_state() -> RenderState {
    make_state_sized(SIZE, SIZE)
}

fn make_state_sized(width: i32, height: i32) -> RenderState {
    let (ctx, screen) = render_core::platform::metal::offscreen_pair(width, height)
        .expect("real Metal device required");
    let mut state = RenderState::new(
        ctx,
        screen,
        Viewport {
            surface_w: width as f32,
            surface_h: height as f32,
            ..Viewport::default()
        },
    );
    render_core::testing::configure_test_background(&mut state);
    state.set_fast_mode(false);
    state
}

enum Fill<'a> {
    Solid(u32),
    Program(u32, &'a [f32]),
}

/// A visible rect at (`x`, `y`) of `w`×`h` with `fills`, bottom to top.
fn rect(id: u32, (x, y, w, h): (f32, f32, f32, f32), fills: &[Fill]) -> Vec<u8> {
    let mut sections = Vec::new();
    sections.extend_from_slice(&(fills.len() as u16).to_le_bytes());
    for fill in fills {
        sections.extend_from_slice(&[1, BLEND_NORMAL, 0, 0]);
        sections.extend_from_slice(&1.0f32.to_le_bytes());
        match fill {
            Fill::Solid(rgba) => {
                sections.push(PAINT_SOLID);
                sections.extend_from_slice(&rgba.to_le_bytes());
            }
            Fill::Program(wire_id, knobs) => {
                sections.push(PAINT_PROGRAM);
                sections.extend_from_slice(&wire_id.to_le_bytes());
                sections.extend_from_slice(&(knobs.len() as u16).to_le_bytes());
                sections.extend_from_slice(&0u16.to_le_bytes());
                for knob in *knobs {
                    sections.extend_from_slice(&knob.to_le_bytes());
                }
            }
        }
    }
    let mut core = vec![0u8; UPSERT_CORE_SIZE];
    core[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&id.to_le_bytes());
    core[OFFSET_KIND] = KIND_RECT;
    core[OFFSET_FLAGS] = CORE_FLAG_VISIBLE;
    core[OFFSET_BLENDMODE] = BLEND_NORMAL;
    core[OFFSET_X..OFFSET_X + 4].copy_from_slice(&x.to_le_bytes());
    core[OFFSET_Y..OFFSET_Y + 4].copy_from_slice(&y.to_le_bytes());
    core[OFFSET_W..OFFSET_W + 4].copy_from_slice(&w.to_le_bytes());
    core[OFFSET_H..OFFSET_H + 4].copy_from_slice(&h.to_le_bytes());
    core[OFFSET_OPACITY..OFFSET_OPACITY + 4].copy_from_slice(&1.0f32.to_le_bytes());
    core[OFFSET_SECTIONMASK..OFFSET_SECTIONMASK + 2]
        .copy_from_slice(&SECTION_BIT_FILLS.to_le_bytes());
    let mut record = vec![OP_UPSERT, 0, 0, 0];
    record.extend_from_slice(&((core.len() + sections.len()) as u32).to_le_bytes());
    record.extend_from_slice(&core);
    record.extend_from_slice(&sections);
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

/// A registration payload (the shared contract's layout) for a fill.
fn definition(wire_id: u32, source: &str, inputs: &[(&str, u8)], pass: Option<&str>) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&wire_id.to_le_bytes());
    b.extend_from_slice(&[0, u8::from(pass.is_some()), 0, 0]);
    b.extend_from_slice(&0.0f32.to_le_bytes());
    b.extend_from_slice(&(source.len() as u32).to_le_bytes());
    b.extend_from_slice(source.as_bytes());
    b.extend_from_slice(&(inputs.len() as u16).to_le_bytes());
    for (name, floats) in inputs {
        b.extend_from_slice(&(name.len() as u16).to_le_bytes());
        b.extend_from_slice(name.as_bytes());
        b.push(*floats);
    }
    if let Some(pass) = pass {
        b.extend_from_slice(&(pass.len() as u32).to_le_bytes());
        b.extend_from_slice(pass.as_bytes());
        b.extend_from_slice(&0.5f32.to_le_bytes());
    }
    b
}

/// Render until nothing is pending; the tiles painted along the way.
fn settle(state: &mut RenderState) -> u32 {
    let mut painted = 0;
    let mut quiet = 0;
    for _ in 0..80 {
        let kind = state.render(1000.0, &InstantClock::new());
        let m = frame_metrics();
        painted += m.tiles_painted;
        if kind == FrameType::Full && m.tiles_pending_remaining == 0 && m.blank_visible_tiles == 0 {
            quiet += 1;
        } else {
            quiet = 0;
        }
        if quiet == 4 {
            return painted;
        }
    }
    panic!("scene did not settle");
}

fn pixel(state: &mut RenderState, x: i32, y: i32) -> [u8; 4] {
    let px = state.sample_pixels(x, y, 1, 1);
    [px[0], px[1], px[2], px[3]]
}

const LEFT: (f32, f32, f32, f32) = (20.0, 40.0, 60.0, 60.0);
const RIGHT: (f32, f32, f32, f32) = (620.0, 40.0, 60.0, 60.0);

#[test]
fn program_fill_paints_over_lower_fills_in_stack_order_and_under_higher_ones() {
    let mut state = make_state();
    assert_eq!(
        state.register_program(&definition(PROGRAM, GREEN_FILL, &[], None)),
        REGISTER_PROGRAM_OK
    );
    let records = [
        // Program above a solid: the program shows.
        rect(1, LEFT, &[Fill::Solid(RED), Fill::Program(PROGRAM, &[])]),
        // A solid above the program: the solid shows.
        rect(2, RIGHT, &[Fill::Program(PROGRAM, &[]), Fill::Solid(BLUE)]),
    ];
    assert_eq!(state.apply_deltas(&delta(true, &records)), 0);
    settle(&mut state);
    assert_eq!(pixel(&mut state, 50, 70), [0, 255, 0, 255]);
    assert_eq!(pixel(&mut state, 650, 70), [0, 0, 255, 255]);
}

#[test]
fn an_unregistered_or_failed_program_fill_draws_nothing() {
    let mut state = make_state();
    let records = [rect(
        1,
        LEFT,
        &[Fill::Solid(RED), Fill::Program(PROGRAM, &[])],
    )];
    assert_eq!(state.apply_deltas(&delta(true, &records)), 0);
    settle(&mut state);
    assert_eq!(pixel(&mut state, 50, 70), [255, 0, 0, 255], "unregistered");

    assert_eq!(
        state.register_program(&definition(
            PROGRAM,
            "half4 main(float2 p) { oops }",
            &[],
            None
        )),
        REGISTER_PROGRAM_REFUSED
    );
    settle(&mut state);
    assert_eq!(
        pixel(&mut state, 50, 70),
        [255, 0, 0, 255],
        "failed to compile"
    );
}

#[test]
fn knobs_are_uniforms_and_a_knob_count_mismatch_draws_nothing_reported_once() {
    let mut state = make_state();
    assert_eq!(
        state.register_program(&definition(PROGRAM, KNOB_FILL, &[("color", 4)], None)),
        REGISTER_PROGRAM_OK
    );
    let records = |generation: f32| {
        [
            // One float short of `color`.
            rect(
                1,
                LEFT,
                &[
                    Fill::Solid(RED),
                    Fill::Program(PROGRAM, &[0.0, 0.0, generation]),
                ],
            ),
            rect(
                2,
                RIGHT,
                &[
                    Fill::Solid(RED),
                    Fill::Program(PROGRAM, &[0.0, 0.0, 1.0, 1.0]),
                ],
            ),
        ]
    };
    assert_eq!(state.apply_deltas(&delta(true, &records(1.0))), 0);
    settle(&mut state);
    assert_eq!(
        pixel(&mut state, 50, 70),
        [255, 0, 0, 255],
        "the short usage draws nothing"
    );
    assert_eq!(
        pixel(&mut state, 650, 70),
        [0, 0, 255, 255],
        "the knobs are the colour"
    );

    // Repaint the faulty node twice more: still one diagnostic.
    for generation in [0.5, 0.25] {
        assert_eq!(state.apply_deltas(&delta(false, &records(generation))), 0);
        assert!(settle(&mut state) >= 1, "the edit repaints");
    }
    let reports: Vec<_> = state
        .programs()
        .diagnostics()
        .iter()
        .filter(|d| d.wire_id == PROGRAM)
        .map(|d| d.message.clone())
        .collect();
    assert_eq!(reports, vec!["expected 4 knob floats, got 3".to_owned()]);
}

#[test]
fn stateful_fill_steps_once_per_frame_across_tiles() {
    let mut state = make_state();
    assert_eq!(
        state.register_program(&definition(
            PROGRAM,
            "half4 main(float2 p) { return state.eval(p * bufSize / size); }",
            &[],
            Some("half4 main(float2 p) { return half4(0, 1, 0, 1); }"),
        )),
        REGISTER_PROGRAM_OK
    );
    // Straddles the corner shared by all four 512-px tiles.
    let records = [rect(
        1,
        (412.0, 412.0, 200.0, 200.0),
        &[Fill::Program(PROGRAM, &[])],
    )];
    assert_eq!(state.apply_deltas(&delta(true, &records)), 0);

    let mut frame_with_all_tiles = None;
    for _ in 0..20 {
        let before = state.programs().state_step_count();
        state.render(1000.0, &InstantClock::new());
        let painted = frame_metrics().tiles_painted;
        let steps = state.programs().state_step_count() - before;
        if painted >= 4 {
            frame_with_all_tiles = Some(steps);
            break;
        }
        assert!(painted == 0 || steps <= 1, "{steps} steps in one frame");
    }
    assert_eq!(
        frame_with_all_tiles,
        Some(1),
        "four tiles drew the node in one frame from one state step"
    );
    settle(&mut state);
    for (x, y) in [(450, 450), (570, 450), (450, 570), (570, 570)] {
        assert_eq!(
            pixel(&mut state, x, y),
            [0, 255, 0, 255],
            "quadrant at {x},{y}"
        );
    }
}

/// First step paints red, every later step blue: a stale state or a second
/// step shows as blue.
const GENERATION_PASS: &str =
    "half4 main(float2 p) { return firstFrame > 0.5 ? half4(1, 0, 0, 1) : half4(0, 0, 1, 1); }";
const STATE_MAIN: &str = "half4 main(float2 p) { return state.eval(p * bufSize / size); }";

fn register_generation(state: &mut RenderState) {
    assert_eq!(
        state.register_program(&definition(PROGRAM, STATE_MAIN, &[], Some(GENERATION_PASS))),
        REGISTER_PROGRAM_OK
    );
}

fn remove(id: u32) -> Vec<u8> {
    let mut record = vec![OP_REMOVE, 0, 0, 0];
    record.extend_from_slice(&4u32.to_le_bytes());
    record.extend_from_slice(&id.to_le_bytes());
    record
}

#[test]
fn a_stateful_nodes_state_is_released_when_it_stops_using_the_program() {
    let mut state = make_state();
    register_generation(&mut state);
    let stateful = rect(1, LEFT, &[Fill::Program(PROGRAM, &[])]);
    assert_eq!(
        state.apply_deltas(&delta(true, std::slice::from_ref(&stateful))),
        0
    );
    settle(&mut state);
    assert_eq!(state.programs().state_count(), 1);

    // Its fill becomes a solid: the state goes.
    let solid = rect(1, LEFT, &[Fill::Solid(RED)]);
    assert_eq!(state.apply_deltas(&delta(false, &[solid])), 0);
    assert_eq!(state.programs().state_count(), 0, "fill no longer stateful");

    // Back to the program, then removed: the state goes.
    assert_eq!(state.apply_deltas(&delta(false, &[stateful])), 0);
    settle(&mut state);
    assert_eq!(state.programs().state_count(), 1);
    assert_eq!(state.apply_deltas(&delta(false, &[remove(1)])), 0);
    assert_eq!(state.programs().state_count(), 0, "node removed");
}

#[test]
fn a_bulk_reusing_an_id_starts_its_state_from_the_first_frame() {
    let mut state = make_state();
    register_generation(&mut state);
    let stateful = |x: f32| rect(1, (x, 40.0, 60.0, 60.0), &[Fill::Program(PROGRAM, &[])]);
    assert_eq!(state.apply_deltas(&delta(true, &[stateful(20.0)])), 0);
    settle(&mut state);
    // A second step (a move repaints it): the state is past its first frame.
    assert_eq!(state.apply_deltas(&delta(false, &[stateful(22.0)])), 0);
    settle(&mut state);
    assert_eq!(pixel(&mut state, 50, 70), [0, 0, 255, 255], "stepped twice");

    // A new scene reuses id 1 (same size): its state starts fresh.
    assert_eq!(state.apply_deltas(&delta(true, &[stateful(200.0)])), 0);
    assert_eq!(
        state.programs().state_count(),
        0,
        "a bulk releases every state"
    );
    // One frame: a state pass is live, so every later frame steps it again
    // (past its first frame); the first frame after the bulk must show
    // `firstFrame`.
    assert_eq!(state.render(1000.0, &InstantClock::new()), FrameType::Full);
    assert_eq!(
        pixel(&mut state, 230, 70),
        [255, 0, 0, 255],
        "firstFrame = 1"
    );
}

#[test]
fn a_frame_painted_across_partial_renders_steps_once() {
    // A row of four tiles; the node crosses the boundary between the second
    // and third, which never share a 2×2 batch.
    let mut state = make_state_sized(2048, 512);
    register_generation(&mut state);
    let records = [rect(
        1,
        (924.0, 40.0, 200.0, 60.0),
        &[Fill::Program(PROGRAM, &[])],
    )];
    assert_eq!(state.apply_deltas(&delta(true, &records)), 0);

    // A zero budget yields after every tile: the frame spans render calls.
    let mut painted = 0;
    let mut split = false;
    for _ in 0..40 {
        let kind = state.render(0.0, &InstantClock::new());
        let now = frame_metrics().tiles_painted;
        if now > 0 && painted > 0 {
            split = true;
        }
        painted += now;
        if kind == FrameType::Full && painted >= 2 {
            break;
        }
    }
    assert!(split, "the tiles were painted in separate render calls");
    assert_eq!(state.programs().state_step_count(), 1);
    assert_eq!(pixel(&mut state, 990, 70), [255, 0, 0, 255], "left tile");
    assert_eq!(pixel(&mut state, 1060, 70), [255, 0, 0, 255], "right tile");
}

// ─── Exports ─────────────────────────────────────────────────────────────────

/// Drive one node export to completion: its bytes and its final geometry.
fn export_artifact(
    state: &mut RenderState,
    request: render_core::render::NodeExportRequest,
) -> (Vec<u8>, [i32; 4]) {
    use render_core::render::{ExportOutcome, ExportStatus};
    let id = state.begin_node_export(request);
    let clock = InstantClock::default();
    loop {
        match state.export_status(id) {
            ExportStatus::Unknown => panic!("request {id} disappeared"),
            ExportStatus::Queued | ExportStatus::Active => {
                state.export_step(f64::INFINITY, &clock);
            }
            _ => match state.take_export_outcome(id).expect("outcome") {
                ExportOutcome::Completed(artifact) => {
                    let geometry = artifact.node_geometry.expect("node geometry");
                    break (artifact.bytes, geometry);
                }
                other => panic!("expected a completed export, got {other:?}"),
            },
        }
    }
}

/// A PNG export of `node_id` at program time `time_s`.
fn png_request(node_id: u32, scale: f32, time_s: f32) -> render_core::render::NodeExportRequest {
    render_core::render::NodeExportRequest {
        node_id,
        scale,
        format: 0,
        quality: 100,
        contents_only: true,
        time_s,
    }
}

fn export_rgba(
    state: &mut RenderState,
    node_id: u32,
    scale: f32,
) -> (Vec<u8>, (i32, i32, Vec<u8>)) {
    export_png_at(state, node_id, scale, 0.0)
}

/// A PNG export at `time_s`, decoded: the bytes and `(w, h, straight RGBA)`.
fn export_png_at(
    state: &mut RenderState,
    node_id: u32,
    scale: f32,
    time_s: f32,
) -> (Vec<u8>, (i32, i32, Vec<u8>)) {
    use skia_safe::{image::CachingHint, AlphaType, ColorType, Data, Image, ImageInfo};
    let (bytes, _) = export_artifact(state, png_request(node_id, scale, time_s));
    let image = Image::from_encoded(Data::new_copy(&bytes)).expect("decode export");
    let (w, h) = (image.width(), image.height());
    let info = ImageInfo::new((w, h), ColorType::RGBA8888, AlphaType::Unpremul, None);
    let mut buf = vec![0u8; (w * h * 4) as usize];
    assert!(image.read_pixels(
        &info,
        &mut buf,
        (w * 4) as usize,
        (0, 0),
        CachingHint::Allow
    ));
    (bytes, (w, h, buf))
}

fn export_pixel(image: &(i32, i32, Vec<u8>), x: i32, y: i32) -> [u8; 4] {
    let i = ((y * image.0 + x) * 4) as usize;
    [image.2[i], image.2[i + 1], image.2[i + 2], image.2[i + 3]]
}

#[test]
fn a_raster_export_draws_a_stateful_fill_at_its_first_frame_not_the_canvas_state() {
    let mut state = make_state();
    register_generation(&mut state);
    let records = [rect(1, LEFT, &[Fill::Program(PROGRAM, &[])])];
    assert_eq!(state.apply_deltas(&delta(true, &records)), 0);
    settle(&mut state);
    assert_eq!(
        pixel(&mut state, 50, 70),
        [0, 0, 255, 255],
        "the canvas stepped on"
    );
    let steps = state.programs().state_step_count();

    let (first, image) = export_rgba(&mut state, 1, 1.0);
    assert_eq!(
        export_pixel(&image, 30, 30),
        [255, 0, 0, 255],
        "firstFrame = 1"
    );
    assert_eq!(
        state.programs().state_step_count(),
        steps,
        "the export never steps the canvas state"
    );
    settle(&mut state);
    let (second, _) = export_rgba(&mut state, 1, 1.0);
    assert!(first == second, "two exports are the same bytes");
    assert_eq!(
        state.programs().state_count(),
        1,
        "the export keeps no state of its own"
    );
    assert_eq!(
        pixel(&mut state, 50, 70),
        [0, 0, 255, 255],
        "the canvas state is untouched"
    );
}

#[test]
fn a_raster_export_reports_its_own_density_as_pixel_scale() {
    let mut state = make_state();
    assert_eq!(
        state.register_program(&definition(
            PROGRAM,
            "half4 main(float2 p) { return half4(pixelScale / 4.0, 0, 0, 1); }",
            &[],
            None,
        )),
        REGISTER_PROGRAM_OK
    );
    let records = [rect(1, LEFT, &[Fill::Program(PROGRAM, &[])])];
    assert_eq!(state.apply_deltas(&delta(true, &records)), 0);
    settle(&mut state);
    let (_, image) = export_rgba(&mut state, 1, 2.0);
    assert_eq!((image.0, image.1), (120, 120));
    let red = export_pixel(&image, 60, 60)[0];
    assert!(
        red.abs_diff(128) <= 2,
        "pixelScale = 2 at scale 2, got red {red}"
    );
}

#[test]
fn an_unregistered_or_failed_program_fill_in_an_export_draws_nothing() {
    let mut state = make_state();
    assert_eq!(
        state.register_program(&definition(
            PROGRAM,
            "half4 main(float2 p) { oops }",
            &[],
            None
        )),
        REGISTER_PROGRAM_REFUSED
    );
    let records = [
        rect(1, LEFT, &[Fill::Solid(BLUE), Fill::Program(PROGRAM, &[])]),
        rect(2, RIGHT, &[Fill::Solid(RED), Fill::Program(77, &[])]),
    ];
    assert_eq!(state.apply_deltas(&delta(true, &records)), 0);
    settle(&mut state);
    let (_, failed) = export_rgba(&mut state, 1, 1.0);
    assert_eq!(
        export_pixel(&failed, 30, 30),
        [0, 0, 255, 255],
        "lower fill remains"
    );
    let (_, unregistered) = export_rgba(&mut state, 2, 1.0);
    assert_eq!(
        export_pixel(&unregistered, 30, 30),
        [255, 0, 0, 255],
        "lower fill remains"
    );
    assert!(
        state
            .programs()
            .diagnostics()
            .iter()
            .any(|d| d.wire_id == PROGRAM),
        "the failure stays diagnosed"
    );
}

// ─── Exports at a program time ───────────────────────────────────────────────

const TIME_FILL: &str = "half4 main(float2 p) { return half4(fract(time), 0, 0, 1); }";

fn time_scene() -> RenderState {
    let mut state = make_state();
    assert_eq!(
        state.register_program(&definition(PROGRAM, TIME_FILL, &[], None)),
        REGISTER_PROGRAM_OK
    );
    let records = [rect(1, LEFT, &[Fill::Program(PROGRAM, &[])])];
    assert_eq!(state.apply_deltas(&delta(true, &records)), 0);
    settle(&mut state);
    state
}

#[test]
fn export_at_time_differs_for_time_program() {
    let mut state = time_scene();
    let (_, start) = export_png_at(&mut state, 1, 1.0, 0.0);
    let (_, half) = export_png_at(&mut state, 1, 1.0, 0.5);
    assert_eq!(export_pixel(&start, 30, 30), [0, 0, 0, 255], "time 0");
    let red = export_pixel(&half, 30, 30)[0];
    assert!(
        red.abs_diff(128) <= 2,
        "time 0.5 draws fract(0.5), got red {red}"
    );
}

#[test]
fn export_at_same_time_is_deterministic() {
    let mut state = time_scene();
    let (first, _) = export_png_at(&mut state, 1, 1.0, 0.75);
    settle(&mut state);
    let (second, _) = export_png_at(&mut state, 1, 1.0, 0.75);
    assert!(
        first == second,
        "two exports at one time are the same bytes"
    );
}

#[test]
fn export_node_default_time_is_zero() {
    let mut state = time_scene();
    // The old request shape — no time asked — draws time 0 exactly.
    let (old, _) = export_rgba(&mut state, 1, 1.0);
    let (at_zero, _) = export_png_at(&mut state, 1, 1.0, 0.0);
    assert!(
        old == at_zero,
        "an export without a time is the time-0 export"
    );
    let (_, image) = export_rgba(&mut state, 1, 1.0);
    assert_eq!(export_pixel(&image, 30, 30), [0, 0, 0, 255]);
}

#[test]
fn export_at_a_non_finite_or_negative_time_is_rejected() {
    use render_core::render::{ExportOutcome, ExportStatus};
    let mut state = time_scene();
    for time_s in [f32::NAN, f32::INFINITY, -1.0] {
        let id = state.begin_node_export(png_request(1, 1.0, time_s));
        assert_eq!(
            state.export_status(id),
            ExportStatus::Rejected,
            "time {time_s}"
        );
        assert_eq!(state.take_export_outcome(id), Some(ExportOutcome::Rejected));
    }
}

#[test]
fn export_rgba_returns_raw_pixels() {
    let mut state = make_state();
    // Half-transparent blue over nothing: the raw bytes are STRAIGHT alpha.
    let records = [rect(1, LEFT, &[Fill::Solid(0x0000FF80)])];
    assert_eq!(state.apply_deltas(&delta(true, &records)), 0);
    settle(&mut state);
    let (bytes, geometry) = export_artifact(
        &mut state,
        render_core::render::NodeExportRequest {
            format: 2,
            ..png_request(1, 1.0, 0.0)
        },
    );
    let (w, h) = (geometry[2], geometry[3]);
    assert_eq!((w, h), (60, 60));
    assert_eq!(bytes.len(), (w * h * 4) as usize, "w·h·4, no encoding");
    let i = ((30 * w + 30) * 4) as usize;
    let centre = [bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]];
    assert_eq!(centre[3], 0x80, "alpha");
    assert_eq!(&centre[..3], &[0, 0, 255], "straight, not premultiplied");
}
