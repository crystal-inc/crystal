//! A followed animation is composited at its node's live preview on frames that
//! only changed modifiers: no chrome is resent, as on native during a drag.
use super::*;
use crate::delta::generated_layout_v2::*;
use crate::render::{Clock, FrameType};
use crate::scene::paint_data::{BlendMode, Fill, Paint as ShapePaint};
use crate::scene::shape::{Kind, Shape};

struct At(f64);
impl Clock for At {
    fn now_ms(&self) -> f64 {
        self.0
    }
}

const FRAME: u32 = 2;
const NODE: u32 = 3;
/// The node's committed world box: frame at (60, 40), node at (20, 10) in it.
const COMMITTED: [f32; 8] = [80., 50., 130., 50., 130., 80., 80., 80.];

fn rect(id: u32, parent: u32, [x, y, w, h]: [f32; 4], rgba: u32) -> Shape {
    Shape {
        id,
        parent,
        x,
        y,
        w,
        h,
        fills: vec![Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.,
            paint: ShapePaint::Solid { rgba },
        }],
        ..Shape::default()
    }
}

fn scene() -> RenderState {
    let (ctx, surface) =
        crate::platform::metal::offscreen_pair(320, 200).expect("real Metal required");
    let mut rs = RenderState::new(
        ctx,
        surface,
        Viewport {
            surface_w: 320.,
            surface_h: 200.,
            ..Default::default()
        },
    );
    rs.set_background(0xffffff, 0xffffff, 1);
    rs.set_fast_mode(false);
    let mut frame = rect(FRAME, 0, [60., 40., 120., 80.], 0xddddddff);
    frame.kind = Kind::Frame;
    rs.pool.upsert(frame);
    rs.pool
        .upsert(rect(NODE, FRAME, [20., 10., 50., 30.], 0x8888ffff));
    super::tiles::reindex_grid(&mut rs);
    rs.register_animation_clip(
        1,
        include_bytes!("../../../tests/fixtures/animations/fill.bin"),
    )
    .unwrap();
    rs
}

fn chrome(quad: [f32; 8], follow: Option<u32>) -> Vec<u8> {
    let mut buf = vec![0u8; CHROME_HEADER_SIZE];
    buf[CHROME_HEADER_OFFSET_ANIMATIONCOUNT..CHROME_HEADER_OFFSET_ANIMATIONCOUNT + 2]
        .copy_from_slice(&1u16.to_le_bytes());
    buf[CHROME_HEADER_OFFSET_ANIMATIONVERSION..CHROME_HEADER_OFFSET_ANIMATIONVERSION + 2]
        .copy_from_slice(&(ANIMATION_VERSION as u16).to_le_bytes());
    let flags = if follow.is_some() {
        ANIMATION_INSTANCE_FLAG_FOLLOW_NODE
    } else {
        0
    };
    for n in [1u32, 1, 1] {
        buf.extend_from_slice(&n.to_le_bytes());
    }
    buf.extend_from_slice(&0f32.to_le_bytes());
    buf.extend_from_slice(&flags.to_le_bytes());
    for v in quad {
        buf.extend_from_slice(&v.to_le_bytes());
    }
    buf.extend_from_slice(&1u32.to_le_bytes());
    buf.extend_from_slice(&0xff2200ffu32.to_le_bytes());
    if let Some(node) = follow {
        buf.extend_from_slice(&node.to_le_bytes());
    }
    buf
}

fn pixels(rs: &mut RenderState) -> Vec<u8> {
    for _ in 0..16 {
        if rs.render(100., &At(0.)) == FrameType::Full {
            break;
        }
    }
    rs.sample_pixels(0, 0, 320, 200)
}

fn shifted(quad: [f32; 8], dx: f32, dy: f32) -> [f32; 8] {
    std::array::from_fn(|i| quad[i] + if i % 2 == 0 { dx } else { dy })
}

/// Bytes off by more than antialiasing noise.
fn differing(a: &[u8], b: &[u8]) -> usize {
    a.iter().zip(b).filter(|(x, y)| x.abs_diff(**y) > 2).count()
}

fn preview(follow: Option<u32>, quad: [f32; 8], gesture: impl Fn(&mut RenderState)) -> Vec<u8> {
    let mut rs = scene();
    assert!(rs.set_chrome(&chrome(quad, follow)));
    pixels(&mut rs);
    gesture(&mut rs);
    pixels(&mut rs)
}

#[test]
fn a_dragged_ancestor_carries_a_followed_animation_without_new_chrome() {
    let drag = |rs: &mut RenderState| {
        rs.set_modifier(FRAME, 70., 45.);
    };
    let followed = preview(Some(NODE), COMMITTED, drag);
    let expected = preview(None, shifted(COMMITTED, 70., 45.), drag);
    let stale = preview(None, COMMITTED, drag);
    assert_eq!(differing(&followed, &expected), 0);
    assert!(
        differing(&followed, &stale) > 100,
        "the drag must move the animation"
    );
}

#[test]
fn a_resized_node_stretches_a_followed_animation_onto_its_live_box() {
    let resize = |rs: &mut RenderState| {
        rs.set_modifier_box(NODE, 10., 5., 100., 40., 0., 0., false);
    };
    let followed = preview(Some(NODE), COMMITTED, resize);
    let expected = preview(None, [70., 45., 170., 45., 170., 85., 70., 85.], resize);
    assert_eq!(differing(&followed, &expected), 0);
}

#[test]
fn cleaning_the_modifiers_returns_a_followed_animation_to_its_quad() {
    let mut rs = scene();
    assert!(rs.set_chrome(&chrome(COMMITTED, Some(NODE))));
    let at_rest = pixels(&mut rs);
    let drag = |rs: &mut RenderState| {
        rs.set_modifier(NODE, -30., 20.);
    };
    drag(&mut rs);
    let expected = preview(None, shifted(COMMITTED, -30., 20.), drag);
    assert_eq!(differing(&pixels(&mut rs), &expected), 0);
    rs.clean_modifiers();
    assert_eq!(differing(&pixels(&mut rs), &at_rest), 0);
}

#[test]
fn captured_zoom_respects_drawn_world_strokes_and_scalable_fills() {
    let mut rs = scene();
    assert!(rs.set_chrome(&chrome(COMMITTED, None)));
    pixels(&mut rs);
    assert!(
        !rs.screen_capture_camera().2,
        "a world fill scales with the scene"
    );

    let clip = rs.animation_clips.get_mut(&1).unwrap();
    let [x, y, w, h] = clip.bounds;
    let edge = &mut clip.primitives[0];
    edge.kind = 2;
    edge.points = vec![[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
    edge.closed = true;
    edge.width_css_px = 1.;
    rs.set_chrome(&chrome(shifted(COMMITTED, 1., 0.), None));
    pixels(&mut rs);
    assert!(
        rs.screen_capture_camera().2,
        "world outline uses a one-CSS-pixel stroke"
    );

    rs.set_chrome(&chrome(shifted(COMMITTED, 1000., 0.), None));
    pixels(&mut rs);
    assert!(
        !rs.screen_capture_camera().2,
        "offscreen strokes do not affect a captured frame"
    );
}

#[test]
fn only_visible_background_dots_require_the_exact_zoom() {
    let mut rs = scene();
    for (pattern, dot, fixed) in [
        (0, 0x777777, true),
        (0, 0xffffff, false),
        (1, 0x777777, false),
    ] {
        rs.set_background(0xffffff, dot, pattern);
        pixels(&mut rs);
        assert_eq!(rs.screen_capture_camera().2, fixed);
    }
}
