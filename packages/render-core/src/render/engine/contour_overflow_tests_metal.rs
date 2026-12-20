//! A contour that leaves its box paints whole on the canvas, exactly as the
//! export draws it. An authored path's vertices are not bound to its box; the
//! tile index, the per-tile cull and the retained body picture must all cover
//! where it PAINTS, or the user sees an icon cut at its box while the export
//! (the agent's `look`) shows it intact.
use super::*;
use crate::delta::generated_layout_v2 as wire;
use crate::render::{FrameType, InstantClock};
use crate::scene::paint_data::{
    BlendMode, Fill, Paint, PathData, PathVertex, Stroke, StrokeCap, StrokePosition, SubPath,
    VertexType,
};
use crate::scene::shape::{Kind, Shape};
use crate::scene::shapes_pool::ROOT_PARENT;
use skia_safe::{image::CachingHint, AlphaType, ColorType, Data, Image, ImageInfo};

const SIZE: i32 = 256;
const FRAME: u32 = 1;
const PATH: u32 = 2;
const RED: u32 = 0xFF0000FF;

fn square(l: f32, t: f32, r: f32, b: f32) -> PathData {
    let v = |x: f32, y: f32| PathVertex {
        x,
        y,
        handle_in: None,
        handle_out: None,
        vertex_type: VertexType::Straight,
    };
    PathData::new(
        crate::scene::paint_data::FillRule::NonZero,
        vec![SubPath::new(true, vec![v(l, t), v(r, t), v(r, b), v(l, b)])],
    )
}

/// A 20×20 path box at `(x, y)` whose contour runs `reach` units past its
/// top-left corner: the shape of an imported icon whose vertices were never
/// normalised into its box.
fn overflowing_path(parent: u32, x: f32, y: f32, reach: f32) -> Shape {
    Shape {
        id: PATH,
        parent,
        kind: Kind::Path,
        x,
        y,
        w: 20.0,
        h: 20.0,
        path: Some(square(-reach, -reach, 20.0, 20.0)),
        fills: vec![Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.0,
            paint: Paint::Solid { rgba: RED },
        }],
        ..Shape::default()
    }
}

fn state() -> Option<RenderState> {
    let mut state = crate::testing::offscreen_state(SIZE, SIZE)?;
    state.set_viewport(0.0, 0.0, 1.0, SIZE as f32, SIZE as f32, 1.0);
    state.set_fast_mode(false);
    Some(state)
}

fn settle(state: &mut RenderState) {
    let clock = InstantClock::new();
    for _ in 0..32 {
        if matches!(state.render(1000.0, &clock), FrameType::Full) {
            return;
        }
    }
    panic!("the canvas did not settle");
}

fn screen_px(state: &mut RenderState, x: i32, y: i32) -> [u8; 4] {
    let pixels = state.read_screen_rgba_for_test();
    let i = ((y * SIZE + x) * 4) as usize;
    pixels[i..i + 4].try_into().unwrap()
}

fn is_red(px: [u8; 4]) -> bool {
    px[0] > 200 && px[1] < 40 && px[2] < 40 && px[3] > 200
}

fn export_png(state: &mut RenderState, node_id: u32) -> Image {
    let id = state.begin_node_export(NodeExportRequest {
        node_id,
        scale: 1.0,
        format: 0, // PNG
        quality: 100,
        contents_only: false,
        time_s: 0.0,
    });
    let clock = InstantClock::default();
    for _ in 0..10_000 {
        match state.export_status(id) {
            ExportStatus::Queued | ExportStatus::Active => {
                state.export_step(f64::INFINITY, &clock);
            }
            _ => break,
        }
    }
    match state.take_export_outcome(id).expect("an export outcome") {
        ExportOutcome::Completed(artifact) => {
            Image::from_encoded(Data::new_copy(&artifact.bytes)).expect("decode the export")
        }
        other => panic!("expected a completed export, got {other:?}"),
    }
}

fn image_px(image: &Image, x: i32, y: i32) -> [u8; 4] {
    let info = ImageInfo::new((1, 1), ColorType::RGBA8888, AlphaType::Unpremul, None);
    let mut px = [0u8; 4];
    assert!(image.read_pixels(&info, &mut px, 4, (x, y), CachingHint::Allow));
    px
}

/// A thin stroke makes the canvas record the body as a picture (a fill-only
/// body is replayed as path commands): both bodies must paint the overflow.
fn stroked(mut shape: Shape) -> Shape {
    shape.strokes = vec![Stroke {
        visible: true,
        blend_mode: BlendMode::Normal,
        position: StrokePosition::Inside,
        cap: StrokeCap::Butt,
        opacity: 1.0,
        width: 1.0,
        dash: Vec::new(),
        dash_phase: 0.0,
        paint: Paint::Solid { rgba: RED },
        border_contour: None,
    }];
    shape
}

#[test]
fn a_path_painting_past_its_box_shows_on_the_canvas_as_in_the_export() {
    for (label, path) in [
        (
            "fill-only body",
            overflowing_path(FRAME, 100.0, 100.0, 60.0),
        ),
        (
            "recorded body",
            stroked(overflowing_path(FRAME, 100.0, 100.0, 60.0)),
        ),
    ] {
        let Some(mut state) = state() else {
            eprintln!("no Metal device; skipping");
            return;
        };
        state.pool.upsert(Shape {
            id: FRAME,
            parent: ROOT_PARENT,
            kind: Kind::Frame,
            w: 200.0,
            h: 200.0,
            ..Shape::default()
        });
        // Box (100..120)²; contour (40..120)².
        state.pool.upsert(path);
        tiles::reindex_grid(&mut state);
        settle(&mut state);

        let export = export_png(&mut state, FRAME);
        assert_eq!((export.width(), export.height()), (200, 200));
        for (x, y) in [(110, 110), (50, 50), (45, 115), (115, 45)] {
            let exported = image_px(&export, x, y);
            assert!(
                is_red(exported),
                "{label}: export paints ({x}, {y}): {exported:?}"
            );
            let canvas = screen_px(&mut state, x, y);
            assert!(
                is_red(canvas),
                "{label}: the canvas paints ({x}, {y}) as the export does: \
                 canvas {canvas:?}, export {exported:?}"
            );
        }
    }
}

#[test]
fn a_path_reaching_into_tiles_its_box_never_touches_is_indexed_there() {
    let Some(mut state) = state() else {
        eprintln!("no Metal device; skipping");
        return;
    };
    // The box sits off screen; only the overflow reaches the viewport.
    state
        .pool
        .upsert(overflowing_path(ROOT_PARENT, 900.0, 900.0, 860.0));
    tiles::reindex_grid(&mut state);
    settle(&mut state);
    let px = screen_px(&mut state, 100, 100);
    assert!(is_red(px), "the overflow paints on screen: {px:?}");
}

#[test]
fn an_exported_path_is_framed_by_where_it_paints() {
    let Some(mut state) = state() else {
        eprintln!("no Metal device; skipping");
        return;
    };
    state
        .pool
        .upsert(overflowing_path(ROOT_PARENT, 100.0, 100.0, 60.0));
    tiles::reindex_grid(&mut state);
    let export = export_png(&mut state, PATH);
    assert_eq!((export.width(), export.height()), (80, 80));
    assert!(is_red(image_px(&export, 5, 5)));
}

fn position(id: u32, x: f32, y: f32) -> Vec<u8> {
    let mut bytes = wire::DELTA_MAGIC_BYTES.to_vec();
    bytes.extend_from_slice(&wire::DELTA_V2_VERSION.to_le_bytes());
    bytes.extend_from_slice(&1u32.to_le_bytes());
    bytes.extend_from_slice(&0u16.to_le_bytes());
    bytes.extend_from_slice(&[wire::OP_POSITION, 0, 0, 0]);
    bytes.extend_from_slice(&12u32.to_le_bytes());
    for word in [id, x.to_bits(), y.to_bits()] {
        bytes.extend_from_slice(&word.to_le_bytes());
    }
    bytes
}

#[test]
fn moving_an_overflowing_path_repaints_the_overflow_it_leaves() {
    let Some(mut state) = state() else {
        eprintln!("no Metal device; skipping");
        return;
    };
    state
        .pool
        .upsert(overflowing_path(ROOT_PARENT, 100.0, 100.0, 60.0));
    tiles::reindex_grid(&mut state);
    settle(&mut state);
    let before = screen_px(&mut state, 50, 50);
    assert!(is_red(before), "the overflow paints first: {before:?}");

    // Contour now (150..230)²: (50, 50) is background again.
    assert_eq!(state.apply_deltas(&position(PATH, 210.0, 210.0)), 0);
    settle(&mut state);
    let after = screen_px(&mut state, 50, 50);
    assert!(!is_red(after), "no stale overflow remains: {after:?}");
    let moved = screen_px(&mut state, 160, 160);
    assert!(is_red(moved), "the overflow follows the node: {moved:?}");
}

#[test]
fn a_dragged_path_keeps_painting_past_its_box() {
    for (label, path) in [
        (
            "fill-only body",
            overflowing_path(ROOT_PARENT, 100.0, 100.0, 60.0),
        ),
        (
            "recorded body",
            stroked(overflowing_path(ROOT_PARENT, 100.0, 100.0, 60.0)),
        ),
    ] {
        let Some(mut state) = state() else {
            eprintln!("no Metal device; skipping");
            return;
        };
        state.pool.upsert(path);
        tiles::reindex_grid(&mut state);
        settle(&mut state);
        // The direct painter draws the dragged node from its retained body.
        state.set_modifier_group(&[PATH], 0.0, 0.0);
        settle(&mut state);
        state.update_modifier_group(10.0, 10.0);
        settle(&mut state);
        // Contour now (50..130)².
        for (x, y) in [(120, 120), (60, 60), (55, 125), (125, 55)] {
            let px = screen_px(&mut state, x, y);
            assert!(is_red(px), "{label}: drag paints ({x}, {y}): {px:?}");
        }
        state.clean_modifiers();
    }
}

#[test]
fn a_zoomed_in_icon_is_not_cut_at_a_tile_edge() {
    let Some(mut state) = state() else {
        eprintln!("no Metal device; skipping");
        return;
    };
    // At zoom 4 a 512 px tile spans 128 world units. Box (130..150)², contour
    // (120..150)²: its overflow crosses the tile edge at world 128.
    state
        .pool
        .upsert(overflowing_path(ROOT_PARENT, 130.0, 130.0, 10.0));
    tiles::reindex_grid(&mut state);
    state.set_viewport(-96.0, -96.0, 4.0, SIZE as f32, SIZE as f32, 1.0);
    for _ in 0..8 {
        settle(&mut state);
    }
    let inside = screen_px(&mut state, 176, 176); // world (140, 140)
    assert!(is_red(inside), "the box paints: {inside:?}");
    let overflow = screen_px(&mut state, 112, 112); // world (124, 124)
    assert!(
        is_red(overflow),
        "the overflow paints in the tile the box never touches: {overflow:?}"
    );
}
