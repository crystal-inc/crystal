//! A subtree streamed in hidden costs no tile work, and its reveal changes the
//! screen in one presented frame however many frames its tiles take to bake.
use super::*;
use crate::render::{Clock, FrameType, InstantClock};
use crate::scene::paint_data::{BlendMode, Fill, Paint};
use crate::scene::shape::{Kind, Shape};

const SIZE: (i32, i32) = (2048, 1024);
const FRAME: u32 = 10;
const RED: u32 = 0xFF0000FF;

/// Every `now_ms` call advances 40 ms, so a frame's budget is spent at once
/// and each frame bakes only its minimum.
struct StarvedClock(std::cell::Cell<f64>);
impl Clock for StarvedClock {
    fn now_ms(&self) -> f64 {
        let now = self.0.get();
        self.0.set(now + 40.);
        now
    }
}

fn rect(id: u32, parent: u32, x: f32, y: f32, rgba: u32) -> Shape {
    Shape {
        id,
        parent,
        x,
        y,
        w: 100.,
        h: 100.,
        fills: vec![Fill {
            visible: true,
            blend_mode: BlendMode::Normal,
            opacity: 1.,
            paint: Paint::Solid { rgba },
        }],
        ..Shape::default()
    }
}

fn frame(visible: bool) -> Shape {
    Shape {
        id: FRAME,
        kind: Kind::Frame,
        w: SIZE.0 as f32,
        h: SIZE.1 as f32,
        clip_content: false,
        visible,
        ..Shape::default()
    }
}

/// One red square in the middle of each of the eight tiles on screen.
fn tile_centers() -> Vec<(f32, f32)> {
    (0..2)
        .flat_map(|row| (0..4).map(move |col| (col as f32 * 512. + 256., row as f32 * 512. + 256.)))
        .collect()
}

fn subtree(visible: bool) -> Vec<Shape> {
    let mut shapes = vec![frame(visible)];
    for (i, (x, y)) in tile_centers().into_iter().enumerate() {
        shapes.push(rect(11 + i as u32, FRAME, x - 50., y - 50., RED));
    }
    shapes
}

fn fixture() -> RenderState {
    let (ctx, surface) =
        crate::platform::metal::offscreen_pair(SIZE.0, SIZE.1).expect("real Metal required");
    let mut state = RenderState::new(
        ctx,
        surface,
        Viewport {
            surface_w: SIZE.0 as f32,
            surface_h: SIZE.1 as f32,
            ..Default::default()
        },
    );
    crate::testing::configure_test_background(&mut state);
    state.pool.upsert(rect(1, 0, 20., 20., 0x00FF00FF));
    tiles::reindex_grid(&mut state);
    settle(&mut state);
    state
}

fn settle(state: &mut RenderState) {
    for _ in 0..64 {
        if state.render(1000., &InstantClock::new()) == FrameType::Full {
            return;
        }
    }
    panic!("the scene must settle");
}

/// How many of the eight squares the presented frame shows.
fn squares_shown(state: &mut RenderState) -> usize {
    let pixels = state.read_screen_rgba_for_test();
    tile_centers()
        .into_iter()
        .filter(|&(x, y)| {
            let at = (y as usize * SIZE.0 as usize + x as usize) * 4;
            pixels[at..at + 4] == [0xFF, 0, 0, 0xFF]
        })
        .count()
}

fn assert_no_tile_work(state: &mut RenderState) {
    assert!(state.grid.take_dirty().is_empty(), "no canonical tile is dirtied");
    assert!(state.rebake_tiles.is_empty(), "no cached tile is marked for re-bake");
    assert!(!state.reveal_hold.is_active());
    assert_eq!(state.render(1000., &InstantClock::new()), FrameType::Full);
}

#[test]
fn adding_a_hidden_subtree_schedules_no_tiles() {
    let mut state = fixture();
    state.apply_edit_for_test(subtree(false), &[]);
    for id in std::iter::once(FRAME).chain(11..19) {
        assert!(state.grid.tiles_of(id).is_none(), "hidden node {id} is not indexed");
    }
    assert_no_tile_work(&mut state);
    assert_eq!(squares_shown(&mut state), 0);
}

#[test]
fn edits_inside_a_hidden_subtree_stay_free() {
    let mut state = fixture();
    state.apply_edit_for_test(subtree(false), &[]);
    settle(&mut state);
    state.grid.take_dirty();
    // Move, recolor, reparent within, and add another child.
    state.apply_edit_for_test(
        vec![
            rect(11, FRAME, 300., 300., 0x0000FFFF),
            rect(12, 11, 10., 10., RED),
            rect(30, FRAME, 900., 100., RED),
        ],
        &[],
    );
    assert_no_tile_work(&mut state);
}

#[test]
fn removing_a_hidden_subtree_leaves_no_tile_work() {
    let mut state = fixture();
    state.apply_edit_for_test(subtree(false), &[]);
    settle(&mut state);
    state.grid.take_dirty();
    state.apply_edit_for_test(Vec::new(), &[FRAME]);
    assert!(state.pool.get(11).is_none());
    assert_no_tile_work(&mut state);
}

#[test]
fn hiding_visible_content_repaints_the_tiles_it_left() {
    let mut state = fixture();
    state.apply_edit_for_test(subtree(true), &[]);
    settle(&mut state);
    assert_eq!(squares_shown(&mut state), 8);
    let tiles = state.grid.tiles_of(11).expect("visible content is indexed");
    state.apply_edit_for_test(vec![frame(false)], &[]);
    assert!(state.grid.tiles_of(11).is_none());
    let dirty = state.grid.take_dirty();
    assert!(tiles.tiles().all(|tile| dirty.contains(&tile)));
    assert!(!state.reveal_hold.is_active(), "hiding is no reveal");
    settle(&mut state);
    assert_eq!(squares_shown(&mut state), 0);
}

#[test]
fn a_reveal_presents_every_affected_tile_in_one_frame() {
    let mut state = fixture();
    state.apply_edit_for_test(subtree(false), &[]);
    settle(&mut state);
    assert_eq!(squares_shown(&mut state), 0);

    state.apply_edit_for_test(vec![frame(true)], &[]);
    assert!(state.reveal_hold.is_active());
    let clock = StarvedClock(std::cell::Cell::new(0.));
    for held_frames in 0..super::reveal_hold::MAX_HELD_FRAMES {
        let frame_type = state.render(16., &clock);
        let shown = squares_shown(&mut state);
        assert!(shown == 0 || shown == 8, "a reveal never shows part of itself ({shown} of 8)");
        if shown == 8 {
            assert!(!state.reveal_hold.is_active());
            assert!(held_frames > 0, "the starved frames must have baked over several frames");
            settle(&mut state);
            assert_eq!(squares_shown(&mut state), 8);
            return;
        }
        assert_eq!(frame_type, FrameType::Partial, "a held reveal keeps the loop awake");
    }
    panic!("the reveal must present before its frame allowance runs out");
}

#[test]
fn a_reveal_whose_tiles_bake_at_once_is_not_delayed() {
    let mut state = fixture();
    state.apply_edit_for_test(subtree(false), &[]);
    settle(&mut state);
    state.apply_edit_for_test(vec![frame(true)], &[]);
    assert_eq!(state.render(1000., &InstantClock::new()), FrameType::Full);
    assert_eq!(squares_shown(&mut state), 8);
    assert!(!state.reveal_hold.is_active());
}

#[test]
fn hidden_text_is_laid_out_ahead_of_its_reveal() {
    let mut state = fixture();
    let mut text = super::text_nodes::testing::text_shape(40);
    text.parent = FRAME;
    text.x = 600.;
    text.y = 600.;
    state.apply_edit_for_test(vec![frame(false), text], &[]);
    assert!(state.valid_cached_text(40).is_none());
    assert_eq!(state.staged_text.len(), 1);
    let mut moved = frame(false);
    moved.y = 1.;
    state.apply_edit_for_test(vec![moved], &[]);
    assert_eq!(state.staged_text.len(), 1, "a re-upserted hidden ancestor stages its text once");
    settle(&mut state);
    assert!(state.staged_text.is_empty());
    assert!(state.valid_cached_text(40).is_some(), "the layout waits in the retained cache");
    assert!(state.grid.tiles_of(40).is_none(), "and the text is still not indexed");

    state.apply_edit_for_test(vec![frame(true)], &[]);
    assert!(state.grid.tiles_of(40).is_some());
    settle(&mut state);
    assert!(state.deferred_text_ids.is_empty());
}

#[test]
fn a_reveal_holds_only_the_tiles_its_content_reaches() {
    let mut state = fixture();
    // The frame reveals seven squares; the eighth tile holds an unrelated square.
    let mut shapes = subtree(false);
    shapes.pop();
    shapes[0].w = 1536.;
    let (x, y) = tile_centers()[7];
    shapes.push(rect(51, 0, x - 50., y - 50., RED));
    state.apply_edit_for_test(shapes, &[]);
    settle(&mut state);

    let mut shown = frame(true);
    shown.w = 1536.;
    state.apply_edit_for_test(vec![shown, rect(51, 0, x - 50., y - 50., 0x0000FFFF)], &[]);
    let factor = state.bake_viewport().factor();
    assert!(state.reveal_hold.image((0, 0), factor).is_some(), "a revealed tile is held");
    assert!(state.reveal_hold.image((3, 1), factor).is_none(), "an unrelated tile is not held");

    let clock = StarvedClock(std::cell::Cell::new(0.));
    let at = (y as usize * SIZE.0 as usize + x as usize) * 4;
    for _ in 0..super::reveal_hold::MAX_HELD_FRAMES {
        state.render(16., &clock);
        let pixels = state.read_screen_rgba_for_test();
        let revealed = tile_centers()[..7]
            .iter()
            .filter(|&&(cx, cy)| {
                let i = (cy as usize * SIZE.0 as usize + cx as usize) * 4;
                pixels[i..i + 4] == [0xFF, 0, 0, 0xFF]
            })
            .count();
        assert!(revealed == 0 || revealed == 7, "a reveal never shows part of itself ({revealed} of 7)");
        if pixels[at..at + 4] == [0, 0, 0xFF, 0xFF] {
            assert!(state.reveal_hold.is_active(), "the unrelated edit showed while the reveal was held");
            return;
        }
    }
    panic!("the unrelated edit must show");
}

#[test]
fn a_reveal_off_screen_holds_nothing() {
    let mut state = fixture();
    let mut shapes = subtree(false);
    shapes[0].x = 20_000.;
    state.apply_edit_for_test(shapes, &[]);
    settle(&mut state);
    let mut shown = frame(true);
    shown.x = 20_000.;
    state.apply_edit_for_test(vec![shown], &[]);
    assert!(state.grid.tiles_of(11).is_some(), "the revealed content is indexed");
    assert!(!state.reveal_hold.is_active(), "nothing on screen waits for it");
}

#[test]
fn a_reveal_during_a_zoom_settle_keeps_the_stretched_tiles_on_screen() {
    let mut state = fixture();
    state.pool.upsert(Shape { w: 4000., h: 2000., x: -100., y: -100., ..rect(2, 0, 0., 0., 0x0000FFFF) });
    tiles::reindex_grid(&mut state);
    state.apply_edit_for_test(subtree(false), &[]);
    settle(&mut state);
    let clock = StarvedClock(std::cell::Cell::new(0.));
    let outgoing = state.bake_scale;
    for _ in 0..16 {
        state.set_viewport(0., 0., 0.8, SIZE.0 as f32, SIZE.1 as f32, 1.);
        state.render(16., &clock);
        if state.bake_scale != outgoing {
            break;
        }
    }
    assert_ne!(state.bake_scale, outgoing, "the zoom must settle");
    let factor = state.bake_viewport().factor();
    let (visible, _) = super::tile_space::visible_interest_rects(&state.bake_viewport());
    assert!(
        visible.tiles().any(|tile| state.bake_factors.get(&tile) != Some(&factor)),
        "the settle must still be re-baking when the reveal lands"
    );

    state.apply_edit_for_test(vec![frame(true)], &[]);
    assert!(state.reveal_hold.is_active());
    for _ in 0..super::reveal_hold::MAX_HELD_FRAMES {
        state.render(16., &clock);
        let pixels = state.read_screen_rgba_for_test();
        for y in (8..SIZE.1 as usize).step_by(64) {
            for x in (8..SIZE.0 as usize).step_by(64) {
                let at = (y * SIZE.0 as usize + x) * 4;
                assert!(
                    pixels[at..at + 3] != [0xF6, 0xF7, 0xF8] && pixels[at..at + 3] != [0xE0, 0xE0, 0xE0],
                    "the canvas background shows at ({x}, {y}) while the reveal is held"
                );
            }
        }
        if !state.reveal_hold.is_active() {
            return;
        }
    }
}

/// Frames a starved reveal of the eight squares is held before it shows.
fn frames_held(state: &mut RenderState) -> u32 {
    state.apply_edit_for_test(subtree(false), &[]);
    settle(state);
    state.apply_edit_for_test(vec![frame(true)], &[]);
    assert!(state.reveal_hold.is_active());
    let clock = StarvedClock(std::cell::Cell::new(0.));
    for held in 1..=super::reveal_hold::MAX_HELD_FRAMES {
        state.render(16., &clock);
        if !state.reveal_hold.is_active() {
            return held;
        }
    }
    panic!("the hold must end within its allowance");
}

#[test]
fn a_reveal_does_not_wait_for_resources_its_tiles_do_not_paint() {
    let baseline = frames_held(&mut fixture());

    // An image just past the right edge, inside the prefetch ring, whose
    // upload the starved frames never reach.
    let mut state = with_unuploaded_image(SIZE.0 as f32 + 100., 100.);
    let held = frames_held(&mut state);
    assert!(state.resource_needs.uploads_pending, "the ring image is still owed");
    assert_eq!(held, baseline, "an upload off the held tiles does not delay the reveal");

    let mut state = with_unuploaded_image(300., 300.);
    let held = frames_held(&mut state);
    assert_eq!(held, super::reveal_hold::MAX_HELD_FRAMES, "an upload on a held tile does");
}

fn with_unuploaded_image(x: f32, y: f32) -> RenderState {
    let mut state = fixture();
    let mut image = rect(60, 0, x, y, 0);
    image.kind = Kind::Image;
    image.fills.clear();
    image.image = Some(crate::scene::paint_data::ImageRef { asset_id: 77, ..Default::default() });
    state.pool.upsert(image);
    state.register_asset_rgba(77, vec![220, 20, 80, 255], 1, 1);
    tiles::reindex_grid(&mut state);
    state
}
