//! What a movement of the view may cost, in tiles painted. A simulated clock makes
//! it the same on every computer: time passes only with the work that is done, and
//! the movement goes on meanwhile, as it does under a hand.
//!
//! The limits are what the engine needs today. Painting more tiles for the same
//! movement is more processor time on every refresh, whatever the picture shows.

#![cfg(all(target_os = "macos", feature = "metal"))]

use std::cell::Cell;

use render_core::metrics::frame_metrics;
use render_core::render::{Clock, FrameType, RenderState, Viewport};

const VIEW: (i32, i32) = (1536, 1024);
/// The tiles such a view shows at once, wherever they begin.
const VISIBLE: u32 = 4 * 3;
const REFRESH_MS: f64 = 1000.0 / 60.0;

/// Every tile painted takes its time.
struct WorkClock {
    now: Cell<f64>,
    counted: Cell<u32>,
    tile_ms: f64,
}

impl Clock for WorkClock {
    fn now_ms(&self) -> f64 {
        let painted = frame_metrics().tiles_painted;
        // A frame counts from zero.
        let before = self.counted.replace(painted);
        let new = painted.checked_sub(before).unwrap_or(painted);
        self.now.set(self.now.get() + f64::from(new) * self.tile_ms);
        self.now.get()
    }
}

struct Hand {
    state: RenderState,
    clock: WorkClock,
    at: (f32, f32),
    scale: f32,
}

impl Hand {
    /// A large design, standing still at `scale` with everything painted.
    fn new(scale: f32) -> Self {
        let (ctx, surface) = render_core::platform::metal::offscreen_pair(VIEW.0, VIEW.1)
            .expect("a Metal device is required to count the work of drawing");
        let mut state = RenderState::new(ctx, surface, Viewport::default());
        render_core::testing::configure_test_background(&mut state);
        state.set_settle_quiet_ms(120.0);
        state.apply_deltas(&render_core::testing::grid_scene_delta_v2(200, 200));
        let mut hand = Self {
            state,
            clock: WorkClock {
                now: Cell::default(),
                counted: Cell::default(),
                tile_ms: 1.5,
            },
            at: (5000.0, 5000.0),
            scale,
        };
        hand.rest();
        hand
    }

    /// One frame, and the tiles it painted.
    fn frame(&mut self) -> (FrameType, u32) {
        let (w, h) = (VIEW.0 as f32, VIEW.1 as f32);
        let (x, y) = (
            w / (2.0 * self.scale) - self.at.0,
            h / (2.0 * self.scale) - self.at.1,
        );
        self.state.set_viewport(x, y, self.scale, w, h, 1.0);
        let begun = self.clock.now_ms();
        let outcome = self.state.render(REFRESH_MS, &self.clock);
        let ended = self.clock.now_ms();
        self.clock.now.set(ended.max(begun + REFRESH_MS));
        (outcome, frame_metrics().tiles_painted)
    }

    /// Moves for `ms`; `to` sets the view for the part of the way that is done.
    fn moves(&mut self, ms: f64, mut to: impl FnMut(&mut Self, f32)) -> u32 {
        let begun = self.clock.now_ms();
        let mut painted = 0;
        loop {
            let done = ((self.clock.now_ms() - begun) / ms).min(1.0);
            to(self, done as f32);
            painted += self.frame().1;
            if done >= 1.0 {
                return painted;
            }
        }
    }

    fn zooms(&mut self, to: f32, ms: f64) -> u32 {
        let from = self.scale;
        self.moves(ms, |hand, done| hand.scale = from * (to / from).powf(done))
    }

    fn pans(&mut self, by: (f32, f32), ms: f64) -> u32 {
        let from = self.at;
        self.moves(ms, |hand, done| {
            hand.at = (from.0 + by.0 * done, from.1 + by.1 * done);
        })
    }

    /// Stands still until nothing is left to do.
    fn rest(&mut self) -> u32 {
        let mut painted = 0;
        for _ in 0..200 {
            let (outcome, tiles) = self.frame();
            painted += tiles;
            if outcome == FrameType::Full && self.state.settle_due_ms().is_none() && tiles == 0 {
                return painted;
            }
        }
        panic!("the view never came to rest");
    }
}

/// What lies beyond the screen moves away in a zoom-in: none of it is ever seen.
#[test]
fn a_zoom_in_paints_only_what_the_view_shows() {
    let painted = Hand::new(0.25).zooms(1.1, 500.0);
    // New tiles are due at every doubling of the scale.
    assert!((1..=2 * VISIBLE).contains(&painted), "{painted}");
}

/// A zoom-out needs the surroundings of the view, but only as far as it gets
/// before its next tiles are due.
#[test]
fn a_zoom_out_paints_little_beyond_what_comes_into_view() {
    for ms in [250.0, 500.0, 1500.0] {
        let painted = Hand::new(1.0).zooms(0.25, ms);
        assert!((1..=5 * VISIBLE).contains(&painted), "{painted} in {ms} ms");
    }
}

/// A move the editor makes by itself, as to a layer beside the view: place and
/// scale change together. What it brings into view is there when it comes.
#[test]
fn a_view_that_travels_in_a_zoom_finds_its_tiles_painted() {
    for (way, to) in [((1.0, 0.0), 1.03), ((1.0, 0.7), 0.9)] {
        let mut hand = Hand::new(1.0);
        hand.clock.tile_ms = 10.0;
        let (from, way) = (hand.at, (way.0 * VIEW.0 as f32, way.1 * VIEW.1 as f32));
        let mut blank = 0;
        hand.moves(200.0, |hand, done| {
            blank += frame_metrics().blank_visible_tiles;
            let eased = 1.0 - (1.0 - done).powi(3);
            hand.at = (from.0 + way.0 * eased, from.1 + way.1 * eased);
            hand.scale = 1.0 + (to - 1.0) * eased;
        });
        assert_eq!(blank, 0, "{way:?} to {to}");
    }
}

#[test]
fn a_pan_paints_every_tile_once() {
    let mut hand = Hand::new(1.0);
    let painted = hand.pans((1500.0, 500.0), 500.0);
    assert!((1..=30).contains(&painted), "{painted}");
    assert_eq!(hand.pans((-1500.0, -500.0), 500.0), 0, "on the way back");
}

/// The view after a zoom is painted once at its own scale, with its surroundings
/// for the pan that may follow. Then there is nothing to do.
#[test]
fn a_view_at_rest_paints_nothing() {
    let mut hand = Hand::new(1.0);
    hand.zooms(0.4, 300.0);
    let settling = hand.rest();
    assert!((VISIBLE + 1..=60).contains(&settling), "{settling}");
    for _ in 0..60 {
        assert_eq!(hand.frame(), (FrameType::Full, 0));
    }
}
