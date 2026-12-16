//! Program definitions travel on their own registration channel and may arrive
//! after the usages that name them, or replace a definition those usages
//! already paint with. Either way the nodes using the wire id, and only them,
//! must repaint, without a bulk delta (plan Review Focus 1).
//!
//! What is pinned here is the invalidation: which tiles a registration
//! re-rasterizes, through fills and effects, across incremental and bulk
//! deltas, that an unregistered program leaves the node's ordinary fills
//! painting, and that the registered program then shows.
#![cfg(all(target_os = "macos", feature = "metal"))]

use render_core::delta::generated_layout_v2::{
    BLEND_NORMAL, EFFECT_PROGRAM, KIND_RECT, PAINT_PROGRAM, SECTION_BIT_EFFECTS, SECTION_BIT_FILLS,
};
use render_core::metrics::frame_metrics;
use render_core::render::programs::{
    REGISTER_PROGRAM_MALFORMED, REGISTER_PROGRAM_OK, REGISTER_PROGRAM_REFUSED,
};
use render_core::render::{FrameType, InstantClock, RenderState, Viewport};
use render_core::testing::delta::{
    core_bytes, delta, fill_solid_bytes, fills_section, upsert_record, write_remove,
};

/// Two 512-px tiles side by side: node 1 lives in the left one, node 2 in the
/// right one.
const WIDTH: i32 = 1024;
const HEIGHT: i32 = 512;
const RED: u32 = 0xFF0000FF;
const BLUE: u32 = 0x0000FFFF;
const PROGRAM: u32 = 9;

fn make_state() -> RenderState {
    let (ctx, screen) = render_core::platform::metal::offscreen_pair(WIDTH, HEIGHT)
        .expect("real Metal device required");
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

enum Use {
    Plain,
    Fill(u32),
    Effect(u32),
}

fn program_payload(b: &mut Vec<u8>, wire_id: u32) {
    b.extend_from_slice(&wire_id.to_le_bytes());
    b.extend_from_slice(&0u16.to_le_bytes()); // floatCount
    b.extend_from_slice(&0u16.to_le_bytes()); // pad
}

/// A 60×60 rect at `x` with a solid `rgba` fill and the given program use.
fn rect(id: u32, x: f32, rgba: u32, usage: Use) -> Vec<u8> {
    let mut mask = SECTION_BIT_FILLS;
    let mut fills = vec![fill_solid_bytes(true, BLEND_NORMAL, 1.0, rgba)];
    if let Use::Fill(wire_id) = usage {
        // Above the solid: until the program is registered, the solid shows.
        let mut item = vec![1, BLEND_NORMAL, 0, 0];
        item.extend_from_slice(&1.0f32.to_le_bytes());
        item.push(PAINT_PROGRAM);
        program_payload(&mut item, wire_id);
        fills.push(item);
    }
    let mut sections = fills_section(&fills);
    if let Use::Effect(wire_id) = usage {
        mask |= SECTION_BIT_EFFECTS;
        sections.extend_from_slice(&1u16.to_le_bytes());
        sections.extend_from_slice(&[EFFECT_PROGRAM, 1, BLEND_NORMAL, 0]);
        sections.extend_from_slice(&[0u8; 20]); // rgba, offset, radius, spread
        program_payload(&mut sections, wire_id);
    }
    let core = core_bytes(id, 0, KIND_RECT, x, 40.0, 60.0, 60.0, mask);
    upsert_record(&core, &sections)
}

fn remove(id: u32) -> Vec<u8> {
    let mut record = Vec::new();
    write_remove(&mut record, id);
    record
}

/// A registration payload (the shared contract's layout) for a fill or effect
/// with no knobs and no pass.
fn definition(wire_id: u32, role: u8, source: &str) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&wire_id.to_le_bytes());
    b.extend_from_slice(&[role, 0, 0, 0]);
    b.extend_from_slice(&0.0f32.to_le_bytes());
    b.extend_from_slice(&(source.len() as u32).to_le_bytes());
    b.extend_from_slice(source.as_bytes());
    b.extend_from_slice(&0u16.to_le_bytes());
    b
}

const GREEN_FILL: &str = "half4 main(float2 p) { return half4(0, 1, 0, 1); }";
const YELLOW_FILL: &str = "half4 main(float2 p) { return half4(1, 1, 0, 1); }";
const IDENTITY_EFFECT: &str = "half4 main(float2 p) { return content.eval(p); }";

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

fn scene(state: &mut RenderState, left: Use) {
    assert_eq!(
        state.apply_deltas(&delta(
            true,
            &[rect(1, 20.0, RED, left), rect(2, 620.0, BLUE, Use::Plain)]
        )),
        0
    );
    assert!(settle(state) >= 2, "both tiles bake");
}

#[test]
fn a_used_program_repaints_only_its_users_across_registration_and_refusal() {
    let mut state = make_state();
    scene(&mut state, Use::Fill(PROGRAM));
    assert_eq!(pixel(&mut state, 50, 70), [255, 0, 0, 255]);
    assert_eq!(settle(&mut state), 0, "a settled scene paints nothing");

    // Distinct shader source so this registration does not warm the user's compile cache.
    let unused_fill = "half4 main(float2 p) { return half4(1, 0, 1, 1); }";
    assert_eq!(
        state.register_program(&definition(PROGRAM + 1, 0, unused_fill)),
        REGISTER_PROGRAM_OK
    );
    assert_eq!(
        settle(&mut state),
        0,
        "an unused registration repaints nothing"
    );

    assert_eq!(
        state.register_program(&definition(PROGRAM, 0, GREEN_FILL)),
        REGISTER_PROGRAM_OK
    );
    assert_eq!(settle(&mut state), 1, "exactly the user's tile repaints");
    assert_eq!(pixel(&mut state, 50, 70), [0, 255, 0, 255]);
    assert_eq!(pixel(&mut state, 650, 70), [0, 0, 255, 255]);

    let truncated = definition(PROGRAM, 0, GREEN_FILL);
    assert_eq!(
        state.register_program(&truncated[..truncated.len() - 1]),
        REGISTER_PROGRAM_MALFORMED
    );
    assert_eq!(settle(&mut state), 0, "a malformed payload changes nothing");
    assert_eq!(pixel(&mut state, 50, 70), [0, 255, 0, 255]);

    assert_eq!(
        state.register_program(&definition(PROGRAM, 0, "half4 main(float2 p) { oops }")),
        REGISTER_PROGRAM_REFUSED
    );
    assert!(state
        .programs()
        .diagnostics()
        .iter()
        .any(|d| d.wire_id == PROGRAM));
    assert_eq!(
        settle(&mut state),
        1,
        "the refused definition detached its predecessor"
    );
    assert_eq!(pixel(&mut state, 50, 70), [255, 0, 0, 255]);

    assert_eq!(
        state.register_program(&definition(PROGRAM, 0, GREEN_FILL)),
        REGISTER_PROGRAM_OK
    );
    assert!(state
        .programs()
        .diagnostics()
        .iter()
        .all(|d| d.wire_id != PROGRAM));
    assert_eq!(settle(&mut state), 1);
    assert_eq!(pixel(&mut state, 50, 70), [0, 255, 0, 255]);
    assert_eq!(
        state.register_program(&definition(PROGRAM, 0, YELLOW_FILL)),
        REGISTER_PROGRAM_OK
    );
    assert_eq!(settle(&mut state), 1);
    assert_eq!(pixel(&mut state, 50, 70), [255, 255, 0, 255]);
    state.unregister_program(PROGRAM);
    assert_eq!(settle(&mut state), 1, "unregistering repaints the user too");
    assert_eq!(pixel(&mut state, 50, 70), [255, 0, 0, 255]);
}

#[test]
fn a_program_used_only_as_an_effect_repaints_its_node() {
    let mut state = make_state();
    scene(&mut state, Use::Effect(PROGRAM));
    assert_eq!(
        state.register_program(&definition(PROGRAM, 1, IDENTITY_EFFECT)),
        REGISTER_PROGRAM_OK
    );
    assert_eq!(settle(&mut state), 1);
}

#[test]
fn the_user_index_follows_incremental_and_bulk_deltas() {
    let mut state = make_state();
    scene(&mut state, Use::Fill(PROGRAM));
    assert_eq!(state.program_users_of(PROGRAM), vec![1]);

    // Node 2 starts using it as an effect; node 1 stops using it.
    assert_eq!(
        state.apply_deltas(&delta(
            false,
            &[
                rect(1, 20.0, RED, Use::Plain),
                rect(2, 620.0, BLUE, Use::Effect(PROGRAM)),
            ]
        )),
        0
    );
    assert_eq!(state.program_users_of(PROGRAM), vec![2]);

    assert_eq!(state.apply_deltas(&delta(false, &[remove(2)])), 0);
    assert!(state.program_users_of(PROGRAM).is_empty());
    settle(&mut state);
    state.register_program(&definition(PROGRAM, 0, GREEN_FILL));
    assert_eq!(settle(&mut state), 0, "a removed user is not repainted");

    // A bulk is a new id space: the index is rebuilt from it alone.
    assert_eq!(
        state.apply_deltas(&delta(true, &[rect(5, 620.0, BLUE, Use::Fill(PROGRAM))])),
        0
    );
    assert_eq!(state.program_users_of(PROGRAM), vec![5]);
}
