//! Program effects draw from a NODE-LOCAL image of the node's subtree: the
//! subtree is baked (without the effect) into an offscreen image covering the
//! node's box, and the effect program samples it as its `content` child, in
//! node-local units, decal outside the box. The output covers the box grown by
//! the definition's declared bleed and nothing else. One bake serves every
//! tile, so a program that samples across a tile boundary does not seam.
#![cfg(all(target_os = "macos", feature = "metal"))]

use render_core::delta::generated_layout_v2::{
    BLEND_NORMAL, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION, EFFECT_DROP_SHADOW,
    EFFECT_PROGRAM, HEADER_FLAG_BULK, KIND_FRAME, KIND_INSTANCE, KIND_RECT, OFFSET_BLENDMODE,
    OFFSET_FLAGS, OFFSET_H, OFFSET_ID, OFFSET_KIND, OFFSET_OPACITY, OFFSET_PARENT,
    OFFSET_SECTIONMASK, OFFSET_SKEW, OFFSET_W, OFFSET_X, OFFSET_Y, OFFSET__RESERVED, OP_REMOVE,
    OP_UPSERT, PAINT_PROGRAM, PAINT_SOLID, SECTION_BIT_COMPONENT_PROPS, SECTION_BIT_EFFECTS,
    SECTION_BIT_FILLS, SECTION_BIT_INSTANCE_OVERRIDES, UPSERT_CORE_SIZE,
};
use render_core::metrics::frame_metrics;
use render_core::render::programs::REGISTER_PROGRAM_OK;
use render_core::render::{Clock, FrameType, RenderState, Viewport};

/// Four 512-px tiles in a square.
const SIZE: i32 = 1024;
const RED: u32 = 0xFF0000FF;
const BLUE: u32 = 0x0000FFFF;

/// `p` across the node, as colour: red runs 0 → 1 left to right.
const PROBE: u32 = 1;
const PROBE_SRC: &str = "half4 main(float2 p) { return half4(p.x / size.x, p.y / size.y, 0, 1); }";
/// Samples the content 20 units to the right.
const SHIFT: u32 = 2;
const SHIFT_SRC: &str = "half4 main(float2 p) { return content.eval(p + float2(20, 0)); }";
/// Opaque green everywhere it is asked; declared bleed 10.
const FLOOD: u32 = 3;
const FLOOD_SRC: &str = "half4 main(float2 p) { return half4(0, 1, 0, 1); }";
/// The content as it is.
const IDENTITY: u32 = 4;
const IDENTITY_SRC: &str = "half4 main(float2 p) { return content.eval(p); }";
/// Red follows the clock, green and blue come from the content.
const CLOCK: u32 = 5;
const CLOCK_SRC: &str =
    "half4 main(float2 p) { half4 c = content.eval(p); return half4(fract(time * 3.0), c.g, c.b, 1); }";
/// Opaque green; declared bleed 100.
const WIDE_FLOOD: u32 = 9;
/// Samples the content 300 units to the right.
const FAR_SHIFT: u32 = 8;
const FAR_SHIFT_SRC: &str = "half4 main(float2 p) { return content.eval(p + float2(300, 0)); }";
/// A FILL program, used here as an effect: unusable.
const A_FILL: u32 = 6;
/// A live fill (red follows the clock).
const TIME_FILL: u32 = 7;
const TIME_FILL_SRC: &str = "half4 main(float2 p) { return half4(fract(time * 3.0), 0, 0, 1); }";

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

/// role 0 fill, 1 effect.
fn definition(wire_id: u32, role: u8, source: &str, bleed: f32) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&wire_id.to_le_bytes());
    b.extend_from_slice(&[role, 0, 0, 0]);
    b.extend_from_slice(&bleed.to_le_bytes());
    b.extend_from_slice(&(source.len() as u32).to_le_bytes());
    b.extend_from_slice(source.as_bytes());
    b.extend_from_slice(&0u16.to_le_bytes());
    b
}

fn register_all(state: &mut RenderState) {
    for (id, role, source, bleed) in [
        (PROBE, 1, PROBE_SRC, 0.0),
        (SHIFT, 1, SHIFT_SRC, 0.0),
        (FLOOD, 1, FLOOD_SRC, 10.0),
        (IDENTITY, 1, IDENTITY_SRC, 0.0),
        (CLOCK, 1, CLOCK_SRC, 0.0),
        (A_FILL, 0, FLOOD_SRC, 0.0),
        (TIME_FILL, 0, TIME_FILL_SRC, 0.0),
        (FAR_SHIFT, 1, FAR_SHIFT_SRC, 0.0),
        (WIDE_FLOOD, 1, FLOOD_SRC, 100.0),
    ] {
        assert_eq!(
            state.register_program(&definition(id, role, source, bleed)),
            REGISTER_PROGRAM_OK,
            "register {id}"
        );
    }
}

#[derive(Clone, Copy)]
enum FillKind {
    Solid(u32),
    Program(u32),
}

#[derive(Clone)]
struct Node {
    id: u32,
    parent: u32,
    kind: u8,
    rect: (f32, f32, f32, f32),
    fills: Vec<FillKind>,
    effects: Vec<EffectSpec>,
    variant: u32,
    skew: f32,
    /// An instance's override record giving source node `.0` the effect `.1`.
    effect_override: Option<(u32, EffectSpec)>,
    clip_content: bool,
    /// A raw component-props section (refs, then an instance's values).
    component_props: Option<Vec<u8>>,
}

#[derive(Clone, Copy)]
enum EffectSpec {
    Program(u32),
    /// Opaque black drop shadow, offset, no blur.
    Shadow(f32, f32),
}

fn rect(id: u32, rect: (f32, f32, f32, f32), fill: u32) -> Node {
    Node {
        id,
        parent: 0,
        kind: KIND_RECT,
        rect,
        fills: vec![FillKind::Solid(fill)],
        effects: vec![],
        variant: 0,
        skew: 0.0,
        effect_override: None,
        clip_content: false,
        component_props: None,
    }
}

fn frame(id: u32, rect: (f32, f32, f32, f32)) -> Node {
    Node {
        id,
        parent: 0,
        kind: KIND_FRAME,
        rect,
        fills: vec![],
        effects: vec![],
        variant: 0,
        skew: 0.0,
        effect_override: None,
        clip_content: false,
        component_props: None,
    }
}

fn instance(id: u32, rect: (f32, f32, f32, f32), variant: u32) -> Node {
    Node {
        kind: KIND_INSTANCE,
        variant,
        ..frame(id, rect)
    }
}

impl Node {
    fn child_of(mut self, parent: u32) -> Self {
        self.parent = parent;
        self
    }

    fn with_effect(mut self, wire_id: u32) -> Self {
        self.effects.push(EffectSpec::Program(wire_id));
        self
    }

    fn with_shadow(mut self, dx: f32, dy: f32) -> Self {
        self.effects.push(EffectSpec::Shadow(dx, dy));
        self
    }

    fn overriding_shadow(self, source: u32, dx: f32, dy: f32) -> Self {
        self.overriding_effect(source, EffectSpec::Shadow(dx, dy))
    }

    fn overriding_effect(mut self, source: u32, effect: EffectSpec) -> Self {
        self.effect_override = Some((source, effect));
        self
    }

    /// Bind this nested instance's main component to swap definition `def`.
    fn swapped_by(mut self, def: u32) -> Self {
        let mut b = Vec::new();
        for slot in [0u32, 0, def] {
            b.extend_from_slice(&slot.to_le_bytes());
        }
        b.extend_from_slice(&0u16.to_le_bytes()); // no own values
        self.component_props = Some(b);
        self
    }

    /// Give this instance the value `target` for swap definition `def`.
    fn swapping(mut self, def: u32, target: u32) -> Self {
        let mut b = vec![0u8; 12]; // no refs of its own
        b.extend_from_slice(&1u16.to_le_bytes());
        b.extend_from_slice(&def.to_le_bytes());
        b.push(2); // PROP_VALUE_REF
        b.extend_from_slice(&target.to_le_bytes());
        self.component_props = Some(b);
        self
    }

    fn skewed(mut self, degrees: f32) -> Self {
        self.skew = degrees;
        self
    }

    fn with_fills(mut self, fills: Vec<FillKind>) -> Self {
        self.fills = fills;
        self
    }
}

fn effect_bytes(sections: &mut Vec<u8>, effect: EffectSpec) {
    match effect {
        EffectSpec::Program(wire_id) => {
            sections.extend_from_slice(&[EFFECT_PROGRAM, 1, BLEND_NORMAL, 0]);
            sections.extend_from_slice(&0u32.to_le_bytes()); // rgba
            for _ in 0..4 {
                sections.extend_from_slice(&0.0f32.to_le_bytes());
            }
            sections.extend_from_slice(&wire_id.to_le_bytes());
            sections.extend_from_slice(&0u16.to_le_bytes());
            sections.extend_from_slice(&0u16.to_le_bytes());
        }
        EffectSpec::Shadow(dx, dy) => {
            sections.extend_from_slice(&[EFFECT_DROP_SHADOW, 1, BLEND_NORMAL, 0]);
            sections.extend_from_slice(&0x000000FFu32.to_le_bytes());
            for v in [dx, dy, 0.0, 0.0] {
                sections.extend_from_slice(&v.to_le_bytes());
            }
        }
    }
}

fn record(n: &Node) -> Vec<u8> {
    let mut sections = Vec::new();
    let mut mask = 0u16;
    if !n.fills.is_empty() {
        mask |= SECTION_BIT_FILLS;
        sections.extend_from_slice(&(n.fills.len() as u16).to_le_bytes());
        for fill in &n.fills {
            sections.extend_from_slice(&[1, BLEND_NORMAL, 0, 0]);
            sections.extend_from_slice(&1.0f32.to_le_bytes());
            match fill {
                FillKind::Solid(rgba) => {
                    sections.push(PAINT_SOLID);
                    sections.extend_from_slice(&rgba.to_le_bytes());
                }
                FillKind::Program(wire_id) => {
                    sections.push(PAINT_PROGRAM);
                    sections.extend_from_slice(&wire_id.to_le_bytes());
                    sections.extend_from_slice(&0u16.to_le_bytes());
                    sections.extend_from_slice(&0u16.to_le_bytes());
                }
            }
        }
    }
    if !n.effects.is_empty() {
        mask |= SECTION_BIT_EFFECTS;
        sections.extend_from_slice(&(n.effects.len() as u16).to_le_bytes());
        for effect in &n.effects {
            effect_bytes(&mut sections, *effect);
        }
    }
    if let Some(props) = &n.component_props {
        mask |= SECTION_BIT_COMPONENT_PROPS;
        sections.extend_from_slice(props);
    }
    if let Some((source, effect)) = n.effect_override {
        mask |= SECTION_BIT_INSTANCE_OVERRIDES;
        sections.extend_from_slice(&0u32.to_le_bytes()); // hash high
        sections.extend_from_slice(&7u32.to_le_bytes()); // hash low
        sections.extend_from_slice(&1u16.to_le_bytes()); // one record
        sections.extend_from_slice(&source.to_le_bytes());
        sections.extend_from_slice(&0u16.to_le_bytes()); // core mask
        sections.extend_from_slice(&SECTION_BIT_EFFECTS.to_le_bytes());
        sections.extend_from_slice(&0u16.to_le_bytes()); // scope count
        sections.extend_from_slice(&0u16.to_le_bytes()); // pad
        sections.extend_from_slice(&1.0f32.to_le_bytes()); // opacity
        sections.extend_from_slice(&[1, 0, BLEND_NORMAL, 0]);
        sections.extend_from_slice(&0u32.to_le_bytes()); // variant
        for _ in 0..9 {
            sections.extend_from_slice(&0.0f32.to_le_bytes()); // radii, smoothing, w, h, x, y
        }
        sections.extend_from_slice(&1u16.to_le_bytes());
        effect_bytes(&mut sections, effect);
    }
    let (x, y, w, h) = n.rect;
    let mut core = vec![0u8; UPSERT_CORE_SIZE];
    core[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&n.id.to_le_bytes());
    core[OFFSET_PARENT..OFFSET_PARENT + 4].copy_from_slice(&n.parent.to_le_bytes());
    core[OFFSET_KIND] = n.kind;
    core[OFFSET_FLAGS] = CORE_FLAG_VISIBLE;
    if n.clip_content {
        core[OFFSET_FLAGS] |= render_core::delta::generated_layout_v2::CORE_FLAG_CLIP_CONTENT;
    }
    core[OFFSET_BLENDMODE] = BLEND_NORMAL;
    core[OFFSET_X..OFFSET_X + 4].copy_from_slice(&x.to_le_bytes());
    core[OFFSET_Y..OFFSET_Y + 4].copy_from_slice(&y.to_le_bytes());
    core[OFFSET_W..OFFSET_W + 4].copy_from_slice(&w.to_le_bytes());
    core[OFFSET_H..OFFSET_H + 4].copy_from_slice(&h.to_le_bytes());
    core[OFFSET_SKEW..OFFSET_SKEW + 4].copy_from_slice(&n.skew.to_le_bytes());
    core[OFFSET_OPACITY..OFFSET_OPACITY + 4].copy_from_slice(&1.0f32.to_le_bytes());
    core[OFFSET_SECTIONMASK..OFFSET_SECTIONMASK + 2].copy_from_slice(&mask.to_le_bytes());
    core[OFFSET__RESERVED..OFFSET__RESERVED + 4].copy_from_slice(&n.variant.to_le_bytes());
    let mut record = vec![OP_UPSERT, 0, 0, 0];
    record.extend_from_slice(&((core.len() + sections.len()) as u32).to_le_bytes());
    record.extend_from_slice(&core);
    record.extend_from_slice(&sections);
    record
}

fn delta(bulk: bool, nodes: &[Node]) -> Vec<u8> {
    let mut bytes = Vec::new();
    bytes.extend_from_slice(&DELTA_MAGIC_BYTES);
    bytes.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    bytes.extend_from_slice(&(nodes.len() as u32).to_le_bytes());
    bytes.extend_from_slice(&(if bulk { HEADER_FLAG_BULK } else { 0 }).to_le_bytes());
    for n in nodes {
        bytes.extend_from_slice(&record(n));
    }
    bytes
}

/// A clock the test moves by hand.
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

/// Render until nothing is pending.
fn settle(state: &mut RenderState, clock: &TestClock) {
    let mut quiet = 0;
    for _ in 0..80 {
        let kind = state.render(1000.0, clock);
        let m = frame_metrics();
        if kind == FrameType::Full && m.tiles_pending_remaining == 0 && m.blank_visible_tiles == 0 {
            quiet += 1;
        } else {
            quiet = 0;
        }
        if quiet == 3 {
            return;
        }
    }
    panic!("scene did not settle");
}

/// One logical frame at the clock's current time, drained to `Full`; the
/// program effect bakes it made.
fn frame_at(state: &mut RenderState, clock: &TestClock) -> u32 {
    let mut bakes = 0;
    for _ in 0..20 {
        let kind = state.render(1000.0, clock);
        bakes += frame_metrics().program_effect_bakes;
        if kind == FrameType::Full {
            return bakes;
        }
    }
    panic!("frame did not finish");
}

fn scene(nodes: &[Node]) -> (RenderState, TestClock) {
    let mut state = make_state();
    register_all(&mut state);
    assert_eq!(state.apply_deltas(&delta(true, nodes)), 0);
    let clock = TestClock::new();
    settle(&mut state, &clock);
    (state, clock)
}

fn pixel(state: &mut RenderState, x: i32, y: i32) -> [u8; 4] {
    let px = state.sample_pixels(x, y, 1, 1);
    [px[0], px[1], px[2], px[3]]
}

fn assert_rgb_near(got: [u8; 4], want: [u8; 3], tol: u8, what: &str) {
    for c in 0..3 {
        assert!(
            got[c].abs_diff(want[c]) <= tol,
            "{what}: got {got:?}, want ≈{want:?}"
        );
    }
}

#[test]
fn effect_p_runs_0_to_size_across_the_node() {
    // Zoom 1: the node spans screen x 100..500.
    let (mut state, _) = scene(&[frame(1, (100.0, 100.0, 400.0, 300.0)).with_effect(PROBE)]);
    let left = pixel(&mut state, 101, 250);
    let right = pixel(&mut state, 498, 250);
    assert!(left[0] <= 4, "red ≈ 0 at the left edge: {left:?}");
    assert!(right[0] >= 250, "red ≈ 1 at the right edge: {right:?}");
    let top = pixel(&mut state, 300, 101);
    let bottom = pixel(&mut state, 300, 398);
    assert!(top[1] <= 4, "green ≈ 0 at the top edge: {top:?}");
    assert!(bottom[1] >= 250, "green ≈ 1 at the bottom edge: {bottom:?}");

    // Zoom 3.7: the node (20,20 200×200) spans screen 74..814; p is still in
    // node units, so red still runs 0 → 1 across it.
    let (mut zoomed, clock) = scene(&[frame(1, (20.0, 20.0, 200.0, 200.0)).with_effect(PROBE)]);
    assert!(zoomed.set_viewport(0.0, 0.0, 3.7, SIZE as f32, SIZE as f32, 1.0));
    settle(&mut zoomed, &clock);
    let left = pixel(&mut zoomed, 76, 400);
    let right = pixel(&mut zoomed, 812, 400);
    assert!(left[0] <= 4, "zoom 3.7: red ≈ 0 at the left edge: {left:?}");
    assert!(
        right[0] >= 250,
        "zoom 3.7: red ≈ 1 at the right edge: {right:?}"
    );
}

#[test]
fn no_seam_across_a_tile_boundary() {
    // Centred on the tile boundary at x = 512 (node-local x = 100). The node
    // is blue with a red child from local x 110; the program samples 20 units
    // to the right, so red starts at local x 90 — the left tile shows content
    // that lives in the right tile.
    let (mut state, _) = scene(&[
        rect(1, (412.0, 100.0, 200.0, 200.0), BLUE).with_effect(SHIFT),
        rect(2, (110.0, 0.0, 90.0, 200.0), RED).child_of(1),
    ]);
    for y in [120, 200, 280] {
        let left = pixel(&mut state, 511, y);
        let right = pixel(&mut state, 512, y);
        assert_rgb_near(left, [255, 0, 0], 2, "left of the boundary is red");
        for c in 0..3 {
            assert!(
                left[c].abs_diff(right[c]) < 2,
                "row {y}: left {left:?} vs right {right:?}"
            );
        }
    }
    // Still blue where the shifted content is blue.
    assert_rgb_near(pixel(&mut state, 480, 200), [0, 0, 255], 2, "blue body");
}

#[test]
fn output_is_clipped_to_the_box_plus_bleed() {
    let (mut state, _) = scene(&[frame(1, (100.0, 100.0, 200.0, 200.0)).with_effect(FLOOD)]);
    let (mut empty, _) = scene(&[frame(1, (100.0, 100.0, 200.0, 200.0))]);
    // Inside the bleed (10 units) the program paints.
    for (x, y) in [(95, 150), (305, 150), (150, 95), (150, 305)] {
        assert_rgb_near(pixel(&mut state, x, y), [0, 255, 0], 2, "inside the bleed");
    }
    // Just outside it, the canvas is untouched.
    for (x, y) in [(88, 150), (312, 150), (150, 88), (150, 312)] {
        assert_eq!(
            pixel(&mut state, x, y),
            pixel(&mut empty, x, y),
            "outside the bleed at {x},{y}"
        );
    }
}

#[test]
fn effect_wraps_children() {
    let (mut state, _) = scene(&[
        frame(1, (100.0, 100.0, 200.0, 200.0)).with_effect(IDENTITY),
        rect(2, (50.0, 50.0, 100.0, 100.0), RED).child_of(1),
    ]);
    assert_rgb_near(pixel(&mut state, 200, 200), [255, 0, 0], 2, "the child");
}

#[test]
fn live_effect_inside_a_component_instance_animates() {
    // Three instances of a variant whose root carries a clock effect.
    let mut nodes = vec![rect(10, (5000.0, 5000.0, 100.0, 100.0), BLUE).with_effect(CLOCK)];
    for i in 0..3u32 {
        let at = 100.0 + 150.0 * i as f32;
        nodes.push(instance(20 + i, (at, 100.0, 100.0, 100.0), 10));
    }
    let (mut state, clock) = scene(&nodes);
    frame_at(&mut state, &clock);
    let first = pixel(&mut state, 150, 150);
    clock.advance_ms(200.0);
    frame_at(&mut state, &clock);
    let second = pixel(&mut state, 150, 150);
    assert_ne!(
        first[0], second[0],
        "the effect inside the instance animates"
    );
    assert_eq!(second[2], 255, "the content shows through");
}

#[test]
fn replacing_a_program_effect_releases_only_its_content_before_the_next_frame() {
    let bounds = (80.0, 80.0, 50.0, 50.0);
    let (mut state, clock) = scene(&[
        rect(1, bounds, RED).with_effect(FLOOD),
        rect(2, (180.0, 80.0, 50.0, 50.0), RED).with_effect(FLOOD),
    ]);
    assert!(state.program_effect_bake_density(1).is_some());
    assert_eq!(state.apply_deltas(&delta(false, &[rect(1, bounds, BLUE).with_shadow(3.0, 4.0)])), 0);
    assert_eq!(state.program_effect_bake_density(1), None);
    assert!(state.program_effect_bake_density(2).is_some());
    settle(&mut state, &clock);
    assert_rgb_near(pixel(&mut state, 100, 100), [0, 0, 255], 2, "edited node");
    assert_rgb_near(pixel(&mut state, 200, 100), [0, 255, 0], 2, "unchanged effect");
}

#[test]
fn a_static_effect_rebakes_only_when_its_content_changes() {
    let (mut state, clock) = scene(&[
        frame(1, (100.0, 100.0, 200.0, 200.0)).with_effect(IDENTITY),
        rect(2, (0.0, 0.0, 100.0, 100.0), RED).child_of(1),
    ]);
    clock.advance_ms(100.0);
    assert_eq!(frame_at(&mut state, &clock), 0, "nothing changed: no bake");

    // Recolour the child: the bake runs again and shows it.
    assert_eq!(
        state.apply_deltas(&delta(
            false,
            &[rect(2, (0.0, 0.0, 100.0, 100.0), BLUE).child_of(1)]
        )),
        0
    );
    settle(&mut state, &clock);
    assert_rgb_near(
        pixel(&mut state, 150, 150),
        [0, 0, 255],
        2,
        "the edit shows",
    );
    clock.advance_ms(100.0);
    assert_eq!(frame_at(&mut state, &clock), 0, "settled again: no bake");
}

#[test]
fn a_live_effect_over_static_content_repaints_without_rebaking_it() {
    let (mut state, clock) =
        scene(&[rect(1, (100.0, 100.0, 200.0, 200.0), BLUE).with_effect(CLOCK)]);
    assert!(state.needs_animation_frame(0.0));
    let mut seen = vec![pixel(&mut state, 200, 200)[0]];
    let mut bakes = 0;
    for _ in 0..4 {
        clock.advance_ms(70.0);
        bakes += frame_at(&mut state, &clock);
        seen.push(pixel(&mut state, 200, 200)[0]);
    }
    seen.dedup();
    assert!(seen.len() > 1, "the effect follows the clock: {seen:?}");
    assert_eq!(
        bakes, 0,
        "the static content is baked once, not every frame"
    );
}

#[test]
fn a_live_fill_under_a_static_effect_animates() {
    let (mut state, clock) = scene(&[
        frame(1, (100.0, 100.0, 200.0, 200.0)).with_effect(IDENTITY),
        rect(2, (0.0, 0.0, 200.0, 200.0), 0)
            .child_of(1)
            .with_fills(vec![FillKind::Program(TIME_FILL)]),
    ]);
    assert!(state.needs_animation_frame(0.0));
    frame_at(&mut state, &clock);
    let first = pixel(&mut state, 200, 200);
    clock.advance_ms(200.0);
    assert!(
        frame_at(&mut state, &clock) >= 1,
        "live content is baked again"
    );
    let second = pixel(&mut state, 200, 200);
    assert_ne!(first[0], second[0], "the fill inside the effect animates");
}

#[test]
fn an_unusable_effect_draws_the_subtree_without_it() {
    // A fill program used as an effect: reported, and the node still draws.
    let (mut state, _) = scene(&[
        frame(1, (100.0, 100.0, 200.0, 200.0)).with_effect(A_FILL),
        rect(2, (50.0, 50.0, 100.0, 100.0), RED).child_of(1),
    ]);
    assert_rgb_near(pixel(&mut state, 200, 200), [255, 0, 0], 2, "the child");
    assert!(state
        .programs()
        .diagnostics()
        .iter()
        .any(|d| d.wire_id == A_FILL));
}

#[test]
fn a_tall_node_bakes_at_full_density_within_the_pixel_budget() {
    // 1440 × 5000 = 7.2 M pixels at 1×: one side past 2048, well under the
    // device's texture side and the per-bake pixel budget.
    let (mut state, _) = scene(&[rect(1, (0.0, 0.0, 1440.0, 5000.0), RED).with_effect(IDENTITY)]);
    assert_eq!(state.program_effect_bake_density(1), Some(1.0));
    assert_eq!(frame_metrics().program_effect_density_reductions, 0);
    assert!(state
        .programs()
        .diagnostics()
        .iter()
        .all(|d| !d.message.contains("density")));
}

#[test]
fn a_bake_past_the_pixel_budget_lowers_its_density_and_reports_it() {
    // At 2×, 2880 × 10000 = 28.8 M pixels: over the 16 M budget.
    let mut state = make_state();
    register_all(&mut state);
    assert!(state.set_viewport(0.0, 0.0, 2.0, SIZE as f32, SIZE as f32, 1.0));
    assert_eq!(
        state.apply_deltas(&delta(
            true,
            &[rect(1, (0.0, 0.0, 1440.0, 5000.0), RED).with_effect(IDENTITY)]
        )),
        0
    );
    let clock = TestClock::new();
    let mut reductions = 0;
    for _ in 0..6 {
        state.render(1000.0, &clock);
        reductions += frame_metrics().program_effect_density_reductions;
    }
    let density = state.program_effect_bake_density(1).expect("baked");
    assert!(density < 2.0, "density {density}");
    let pixels = (1440.0 * density).ceil() * (5000.0 * density).ceil();
    assert!(pixels <= 16_777_216.0, "{pixels} pixels");
    assert!(reductions >= 1, "the reduction is counted");
    let reports = state
        .programs()
        .diagnostics()
        .iter()
        .filter(|d| d.message.contains("density"))
        .count();
    assert_eq!(reports, 1, "reported once");
    assert_rgb_near(pixel(&mut state, 500, 500), [255, 0, 0], 2, "still drawn");
}

#[test]
fn the_bake_density_follows_the_nodes_own_transform() {
    // A node sheared by 60° by its OWN transform covers cos 60° of the area per
    // unit, so its pixels are √cos 60° as dense along a side — the walk's
    // `pixelScale` — and the pre-pass bakes at exactly that density.
    let (state, _) = scene(&[
        rect(1, (100.0, 100.0, 200.0, 200.0), BLUE)
            .with_effect(IDENTITY)
            .skewed(60.0),
        rect(2, (500.0, 100.0, 200.0, 200.0), BLUE).with_effect(IDENTITY),
    ]);
    let sheared = state.program_effect_bake_density(1).expect("baked");
    let expected = 60f32.to_radians().cos().sqrt();
    assert!(
        (sheared - expected).abs() < 1e-3,
        "density {sheared} vs {expected}"
    );
    assert_eq!(
        state.program_effect_bake_density(2),
        Some(1.0),
        "upright control"
    );
}

#[test]
fn content_covers_the_painted_extent_not_just_the_box() {
    // A shadow 30 units to the right, and a child overflowing the box: both
    // are part of what the node paints, so the identity program shows them.
    let (mut state, _) = scene(&[
        frame(1, (100.0, 100.0, 200.0, 200.0))
            .with_fills(vec![FillKind::Solid(BLUE)])
            .with_shadow(30.0, 0.0)
            .with_effect(IDENTITY),
        rect(2, (180.0, 150.0, 60.0, 40.0), RED).child_of(1),
    ]);
    assert_rgb_near(pixel(&mut state, 320, 120), [0, 0, 0], 2, "the shadow");
    assert_rgb_near(pixel(&mut state, 330, 270), [255, 0, 0], 2, "the overflow");
}

#[test]
fn on_demand_bakes_are_budgeted_per_render_and_retried() {
    // Forty instances of a variant carrying an effect: each occurrence bakes
    // its own content, more than one render may.
    let mut nodes = vec![rect(10, (5000.0, 5000.0, 20.0, 20.0), BLUE).with_effect(FLOOD)];
    for i in 0..40u32 {
        let (x, y) = (40.0 + 50.0 * (i % 8) as f32, 40.0 + 50.0 * (i / 8) as f32);
        nodes.push(instance(100 + i, (x, y, 20.0, 20.0), 10));
    }
    let mut state = make_state();
    register_all(&mut state);
    assert_eq!(state.apply_deltas(&delta(true, &nodes)), 0);
    let clock = TestClock::new();
    state.render(1000.0, &clock);
    let first = frame_metrics().program_effect_bakes;
    assert!(first > 0 && first <= 16, "budgeted: {first}");
    let budget_reports = state
        .programs()
        .diagnostics()
        .iter()
        .filter(|d| d.message.contains("budget"))
        .count();
    assert_eq!(budget_reports, 1, "reported once");
    settle(&mut state, &clock);
    for i in [0u32, 20, 39] {
        let (x, y) = (50 + 50 * (i % 8) as i32, 50 + 50 * (i / 8) as i32);
        assert_rgb_near(
            pixel(&mut state, x, y),
            [0, 255, 0],
            2,
            "every occurrence, eventually",
        );
    }
}

#[test]
fn a_node_too_large_for_one_bake_still_draws_its_effect() {
    // 6000 × 300 at zoom 1 is wider than one bake may be: the bake drops its
    // resolution rather than its size, and the effect still covers the node.
    let (mut state, _) = scene(&[rect(1, (0.0, 100.0, 6000.0, 300.0), RED).with_effect(IDENTITY)]);
    assert_rgb_near(pixel(&mut state, 500, 250), [255, 0, 0], 2, "the content");
}

#[test]
fn bleed_reaching_past_a_tile_boundary_paints_in_the_next_tile() {
    // The box ends at x = 470; its 100-unit bleed reaches 58 units into the
    // next tile.
    let (mut state, _) = scene(&[frame(1, (270.0, 100.0, 200.0, 200.0)).with_effect(WIDE_FLOOD)]);
    assert_rgb_near(
        pixel(&mut state, 560, 150),
        [0, 255, 0],
        2,
        "bleed past the tile edge",
    );
}

#[test]
fn panning_a_static_effect_reuses_its_bake() {
    // Wider than the view: panning paints tiles that were never painted.
    let (mut state, clock) =
        scene(&[rect(1, (0.0, 100.0, 3000.0, 300.0), BLUE).with_effect(IDENTITY)]);
    assert!(state.set_viewport(-1200.0, 0.0, 1.0, SIZE as f32, SIZE as f32, 1.0));
    let mut bakes = 0;
    for _ in 0..12 {
        bakes += frame_at(&mut state, &clock);
    }
    assert_rgb_near(
        pixel(&mut state, 500, 250),
        [0, 0, 255],
        2,
        "the panned content",
    );
    assert_eq!(bakes, 0, "nothing in the node changed: its bake is reused");
}

#[test]
fn a_live_descendant_refreshes_the_whole_effect_output() {
    // The node spans the tile boundary at 512 (x 300..700). Its live child
    // sits at world x 600..700 (the right tile only); the program shows it
    // 300 units to the left, at world x 300..400 — in the LEFT tile.
    let (mut state, clock) = scene(&[
        frame(1, (300.0, 100.0, 400.0, 200.0)).with_effect(FAR_SHIFT),
        rect(2, (300.0, 0.0, 100.0, 200.0), 0)
            .child_of(1)
            .with_fills(vec![FillKind::Program(TIME_FILL)]),
    ]);
    frame_at(&mut state, &clock);
    let first = pixel(&mut state, 350, 200);
    clock.advance_ms(200.0);
    frame_at(&mut state, &clock);
    let second = pixel(&mut state, 350, 200);
    assert_ne!(first[0], second[0], "the shifted live content animates");
}

#[test]
fn removing_a_child_rebakes_the_effect_everywhere_it_draws() {
    // The child sits in the right tile; the program shows it 300 units to the
    // left, in the left tile, which the child's own removal never touches.
    let (mut state, clock) = scene(&[
        frame(1, (300.0, 100.0, 400.0, 200.0)).with_effect(FAR_SHIFT),
        rect(2, (300.0, 0.0, 100.0, 200.0), RED).child_of(1),
    ]);
    assert_rgb_near(pixel(&mut state, 350, 200), [255, 0, 0], 2, "shifted child");
    let mut remove = vec![OP_REMOVE, 0, 0, 0];
    remove.extend_from_slice(&4u32.to_le_bytes());
    remove.extend_from_slice(&2u32.to_le_bytes());
    let mut buf = delta(false, &[]);
    buf[6..10].copy_from_slice(&1u32.to_le_bytes());
    buf.extend_from_slice(&remove);
    assert_eq!(state.apply_deltas(&buf), 0);
    settle(&mut state, &clock);
    let (mut empty, _) = scene(&[frame(1, (300.0, 100.0, 400.0, 200.0)).with_effect(FAR_SHIFT)]);
    assert_eq!(
        pixel(&mut state, 350, 200),
        pixel(&mut empty, 350, 200),
        "the child is gone"
    );
}

#[test]
fn live_effect_instances_over_static_content_bake_once() {
    // Forty instances of a variant whose clock effect runs over static blue.
    let mut nodes = vec![rect(10, (5000.0, 5000.0, 60.0, 60.0), BLUE).with_effect(CLOCK)];
    for i in 0..40u32 {
        let (x, y) = (40.0 + 70.0 * (i % 8) as f32, 40.0 + 70.0 * (i / 8) as f32);
        nodes.push(instance(100 + i, (x, y, 60.0, 60.0), 10));
    }
    let (mut state, clock) = scene(&nodes);
    // The fill-in (at most 16 bakes a render) is over once settled.
    let mut seen = vec![pixel(&mut state, 70, 70)[0]];
    let mut bakes = 0;
    for _ in 0..4 {
        clock.advance_ms(70.0);
        bakes += frame_at(&mut state, &clock);
        seen.push(pixel(&mut state, 70, 70)[0]);
    }
    seen.dedup();
    assert!(seen.len() > 1, "the effects follow the clock: {seen:?}");
    assert_eq!(bakes, 0, "static content is not baked again per frame");
    assert_eq!(pixel(&mut state, 70, 70)[2], 255, "the content shows");
}

#[test]
fn effect_instances_inside_a_canvas_effect_host_all_show_the_effect() {
    // Twenty effect instances (more than one render's on-demand budget) inside
    // a canvas node that itself carries an effect.
    let mut nodes = vec![
        rect(10, (5000.0, 5000.0, 20.0, 20.0), BLUE).with_effect(FLOOD),
        frame(1, (0.0, 0.0, 600.0, 600.0)).with_effect(IDENTITY),
    ];
    for i in 0..20u32 {
        let (x, y) = (40.0 + 50.0 * (i % 8) as f32, 40.0 + 50.0 * (i / 8) as f32);
        nodes.push(instance(100 + i, (x, y, 20.0, 20.0), 10).child_of(1));
    }
    let (mut state, _) = scene(&nodes);
    for i in 0..20u32 {
        let (x, y) = (50 + 50 * (i % 8) as i32, 50 + 50 * (i / 8) as i32);
        assert_rgb_near(pixel(&mut state, x, y), [0, 255, 0], 2, "every occurrence");
    }
}

#[test]
fn effect_nodes_keep_their_effect_while_dragged() {
    // Twenty canvas effect nodes moved together; a static node beside them
    // keeps the move from being a compositor-only translation.
    let mut nodes = vec![rect(900, (800.0, 800.0, 50.0, 50.0), RED)];
    let mut ids = Vec::new();
    for i in 0..20u32 {
        let (x, y) = (40.0 + 50.0 * (i % 8) as f32, 40.0 + 50.0 * (i / 8) as f32);
        nodes.push(rect(100 + i, (x, y, 30.0, 30.0), BLUE).with_effect(FLOOD));
        ids.push(100 + i);
    }
    let (mut state, clock) = scene(&nodes);
    assert!(state.set_modifier_group(&ids, 5.0, 0.0));
    frame_at(&mut state, &clock);
    for step in 0..3 {
        assert!(state.update_modifier_group(10.0 + step as f32, 0.0));
        frame_at(&mut state, &clock);
        let dx = 10 + step;
        for i in [0u32, 10, 19] {
            let (x, y) = (55 + dx + 50 * (i % 8) as i32, 55 + 50 * (i / 8) as i32);
            assert_rgb_near(
                pixel(&mut state, x, y),
                [0, 255, 0],
                2,
                "dragged with its effect",
            );
        }
    }
}

#[test]
fn an_override_shadow_inside_an_effect_instance_is_part_of_its_content() {
    // The child's override gives it a shadow 40 units right, past the
    // instance box (100..200): the identity effect must show it.
    let (mut state, _) = scene(&[
        rect(10, (5000.0, 5000.0, 100.0, 100.0), BLUE).with_effect(IDENTITY),
        rect(11, (60.0, 20.0, 30.0, 30.0), RED).child_of(10),
        instance(20, (100.0, 100.0, 100.0, 100.0), 10).overriding_shadow(11, 40.0, 0.0),
    ]);
    assert_rgb_near(
        pixel(&mut state, 215, 135),
        [0, 0, 0],
        2,
        "the override shadow",
    );
}

#[test]
fn a_tile_with_several_large_occurrences_converges() {
    // Five ~64 MiB occurrences on one tile: one bakes per render, and the
    // earlier ones are never evicted from under the tile that needs them.
    let mut nodes = vec![rect(10, (5000.0, 5000.0, 4000.0, 4000.0), BLUE).with_effect(IDENTITY)];
    for i in 0..5u32 {
        nodes.push(instance(100 + i, (0.0, 0.0, 4000.0, 4000.0), 10));
    }
    let mut state = make_state();
    register_all(&mut state);
    assert_eq!(state.apply_deltas(&delta(true, &nodes)), 0);
    let clock = TestClock::new();
    let mut converged = false;
    for _ in 0..30 {
        let kind = state.render(1000.0, &clock);
        if kind == FrameType::Full && frame_metrics().tiles_pending_remaining == 0 {
            converged = true;
            break;
        }
    }
    assert!(converged, "converges to Full");
    assert_rgb_near(pixel(&mut state, 500, 500), [0, 0, 255], 2, "the content");
}

#[test]
fn a_component_with_many_effect_layers_shows_every_effect_in_every_instance() {
    // A variant holding twenty effect layers, used by three instances (enough
    // for the variant to be a snapshot candidate).
    let mut nodes = vec![frame(10, (5000.0, 5000.0, 400.0, 160.0))];
    for i in 0..20u32 {
        let (x, y) = (10.0 + 40.0 * (i % 10) as f32, 10.0 + 80.0 * (i / 10) as f32);
        nodes.push(
            rect(11 + i, (x, y, 20.0, 20.0), BLUE)
                .with_effect(FLOOD)
                .child_of(10),
        );
    }
    for k in 0..3u32 {
        nodes.push(instance(
            100 + k,
            (20.0, 20.0 + 200.0 * k as f32, 400.0, 160.0),
            10,
        ));
    }
    let (mut state, _) = scene(&nodes);
    // The variant is drawn inline in each instance (a program effect is never
    // frozen into a variant snapshot), so each occurrence bakes its own.
    assert_eq!(state.vram_report().snapshot_variant_count, 0);
    for k in 0..3i32 {
        for i in [0i32, 9, 19] {
            let (x, y) = (
                20 + 10 + 40 * (i % 10) + 10,
                20 + 200 * k + 10 + 80 * (i / 10) + 10,
            );
            assert_rgb_near(
                pixel(&mut state, x, y),
                [0, 255, 0],
                2,
                "every layer, every instance",
            );
        }
    }
}

#[test]
fn one_render_spends_one_on_demand_budget_across_paths() {
    // Twenty effect instances inside a canvas effect host (baked by the
    // pre-pass) and twenty more on the canvas (baked by the tile pass): one
    // render makes at most one budget of on-demand bakes, plus the host's own.
    let mut nodes = vec![
        rect(10, (5000.0, 5000.0, 20.0, 20.0), BLUE).with_effect(FLOOD),
        frame(1, (0.0, 0.0, 450.0, 200.0)).with_effect(IDENTITY),
    ];
    for i in 0..20u32 {
        let (x, y) = (10.0 + 40.0 * (i % 10) as f32, 10.0 + 80.0 * (i / 10) as f32);
        nodes.push(instance(100 + i, (x, y, 20.0, 20.0), 10).child_of(1));
        nodes.push(instance(200 + i, (x, 400.0 + y, 20.0, 20.0), 10));
    }
    let mut state = make_state();
    register_all(&mut state);
    assert_eq!(state.apply_deltas(&delta(true, &nodes)), 0);
    state.render(1000.0, &TestClock::new());
    let bakes = frame_metrics().program_effect_bakes;
    assert!(bakes <= 16 + 1, "one budget per render: {bakes}");
}

/// Two logical frames apart, the red channel at `(x, y)` — the clock effect's
/// output — must differ, and nothing may sit in a variant snapshot.
fn assert_animates_unsnapshotted(state: &mut RenderState, clock: &TestClock, x: i32, y: i32) {
    frame_at(state, clock);
    let first = pixel(state, x, y);
    clock.advance_ms(200.0);
    frame_at(state, clock);
    let second = pixel(state, x, y);
    assert_ne!(first[0], second[0], "the effect animates in every instance");
    assert_eq!(
        state.vram_report().snapshot_variant_count,
        0,
        "a variant drawing a program effect is never snapshotted"
    );
    assert_eq!(second[2], 255, "the content shows through");
}

#[test]
fn a_nested_instance_override_effect_keeps_its_outer_variant_live() {
    // Variant 10 holds an instance of component 30, and that nested instance's
    // own override gives 30's child a clock effect. Three instances of 10.
    let mut nodes = vec![
        frame(30, (5000.0, 5000.0, 100.0, 100.0)),
        rect(31, (0.0, 0.0, 100.0, 100.0), BLUE).child_of(30),
        frame(10, (6000.0, 5000.0, 100.0, 100.0)),
        instance(11, (0.0, 0.0, 100.0, 100.0), 30)
            .child_of(10)
            .overriding_effect(31, EffectSpec::Program(CLOCK)),
    ];
    for i in 0..3u32 {
        let at = 100.0 + 150.0 * i as f32;
        nodes.push(instance(20 + i, (at, 100.0, 100.0, 100.0), 10));
    }
    let (mut state, clock) = scene(&nodes);
    assert_animates_unsnapshotted(&mut state, &clock, 150, 150);
}

#[test]
fn a_swap_to_a_component_with_a_program_effect_keeps_the_variant_live() {
    // Variant 10 holds an instance of plain component 40 whose main component
    // binds swap definition 2. Three instances of 10 swap it to component 30,
    // whose child carries a clock effect.
    let mut nodes = vec![
        frame(30, (5000.0, 5000.0, 100.0, 100.0)),
        rect(31, (0.0, 0.0, 100.0, 100.0), BLUE)
            .with_effect(CLOCK)
            .child_of(30),
        frame(40, (5200.0, 5000.0, 100.0, 100.0)),
        rect(41, (0.0, 0.0, 100.0, 100.0), RED).child_of(40),
        frame(10, (6000.0, 5000.0, 100.0, 100.0)),
        instance(11, (0.0, 0.0, 100.0, 100.0), 40)
            .child_of(10)
            .swapped_by(2),
    ];
    for i in 0..3u32 {
        let at = 100.0 + 150.0 * i as f32;
        nodes.push(instance(20 + i, (at, 100.0, 100.0, 100.0), 10).swapping(2, 30));
    }
    let (mut state, clock) = scene(&nodes);
    assert_animates_unsnapshotted(&mut state, &clock, 150, 150);
}

// ─── Exports ─────────────────────────────────────────────────────────────────
//
// An export draws programs at a FROZEN frame — time 0, no pointer, a stateful
// fill at its first frame — whatever the live canvas has run through, so two
// exports of one scene are the same bytes. Program effects are baked through
// the same node-local path as on the canvas.

const PNG: u32 = 0;

fn export_png(state: &mut RenderState, node_id: u32, scale: f32) -> Vec<u8> {
    let id = begin_png(state, node_id, scale);
    finish_png(state, id).0
}

fn begin_png(
    state: &mut RenderState,
    node_id: u32,
    scale: f32,
) -> render_core::render::ExportRequestId {
    state.begin_node_export(render_core::render::NodeExportRequest {
        node_id,
        scale,
        format: PNG,
        quality: 100,
        contents_only: true,
        time_s: 0.0,
    })
}

/// The PNG bytes and the nodes drawn without their program effects.
fn finish_png(
    state: &mut RenderState,
    id: render_core::render::ExportRequestId,
) -> (Vec<u8>, Vec<u32>) {
    use render_core::render::{ExportOutcome, ExportStatus, InstantClock};
    let clock = InstantClock::default();
    for _ in 0..1000 {
        match state.export_status(id) {
            ExportStatus::Unknown => panic!("request {id} disappeared"),
            ExportStatus::Queued | ExportStatus::Active => {
                state.export_step(f64::INFINITY, &clock);
            }
            _ => match state.take_export_outcome(id).expect("outcome") {
                ExportOutcome::Completed(artifact) => {
                    return (artifact.bytes.clone(), artifact.effects_omitted.clone())
                }
                other => panic!("expected a completed export, got {other:?}"),
            },
        }
    }
    panic!("export did not terminalize")
}

/// `(width, height, unpremultiplied RGBA)` of an encoded image.
fn decode_rgba(bytes: &[u8]) -> (i32, i32, Vec<u8>) {
    use skia_safe::{image::CachingHint, AlphaType, ColorType, Data, Image, ImageInfo};
    let image = Image::from_encoded(Data::new_copy(bytes)).expect("decode export");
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
    (w, h, buf)
}

fn at(image: &(i32, i32, Vec<u8>), x: i32, y: i32) -> [u8; 4] {
    let i = ((y * image.0 + x) * 4) as usize;
    [image.2[i], image.2[i + 1], image.2[i + 2], image.2[i + 3]]
}

/// A 400×400 page holding a live fill over blue, a flood effect (bleed 10)
/// and a shift effect over a blue box with a red right part.
fn export_scene() -> Vec<Node> {
    vec![
        frame(1, (0.0, 0.0, 400.0, 400.0)),
        rect(2, (40.0, 40.0, 100.0, 100.0), BLUE)
            .with_fills(vec![FillKind::Solid(BLUE), FillKind::Program(TIME_FILL)])
            .child_of(1),
        rect(3, (240.0, 40.0, 100.0, 100.0), BLUE)
            .with_effect(FLOOD)
            .child_of(1),
        rect(4, (40.0, 240.0, 200.0, 100.0), BLUE)
            .with_effect(SHIFT)
            .child_of(1),
        rect(5, (110.0, 0.0, 90.0, 100.0), RED).child_of(4),
    ]
}

#[test]
fn raster_export_of_a_time_driven_program_is_identical_across_two_exports() {
    let (mut state, clock) = scene(&export_scene());
    // The canvas has run its clock; the export draws time 0 regardless.
    clock.advance_ms(1234.0);
    frame_at(&mut state, &clock);
    let first = export_png(&mut state, 1, 1.0);
    clock.advance_ms(777.0);
    frame_at(&mut state, &clock);
    let second = export_png(&mut state, 1, 1.0);
    assert!(
        first == second,
        "two exports of one scene are the same bytes"
    );

    let image = decode_rgba(&first);
    assert_eq!((image.0, image.1), (400, 400));
    // The live fill draws at time 0: fract(0) = 0, opaque black over the blue.
    assert_rgb_near(at(&image, 90, 90), [0, 0, 0], 2, "time-0 program fill");
    // The flood effect paints its box and its declared bleed, nothing past it.
    assert_rgb_near(at(&image, 290, 90), [0, 255, 0], 2, "flood inside the box");
    assert_rgb_near(
        at(&image, 290, 35),
        [0, 255, 0],
        2,
        "flood inside the bleed",
    );
    assert_eq!(at(&image, 290, 28)[3], 0, "nothing past the bleed");
    // The shift effect samples the node-local content 20 units to the right:
    // the red part (local x 110) shows from local x 90.
    assert_rgb_near(at(&image, 40 + 95, 290), [255, 0, 0], 2, "shifted content");
    assert_rgb_near(at(&image, 40 + 60, 290), [0, 0, 255], 2, "blue body");
}

#[test]
fn pdf_export_rasterizes_program_nodes_with_their_bleed() {
    use render_core::export::pdf::DegradationCode;
    let (mut state, _) = scene(&export_scene());
    let (bytes, report) = state.export_node_pdf(1, true).expect("pdf export");
    for node in [2, 3, 4] {
        assert!(
            report
                .degradations
                .iter()
                .any(|d| d.node == node && d.code == DegradationCode::EffectRasterized),
            "node {node} is reported rasterized: {report:?}"
        );
    }
    assert!(
        !report.has(DegradationCode::EffectRasterizationFailed),
        "every program node made its island: {report:?}"
    );

    let image = pdf_rgba(&bytes);
    assert_eq!((image.0, image.1), (400, 400));
    assert_rgb_near(at(&image, 90, 90), [0, 0, 0], 8, "time-0 program fill");
    assert_rgb_near(at(&image, 290, 90), [0, 255, 0], 8, "flood inside the box");
    assert_rgb_near(
        at(&image, 290, 35),
        [0, 255, 0],
        8,
        "flood inside the bleed",
    );
    assert_rgb_near(at(&image, 40 + 95, 290), [255, 0, 0], 8, "shifted content");
}

/// Rasterize a one-page PDF at 1 px per point, on white.
fn pdf_rgba(bytes: &[u8]) -> (i32, i32, Vec<u8>) {
    use hayro::hayro_interpret::hayro_syntax::Pdf;
    use hayro::hayro_interpret::InterpreterSettings;
    use hayro::vello_cpu::color::{AlphaColor, Srgb};
    use hayro::{render, RenderCache, RenderSettings};
    let pdf = Pdf::new(std::sync::Arc::new(bytes.to_vec())).expect("hayro parses the PDF");
    let pages = pdf.pages();
    let settings = RenderSettings {
        x_scale: 1.0,
        y_scale: 1.0,
        width: None,
        height: None,
        bg_color: AlphaColor::<Srgb>::new([1.0, 1.0, 1.0, 1.0]),
    };
    let pixmap = render(
        &pages[0],
        &RenderCache::new(),
        &InterpreterSettings::default(),
        &settings,
    );
    decode_rgba(&pixmap.into_png().expect("png"))
}

/// The live fill program redefined as opaque green.
fn redefine_time_fill_green(state: &mut RenderState) {
    assert_eq!(
        state.register_program(&definition(TIME_FILL, 0, FLOOD_SRC, 0.0)),
        REGISTER_PROGRAM_OK
    );
}

#[test]
fn a_raster_export_draws_the_definitions_it_was_accepted_with() {
    let (mut reference, _) = scene(&export_scene());
    let expected = export_png(&mut reference, 1, 1.0);

    let (mut state, _) = scene(&export_scene());
    let id = begin_png(&mut state, 1, 1.0);
    // One step of no budget: the job is under way, nothing painted yet.
    state.export_step(0.0, &render_core::render::InstantClock::default());
    redefine_time_fill_green(&mut state);
    let (bytes, omitted) = finish_png(&mut state, id);
    assert!(
        bytes == expected,
        "a definition registered mid-export does not reach it"
    );
    assert!(omitted.is_empty());
    // The next export draws the new definition.
    let after = decode_rgba(&export_png(&mut state, 1, 1.0));
    assert_rgb_near(at(&after, 90, 90), [0, 255, 0], 2, "the new definition");
}

#[test]
fn a_pdf_export_draws_the_definitions_it_was_accepted_with() {
    use render_core::render::InstantClock;
    let (mut state, _) = scene(&export_scene());
    let id = state.begin_node_pdf_export(1, true);
    state.export_step(0.0, &InstantClock::default());
    redefine_time_fill_green(&mut state);
    let mut outcome = None;
    for _ in 0..64 {
        state.export_step(f64::INFINITY, &InstantClock::default());
        if let Some(done) = state.take_pdf_export_outcome(id) {
            outcome = Some(done);
            break;
        }
    }
    let (bytes, _) = outcome.expect("terminal outcome").expect("pdf export");
    let image = pdf_rgba(&bytes);
    assert_rgb_near(at(&image, 90, 90), [0, 0, 0], 8, "the accepted definition");
}

/// A node with no height under a flood effect (bleed 10): its content has no
/// extent to bake, so the effect cannot draw.
fn unbakeable_scene() -> Vec<Node> {
    vec![
        frame(1, (0.0, 0.0, 400.0, 400.0)),
        rect(2, (40.0, 40.0, 100.0, 100.0), BLUE).child_of(1),
        rect(6, (240.0, 240.0, 100.0, 0.0), BLUE)
            .with_effect(FLOOD)
            .child_of(1),
        // The same inside a shadowed parent: the parent's island would be
        // baked without the child's effect.
        rect(7, (40.0, 240.0, 100.0, 100.0), BLUE)
            .with_shadow(4.0, 4.0)
            .child_of(1),
        rect(8, (10.0, 10.0, 50.0, 0.0), RED)
            .with_effect(FLOOD)
            .child_of(7),
    ]
}

#[test]
fn a_raster_export_reports_an_effect_it_could_not_draw() {
    let (mut state, _) = scene(&unbakeable_scene());
    let id = begin_png(&mut state, 1, 1.0);
    let (_, omitted) = finish_png(&mut state, id);
    assert_eq!(omitted, vec![6, 8], "in paint order");
}

#[test]
fn a_pdf_island_whose_effect_could_not_draw_is_reported_failed() {
    use render_core::export::pdf::DegradationCode;
    let (mut state, _) = scene(&unbakeable_scene());
    let (_, report) = state.export_node_pdf(1, true).expect("pdf export");
    let has = |node: u32, code: DegradationCode| {
        report
            .degradations
            .iter()
            .any(|d| d.node == node && d.code == code)
    };
    // 6 is its own island; 7's island holds 8, whose effect could not draw.
    for node in [6, 7] {
        assert!(
            has(node, DegradationCode::EffectRasterizationFailed),
            "node {node}: the failure is reported: {report:?}"
        );
        assert!(
            !has(node, DegradationCode::EffectRasterized),
            "node {node}: never claimed rasterized: {report:?}"
        );
    }
}

/// No definition is registered under this id (valid in a file: the
/// definition may never arrive).
const UNREGISTERED: u32 = 99;

/// An effect that cannot be used at all, and a stack where one of two can.
fn unusable_scene() -> Vec<Node> {
    vec![
        frame(1, (0.0, 0.0, 400.0, 400.0)),
        rect(9, (40.0, 40.0, 100.0, 100.0), BLUE)
            .with_effect(UNREGISTERED)
            .child_of(1),
        rect(10, (240.0, 40.0, 100.0, 100.0), BLUE)
            .with_effect(FLOOD)
            .with_effect(UNREGISTERED)
            .child_of(1),
    ]
}

#[test]
fn a_raster_export_reports_unusable_program_effects() {
    let (mut state, _) = scene(&unusable_scene());
    let id = begin_png(&mut state, 1, 1.0);
    let (bytes, omitted) = finish_png(&mut state, id);
    assert_eq!(omitted, vec![9, 10], "both nodes lost an effect");
    // The usable effect of the stack still draws.
    let image = decode_rgba(&bytes);
    assert_rgb_near(at(&image, 290, 90), [0, 255, 0], 2, "the usable flood");
}

#[test]
fn a_pdf_island_with_an_unusable_program_effect_is_reported_failed() {
    use render_core::export::pdf::DegradationCode;
    let (mut state, _) = scene(&unusable_scene());
    let (_, report) = state.export_node_pdf(1, true).expect("pdf export");
    for node in [9, 10] {
        let has = |code: DegradationCode| {
            report
                .degradations
                .iter()
                .any(|d| d.node == node && d.code == code)
        };
        assert!(
            has(DegradationCode::EffectRasterizationFailed),
            "node {node}: reported failed: {report:?}"
        );
        assert!(
            !has(DegradationCode::EffectRasterized),
            "node {node}: never claimed rasterized: {report:?}"
        );
    }
}

#[test]
fn live_effect_population_follows_camera_edits_and_definition_replacement() {
    let bounds = (100., 100., 96., 96.);
    let (mut state, clock) = scene(&[rect(1, bounds, RED).with_effect(CLOCK)]);
    frame_at(&mut state, &clock);
    assert_eq!(frame_metrics().program_live_visible, 1);
    assert_eq!(state.register_program(&definition(CLOCK, 1, IDENTITY_SRC, 0.)), REGISTER_PROGRAM_OK);
    frame_at(&mut state, &clock);
    assert_eq!(frame_metrics().program_live_visible, 0);
    assert_eq!(state.register_program(&definition(CLOCK, 1, CLOCK_SRC, 0.)), REGISTER_PROGRAM_OK);
    let offscreen = rect(2, (5000., 100., 96., 96.), BLUE).with_effect(CLOCK);
    assert_eq!(state.apply_deltas(&delta(true, &[offscreen])), 0);
    frame_at(&mut state, &clock);
    assert_eq!(frame_metrics().program_live_visible, 0);
    state.set_viewport(-4950., 0., 1., SIZE as f32, SIZE as f32, 1.);
    frame_at(&mut state, &clock);
    assert_eq!(frame_metrics().program_live_visible, 1);
    state.unregister_program(CLOCK);
    frame_at(&mut state, &clock);
    assert_eq!(frame_metrics().program_live_visible, 0);
}

fn set_reveals(state: &mut RenderState, reveals: &[(u32, f32, f32)]) {
    use render_core::delta::generated_layout_v2::{
        CHROME_HEADER_OFFSET_SCENEREVEALCOUNT, CHROME_HEADER_SIZE, CHROME_SCENE_REVEAL_OFFSET_CLIP,
        CHROME_SCENE_REVEAL_OFFSET_ID, CHROME_SCENE_REVEAL_OFFSET_OPACITY,
        CHROME_SCENE_REVEAL_RECORD_SIZE,
    };
    let mut chrome = vec![0; CHROME_HEADER_SIZE + reveals.len() * CHROME_SCENE_REVEAL_RECORD_SIZE];
    chrome[CHROME_HEADER_OFFSET_SCENEREVEALCOUNT..][..2].copy_from_slice(&(reveals.len() as u16).to_le_bytes());
    for (record, &(id, clip, opacity)) in chrome[CHROME_HEADER_SIZE..]
        .chunks_exact_mut(CHROME_SCENE_REVEAL_RECORD_SIZE).zip(reveals) {
        record[CHROME_SCENE_REVEAL_OFFSET_ID..][..4].copy_from_slice(&id.to_le_bytes());
        record[CHROME_SCENE_REVEAL_OFFSET_CLIP..][..4].copy_from_slice(&clip.to_le_bytes());
        record[CHROME_SCENE_REVEAL_OFFSET_OPACITY..][..4].copy_from_slice(&opacity.to_le_bytes());
    }
    state.set_chrome(&chrome);
}

/// A screen-only reveal must traverse the same effect content and output as
/// the ordinary painter, even after the canonical content has been baked.
#[test]
fn revealed_program_content_and_output_match_an_identity_effect() {
    let root = Node { kind: KIND_FRAME, clip_content: true, ..rect(1, (100., 100., 100., 80.), BLUE) };
    let child = rect(2, (10., 20., 30., 30.), RED).child_of(1);
    let (mut plain, clock) = scene(&[root.clone(), child.clone()]);
    let (mut filtered, _) = scene(&[root.with_effect(IDENTITY), child]);
    for (id, clip, opacity) in [(1, 1., 0.5), (2, 1., 0.5), (1, 0.5, 1.)] {
        for state in [&mut plain, &mut filtered] {
            set_reveals(state, &[(id, clip, opacity)]);
            frame_at(state, &clock);
        }
        for (x, y) in [(108, 108), (125, 135), (125, 145), (150, 170)] {
            assert_eq!(pixel(&mut filtered, x, y), pixel(&mut plain, x, y),
                "identity program changed reveal id={id} clip={clip} opacity={opacity} at {x},{y}");
        }
    }
    for state in [&mut plain, &mut filtered] {
        state.set_chrome(&[]);
        frame_at(state, &clock);
    }
    for (x, y) in [(108, 108), (125, 135), (125, 145), (150, 170)] {
        assert_eq!(pixel(&mut filtered, x, y), pixel(&mut plain, x, y));
    }
}

#[test]
fn more_revealed_effect_contents_than_one_render_can_bake_converge() {
    let count = render_core::render::programs::MAX_ON_DEMAND_EFFECT_BAKES + 2;
    let mut nodes = Vec::new();
    let mut reveals = Vec::new();
    for i in 0..count {
        let root = 2 * i + 1;
        nodes.push(rect(root, (40. * i as f32, 10., 34., 34.), BLUE).with_effect(IDENTITY));
        nodes.push(rect(root + 1, (2., 2., 30., 30.), RED).child_of(root));
        reveals.push((root + 1, 1., 0.));
    }
    let (mut state, clock) = scene(&nodes);
    set_reveals(&mut state, &reveals);
    settle(&mut state, &clock);
    for i in 0..count {
        assert_eq!(pixel(&mut state, 40 * i as i32 + 10, 20), [0, 0, 255, 255]);
    }
    state.set_chrome(&[]);
    settle(&mut state, &clock);
    for i in 0..count {
        assert_eq!(pixel(&mut state, 40 * i as i32 + 10, 20), [255, 0, 0, 255]);
    }
}

#[test]
fn reveal_of_an_offscreen_child_reaches_pixels_sampled_by_a_visible_shader() {
    let (mut state, clock) = scene(&[
        rect(1, (10., 10., 2300., 80.), BLUE).with_effect(SHIFT),
        rect(2, (2100., 20., 60., 40.), RED).child_of(1),
    ]);
    let source = "half4 main(float2 p) { return content.eval(p + float2(1800, 0)); }";
    assert_eq!(state.register_program(&definition(SHIFT, 1, source, 0.)), REGISTER_PROGRAM_OK);
    settle(&mut state, &clock);
    assert_eq!(pixel(&mut state, 320, 40), [255, 0, 0, 255]);
    set_reveals(&mut state, &[(2, 1., 0.)]);
    settle(&mut state, &clock);
    assert_eq!(pixel(&mut state, 320, 40), [0, 0, 255, 255]);
}
